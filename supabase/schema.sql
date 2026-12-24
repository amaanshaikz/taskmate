-- Taskmate database schema
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run once on a fresh project.

create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────
-- Profiles (one row per user, created on sign-up)
-- ─────────────────────────────────────────────
create table public.profiles (
  id            uuid primary key references auth.users on delete cascade,
  timezone      text not null default 'UTC',
  default_model text not null default 'anthropic:claude-haiku-5-5',
  auto_approve  boolean not null default false,
  created_at    timestamptz not null default now()
);

-- ─────────────────────────────────────────────
-- Categories
-- ─────────────────────────────────────────────
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  color      text not null default 'slate',
  position   int  not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

-- ─────────────────────────────────────────────
-- Tasks (subtasks use parent_id)
-- ─────────────────────────────────────────────
create table public.tasks (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users on delete cascade,
  category_id  uuid references public.categories on delete set null,
  parent_id    uuid references public.tasks on delete cascade,
  title        text not null check (char_length(title) between 1 and 300),
  notes        text,
  due_at       timestamptz,
  all_day      boolean not null default false,
  priority     text not null default 'none' check (priority in ('none','low','medium','high')),
  status       text not null default 'todo' check (status in ('todo','in_progress','done')),
  repeat       text not null default 'none' check (repeat in ('none','daily','weekdays','weekly','monthly','custom')),
  repeat_days  smallint[] not null default '{}', -- weekdays for 'custom': 0 = Sunday ... 6 = Saturday
  completed_at timestamptz,
  source       text not null default 'manual' check (source in ('manual','ai')),
  position     int  not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index tasks_user_due_idx on public.tasks (user_id, due_at);
create index tasks_parent_idx on public.tasks (parent_id);

-- ─────────────────────────────────────────────
-- Chat: conversations, messages, AI actions
-- ─────────────────────────────────────────────
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  title      text not null default 'New chat',
  model      text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_idx on public.conversations (user_id, updated_at desc);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  seq             bigint generated always as identity,
  conversation_id uuid not null references public.conversations on delete cascade,
  user_id         uuid not null default auth.uid() references auth.users on delete cascade,
  role            text not null check (role in ('user','assistant','tool')),
  content         jsonb not null,
  created_at      timestamptz not null default now()
);
create index messages_conv_idx on public.messages (conversation_id, seq);

-- Every change the AI wants to make is stored here and waits for your approval.
create table public.actions (
  id              uuid primary key default gen_random_uuid(),
  seq             bigint generated always as identity,
  user_id         uuid not null default auth.uid() references auth.users on delete cascade,
  conversation_id uuid not null references public.conversations on delete cascade,
  message_id      uuid not null references public.messages on delete cascade,
  call_id         text not null,
  tool            text not null,
  input           jsonb not null,
  preview         jsonb,
  status          text not null check (status in ('pending','approved','rejected','auto','failed','undone')),
  result          jsonb,
  activity_id     uuid,
  created_at      timestamptz not null default now(),
  decided_at      timestamptz
);
create index actions_conv_idx on public.actions (conversation_id, seq);

-- History of every change (by you or the AI), used for Undo.
create table public.activity_log (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  actor      text not null check (actor in ('ai','user')),
  action     text not null,
  entity     text not null check (entity in ('task','category','board','note')),
  entity_id  uuid not null,
  before     jsonb,
  after      jsonb,
  created_at timestamptz not null default now(),
  undone_at  timestamptz
);
create index activity_user_idx on public.activity_log (user_id, created_at desc);

-- ─────────────────────────────────────────────
-- Row level security: you only ever see your own rows
-- ─────────────────────────────────────────────
alter table public.profiles      enable row level security;
alter table public.categories    enable row level security;
alter table public.tasks         enable row level security;
alter table public.conversations enable row level security;
alter table public.messages      enable row level security;
alter table public.actions       enable row level security;
alter table public.activity_log  enable row level security;

create policy "own profile" on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

create policy "own categories" on public.categories
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own tasks" on public.tasks
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own conversations" on public.conversations
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own messages" on public.messages
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own actions" on public.actions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "own activity" on public.activity_log
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ─────────────────────────────────────────────
-- Triggers
-- ─────────────────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger tasks_touch before update on public.tasks
  for each row execute function public.touch_updated_at();

create trigger conversations_touch before update on public.conversations
  for each row execute function public.touch_updated_at();

-- New user → profile + starter categories
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id);
  insert into public.categories (user_id, name, color, position) values
    (new.id, 'Work',     'blue',   0),
    (new.id, 'Personal', 'violet', 1),
    (new.id, 'Health',   'green',  2);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- Chat attachments: a private storage bucket for files added in the chat.
-- Run once in the Supabase SQL editor.
-- Files live at <user id>/<random id>/<file name>, and each user can only
-- reach files in their own folder.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'attachments',
  'attachments',
  false,
  10485760, -- 10 MB
  array[
    'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'application/pdf',
    'text/plain', 'text/markdown', 'text/csv', 'text/calendar', 'application/json'
  ]
)
on conflict (id) do nothing;

drop policy if exists "own attachments read" on storage.objects;
drop policy if exists "own attachments insert" on storage.objects;
drop policy if exists "own attachments delete" on storage.objects;

create policy "own attachments read" on storage.objects
  for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "own attachments insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "own attachments delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);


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

-- ── Plan boards (migration 005) ─────────────────

create table if not exists public.boards (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  title      text not null default 'Untitled board' check (char_length(title) between 1 and 80),
  -- The board's items and arrows, in Taskmate's own simple format (see src/lib/board.ts).
  nodes      jsonb not null default '[]'::jsonb check (jsonb_typeof(nodes) = 'array'),
  edges      jsonb not null default '[]'::jsonb check (jsonb_typeof(edges) = 'array'),
  -- Goes up by one on every save, so a stale device can't overwrite newer changes.
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Keeps one board from growing without limit (about 2 MB of content).
  constraint boards_size check (pg_column_size(nodes) + pg_column_size(edges) < 2000000)
);
create index if not exists boards_user_idx on public.boards (user_id, updated_at desc);

alter table public.boards enable row level security;
drop policy if exists "own boards" on public.boards;
create policy "own boards" on public.boards
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop trigger if exists boards_touch on public.boards;
create trigger boards_touch before update on public.boards
  for each row execute function public.touch_updated_at();

-- ── Notes (migration 007) ───────────────────────

create table if not exists public.notes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  title      text not null default 'Untitled note' check (char_length(title) between 1 and 120),
  -- Markdown. Diagrams copied from Plan boards are fenced blocks (see src/lib/note.ts).
  content    text not null default '',
  -- Goes up by one on every save, so a stale device can't overwrite newer changes.
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Keeps one note from growing without limit (about 1 MB).
  constraint notes_size check (octet_length(content) < 1000000)
);
create index if not exists notes_user_idx on public.notes (user_id, updated_at desc);

alter table public.notes enable row level security;
drop policy if exists "own notes" on public.notes;
create policy "own notes" on public.notes
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop trigger if exists notes_touch on public.notes;
create trigger notes_touch before update on public.notes
  for each row execute function public.touch_updated_at();
