-- Notifications: morning summary + reminders before tasks, sent as web push.
-- Run once in the Supabase SQL editor. (Scheduling is a separate step:
-- see supabase/notifications-schedule.sql.)

-- Devices that turned notifications on. One row per browser / installed app.
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  label      text not null default 'Device',
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
drop policy if exists "own push subscriptions" on public.push_subscriptions;
create policy "own push subscriptions" on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Settings. remind_before_min null = no reminders before tasks.
alter table public.profiles add column if not exists digest_enabled boolean not null default true;
alter table public.profiles add column if not exists digest_time time not null default '08:00';
alter table public.profiles add column if not exists digest_sent_on date;
alter table public.profiles add column if not exists remind_before_min smallint default 15
  check (remind_before_min is null or remind_before_min between 0 and 1440);

-- When the reminder for a task's current due time was sent.
alter table public.tasks add column if not exists reminded_at timestamptz;

-- A new due time (edit, repeat rolling forward, undo) gets a new reminder.
create or replace function public.tasks_reset_reminder()
returns trigger language plpgsql as $$
begin
  if new.due_at is distinct from old.due_at then
    new.reminded_at := null;
  end if;
  return new;
end $$;

drop trigger if exists tasks_reset_reminder on public.tasks;
create trigger tasks_reset_reminder before update of due_at on public.tasks
  for each row execute function public.tasks_reset_reminder();

-- Fast lookup of tasks still waiting for a reminder.
create index if not exists tasks_remind_idx on public.tasks (due_at)
  where reminded_at is null and status <> 'done' and parent_id is null and not all_day;

-- Claims task reminders due now, in one step, so two runs can't send the same one.
-- Looks back 10 minutes to catch up after a missed run.
create or replace function public.claim_due_reminders()
returns table (task_id uuid, user_id uuid, title text, due_at timestamptz, timezone text)
language sql set search_path = public as $$
  update public.tasks t
  set reminded_at = now()
  from public.profiles p
  where p.id = t.user_id
    and p.remind_before_min is not null
    and t.reminded_at is null
    and t.status <> 'done'
    and t.parent_id is null
    and not t.all_day
    and t.due_at - make_interval(mins => p.remind_before_min) <= now()
    and t.due_at - make_interval(mins => p.remind_before_min) > now() - interval '10 minutes'
    and exists (select 1 from public.push_subscriptions s where s.user_id = t.user_id)
  returning t.id, t.user_id, t.title, t.due_at, p.timezone;
$$;

-- Claims morning summaries due now (within 2 hours after the chosen time, once a day).
create or replace function public.claim_due_digests()
returns table (user_id uuid, timezone text, local_date date)
language sql set search_path = public as $$
  update public.profiles p
  set digest_sent_on = (now() at time zone p.timezone)::date
  where p.digest_enabled
    and (now() at time zone p.timezone) - ((now() at time zone p.timezone)::date + p.digest_time)
        between interval '0' and interval '2 hours'
    and (p.digest_sent_on is null or p.digest_sent_on < (now() at time zone p.timezone)::date)
    and exists (select 1 from public.push_subscriptions s where s.user_id = p.id)
  returning p.id, p.timezone, p.digest_sent_on;
$$;

-- Only the server's sender may run these.
revoke execute on function public.claim_due_reminders() from public, anon, authenticated;
revoke execute on function public.claim_due_digests() from public, anon, authenticated;
grant execute on function public.claim_due_reminders() to service_role;
grant execute on function public.claim_due_digests() to service_role;
