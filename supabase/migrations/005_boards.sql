-- Plan boards: a whiteboard per row (sticky notes, shapes, arrows, frames, task cards).
-- Run once in the Supabase SQL editor.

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
