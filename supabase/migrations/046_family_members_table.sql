-- ============================================================
-- Family members get a real table, and a meal can no longer point at a family member who does not exist
-- (audit item 4.6)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 045.
--
-- What was wrong. A person's family members (relationship, name, birthday, anniversary: a child's name and birthday among them) live
-- as a block of text inside the person's profile row, and a meal says who was there by a list of those members' ids with no link to
-- anything. Removing a family member left their id in every meal they were at, and nothing could find "everything held about this
-- child" or remove it cleanly.
--
-- What this does. The app keeps reading and writing the block exactly as before (nothing in the app changes), and the database keeps
-- a real table behind it:
--  1. public.family_members: one row per family member, tied to the person (deleting the person deletes the rows) and untouchable
--     from outside (no policy, no grant: only the triggers below write it, so it can never disagree with what the person saved).
--  2. Saving the profile copies the list into the table: members added or changed are written, members no longer in the list are
--     deleted. A malformed item (no id, an id that is not text, a duplicate) is skipped; saving a profile never fails because of it.
--  3. When a family member is removed, their id is taken out of every one of that person's meals (without touching the meal's
--     "edited" time, so the journal does not reorder).
--  4. A meal can only name family members of its own owner: ids that are not in the owner's list are dropped when the meal is saved,
--     and when a meal is handed to a new owner (a deleted account's shared meal) the old owner's family ids go with the old owner.
--  5. Once, now: every existing profile's list is copied into the table, and any id in a meal that matches no member is dropped.
--
-- Nothing a person sees changes. The profile block stays the app's way in; the table is what the database enforces, searches and
-- erases by.
--
-- UNDO (the profile blocks were never changed, so nothing is lost):
--   drop trigger if exists profiles_sync_family on public.profiles;
--   drop trigger if exists family_members_scrub_entries on public.family_members;
--   drop trigger if exists entries_scrub_family_ids on public.entries;
--   drop function if exists public.sync_family_members(), public.scrub_removed_family_member(), public.scrub_entry_family_ids();
--   drop table if exists public.family_members;
--   (ids already dropped from meals are not restored)
-- ============================================================

create table if not exists public.family_members (
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  id          text not null check (char_length(id) between 1 and 64),
  relationship text check (char_length(relationship) <= 250),
  name        text check (char_length(name) <= 250),
  birthday    date,
  anniversary date,
  sort_order  integer not null default 0,
  primary key (owner_id, id)
);
alter table public.family_members enable row level security;
revoke all on public.family_members from public, anon, authenticated;   -- no policy either: only the functions below reach it

-- ---------- 2. the profile's list is copied into the table ----------
create or replace function public.sync_family_members() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.family_members is not distinct from new.family_members then
    return null;   -- another part of the profile was saved
  end if;
  -- One statement: write the valid items (in order; when an id appears twice the last one wins), then delete the person's rows that
  -- are no longer in the list. The removal trigger takes a removed member's id out of the person's meals.
  with incoming as (
    select distinct on (el ->> 'id')
           el ->> 'id' as id,
           left(nullif(btrim(case when jsonb_typeof(el -> 'relationship') = 'string' then el ->> 'relationship' end), ''), 250) as relationship,
           left(nullif(btrim(case when jsonb_typeof(el -> 'name') = 'string' then el ->> 'name' end), ''), 250) as name,
           case when jsonb_typeof(el -> 'birthday') = 'string' and (el ->> 'birthday') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                then public.family_safe_date(el ->> 'birthday') end as birthday,
           case when jsonb_typeof(el -> 'anniversary') = 'string' and (el ->> 'anniversary') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                then public.family_safe_date(el ->> 'anniversary') end as anniversary,
           ord::integer as ord
      from jsonb_array_elements(case when jsonb_typeof(new.family_members) = 'array' then new.family_members else '[]'::jsonb end)
             with ordinality as t(el, ord)
     where jsonb_typeof(el) = 'object'
       and jsonb_typeof(el -> 'id') = 'string'
       and char_length(el ->> 'id') between 1 and 64
     order by el ->> 'id', ord desc
  ), written as (
    insert into public.family_members (owner_id, id, relationship, name, birthday, anniversary, sort_order)
    select new.id, i.id, i.relationship, i.name, i.birthday, i.anniversary, i.ord from incoming i
    on conflict (owner_id, id) do update
       set relationship = excluded.relationship, name = excluded.name, birthday = excluded.birthday,
           anniversary = excluded.anniversary, sort_order = excluded.sort_order
    returning 1
  )
  delete from public.family_members f
   where f.owner_id = new.id and not exists (select 1 from incoming i where i.id = f.id);
  return null;
end
$$;
revoke all on function public.sync_family_members() from public, anon, authenticated;

-- a date that is written like one but is not (2026-02-31) becomes "no date" instead of an error
create or replace function public.family_safe_date(p_text text) returns date
language plpgsql immutable set search_path = ''
as $$
begin
  return p_text::date;
exception when others then
  return null;
end
$$;
revoke all on function public.family_safe_date(text) from public, anon, authenticated;

drop trigger if exists profiles_sync_family on public.profiles;
create trigger profiles_sync_family after insert or update of family_members on public.profiles
  for each row execute function public.sync_family_members();

-- ---------- 3. a removed family member leaves no id behind in the person's meals ----------
create or replace function public.scrub_removed_family_member() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- not when the whole person is being erased: their meals are handled by the erasure itself
  if exists (select 1 from public.profiles p where p.id = old.owner_id) then
    update public.entries e
       set companion_family_ids = array_remove(e.companion_family_ids, old.id)
     where e.owner_id = old.owner_id and old.id = any (e.companion_family_ids);
  end if;
  return null;
end
$$;
revoke all on function public.scrub_removed_family_member() from public, anon, authenticated;

drop trigger if exists family_members_scrub_entries on public.family_members;
create trigger family_members_scrub_entries after delete on public.family_members
  for each row execute function public.scrub_removed_family_member();

-- ---------- 4. a meal names only its own owner's family ----------
create or replace function public.scrub_entry_family_ids() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.companion_family_ids is not null and cardinality(new.companion_family_ids) > 0 then
    new.companion_family_ids := coalesce((
      select array_agg(u.x order by u.o)
        from unnest(new.companion_family_ids) with ordinality as u(x, o)
       where exists (select 1 from public.family_members f where f.owner_id = new.owner_id and f.id = u.x)
    ), '{}');
  end if;
  return new;
end
$$;
revoke all on function public.scrub_entry_family_ids() from public, anon, authenticated;

drop trigger if exists entries_scrub_family_ids on public.entries;
create trigger entries_scrub_family_ids before insert or update of companion_family_ids, owner_id on public.entries
  for each row execute function public.scrub_entry_family_ids();

-- ---------- 5. once, now: copy what exists, and drop ids that match nobody ----------
insert into public.family_members (owner_id, id, relationship, name, birthday, anniversary, sort_order)
select distinct on (p.id, el ->> 'id')
       p.id, el ->> 'id',
       left(nullif(btrim(case when jsonb_typeof(el -> 'relationship') = 'string' then el ->> 'relationship' end), ''), 250),
       left(nullif(btrim(case when jsonb_typeof(el -> 'name') = 'string' then el ->> 'name' end), ''), 250),
       case when jsonb_typeof(el -> 'birthday') = 'string' and (el ->> 'birthday') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then public.family_safe_date(el ->> 'birthday') end,
       case when jsonb_typeof(el -> 'anniversary') = 'string' and (el ->> 'anniversary') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then public.family_safe_date(el ->> 'anniversary') end,
       ord::integer
  from public.profiles p, jsonb_array_elements(case when jsonb_typeof(p.family_members) = 'array' then p.family_members else '[]'::jsonb end) with ordinality as t(el, ord)
 where jsonb_typeof(el) = 'object' and jsonb_typeof(el -> 'id') = 'string' and char_length(el ->> 'id') between 1 and 64
 order by p.id, el ->> 'id', ord desc
on conflict (owner_id, id) do nothing;

update public.entries e
   set companion_family_ids = e.companion_family_ids   -- the trigger above drops the ids that match nobody
 where cardinality(e.companion_family_ids) > 0
   and exists (select 1 from unnest(e.companion_family_ids) x
                where not exists (select 1 from public.family_members f where f.owner_id = e.owner_id and f.id = x));
