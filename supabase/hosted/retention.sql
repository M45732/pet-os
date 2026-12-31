-- Retention sweeps on a hosted project (docs/DEPLOYMENT.md, docs/PRIVACY.md). Run by the workflow
-- "Supabase setup" after the migrations; safe to repeat, because cron.schedule replaces a job of
-- the same name. Not a migration: plain PostgreSQL in the tests has no pg_cron.
-- One statement, because `supabase db query` runs it as a prepared statement.
do $setup$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('purge-command-requests', '17 * * * *',
    'select public.app_purge_expired_command_requests()');
  perform cron.schedule('purge-events', '23 3 * * *', 'select public.app_purge_old_events()');
  perform cron.schedule('purge-billing-events', '41 4 * * *',
    'select public.app_purge_billing_events()');
  perform cron.schedule('purge-pc-commands', '53 3 * * *',
    'select public.app_purge_pc_commands()');
end
$setup$;
