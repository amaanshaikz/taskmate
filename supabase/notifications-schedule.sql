-- Runs the notification sender every minute. Do this AFTER the app is deployed.
--
-- 1. Supabase → Database → Extensions: turn on "pg_cron" and "pg_net".
-- 2. Replace the two values below:
--      YOUR-APP-URL      your deployed address, e.g. https://taskmate.vercel.app (no trailing slash)
--      YOUR-CRON-SECRET  the same value as CRON_SECRET in your Vercel environment variables
-- 3. Run this in the SQL editor.
--
-- The address and secret are kept in Supabase Vault (encrypted), not in the job text.

select vault.create_secret('taskmate-lime.vercel.app', 'taskmate_app_url');
select vault.create_secret('de94cd50a66f47a541c575ca0241a7cfbc9ca0b642989946b5a9489dd254251f', 'taskmate_cron_secret');

select cron.schedule(
  'taskmate-notify',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'taskmate_app_url') || '/api/cron/notify',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'taskmate_cron_secret')
    ),
    timeout_milliseconds := 25000
  );
  $$
);

-- To check it's running:   select * from cron.job_run_details order by start_time desc limit 5;
-- To see the app's replies: select status_code, content from net._http_response order by created desc limit 5;
-- To stop it:              select cron.unschedule('taskmate-notify');
-- To change the address:   select vault.update_secret(
--                            (select id from vault.secrets where name = 'taskmate_app_url'), 'https://new-url');
