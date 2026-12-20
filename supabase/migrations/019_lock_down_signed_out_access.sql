-- ============================================================
-- Lock down what a signed-out visitor (the `anon` role) can reach.
--
-- Found by testing the live API with only the public anon key:
--
--  1. `entry_signatures` (the view behind cross-user duplicate detection)
--     ran with its owner's rights, so it bypassed row-level security, and
--     `anon` could read it — every account's owner_id, place name, date and
--     coordinates, to anyone on the internet. It is also a plain,
--     auto-updatable view and `anon` / `authenticated` held INSERT, UPDATE
--     and DELETE on it, which would have let a request write through to the
--     `entries` table with RLS bypassed. Now: signed-in users get SELECT
--     only; signed-out visitors get nothing.
--
--  2. The tables are protected by RLS, and a signed-out request got no rows
--     back — but Supabase's defaults still gave `anon` full table
--     privileges, leaving RLS as the only lock. This app never needs
--     signed-out table access (sign-up and sign-in go through Auth, and the
--     new-user profile row is made by a trigger), so the privileges go too.
--
--  3. Admin and internal SECURITY DEFINER functions were executable by
--     `anon`. The admin_* reports already return nothing unless
--     bb_is_admin(), so no data was exposed, but they should not run at all.
--     Signed-in callers keep EXECUTE where the app uses it. Trigger
--     functions need nobody's EXECUTE.
--
-- Also: the admin funnel's first step was still labelled with the old
-- app name.
-- ============================================================

-- 1. the view
revoke all on public.entry_signatures from anon, authenticated, public;
grant select on public.entry_signatures to authenticated;

-- 2. tables and sequences: nothing for signed-out visitors
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- 3. functions
revoke execute on function public.admin_funnel() from public, anon;
revoke execute on function public.admin_list_roles() from public, anon;
revoke execute on function public.admin_overview() from public, anon;
revoke execute on function public.admin_pages() from public, anon;
revoke execute on function public.admin_people() from public, anon;
revoke execute on function public.admin_retention() from public, anon;
revoke execute on function public.admin_set_role(uuid, text) from public, anon;
revoke execute on function public.admin_weekly() from public, anon;
revoke execute on function public.bb_is_admin() from public, anon;
revoke execute on function public.bb_my_access() from public, anon;
revoke execute on function public.bb_recommend_places(text) from public, anon;
revoke execute on function public.claim_pending_invites(uuid) from public, anon;
revoke execute on function public.report_possible_duplicate(uuid, uuid, uuid, text, text) from public, anon;
revoke execute on function public.resolve_duplicate_by_removing_mine(uuid, uuid, boolean) from public, anon;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
revoke execute on function public.sync_profile_directory() from public, anon, authenticated;

-- 4. don't let future objects quietly come with signed-out access
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;

-- 5. old app name in the funnel report
create or replace function public.admin_funnel()
returns table(step_order integer, step text, people bigint)
language sql stable security definer
set search_path to 'public', 'pg_temp'
as $function$
  select 1, 'Opened 8w/me', count(distinct user_id)
  from public.events where name = 'session_start' and public.bb_is_admin()
  union all
  select 2, 'Opened a new-entry page', count(distinct user_id)
  from public.events
  where name = 'page_view'
    and props->>'page' in ('smart-entry.html', 'quick-log.html', 'entry.html')
    and public.bb_is_admin()
  union all
  select 3, 'Started an entry', count(distinct owner_id)
  from public.entries where public.bb_is_admin()
  union all
  select 4, 'Finished an entry', count(distinct owner_id)
  from public.entries where status = 'complete' and public.bb_is_admin()
  union all
  select 5, 'Shared something', count(distinct user_id)
  from public.events
  where name in ('entry_shared', 'trip_shared') and public.bb_is_admin()
  order by 1;
$function$;
-- create or replace keeps the existing grants, but be explicit:
revoke execute on function public.admin_funnel() from public, anon;
grant execute on function public.admin_funnel() to authenticated;
