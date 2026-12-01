-- ============================================================
-- Knowledge graph: two more open sources, Wikidata and USDA FoodData Central (061)
--
-- Run this ONCE, on the beta stage first (see supabase/RELEASING.md), after 060. The food knowledge graph (058 to 061) is parked on the
-- beta stage by the owner (supabase/PARKED.txt): this goes to beta only, not to production, until the owner says otherwise.
--
-- Why. 058 lets a row come from only three places: FoodOn, our own curation, and AI-drafted-then-reviewed. That is enough to start but
-- thin for Indian dishes and for names in Indian languages. Two open sources fill the gap without a licence problem (checked
-- 2026-11-30 against their own licence pages):
--   * 'wikidata'  Wikidata (https://www.wikidata.org), CC0 1.0: every item is public domain, no attribution needed (we give one anyway).
--                 We take only: the item number (Q-number), its labels in other languages (these become dish aliases), and the
--                 plain facts "this is a dish" / "this is a food". Not Wikipedia text (that is share-alike), not Commons pictures (each
--                 has its own licence), not anything a Wikidata item merely copied from a third party.
--   * 'usda_fdc'  USDA FoodData Central (https://fdc.nal.usda.gov), public domain, CC0 1.0, credit asked for. INGREDIENTS ONLY, and
--                 the generic foods (Foundation, SR Legacy). Not the Branded Foods rows (brand names, barcodes, maker text).
-- Still out, in any form: FKG.in (non-commercial, no derivatives) and every dataset built on recipe collections that were made for
-- research only. The licence checks below make any other source impossible to insert, exactly as 058 did.
--
-- WHAT THIS CHANGES (reference data only; no app change, no function change, no policy change):
--  1. kg_sources              may now hold 'wikidata' and 'usda_fdc' (the id check is widened to five), and the two rows are added with
--                             their attribution line and the rules for what may be taken.
--  2. licence pairs           one exact pair per source on dishes, ingredients and aliases: foodon = CC-BY-4.0, wikidata and usda_fdc =
--                             CC0-1.0, curated and llm_curated = internal. 'usda_fdc' is allowed on ingredients only.
--  3. new identifier columns  canonical_dishes.wikidata_qid, canonical_ingredients.wikidata_qid and canonical_ingredients.usda_fdc_id
--                             (all optional). These are the ONE place these identifiers live; do not put them in external_ids.
--                             Not unique: one Wikidata item can stand for two of our rows (a general dish and a regional one), and one
--                             FDC food for two of our ingredients.
--  4. provenance rules        a row whose source is 'wikidata' must carry its Q-number; one whose source is 'usda_fdc' its FDC number;
--                             an alias from Wikidata must name its item in source_uri; and a curated or AI-drafted row that carries
--                             one of these identifiers must say who mapped it (external_ids key wikidata_mapped_by / usda_fdc_mapped_by),
--                             as 058 already requires for a FoodOn address. A Q-number is read from Wikidata by a person or a script,
--                             never written by an AI model from memory: models invent plausible ones.
--
-- Not changed: any existing row (the tables are empty today), any table's access rules, any function, the app.
--
-- UNDO (in this order; step 1 is needed first, or steps 4 and 5 fail because rows from the two sources still exist):
--   delete from public.dish_aliases where source in ('wikidata', 'usda_fdc');
--   delete from public.canonical_dishes where source in ('wikidata', 'usda_fdc');    -- dish_ingredients / dish_components rows go with them
--   delete from public.canonical_ingredients where source in ('wikidata', 'usda_fdc');    -- fails while a dish still uses one: remove that link first
--   alter table public.canonical_dishes drop constraint if exists canonical_dishes_wikidata_chk, drop constraint if exists canonical_dishes_wikidata_qid_chk, drop column if exists wikidata_qid;
--   alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_wikidata_chk, drop constraint if exists canonical_ingredients_fdc_chk,
--     drop constraint if exists canonical_ingredients_wikidata_qid_chk, drop constraint if exists canonical_ingredients_usda_fdc_id_chk, drop column if exists wikidata_qid, drop column if exists usda_fdc_id;
--   alter table public.dish_aliases drop constraint if exists dish_aliases_wikidata_chk;
--   (then put the three 058 licence checks back:)
--   alter table public.canonical_ingredients drop constraint canonical_ingredients_licence_chk, add constraint canonical_ingredients_licence_chk check (
--     (source = 'foodon' and licence = 'CC-BY-4.0') or (source in ('curated', 'llm_curated') and licence = 'internal'));
--   alter table public.canonical_dishes drop constraint canonical_dishes_licence_chk, add constraint canonical_dishes_licence_chk check (
--     (source = 'foodon' and licence = 'CC-BY-4.0') or (source in ('curated', 'llm_curated') and licence = 'internal'));
--   alter table public.dish_aliases drop constraint dish_aliases_licence_chk, add constraint dish_aliases_licence_chk check (
--     (source = 'foodon' and licence = 'CC-BY-4.0') or (source in ('curated', 'llm_curated') and licence = 'internal'));
--   delete from public.kg_sources where id in ('wikidata', 'usda_fdc');
--   alter table public.kg_sources drop constraint kg_sources_id_chk, add constraint kg_sources_id_check check (id in ('foodon', 'curated', 'llm_curated'));
-- ============================================================

-- ---------- 1. the licence register accepts two more sources ----------
-- 058 wrote this check inline on the column, so Postgres named it kg_sources_id_check.
alter table public.kg_sources drop constraint if exists kg_sources_id_check;
alter table public.kg_sources drop constraint if exists kg_sources_id_chk;
alter table public.kg_sources add constraint kg_sources_id_chk check (id in ('foodon', 'wikidata', 'usda_fdc', 'curated', 'llm_curated'));

insert into public.kg_sources (id, name, licence, licence_url, attribution, source_url, notes) values
  ('wikidata', 'Wikidata', 'CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/',
   'Contains data from Wikidata (https://www.wikidata.org), released under CC0 1.0.',
   'https://www.wikidata.org',
   'Take only the item number (Q-number), labels in other languages (as aliases) and plain "is a dish / is a food" facts. Never text from Wikipedia (share-alike), pictures from Commons (each has its own licence), or data a Wikidata item copied from a third party. A Q-number is read from Wikidata by a person or a script, never written by an AI model from memory.'),
  ('usda_fdc', 'USDA FoodData Central', 'CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/',
   'Contains data from USDA FoodData Central (https://fdc.nal.usda.gov), public domain (CC0 1.0). Not endorsed by the USDA.',
   'https://fdc.nal.usda.gov',
   'Ingredients only, and only the generic foods (Foundation and SR Legacy). Do not load Branded Foods rows (brand names, barcodes, maker text). Coverage of Indian ingredients is thin; curated rows can still carry an FDC number if they say who mapped it.')
on conflict (id) do nothing;

-- ---------- 2. exact licence pairs ----------
alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_licence_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_licence_chk check (
  (source = 'foodon' and licence = 'CC-BY-4.0')
  or (source in ('wikidata', 'usda_fdc') and licence = 'CC0-1.0')
  or (source in ('curated', 'llm_curated') and licence = 'internal'));

alter table public.canonical_dishes drop constraint if exists canonical_dishes_licence_chk;
alter table public.canonical_dishes add constraint canonical_dishes_licence_chk check (
  (source = 'foodon' and licence = 'CC-BY-4.0')
  or (source = 'wikidata' and licence = 'CC0-1.0')
  or (source in ('curated', 'llm_curated') and licence = 'internal'));

alter table public.dish_aliases drop constraint if exists dish_aliases_licence_chk;
alter table public.dish_aliases add constraint dish_aliases_licence_chk check (
  (source = 'foodon' and licence = 'CC-BY-4.0')
  or (source = 'wikidata' and licence = 'CC0-1.0')
  or (source in ('curated', 'llm_curated') and licence = 'internal'));

-- ---------- 3. the identifier columns ----------
alter table public.canonical_dishes add column if not exists wikidata_qid text;
alter table public.canonical_dishes drop constraint if exists canonical_dishes_wikidata_qid_chk;
alter table public.canonical_dishes add constraint canonical_dishes_wikidata_qid_chk check (wikidata_qid ~ '^Q[1-9][0-9]{0,11}$');

alter table public.canonical_ingredients add column if not exists wikidata_qid text;
alter table public.canonical_ingredients add column if not exists usda_fdc_id integer;
alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_wikidata_qid_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_wikidata_qid_chk check (wikidata_qid ~ '^Q[1-9][0-9]{0,11}$');
alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_usda_fdc_id_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_usda_fdc_id_chk check (usda_fdc_id between 1 and 99999999);

-- ---------- 4. provenance: a row from a source names its item; a mapped row says who mapped it ----------
alter table public.canonical_dishes drop constraint if exists canonical_dishes_wikidata_chk;
alter table public.canonical_dishes add constraint canonical_dishes_wikidata_chk check (
  (source <> 'wikidata' or wikidata_qid is not null)
  and (wikidata_qid is null or source = 'wikidata' or external_ids ? 'wikidata_mapped_by'));

alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_wikidata_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_wikidata_chk check (
  (source <> 'wikidata' or wikidata_qid is not null)
  and (wikidata_qid is null or source = 'wikidata' or external_ids ? 'wikidata_mapped_by'));

alter table public.canonical_ingredients drop constraint if exists canonical_ingredients_fdc_chk;
alter table public.canonical_ingredients add constraint canonical_ingredients_fdc_chk check (
  (source <> 'usda_fdc' or usda_fdc_id is not null)
  and (usda_fdc_id is null or source = 'usda_fdc' or external_ids ? 'usda_fdc_mapped_by'));

alter table public.dish_aliases drop constraint if exists dish_aliases_wikidata_chk;
alter table public.dish_aliases add constraint dish_aliases_wikidata_chk check (
  source <> 'wikidata' or coalesce(source_uri ~ '^https://www\.wikidata\.org/wiki/Q[1-9][0-9]{0,11}$', false));   -- coalesce: a missing address must fail, not pass as "unknown"

-- No grant, policy or function changes: the new columns are covered by the table-level read that 058 already gave signed-in people,
-- and nobody can write these tables from the app.
