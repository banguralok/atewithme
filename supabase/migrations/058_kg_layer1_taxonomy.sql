-- ============================================================
-- Knowledge graph, layer 1: the culinary taxonomy (ingredients, dishes, aliases)
--
-- Run this ONCE (beta stage first, see supabase/RELEASING.md), after 057. It is the first of three: 059 adds the venue layer,
-- 060 adds the social layer (companions, the link from a meal to a dish and a venue, the community numbers).
--
-- Why. Today a meal is free text: "Butter chicken", "butter chiken", "murgh makhani" are three different dishes to the database,
-- so nothing can be counted, matched or recommended by dish. This layer is the reference vocabulary that free text resolves to.
--
-- WHERE THE DATA COMES FROM (the licence rule, not optional):
--   * 'foodon'      FoodOn (https://foodon.org), CC BY 4.0. Commercial and derivative use allowed with attribution; the attribution
--                   line is stored in public.kg_sources and must be shown wherever we show or sell FoodOn-derived rows.
--   * 'curated'     written by us and reviewed by a person.
--   * 'llm_curated' drafted with an AI helper, then reviewed by a person (review_status says whether that has happened).
--   Nothing from FKG.in (Ashoka University, CC BY-NC-ND 4.0, non-commercial, no derivatives) is used, in any form. HEALS FoodKG
--   (Apache-2.0 code) is design inspiration only: its DATA terms are not stated (it is built on Recipe1M, whose terms we have not
--   verified), so none of its data is loaded. The check constraints below make any other source impossible to insert.
--
-- WHAT THIS ADDS (all reference data: a signed-in person can READ it, nobody can write it from the app; rows come from migrations
-- and the service role only):
--  1. public.kg_sources            the licence register: where every row came from and what we owe that source.
--  2. public.canonical_ingredients normalised ingredients, optional FoodOn link, origin, allergens, dietary flags (veg, vegan,
--                                  gluten-free, Jain). Consistency rules are checks: a vegan thing is vegetarian, a dairy thing
--                                  is not vegan, a Jain thing is vegetarian and has no egg, a gluten thing is not gluten-free.
--  3. public.canonical_dishes      normalised dishes: cuisine region, course type (dish, platter, beverage, dessert, street_food),
--                                  flavour profile, an optional parent (Hyderabadi biryani -> Biryani).
--  4. public.dish_ingredients      which ingredients a dish is made of.
--  5. public.dish_components       which dishes a platter (a thali) is made of.
--  6. public.dish_aliases          other names for a dish: synonyms, transliterations, regional and other-language names.
--  7. public.kg_norm(text)         the one text normaliser (lower case, accents folded, punctuation gone). Keeps non-Latin scripts.
--  8. public.kg_dish_terms         every name a dish goes by (its own name plus its aliases), one row each.
--  9. public.kg_search_dishes(text, int) and public.kg_expand_dishes(uuid[]): free text -> candidate dishes, and a dish -> the
--                                  dishes that count as "the same kind of thing" (variants, parent, siblings).
--
-- Allergen and dietary flags are INFORMATION FROM A DRAFT DATASET, not medical advice. review_status says whether a person checked
-- the row; the app must not present a draft row's flags as a guarantee.
--
-- Not changed: no existing table, policy or function; the app is untouched.
--
-- UNDO:
--   drop function if exists public.kg_expand_dishes(uuid[]);
--   drop function if exists public.kg_search_dishes(text, integer);
--   drop view if exists public.kg_dish_terms;
--   drop table if exists public.dish_aliases, public.dish_components, public.dish_ingredients,
--                        public.canonical_dishes, public.canonical_ingredients, public.kg_sources;
--   drop function if exists public.kg_norm(text);
--   (pg_trgm is left installed; it is harmless.)
-- ============================================================

create extension if not exists pg_trgm with schema extensions;

-- ---------- the one normaliser ----------
-- lower case, accents folded (Latin only), apostrophes dropped, "&" read as "and", every other ASCII punctuation mark and run of
-- spaces becomes one space. Letters of other scripts (Devanagari, Bengali, Tamil...) are left exactly as they are, because only
-- ASCII punctuation is touched. Returns null for text with nothing left in it.
create or replace function public.kg_norm(p text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select nullif(btrim(regexp_replace(
           regexp_replace(
             regexp_replace(
               translate(lower(coalesce(p, '')),
                         'áàâäãåāăąçćčďéèêëēėęěíìîïīįıñńňóòôöõøōőśšşťúùûüūůűųýÿźżž',
                         'aaaaaaaaacccdeeeeeeeeiiiiiiinnnoooooooossstuuuuuuuuyyzzz'),
               '[''’`]', '', 'g'),
             '\s*&\s*', ' and ', 'g'),
           '[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e\s]+', ' ', 'g')), '')
$$;
revoke all on function public.kg_norm(text) from public, anon;
grant execute on function public.kg_norm(text) to authenticated;

-- ---------- 1. the licence register ----------
create table if not exists public.kg_sources (
  id          text primary key check (id in ('foodon', 'curated', 'llm_curated')),
  name        text not null check (char_length(name) <= 120),
  licence     text not null check (char_length(licence) <= 40),
  licence_url text check (char_length(licence_url) <= 300),
  attribution text not null check (char_length(attribution) <= 500),   -- the line to show wherever rows from this source are shown
  source_url  text check (char_length(source_url) <= 300),
  version     text check (char_length(version) <= 60),
  notes       text check (char_length(notes) <= 1000)
);

insert into public.kg_sources (id, name, licence, licence_url, attribution, source_url, notes) values
  ('foodon', 'FoodOn food ontology', 'CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/',
   'Contains terms and identifiers from FoodOn (https://foodon.org), used under the Creative Commons Attribution 4.0 licence. We added to and changed them.',
   'https://foodon.org', 'Commercial and derivative use allowed with attribution. The ontology imports terms from other ontologies (for example NCBITaxon, ChEBI, UBERON); check the licence of a term''s home ontology before copying anything beyond its identifier and label.'),
  ('curated', 'Curated by 8w/me', 'internal', null,
   'Compiled by 8w/me.', null, 'Written by a person on our team.'),
  ('llm_curated', 'Drafted with an AI helper, reviewed by 8w/me', 'internal', null,
   'Compiled by 8w/me.', null, 'Drafted with an AI helper; review_status shows whether a person has checked the row.')
on conflict (id) do nothing;

-- ---------- 2. ingredients ----------
create table if not exists public.canonical_ingredients (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  name          text not null check (char_length(name) between 1 and 120),
  name_norm     text generated always as (public.kg_norm(name)) stored,
  foodon_uri    text unique check (foodon_uri ~ '^http://purl\.obolibrary\.org/obo/FOODON_[0-9]+$'),
  external_ids  jsonb not null default '{}'::jsonb check (jsonb_typeof(external_ids) = 'object' and pg_column_size(external_ids) < 2000),
  origin        text not null check (origin in ('plant', 'animal', 'dairy', 'egg', 'seafood', 'spice_herb', 'fungus', 'mineral', 'processed', 'other')),
  allergens     text[] not null default '{}'
                  check (allergens <@ array['gluten', 'dairy', 'egg', 'peanut', 'tree_nut', 'soy', 'fish', 'shellfish', 'mollusc', 'sesame', 'mustard', 'celery', 'sulphites', 'lupin']),
  vegetarian    boolean not null,
  vegan         boolean not null,
  gluten_free   boolean not null,
  jain          boolean not null,
  review_status text not null default 'draft' check (review_status in ('draft', 'reviewed', 'rejected')),
  source        text not null references public.kg_sources (id),
  source_uri    text check (char_length(source_uri) <= 300),
  licence       text not null check (char_length(licence) <= 40),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint canonical_ingredients_licence_chk check (
    (source = 'foodon' and licence = 'CC-BY-4.0') or (source in ('curated', 'llm_curated') and licence = 'internal')),
  constraint canonical_ingredients_foodon_chk check (foodon_uri is null or source = 'foodon' or external_ids ? 'foodon_mapped_by'),
  constraint canonical_ingredients_diet_chk check (
    (not vegan or vegetarian)
    and (origin not in ('dairy', 'egg') or not vegan)
    and (origin <> 'seafood' or (not vegetarian and not vegan))
    and (not ('dairy' = any (allergens) or 'egg' = any (allergens)) or not vegan)
    and (not ('fish' = any (allergens) or 'shellfish' = any (allergens) or 'mollusc' = any (allergens)) or not vegetarian)
    and (not ('gluten' = any (allergens)) or not gluten_free)
    and (not jain or (vegetarian and origin <> 'egg'))
  )
);
create index if not exists canonical_ingredients_name_norm_idx on public.canonical_ingredients (name_norm);

-- ---------- 3. dishes ----------
create table if not exists public.canonical_dishes (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 100),
  name           text not null check (char_length(name) between 1 and 160),
  name_norm      text generated always as (public.kg_norm(name)) stored,
  description    text check (char_length(description) <= 500),
  cuisine_region text check (char_length(cuisine_region) <= 60),            -- Punjabi, Awadhi, Udupi, Hyderabadi, Italian, ...
  cuisine_family text check (cuisine_family in ('indian', 'italian', 'chinese', 'thai', 'mexican', 'japanese', 'mediterranean', 'american', 'continental', 'other')),
  country_code   text check (country_code ~ '^[A-Z]{2}$'),
  course_type    text not null check (course_type in ('dish', 'platter', 'beverage', 'dessert', 'street_food')),
  flavor_profile text[] not null default '{}'
                   check (flavor_profile <@ array['spicy', 'mild', 'sweet', 'sour', 'tangy', 'salty', 'savoury', 'umami', 'bitter', 'smoky', 'creamy', 'buttery', 'nutty', 'herbal', 'fermented', 'crispy', 'fresh', 'rich']),
  parent_dish_id uuid references public.canonical_dishes (id) on delete set null,   -- a variant points at the general dish
  foodon_uri     text check (foodon_uri ~ '^http://purl\.obolibrary\.org/obo/FOODON_[0-9]+$'),
  external_ids   jsonb not null default '{}'::jsonb check (jsonb_typeof(external_ids) = 'object' and pg_column_size(external_ids) < 2000),
  review_status  text not null default 'draft' check (review_status in ('draft', 'reviewed', 'rejected')),
  source         text not null references public.kg_sources (id),
  source_uri     text check (char_length(source_uri) <= 300),
  licence        text not null check (char_length(licence) <= 40),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint canonical_dishes_not_own_parent_chk check (parent_dish_id is distinct from id),
  constraint canonical_dishes_licence_chk check (
    (source = 'foodon' and licence = 'CC-BY-4.0') or (source in ('curated', 'llm_curated') and licence = 'internal'))
);
-- the same name may exist in two regions (Kadhi), but not twice in one
create unique index if not exists canonical_dishes_name_region_uniq on public.canonical_dishes (name_norm, coalesce(cuisine_region, ''));
create index if not exists canonical_dishes_parent_idx on public.canonical_dishes (parent_dish_id);
create index if not exists canonical_dishes_family_idx on public.canonical_dishes (cuisine_family);

-- ---------- 4. what a dish is made of ----------
create table if not exists public.dish_ingredients (
  dish_id       uuid not null references public.canonical_dishes (id) on delete cascade,
  ingredient_id uuid not null references public.canonical_ingredients (id) on delete restrict,
  role          text not null default 'core' check (role in ('main', 'core', 'optional', 'garnish')),
  primary key (dish_id, ingredient_id)
);
create index if not exists dish_ingredients_ingredient_idx on public.dish_ingredients (ingredient_id);

-- ---------- 5. what a platter is made of ----------
create table if not exists public.dish_components (
  platter_dish_id   uuid not null references public.canonical_dishes (id) on delete cascade,
  component_dish_id uuid not null references public.canonical_dishes (id) on delete restrict,
  primary key (platter_dish_id, component_dish_id),
  check (platter_dish_id <> component_dish_id)
);
create index if not exists dish_components_component_idx on public.dish_components (component_dish_id);

-- ---------- 6. other names for a dish ----------
create table if not exists public.dish_aliases (
  id            uuid primary key default gen_random_uuid(),
  dish_id       uuid not null references public.canonical_dishes (id) on delete cascade,
  alias         text not null check (char_length(alias) between 1 and 160),
  alias_norm    text generated always as (public.kg_norm(alias)) stored,
  language      text not null check (language ~ '^[a-z]{2,3}(-[A-Za-z]{2,4})?$'),       -- hi, mr, bn, ta, en, en-IN ...
  script        text not null default 'latin' check (script in ('latin', 'devanagari', 'bengali', 'gujarati', 'gurmukhi', 'tamil', 'telugu', 'kannada', 'malayalam', 'arabic', 'other')),
  kind          text not null default 'synonym' check (kind in ('synonym', 'transliteration', 'regional_name', 'abbreviation', 'misspelling')),
  region        text check (char_length(region) <= 60),
  review_status text not null default 'draft' check (review_status in ('draft', 'reviewed', 'rejected')),
  source        text not null references public.kg_sources (id),
  source_uri    text check (char_length(source_uri) <= 300),
  licence       text not null check (char_length(licence) <= 40),
  created_at    timestamptz not null default now(),
  constraint dish_aliases_alias_norm_chk check (alias_norm is not null),
  constraint dish_aliases_licence_chk check (
    (source = 'foodon' and licence = 'CC-BY-4.0') or (source in ('curated', 'llm_curated') and licence = 'internal'))
);
create unique index if not exists dish_aliases_dish_alias_uniq on public.dish_aliases (dish_id, alias_norm);
create index if not exists dish_aliases_alias_norm_idx on public.dish_aliases (alias_norm);
create index if not exists dish_aliases_alias_trgm_idx on public.dish_aliases using gin (alias_norm extensions.gin_trgm_ops);
create index if not exists canonical_dishes_name_trgm_idx on public.canonical_dishes using gin (name_norm extensions.gin_trgm_ops);

-- ---------- who can do what: signed-in people read, nobody writes from the app ----------
do $$
declare t text;
begin
  foreach t in array array['kg_sources', 'canonical_ingredients', 'canonical_dishes', 'dish_ingredients', 'dish_components', 'dish_aliases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || ': signed-in people can read it', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || ': signed-in people can read it', t);
  end loop;
end
$$;

-- ---------- 8. every name a dish goes by ----------
-- Runs as the caller, so row security applies (signed-in people only). A dish whose review_status is 'rejected' has no names here.
create or replace view public.kg_dish_terms with (security_invoker = true) as
  select d.id as dish_id, d.name as term, d.name_norm as term_norm, 'name'::text as kind, 'en'::text as language
    from public.canonical_dishes d
   where d.review_status <> 'rejected' and d.name_norm is not null
  union all
  select a.dish_id, a.alias, a.alias_norm, a.kind, a.language
    from public.dish_aliases a
    join public.canonical_dishes d on d.id = a.dish_id
   where a.review_status <> 'rejected' and d.review_status <> 'rejected';
revoke all on public.kg_dish_terms from public, anon;
grant select on public.kg_dish_terms to authenticated;

-- ---------- 9. free text -> candidate dishes ----------
-- Four ways to match, best first. Each dish is returned once, with its best way:
--   exact   the whole text is one of the dish's names                       score 1.00
--   phrase  a MULTI-WORD name of the dish appears inside the text           score 0.80 to 0.95 (longer name, higher)
--           ("butter chicken with naan" contains "butter chicken"). One-word names never match this way: "tea" or
--           "rice" inside a sentence is not enough to say which dish it was.
--   fuzzy   a name is close to the text by trigram similarity (typos)       score 0.45 to 0.90, only at 0.55 or more
-- It runs as the caller and calls no AI, so it costs nothing and does not touch the daily AI allowance.
create or replace function public.kg_search_dishes(p_text text, p_limit integer default 5)
returns table (dish_id uuid, slug text, name text, matched_term text, method text, score numeric)
language sql stable security invoker set search_path = ''
as $$
  with q as (select public.kg_norm(left(coalesce(p_text, ''), 200)) as n),
  hits as (
    select t.dish_id, t.term, 'exact'::text as method, 1.00::numeric as score
      from public.kg_dish_terms t, q
     where q.n is not null and t.term_norm = q.n
    union all
    select t.dish_id, t.term, 'phrase',
           least(0.95, 0.80 + 0.01 * char_length(t.term_norm))::numeric
      from public.kg_dish_terms t, q
     where q.n is not null
       and t.term_norm like '% %'
       and t.term_norm <> q.n
       and (' ' || q.n || ' ') like ('% ' || replace(replace(t.term_norm, '%', ''), '_', '') || ' %')
    union all
    select t.dish_id, t.term, 'fuzzy',
           round(0.9 * extensions.similarity(t.term_norm, q.n)::numeric, 2)
      from public.kg_dish_terms t, q
     where q.n is not null and char_length(q.n) >= 4
       and t.term_norm <> q.n
       and extensions.similarity(t.term_norm, q.n) >= 0.55
  ),
  best as (
    select distinct on (h.dish_id) h.dish_id, h.term, h.method, h.score
      from hits h
     order by h.dish_id, h.score desc, h.term
  )
  select d.id, d.slug, d.name, b.term, b.method, b.score
    from best b
    join public.canonical_dishes d on d.id = b.dish_id
   order by b.score desc, d.name
   limit greatest(1, least(coalesce(p_limit, 5), 20))
$$;
revoke all on function public.kg_search_dishes(text, integer) from public, anon;
grant execute on function public.kg_search_dishes(text, integer) to authenticated;

-- ---------- a dish -> the dishes that count as the same kind of thing ----------
-- self, its variants (children), its parent, and the parent's other variants (siblings). One level each way, at most 20 dishes in.
create or replace function public.kg_expand_dishes(p_ids uuid[])
returns table (dish_id uuid, relation text)
language sql stable security invoker set search_path = ''
as $$
  with ids as (select distinct u as id from unnest(coalesce(p_ids, '{}'::uuid[])) u limit 20),
  rel as (
    select d.id as dish_id, 'self'::text as relation, 1 as rank
      from public.canonical_dishes d join ids on ids.id = d.id
    union all
    select c.id, 'variant', 2
      from public.canonical_dishes c join ids on ids.id = c.parent_dish_id
    union all
    select p.id, 'parent', 3
      from public.canonical_dishes d join ids on ids.id = d.id
      join public.canonical_dishes p on p.id = d.parent_dish_id
    union all
    select s.id, 'sibling', 4
      from public.canonical_dishes d join ids on ids.id = d.id
      join public.canonical_dishes s on s.parent_dish_id = d.parent_dish_id and s.id <> d.id
  )
  select distinct on (r.dish_id) r.dish_id, r.relation
    from rel r
    join public.canonical_dishes d on d.id = r.dish_id and d.review_status <> 'rejected'
   order by r.dish_id, r.rank
$$;
revoke all on function public.kg_expand_dishes(uuid[]) from public, anon;
grant execute on function public.kg_expand_dishes(uuid[]) to authenticated;
