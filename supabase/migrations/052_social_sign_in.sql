-- ============================================================
-- Signing in with Google or Apple can make an account (audit item 6.6)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 050 (051 is parked, see supabase/PARKED.txt).
--
-- What was wrong. Migration 038 refuses every account made through the sign-up service unless the request says
-- age_confirmed = true and names the current Terms version. That is right for the email form, which sends both. An
-- account made by "Continue with Google" or "Continue with Apple" cannot carry them: the provider's redirect has no
-- room for them, so the guard would refuse every such sign-up and nobody could ever use the buttons.
--
-- What this does:
--  1. public.legal_signup_social_providers(): the one place that names the providers an account may be made through
--     without the confirmation in the request. 'google' and 'apple' only. Adding another (Facebook, say) is one new
--     migration that changes this function, on purpose: a provider is not switched on by a dashboard click alone.
--  2. The guard on sign-up (public.legal_signup_guard) lets such an account through when the auth service itself says
--     the account was made through one of those providers: app_metadata.provider. That field is written by the auth
--     service from the provider's own sign-in; a person cannot send it (the sign-up call accepts only "data", which
--     lands in user_metadata, and the guard reads app_metadata). Everything else is checked exactly as before.
--  3. Nothing is recorded at that moment. The person is not asked before the account exists; they are asked right
--     after, on the agreement page (agree.html), which every signed-in page already sends them to until they have
--     agreed to the current version (js/auth.js, requireAuth). accept_legal_terms records it, as it does for any
--     account that existed before 038.
--
-- What this does NOT do (the same gap 038 already documents for accounts that existed before it): the database does
-- not yet stop an account that has not agreed from writing, so someone holding a Google-made account's token and
-- calling the API directly, never opening the app, could write without ticking the two boxes. The app never lets a
-- signed-in person past the agreement page. The planned cut-off step (refuse writes from an account with no record
-- for the current version) closes this for old accounts and Google accounts alike. See the audit.
--
-- Not changed: the disposable-mail check (041) still runs on the address a Google account arrives with.
--
-- UNDO (in this order):
--   create or replace function public.legal_signup_guard() returns trigger
--   language plpgsql set search_path = ''
--   as $f$
--   begin
--     if current_user = 'supabase_auth_admin'
--        or coalesce(current_setting('atewithme.enforce_legal_signup', true), '') = 'on' then
--       if coalesce(new.raw_user_meta_data ->> 'age_confirmed', '') <> 'true'
--          or coalesce(new.raw_user_meta_data ->> 'legal_version', '') <> public.current_legal_version() then
--         raise exception 'legal_confirmation_required'
--           using errcode = 'P0001',
--                 hint = 'An account needs the age confirmation and the current Terms version.';
--       end if;
--     end if;
--     return new;
--   end
--   $f$;
--   drop function if exists public.legal_signup_social_providers();
-- ============================================================

create or replace function public.legal_signup_social_providers() returns text[]
language sql immutable set search_path = ''
as $$ select array['google', 'apple']::text[] $$;
-- (Left callable by everyone, like current_legal_version(): the guard runs as the auth service's role, which must be
-- able to call it. It holds a list of provider names and nothing else.)

create or replace function public.legal_signup_guard() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user = 'supabase_auth_admin'
     or coalesce(current_setting('atewithme.enforce_legal_signup', true), '') = 'on' then
    -- An account made by signing in with a provider cannot carry the confirmation; it is asked on the agreement page.
    if coalesce(new.raw_app_meta_data ->> 'provider', '') = any (public.legal_signup_social_providers()) then
      return new;
    end if;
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
