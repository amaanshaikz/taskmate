-- Custom repeat: "every Mon, Wed, Fri". Run once in the Supabase SQL editor.
-- repeat_days holds weekday numbers: 0 = Sunday ... 6 = Saturday.
alter table public.tasks drop constraint if exists tasks_repeat_check;
alter table public.tasks
  add constraint tasks_repeat_check
  check (repeat in ('none','daily','weekdays','weekly','monthly','custom'));
alter table public.tasks
  add column if not exists repeat_days smallint[] not null default '{}';
