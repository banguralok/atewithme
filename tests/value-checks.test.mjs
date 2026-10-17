// Data validation (audit: "almost no data validation"). The database now refuses out-of-range and
// oversize values (supabase/migrations/030_value_checks.sql). These tests pin the app's half:
//   * the app's lists and caps are the SAME as the migration's, so the app never sends something
//     the database then refuses in the middle of a save;
//   * the one save path cleans odd values instead of failing, and leaves ordinary entries alone;
//   * the form inputs stop at the same limits;
//   * the star display can no longer be crashed by a stray rating.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadStorage, plain } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
// Comments (the header's undo instructions mention the same table names) are not statements.
const MIGRATION = read('supabase/migrations/030_value_checks.sql').split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const STORAGE_JS = read('js/storage.js');
const LABELS_JS = read('js/labels.js');

// ---------- read the app's rules and the migration's rules ----------
function literal(name) {
  const m = new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n  \\});`).exec(STORAGE_JS);
  assert.ok(m, `storage.js defines ${name}`);
  return vm.runInNewContext(`(${m[1]})`);
}
const APP_CHOICES = literal('ENTRY_CHOICES');
const APP_TEXT_CAPS = literal('ENTRY_TEXT_CAPS');
const APP_ARRAY_CAPS = (() => { const m = /const ENTRY_ARRAY_CAPS = (\{[^;]*\});/.exec(STORAGE_JS); return vm.runInNewContext(`(${m[1]})`); })();

// "alter table public.<t> ..." blocks, so a cap can be found per table.
const blocks = [...MIGRATION.matchAll(/alter table public\.(\w+)([\s\S]*?);\n/g)].map((m) => ({ table: m[1], text: m[2] }));
const caps = {};   // 'table.column' -> max characters
for (const { table, text } of blocks) {
  for (const m of text.matchAll(/char_length\((\w+)\) <= (\d+)/g)) caps[`${table}.${m[1]}`] = Number(m[2]);
}
const entryBlock = blocks.find((b) => b.table === 'entries').text;

test('the app\'s fixed-choice lists are exactly the migration\'s', () => {
  for (const [column, values] of Object.entries(APP_CHOICES)) {
    const m = new RegExp(`${column} is null or ${column} in \\(([^)]*)\\)`).exec(entryBlock);
    assert.ok(m, `the migration checks entries.${column}`);
    const inDb = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    assert.deepEqual([...values].sort(), inDb.sort(), column);
  }
});

test('the app\'s text caps are exactly the migration\'s', () => {
  const inDb = {};
  for (const [key, max] of Object.entries(caps)) if (key.startsWith('entries.')) inDb[key.slice(8)] = max;
  assert.deepEqual(plain(APP_TEXT_CAPS), inDb);
});

test('the app\'s list caps and photo/video limits are the migration\'s', () => {
  for (const [column, [items, len]] of Object.entries(APP_ARRAY_CAPS)) {
    assert.match(entryBlock, new RegExp(`bb_text_array_ok\\(${column}, ${items}, ${len}\\)`), column);
  }
  assert.match(entryBlock, /bb_json_array_ok\(photos, 5,/);
  assert.match(entryBlock, /bb_json_array_ok\(videos, 4,/);
  assert.match(STORAGE_JS, /const ENTRY_MAX_PHOTOS = 5;/);
  assert.match(STORAGE_JS, /const ENTRY_MAX_VIDEOS = 4;/);
});

test('"something else" fields stay open: only a length cap, no fixed list', () => {
  for (const column of ['cuisine', 'place_type', 'made_by', 'made_by_name', 'liked_other']) {
    assert.equal(caps[`entries.${column}`], 250, column);
    assert.ok(!(column in APP_CHOICES), `${column} must not become a fixed list (real people type their own words)`);
    assert.doesNotMatch(entryBlock, new RegExp(`${column} in \\(`), column);
  }
});

// ---------- the one save path ----------
function savingClient() {
  const saved = [];
  const uploads = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-me' } } } }) },
    from: () => ({ upsert: async (row) => { saved.push(row); return { error: null }; } }),
    storage: { from: () => ({ upload: async (path) => { uploads.push(path); return { error: null }; } }) },
  };
  return { client, saved, uploads };
}
async function saveRow(fields) {
  const { client, saved, uploads } = savingClient();
  const { api } = loadStorage(client);
  assert.equal(await api.saveEntry({ id: 'e1', photos: [], videos: [], ...fields }), true);
  return { row: plain(saved[0]), uploads };
}
const jpeg = (n) => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from(`p${n}`).toString('base64')}`, width: 10, height: 10, size: 2 });
const isoDay = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

test('a stray rating is dropped, not stored and not a failed save', async () => {
  for (const rating of [6, 9999, 0, -1, 'abc', 2.5, NaN]) {
    assert.equal((await saveRow({ rating })).row.rating, null, `rating ${rating}`);
  }
  assert.equal((await saveRow({ rating: '4' })).row.rating, 4);
  for (const rating of [1, 2, 3, 4, 5]) assert.equal((await saveRow({ rating })).row.rating, rating);
});

test('an unknown status becomes a draft; real ones are kept', async () => {
  assert.equal((await saveRow({ status: 'archived' })).row.status, 'draft');
  assert.equal((await saveRow({ status: 'complete' })).row.status, 'complete');
  assert.equal((await saveRow({ status: 'draft' })).row.status, 'draft');
});

test('values outside a fixed list become empty; values on the list are kept', async () => {
  const { row } = await saveRow({ mealType: 'brunch', timeOfDay: 'teatime', timeMode: 'sometimes', wouldEatAgain: 'definitely', eatAgainFrequency: 'daily', personalRank: 'best', placeSource: 'satellite' });
  for (const column of ['meal_type', 'time_of_day', 'time_mode', 'would_eat_again', 'eat_again_frequency', 'personal_rank', 'place_source']) assert.equal(row[column], null, column);
  const kept = (await saveRow({ mealType: 'light-munching', timeOfDay: 'late-night', timeMode: 'exact', wouldEatAgain: 'maybe', eatAgainFrequency: 'special-occasions', personalRank: 'not-for-me', placeSource: 'geolocation' })).row;
  assert.deepEqual([kept.meal_type, kept.time_of_day, kept.time_mode, kept.would_eat_again, kept.eat_again_frequency, kept.personal_rank, kept.place_source],
    ['light-munching', 'late-night', 'exact', 'maybe', 'special-occasions', 'not-for-me', 'geolocation']);
  assert.equal((await saveRow({ mealType: '' })).row.meal_type, null, 'an empty string is not a meal type');
});

test('people\'s own words in the open fields are kept exactly', async () => {
  const { row } = await saveRow({ cuisine: 'Nepalese', placeType: 'Christmas market', madeBy: 'Pooja', madeByName: 'Aunt Priya', likedOther: 'the crunch' });
  assert.deepEqual([row.cuisine, row.place_type, row.made_by, row.made_by_name, row.liked_other], ['Nepalese', 'Christmas market', 'Pooja', 'Aunt Priya', 'the crunch']);
});

test('over-long text is cut at its cap; text at the cap is untouched', async () => {
  const { row } = await saveRow({ food: 'x'.repeat(600), reflection: 'y'.repeat(6000), cuisine: 'z'.repeat(300), placeName: 'p'.repeat(250) });
  assert.equal(row.food.length, 500);
  assert.equal(row.reflection.length, 5000);
  assert.equal(row.cuisine.length, 250);
  assert.equal(row.place_name.length, 200);
  const exact = (await saveRow({ food: 'x'.repeat(500), cuisine: 'z'.repeat(250) })).row;
  assert.equal(exact.food.length, 500);
  assert.equal(exact.cuisine.length, 250);
});

test('cutting text never leaves half an emoji behind', async () => {
  const food = `${'x'.repeat(499)}😀tail`;       // the emoji straddles the 500 mark
  const { row } = await saveRow({ food });
  assert.ok(!/[\ud800-\udbff]$/.test(row.food), 'no lone surrogate at the end');
  assert.equal(row.food, 'x'.repeat(499));
});

test('dates: real days in range are kept; impossible or out-of-range ones become empty', async () => {
  assert.equal((await saveRow({ ateOn: '1998-09-20' })).row.ate_on, '1998-09-20');
  assert.equal((await saveRow({ ateOn: isoDay(1) })).row.ate_on, isoDay(1), 'tomorrow (time zones)');
  for (const bad of ['9999-01-01', '1899-12-31', '2026-02-31', 'yesterday', '', isoDay(3)]) assert.equal((await saveRow({ ateOn: bad })).row.ate_on, null, String(bad));
  assert.equal((await saveRow({ occasionDate: '2100-12-31' })).row.occasion_date, '2100-12-31');
  assert.equal((await saveRow({ occasionDate: '2101-01-01' })).row.occasion_date, null);
});

test('exact time must be HH:MM', async () => {
  assert.equal((await saveRow({ exactTime: '07:05' })).row.exact_time, '07:05');
  assert.equal((await saveRow({ exactTime: '23:59' })).row.exact_time, '23:59');
  for (const bad of ['25:99', '7:05', '07:5', 'noon', '']) assert.equal((await saveRow({ exactTime: bad })).row.exact_time, null, bad);
});

test('coordinates must be numbers in range; only lat and lon are kept', async () => {
  assert.deepEqual((await saveRow({ coords: { lat: 40.5, lon: -74.2 } })).row.coords, { lat: 40.5, lon: -74.2 });
  for (const bad of [{ lat: 200, lon: 0 }, { lat: 0, lon: 181 }, { lat: '1', lon: 1 }, 'abc', [1, 2], {}]) {
    assert.equal((await saveRow({ coords: bad })).row.coords, null, JSON.stringify(bad));
  }
});

test('lists are bounded and only keep text', async () => {
  const { row } = await saveRow({ companionTypes: Array.from({ length: 20 }, (_, i) => `c${i}`), likedQualities: ['crispy', 7, null, 'y'.repeat(300)] });
  assert.equal(row.companion_types.length, 12);
  assert.deepEqual(row.liked_qualities.map((x) => x.length), [6, 250]);
});

test('no more than five photos are uploaded or saved, and no more than four videos', async () => {
  const { row, uploads } = await saveRow({ photos: Array.from({ length: 8 }, (_, i) => jpeg(i)), videos: Array.from({ length: 6 }, (_, i) => ({ kind: 'link', url: `https://youtu.be/${i}` })) });
  assert.equal(row.photos.length, 5);
  assert.equal(uploads.filter((p) => /photo\.jpg$/.test(p)).length, 5, 'the extra three are not even uploaded');
  assert.equal(row.videos.length, 4);
});

test('an ordinary, complete entry is saved exactly as it is (nothing is changed that did not need to be)', async () => {
  const entry = {
    food: 'Butter chicken', mealType: 'dinner', cuisine: 'indian-restaurant', ateOn: '2026-10-11', timeMode: 'fuzzy', timeOfDay: 'evening',
    placeName: 'Dhaba on Main', placeAddress: '12 Maple Street, Edison, NJ', placeType: 'restaurant', placeSource: 'manual', coords: { lat: 40.52, lon: -74.4 },
    companionTypes: ['family'], companionNames: 'Mom, Dad and Priya', madeBy: 'chef-restaurant', reason: 'Birthday',
    likedQualities: ['flavour', 'texture'], rating: 4, wouldEatAgain: 'yes', personalRank: 'favorite', reflection: 'Best naan in town.', status: 'complete', city: 'Edison', country: 'US',
  };
  const { row } = await saveRow(entry);
  assert.equal(row.food, entry.food);
  for (const [camel, snake] of [['mealType', 'meal_type'], ['cuisine', 'cuisine'], ['ateOn', 'ate_on'], ['timeMode', 'time_mode'], ['timeOfDay', 'time_of_day'], ['placeName', 'place_name'], ['placeAddress', 'place_address'],
    ['placeType', 'place_type'], ['placeSource', 'place_source'], ['coords', 'coords'], ['companionTypes', 'companion_types'], ['companionNames', 'companion_names'], ['madeBy', 'made_by'], ['reason', 'reason'],
    ['likedQualities', 'liked_qualities'], ['rating', 'rating'], ['wouldEatAgain', 'would_eat_again'], ['personalRank', 'personal_rank'], ['reflection', 'reflection'], ['status', 'status'], ['city', 'city'], ['country', 'country']]) {
    assert.deepEqual(row[snake], entry[camel], camel);
  }
});

// ---------- trips, wishlist ----------
function writingClient() {
  const inserted = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-me' } } } }) },
    from: (table) => ({ insert: (row) => { inserted.push({ table, row }); return { select: () => ({ single: async () => ({ data: { ...row, created_at: '2026-10-17T00:00:00Z', status: 'open', kind: row.kind }, error: null }) }) }; } }),
  };
  return { client, inserted };
}

test('a trip name and city are cut to their caps, and an end before the start is dropped', async () => {
  const { client, inserted } = writingClient();
  const { api } = loadStorage(client);
  await api.createTrip('N'.repeat(300), { city: 'C'.repeat(150), startsOn: '2026-05-10', endsOn: '2026-05-01' });
  const row = plain(inserted[0].row);
  assert.equal(row.name.length, 200);
  assert.equal(row.city.length, 100);
  assert.equal(row.starts_on, '2026-05-10');
  assert.equal(row.ends_on, null);
  await api.createTrip('Italy', { startsOn: '2026-05-01', endsOn: '2026-05-10' });
  assert.deepEqual([plain(inserted[1].row).starts_on, plain(inserted[1].row).ends_on], ['2026-05-01', '2026-05-10']);
  await api.createTrip('Far future', { startsOn: '9999-01-01' });
  assert.equal(plain(inserted[2].row).starts_on, null);
});

test('a wishlist item is cut to its caps', async () => {
  const { client, inserted } = writingClient();
  const { api } = loadStorage(client);
  await api.createWish({ title: 'T'.repeat(300), placeName: 'P'.repeat(300), city: 'C'.repeat(300), recommendedBy: 'R'.repeat(300), note: 'N'.repeat(3000) });
  const row = plain(inserted[0].row);
  assert.deepEqual([row.title.length, row.place_name.length, row.city.length, row.recommended_by.length, row.note.length], [200, 200, 100, 200, 2000]);
  await api.createWish({ title: 'Thai Basil' });
  assert.equal(plain(inserted[1].row).title, 'Thai Basil');
});

// ---------- the forms stop at the same limits ----------
const FORMS = [
  // [file, element id, table.column the cap comes from]
  ['entry.html', 'cap-text', 'entries.food'], ['entry.html', 'cap-feel', 'entries.reflection'],
  ['js/capture.js', 'wh-name', 'entries.place_name'], ['js/capture.js', 'wh-addr', 'entries.place_address'], ['js/capture.js', 'wh-type-other', 'entries.place_type'],
  ['js/capture.js', 'wh-note-input', 'place_notes.note'], ['js/capture.js', 'wo-other', 'entries.made_by'], ['js/capture.js', 'wo-names', 'entries.companion_names'],
  ['js/capture.js', 'm-other', 'entries.made_by'], ['js/capture.js', 'm-name', 'entries.made_by_name'], ['js/capture.js', 'y-other', 'entries.reason'],
  ['js/capture.js', 'd-cuisine-other', 'entries.cuisine'], ['js/capture.js', 'd-ingredients', 'entries.ingredients_text'], ['js/capture.js', 'd-drinks', 'entries.drinks'],
  ['js/capture.js', 'd-link', 'entries.ingredients_link'], ['js/capture.js', 'v-other', 'entries.liked_other'], ['js/capture.js', 'v-text', 'entries.reflection'],
  ['profile.html', 'profile-name', 'profiles.name'], ['profile.html', 'profile-home-address', 'profiles.home_address'],
  ['trips.html', 'new-trip-name', 'trips.name'], ['trips.html', 'new-trip-city', 'trips.city'],
  ['wishlist.html', 'wish-title', 'wishlist.title'], ['wishlist.html', 'wish-place', 'wishlist.place_name'], ['wishlist.html', 'wish-city', 'wishlist.city'],
  ['wishlist.html', 'wish-by', 'wishlist.recommended_by'], ['wishlist.html', 'wish-note', 'wishlist.note'],
];
test('every free-text box stops at the same limit the database enforces', () => {
  for (const [file, id, column] of FORMS) {
    const cap = caps[column];
    assert.ok(cap, `the migration caps ${column}`);
    const m = new RegExp(`<(?:input|textarea)[^>]*\\bid="${id}"[^>]*\\bmaxlength="(\\d+)"`).exec(read(file));
    assert.ok(m, `${file} #${id} has a maxlength`);
    assert.equal(Number(m[1]), cap, `${file} #${id} should stop at ${cap} (${column})`);
  }
});

test('the date pickers cannot go outside the range the database accepts', () => {
  for (const [file, id] of [['profile.html', 'profile-birthday'], ['profile.html', 'profile-anniversary'], ['trips.html', 'new-trip-starts'], ['trips.html', 'new-trip-ends'], ['js/capture.js', 'y-date']]) {
    assert.match(read(file), new RegExp(`<input[^>]*\\bid="${id}"[^>]*\\bmin="1900-01-01"`), `${file} #${id}`);
  }
  assert.match(read('js/capture.js'), /id="w-date"[^>]*min="1900-01-01"/);
  assert.match(read('js/capture.js'), /\$\('w-date'\)\.max = offsetDate\(-1\)/, 'the meal date stops at tomorrow');
});

// ---------- the star display ----------
test('the star display cannot be crashed by a stray rating', () => {
  const { ratingStarsLabel } = vm.runInNewContext(`${LABELS_JS}\n;({ ratingStarsLabel })`, { document: { addEventListener() {} }, console, window: {} });
  for (const bad of [6, 9999, -3, '9', NaN, null, undefined, Infinity, 'abc', {}]) {
    assert.doesNotThrow(() => ratingStarsLabel(bad), String(bad));
    assert.ok(ratingStarsLabel(bad).length <= 5, String(bad));
  }
  assert.equal(ratingStarsLabel(9999), '★★★★★');
  assert.equal(ratingStarsLabel(0), '');
  assert.equal(ratingStarsLabel(1), '★☆☆☆☆');
  assert.equal(ratingStarsLabel(4), '★★★★☆');
  assert.equal(ratingStarsLabel(5), '★★★★★');
});
