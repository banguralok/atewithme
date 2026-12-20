-- ============================================================
-- The app stops collecting a home address, family members' names and the year of a birthday or anniversary
-- (audit items 3.10, 3.3, 3.11, 4.6 and 11.15)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 050.
--
-- Decision (the owner, 2026-10-29). The profile page asks for less: only the month and the day of a birthday and of an anniversary
-- (never the year); no home address; no names for a spouse, children or other family. A person who wants a spouse or a child in a
-- meal picks them like anyone else: types a name on that meal, picks a contact, or shares the meal with them. This file makes the
-- database itself keep to that, so the rule does not depend on which version of the app a person has open.
--
-- What this does.
--  1. A trigger on public.profiles (profiles_minimise_details) runs on every insert and update. Whatever arrives:
--       * birthday and anniversary keep their month and day and always get the placeholder year 2000 (a leap year, so 29 February
--         still fits). 2000 carries no information; it is only there because the columns are of type date;
--       * home_address and home_coords are always null;
--       * family_members is always the empty list.
--  2. A trigger on public.entries (entries_minimise_details) makes companion_family_ids always empty. A meal can still say who was
--     there in words (companion_names, companion_types) and by sharing; it can no longer point at a saved family member.
--  3. The family table of migration 046 and the three functions and triggers behind it are removed (nothing refers to them any more).
--  4. Once, now: what is already stored is cleaned the same way. Every home address and position, every family list and every
--     family id in a meal is removed, and every birthday and anniversary loses its year. THIS PART CANNOT BE UNDONE and production has
--     no backup (audit 4.1), which is why it was proven on the beta stage first and why the plan is said out loud before it runs on
--     production.
--
-- What this does not do. The columns birthday, anniversary, home_address, home_coords and family_members and entries.companion_family_ids
-- stay in the tables for now (always empty or placeholder-dated). The app that is live while this is applied still tries to save them;
-- the triggers quietly keep them empty instead of failing. A later migration drops the columns once the new app is live. Names typed
-- on a single meal (companion_names) are not touched: they are the way to mention any person, and a person can still write one.
--
-- Order of release. Database first (this file), then the app (js/profile.js and the pages), then the legal pages and the notes that say
-- less than before. The previous app works in between: it shows an empty family list and an empty home address.
--
-- UNDO (only the rule; the data removed by step 4 is gone):
--   drop trigger if exists profiles_minimise_details on public.profiles;
--   drop trigger if exists entries_minimise_details on public.entries;
--   drop function if exists public.minimise_profile_details(), public.minimise_entry_details();
--   (the family table of 046 is not recreated; 046's file still describes it)
-- ============================================================

-- ---------- 1. what a profile may hold ----------
create or replace function public.minimise_profile_details() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.birthday is not null then
    new.birthday := make_date(2000, extract(month from new.birthday)::integer, extract(day from new.birthday)::integer);
  end if;
  if new.anniversary is not null then
    new.anniversary := make_date(2000, extract(month from new.anniversary)::integer, extract(day from new.anniversary)::integer);
  end if;
  new.home_address := null;
  new.home_coords := null;
  new.family_members := '[]'::jsonb;
  return new;
end
$$;
revoke all on function public.minimise_profile_details() from public, anon, authenticated;

drop trigger if exists profiles_minimise_details on public.profiles;
create trigger profiles_minimise_details before insert or update on public.profiles
  for each row execute function public.minimise_profile_details();

-- ---------- 2. what a meal may point at ----------
create or replace function public.minimise_entry_details() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.companion_family_ids := '{}';
  return new;
end
$$;
revoke all on function public.minimise_entry_details() from public, anon, authenticated;

drop trigger if exists entries_minimise_details on public.entries;
create trigger entries_minimise_details before insert or update of companion_family_ids on public.entries
  for each row execute function public.minimise_entry_details();

-- ---------- 3. the family table of 046 goes ----------
drop trigger if exists profiles_sync_family on public.profiles;
drop trigger if exists entries_scrub_family_ids on public.entries;
drop table if exists public.family_members;
drop function if exists public.sync_family_members();
drop function if exists public.scrub_removed_family_member();
drop function if exists public.scrub_entry_family_ids();
drop function if exists public.family_safe_date(text);

-- ---------- 4. once, now: clean what is already stored ----------
update public.profiles
   set home_address = null, home_coords = null, family_members = '[]'::jsonb
 where home_address is not null or home_coords is not null or family_members <> '[]'::jsonb
    or (birthday is not null and extract(year from birthday) <> 2000)
    or (anniversary is not null and extract(year from anniversary) <> 2000);

update public.entries
   set companion_family_ids = '{}'
 where cardinality(companion_family_ids) > 0;
