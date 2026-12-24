-- Taskmate migration 007: Notes (documents you write, with board diagrams and AI edits).
-- Safe to run more than once. Run it in the Supabase SQL editor.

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

-- Lets the activity log record AI edits to notes, so "Undo" works for them.
alter table public.activity_log drop constraint if exists activity_log_entity_check;
alter table public.activity_log
  add constraint activity_log_entity_check check (entity in ('task','category','board','note'));
