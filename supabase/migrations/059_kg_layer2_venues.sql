-- ============================================================
-- Knowledge graph, layer 2: venues (places that serve food) and what they serve
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 058.
--
-- Why. A meal's place is free text today ("Dhaba on Main", "dhaba on main edison"). To say anything about a place, or to say what
-- people eat there, the text has to point at one thing.
--
-- THE PRIVACY RULE this layer is built around. A venue row is either
--   * PUBLIC  (owner_id is null): a restaurant, dhaba, stall or cafe anyone can eat at. Written only by us (migrations, the service
--     role, an admin). Never created from what one person typed. These are the only venues the community numbers (060) can use.
--   * PRIVATE (owner_id = a person): a home kitchen or anything else only that person should ever see. The person can add, change
--     and remove their own; nobody else can read them; they never reach the community numbers.
-- A meal at "home" or "someone else's place" is never matched to a public venue (see kg_resolve_venue).
--
-- WHAT THIS ADDS:
--  1. public.kg_geohash(lat, lng, precision) and public.kg_distance_m(...): small pure helpers (no PostGIS needed).
--  2. public.venues             name, type (restaurant, dhaba, street_stall, cafe, home_kitchen, cloud_kitchen), external ids
--                               (Google Places, Foursquare, OpenStreetMap), position, geohash, neighbourhood, city, country.
--                               Only IDS of outside places are stored, not their descriptions, ratings or photos: those belong to
--                               their owners and have their own terms (OpenStreetMap data is under the ODbL licence).
--  3. public.venue_menu_items   which canonical dish a venue serves, under what name, and a price tier (1 cheap .. 4 expensive).
--  4. public.kg_resolve_venue() free text place + city + position -> one PUBLIC venue, or nothing. Calls no AI.
--
-- Not changed: no existing table, policy or function; the app is untouched.
--
-- UNDO:
--   drop function if exists public.kg_resolve_venue(text, text, double precision, double precision, text);
--   drop table if exists public.venue_menu_items, public.venues;
--   drop function if exists public.kg_distance_m(double precision, double precision, double precision, double precision);
--   drop function if exists public.kg_geohash(double precision, double precision, integer);
-- ============================================================

-- ---------- 1. helpers ----------
create or replace function public.kg_geohash(p_lat double precision, p_lng double precision, p_precision integer default 7)
returns text
language plpgsql immutable parallel safe set search_path = ''
as $$
declare
  base32 constant text := '0123456789bcdefghjkmnpqrstuvwxyz';
  lat_lo double precision := -90;  lat_hi double precision := 90;
  lng_lo double precision := -180; lng_hi double precision := 180;
  mid double precision;
  bit_i integer := 0;
  ch integer := 0;
  even boolean := true;
  out text := '';
  prec integer := greatest(1, least(coalesce(p_precision, 7), 12));
begin
  if p_lat is null or p_lng is null or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    return null;
  end if;
  while char_length(out) < prec loop
    if even then
      mid := (lng_lo + lng_hi) / 2;
      if p_lng >= mid then ch := ch * 2 + 1; lng_lo := mid; else ch := ch * 2; lng_hi := mid; end if;
    else
      mid := (lat_lo + lat_hi) / 2;
      if p_lat >= mid then ch := ch * 2 + 1; lat_lo := mid; else ch := ch * 2; lat_hi := mid; end if;
    end if;
    even := not even;
    bit_i := bit_i + 1;
    if bit_i = 5 then
      out := out || substr(base32, ch + 1, 1);
      bit_i := 0;
      ch := 0;
    end if;
  end loop;
  return out;
end
$$;

-- great-circle distance in metres (haversine); null if any input is missing
create or replace function public.kg_distance_m(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision
language sql immutable parallel safe set search_path = ''
as $$
  select case when p_lat1 is null or p_lng1 is null or p_lat2 is null or p_lng2 is null then null
    else 2 * 6371000 * asin(least(1, sqrt(
           power(sin(radians(p_lat2 - p_lat1) / 2), 2)
           + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)))) end
$$;

-- pure helpers: signed-in people only (the venue columns below are computed with them as the person who writes the row)
revoke all on function public.kg_geohash(double precision, double precision, integer) from public, anon;
grant execute on function public.kg_geohash(double precision, double precision, integer) to authenticated;
revoke all on function public.kg_distance_m(double precision, double precision, double precision, double precision) from public, anon;
grant execute on function public.kg_distance_m(double precision, double precision, double precision, double precision) to authenticated;

-- ---------- 2. venues ----------
create table if not exists public.venues (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid references public.profiles (id) on delete cascade,       -- null = public venue; set = that person's private venue
  name             text not null check (char_length(name) between 1 and 200),
  name_norm        text generated always as (public.kg_norm(name)) stored,
  venue_type       text not null check (venue_type in ('restaurant', 'dhaba', 'street_stall', 'cafe', 'home_kitchen', 'cloud_kitchen')),
  google_place_id  text check (char_length(google_place_id) <= 200),
  foursquare_id    text check (char_length(foursquare_id) <= 100),
  osm_type         text check (osm_type in ('node', 'way', 'relation')),
  osm_id           bigint check (osm_id > 0),
  latitude         double precision check (latitude between -90 and 90),
  longitude        double precision check (longitude between -180 and 180),
  geohash          text generated always as (public.kg_geohash(latitude, longitude, 7)) stored,
  neighborhood     text check (char_length(neighborhood) <= 100),
  city             text check (char_length(city) <= 100),
  city_norm        text generated always as (public.kg_norm(city)) stored,
  country          text check (char_length(country) <= 100),
  is_active        boolean not null default true,
  created_via      text not null default 'curated' check (created_via in ('curated', 'import', 'promoted', 'owner')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint venues_position_pair_chk check ((latitude is null) = (longitude is null)),
  constraint venues_osm_pair_chk check ((osm_type is null) = (osm_id is null)),
  -- a private venue is the owner's own: created by them, and never carries an outside place id that could be looked up or joined
  constraint venues_private_shape_chk check (owner_id is null or (created_via = 'owner' and google_place_id is null and foursquare_id is null and osm_id is null)),
  constraint venues_public_shape_chk check (owner_id is not null or created_via <> 'owner'),
  -- a public venue cannot be somebody's home
  constraint venues_home_is_private_chk check (venue_type <> 'home_kitchen' or owner_id is not null)
);
create unique index if not exists venues_google_uniq on public.venues (google_place_id) where google_place_id is not null and owner_id is null;
create unique index if not exists venues_foursquare_uniq on public.venues (foursquare_id) where foursquare_id is not null and owner_id is null;
create unique index if not exists venues_osm_uniq on public.venues (osm_type, osm_id) where osm_id is not null and owner_id is null;
create index if not exists venues_public_city_name_idx on public.venues (city_norm, name_norm) where owner_id is null;
create index if not exists venues_public_geohash_idx on public.venues (geohash) where owner_id is null;
create index if not exists venues_owner_idx on public.venues (owner_id) where owner_id is not null;
create index if not exists venues_name_trgm_idx on public.venues using gin (name_norm extensions.gin_trgm_ops) where owner_id is null;

alter table public.venues enable row level security;
revoke all on public.venues from public, anon, authenticated;
grant select, insert, update, delete on public.venues to authenticated;
-- the column list the app may write on its own private venues: no ids of outside places, no flags that make a venue public
revoke insert, update on public.venues from authenticated;
grant insert (owner_id, name, venue_type, latitude, longitude, neighborhood, city, country, created_via) on public.venues to authenticated;
grant update (name, venue_type, latitude, longitude, neighborhood, city, country, is_active, updated_at) on public.venues to authenticated;

drop policy if exists "venues: public ones and your own private ones" on public.venues;
create policy "venues: public ones and your own private ones" on public.venues
  for select to authenticated using (owner_id is null or owner_id = (select auth.uid()));
drop policy if exists "venues: you can add your own private one" on public.venues;
create policy "venues: you can add your own private one" on public.venues
  for insert to authenticated with check (owner_id = (select auth.uid()) and created_via = 'owner');
drop policy if exists "venues: you can change your own private one" on public.venues;
create policy "venues: you can change your own private one" on public.venues
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "venues: you can remove your own private one" on public.venues;
create policy "venues: you can remove your own private one" on public.venues
  for delete to authenticated using (owner_id = (select auth.uid()));

-- at most 100 private venues a person (a floor under abuse; nobody has more homes than that)
create or replace function public.venues_private_cap() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.owner_id is not null
     and (select count(*) from public.venues v where v.owner_id = new.owner_id) >= 100 then
    raise exception 'too_many_private_venues' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function public.venues_private_cap() from public, anon, authenticated;
drop trigger if exists venues_private_cap on public.venues;
create trigger venues_private_cap before insert on public.venues for each row execute function public.venues_private_cap();

-- ---------- 3. what a venue serves ----------
create table if not exists public.venue_menu_items (
  id                uuid primary key default gen_random_uuid(),
  venue_id          uuid not null references public.venues (id) on delete cascade,
  canonical_dish_id uuid not null references public.canonical_dishes (id) on delete restrict,
  item_name         text not null check (char_length(item_name) between 1 and 200),
  item_name_norm    text generated always as (public.kg_norm(item_name)) stored,
  price_tier        smallint check (price_tier between 1 and 4),
  is_signature      boolean not null default false,
  is_active         boolean not null default true,
  source            text not null default 'curated' check (source in ('curated', 'venue_menu', 'menu_lookup')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists venue_menu_items_uniq on public.venue_menu_items (venue_id, canonical_dish_id, item_name_norm);
create index if not exists venue_menu_items_dish_idx on public.venue_menu_items (canonical_dish_id);

alter table public.venue_menu_items enable row level security;
revoke all on public.venue_menu_items from public, anon, authenticated;
grant select on public.venue_menu_items to authenticated;
-- visible exactly when the venue is (the subquery runs under the caller's own row security)
drop policy if exists "venue_menu_items: where the venue is visible" on public.venue_menu_items;
create policy "venue_menu_items: where the venue is visible" on public.venue_menu_items
  for select to authenticated using (exists (select 1 from public.venues v where v.id = venue_menu_items.venue_id));

-- ---------- 4. free text place -> one PUBLIC venue ----------
-- Never matches a private venue, and never matches at all for a meal at home or at someone else's place. Two ways, best first:
--   name_city  the same normalised name in the same normalised city                      confidence 0.95 (only if exactly one venue fits)
--   geo_name   within 200 m of the position AND a name at least half alike (trigram)     confidence 0.60 to 0.90
-- Several venues fitting equally well means "not sure", and the answer is nothing. Runs as the caller; calls no AI.
create or replace function public.kg_resolve_venue(
  p_place_name text, p_city text, p_lat double precision, p_lng double precision, p_place_type text default null)
returns table (venue_id uuid, method text, confidence numeric)
language plpgsql stable security invoker set search_path = ''
as $$
declare
  n text := public.kg_norm(left(coalesce(p_place_name, ''), 200));
  c text := public.kg_norm(left(coalesce(p_city, ''), 100));
  hits integer;
  best uuid;
begin
  if n is null or p_place_type in ('home', 'someone-else') then return; end if;

  if c is not null then
    select count(*), (array_agg(v.id order by v.id))[1] into hits, best
      from public.venues v
     where v.owner_id is null and v.is_active and v.name_norm = n and v.city_norm = c;
    if hits = 1 then
      return query select best, 'name_city'::text, 0.95::numeric;
      return;
    elsif hits > 1 then
      return;
    end if;
  end if;

  if p_lat is not null and p_lng is not null and p_lat between -90 and 90 and p_lng between -180 and 180 then
    return query
      with near as (
        select v.id, extensions.similarity(v.name_norm, n) as sim,
               public.kg_distance_m(p_lat, p_lng, v.latitude, v.longitude) as dist
          from public.venues v
         where v.owner_id is null and v.is_active and v.latitude is not null
           and v.latitude between p_lat - 0.003 and p_lat + 0.003
           and v.longitude between p_lng - 0.004 and p_lng + 0.004
      ), ok as (
        select id, sim from near where dist <= 200 and sim >= 0.5
      ), ranked as (
        select id, sim, rank() over (order by sim desc) as r from ok
      )
      select ranked.id, 'geo_name'::text, least(0.90, round((0.5 + 0.4 * ranked.sim)::numeric, 2))
        from ranked
       where ranked.r = 1 and (select count(*) from ranked x where x.r = 1) = 1;
  end if;
end
$$;
revoke all on function public.kg_resolve_venue(text, text, double precision, double precision, text) from public, anon;
grant execute on function public.kg_resolve_venue(text, text, double precision, double precision, text) to authenticated;
