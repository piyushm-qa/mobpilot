-- The daily clean-up (functions/api/services/maintenance.ts), called by Supabase Cron at 03:00
-- India time (21:30 UTC). It also keeps the free project awake: Supabase pauses a free project
-- after a week without requests.
--
-- The function's address and the bearer secret live in Supabase Vault, set once per project
-- (docs/CLOUD_SERVER.md), never in this file:
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1', 'mobpilot_functions_url');
--   select vault.create_secret('<CRON_SECRET>', 'mobpilot_cron_secret');
-- Without them (the local stack) the job finds no address and does nothing.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

grant usage on schema cron to postgres;

create or replace function public.call_daily_cleanup()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  base text;
  secret text;
begin
  select decrypted_secret into base from vault.decrypted_secrets where name = 'mobpilot_functions_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'mobpilot_cron_secret';
  if base is null or secret is null then
    raise notice 'mobpilot daily clean-up: the address or the secret is not in Vault';
    return null;
  end if;
  return net.http_get(
    url := rtrim(base, '/') || '/api/internal/cleanup',
    headers := jsonb_build_object('Authorization', 'Bearer ' || secret),
    timeout_milliseconds := 120000
  );
end;
$$;

revoke all on function public.call_daily_cleanup() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'mobpilot-daily-cleanup';
select cron.schedule('mobpilot-daily-cleanup', '30 21 * * *', 'select public.call_daily_cleanup()');
