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
  entity     text not null check (entity in ('task','category')),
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
