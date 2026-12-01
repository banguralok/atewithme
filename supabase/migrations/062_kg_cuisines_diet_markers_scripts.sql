-- ============================================================
-- Knowledge graph: a cuisine list that can grow, diet markers on ingredients, more writing systems (062)
--
-- Run this ONCE, on the beta stage first (see supabase/RELEASING.md), after 061. The food knowledge graph (058 to 062) is parked on the
-- beta stage by the owner (supabase/PARKED.txt): this goes to beta only, not to production, until the owner says otherwise.
-- Plan and reasons: supabase/KG_SEEDING_PLAN.md (owner approved the order on 2026-11-30).
--
-- Why. People will log meals from many countries (users in India and the US, and US users come from anywhere). Today:
--   * a dish's cuisine family is one of ten words (indian, italian, ... other), so Korean, Vietnamese, Ethiopian, Lebanese and the rest
--     would all be "other"; and the app's own list is short (people typed Argentine and Norwegian by hand on production);
--   * the dietary flags cover vegetarian, vegan, gluten-free and Jain, but not the plain facts people avoid for religion or choice;
--   * an alias can only say it is written in an Indian script, Latin or Arabic.
--
-- WHAT THIS CHANGES (reference data only; no app change, no change to who can read or write anything that holds a person's data):
--  1. public.kg_cuisines        the list of cuisines a meal or a dish can have: slug (the stored value), name, a coarse group (south-asian,
--                               east-asian, ... used when one cuisine has too few households for a community number), country, other names
--                               people type, an order. About 50 rows are added here, drafted with an AI helper and marked 'draft' until
--                               a person reviews them. Signed-in people can read it; nobody can write it from the app.
--  2. canonical_dishes.cuisine_family  stops being a closed list of ten words and must be a slug in kg_cuisines (the ten old words are all in it).
--  3. public.kg_cuisine_family(text)   now reads kg_cuisines instead of a fixed list, so one list serves both: a typed-in "Argentine" or
--                               "south indian" resolves to its cuisine. 'indian-home' and 'indian-restaurant' still mean indian,
--                               'street-food' still says nothing. It changes from immutable to stable (it reads a table); nothing
--                               uses it in an index or a stored column, only the view kg_meal_facts.
--  4. canonical_ingredients.diet_markers  plain facts an ingredient contains: pork, beef, alcohol, gelatin. NOT halal or kosher labels:
--                               we cannot certify either. A pork, beef or gelatin ingredient cannot be marked vegetarian.
--  5. dish_aliases.script       also han, kana, hangul, thai, cyrillic, greek, hebrew.
--
-- Not changed: any existing row (the tables are empty today), who can read or write what, the app.
-- The seeded list is a starting point for the owner to review, not a final taxonomy; adding a cuisine later is an insert, not a migration.
--
-- UNDO (in this order):
--   alter table public.dish_aliases drop constraint if exists dish_aliases_script_chk;   -- fails while an alias uses a new script: remove those first
--   alter table public.dish_aliases add constraint dish_aliases_script_check check (script in ('latin', 'devanagari', 'bengali', 'gujarati', 'gurmukhi', 'tamil', 'telugu', 'kannada', 'malayalam', 'arabic', 'other'));
--   alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_markers_chk, drop constraint if exists canonical_ingredients_markers_diet_chk, drop column if exists diet_markers;
--   create or replace function public.kg_cuisine_family(p_cuisine text) returns text language sql immutable parallel safe set search_path = '' as $f$
--     select case p_cuisine when 'indian-home' then 'indian' when 'indian-restaurant' then 'indian' when 'italian' then 'italian' when 'chinese' then 'chinese'
--       when 'thai' then 'thai' when 'mexican' then 'mexican' when 'japanese' then 'japanese' when 'mediterranean' then 'mediterranean' when 'american' then 'american'
--       when 'continental' then 'continental' when 'other' then 'other' else null end $f$;
--   alter table public.canonical_dishes drop constraint if exists canonical_dishes_cuisine_family_fkey;   -- fails while a dish uses a new cuisine: remove or change those first
--   alter table public.canonical_dishes add constraint canonical_dishes_cuisine_family_check check (cuisine_family in ('indian', 'italian', 'chinese', 'thai', 'mexican', 'japanese', 'mediterranean', 'american', 'continental', 'other'));
--   drop table if exists public.kg_cuisines;
-- ============================================================

-- ---------- 1. the cuisine list ----------
create table if not exists public.kg_cuisines (
  slug          text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 40),
  name          text not null check (char_length(name) between 1 and 80),
  name_norm     text generated always as (public.kg_norm(name)) stored,
  group_name    text not null check (group_name in ('south-asian', 'east-asian', 'southeast-asian', 'middle-eastern', 'african', 'european', 'north-american', 'latin-american', 'caribbean', 'other')),
  country_code  text check (country_code ~ '^[A-Z]{2}$'),
  aliases       text[] not null default '{}' check (cardinality(aliases) <= 40),   -- other names people type: south indian, korea, ...
  sort_order    integer not null default 1000 check (sort_order between 0 and 10000),
  review_status text not null default 'draft' check (review_status in ('draft', 'reviewed', 'rejected')),
  source        text not null references public.kg_sources (id),
  licence       text not null check (char_length(licence) <= 40),
  created_at    timestamptz not null default now(),
  constraint kg_cuisines_name_norm_chk check (name_norm is not null),
  constraint kg_cuisines_licence_chk check (source in ('curated', 'llm_curated') and licence = 'internal')
);
create unique index if not exists kg_cuisines_name_norm_uniq on public.kg_cuisines (name_norm);

alter table public.kg_cuisines enable row level security;
revoke all on public.kg_cuisines from public, anon, authenticated;
grant select on public.kg_cuisines to authenticated;
drop policy if exists "kg_cuisines: signed-in people can read it" on public.kg_cuisines;
create policy "kg_cuisines: signed-in people can read it" on public.kg_cuisines for select to authenticated using (true);

-- ---------- 2. the starting list (drafted with an AI helper; a person reviews it) ----------
insert into public.kg_cuisines (slug, name, group_name, country_code, aliases, sort_order, source, licence) values
  ('indian', 'Indian', 'south-asian', 'IN', array['north indian', 'south indian', 'punjabi', 'gujarati', 'rajasthani', 'bengali', 'maharashtrian', 'marathi', 'kerala', 'keralan', 'hyderabadi', 'goan', 'mughlai', 'tamil', 'andhra', 'kashmiri', 'udupi', 'konkani', 'odia', 'assamese'], 10, 'llm_curated', 'internal'),
  ('italian', 'Italian', 'european', 'IT', array['italy', 'sicilian', 'tuscan', 'neapolitan', 'roman'], 20, 'llm_curated', 'internal'),
  ('chinese', 'Chinese', 'east-asian', 'CN', array['cantonese', 'sichuan', 'szechuan', 'hunan', 'shanghainese', 'dim sum', 'hong kong'], 30, 'llm_curated', 'internal'),
  ('thai', 'Thai', 'southeast-asian', 'TH', array['thailand'], 40, 'llm_curated', 'internal'),
  ('mexican', 'Mexican', 'latin-american', 'MX', array['mexico', 'tex mex', 'oaxacan', 'yucatecan'], 50, 'llm_curated', 'internal'),
  ('japanese', 'Japanese', 'east-asian', 'JP', array['japan'], 60, 'llm_curated', 'internal'),
  ('mediterranean', 'Mediterranean', 'european', null, '{}', 70, 'llm_curated', 'internal'),
  ('american', 'American', 'north-american', 'US', array['usa', 'us', 'southern', 'soul food', 'bbq', 'barbecue', 'cajun', 'creole', 'new england', 'californian'], 80, 'llm_curated', 'internal'),
  ('continental', 'Continental', 'european', null, '{}', 90, 'llm_curated', 'internal'),
  ('korean', 'Korean', 'east-asian', 'KR', array['korea', 'korean bbq'], 100, 'llm_curated', 'internal'),
  ('vietnamese', 'Vietnamese', 'southeast-asian', 'VN', array['vietnam'], 110, 'llm_curated', 'internal'),
  ('filipino', 'Filipino', 'southeast-asian', 'PH', array['philippine', 'philippines', 'pinoy'], 120, 'llm_curated', 'internal'),
  ('indonesian', 'Indonesian', 'southeast-asian', 'ID', array['indonesia', 'balinese', 'javanese'], 130, 'llm_curated', 'internal'),
  ('malaysian', 'Malaysian', 'southeast-asian', 'MY', array['malaysia', 'singaporean', 'nyonya', 'peranakan'], 140, 'llm_curated', 'internal'),
  ('taiwanese', 'Taiwanese', 'east-asian', 'TW', array['taiwan'], 150, 'llm_curated', 'internal'),
  ('pakistani', 'Pakistani', 'south-asian', 'PK', array['pakistan'], 160, 'llm_curated', 'internal'),
  ('bangladeshi', 'Bangladeshi', 'south-asian', 'BD', array['bangladesh'], 170, 'llm_curated', 'internal'),
  ('sri-lankan', 'Sri Lankan', 'south-asian', 'LK', array['sri lanka', 'ceylonese'], 180, 'llm_curated', 'internal'),
  ('nepali', 'Nepali', 'south-asian', 'NP', array['nepalese', 'nepal'], 190, 'llm_curated', 'internal'),
  ('middle-eastern', 'Middle Eastern', 'middle-eastern', null, array['middle east', 'arab', 'arabic', 'levantine', 'syrian', 'jordanian', 'palestinian', 'israeli', 'egyptian', 'iraqi', 'yemeni', 'gulf'], 200, 'llm_curated', 'internal'),
  ('lebanese', 'Lebanese', 'middle-eastern', 'LB', array['lebanon'], 210, 'llm_curated', 'internal'),
  ('turkish', 'Turkish', 'middle-eastern', 'TR', array['turkey'], 220, 'llm_curated', 'internal'),
  ('persian', 'Persian', 'middle-eastern', 'IR', array['iranian', 'iran'], 230, 'llm_curated', 'internal'),
  ('french', 'French', 'european', 'FR', array['france', 'provencal'], 240, 'llm_curated', 'internal'),
  ('spanish', 'Spanish', 'european', 'ES', array['spain', 'catalan', 'basque', 'tapas'], 250, 'llm_curated', 'internal'),
  ('portuguese', 'Portuguese', 'european', 'PT', array['portugal'], 260, 'llm_curated', 'internal'),
  ('greek', 'Greek', 'european', 'GR', array['greece'], 270, 'llm_curated', 'internal'),
  ('german', 'German', 'european', 'DE', array['germany', 'bavarian'], 280, 'llm_curated', 'internal'),
  ('british', 'British', 'european', 'GB', array['english', 'scottish', 'welsh', 'irish', 'uk', 'pub food'], 290, 'llm_curated', 'internal'),
  ('polish', 'Polish', 'european', 'PL', array['poland'], 300, 'llm_curated', 'internal'),
  ('russian', 'Russian', 'european', 'RU', array['russia', 'ukrainian', 'eastern european'], 310, 'llm_curated', 'internal'),
  ('norwegian', 'Norwegian', 'european', 'NO', array['norway'], 320, 'llm_curated', 'internal'),
  ('nordic', 'Nordic', 'european', null, array['scandinavian', 'swedish', 'danish', 'finnish', 'icelandic'], 330, 'llm_curated', 'internal'),
  ('canadian', 'Canadian', 'north-american', 'CA', array['canada'], 340, 'llm_curated', 'internal'),
  ('argentine', 'Argentine', 'latin-american', 'AR', array['argentina', 'argentinian', 'argentinean'], 350, 'llm_curated', 'internal'),
  ('brazilian', 'Brazilian', 'latin-american', 'BR', array['brazil'], 360, 'llm_curated', 'internal'),
  ('peruvian', 'Peruvian', 'latin-american', 'PE', array['peru'], 370, 'llm_curated', 'internal'),
  ('colombian', 'Colombian', 'latin-american', 'CO', array['colombia'], 380, 'llm_curated', 'internal'),
  ('latin-american', 'Latin American', 'latin-american', null, array['south american', 'central american', 'latin', 'salvadoran', 'guatemalan', 'honduran', 'venezuelan', 'chilean', 'ecuadorian', 'bolivian', 'uruguayan', 'nicaraguan', 'costa rican', 'panamanian'], 390, 'llm_curated', 'internal'),
  ('caribbean', 'Caribbean', 'caribbean', null, array['west indian', 'haitian', 'trinidadian', 'dominican', 'puerto rican', 'bahamian', 'barbadian'], 400, 'llm_curated', 'internal'),
  ('cuban', 'Cuban', 'caribbean', 'CU', array['cuba'], 410, 'llm_curated', 'internal'),
  ('jamaican', 'Jamaican', 'caribbean', 'JM', array['jamaica'], 420, 'llm_curated', 'internal'),
  ('ethiopian', 'Ethiopian', 'african', 'ET', array['ethiopia', 'eritrean'], 430, 'llm_curated', 'internal'),
  ('nigerian', 'Nigerian', 'african', 'NG', array['nigeria', 'west african', 'ghanaian', 'senegalese'], 440, 'llm_curated', 'internal'),
  ('moroccan', 'Moroccan', 'african', 'MA', array['morocco', 'north african', 'tunisian', 'algerian'], 450, 'llm_curated', 'internal'),
  ('african', 'African', 'african', null, array['south african', 'east african', 'kenyan', 'somali', 'sudanese'], 460, 'llm_curated', 'internal'),
  ('other', 'Other', 'other', null, array['fusion', 'mixed', 'international'], 9000, 'llm_curated', 'internal')
on conflict (slug) do nothing;

-- ---------- 3. a dish's cuisine must be one on the list ----------
-- 058 wrote this check inline on the column, so Postgres named it canonical_dishes_cuisine_family_check.
alter table public.canonical_dishes drop constraint if exists canonical_dishes_cuisine_family_check;
alter table public.canonical_dishes drop constraint if exists canonical_dishes_cuisine_family_fkey;
alter table public.canonical_dishes add constraint canonical_dishes_cuisine_family_fkey
  foreign key (cuisine_family) references public.kg_cuisines (slug) on update restrict on delete restrict;

-- ---------- 4. the mapper reads the list ----------
-- Whatever a person's meal says under cuisine (a slug, a name, or a name they typed) -> the slug, or null. An exact slug wins over an exact name,
-- which wins over another name people type. 'indian-home' and 'indian-restaurant' keep meaning indian; 'street-food' says nothing.
create or replace function public.kg_cuisine_family(p_cuisine text) returns text
language sql stable parallel safe set search_path = ''
as $$
  select case
    when p_cuisine in ('indian-home', 'indian-restaurant') then 'indian'
    when p_cuisine = 'street-food' then null
    else (select c.slug
            from public.kg_cuisines c
           where c.slug = p_cuisine
              or c.name_norm = public.kg_norm(p_cuisine)
              or public.kg_norm(p_cuisine) in (select public.kg_norm(a) from unnest(c.aliases) a)
           order by (c.slug = p_cuisine) desc, (c.name_norm = public.kg_norm(p_cuisine)) desc, c.sort_order, c.slug
           limit 1)
  end
$$;
revoke all on function public.kg_cuisine_family(text) from public, anon;
grant execute on function public.kg_cuisine_family(text) to authenticated;

-- ---------- 5. diet markers on ingredients ----------
alter table public.canonical_ingredients add column if not exists diet_markers text[] not null default '{}';
alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_markers_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_markers_chk check (diet_markers <@ array['pork', 'beef', 'alcohol', 'gelatin']);
alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_markers_diet_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_markers_diet_chk check (not (diet_markers && array['pork', 'beef', 'gelatin']) or not vegetarian);

-- ---------- 6. more writing systems for aliases ----------
alter table public.dish_aliases drop constraint if exists dish_aliases_script_check;
alter table public.dish_aliases drop constraint if exists dish_aliases_script_chk;
alter table public.dish_aliases add constraint dish_aliases_script_chk check (script in ('latin', 'devanagari', 'bengali', 'gujarati', 'gurmukhi', 'tamil', 'telugu', 'kannada', 'malayalam', 'arabic', 'han', 'kana', 'hangul', 'thai', 'cyrillic', 'greek', 'hebrew', 'other'));
