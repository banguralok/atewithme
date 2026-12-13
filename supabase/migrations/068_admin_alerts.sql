-- ============================================================
-- Alerts to the admin mailbox: a new sign-up, an error someone hit, a scheduled job that failed (owner's request 2026-12-13; audit 8.3 / 18.91)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 067.
--
-- What it is for. The owner hears about a problem today only from a user. This adds three kinds of alert, all delivered as one plain
-- e-mail to the admin mailbox (admin.atewithme@gmail.com) by the new edge function `notify-admin` (through Resend, the same sender that
-- sends the sign-up e-mails). A fourth thing, "the site is down", cannot come from inside the system that is down; it is an outside
-- uptime monitor (steps in supabase/ops/RUNBOOK.md).
--
-- How it works (the same road as push: a queue, filled by the database, drained by the function on a timer):
--  1. A NEW SIGN-UP. Every 5 minutes the database looks at the accounts created since its last alert; if there are any it queues ONE
--     alert: "N new account(s), total T". The first one goes out at once; after that, at most one every 2 hours (accounts made in
--     between wait, and are counted in the next one). There is no trigger on the sign-up itself, so an alert can never block or slow
--     anyone signing up. No name, e-mail address or any detail of the person is in it.
--  2. AN ERROR SOMEONE HIT. The pages send a scrubbed report to public.report_client_error(): the page's path (never its query or
--     fragment, which can carry a one-time sign-in token), the script file and line, a message with every address, token, number and
--     identifier blanked, and the kind of device (web, iPhone app, Android app). NO ACCOUNT IS STORED with a report (no user id, name or
--     e-mail), so the log has no person to erase. It is not anonymous in the strict sense: the ordinary speed limit records, as it does for
--     every other action, that an account made reports in a given hour (rate_counters, erased with the account), so the log is treated as
--     low-risk diagnostic data. Reports are deleted 30 days after the error last happened.
--     The same error is one row with a count, not one row each time. Only a signed-in person can
--     report (the signed-out can call no function that writes, migration 019/050), at most 20 an hour and 60 a day each (the ordinary rate
--     limit on the Rate limits page), and at most 200 different errors an hour in all, so nobody can fill the log or the mailbox.
--     Every 10 minutes new errors are turned into one alert, at most 10 listed, and at most one error alert every 2 hours (the first at
--     once). A message can still carry a fragment of what someone typed (an error such as "Unexpected token ... in JSON" quotes a few
--     characters of the text it choked on), so text between double quotes is blanked too; the rest is blanked by pattern only.
--  3. A SCHEDULED JOB THAT FAILED. Every 10 minutes (and at most one such alert every 30 minutes) the database looks, in its own
--     records only, for: scheduler jobs that failed, jobs that
--     wrote a failed row to the run log, pushes given up on after four tries, and calls from the scheduler to a function that came back
--     with an error. (Functions that are called by the app, such as the AI and the place look-up, are not watched here: the app
--     already shows the person the failure; the error reports above catch what reaches the screen.)
--  4. THE MAILBOX IS PROTECTED. The function sends at most 10 e-mails in any 24 hours (counted in the database, not in the function),
--     the alerts share the Resend account that sends the sign-up e-mails, so a storm of errors or of bot sign-ups must never use up
--     the daily allowance and stop real people being sent their confirmation. Sign-up and error alerts may use only the first 7 of
--     the 10; the last 3 are kept for server problems, which matter most. The rest wait in the queue (sent only while under 3 days old,
--     cleared after 14 days).
--     A failed send never counts as a sent e-mail, and the function's own "e-mail not sent" answer is not turned into a new alert
--     (an alert about a broken mailbox cannot be mailed; look at last_error in admin_alerts, see the runbook).
--
-- Tables (all closed: row-level security on, nothing granted to anyone signed in or out; only the functions below touch them):
--   admin_alert_state, admin_alerts (the queue), admin_alert_mail (what was sent, for the daily cap), client_error_log.
-- Functions for the app (signed-in only): report_client_error(). Everything else is for the scheduler or the edge function only.
-- Nothing in the app can read the tables; nothing is shown on Insights.
--
-- Nothing is sent until the owner sets the function's secret RESEND_API_KEY and deploys notify-admin. Until then the queue only fills
-- and is cleared after 14 days, and the minute job does nothing, and says nothing. The function URL is derived from the push function's
-- Vault entry `push_url` (the same project's address), so there is nothing new to set per environment.
--
-- Not changed: who can read or write what in any existing table (every rule from 001 to 067 is untouched).
--
-- UNDO:
--   select cron.unschedule(jobname) from cron.job where jobname in ('admin-alert-signups', 'admin-alert-errors', 'admin-alert-health',
--     'admin-alert-send', 'admin-alert-purge');
--   drop function if exists public.report_client_error(text, text, text, text, text);
--   drop function if exists public.scrub_report_text(text, integer);
--   drop function if exists public.generate_signup_alerts(), public.generate_error_alerts(), public.generate_health_alerts(),
--     public.call_admin_alert_sender(), public.claim_admin_alerts(integer), public.finish_admin_alerts(bigint[], text),
--     public.purge_admin_alerts();
--   drop table if exists public.admin_alerts, public.admin_alert_mail, public.admin_alert_state, public.client_error_log;
--   delete from public.rate_limits where key = 'client_error_reports';
--   delete from public.rate_counters where key = 'client_error_reports';
-- ============================================================

-- ---------- 1. the tables, all closed ----------
create table if not exists public.admin_alert_state (
  key       text primary key,
  ts        timestamptz not null default now()
);

create table if not exists public.admin_alerts (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('signup', 'error', 'health')),
  body        text not null check (char_length(body) between 1 and 2000),
  created_at  timestamptz not null default now(),
  send_after  timestamptz not null default now(),
  sent_at     timestamptz,
  attempts    smallint not null default 0,
  last_error  text check (last_error is null or char_length(last_error) <= 300)
);
create index if not exists admin_alerts_waiting on public.admin_alerts (id) where sent_at is null;

create table if not exists public.admin_alert_mail (
  id        bigint generated always as identity primary key,
  sent_at   timestamptz not null default now(),
  alerts    integer not null check (alerts >= 1)
);
create index if not exists admin_alert_mail_sent on public.admin_alert_mail (sent_at);

create table if not exists public.client_error_log (
  signature       text primary key,
  page            text not null check (char_length(page) <= 80),
  source          text not null check (char_length(source) <= 110),
  message         text not null check (char_length(message) <= 240),
  kind            text not null check (kind in ('error', 'promise')),
  platform        text not null check (platform in ('web', 'ios', 'android')),
  first_seen      timestamptz not null default now(),
  last_seen       timestamptz not null default now(),
  count           integer not null default 1 check (count >= 1),
  alerted_at      timestamptz,
  alerted_count   integer not null default 0
);
create index if not exists client_error_log_first_seen on public.client_error_log (first_seen);
create index if not exists client_error_log_unalerted on public.client_error_log (last_seen) where alerted_at is null;

alter table public.admin_alert_state enable row level security;
alter table public.admin_alerts      enable row level security;
alter table public.admin_alert_mail  enable row level security;
alter table public.client_error_log  enable row level security;
revoke all on public.admin_alert_state, public.admin_alerts, public.admin_alert_mail, public.client_error_log from anon, authenticated;

-- ---------- 2. the person's own limit on reports (the ordinary rate limit; cannot be switched off) ----------
insert into public.rate_limits
  (key, label, description, windows, mode, can_disable, per_hour, per_day, new_account_per_day,
   default_per_hour, default_per_day, default_new_account_per_day, sort_order)
values
  ('client_error_reports', 'Error reports',
   'Times one person''s pages can report an error to the admin. Each report is scrubbed of anything personal. Not switched off, so one broken page cannot fill the log.',
   'hour_day', 'refuse', false, 20, 60, null, 20, 60, null, 116)
on conflict (key) do nothing;

-- ---------- 3. blanking anything personal in a piece of text ----------
-- Control characters (including line breaks) become spaces, then: web addresses, e-mail addresses, identifiers (uuids), long unbroken
-- strings (tokens, keys), and runs of six or more digits are blanked, then it is shortened.
create or replace function public.scrub_report_text(p_text text, p_max integer default 240)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v text := coalesce(p_text, '');
begin
  v := regexp_replace(v, '[[:cntrl:]]+', ' ', 'g');
  v := regexp_replace(v, '(https?|ftp|file|blob|data|capacitor|ionic)://[^[:space:]]*', '[url]', 'gi');
  v := regexp_replace(v, 'data:[^[:space:]]*', '[data]', 'gi');
  v := regexp_replace(v, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g');
  v := regexp_replace(v, '"[^"]*"', '[text]', 'g');
  v := regexp_replace(v, '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}', '[id]', 'g');
  v := regexp_replace(v, '[A-Za-z0-9_-]{32,}', '[token]', 'g');
  v := regexp_replace(v, '[0-9]{6,}', '[number]', 'g');
  v := regexp_replace(v, '[[:space:]]+', ' ', 'g');
  return left(btrim(v), greatest(1, least(coalesce(p_max, 240), 240)));
end
$$;
revoke execute on function public.scrub_report_text(text, integer) from public, anon, authenticated;

-- ---------- 4. the pages report an error (signed-in only; it never raises an error of its own) ----------
create or replace function public.report_client_error(p_page text, p_source text, p_message text, p_kind text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_msg text;
  v_page text;
  v_src text;
  v_kind text;
  v_plat text;
  v_sig text;
  v_recent integer;
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  -- From here nothing may raise: reporting an error must never become an error.
  begin
    if not public.bb_rate_take(v_uid, 'client_error_reports', '') then return; end if;
    v_msg := public.scrub_report_text(p_message, 240);
    if v_msg = '' then return; end if;
    v_page := case when p_page ~ '^/[A-Za-z0-9._/-]{0,78}$' then p_page else '/' end;
    v_src  := case when p_source ~ '^[A-Za-z0-9._/-]{1,100}(:[0-9]{1,6})?$' then p_source else 'unknown' end;
    v_kind := case when p_kind = 'promise' then 'promise' else 'error' end;
    v_plat := case when p_platform in ('ios', 'android') then p_platform else 'web' end;
    v_sig  := md5(v_page || '|' || v_src || '|' || v_msg);
    if not exists (select 1 from public.client_error_log where signature = v_sig) then
      select count(*) into v_recent from public.client_error_log where first_seen > now() - interval '1 hour';
      if v_recent >= 200 then return; end if;
    end if;
    insert into public.client_error_log (signature, page, source, message, kind, platform)
    values (v_sig, v_page, v_src, v_msg, v_kind, v_plat)
    on conflict (signature) do update
      set last_seen = now(), count = least(public.client_error_log.count + 1, 1000000);
  exception when others then
    null;
  end;
end
$$;
revoke execute on function public.report_client_error(text, text, text, text, text) from public, anon;
grant  execute on function public.report_client_error(text, text, text, text, text) to authenticated;

-- ---------- 5. alert: new sign-ups (no trigger on sign-up; the database looks) ----------
-- The first run only sets the starting point (so it never reports the past). It looks back to a minute ago, never to this instant, so an
-- account whose sign-up is still being saved cannot be missed.
create or replace function public.generate_signup_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from timestamptz;
  v_to   timestamptz := now() - interval '1 minute';
  v_new  integer;
  v_total integer;
begin
  select s.ts into v_from from public.admin_alert_state s where s.key = 'signups_seen';
  if v_from is null then
    insert into public.admin_alert_state (key, ts) values ('signups_seen', v_to) on conflict (key) do nothing;
    return 0;
  end if;
  -- at most one sign-up alert every 2 hours; accounts made meanwhile stay after the bookmark and are counted in the next one
  if exists (select 1 from public.admin_alert_state s where s.key = 'signups_alerted' and s.ts > now() - interval '2 hours') then return 0; end if;
  select count(*) into v_new from public.profiles p
   where p.created_at > v_from and p.created_at <= v_to
     and not exists (select 1 from public.admins a where a.user_id = p.id);
  update public.admin_alert_state set ts = greatest(v_from, v_to) where key = 'signups_seen';
  if v_new = 0 then return 0; end if;
  select count(*) into v_total from public.profiles p where not exists (select 1 from public.admins a where a.user_id = p.id);
  insert into public.admin_alerts (kind, body)
  values ('signup', format('%s new account%s since the last sign-up alert. Accounts in all: %s. (An account is counted when someone signs up, before they confirm their e-mail.)',
                           v_new, case when v_new = 1 then '' else 's' end, v_total));
  insert into public.admin_alert_state (key, ts) values ('signups_alerted', now()) on conflict (key) do update set ts = excluded.ts;
  return 1;
end
$$;
revoke execute on function public.generate_signup_alerts() from public, anon, authenticated;

-- ---------- 6. alert: errors people hit ----------
create or replace function public.generate_error_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lines text;
  v_n integer;
  v_more integer;
begin
  -- at most one error alert every 2 hours; errors seen meanwhile stay unalerted and go into the next one
  if exists (select 1 from public.admin_alert_state s where s.key = 'errors_alerted' and s.ts > now() - interval '2 hours') then return 0; end if;
  with due as (
    select signature, page, source, message, platform, count
      from public.client_error_log
     where alerted_at is null
        or (alerted_at < now() - interval '24 hours' and count >= alerted_count + 10)
     order by last_seen desc
     limit 10
  ), marked as (
    update public.client_error_log l set alerted_at = now(), alerted_count = l.count
      from due where l.signature = due.signature
    returning due.page, due.source, due.message, due.platform, due.count
  )
  select string_agg(format('- [%s] %s  %s: %s (seen %s time%s)', platform, page, source, message, count, case when count = 1 then '' else 's' end), E'\n'),
         count(*)
    into v_lines, v_n from marked;
  if coalesce(v_n, 0) = 0 then return 0; end if;
  select count(*) into v_more from public.client_error_log
   where alerted_at is null or (alerted_at < now() - interval '24 hours' and count >= alerted_count + 10);
  insert into public.admin_alerts (kind, body)
  values ('error', left(format('%s error%s people hit (the page, the file and line, and a message with anything personal blanked):%s%s%s',
                               v_n, case when v_n = 1 then '' else 's' end, E'\n', v_lines,
                               case when v_more > 0 then format(E'\n...and %s more waiting for the next error alert.', v_more) else '' end), 2000));
  insert into public.admin_alert_state (key, ts) values ('errors_alerted', now()) on conflict (key) do update set ts = excluded.ts;
  return 1;
end
$$;
revoke execute on function public.generate_error_alerts() from public, anon, authenticated;

-- ---------- 7. alert: something on the server side failed (read from the database's own records only) ----------
create or replace function public.generate_health_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from timestamptz;
  v_to   timestamptz := now() - interval '1 minute';
  v_lines text[] := '{}';
  r record;
begin
  select s.ts into v_from from public.admin_alert_state s where s.key = 'health_seen';
  if v_from is null then
    insert into public.admin_alert_state (key, ts) values ('health_seen', v_to) on conflict (key) do nothing;
    return 0;
  end if;
  -- at most one server-problem alert every 30 minutes; problems seen meanwhile stay after the bookmark and are listed in the next one
  if exists (select 1 from public.admin_alert_state s where s.key = 'health_alerted' and s.ts > now() - interval '30 minutes') then return 0; end if;
  update public.admin_alert_state set ts = greatest(v_from, v_to) where key = 'health_seen';

  -- scheduler jobs that failed
  for r in
    select d.jobid, public.scrub_report_text(d.return_message, 120) as msg, j.jobname
      from cron.job_run_details d left join cron.job j on j.jobid = d.jobid
     where d.status = 'failed' and d.end_time > v_from and d.end_time <= v_to
     order by d.end_time desc limit 5
  loop
    v_lines := v_lines || format('- The scheduled job "%s" failed: %s', coalesce(r.jobname, r.jobid::text), r.msg);
  end loop;

  -- jobs that wrote a failed row to the run log
  for r in
    select j.job, public.scrub_report_text(j.error, 120) as msg
      from public.job_runs j
     where j.ok = false and j.started_at > v_from and j.started_at <= v_to
     order by j.started_at desc limit 5
  loop
    v_lines := v_lines || format('- The job "%s" reported a failure: %s', r.job, r.msg);
  end loop;

  -- pushes given up on after four tries
  select count(*) into r from public.push_outbox o
   where o.sent_at is null and o.attempts >= 4
     and o.send_after - interval '10 minutes' > v_from and o.send_after - interval '10 minutes' <= v_to;   -- the time of its last try
  if r.count > 0 then
    v_lines := v_lines || format('- %s push notification%s could not be delivered after four tries.', r.count, case when r.count = 1 then '' else 's' end);
  end if;

  -- calls from the scheduler to a function that came back with an error (or never came back)
  select count(*) as n,
         string_agg(distinct coalesce(x.status_code::text, case when x.timed_out then 'timeout' else 'no answer' end), ', ') as statuses
    into r
    from net._http_response x
   where x.created > v_from and x.created <= v_to
     and (x.timed_out or x.error_msg is not null or x.status_code is null or x.status_code >= 400)
     and coalesce(x.content, '') not like '%The e-mail was not sent%';   -- the mail function's own failure answer: a broken mailbox cannot be reported by mail (see admin_alerts.last_error)
  if r.n > 0 then
    v_lines := v_lines || format('- %s call%s from the scheduler to a server function failed (answers: %s).', r.n, case when r.n = 1 then '' else 's' end, r.statuses);
  end if;

  if array_length(v_lines, 1) is null then return 0; end if;
  insert into public.admin_alerts (kind, body)
  values ('health', left('Something failed on the server side:' || E'\n' || array_to_string(v_lines, E'\n'), 2000));
  insert into public.admin_alert_state (key, ts) values ('health_alerted', now()) on conflict (key) do update set ts = excluded.ts;
  return 1;
end
$$;
revoke execute on function public.generate_health_alerts() from public, anon, authenticated;

-- ---------- 8. the sender's calls (the edge function only) ----------
create or replace function public.claim_admin_alerts(p_limit integer default 50)
returns table (id bigint, kind text, body text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sent integer;
begin
  -- the daily allowance, counted here so the function cannot be talked out of it; the last 3 of the 10 are for server problems only
  select count(*) into v_sent from public.admin_alert_mail m where m.sent_at > now() - interval '24 hours';
  if v_sent >= 10 then
    return;
  end if;
  return query
  with picked as (
    select a.id from public.admin_alerts a
     where a.sent_at is null and a.send_after <= now() and a.attempts < 4 and a.created_at > now() - interval '3 days'
       and (v_sent < 7 or a.kind = 'health')
     order by a.id limit greatest(1, least(coalesce(p_limit, 50), 50)) for update skip locked
  ), marked as (
    update public.admin_alerts a set attempts = a.attempts + 1, send_after = now() + interval '10 minutes'
      from picked where a.id = picked.id
    returning a.id, a.kind, a.body, a.created_at
  )
  select m.id, m.kind, m.body, m.created_at from marked m order by m.id;
end
$$;
revoke execute on function public.claim_admin_alerts(integer) from public, anon, authenticated;
grant  execute on function public.claim_admin_alerts(integer) to service_role;

create or replace function public.finish_admin_alerts(p_ids bigint[], p_error text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_ids is null or array_length(p_ids, 1) is null then return; end if;
  if p_error is null then
    update public.admin_alerts set sent_at = now(), last_error = null where id = any (p_ids) and sent_at is null;
    insert into public.admin_alert_mail (alerts) values (array_length(p_ids, 1));
  else
    update public.admin_alerts set last_error = left(p_error, 300) where id = any (p_ids) and sent_at is null;
  end if;
end
$$;
revoke execute on function public.finish_admin_alerts(bigint[], text) from public, anon, authenticated;
grant  execute on function public.finish_admin_alerts(bigint[], text) to service_role;

-- What the 5-minute job runs: wake the edge function when an alert is waiting and the day's allowance is not used up. The function's
-- address is the push function's address with the name changed, so it is always this project's own. Anything missing means "not switched
-- on here": it does nothing and says nothing.
create or replace function public.call_admin_alert_sender()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_key text;
  v_secret text;
  v_sent integer;
begin
  select count(*) into v_sent from public.admin_alert_mail m where m.sent_at > now() - interval '24 hours';
  if v_sent >= 10 then return; end if;
  if not exists (select 1 from public.admin_alerts a where a.sent_at is null and a.send_after <= now() and a.attempts < 4 and a.created_at > now() - interval '3 days'
                    and (v_sent < 7 or a.kind = 'health')) then return; end if;
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'push_url';
  select decrypted_secret into v_key    from vault.decrypted_secrets where name = 'sweep_anon_key';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_key is null or v_secret is null or v_url !~ '/send-push$' then return; end if;
  perform net.http_post(url := regexp_replace(v_url, '/send-push$', '/notify-admin'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key, 'x-cron-secret', v_secret),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end
$$;
revoke execute on function public.call_admin_alert_sender() from public, anon, authenticated;

-- ---------- 9. keep it small ----------
create or replace function public.purge_admin_alerts()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.admin_alerts       where created_at < now() - interval '14 days';
  delete from public.admin_alert_mail   where sent_at    < now() - interval '7 days';
  delete from public.client_error_log   where last_seen  < now() - interval '30 days';
$$;
revoke execute on function public.purge_admin_alerts() from public, anon, authenticated;

select cron.schedule('admin-alert-signups', '*/5 * * * *',    $job$select public.generate_signup_alerts()$job$);
select cron.schedule('admin-alert-errors',  '1-59/10 * * * *', $job$select public.generate_error_alerts()$job$);
select cron.schedule('admin-alert-health',  '3-59/10 * * * *', $job$select public.generate_health_alerts()$job$);
select cron.schedule('admin-alert-send',    '2-59/5 * * * *',  $job$select public.call_admin_alert_sender()$job$);
select cron.schedule('admin-alert-purge',   '23 3 * * *',      $job$select public.purge_admin_alerts()$job$);
