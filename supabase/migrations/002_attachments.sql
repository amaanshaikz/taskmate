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
