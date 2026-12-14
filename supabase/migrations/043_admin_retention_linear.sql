-- ============================================================
-- The admin "Did they come back?" numbers no longer slow down as people join (audit item 8.4)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 042.
--
-- What the scale test found (2026-10-22, on the beta stage, scripts in supabase/tests/scale_test.sql). With 1,500 people
-- and 55,000 rows of activity, public.admin_retention() took 18.8 seconds (the other admin pages took under 60 ms). For each
-- person it scanned the whole activity list twice, so the work grew with people times activity: at 5,000 people it
-- would not finish before the platform stops a request, and the Insights page would show an error.
--
-- The fix keeps the numbers exactly as they were and changes only how they are found: one pass over entries and one over
-- events to get each person's first and last activity, then a comparison per person. "Came back" has always meant "has any
-- activity at or after (first seen + 7 days)", which is the same as "last activity is at or after (first seen + 7 days)".
-- supabase/tests/harness.sql proves it: the new function and the old formula, written out in the test, agree on a spread of
-- people (nobody active again, active just before and just after each limit, only entries, only events, brand new).
--
-- UNDO: re-create the function from migration 006's definition of admin_retention (the older body is in git history).
-- ============================================================

create or replace function public.admin_retention()
returns table (window_days integer, cohort bigint, returned bigint, pct numeric)
language sql stable security definer set search_path to 'public', 'pg_temp'
as $function$
  with entry_span as (
    select owner_id as user_id, min(created_at) as first_at, max(created_at) as last_at from public.entries group by owner_id
  ), event_span as (
    select user_id, min(created_at) as first_at, max(created_at) as last_at from public.events group by user_id
  ), flags as (
    select p.id as user_id,
           least(coalesce(a.first_at, p.created_at), coalesce(e.first_at, p.created_at), p.created_at) as started,
           greatest(a.last_at, e.last_at) as last_at
      from public.profiles p
      left join entry_span a on a.user_id = p.id
      left join event_span e on e.user_id = p.id
  ), eligible as (
    select user_id, last_at, started,
           started <= now() - interval '7 days'  as eligible_7,
           started <= now() - interval '30 days' as eligible_30,
           coalesce(last_at >= started + interval '7 days', false)  as back_7,
           coalesce(last_at >= started + interval '30 days', false) as back_30
      from flags
  )
  select 7, count(*) filter (where eligible_7), count(*) filter (where eligible_7 and back_7),
         round(100.0 * count(*) filter (where eligible_7 and back_7) / nullif(count(*) filter (where eligible_7), 0), 0)
    from eligible where public.bb_is_admin()
  union all
  select 30, count(*) filter (where eligible_30), count(*) filter (where eligible_30 and back_30),
         round(100.0 * count(*) filter (where eligible_30 and back_30) / nullif(count(*) filter (where eligible_30), 0), 0)
    from eligible where public.bb_is_admin();
$function$;
