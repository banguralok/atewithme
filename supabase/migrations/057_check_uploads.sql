-- ============================================================
-- Check every stored upload by what it really is, and strip hidden details from pictures (audit 16.6)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 056 (or 053 on a stage that does not have 055/056).
-- Deploy the edge function supabase/functions/check-uploads (BOTH files) to the same project.
--
-- What was wrong. The photos bucket refuses files over 2 MB and types outside a short list (migration 028), but Storage believes the
-- type the uploader DECLARES. A person calling the storage API directly could store any bytes under an allowed label, and a raw
-- camera photo kept its hidden details (exact GPS position, device) for everyone it was shared with. The app redraws each photo on
-- the phone first, which drops all of that, but that is a courtesy of the app, not a rule of the server.
--
-- What this does. Gives the new edge function check-uploads what it needs:
--  1. public.upload_checks: one row per checked file (what it was declared as, what it really is, what was done, when). Nobody can
--     read or write it from the app (RLS on, no policy). A row goes with the person (on delete cascade), is dropped when its file is
--     gone, and a "removed" record is kept for 90 days as the evidence of what was refused.
--  2. public.pending_upload_checks(): the files nobody has checked yet, or whose bytes changed since the last check (a replaced
--     file bumps updated_at, so swapping a clean picture for something else later is caught too). A file must have been still for
--     two minutes (an upload in flight is never judged). Service role only.
--  3. public.upload_check_current(), public.record_upload_check(), public.prune_upload_checks(): the function asks whether a file is
--     still the version it read, writes down what it did, and tidies the log. Service role only.
--  4. public.call_upload_check() and a job every ten minutes (pg_cron + pg_net) that calls the function, the same way migration 029
--     calls the deletion sweep. It reuses 029's three Vault entries (cron_secret, sweep_url, sweep_anon_key): the function address
--     is the deletion sweep's with the function name swapped, so nothing new has to be set per environment. If any is missing the job
--     writes ONE failed row a day to the run log (public.job_runs, job 'check-uploads') rather than failing silently or every ten minutes.
--
-- The first run also checks every file already stored. Nothing is deleted over a doubt: a file whose first bytes say it is a picture
-- but whose inside cannot be read is left as it is and logged.
--
-- Not changed: who may upload what, the 2 MB limit, the types list, the 250 MB per person. The app is untouched.
--
-- UNDO (any part on its own):
--   select cron.unschedule('check-uploads');
--   drop function if exists public.call_upload_check();
--   drop function if exists public.prune_upload_checks();
--   drop function if exists public.record_upload_check(uuid, text, text, text, text, text, timestamptz);
--   drop function if exists public.upload_check_current(uuid, timestamptz);
--   drop function if exists public.pending_upload_checks(interval, integer);
--   drop table if exists public.upload_checks;
-- ============================================================

create table if not exists public.upload_checks (
  object_id         uuid primary key,
  name              text not null,
  owner_id          uuid references auth.users (id) on delete cascade,
  declared          text,
  detected          text,
  outcome           text not null check (outcome in ('ok', 'stripped', 'removed', 'kept_unparsed', 'not_stripped', 'too_large')),
  note              text check (length(note) <= 500),
  object_updated_at timestamptz not null,
  checked_at        timestamptz not null default now()
);
create index if not exists upload_checks_owner_idx on public.upload_checks (owner_id);
alter table public.upload_checks enable row level security;
revoke all on public.upload_checks from anon, authenticated;   -- and no policy: only the service role and the owner can touch it

-- Files to look at: never checked, or changed since. Oldest first. Service role only.
create or replace function public.pending_upload_checks(p_min_age interval default interval '2 minutes', p_limit integer default 20)
returns table (object_id uuid, name text, declared text, size bigint, updated_at timestamptz, cache_control text)
language sql stable security definer set search_path = ''
as $$
  select o.id, o.name::text, o.metadata ->> 'mimetype', nullif(o.metadata ->> 'size', '')::bigint,
         o.updated_at, o.metadata ->> 'cacheControl'
    from storage.objects o
    left join public.upload_checks c on c.object_id = o.id
   where o.bucket_id = 'photos'
     and o.name !~ '(^|/)\.emptyFolderPlaceholder$'
     and o.metadata is not null
     and (c.object_id is null or o.updated_at > c.object_updated_at)
     and greatest(o.created_at, o.updated_at) < now() - greatest(coalesce(p_min_age, interval '2 minutes'), interval '1 minute')
   order by o.updated_at, o.id
   limit greatest(1, least(coalesce(p_limit, 20), 100))
$$;
revoke all on function public.pending_upload_checks(interval, integer) from public, anon, authenticated;
grant execute on function public.pending_upload_checks(interval, integer) to service_role;

-- Is this still the version of the file that was read?
create or replace function public.upload_check_current(p_id uuid, p_updated_at timestamptz) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from storage.objects o where o.id = p_id and o.bucket_id = 'photos' and o.updated_at = p_updated_at)
$$;
revoke all on function public.upload_check_current(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.upload_check_current(uuid, timestamptz) to service_role;

-- Writes down what was done. The owner is the first folder of the path when that is a person who exists.
create or replace function public.record_upload_check(p_object_id uuid, p_name text, p_declared text, p_detected text, p_outcome text,
                                                      p_note text, p_updated_at timestamptz) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_first text := split_part(p_name, '/', 1);
  v_owner uuid;
begin
  if v_first ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select u.id into v_owner from auth.users u where u.id = v_first::uuid;
  end if;
  insert into public.upload_checks (object_id, name, owner_id, declared, detected, outcome, note, object_updated_at, checked_at)
  values (p_object_id, p_name, v_owner, left(p_declared, 200), p_detected, p_outcome, left(p_note, 500), p_updated_at, now())
  on conflict (object_id) do update
     set name = excluded.name, owner_id = excluded.owner_id, declared = excluded.declared, detected = excluded.detected,
         outcome = excluded.outcome, note = excluded.note, object_updated_at = excluded.object_updated_at, checked_at = now();
end
$$;
revoke all on function public.record_upload_check(uuid, text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_upload_check(uuid, text, text, text, text, text, timestamptz) to service_role;

-- Drops the record of a file that is gone (the file is the reason the row exists), and a "removed" record after 90 days.
create or replace function public.prune_upload_checks() returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.upload_checks c
   where (c.outcome <> 'removed' or c.owner_id is null) and not exists (select 1 from storage.objects o where o.id = c.object_id)
      or (c.outcome = 'removed' and c.checked_at < now() - interval '90 days');
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
revoke all on function public.prune_upload_checks() from public, anon, authenticated;
grant execute on function public.prune_upload_checks() to service_role;

-- What the ten-minute job runs. Same three Vault entries as call_deletion_sweep() (migration 029); the address is that function's with
-- the name swapped.
create or replace function public.call_upload_check() returns void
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

  if v_url is null or v_key is null or v_secret is null or position('run-scheduled-deletions' in v_url) = 0 then
    if not exists (select 1 from public.job_runs r where r.job = 'check-uploads' and r.ok = false and r.started_at > now() - interval '1 day') then
      insert into public.job_runs (job, triggered_by, ok, finished_at, error)
      values ('check-uploads', 'cron', false, now(),
              'The scheduler is not configured: a Vault entry (cron_secret, sweep_url or sweep_anon_key) is missing, or sweep_url is not the deletion sweep''s address.');
    end if;
    return;
  end if;

  perform net.http_post(
    url := replace(v_url, 'run-scheduled-deletions', 'check-uploads'),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key,
                                  'x-cron-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end
$$;
revoke all on function public.call_upload_check() from public, anon, authenticated;

-- Every ten minutes. Scheduling by name replaces an existing job of the same name.
select cron.schedule('check-uploads', '*/10 * * * *', $job$select public.call_upload_check()$job$);
