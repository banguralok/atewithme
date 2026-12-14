-- ============================================================
-- Accounts are for people 18 or older, and the person says so, once, in a record we keep
-- (audit items 3.2, 3.3 and 10.3).
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 037.
--
-- What was wrong. Nothing asked anyone to agree to anything or to say how old they are, and nothing recorded
-- either. The Terms and the Privacy Policy now say "18 or older"; this makes the database hold the line, so a
-- script that calls the sign-up address directly cannot skip the question the sign-up page asks.
--
-- What this does:
--  1. public.legal_acceptances: one row per person per version of the Terms and Privacy Policy they agreed to
--     (the version is the "Last updated" date on those pages), with the youngest age they confirmed, how (at
--     sign-up, or on the agreement page for an account that already existed) and when (the database's clock,
--     never the app's). A person can read their own rows. Nobody can write to it except through the two
--     functions below. Deleted with the account.
--  2. current_legal_version() and current_legal_min_age(): the one place the version and the age live on the
--     database side. Changing the Terms in a way people must agree to again means a new migration that changes
--     the first (and the date on the pages and in js/auth.js; tests/legal-gate.test.mjs fails until all agree).
--  3. A guard on every account created through the sign-up service (the role the auth service uses): it is
--     refused unless the request says age_confirmed = true and names the current version. Rows created by the
--     database owner (the SQL editor, migrations, seeds, the test kit) are not checked, unless the setting
--     atewithme.enforce_legal_signup is 'on' for that statement. The setting can only ADD the check; the test
--     kit uses it, because the database owner cannot act as the auth service's role.
--     A person made by hand in the dashboard therefore needs this "User Metadata":
--       {"age_confirmed": true, "legal_version": "<current version>"}   (see supabase/RELEASING.md)
--  4. A recorder: when a valid sign-up goes through, the row in (1) is written in the same step.
--  5. accept_legal_terms(version, age_confirmed, terms_agreed): what the agreement page calls for an account
--     that already exists. It refuses a stale version, an unticked box, or no sign-in, and a second call for the
--     same version changes nothing.
--
-- Not changed: who can read or write anything else. Existing accounts keep working here; the app asks them to
-- agree on their next visit (js/auth.js sends them to agree.html). The database does not yet stop an EXISTING
-- account that never agreed from writing; that is a deliberate later step (a cut-off date), see the audit.
--
-- ORDER OF RELEASE. Once this is on production, the live sign-up page of the PREVIOUS app version is refused
-- (it does not send the confirmation). Apply this at the deploy, not days before it.
--
-- UNDO (in this order):
--   drop trigger if exists a_legal_signup_guard on auth.users;
--   drop trigger if exists on_auth_user_legal on auth.users;
--   drop function if exists public.legal_signup_guard(), public.legal_signup_record(),
--     public.accept_legal_terms(text, boolean, boolean), public.current_legal_version(), public.current_legal_min_age();
--   drop table if exists public.legal_acceptances;
-- ============================================================

-- ---------- the version and the age ----------
create or replace function public.current_legal_version() returns text
language sql immutable set search_path = ''
as $$ select '2026-10-21'::text $$;

create or replace function public.current_legal_min_age() returns integer
language sql immutable set search_path = ''
as $$ select 18 $$;

-- ---------- who agreed to what, when ----------
create table if not exists public.legal_acceptances (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  version     text not null check (version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  min_age     integer not null check (min_age between 13 and 99),
  source      text not null check (source in ('signup', 'agree_page')),
  accepted_at timestamptz not null default now(),
  unique (user_id, version)
);
alter table public.legal_acceptances enable row level security;
revoke all on public.legal_acceptances from anon, authenticated;
grant select on public.legal_acceptances to authenticated;

drop policy if exists "legal_acceptances: read own" on public.legal_acceptances;
create policy "legal_acceptances: read own" on public.legal_acceptances
  for select to authenticated
  using (user_id = (select auth.uid()));
-- No insert, update or delete policy and no grant: rows arrive only through the functions below.

-- ---------- the guard on sign-up ----------
-- Runs as whoever runs the INSERT. The auth service connects as supabase_auth_admin; the database owner (SQL
-- editor, migrations, seeds, the test kit) does not, and is not checked unless the setting below is switched on.
create or replace function public.legal_signup_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user = 'supabase_auth_admin'
     or coalesce(current_setting('atewithme.enforce_legal_signup', true), '') = 'on' then
    if coalesce(new.raw_user_meta_data ->> 'age_confirmed', '') <> 'true'
       or coalesce(new.raw_user_meta_data ->> 'legal_version', '') <> public.current_legal_version() then
      raise exception 'legal_confirmation_required'
        using errcode = 'P0001',
              hint = 'An account needs the age confirmation and the current Terms version.';
    end if;
  end if;
  return new;
end
$$;
revoke execute on function public.legal_signup_guard() from public, anon, authenticated;

drop trigger if exists a_legal_signup_guard on auth.users;
create trigger a_legal_signup_guard before insert on auth.users
  for each row execute function public.legal_signup_guard();

-- ---------- the record of a valid sign-up ----------
create or replace function public.legal_signup_record() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(new.raw_user_meta_data ->> 'age_confirmed', '') = 'true'
     and coalesce(new.raw_user_meta_data ->> 'legal_version', '') = public.current_legal_version() then
    insert into public.legal_acceptances (user_id, version, min_age, source)
    values (new.id, public.current_legal_version(), public.current_legal_min_age(), 'signup')
    on conflict (user_id, version) do nothing;
  end if;
  return new;
end
$$;
revoke execute on function public.legal_signup_record() from public, anon, authenticated;

drop trigger if exists on_auth_user_legal on auth.users;
create trigger on_auth_user_legal after insert on auth.users
  for each row execute function public.legal_signup_record();

-- ---------- an account that already exists agrees ----------
create or replace function public.accept_legal_terms(p_version text, p_age_confirmed boolean, p_terms_agreed boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  if p_version is distinct from public.current_legal_version() then
    raise exception 'legal_version_stale' using errcode = '22023',
      hint = 'The Terms changed. Reload the page and read them again.';
  end if;
  if p_age_confirmed is not true or p_terms_agreed is not true then
    raise exception 'legal_confirmation_required' using errcode = '22023';
  end if;
  insert into public.legal_acceptances (user_id, version, min_age, source)
  values (auth.uid(), public.current_legal_version(), public.current_legal_min_age(), 'agree_page')
  on conflict (user_id, version) do nothing;
end
$$;
revoke all on function public.accept_legal_terms(text, boolean, boolean) from public, anon;
grant execute on function public.accept_legal_terms(text, boolean, boolean) to authenticated;
