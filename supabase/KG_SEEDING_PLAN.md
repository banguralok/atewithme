# Knowledge graph: global seeding and standard input (plan, 2026-11-30)

Status: a plan, nothing built. The knowledge graph (058 to 061) is parked on the beta stage (`supabase/PARKED.txt`); everything below
goes to the beta stage only until the owner un-parks it. Owner decisions that shaped this: users in India and the US, and US users can
come from any country (2026-11-30); standard input by drop-down or auto-complete wherever capture needs to expand (2026-11-30).

## 1. What we found in the product today (read from the code and a read-only count on production)

- Cuisine is a fixed list of 11 chips plus "Other" free text (`js/labels.js` CUISINE_LABELS; the AI form in `js/ai.js` has the same 12 values
  as an enum). The column `entries.cuisine` is open text (up to 250 characters), so whatever is typed under "Other" is stored as typed.
- `indian-home` and `indian-restaurant` mix a cuisine with who made it; place type and "made by" already say home or restaurant.
- Production sample (86 entries, 23 people; too small to rank anything, enough to show the pattern): indian-home 15, italian 9, continental 6,
  mexican 6, **argentine 6 and norwegian 4, both typed in by hand**, american 5, chinese 5, japanese 5, thai 5, mediterranean 5. Country is
  empty on 85 of 86 entries.
- The same chips-plus-"Other" pattern is used for place type, who made it, the occasion (reason) and who was there. Dish name, ingredients and
  drinks are free text. Place name already has a drop-down of the person's own places.

## 2. Database work (beta only, in this order)

**062 cuisines, diet markers, scripts** (DONE on the beta stage 2026-12-01, proof recorded; 47 cuisines drafted by an AI helper and marked draft until you review them)
- `kg_cuisines`: one row per cuisine people can pick (about 50 to start): slug, display name, a coarse family, optional parent (Hyderabadi
  under Indian), country code, aliases, review status, source and licence like every other reference table. Signed-in people read it; nobody
  writes it from the app.
- `canonical_dishes.cuisine_family` stops being a closed list of 10 and points at `kg_cuisines`. The immutable mapper `kg_cuisine_family`
  stays (a generated column needs it) and is widened to the same slugs; a kit check proves the mapper and the table agree.
- Diet markers as plain facts on ingredients (contains pork, beef, alcohol, gelatin), not halal or kosher claims: we cannot certify either.
  The app can use them to warn, never to promise.
- `dish_aliases.script` gains han, kana, hangul, thai, cyrillic, greek, hebrew.

**063 resolver v2** (before loading more than the first pack): the matcher costs about 120 ms per call at 15,000 names, and it only finds a
dish inside a longer sentence when the name has several words, so Chinese, Japanese, Korean and Thai names would rarely match. Fix both
together: narrow candidates by word first, add a script-aware substring match for names without spaces, or resolve asynchronously.

**064 per-meal ingredient links** (matched, added, swapped, omitted; private to the owner; community use only through the three-household floor).

## 3. Seed data (loaded by reviewed scripts, not hand-typed SQL)

Sources and rules: `supabase/migrations/061_*.sql` and the source check in `memory/project_kg_ontology_chat.md`. Wikidata and USDA FoodData
Central are CC0; FoodOn is CC BY 4.0 (attribution shown wherever its rows are shown); nothing from FoodKG data, Recipe1M+, FKG.in, openrecipes
or Wikibooks Cookbook. A Wikidata Q-number is read from Wikidata by a script, never typed or written by an AI model.

1. **Wikidata pull** (script, run by us, output saved as a reviewable SQL file): items that are a dish, with their cuisine and country of
   origin, English label and labels in a fixed set of languages (hi, bn, ta, te, mr, gu, kn, ml, pa, es, zh, ja, ko, vi, th, ar, fr, pt, ru,
   tl). Rank by number of language editions (a notability proxy) and keep the top N per cuisine. To confirm when the query is written: the
   Wikidata item and property numbers for "dish", "cuisine" and "country of origin", and the query service's size and time limits.
2. **FoodOn and USDA** give ingredient identifiers and hierarchy only (generic foods, no brand rows).
3. **Our own curation** for the Indian long tail (regional names, thali parts, street food, home dishes), drafted with an AI helper where
   useful and marked `llm_curated` until a person reviews it. Open sources are thin here, so this is most of the Indian depth.
4. Every row starts `draft`. Matching uses draft rows, but the app must not present draft allergen or diet flags as a guarantee (058 rule).

**Packs** (estimates, to be set by the first pull): Tier 1 = the cuisines already in the app plus the ones people typed in: Indian (deepest,
about 400), Italian, Mexican, Chinese, Japanese, Thai, American, Mediterranean and Middle Eastern, French and continental, Argentine,
Norwegian; about 100 to 150 dishes each. Tier 2 = Korean, Vietnamese, Filipino, Caribbean, Brazilian and Peruvian, Turkish, Lebanese and
Persian, Ethiopian and Nigerian, Spanish, other Nordic; about 60 to 100 each. Roughly 2,000 to 3,000 dishes and 10,000 to 15,000 names in all.

## 4. Standard input (drop-down or auto-complete) for every field that grows

Rule: store a standard value and keep the person's own words; never block a meal because a value is missing from a list.

| Field | Today | Proposed |
|---|---|---|
| Cuisine | 11 chips + Other | the `kg_cuisines` list: a few chips plus a search box; "not listed" goes to a review queue |
| Cuisine vs home or restaurant | `indian-home`, `indian-restaurant` | cuisine says Indian; place type and made-by already say the rest (needs an owner decision and a data mapping) |
| Dish name | free text, resolved afterwards | auto-complete from `canonical_dishes` and the person's own past dishes; picking one sets the link (`kg_set_entry_dish`) |
| Ingredients, drinks | free text | auto-complete from `canonical_ingredients`; free text still accepted |
| Place | the person's own places | add public venues (059) |
| Place type, made by, occasion | chips + Other | same pattern: chips, search for more, "not listed" to the queue |
| City, country | geocoder text | geocoder pick, ISO country code |
| Who was there | free names | people already in the product (connections), as 060 does |

"Not listed" values: a person's typed value stays on their own meal. An admin list (like `admin_kg_unresolved_terms`) shows values typed by
at least three different households; only then does a person decide whether it becomes a standard value. That keeps one person's private
wording out of a shared list.

**Who builds what.** The tables and queries are this chat's work (beta only). The picker screens, the AI form's value list in `js/ai.js` and
the labels in `js/labels.js` are app work for the regular development chat. While the graph is parked the app cannot read its tables, so one
step can ship earlier without it: widening the static cuisine list (and the AI form's list) in the app.

## 5. Order and gates

1. 062, with kit checks and mutation tests, applied and proven on beta.
2. Seed tooling and the Tier 1 pack on beta (rolled-back dry run first, counts checked, licence constraints doing their job).
3. 063 resolver v2, re-timed at the full Tier 1 size.
4. Tier 2 packs; 064 ingredient links.
5. Hand the app work to the regular chat; production only after the owner un-parks the graph and the normal release steps.

## 6. Open decisions for the owner

1. Split cuisine from home or restaurant (`indian-home` becomes cuisine Indian plus place home)?
2. Diet markers as facts (pork, beef, alcohol, gelatin) rather than halal or kosher labels?
3. Tier 1 and Tier 2 cuisine lists as above, or different?
4. Who reviews seed rows, and is "draft rows can be matched" acceptable until they do?
