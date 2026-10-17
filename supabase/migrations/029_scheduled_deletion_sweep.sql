-- ============================================================
-- Make account deletion automatic: a daily scheduled sweep, with a run log.
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 028.
--
-- What was wrong (audit item 4.2). The privacy promise is "delete your
-- account and, after 30 days, it is really gone". Asking to delete only ever
-- PAUSES an account (profiles.deletion_requested_at, migration 018); the real
-- erasure lives in the edge function run-scheduled-deletions, which until now
-- ran only when an admin pressed a button on the Insights page. Nothing ran
-- it on a schedule, so the promise depended on someone remembering.
--
-- The fix:
--  1. A daily job at 00:00 UTC (pg_cron) calls that same function over HTTP
--     (pg_net). UTC on purpose: it never shifts with daylight saving, and the
--     30-day window is not sensitive to the hour. The function accepts either
--     an admin's signed-in call (the existing "Process Due Deletions" button,
--     kept as the manual fallback) or the scheduler's secret.
--  2. The scheduler's secret lives only in Supabase Vault (never in the
--     repo, never in the job text). public.verify_cron_secret() is how the
--     function checks it; only the service role may call it. The project
--     address and public key the job needs are Vault entries too, set once
--     per environment OUTSIDE this file (they differ between beta and
--     production), so this file is identical on both. If any of the three is
--     missing, the job writes a failed row to the run log instead of silently
--     doing nothing.
--  3. public.job_runs is the run log: every sweep, automatic or manual,
--     records when it started, how many accounts were due, how many were
--     erased, and any error. Nobody can read it directly (no policy at all);
--     public.admin_last_job_runs() hands an admin the latest eight, and the
--     Insights page shows them and warns when no automatic run has reported
--     in for over 26 hours. A run that never reached the function (the
--     network failed, the function is down) leaves NO row, which is exactly
--     what that warning is for.
--
-- Nothing here changes who can see or edit anything. Nothing in it deletes
-- anyone: the sweep logic is the function's, unchanged apart from a
-- 25-accounts-per-run brake and an overlap guard.
--
-- UNDO (any part on its own):
--   select cron.unschedule('run-scheduled-deletions');
--   drop function if exists public.call_deletion_sweep();
--   drop function if exists public.admin_last_job_runs(text);
--   drop function if exists public.verify_cron_secret(text);
--   drop table if exists public.job_runs;
--   (the extensions pg_cron and pg_net are left installed; harmless.)
-- ============================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create table if not exists public.job_runs (
  id           uuid primary key default gen_random_uuid(),
  job          text not null,
  triggered_by text not null check (triggered_by in ('cron', 'manual')),
  dry_run      boolean not null default false,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  ok           boolean,
  due          integer,
  processed    integer,
  failed       integer,
  error        text,
  detail       jsonb not null default '{}'::jsonb check (pg_column_size(detail) < 20000)
);
create index if not exists job_runs_job_started_idx on public.job_runs (job, started_at desc);
alter table public.job_runs enable row level security;
revoke all on public.job_runs from anon, authenticated;   -- and no policy: only the service role and the owner can touch it

create or replace function public.verify_cron_secret(p_secret text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_secret is not null
     and length(p_secret) >= 32
     and exists (select 1 from vault.decrypted_secrets s
                  where s.name = 'cron_secret' and s.decrypted_secret = p_secret)
$$;
revoke all on function public.verify_cron_secret(text) from public, anon, authenticated;
grant execute on function public.verify_cron_secret(text) to service_role;

create or replace function public.admin_last_job_runs(p_job text default 'run-scheduled-deletions')
returns table (triggered_by text, dry_run boolean, started_at timestamptz, finished_at timestamptz,
               ok boolean, due integer, processed integer, failed integer, error text)
language sql stable security definer set search_path = ''
as $$
  select r.triggered_by, r.dry_run, r.started_at, r.finished_at, r.ok, r.due, r.processed, r.failed, r.error
    from public.job_runs r
   where r.job = p_job and public.bb_is_admin()
   order by r.started_at desc
   limit 8
$$;
revoke all on function public.admin_last_job_runs(text) from public, anon;
grant execute on function public.admin_last_job_runs(text) to authenticated;

-- What the daily job runs. Reads three Vault entries (cron_secret, sweep_url, sweep_anon_key), all
-- set once per environment; with any missing it logs a failed run rather than doing nothing quietly.
create or replace function public.call_deletion_sweep() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_url    text;
  v_key    text;
  v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'sweep_url';
  select decrypted_secret into v_key    from vault.decrypted_secrets where name = 'sweep_anon_key';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';

  if v_url is null or v_key is null or v_secret is null then
    insert into public.job_runs (job, triggered_by, ok, finished_at, error)
    values ('run-scheduled-deletions', 'cron', false, now(),
            'The scheduler is not configured: a Vault entry (cron_secret, sweep_url or sweep_anon_key) is missing.');
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key,
                                  'x-cron-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end
$$;
revoke all on function public.call_deletion_sweep() from public, anon, authenticated;

-- Every day at 00:00 UTC. Scheduling by name replaces an existing job of the same name.
select cron.schedule('run-scheduled-deletions', '0 0 * * *', $job$select public.call_deletion_sweep()$job$);
