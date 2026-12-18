-- Taskmate migration 006: lets the activity log record AI drawings on Plan boards,
-- so "Undo" works for them. Safe to run more than once.

alter table public.activity_log drop constraint if exists activity_log_entity_check;
alter table public.activity_log
  add constraint activity_log_entity_check check (entity in ('task','category','board'));
