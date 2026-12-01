// The knowledge graph's rules (migrations 058, 059, 060). The database behaviour is proved on the beta stage by
// supabase/tests/harness.sql; these pin the SHAPE of the migrations so a later edit cannot quietly weaken a rule:
// the licence guard, the three-household floor, the private-venue rule, and "the resolver never calls the AI".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const L1 = read('supabase/migrations/058_kg_layer1_taxonomy.sql');
const L2 = read('supabase/migrations/059_kg_layer2_venues.sql');
const L3 = read('supabase/migrations/060_kg_layer3_social_graph.sql');
const L4 = read('supabase/migrations/061_kg_open_sources_wikidata_usda.sql');
const L5 = read('supabase/migrations/062_kg_cuisines_diet_markers_scripts.sql');
const KIT = read('supabase/tests/harness.sql');
const code = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');   // the SQL without its comment lines

test('licence guard: only three sources can exist, and FoodOn rows must say CC BY 4.0', () => {
  assert.match(L1, /id\s+text primary key check \(id in \('foodon', 'curated', 'llm_curated'\)\)/);
  const licenceChecks = L1.match(/\(source = 'foodon' and licence = 'CC-BY-4\.0'\) or \(source in \('curated', 'llm_curated'\) and licence = 'internal'\)/g) || [];
  assert.equal(licenceChecks.length, 3, 'ingredients, dishes and aliases carry the same provenance rule');
  assert.match(L1, /foodon_uri\s+text unique check \(foodon_uri ~ '\^http:\/\/purl\\\.obolibrary\\\.org\/obo\/FOODON_\[0-9\]\+\$'\)/);
});

test('nothing from FKG.in or any non-commercial source is loaded: no migration inserts one', () => {
  for (const sql of [L1, L2, L3, L4, L5]) {
    assert.doesNotMatch(code(sql), /fkg\.in|ashoka|CC-BY-NC|foodkg|recipe1m/i, 'non-commercial or unverified data must not appear in executable SQL');
  }
  assert.match(L1, /Nothing from FKG\.in/);
});

test('every layer 1 table is readable by signed-in people and writable by nobody from the app', () => {
  assert.match(L1, /array\['kg_sources', 'canonical_ingredients', 'canonical_dishes', 'dish_ingredients', 'dish_components', 'dish_aliases'\]/);
  assert.match(L1, /revoke all on public\.%I from public, anon, authenticated/);
  assert.match(L1, /grant select on public\.%I to authenticated/);
  assert.doesNotMatch(code(L1), /for (insert|update|delete|all)/i, 'no write policy on reference data');
});

test('dietary flags cannot contradict each other', () => {
  for (const rule of [`not vegan or vegetarian`, `origin not in ('dairy', 'egg') or not vegan`, `not ('gluten' = any (allergens)) or not gluten_free`,
    `not jain or (vegetarian and origin <> 'egg')`]) assert.ok(L1.includes(rule), `lost rule: ${rule}`);
});

test('a home kitchen can only be a private venue, and a private venue carries no outside place id', () => {
  assert.match(L2, /venue_type <> 'home_kitchen' or owner_id is not null/);
  assert.match(L2, /owner_id is null or \(created_via = 'owner' and google_place_id is null and foursquare_id is null and osm_id is null\)/);
  assert.match(L2, /for select to authenticated using \(owner_id is null or owner_id = \(select auth\.uid\(\)\)\)/);
  // what a person may write on their own venue is a short column list, not the whole row
  assert.match(L2, /grant insert \(owner_id, name, venue_type, latitude, longitude, neighborhood, city, country, created_via\) on public\.venues to authenticated/);
});

test('the venue resolver never matches a private venue, and never for a meal at home or at someone else\'s place', () => {
  assert.match(L2, /p_place_type in \('home', 'someone-else'\) then return/);
  const resolver = L2.slice(L2.indexOf('create or replace function public.kg_resolve_venue'));
  assert.equal((resolver.match(/v\.owner_id is null/g) || []).length, 2, 'both match paths look at public venues only');
});

test('the community numbers: three households, per slice, in the database, behind one door', () => {
  const view = L3.slice(L3.indexOf('create or replace view public.community_dish_consensus'), L3.indexOf('create or replace function public.bb_community_dishes'));
  assert.equal((view.match(/having count\(\*\) >= 3/g) || []).length, 2, 'both grains: venue and neighbourhood');
  assert.equal((view.match(/having count\(distinct b\.owner_id\) >= 3/g) || []).length, 2, 'top occasions have their own floor, in both grains');
  assert.match(view, /v\.owner_id is null and v\.is_active/, 'public venues only');
  assert.match(view, /not p\.account_paused and p\.deletion_requested_at is null/, 'paused and leaving people are left out');
  assert.match(view, /coalesce\(r\.dish_confidence, 0\) >= 0\.80/);
  assert.match(L3, /revoke all on public\.community_dish_consensus from public, anon, authenticated;/);
  assert.doesNotMatch(code(L3), /grant [^;]*on public\.community_dish_consensus/);
  const fn = L3.slice(L3.indexOf('create or replace function public.bb_community_dishes'), L3.indexOf('create or replace function public.admin_kg_unresolved_terms'));
  assert.match(fn, /c\.unique_household_count >= 3/, 'the floor is asserted again at the door');
  assert.match(fn, /least\(coalesce\(p_limit, 25\), 50\)/);
  assert.match(fn, /revoke all on function public\.bb_community_dishes\(text, text, uuid\[\], uuid, integer\) from public, anon;/);
  // the view must not return who, when or anything of a person
  const columns = view.slice(view.indexOf("select 'venue'::text as grain")).match(/as (\w+)/g).map((s) => s.slice(3));
  for (const forbidden of ['owner_id', 'entry_id', 'created_at', 'ate_on', 'reflection', 'companion']) assert.ok(!columns.includes(forbidden), `column leaked: ${forbidden}`);
});

test('the resolver calls no AI, never blocks a save, and a person cannot write a resolution directly', () => {
  for (const sql of [L1, L2, L3]) assert.doesNotMatch(code(sql), /gemini|ai_take_slot|ai_usage|net\.http/i);
  assert.match(L3, /exception when others then\s+null;/);
  assert.match(L3, /revoke all on public\.entry_resolutions from public, anon, authenticated;\s*grant select on public\.entry_resolutions to authenticated;/);
  assert.match(L3, /revoke all on function public\.kg_resolve_entry\(uuid, boolean\) from public, anon, authenticated;/);
  assert.match(L3, /revoke all on function public\.entries_kg_resolve\(\) from public, anon, authenticated;/);
  assert.match(L3, /grant execute on function public\.kg_backfill_resolutions\(integer, boolean, boolean\) to service_role;/);
  assert.match(L3, /p_dry_run boolean default true/, 'the catch-up is a dry run unless asked otherwise');
});

test('companions: connections only, no names for people outside the app, and a companion can leave', () => {
  assert.match(L3, /companion_user_id in \(select public\.bb_visible_people\(\)\)/);
  assert.match(L3, /companion_user_id <> \(select auth\.uid\(\)\)/);
  assert.match(L3, /on delete set null/);
  const table = L3.slice(L3.indexOf('create table if not exists public.meal_companions'), L3.indexOf('create index if not exists meal_companions_entry_idx'));
  assert.doesNotMatch(table, /\b(label|name|phone|email)\b\s+text/, 'migration 051 stopped collecting names of people outside the app');
  assert.match(L3, /for delete to authenticated using \(public\.bb_owns_entry\(entry_id\) or companion_user_id = \(select auth\.uid\(\)\)\)/);
});

test('the beta test kit pins the new callable functions', () => {
  for (const name of ['admin_kg_unresolved_terms', 'admin_kg_venue_candidates', 'bb_community_dishes', 'kg_set_entry_dish']) {
    assert.ok(new RegExp(`[,']${name}[,']`).test(KIT), `kit lost: ${name}`);
  }
});

// ---- found by running the migrations on the beta stage (2026-11-22) ----

test('the normaliser\'s letter table is aligned: every accented letter maps to its own base letter (a shifted table silently turned ő into s)', () => {
  const m = L1.match(/translate\(lower\(coalesce\(p, ''\)\),\s*'([^']+)',\s*'([^']+)'\)/);
  assert.ok(m, 'the translate call is still there');
  const [from, to] = [[...m[1]], [...m[2]]];
  assert.equal(from.length, to.length, 'both lists have the same number of letters');
  const expected = { a: 'áàâäãåāăą', c: 'çćč', d: 'ď', e: 'éèêëēėęě', i: 'íìîïīįı', n: 'ñńň', o: 'óòôöõøōő', s: 'śšş', t: 'ť', u: 'úùûüūůűų', y: 'ýÿ', z: 'źżž' };
  for (const [base, letters] of Object.entries(expected)) {
    for (const ch of letters) assert.equal(to[from.indexOf(ch)], base, `${ch} must become ${base}`);
  }
});

test('a dish can be deleted from the reference list: the resolution check allows a cleared dish with an old confidence', () => {
  assert.match(L3, /constraint entry_resolutions_dish_chk check \(canonical_dish_id is null or dish_confidence is not null\)/);
  assert.doesNotMatch(code(L3), /\(canonical_dish_id is null\) = \(dish_confidence is null\)/, 'the old rule made deleting a dish fail');
});

test('the pure helper functions are for signed-in people only (they were open to the signed-out)', () => {
  assert.match(L1, /revoke all on function public\.kg_norm\(text\) from public, anon;/);
  assert.match(L2, /revoke all on function public\.kg_geohash\(double precision, double precision, integer\) from public, anon;/);
  assert.match(L2, /revoke all on function public\.kg_distance_m\(double precision, double precision, double precision, double precision\) from public, anon;/);
  assert.match(L3, /revoke all on function public\.kg_meal_time\(text, text\), public\.kg_occasion\(text\), public\.kg_creator_type\(text, text, text\), public\.kg_cuisine_family\(text\) from public, anon;/);
});

test('the beta test kit runs the knowledge-graph checks inside the matrix and lets the reference tables be readable', () => {
  assert.match(KIT, /create or replace function test_harness\.kg_checks\(\)/);
  assert.match(KIT, /v_rep := v_rep \|\| test_harness\.kg_checks\(\);/, 'run_matrix calls the knowledge-graph checks');
  assert.match(KIT, /c\.relname not in \('kg_sources', 'canonical_ingredients', 'canonical_dishes', 'dish_ingredients', 'dish_components', 'dish_aliases', 'kg_dish_terms', 'kg_cuisines', 'venues', 'venue_menu_items'\)/);
  assert.match(KIT, /the reference tables link to no person/, 'and that those tables name no person is checked instead');
});

// 061 adds Wikidata and USDA FoodData Central (both CC0) to the three sources 058 allowed. The licence guard is exact: one licence per source.
test('061: exactly five sources can exist, and the id check is replaced (058 is not edited)', () => {
  assert.match(L4, /alter table public\.kg_sources drop constraint if exists kg_sources_id_check;/, '058 wrote the check inline, so Postgres named it kg_sources_id_check');
  assert.match(L4, /add constraint kg_sources_id_chk check \(id in \('foodon', 'wikidata', 'usda_fdc', 'curated', 'llm_curated'\)\)/);
  assert.match(L1, /check \(id in \('foodon', 'curated', 'llm_curated'\)\)/, 'the applied migration still says what it said');
  const ids = [...code(L4).matchAll(/^\s*\('([a-z_]+)', '[^']+', '(?:CC0-1\.0|CC-BY-4\.0|internal)'/gm)].map((m) => m[1]);
  assert.deepEqual(ids, ['wikidata', 'usda_fdc'], 'only the two new sources are registered here');
});

test('061: each source has exactly one licence, on dishes, ingredients and aliases (USDA on ingredients only)', () => {
  const sql = code(L4).replace(/\s+/g, ' ');
  const pair = (table) => {
    const m = sql.match(new RegExp(`alter table public\\.${table} add constraint ${table}_licence_chk check \\((.*?)\\); (?:alter|--|$)`));
    assert.ok(m, `${table} licence check`);
    return m[1];
  };
  const ing = pair('canonical_ingredients');
  assert.match(ing, /source = 'foodon' and licence = 'CC-BY-4\.0'/);
  assert.match(ing, /source in \('wikidata', 'usda_fdc'\) and licence = 'CC0-1\.0'/);
  assert.match(ing, /source in \('curated', 'llm_curated'\) and licence = 'internal'/);
  for (const t of ['canonical_dishes', 'dish_aliases']) {
    const c = pair(t);
    assert.match(c, /source = 'wikidata' and licence = 'CC0-1\.0'/, `${t}: Wikidata is CC0`);
    assert.doesNotMatch(c, /usda_fdc/, `${t}: USDA data is for ingredients only`);
    assert.match(c, /source = 'foodon' and licence = 'CC-BY-4\.0'/);
    assert.match(c, /source in \('curated', 'llm_curated'\) and licence = 'internal'/);
  }
});

test('061: a row names its item, a mapped row says who mapped it, and a missing alias address fails (it must not pass as unknown)', () => {
  const sql = code(L4).replace(/\s+/g, ' ');
  assert.match(sql, /wikidata_qid ~ '\^Q\[1-9\]\[0-9\]\{0,11\}\$'/);
  assert.match(sql, /usda_fdc_id between 1 and 99999999/);
  assert.match(sql, /\(source <> 'wikidata' or wikidata_qid is not null\) and \(wikidata_qid is null or source = 'wikidata' or external_ids \? 'wikidata_mapped_by'\)/);
  assert.match(sql, /\(source <> 'usda_fdc' or usda_fdc_id is not null\) and \(usda_fdc_id is null or source = 'usda_fdc' or external_ids \? 'usda_fdc_mapped_by'\)/);
  assert.match(sql, /coalesce\(source_uri ~ '\^https:\/\/www\\\.wikidata\\\.org\/wiki\/Q\[1-9\]\[0-9\]\{0,11\}\$', false\)/, 'a null address would otherwise pass the check');
  assert.doesNotMatch(sql, /create (or replace )?function|create policy|grant |revoke /i, 'no function, policy or grant changes: reference data only');
});

test('061: the register says what may be taken from each source, and the kit tests the new rules', () => {
  assert.match(L4, /Never text from Wikipedia \(share-alike\)/);
  assert.match(L4, /never written by an AI model from memory/);
  assert.match(L4, /do not load Branded Foods rows|Do not load Branded Foods rows/);
  assert.match(KIT, /kg 061: licence: a source outside the five/);
  assert.match(KIT, /kg 061: a Wikidata alias must name its Wikidata item/);
  assert.match(KIT, /kg 061: licence pairs are exact on ingredients and aliases too/);
});

// 062: the cuisine list that can grow, diet markers, more scripts.
test('062: the cuisine list is reference data nobody can write from the app, and every one of the ten old cuisine words is on it', () => {
  const sql = code(L5);
  assert.match(sql, /alter table public\.kg_cuisines enable row level security;/);
  assert.match(sql, /revoke all on public\.kg_cuisines from public, anon, authenticated;/);
  assert.match(sql, /grant select on public\.kg_cuisines to authenticated;/);
  assert.doesNotMatch(sql, /for (insert|update|delete|all)/i, 'no write policy');
  assert.match(sql, /constraint kg_cuisines_licence_chk check \(source in \('curated', 'llm_curated'\) and licence = 'internal'\)/, 'our own list: no outside licence');
  const slugs = [...sql.matchAll(/^\s*\('([a-z0-9-]+)', '[^']+', '[a-z-]+', (?:'[A-Z]{2}'|null), /gm)].map((m) => m[1]);
  for (const old of ['indian', 'italian', 'chinese', 'thai', 'mexican', 'japanese', 'mediterranean', 'american', 'continental', 'other']) assert.ok(slugs.includes(old), `${old} stays on the list`);
  assert.ok(slugs.length >= 45 && new Set(slugs).size === slugs.length, `${slugs.length} distinct cuisines are seeded`);
});

test('062: a dish\'s cuisine points at the list (not a closed list of words) and the mapper reads the list, keeping the app\'s old words', () => {
  const sql = code(L5).replace(/\s+/g, ' ');
  assert.match(sql, /drop constraint if exists canonical_dishes_cuisine_family_check;/, '058 wrote it inline, so Postgres named it that');
  assert.match(sql, /foreign key \(cuisine_family\) references public\.kg_cuisines \(slug\) on update restrict on delete restrict/);
  assert.match(sql, /when p_cuisine in \('indian-home', 'indian-restaurant'\) then 'indian'/);
  assert.match(sql, /when p_cuisine = 'street-food' then null/);
  assert.match(sql, /create or replace function public\.kg_cuisine_family\(p_cuisine text\) returns text language sql stable parallel safe set search_path = ''/);
  assert.match(L3, /public\.kg_cuisine_family\(e\.cuisine\)/, 'the one user of the mapper is the 060 view, which is not an index or a stored column (so stable is allowed)');
});

test('062: diet markers are plain facts (pork, beef, alcohol, gelatin), never a halal or kosher claim, and meat cannot be vegetarian', () => {
  const sql = code(L5).replace(/\s+/g, ' ');
  assert.match(sql, /diet_markers <@ array\['pork', 'beef', 'alcohol', 'gelatin'\]/);
  assert.match(sql, /not \(diet_markers && array\['pork', 'beef', 'gelatin'\]\) or not vegetarian/);
  assert.doesNotMatch(sql, /halal|kosher/i, 'we cannot certify either');
  assert.match(sql, /'han', 'kana', 'hangul', 'thai', 'cyrillic', 'greek', 'hebrew'/);
  assert.match(KIT, /kg 062: a signed-in person can read the cuisine list/);
  assert.match(KIT, /kg 062: the cuisine mapper/);
  assert.match(KIT, /kg 062: diet markers/);
});

// The structure comparison (scripts/compare_structure.py --ignore-kg) leaves the knowledge graph out by name while it is parked on the
// beta stage. A knowledge-graph migration that adds an object the flag does not know would show up as drift in every later comparison,
// so this fails until scripts/compare_structure.py (KG_RELATIONS, KG_FUNCTIONS) is extended.
test('--ignore-kg covers every object the knowledge-graph migrations create', async () => {
  const { spawnSync } = await import('node:child_process');
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => /^\d+_kg_.*\.sql$/.test(f));
  assert.ok(files.length >= 3, 'the knowledge-graph migrations are there');
  const cases = [];   // [category, a line shaped like the fingerprint query prints it, what it is]
  for (const f of files) {
    const sql = code(read(`supabase/migrations/${f}`));
    for (const m of sql.matchAll(/create table (?:if not exists )?public\.(\w+)/gi)) cases.push(['tables', `${m[1]} [rls=true,force=false]`, `${f}: table ${m[1]}`]);
    for (const m of sql.matchAll(/create (?:or replace )?view public\.(\w+)/gi)) cases.push(['views', `${m[1]} options=- def=000000000000`, `${f}: view ${m[1]}`]);
    for (const m of sql.matchAll(/create (?:or replace )?function public\.(\w+)\(/gi)) cases.push(['functions', `${m[1]}(x text) definer=true volatility=v config=- body=000000000000 can_call=-`, `${f}: function ${m[1]}`]);
    for (const m of sql.matchAll(/create (?:unique )?index (?:if not exists )?(\w+)\s+on public\.(\w+)/gi)) cases.push(['indexes', `${m[2]} CREATE INDEX ${m[1]} ON public.${m[2]} USING btree (x)`, `${f}: index ${m[1]}`]);
    for (const m of sql.matchAll(/create policy "([^"]+)" on public\.(\w+)/gi)) cases.push(['policies', `public.${m[2]} ${m[1]} SELECT {authenticated} using=true check=-`, `${f}: policy ${m[1]}`]);
    for (const m of sql.matchAll(/create trigger (\w+)[^;]*? on public\.(\w+)/gi)) cases.push(['triggers', `CREATE TRIGGER ${m[1]} AFTER INSERT ON public.${m[2]} FOR EACH ROW EXECUTE FUNCTION ${m[1]}()`, `${f}: trigger ${m[1]}`]);
    for (const m of sql.matchAll(/alter table public\.(\w+) add column (?:if not exists )?(\w+)/gi)) cases.push(['columns', `${m[1]}.${m[2]} smallint`, `${f}: column ${m[1]}.${m[2]}`]);
    for (const m of sql.matchAll(/alter table public\.(\w+) add constraint (\w+)/gi)) cases.push(['constraints', `${m[1]} ${m[2]} CHECK (true)`, `${f}: constraint ${m[2]}`]);
    for (const m of sql.matchAll(/create extension (?:if not exists )?(\w+)/gi)) cases.push(['extensions', m[1], `${f}: extension ${m[1]}`]);
    for (const m of sql.matchAll(/^grant [^;]*? on public\.(\w+) to authenticated/gim)) cases.push(['table_grants', `${m[1]} authenticated SELECT`, `${f}: grant on ${m[1]}`]);
  }
  assert.ok(cases.length > 60, `the migrations were read (${cases.length} objects)`);
  const script = 'import json,sys,importlib.util\nsp=importlib.util.spec_from_file_location("c",sys.argv[1]);c=importlib.util.module_from_spec(sp);sp.loader.exec_module(c)\n' +
    'print(json.dumps([c.is_kg(a,b) for a,b in json.load(sys.stdin)]))';
  const r = spawnSync('python3', ['-I', '-c', script, new URL('../scripts/compare_structure.py', import.meta.url).pathname], { input: JSON.stringify(cases.map((c) => [c[0], c[1]])), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const covered = JSON.parse(r.stdout);
  const missed = cases.filter((_, i) => !covered[i]).map((c) => c[2]);
  assert.deepEqual(missed, [], 'extend KG_RELATIONS / KG_FUNCTIONS in scripts/compare_structure.py for these');
});
