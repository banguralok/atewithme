-- ============================================================
-- Knowledge graph, layer 3: the social-experiential graph (meal -> dish, venue, companions) and the community numbers
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 059.
--
-- Why. 058 names the dishes and 059 names the venues. This layer ties each meal people already log to them, adds who ate with whom,
-- and turns the result into the "three or more households agree" numbers the recommendations (Tier 2) are built from.
--
-- THE DESIGN IN ONE PARAGRAPH. The existing `entries` table IS the meal log (one row per meal): meal type, time of day, occasion
-- (`reason`), who made it (`made_by`), star rating, would-eat-again, liked qualities, reactions (the `reactions` table: love, yum,
-- want = the heart, savouring and drooling faces). We do not make a second meal table. This migration adds the one missing column
-- (spice_level), a PRIVATE link from each meal to a dish and a venue (entry_resolutions), the companions edge table, a read view
-- that presents the existing columns in the knowledge graph's vocabulary (kg_meal_facts), and the community numbers.
--
-- THE THREE TIERS STAY SEPARATE. Tier 1 (your circle) reads meals you own or were shared, as before: row security decides.
-- Tier 2 (community) is ONLY what community_dish_consensus returns through bb_community_dishes(). Tier 3 (the web) is not in the
-- database at all. Nothing here blends them.
--
-- THE PRIVACY RULES, enforced in the database (a rule written only in the app is a suggestion):
--  * community_dish_consensus has no grant to anyone. The only door is bb_community_dishes(), which caps what comes back.
--  * A slice (one venue + dish, or one neighbourhood + dish) exists only when at least THREE DIFFERENT households (distinct
--    owners) logged it. top_occasions has its own floor: an occasion is named only when 3 different households gave it for that
--    slice. No person, date, note, photo, companion or rating tied to a person is in it. It is a plain view, not a stored copy, so
--    a deleted meal or a paused account leaves the numbers at once.
--  * Only meals at PUBLIC venues (059) count, and only if the dish was recognised with confidence 0.80 or more. A meal at home,
--    at someone else's place, or at a place nobody on our side has added to the public list never counts.
--  * Meals of a person who has paused their account or asked to be erased are left out of the numbers.
--  * One household is one person (distinct entries.owner_id), as in migration 011. Each household counts once however often it ate
--    there: its average is used, so one person logging a favourite ten times cannot move the average.
--
-- WHAT THIS ADDS:
--  1. entries.spice_level                     1 (mild) to 5 (very hot), optional. Nothing in the app writes it yet.
--  2. public.kg_meal_time / kg_occasion / kg_creator_type / kg_cuisine_family: pure functions that read the existing text columns.
--  3. public.entry_resolutions                one private row per meal: which dish and venue it was recognised as, how, how sure.
--     Written only by the database (a trigger on entries) and by kg_set_entry_dish() when the owner corrects it. The owner reads
--     it; so does anyone who can already read the meal (a shared meal).
--  4. public.kg_match_dish() and public.kg_resolve_entry(): the resolver. Runs on every meal save that changes the dish, place,
--     city, position or place type. Never calls the AI (so it never spends one of the five daily AI requests) and never blocks a
--     save: any failure is swallowed and the meal simply stays unresolved.
--  5. public.kg_set_entry_dish(entry, dish)   the owner confirms or clears the dish (method 'user').
--  6. public.meal_companions                  who a meal was with: a connected person, or just a relationship (Mom, partner...).
--     No names are stored for people who are not on the app (migration 051 stopped collecting family names; this keeps to it).
--  7. public.kg_meal_facts                    the knowledge-graph vocabulary over entries (runs as the caller).
--  8. public.community_dish_consensus + public.bb_community_dishes()   the community numbers (Tier 2).
--  9. admin_kg_unresolved_terms(), admin_kg_venue_candidates(): what to add to the reference lists next (only text 3 or more
--     households share). kg_backfill_resolutions(): resolve meals saved before this existed (service role only; dry run by default).
--
-- Erasure: every new row hangs off a meal (cascade) or a person (cascade or, for a companion, the link is cut and only the
-- relationship stays). Nothing new needs a change to run-scheduled-deletions.
--
-- Not changed: who can read or write entries, sharing, blocking, the existing place-level recommendations (bb_recommend_places).
-- One visible side effect: journal_digest() fingerprints every column, so adding spice_level changes everyone's fingerprint once
-- and each page re-downloads the journal once.
--
-- UNDO (any part on its own):
--   drop function if exists public.bb_community_dishes(text, text, uuid[], uuid, integer);
--   drop view if exists public.community_dish_consensus;
--   drop view if exists public.kg_meal_facts;
--   drop function if exists public.admin_kg_unresolved_terms(integer), public.admin_kg_venue_candidates(integer);
--   drop function if exists public.kg_backfill_resolutions(integer, boolean, boolean);
--   drop function if exists public.kg_set_entry_dish(uuid, uuid);
--   drop trigger if exists entries_kg_resolve on public.entries;
--   drop function if exists public.entries_kg_resolve();
--   drop function if exists public.kg_resolve_entry(uuid, boolean);
--   drop function if exists public.kg_match_dish(text);
--   drop table if exists public.entry_resolutions, public.meal_companions;
--   drop function if exists public.meal_companions_cap();
--   drop function if exists public.kg_cuisine_family(text), public.kg_creator_type(text, text, text), public.kg_occasion(text), public.kg_meal_time(text, text);
--   alter table public.entries drop constraint if exists entries_spice_level_chk;
--   alter table public.entries drop column if exists spice_level;
-- ============================================================

-- ---------- 1. the one missing column ----------
alter table public.entries add column if not exists spice_level smallint;
alter table public.entries drop constraint if exists entries_spice_level_chk;
alter table public.entries add constraint entries_spice_level_chk check (spice_level is null or spice_level between 1 and 5);

-- ---------- 2. the existing columns, in the graph's words ----------
create or replace function public.kg_meal_time(p_meal_type text, p_time_of_day text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case
    when p_time_of_day = 'late-night' then 'late_night'
    when p_meal_type = 'breakfast' then 'breakfast'
    when p_meal_type = 'lunch' then 'lunch'
    when p_meal_type in ('dinner', 'supper') then 'dinner'
    when p_meal_type in ('high-tea', 'snack', 'light-munching') then 'snack'
    else null end
$$;

-- `reason` is the occasion. Older entries hold it capitalised ("Birthday"), the AI fills it lower case; both read the same.
-- 'everyday' is "casual". Anything else, including "requested", is 'other', which never appears in a top-occasions list.
create or replace function public.kg_occasion(p_reason text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case lower(btrim(coalesce(p_reason, '')))
    when '' then null
    when 'birthday' then 'birthday'
    when 'anniversary' then 'anniversary'
    when 'celebration' then 'celebration'
    when 'comfort' then 'comfort'
    when 'craving' then 'craving'
    when 'everyday' then 'casual'
    when 'casual' then 'casual'
    else 'other' end
$$;

create or replace function public.kg_creator_type(p_made_by text, p_place_type text, p_cuisine text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case
    when p_cuisine = 'street-food' then 'street_vendor'
    when p_made_by = 'chef-restaurant' then 'restaurant_chef'
    when p_made_by in ('mom', 'dad', 'grandparent', 'other-family') then 'home_cooked_by_relation'
    when p_made_by = 'me' then 'home_cooked_self'
    when p_made_by = 'store-bought' then 'store_bought'
    when p_made_by is not null then 'other'
    else null end
$$;

create or replace function public.kg_cuisine_family(p_cuisine text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case p_cuisine
    when 'indian-home' then 'indian' when 'indian-restaurant' then 'indian'
    when 'italian' then 'italian' when 'chinese' then 'chinese' when 'thai' then 'thai' when 'mexican' then 'mexican'
    when 'japanese' then 'japanese' when 'mediterranean' then 'mediterranean' when 'american' then 'american'
    when 'continental' then 'continental' when 'other' then 'other'
    else null end   -- 'street-food' and any typed-in cuisine say nothing about the family
$$;
revoke all on function public.kg_meal_time(text, text), public.kg_occasion(text), public.kg_creator_type(text, text, text), public.kg_cuisine_family(text) from public, anon;
grant execute on function public.kg_meal_time(text, text), public.kg_occasion(text), public.kg_creator_type(text, text, text), public.kg_cuisine_family(text) to authenticated;

-- ---------- 3. the private link from a meal to a dish and a venue ----------
create table if not exists public.entry_resolutions (
  entry_id           uuid primary key references public.entries (id) on delete cascade,
  canonical_dish_id  uuid references public.canonical_dishes (id) on delete set null,
  dish_method        text not null default 'none' check (dish_method in ('exact', 'phrase', 'fuzzy', 'user', 'none')),
  dish_confidence    numeric(3, 2) check (dish_confidence between 0 and 1),
  venue_id           uuid references public.venues (id) on delete set null,
  venue_method       text not null default 'none' check (venue_method in ('name_city', 'geo_name', 'none')),
  venue_confidence   numeric(3, 2) check (venue_confidence between 0 and 1),
  resolved_food_norm text,        -- the dish text that was looked at, so a changed dish is looked at again
  resolved_place_key text,        -- the place text, city, position and type that were looked at
  resolver_version   smallint not null default 1,
  resolved_at        timestamptz not null default now(),
  -- a recognised dish always has a confidence. The reverse is allowed on purpose: if a dish is ever deleted from the reference list the
  -- foreign key above clears canonical_dish_id and the old confidence stays, and the meal drops out of every dish number (they all
  -- require canonical_dish_id) until it is resolved again (kg_backfill_resolutions with p_force, or the dish text changes).
  constraint entry_resolutions_dish_chk check (canonical_dish_id is null or dish_confidence is not null)
);
create index if not exists entry_resolutions_dish_idx on public.entry_resolutions (canonical_dish_id) where canonical_dish_id is not null;
create index if not exists entry_resolutions_venue_idx on public.entry_resolutions (venue_id) where venue_id is not null;

alter table public.entry_resolutions enable row level security;
revoke all on public.entry_resolutions from public, anon, authenticated;
grant select on public.entry_resolutions to authenticated;
-- readable by anyone who can read the meal (the owner, and people it was shared with): the subquery runs under the caller's row security
drop policy if exists "entry_resolutions: where the meal is readable" on public.entry_resolutions;
create policy "entry_resolutions: where the meal is readable" on public.entry_resolutions
  for select to authenticated using (exists (select 1 from public.entries e where e.id = entry_resolutions.entry_id));

-- ---------- 4. the resolver ----------
-- One dish for a piece of text, or none. Takes the best match only if it is at least 0.80 and clearly ahead of the runner-up
-- (two dishes tied on the same name means "not sure": nothing).
create or replace function public.kg_match_dish(p_text text)
returns table (dish_id uuid, method text, confidence numeric)
language sql stable security invoker set search_path = ''
as $$
  with top2 as (select s.dish_id, s.method, s.score, row_number() over (order by s.score desc, s.name) as rn
                  from public.kg_search_dishes(p_text, 2) s)
  select a.dish_id, a.method, a.score
    from top2 a
   where a.rn = 1 and a.score >= 0.80
     and not exists (select 1 from top2 b where b.rn = 2 and a.score - b.score < 0.05)
$$;
revoke all on function public.kg_match_dish(text) from public, anon;
grant execute on function public.kg_match_dish(text) to authenticated;

-- Resolve one meal and write (or refresh) its row. Not callable by the app: the trigger and the service role use it.
--  * a dish the owner confirmed (method 'user') is kept while the dish text is unchanged;
--  * the dish is looked at again only when its text changed, the venue only when the place text, city, position or type changed,
--    unless p_force is true (a re-run after the reference lists grew).
create or replace function public.kg_resolve_entry(p_entry uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  e public.entries;
  cur public.entry_resolutions;
  v_food text;
  v_key text;
  d record;
  vn record;
  new_dish uuid; new_dish_m text := 'none'; new_dish_c numeric;
  new_venue uuid; new_venue_m text := 'none'; new_venue_c numeric;
begin
  select * into e from public.entries where id = p_entry;
  if not found then return; end if;
  select * into cur from public.entry_resolutions where entry_id = p_entry;

  v_food := public.kg_norm(e.food);
  v_key := concat_ws('|', public.kg_norm(e.place_name), public.kg_norm(e.city),
                     round(((e.coords ->> 'lat')::numeric), 4)::text, round(((e.coords ->> 'lon')::numeric), 4)::text, e.place_type);

  -- dish
  if cur.entry_id is not null and not p_force and cur.resolved_food_norm is not distinct from v_food then
    new_dish := cur.canonical_dish_id; new_dish_m := cur.dish_method; new_dish_c := cur.dish_confidence;
  elsif cur.entry_id is not null and cur.dish_method = 'user' and cur.resolved_food_norm is not distinct from v_food then
    new_dish := cur.canonical_dish_id; new_dish_m := cur.dish_method; new_dish_c := cur.dish_confidence;
  elsif v_food is not null then
    select * into d from public.kg_match_dish(e.food);
    if found then new_dish := d.dish_id; new_dish_m := d.method; new_dish_c := round(d.confidence, 2); end if;
  end if;

  -- venue
  if cur.entry_id is not null and not p_force and cur.resolved_place_key is not distinct from v_key then
    new_venue := cur.venue_id; new_venue_m := cur.venue_method; new_venue_c := cur.venue_confidence;
  else
    select * into vn from public.kg_resolve_venue(e.place_name, e.city,
           case when public.bb_coords_ok(e.coords) then (e.coords ->> 'lat')::double precision end,
           case when public.bb_coords_ok(e.coords) then (e.coords ->> 'lon')::double precision end, e.place_type);
    if found then new_venue := vn.venue_id; new_venue_m := vn.method; new_venue_c := round(vn.confidence, 2); end if;
  end if;

  insert into public.entry_resolutions (entry_id, canonical_dish_id, dish_method, dish_confidence, venue_id, venue_method, venue_confidence,
                                        resolved_food_norm, resolved_place_key, resolver_version, resolved_at)
  values (p_entry, new_dish, new_dish_m, new_dish_c, new_venue, new_venue_m, new_venue_c, v_food, v_key, 1, now())
  on conflict (entry_id) do update set
    canonical_dish_id = excluded.canonical_dish_id, dish_method = excluded.dish_method, dish_confidence = excluded.dish_confidence,
    venue_id = excluded.venue_id, venue_method = excluded.venue_method, venue_confidence = excluded.venue_confidence,
    resolved_food_norm = excluded.resolved_food_norm, resolved_place_key = excluded.resolved_place_key,
    resolver_version = excluded.resolver_version, resolved_at = excluded.resolved_at;
end
$$;
revoke all on function public.kg_resolve_entry(uuid, boolean) from public, anon, authenticated;

create or replace function public.entries_kg_resolve() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- a naming problem must never stop a meal from being saved: whatever goes wrong here, the meal is kept and stays unresolved
  begin
    perform public.kg_resolve_entry(new.id, false);
  exception when others then
    null;
  end;
  return null;
end
$$;
revoke all on function public.entries_kg_resolve() from public, anon, authenticated;
drop trigger if exists entries_kg_resolve on public.entries;
create trigger entries_kg_resolve after insert or update of food, place_name, city, coords, place_type on public.entries
  for each row execute function public.entries_kg_resolve();

-- ---------- 5. the owner corrects the dish ----------
-- p_dish null = "none of these": the meal stays out of the dish numbers until the dish text changes.
create or replace function public.kg_set_entry_dish(p_entry uuid, p_dish uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if not public.bb_owns_entry(p_entry) then raise exception 'not_your_entry' using errcode = '42501'; end if;
  if p_dish is not null and not exists (select 1 from public.canonical_dishes d where d.id = p_dish and d.review_status <> 'rejected') then
    raise exception 'unknown_dish' using errcode = '22023';
  end if;
  perform public.kg_resolve_entry(p_entry, false);   -- makes sure the row exists and the venue half is current
  update public.entry_resolutions r
     set canonical_dish_id = p_dish,
         dish_method = 'user',
         dish_confidence = case when p_dish is null then null else 1.00 end,
         resolved_food_norm = (select public.kg_norm(e.food) from public.entries e where e.id = p_entry),
         resolved_at = now()
   where r.entry_id = p_entry;
end
$$;
revoke all on function public.kg_set_entry_dish(uuid, uuid) from public, anon;
grant execute on function public.kg_set_entry_dish(uuid, uuid) to authenticated;

-- ---------- 6. who a meal was with ----------
create table if not exists public.meal_companions (
  id                uuid primary key default gen_random_uuid(),
  entry_id          uuid not null references public.entries (id) on delete cascade,
  companion_user_id uuid references public.profiles (id) on delete set null,   -- a connected person; cut loose (not deleted) if they leave
  relationship_tag  text not null check (relationship_tag in ('mom', 'dad', 'partner', 'child', 'sibling', 'grandparent', 'other_family', 'friend', 'colleague', 'classmate', 'other')),
  created_at        timestamptz not null default now()
);
create index if not exists meal_companions_entry_idx on public.meal_companions (entry_id);
create unique index if not exists meal_companions_person_uniq on public.meal_companions (entry_id, companion_user_id) where companion_user_id is not null;
create index if not exists meal_companions_person_idx on public.meal_companions (companion_user_id) where companion_user_id is not null;

alter table public.meal_companions enable row level security;
revoke all on public.meal_companions from public, anon, authenticated;
grant select, insert, delete on public.meal_companions to authenticated;
grant update (relationship_tag) on public.meal_companions to authenticated;

drop policy if exists "meal_companions: the meal's owner, and the companion for their own link" on public.meal_companions;
create policy "meal_companions: the meal's owner, and the companion for their own link" on public.meal_companions
  for select to authenticated using (
    public.bb_owns_entry(entry_id)
    or (companion_user_id = (select auth.uid()) and exists (select 1 from public.entries e where e.id = meal_companions.entry_id)));

-- only the meal's owner adds one; the person must already be someone they are connected to (never someone who blocked them,
-- never someone they blocked), and never themselves
drop policy if exists "meal_companions: only the owner adds, and only a connection" on public.meal_companions;
create policy "meal_companions: only the owner adds, and only a connection" on public.meal_companions
  for insert to authenticated with check (
    public.bb_owns_entry(entry_id)
    and (companion_user_id is null
         or (companion_user_id <> (select auth.uid())
             and companion_user_id in (select public.bb_visible_people())
             and not exists (select 1 from public.blocks b where b.blocker_id = (select auth.uid()) and b.blocked_id = meal_companions.companion_user_id))));

drop policy if exists "meal_companions: only the owner changes the tag" on public.meal_companions;
create policy "meal_companions: only the owner changes the tag" on public.meal_companions
  for update to authenticated using (public.bb_owns_entry(entry_id)) with check (public.bb_owns_entry(entry_id));

-- the owner can remove any; a companion can remove themselves from someone else's meal
drop policy if exists "meal_companions: the owner removes any, a companion removes themselves" on public.meal_companions;
create policy "meal_companions: the owner removes any, a companion removes themselves" on public.meal_companions
  for delete to authenticated using (public.bb_owns_entry(entry_id) or companion_user_id = (select auth.uid()));

create or replace function public.meal_companions_cap() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.meal_companions c where c.entry_id = new.entry_id) >= 12 then
    raise exception 'too_many_companions' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function public.meal_companions_cap() from public, anon, authenticated;
drop trigger if exists meal_companions_cap on public.meal_companions;
create trigger meal_companions_cap before insert on public.meal_companions for each row execute function public.meal_companions_cap();

-- ---------- 7. the meal log in the graph's vocabulary ----------
-- Runs as the caller, so it holds exactly the meals the caller can already read (their own and those shared with them).
-- star_rating is the whole-star rating shown as 1.0 to 5.0; would_order_again is yes -> true, no -> false, maybe -> unknown.
create or replace view public.kg_meal_facts with (security_invoker = true) as
  select e.id as entry_id,
         e.owner_id,
         e.status,
         e.ate_on,
         e.city,
         r.canonical_dish_id,
         r.dish_method,
         r.dish_confidence,
         r.venue_id,
         r.venue_method,
         public.kg_meal_time(e.meal_type, e.time_of_day)             as meal_time,
         public.kg_occasion(e.reason)                                 as occasion,
         public.kg_creator_type(e.made_by, e.place_type, e.cuisine)   as creator_type,
         public.kg_cuisine_family(e.cuisine)                          as cuisine_family,
         e.rating::numeric(2, 1)                                      as star_rating,
         e.spice_level,
         case e.would_eat_again when 'yes' then true when 'no' then false else null end as would_order_again
    from public.entries e
    left join public.entry_resolutions r on r.entry_id = e.id;
revoke all on public.kg_meal_facts from public, anon;
grant select on public.kg_meal_facts to authenticated;

-- ---------- 8. the community numbers (Tier 2) ----------
-- NOT security_invoker on purpose: it must count across everyone's meals. That is why nobody is granted it: the only way in is
-- bb_community_dishes() below, which caps what comes back. A view anyone could query freely is a view someone can probe.
create or replace view public.community_dish_consensus as
with base as (
  select e.owner_id,
         r.canonical_dish_id as dish_id,
         v.id as venue_id, v.city, v.country, v.neighborhood,
         e.rating::numeric as rating,
         public.kg_occasion(e.reason) as occasion
    from public.entries e
    join public.entry_resolutions r on r.entry_id = e.id
    join public.venues v on v.id = r.venue_id and v.owner_id is null and v.is_active
    join public.canonical_dishes d on d.id = r.canonical_dish_id and d.review_status <> 'rejected'
    join public.profiles p on p.id = e.owner_id and not p.account_paused and p.deletion_requested_at is null
   where e.status = 'complete'
     and e.rating is not null
     and r.canonical_dish_id is not null
     and coalesce(r.dish_confidence, 0) >= 0.80
),
-- one row per household per venue and dish
hh_venue as (
  select b.venue_id, b.dish_id, b.city, b.country, b.neighborhood, b.owner_id,
         count(*) as meals, avg(b.rating) as r
    from base b group by b.venue_id, b.dish_id, b.city, b.country, b.neighborhood, b.owner_id
),
-- one row per household per neighbourhood and dish
hh_area as (
  select b.dish_id, b.city, b.country, b.neighborhood, b.owner_id,
         count(*) as meals, avg(b.rating) as r
    from base b where b.neighborhood is not null
   group by b.dish_id, b.city, b.country, b.neighborhood, b.owner_id
),
-- an occasion is named only when 3 different households gave it for that very slice
occ_venue as (
  select b.venue_id, b.dish_id, b.occasion, count(distinct b.owner_id) as c
    from base b where b.occasion is not null and b.occasion <> 'other'
   group by b.venue_id, b.dish_id, b.occasion having count(distinct b.owner_id) >= 3
),
occ_area as (
  select b.dish_id, b.city, b.country, b.neighborhood, b.occasion, count(distinct b.owner_id) as c
    from base b where b.occasion is not null and b.occasion <> 'other' and b.neighborhood is not null
   group by b.dish_id, b.city, b.country, b.neighborhood, b.occasion having count(distinct b.owner_id) >= 3
)
select 'venue'::text as grain,
       h.venue_id,
       h.city, h.country, h.neighborhood,
       h.dish_id as canonical_dish_id,
       count(*)::integer as unique_household_count,
       round(avg(h.r), 1) as avg_rating,
       coalesce((select array_agg(o.occasion order by o.c desc, o.occasion)
                   from (select x.occasion, x.c from occ_venue x
                          where x.venue_id = h.venue_id and x.dish_id = h.dish_id
                          order by x.c desc, x.occasion limit 3) o), '{}'::text[]) as top_occasions,
       round(avg((h.meals >= 2)::integer), 2) as repeat_order_rate
  from hh_venue h
 group by h.venue_id, h.dish_id, h.city, h.country, h.neighborhood
having count(*) >= 3
union all
select 'neighborhood'::text,
       null::uuid,
       h.city, h.country, h.neighborhood,
       h.dish_id,
       count(*)::integer,
       round(avg(h.r), 1),
       coalesce((select array_agg(o.occasion order by o.c desc, o.occasion)
                   from (select x.occasion, x.c from occ_area x
                          where x.dish_id = h.dish_id and x.city is not distinct from h.city
                            and x.country is not distinct from h.country and x.neighborhood = h.neighborhood
                          order by x.c desc, x.occasion limit 3) o), '{}'::text[]),
       round(avg((h.meals >= 2)::integer), 2)
  from hh_area h
 group by h.dish_id, h.city, h.country, h.neighborhood
having count(*) >= 3;
revoke all on public.community_dish_consensus from public, anon, authenticated;

-- repeat_order_rate = the share of those households that ate the dish there (or in that neighbourhood) more than once.
-- At most 50 rows; the three-household floor is checked again here so a later change to the view cannot lower it by accident.
create or replace function public.bb_community_dishes(
  p_city text default null, p_neighborhood text default null, p_dish_ids uuid[] default null, p_venue_id uuid default null, p_limit integer default 25)
returns table (grain text, venue_id uuid, venue_name text, venue_type text, city text, neighborhood text,
               canonical_dish_id uuid, dish_name text, cuisine_region text,
               unique_household_count integer, avg_rating numeric, top_occasions text[], repeat_order_rate numeric)
language sql stable security definer set search_path = ''
as $$
  select c.grain, c.venue_id, v.name, v.venue_type, c.city, c.neighborhood,
         c.canonical_dish_id, d.name, d.cuisine_region,
         c.unique_household_count, c.avg_rating, c.top_occasions, c.repeat_order_rate
    from public.community_dish_consensus c
    join public.canonical_dishes d on d.id = c.canonical_dish_id
    left join public.venues v on v.id = c.venue_id
   where (select auth.uid()) is not null
     and c.unique_household_count >= 3
     and (p_dish_ids is null or (cardinality(p_dish_ids) <= 50 and c.canonical_dish_id = any (p_dish_ids)))
     and (p_city is null or public.kg_norm(c.city) = public.kg_norm(p_city))
     and (p_neighborhood is null or public.kg_norm(c.neighborhood) = public.kg_norm(p_neighborhood))
     and (p_venue_id is null or c.venue_id = p_venue_id)
   order by c.avg_rating desc, c.unique_household_count desc, d.name
   limit greatest(1, least(coalesce(p_limit, 25), 50))
$$;
revoke all on function public.bb_community_dishes(text, text, uuid[], uuid, integer) from public, anon;
grant execute on function public.bb_community_dishes(text, text, uuid[], uuid, integer) to authenticated;

-- ---------- 9. what to add to the reference lists next, and the one-time catch-up ----------
-- Only text that 3 or more different households typed is shown, never who.
create or replace function public.admin_kg_unresolved_terms(p_limit integer default 100)
returns table (term_norm text, households bigint, meals bigint)
language sql stable security definer set search_path = ''
as $$
  select public.kg_norm(e.food), count(distinct e.owner_id), count(*)
    from public.entries e
    left join public.entry_resolutions r on r.entry_id = e.id
   where public.bb_is_admin() and e.status = 'complete' and public.kg_norm(e.food) is not null and r.canonical_dish_id is null
   group by public.kg_norm(e.food)
  having count(distinct e.owner_id) >= 3
   order by count(distinct e.owner_id) desc, count(*) desc, 1
   limit greatest(1, least(coalesce(p_limit, 100), 500))
$$;
revoke all on function public.admin_kg_unresolved_terms(integer) from public, anon;
grant execute on function public.admin_kg_unresolved_terms(integer) to authenticated;

create or replace function public.admin_kg_venue_candidates(p_limit integer default 100)
returns table (place_name text, city text, households bigint, meals bigint, avg_rating numeric)
language sql stable security definer set search_path = ''
as $$
  select mode() within group (order by btrim(e.place_name)), mode() within group (order by e.city),
         count(distinct e.owner_id), count(*), round(avg(e.rating)::numeric, 1)
    from public.entries e
    left join public.entry_resolutions r on r.entry_id = e.id
   where public.bb_is_admin() and e.status = 'complete' and public.kg_norm(e.place_name) is not null
     and coalesce(e.place_type, '') not in ('home', 'someone-else')
     and r.venue_id is null
   group by public.kg_norm(e.place_name), public.kg_norm(e.city)
  having count(distinct e.owner_id) >= 3
   order by count(distinct e.owner_id) desc, count(*) desc, 1
   limit greatest(1, least(coalesce(p_limit, 100), 500))
$$;
revoke all on function public.admin_kg_venue_candidates(integer) from public, anon;
grant execute on function public.admin_kg_venue_candidates(integer) to authenticated;

-- Resolve meals saved before this existed, in batches. DRY RUN BY DEFAULT: counts what would be recognised and writes nothing.
-- Service role only (it reads everyone's meals to match them; nothing leaves the database).
create or replace function public.kg_backfill_resolutions(p_limit integer default 500, p_dry_run boolean default true, p_force boolean default false)
returns table (entries_seen integer, dish_resolved integer, venue_resolved integer, applied boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  d record;
  vn record;
  n_seen integer := 0; n_dish integer := 0; n_venue integer := 0;
begin
  for r in
    select e.id, e.food, e.place_name, e.city, e.coords, e.place_type
      from public.entries e
      left join public.entry_resolutions x on x.entry_id = e.id
     where p_force or x.entry_id is null
     order by e.created_at, e.id
     limit greatest(1, least(coalesce(p_limit, 500), 5000))
  loop
    n_seen := n_seen + 1;
    if p_dry_run then
      select * into d from public.kg_match_dish(r.food);
      if found then n_dish := n_dish + 1; end if;
      select * into vn from public.kg_resolve_venue(r.place_name, r.city,
             case when public.bb_coords_ok(r.coords) then (r.coords ->> 'lat')::double precision end,
             case when public.bb_coords_ok(r.coords) then (r.coords ->> 'lon')::double precision end, r.place_type);
      if found then n_venue := n_venue + 1; end if;
    else
      perform public.kg_resolve_entry(r.id, p_force);
    end if;
  end loop;
  if not p_dry_run then
    -- how many meals now have a dish and a venue (all of them, not only this batch)
    select count(*) filter (where x.canonical_dish_id is not null), count(*) filter (where x.venue_id is not null)
      into n_dish, n_venue from public.entry_resolutions x;
  end if;
  return query select n_seen, n_dish, n_venue, not p_dry_run;
end
$$;
revoke all on function public.kg_backfill_resolutions(integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.kg_backfill_resolutions(integer, boolean, boolean) to service_role;
