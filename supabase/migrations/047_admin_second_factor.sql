-- ============================================================
-- A second factor for the admin: a stolen password alone does nothing (audit items 12.2, 9.2, 7.5; part of 12.9)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 046.
--
-- What was wrong. One account is both the owner's journal and the power to see everyone's activity, change limits and roles, and start
-- account erasure, behind a password and nothing else. Anyone who learns the password has all of it.
--
-- What this does. Supabase can ask a person for a code from an authenticator app after the password (two-step sign-in). A session that
-- has passed that step carries "aal2" in its token; one that has not carries "aal1". This migration lets the database insist on aal2
-- for everything an admin can do, once the owner turns that on:
--  1. public.app_settings: a small closed table of switches (nobody outside can read or write it). One switch is added,
--     admin_requires_second_factor, OFF. Nothing changes for anyone until it is switched on.
--  2. public.bb_is_admin(), which every admin screen, admin function and the deletion function's manual run ask, now also asks
--     public.bb_second_factor_ok(): true when the switch is off, or the session has passed the second step. So with the switch ON an
--     admin who has only typed the password is, to the database, not an admin at all.
--  3. public.admin_set_second_factor_required(on): the only way to flip the switch from the app. It needs a session that has passed the
--     second step, and it refuses to turn the requirement ON unless the person has an authenticator app set up (so nobody can lock
--     themselves out). Turning it OFF also needs the second step.
--  4. public.admin_second_factor_state(): for the admin's page, so it can say "set up", "enter your code" or "on": whether the switch is on,
--     whether the caller has a second factor, and the session's level. It answers only for people on the admin list, whatever their level.
--  5. Changes to the switch are written to the admin audit log (migration 042).
--
-- Not done here: ordinary people do not get a second factor. Without the same insistence on every table and function it would only be
-- a screen in the app (anyone with the password could skip it by calling the service directly), so it is not offered until that is built.
--
-- UNDO:
--   drop trigger if exists audit_app_settings on public.app_settings;
--   create or replace function public.bb_is_admin() returns boolean language sql stable security definer set search_path to 'public', 'pg_temp'
--     as $$ select exists (select 1 from public.admins where user_id = auth.uid()); $$;
--   drop function if exists public.admin_set_second_factor_required(boolean), public.admin_second_factor_state(), public.bb_second_factor_ok();
--   drop table if exists public.app_settings;
--   (and put the audit_admin_change() body of migration 042 back to drop the app_settings branch)
-- ============================================================

create table if not exists public.app_settings (
  key        text primary key check (char_length(key) <= 64),
  value      text not null check (char_length(value) <= 200),
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;     -- no policy either: only the functions below reach it
insert into public.app_settings (key, value) values ('admin_requires_second_factor', 'off') on conflict (key) do nothing;

-- true when the second step is not required of admins, or this session has passed it
create or replace function public.bb_second_factor_ok() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select s.value from public.app_settings s where s.key = 'admin_requires_second_factor'), 'off') <> 'on'
      or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;
revoke all on function public.bb_second_factor_ok() from public, anon, authenticated;

create or replace function public.bb_is_admin() returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp'
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) and public.bb_second_factor_ok(); $$;

-- the only way to flip the switch from the app
create or replace function public.admin_set_second_factor_required(p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.bb_is_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'second_step_required' using errcode = '42501', hint = 'Enter the code from your authenticator app first.';
  end if;
  if p_on is true and not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified') then
    raise exception 'no_authenticator_set_up' using errcode = 'P0001', hint = 'Set up an authenticator app first, so you cannot lock yourself out.';
  end if;
  update public.app_settings set value = case when p_on is true then 'on' else 'off' end, updated_at = now()
   where key = 'admin_requires_second_factor';
end
$$;
revoke all on function public.admin_set_second_factor_required(boolean) from public, anon;
grant execute on function public.admin_set_second_factor_required(boolean) to authenticated;

-- what the admin's page needs to know; answers only for people on the admin list, at any session level
create or replace function public.admin_second_factor_state() returns table (required boolean, enrolled boolean, level text)
language sql stable security definer set search_path = ''
as $$
  select coalesce((select s.value from public.app_settings s where s.key = 'admin_requires_second_factor'), 'off') = 'on',
         exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'),
         coalesce(auth.jwt() ->> 'aal', 'aal1')
   where exists (select 1 from public.admins a where a.user_id = auth.uid())
$$;
revoke all on function public.admin_second_factor_state() from public, anon;
grant execute on function public.admin_second_factor_state() to authenticated;

-- a change to the switch is written to the admin audit log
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
  elsif tg_table_name = 'app_settings' then
    v_action := 'setting.changed';
    v_subject := new.key;
    v_detail := jsonb_build_object('was', old.value, 'now', new.value);
  else
    return null;
  end if;

  insert into public.admin_audit_log (actor, action, subject, detail)
  values (auth.uid(), v_action, v_subject, v_detail);
  return null;
end
$$;
revoke execute on function public.audit_admin_change() from public, anon, authenticated;

drop trigger if exists audit_app_settings on public.app_settings;
create trigger audit_app_settings after update on public.app_settings
  for each row when (old.value is distinct from new.value) execute function public.audit_admin_change();
