-- ============================================================
-- Who has logged the most meals between two dates (audit row 18.93, owner's request 2026-12-16)
--
-- WHY: the owner wants to reward the people who use the app most (an incentive), and nothing in the admin screens answered
--      "who logged the most between these dates". The People list shows each person's total, not a ranking for a period.
--
-- WHAT: one read-only function for the admin's Insights page.
--   admin_top_loggers(p_from date, p_to date, p_limit integer)
--     The people with the most COMPLETE meals started between two days (both included, counted in UTC days), best first.
--     A date left empty is open-ended; both empty is all time. The limit is clamped to 1..100 (default 10).
--     Per person: rank, id, name, joined, account state (active / paused / deleting), meals, days on which they logged,
--     different dishes (so ten copies of "pasta" are visible as one), meals with a photo, first and last day.
--     On every row too: how many people logged anything in the period and how many meals that was in all, and whether more
--     people share the last rank shown than fit on the page.
--
-- RULES BAKED IN (so a reward is not decided by accident):
--   * Only complete meals count; drafts do not.
--   * Admins are never listed (they run the app; they are not candidates for a reward).
--   * People who tie on meals AND on days share a rank (1, 2, 2, 4, ...); the database does not pick a winner between them, the
--     owner does. Rows are still shown in a fixed order (earliest first meal, then id) so the page does not shuffle.
--   * A paused person or one counting down to deletion is still listed, with that state shown, so a reward is not sent by mistake.
--   * The day is the UTC day the meal was started in the app (created_at), not the day it was eaten, so going back to log old meals
--     in bulk does not move anyone up for an earlier period.
--
-- Safety. security definer, empty search_path, asks public.bb_is_admin() first (a person who is not an admin, or an admin whose
-- second step is required and not passed, gets no rows), closed to the signed-out (revoke from public, anon; grant to authenticated),
-- exactly like the functions it sits beside. It returns counts, a name and an id: no entry text, photo, place or email.
-- The reviewed list of special-permission functions in supabase/tests/harness.sql gains this name.
--
-- Tests: the 069 block inside test_harness.admin_paging_checks() in supabase/tests/harness.sql (beta stage only).
-- UNDO (nothing depends on it yet):
--   drop function if exists public.admin_top_loggers(date, date, integer);
-- ============================================================

create or replace function public.admin_top_loggers(
  p_from date default null,
  p_to date default null,
  p_limit integer default 10)
returns table (
  rank bigint, user_id uuid, name text, joined_at timestamptz, account_state text,
  entries bigint, active_days bigint, different_dishes bigint, with_photo bigint,
  first_entry date, last_entry date,
  people_in_range bigint, entries_in_range bigint, tied_beyond_limit boolean)
language sql stable security definer set search_path = ''
as $$
  with lim as (select greatest(1, least(coalesce(p_limit, 10), 100)) as n),
  counted as (
    select e.owner_id,
           count(*) as entries,
           count(distinct (e.created_at at time zone 'UTC')::date) as active_days,
           count(distinct lower(btrim(e.food))) filter (where btrim(e.food) <> '') as different_dishes,
           count(*) filter (where jsonb_typeof(e.photos) = 'array' and jsonb_array_length(e.photos) > 0) as with_photo,
           min((e.created_at at time zone 'UTC')::date) as first_at,
           max((e.created_at at time zone 'UTC')::date) as last_at
      from public.entries e
     where public.bb_is_admin()
       and e.status = 'complete'
       and (p_from is null or e.created_at >= (p_from::timestamp at time zone 'UTC'))
       and (p_to is null or e.created_at < ((p_to + 1)::timestamp at time zone 'UTC'))
       and not exists (select 1 from public.admins a where a.user_id = e.owner_id)
     group by e.owner_id
  ),
  ranked as (
    select c.*,
           rank() over (order by c.entries desc, c.active_days desc) as rk,
           row_number() over (order by c.entries desc, c.active_days desc, c.first_at, c.owner_id) as rn,
           count(*) over () as ppl,
           sum(c.entries) over () as tot
      from counted c
  ),
  cut as (select r.rk from ranked r where r.rn = (select n from lim))
  select r.rk,
         r.owner_id,
         p.name,
         p.created_at,
         case when p.deletion_requested_at is not null then 'deleting' when p.account_paused then 'paused' else 'active' end,
         r.entries,
         r.active_days,
         r.different_dishes,
         r.with_photo,
         r.first_at,
         r.last_at,
         r.ppl,
         r.tot::bigint,
         exists (select 1 from ranked x where x.rn > (select n from lim) and x.rk = (select cut.rk from cut))
    from ranked r
    left join public.profiles p on p.id = r.owner_id
   where r.rn <= (select n from lim)
   order by r.rn
$$;
revoke all on function public.admin_top_loggers(date, date, integer) from public, anon;
grant execute on function public.admin_top_loggers(date, date, integer) to authenticated;
