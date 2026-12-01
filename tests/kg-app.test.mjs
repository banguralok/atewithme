// The app's side of the PARKED food knowledge graph (js/kg.js, js/suggest.js, and the pieces in js/labels.js, js/ai.js, js/capture.js).
// It must (1) be completely off unless the page's Supabase project is the beta stage, so the app behaves exactly as before on the live
// site, (2) never replace or lose typed text, and (3) keep every call to the knowledge graph in one place.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));   // values made inside the page's own realm are copied before they are compared
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const LIVE = 'https://gbuuolhtsfzsaldsprfl.supabase.co';
const BETA = 'https://wsalcbjmbhfirczzwvpq.supabase.co';

// The old cuisine list, written out here on purpose: with the flag off, nothing about it may change.
const TODAYS_CUISINE_ENUM = ['indian-home', 'indian-restaurant', 'street-food', 'italian', 'chinese', 'thai', 'mexican', 'japanese', 'mediterranean', 'american', 'continental', 'other'];
const TODAYS_CHIPS = ['indian-home', 'indian-restaurant', 'street-food', 'italian', 'chinese', 'thai', 'mexican', 'japanese', 'mediterranean', 'american', 'continental'];

// labels.js + kg.js + ai.js in one page, the way entry.html loads them; `url` is what js/supabase-config.js would say (undefined = no config).
function page(url, { client } = {}) {
  const ctx = vm.createContext({ console, URL, localStorage: undefined });
  const config = url === undefined ? '' : `const SUPABASE_URL = ${JSON.stringify(url)}; ${client ? 'const supabaseClient = globalThis.__client;' : ''}`;
  ctx.__client = client;
  vm.runInContext(`${config}\n${read('js/labels.js')}\n${read('js/kg.js')}\n${read('js/ai.js')}\n;this.out = { AWM_KG_ON, CUISINE_LABELS, cuisineLabel, kgCuisineList, kgCuisineRow, KG_CUISINES_STATIC, KG_HELD_BACK, AteWithMeKG, AteWithMeAI };`, ctx, { filename: 'page.js' });
  return ctx.out;
}

test('the flag is on only for the beta stage\'s own address', () => {
  assert.equal(page(BETA).AWM_KG_ON, true);
  assert.equal(page(LIVE).AWM_KG_ON, false);
  assert.equal(page(undefined).AWM_KG_ON, false, 'a page with no config is off');
  for (const url of ['http://wsalcbjmbhfirczzwvpq.supabase.co', 'https://wsalcbjmbhfirczzwvpq.supabase.co.evil.test', 'https://evilwsalcbjmbhfirczzwvpq.supabase.co',
    'https://x.test/https://wsalcbjmbhfirczzwvpq.supabase.co', 'not a url', '', null]) {
    assert.equal(page(url).AWM_KG_ON, false, `${url} is not the beta stage`);
  }
});

test('flag off (every live page): cuisine labels, the chip list and the AI form are exactly as before', () => {
  const p = page(LIVE);
  assert.deepEqual(plain(Object.keys(p.CUISINE_LABELS)), TODAYS_CHIPS);
  assert.equal(p.cuisineLabel('korean'), '✏️ korean', 'a new slug is just typed text when the flag is off');
  assert.equal(p.cuisineLabel('sri-lankan'), '✏️ sri-lankan');
  assert.equal(p.cuisineLabel('indian-home'), '🏠 Indian, Homemade');
  assert.equal(p.cuisineLabel(''), '');
  assert.equal(p.kgCuisineRow('korean'), null);
  assert.deepEqual(plain(p.kgCuisineList()), []);
  const schema = p.AteWithMeAI.entrySchema();
  assert.deepEqual(plain(schema.properties.cuisine.enum), TODAYS_CUISINE_ENUM);
  assert.equal(p.AteWithMeKG.enabled, false);
});

test('flag off: no knowledge-graph call is ever made (the client is never touched)', async () => {
  const touched = [];
  const client = new Proxy({}, { get: (_t, name) => { touched.push(String(name)); throw new Error('the client must not be used'); } });
  const k = page(LIVE, { client }).AteWithMeKG;
  assert.deepEqual(plain(await k.searchDishes('gulab')), []);
  assert.deepEqual(plain(await k.searchIngredients('jaggery')), []);
  assert.equal(await k.setDish('e1', 'd1'), false);
  assert.equal(await k.refreshCuisines(), false);
  assert.deepEqual(plain(touched), []);
});

test('flag on: a stored slug is named, typed words are left as typed, and the AI form lists the new cuisines', () => {
  const p = page(BETA);
  assert.equal(p.cuisineLabel('korean'), '🥢 Korean');
  assert.equal(p.cuisineLabel('sri-lankan'), '🍛 Sri Lankan');
  assert.equal(p.cuisineLabel('Korean'), '✏️ Korean', 'typed capital letters are not a slug: kept as typed');
  assert.equal(p.cuisineLabel('south indian'), '✏️ south indian');
  assert.equal(p.cuisineLabel('indian-restaurant'), '🍛 Indian, Restaurant');
  const values = plain(p.AteWithMeAI.entrySchema().properties.cuisine.enum);
  for (const old of TODAYS_CUISINE_ENUM) assert.ok(values.includes(old), `${old} stays`);
  assert.ok(values.includes('korean') && values.includes('sri-lankan') && values.includes('argentine'));
  assert.ok(!values.includes('indian'), 'plain "indian" waits for the owner');
  assert.equal(values[values.length - 1], 'other');
  assert.equal(new Set(values).size, values.length, 'no value twice');
  assert.deepEqual(TODAYS_CUISINE_ENUM.filter((v) => v !== 'other').map((v) => values.indexOf(v)), TODAYS_CUISINE_ENUM.filter((v) => v !== 'other').map((_v, i) => i), 'the old values keep their order');
});

test('cuisine search: matches names and aliases, never offers plain "indian" or "other", and offers the two Indian chips for Indian words', () => {
  const p = page(BETA); const k = p.AteWithMeKG; const list = p.kgCuisineList();
  const values = (q) => plain(k.matchCuisines(list, q).map((m) => m.value));
  assert.equal(values('kor')[0], 'korean');
  assert.equal(values('KOREAN')[0], 'korean');
  assert.equal(values('lanka')[0], 'sri-lankan');
  assert.deepEqual(values('xyzzy'), []);
  assert.deepEqual(values(''), []);
  assert.deepEqual(values('   '), []);
  assert.deepEqual(values('south indian').slice(0, 2), ['indian-home', 'indian-restaurant']);
  assert.equal(k.matchCuisines(list, 'south indian')[0].hint, 'south indian', 'says which of its words matched');
  for (const q of ['ind', 'o', 'oth', 'india', 'punjabi', 'a', 'e']) {
    const got = values(q);
    assert.ok(!got.includes('indian') && !got.includes('other'), `"${q}" never offers a held-back value`);
    assert.ok(got.length <= 8);
  }
  assert.ok(values('italian').includes('italian'));
  assert.equal(new Set(values('a')).size, values('a').length, 'no suggestion twice');
});

test('typed text becomes a standard value only when it is exactly a cuisine\'s name', () => {
  const p = page(BETA); const k = p.AteWithMeKG; const list = p.kgCuisineList();
  assert.equal(k.resolveTypedCuisine(list, 'Korean'), 'korean');
  assert.equal(k.resolveTypedCuisine(list, '  korean  '), 'korean');
  assert.equal(k.resolveTypedCuisine(list, 'Sri Lankan'), 'sri-lankan');
  assert.equal(k.resolveTypedCuisine(list, 'sri-lankan'), 'sri-lankan');
  assert.equal(k.resolveTypedCuisine(list, 'Argentine'), 'argentine');
  for (const text of ['south indian', 'Indian', 'indian', 'other', 'Other', 'korean bbq', 'Koreans', 'fusion', '', '   ', 'kor']) {
    assert.equal(k.resolveTypedCuisine(list, text), null, `"${text}" stays as typed`);
  }
});

test('the cuisine list a person sees falls back to the built-in copy, and a bad saved list is ignored', () => {
  const ctx = vm.createContext({ console, URL, localStorage: { getItem: () => '[["korean"],["Bad Slug","x","y","z"],"nope",["ok-one","Ok One","european",""]]', setItem() {} } });
  vm.runInContext(`const SUPABASE_URL = ${JSON.stringify(BETA)};\n${read('js/labels.js')}\n;this.out = { kgCuisineList, kgSetCuisineList };`, ctx);
  assert.deepEqual(plain(ctx.out.kgCuisineList().map((r) => r[0])), ['ok-one'], 'only well-formed saved rows are used');
  assert.equal(ctx.out.kgSetCuisineList([['x', ' ', 'y', '']]), false, 'a list with no usable row is refused');
  assert.equal(ctx.out.kgSetCuisineList(null), false);
});

test('dish and ingredient lookups: own history first, the reference list merged in, failures give nothing', async () => {
  const calls = [];
  const client = {
    from(table) {
      calls.push(`from:${table}`);
      const q = { select: () => q, neq: () => q, ilike: (_c, pattern) => { calls.push(`ilike:${pattern}`); return q; }, order: () => q, limit: async () => ({ data: table === 'canonical_dishes' ? [{ id: 'd1', name: 'Gulab Jamun', cuisine_region: 'north india' }] : [{ name: 'Jaggery' }], error: null }) };
      return q;
    },
    rpc: async (fn, args) => { calls.push(`rpc:${fn}`); return { data: [{ dish_id: 'd1', name: 'Gulab Jamun', matched_term: 'gulaab jamun', score: 0.8 }, { dish_id: 'd2', name: 'Jalebi', matched_term: 'Jalebi', score: 0.6 }], error: null }; },
  };
  const k = page(BETA, { client }).AteWithMeKG;
  const dishes = await k.searchDishes('Gulab J');
  assert.deepEqual(plain(dishes.map((d) => d.id)), ['d1', 'd2'], 'the same dish is listed once');
  assert.ok(calls.includes('ilike:gulab j%'), 'the typed text is normalised before it goes into the pattern');
  assert.deepEqual(plain((await k.searchIngredients('jag')).map((d) => d.label)), ['Jaggery']);
  assert.deepEqual(plain(await k.searchDishes('g')), [], 'one letter is not searched');
  const hostile = await k.searchDishes('50%_off, "x"; drop');
  assert.ok(calls.some((c) => c.startsWith('ilike:50 off x drop')) && hostile.length >= 0, 'pattern characters cannot reach the database');

  const broken = { from() { throw new Error('offline'); }, rpc: async () => { throw new Error('offline'); } };
  const k2 = page(BETA, { client: broken }).AteWithMeKG;
  assert.deepEqual(plain(await k2.searchDishes('gulab')), []);
  assert.deepEqual(plain(await k2.searchIngredients('jag')), []);
  assert.equal(await k2.setDish('e1', 'd1'), false);
  assert.equal(await k2.refreshCuisines(), false);

  const okSet = { rpc: async (fn, args) => { calls.push(`rpc:${fn}:${args.p_entry}:${args.p_dish}`); return { error: null }; } };
  assert.equal(await page(BETA, { client: okSet }).AteWithMeKG.setDish('e1', 'd9'), true);
  assert.ok(calls.includes('rpc:kg_set_entry_dish:e1:d9'));
});

test('own past dishes and ingredients: prefix first, most used first, never the exact thing already typed', () => {
  const k = page(BETA).AteWithMeKG;
  const entries = [
    { food: 'Butter chicken', ateOn: '2026-01-01', ingredientsText: 'Chicken, butter, cream' }, { food: 'Butter chicken', ateOn: '2026-02-01' },
    { food: 'Burnt cheesecake', ateOn: '2026-03-01', ingredientsText: 'cream cheese, Cream' }, { food: 'Chicken butter masala', ateOn: '2026-03-02' },
    { food: '', ateOn: '2026-03-03' }, null,
  ];
  const own = plain(k.ownDishes(entries, 'but').map((o) => o.label));
  assert.equal(own[0], 'Butter chicken', 'most used of the ones that start with it');
  assert.ok(own.includes('Burnt cheesecake') === false, '"but" is not inside "Burnt"');
  assert.ok(own.includes('Chicken butter masala'), 'a later word can match too');
  assert.ok(own.indexOf('Butter chicken') < own.indexOf('Chicken butter masala'), 'whole-start matches come first');
  assert.ok(!plain(k.ownDishes(entries, 'butter chicken').map((o) => o.label)).includes('Butter chicken'), 'what is already typed is not offered back');
  assert.equal(k.ownDishes(entries, 'b').length, 0, 'one letter is not searched');
  assert.deepEqual(plain(k.ownDishes(null, 'but')), []);
  const ing = plain(k.ownIngredients(entries, 'cre').map((o) => o.label));
  assert.deepEqual(ing, ['cream', 'cream cheese'], 'most used first, each once ("Cream" and "cream" are the same word)');
});

test('every call to the knowledge graph lives in js/kg.js, and the beta host is named in one place only', () => {
  const files = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js'));
  const bare = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const KG_TOUCH = /kg_cuisines|kg_search_dishes|kg_set_entry_dish|kg_match_dish|canonical_dishes|canonical_ingredients|dish_aliases|entry_resolutions/;
  for (const f of files) {
    const src = bare(read(`js/${f}`));
    if (f === 'kg.js') continue;
    assert.ok(!KG_TOUCH.test(src), `js/${f} reaches a knowledge-graph table or function; that belongs in js/kg.js`);
    if (f !== 'labels.js') assert.ok(!/wsalcbjmbhfirczzwvpq/.test(src), `js/${f} names the beta project; only the flag in js/labels.js may`);
  }
  assert.equal((bare(read('js/labels.js')).match(/wsalcbjmbhfirczzwvpq/g) || []).length, 1, 'the flag names the beta host once');
  assert.ok(!/wsalcbjmbhfirczzwvpq/.test(bare(read('js/kg.js'))));
  // each use in the other scripts goes through the flag
  assert.match(read('js/kg.js'), /AWM_KG_ON === true/);
  assert.match(read('js/capture.js'), /const kgOn = typeof AWM_KG_ON/);
  const readFromKg = bare(read('js/kg.js')).match(/supabaseClient\.(from|rpc)\(/g) || [];
  const gated = (bare(read('js/kg.js')).match(/if \(!on\(\)[^)]*\) return/g) || []).length;
  assert.equal(gated, 4, 'each of the four functions that call the database starts with the flag check');
  assert.ok(readFromKg.length >= 5);
});

test('pages that show or fill cuisines load the config before labels.js, and the entry page loads the new scripts before capture.js', () => {
  for (const f of readdirSync(new URL('../', import.meta.url)).filter((x) => x.endsWith('.html'))) {
    const html = read(f);
    const labels = html.indexOf('js/labels.js');
    if (labels < 0) continue;
    const config = html.indexOf('js/supabase-config.js');
    assert.ok(config >= 0 && config < labels, `${f}: js/supabase-config.js must come before js/labels.js, or the flag reads as off there`);
  }
  const entry = read('entry.html');
  const at = (s) => entry.indexOf(s);
  assert.ok(at('js/labels.js') < at('js/kg.js') && at('js/kg.js') < at('js/suggest.js') && at('js/suggest.js') < at('js/capture.js'));
  const sw = read('service-worker.js');
  assert.ok(sw.includes("'js/kg.js'") && sw.includes("'js/suggest.js'"), 'the offline list has both new files');
});

test('suggestions never write markup, and Enter with nothing chosen is left to the page', () => {
  const src = read('js/suggest.js').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(src), 'only textContent is used');
  assert.match(src, /e\.key === 'Enter' && active >= 0/, 'Enter is taken only after an arrow-key choice');
  assert.match(src, /\.slice\(0, 8\)/, 'at most eight suggestions');
});
