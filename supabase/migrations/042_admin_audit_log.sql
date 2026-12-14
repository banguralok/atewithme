-- ============================================================
-- A record of what admins do, that nobody can edit (audit items 12.4 and 7.11, first half)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 041.
--
-- What was missing. Nothing recorded who changed a role, a limit, a report or the blocked-email list, so a
-- hijacked or careless admin session would leave no trace. (Rate-limit changes had their own log since 035; the rest
-- had none; nothing was in one place.)
--
-- What this does:
--  1. public.admin_audit_log: one row per admin action (when, who, what, about whom, and a small detail). The
--     person is recorded by id only. Nobody can read or write it directly, and no row can be changed or deleted
--     (a trigger refuses, for everyone including the database owner; truncating the table still takes a deliberate
--     owner-level step that the audit review looks for). Rows are kept after the people in them are erased: they
--     hold ids, not details; the privacy page says so.
--  2. Triggers that write a row when any of these change, whoever changes them and however (through the app's admin
--     functions, the API or the SQL editor; a change made in the SQL editor shows with no actor):
--       roles (user_roles), who is an admin (admins), the limits and expiry settings (rate_limits), the blocked-email
--       list, a report being resolved, and a person's sharing being paused by someone other than themselves.
--     Nothing else is recorded: reading the admin screens is not logged (they show counts, not entries).
--  3. public.admin_list_audit_log(): the latest rows for an admin, newest first, with the actor's name when they
--     still have one. Only an admin can call it.
--  The edge function that erases accounts adds its own row when an admin starts a deletion run by hand (it knows
--  who; the database does not).
--
-- Not done here, and why: alerts to the admin or to a person about a new sign-in need a working email sender
-- (audit 6.1), which does not exist yet.
--
-- UNDO:
--   drop trigger if exists audit_user_roles on public.user_roles; drop trigger if exists audit_admins on public.admins;
--   drop trigger if exists audit_rate_limits on public.rate_limits; drop trigger if exists audit_blocked_domains on public.blocked_email_domains;
--   drop trigger if exists audit_reports on public.reports; drop trigger if exists audit_sharing_pause on public.profiles;
--   drop function if exists public.audit_admin_change(), public.admin_list_audit_log(integer), public.audit_log_append_only();
--   drop table if exists public.admin_audit_log;
-- ============================================================

create table if not exists public.admin_audit_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  actor   uuid,                                        -- null: the database owner or a script (no signed-in person)
  action  text not null check (char_length(action) <= 64),
  subject text check (char_length(subject) <= 200),
  detail  jsonb not null default '{}'::jsonb check (pg_column_size(detail) < 4000)
);
create index if not exists admin_audit_log_at_idx on public.admin_audit_log (at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;
grant select, insert on public.admin_audit_log to service_role;

-- nobody changes or removes a row
create or replace function public.audit_log_append_only() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'audit_log_is_append_only' using errcode = 'P0001';
end
$$;
revoke execute on function public.audit_log_append_only() from public, anon, authenticated;
drop trigger if exists a_append_only on public.admin_audit_log;
create trigger a_append_only before update or delete on public.admin_audit_log
  for each row execute function public.audit_log_append_only();

-- one function writes the row for every watched table
create or replace function public.audit_admin_change() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_action  text;
  v_subject text;
  v_detail  jsonb := '{}'::jsonb;
begin
  if tg_table_name = 'user_roles' then
    v_action := 'role.' || lower(tg_op);
    v_subject := coalesce(new.user_id, old.user_id)::text;
    v_detail := jsonb_build_object('role', coalesce(new.role, old.role));
    if tg_op = 'UPDATE' then v_detail := v_detail || jsonb_build_object('was', old.role); end if;
  elsif tg_table_name = 'admins' then
    v_action := case tg_op when 'INSERT' then 'admin.added' else 'admin.removed' end;
    v_subject := coalesce(new.user_id, old.user_id)::text;
  elsif tg_table_name = 'rate_limits' then
    v_action := 'limit.changed';
    v_subject := new.key;
    v_detail := jsonb_build_object(
      'was', jsonb_build_object('enabled', old.enabled, 'per_hour', old.per_hour, 'per_day', old.per_day, 'new_account_per_day', old.new_account_per_day, 'days', old.days),
      'now', jsonb_build_object('enabled', new.enabled, 'per_hour', new.per_hour, 'per_day', new.per_day, 'new_account_per_day', new.new_account_per_day, 'days', new.days));
  elsif tg_table_name = 'blocked_email_domains' then
    v_action := case tg_op when 'INSERT' then 'email_domain.blocked' else 'email_domain.unblocked' end;
    v_subject := coalesce(new.domain, old.domain);
  elsif tg_table_name = 'reports' then
    v_action := 'report.' || new.status;
    v_subject := new.id::text;
    v_detail := jsonb_build_object('reported', new.reported_id);
  elsif tg_table_name = 'profiles' then
    v_action := case when new.sharing_paused then 'sharing.paused_by_other' else 'sharing.resumed_by_other' end;
    v_subject := new.id::text;
  else
    return null;
  end if;

  insert into public.admin_audit_log (actor, action, subject, detail)
  values (auth.uid(), v_action, v_subject, v_detail);
  return null;
end
$$;
revoke execute on function public.audit_admin_change() from public, anon, authenticated;

drop trigger if exists audit_user_roles on public.user_roles;
create trigger audit_user_roles after insert or update or delete on public.user_roles
  for each row execute function public.audit_admin_change();

drop trigger if exists audit_admins on public.admins;
create trigger audit_admins after insert or delete on public.admins
  for each row execute function public.audit_admin_change();

drop trigger if exists audit_rate_limits on public.rate_limits;
create trigger audit_rate_limits after update on public.rate_limits
  for each row when (old.* is distinct from new.*) execute function public.audit_admin_change();

drop trigger if exists audit_blocked_domains on public.blocked_email_domains;
create trigger audit_blocked_domains after insert or delete on public.blocked_email_domains
  for each row execute function public.audit_admin_change();

drop trigger if exists audit_reports on public.reports;
create trigger audit_reports after update of status on public.reports
  for each row when (old.status is distinct from new.status) execute function public.audit_admin_change();

-- someone other than the person themselves paused or resumed their sharing (an admin acting on a report)
drop trigger if exists audit_sharing_pause on public.profiles;
create trigger audit_sharing_pause after update of sharing_paused on public.profiles
  for each row when (old.sharing_paused is distinct from new.sharing_paused and auth.uid() is distinct from new.id)
  execute function public.audit_admin_change();

-- the admin reads it
create or replace function public.admin_list_audit_log(p_limit integer default 100)
returns table (at timestamptz, actor uuid, actor_name text, action text, subject text, detail jsonb)
language sql stable security definer set search_path = ''
as $$
  select l.at, l.actor, nullif(btrim(p.name), ''), l.action, l.subject, l.detail
    from public.admin_audit_log l left join public.profiles p on p.id = l.actor
   where public.bb_is_admin()
   order by l.at desc, l.id desc
   limit greatest(1, least(coalesce(p_limit, 100), 500))
$$;
revoke all on function public.admin_list_audit_log(integer) from public, anon;
grant execute on function public.admin_list_audit_log(integer) to authenticated;
