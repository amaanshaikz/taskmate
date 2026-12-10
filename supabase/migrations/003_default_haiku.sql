-- Make Claude Haiku the default model. Run once in the Supabase SQL editor.
alter table public.profiles alter column default_model set default 'anthropic:claude-haiku-5-5';
update public.profiles set default_model = 'anthropic:claude-haiku-5-5';
