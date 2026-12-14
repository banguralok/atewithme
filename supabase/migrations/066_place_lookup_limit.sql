-- ============================================================
-- A per-person limit on place look-ups (owner's request 2026-12-06: name the restaurant with Apple Maps on Apple
-- devices and Google Maps on Android, instead of OpenStreetMap; audit row 18.86).
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 065.
--
-- What it is for. The new edge function `place-lookup` sends a person's position to Apple Maps or Google's Places service,
-- and Google charges for each request. Like the AI allowance, the number of look-ups one person can make is counted in the
-- database, with THEIR sign-in (the function passes the person's own token on), so a script cannot spend the shared key.
--
-- What this does:
--  1. adds one row to public.rate_limits, key 'place_lookups': 20 an hour and 60 a day for each person (a person logging a meal
--     uses one; the admin can change both numbers on the Rate limits page, and the row cannot be switched off because every
--     look-up can cost money);
--  2. adds public.place_take_slot(): counts one look-up for the signed-in person and says whether it was allowed. It uses the
--     same counter as every other limit (bb_rate_take), so two requests at the same instant cannot both take the last slot.
--     Signed-out callers are refused (42501).
--
-- Not changed: who can read or write what (every rule from 001 to 065 is untouched), no table or column is added.
--
-- UNDO:
--   drop function if exists public.place_take_slot();
--   delete from public.rate_limits where key = 'place_lookups';
--   delete from public.rate_counters where key = 'place_lookups';
-- ============================================================

insert into public.rate_limits
  (key, label, description, windows, mode, can_disable, per_hour, per_day, new_account_per_day,
   default_per_hour, default_per_day, default_new_account_per_day, sort_order)
values
  ('place_lookups', 'Place look-ups',
   'Times one person can ask Apple Maps or Google Maps to name the place they are at (the Here button, or the place of a photo). Each one can cost money, so this cannot be switched off.',
   'hour_day', 'refuse', false, 20, 60, null, 20, 60, null, 115)
on conflict (key) do nothing;

create or replace function public.place_take_slot()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', public.bb_rate_take(v_uid, 'place_lookups', ''));
end;
$$;
revoke execute on function public.place_take_slot() from public, anon;
grant  execute on function public.place_take_slot() to authenticated;
