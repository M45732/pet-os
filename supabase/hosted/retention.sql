-- Retention sweeps on a hosted project (docs/DEPLOYMENT.md, docs/PRIVACY.md). Run by the workflow
-- "Supabase setup" after the migrations; safe to repeat, because cron.schedule replaces a job of
-- the same name. Not a migration: plain PostgreSQL in the tests has no pg_cron.
create extension if not exists pg_cron;
select cron.schedule('purge-command-requests', '17 * * * *',
  $$select public.app_purge_expired_command_requests()$$);
select cron.schedule('purge-events', '23 3 * * *', $$select public.app_purge_old_events()$$);
select cron.schedule('purge-billing-events', '41 4 * * *', $$select public.app_purge_billing_events()$$);
