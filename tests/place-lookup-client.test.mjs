// How the entry editor's place look-up uses the server function (js/geo.js): Apple Maps for Apple devices, Google's Places service for the
// rest, with OpenStreetMap as the fall-back. js/geo.js is run for real with a fake network, a fake sign-in client and a fake clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const GEO_JS = readFileSync(new URL('../js/geo.js', import.meta.url), 'utf8');
const CAPTURE_JS = readFileSync(new URL('../js/capture.js', import.meta.url), 'utf8');

const PLACE = {
  name: 'Biryani House', address: '12 Hill Road, Bandra, Mumbai, India', street: '12 Hill Road', area: 'Bandra', city: 'Mumbai',
  region: 'Maharashtra', country: 'India', countryCode: 'IN', lat: 19.076, lon: 72.8777, distance_m: 9, category: 'Restaurant', cuisine: 'indian',
};

// invoke: (name, opts) => Promise<{data, error}> | never-resolving. userAgent: what the browser says it is.
function world({ invoke, userAgent = 'Mozilla/5.0 (Linux; Android 14) Chrome/130', noClient = false, osm } = {}) {
  let clock = 1_000_000;
  const fetchCalls = [];
  const invokeCalls = [];
  const pending = [];                 // the place look-up's own time limit, fired by hand
  const ctx = vm.createContext({
    Date: { now: () => clock },
    navigator: { userAgent },
    setTimeout: (fn, ms) => {
      if (ms === 20000) { pending.push(fn); return pending.length; }
      clock += ms; Promise.resolve().then(fn); return 0;
    },
    clearTimeout: () => {},
    fetch: async (url) => {
      fetchCalls.push(url);
      return osm ? osm(url) : { ok: true, status: 200, json: async () => ({ name: url.includes('layer=poi') ? 'OSM Named' : null, display_name: 'A road', address: { road: 'A road', city: 'Pune' } }) };
    },
  });
  if (!noClient) {
    ctx.supabaseClient = { functions: { invoke: (name, opts) => { invokeCalls.push({ name, body: JSON.parse(JSON.stringify(opts.body)) }); return invoke(name, opts); } } };
  }
  vm.runInContext(`${GEO_JS}\nthis.lookup = reverseGeocodeLookup; this.provider = placeProviderForDevice; this.shape = geocodeShapeFromPlace;
    this.nameOf = placeNameFromGeocode; this.addrOf = shortAddressFromGeocode; this.cityOf = cityFromGeocode; this.countryOf = countryFromGeocode;
    this.contextOf = inferPlaceContext; this.search = searchPlacesFromServer;`, ctx);
  return { ctx, fetchCalls, invokeCalls, pending };
}
const reply = (data) => () => Promise.resolve({ data, error: null });
const plain = (v) => JSON.parse(JSON.stringify(v));

test('Apple devices ask for Apple Maps, everything else for Google', () => {
  const ask = (ua) => world({ userAgent: ua, invoke: reply({}) }).ctx.provider();
  assert.equal(ask('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'), 'apple');
  assert.equal(ask('Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15'), 'apple');
  assert.equal(ask('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15'), 'apple', 'a Mac, and an iPad asking for the desktop site');
  assert.equal(ask('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'), 'google');
  assert.equal(ask('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130'), 'google');
  assert.equal(ask(''), 'google');
});

test('the entry editor asks the function first, with the position and the device\'s provider, and OpenStreetMap is not asked at all', async () => {
  const w = world({ invoke: reply({ ok: true, provider: 'google', place: PLACE }) });
  const data = plain(await w.ctx.lookup(19.076, 72.8777, { poi: true }));
  assert.deepEqual(w.invokeCalls, [{ name: 'place-lookup', body: { lat: 19.076, lon: 72.8777, provider: 'google' } }]);
  assert.equal(w.fetchCalls.length, 0, 'no position went to OpenStreetMap');
  assert.equal(data.name, 'Biryani House');
  assert.equal(data.source, 'google');
  const apple = world({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', invoke: reply({ ok: true, provider: 'apple', place: PLACE }) });
  await apple.ctx.lookup(19.076, 72.8777, { poi: true });
  assert.equal(apple.invokeCalls[0].body.provider, 'apple');
});

test('what the function answers reads exactly like a Nominatim answer to the rest of the editor: name, address, city, country, type, cuisine', async () => {
  const w = world({ invoke: reply({ ok: true, provider: 'apple', place: PLACE }) });
  const data = await w.ctx.lookup(19.076, 72.8777, { poi: true });
  assert.equal(w.ctx.nameOf(data), 'Biryani House');
  assert.equal(w.ctx.addrOf(data), '12 Hill Road, Bandra, Maharashtra');
  assert.equal(w.ctx.cityOf(data), 'Mumbai');
  assert.equal(w.ctx.countryOf(data), 'India');
  const context = plain(w.ctx.contextOf(data, { lat: 19.076, lon: 72.8777 }));
  assert.equal(context.placeType, 'restaurant');
  assert.equal(context.madeBy, 'chef-restaurant');
  assert.equal(context.cuisine, 'indian-restaurant');
  const bare = plain(w.ctx.shape({ name: 'Chai Stall' }, 'google'));
  assert.equal(bare.name, 'Chai Stall');
  assert.deepEqual(bare.address, {});
  assert.deepEqual(bare.extratags, {});
});

test('"no food place here" uses the plain street address from OpenStreetMap and does not name some nearby shop', async () => {
  const w = world({ invoke: reply({ ok: true, provider: 'google', place: null }) });
  const data = plain(await w.ctx.lookup(19.1, 72.9, { poi: true }));
  assert.equal(w.fetchCalls.length, 1);
  assert.ok(!w.fetchCalls[0].includes('layer='), 'the ordinary address, not the nearest-named-place layer');
  assert.equal(data.name, null);
});

test('when the function cannot answer, OpenStreetMap is used exactly as before (named place first, then the ordinary address)', async () => {
  const cases = {
    'not set up': reply({ ok: false, reason: 'not_configured' }),
    'paused': reply({ ok: false, reason: 'paused' }),
    'both providers down': reply({ ok: false, reason: 'unavailable', detail: 'google:search:403' }),
    'allowance could not be checked': reply({ ok: false, reason: 'usage_check_failed' }),
    'the call itself failed': () => Promise.resolve({ data: null, error: new Error('network') }),
    'it threw': () => { throw new Error('boom'); },
    'nothing came back': reply(null),
  };
  for (const [label, invoke] of Object.entries(cases)) {
    const w = world({ invoke });
    const data = plain(await w.ctx.lookup(19.2, 72.8, { poi: true }));
    assert.equal(data.name, 'OSM Named', label);
    assert.ok(w.fetchCalls[0].includes('layer=poi'), `${label}: the named-place layer first`);
  }
});

test('it gives up on a function that never answers after 20 seconds and uses OpenStreetMap', async () => {
  const w = world({ invoke: () => new Promise(() => {}) });
  const run = w.ctx.lookup(19.3, 72.8, { poi: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(w.pending.length, 1, 'one 20-second limit was set');
  w.pending[0]();
  const data = plain(await run);
  assert.equal(data.name, 'OSM Named');
});

test('a person who has used their look-ups for today is told so: the lookup throws PLACE_CAP and nothing is sent to OpenStreetMap', async () => {
  const w = world({ invoke: reply({ ok: false, reason: 'daily_cap' }) });
  await assert.rejects(() => w.ctx.lookup(19.4, 72.8, { poi: true }), (e) => e.code === 'PLACE_CAP');
  assert.equal(w.fetchCalls.length, 0);
});

test('every other page keeps its single OpenStreetMap request: without the named-place option the function is never asked', async () => {
  const w = world({ invoke: reply({ ok: true, provider: 'google', place: PLACE }) });
  await w.ctx.lookup(19.5, 72.8);
  assert.equal(w.invokeCalls.length, 0);
  assert.equal(w.fetchCalls.length, 1);
});

test('a place already looked up is answered from memory: the function (and the allowance) is not used twice for the same spot', async () => {
  const w = world({ invoke: reply({ ok: true, provider: 'google', place: PLACE }) });
  await w.ctx.lookup(19.076, 72.8777, { poi: true });
  await w.ctx.lookup(19.07603, 72.87772, { poi: true });
  assert.equal(w.invokeCalls.length, 1);
});

test('a page with no sign-in client at all falls back quietly, and a nonsense position is refused before anything is asked', async () => {
  const w = world({ noClient: true });
  assert.equal(plain(await w.ctx.lookup(19.6, 72.8, { poi: true })).name, 'OSM Named');
  const v = world({ invoke: reply({ ok: true, place: PLACE }) });
  await assert.rejects(() => v.ctx.lookup(95, 10, { poi: true }));
  await assert.rejects(() => v.ctx.lookup('x', 10, { poi: true }));
  assert.equal(v.invokeCalls.length, 0);
});

test('the editor tells the person when their look-ups are used up, and still keeps the position', () => {
  const i = CAPTURE_JS.indexOf('async function applyPlaceFromCoords');
  const body = CAPTURE_JS.slice(i, i + 3200);
  assert.match(body, /err\.code === 'PLACE_CAP'[\s\S]*used today's place look-ups/);
  assert.match(body, /entry\.coords = coords; entry\.placeAddress = `\$\{lat\.toFixed\(5\)\}, \$\{lon\.toFixed\(5\)\}`/);
  assert.match(body, /if \(options\.quiet\) return false;[\s\S]*PLACE_CAP/, 'a photo\'s place used automatically stays silent');
});

// ---------- typed search ----------
test('search: sends the words, the device\'s provider and (when known) the position to the function, and never touches OpenStreetMap', async () => {
  const w = world({ invoke: reply({ ok: true, provider: 'google', places: [PLACE, { name: '' }, null] }) });
  const found = plain(await w.ctx.search('  Dean street works ', { lat: 19.076, lon: 72.8777 }));
  assert.deepEqual(w.invokeCalls, [{ name: 'place-lookup', body: { query: 'Dean street works', provider: 'google', lat: 19.076, lon: 72.8777 } }]);
  assert.equal(w.fetchCalls.length, 0, 'what was typed is not sent to OpenStreetMap');
  assert.equal(found.status, 'ok');
  assert.deepEqual(found.places.map((p) => p.name), ['Biryani House'], 'entries without a name are dropped');
  const noPlace = world({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', invoke: reply({ ok: true, provider: 'apple', places: [] }) });
  const empty = plain(await noPlace.ctx.search('zzzzqqq', null));
  assert.deepEqual(noPlace.invokeCalls[0].body, { query: 'zzzzqqq', provider: 'apple' }, 'no position, none sent');
  assert.deepEqual(empty, { status: 'ok', places: [], provider: 'apple' });
});

test('search: too short, too long, no client and every failure come back as a plain status, nothing is asked or thrown', async () => {
  for (const text of ['', 'ab', '   a ', 'x'.repeat(81), null, undefined]) {
    const w = world({ invoke: reply({ ok: true, places: [] }) });
    assert.deepEqual(plain(await w.ctx.search(text)), { status: 'unavailable' }, String(text).slice(0, 10));
    assert.equal(w.invokeCalls.length, 0);
  }
  assert.deepEqual(plain(await world({ noClient: true }).ctx.search('Dean street')), { status: 'unavailable' });
  assert.deepEqual(plain(await world({ invoke: reply({ ok: false, reason: 'daily_cap' }) }).ctx.search('Dean street')), { status: 'cap' });
  for (const invoke of [reply({ ok: false, reason: 'unavailable' }), reply({ ok: false, reason: 'not_configured' }), reply(null), () => Promise.resolve({ data: null, error: new Error('x') }), () => { throw new Error('boom'); }]) {
    assert.deepEqual(plain(await world({ invoke }).ctx.search('Dean street')), { status: 'unavailable' });
  }
  const slow = world({ invoke: () => new Promise(() => {}) });
  const pending = slow.ctx.search('Dean street');
  slow.pending.forEach((fire) => fire());
  assert.deepEqual(plain(await pending), { status: 'unavailable' }, 'an answer that never comes does not leave the button spinning');
  assert.equal(slow.fetchCalls.length, 0);
});

test('the Where sheet: a Search maps button that costs nothing until it is tapped, matches that fill the place, and plain messages', () => {
  const sheet = CAPTURE_JS.slice(CAPTURE_JS.indexOf("makeSheet('where'"), CAPTURE_JS.indexOf("makeSheet('who'"));
  assert.match(sheet, /id="wh-search" hidden/, 'hidden until three letters are typed');
  assert.match(sheet, /\$\('wh-name'\)\.value\.trim\(\)\.length < 3/);
  assert.match(sheet, /\$\('wh-search'\)\.addEventListener\('click'/);
  assert.equal((sheet.match(/searchPlacesFromServer\(/g) || []).length, 1, 'only the button asks; typing never does');
  assert.match(sheet, /searchPlacesFromServer\(\$\('wh-name'\)\.value, entry\.coords\)/);
  assert.match(sheet, /entry\.placeSource = 'manual'/, 'a value the database accepts');
  assert.match(sheet, /name\.textContent = place\.name/, 'a place name from outside is written as text, never as markup');
  assert.match(sheet, /today's place look-ups/);
  assert.doesNotMatch(sheet.slice(sheet.indexOf('// ---------- search maps')), /innerHTML/, 'built with DOM calls only');
});
