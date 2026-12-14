// The place look-up function (supabase/functions/place-lookup/core.mjs): Apple Maps for Apple devices, Google Places for the rest.
// Run in Node with the provider services and the database replaced by a recording fake, so nothing real is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleRequest, shapeProblem, providerOrder, normalizeApple, normalizeGoogle, distanceMeters, pemToDer, appleSignedToken,
  resetCaches, NEARBY_METERS, searchShapeProblem, normalizeAppleSearch, normalizeGoogleSearch, MAX_SEARCH_RESULTS, MAX_QUERY_CHARS,
} from '../supabase/functions/place-lookup/core.mjs';

const SUPA = 'https://proj.supabase.co';
const LAT = 19.0760;
const LON = 72.8777;

async function appleKey() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
  let bin = '';
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin).match(/.{1,64}/g).join('\n');
  return { kp, pem: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n` };
}

const baseEnv = {
  SUPABASE_URL: SUPA, SUPABASE_ANON_KEY: 'anon-key-123',
  GOOGLE_PLACES_API_KEY: 'google-secret-key-XYZ',
};

function makeEnv(extra) {
  const vars = { ...baseEnv, ...extra };
  return (name) => vars[name];
}

const near = (dLat, dLon) => ({ latitude: LAT + dLat, longitude: LON + dLon });   // 0.0001 degree is about 11 m

const appleResult = (name, pos, extra) => ({
  name, coordinate: pos, poiCategory: 'Restaurant', country: 'India', countryCode: 'IN',
  formattedAddressLines: [`${name} Road`, 'Mumbai', 'India'],
  structuredAddress: { locality: 'Mumbai', administrativeArea: 'Maharashtra', subLocality: 'Bandra', fullThoroughfare: '12 Hill Road' },
  ...extra,
});

const googlePlace = (name, pos, extra) => ({
  displayName: { text: name }, formattedAddress: `${name}, Hill Road, Mumbai, India`, location: pos, primaryType: 'indian_restaurant',
  types: ['indian_restaurant', 'restaurant', 'food'],
  addressComponents: [
    { longText: '12', types: ['street_number'] }, { longText: 'Hill Road', types: ['route'] },
    { longText: 'Bandra West', types: ['sublocality_level_1'] }, { longText: 'Mumbai', types: ['locality'] },
    { longText: 'Maharashtra', types: ['administrative_area_level_1'] }, { longText: 'India', shortText: 'IN', types: ['country'] },
  ],
  ...extra,
});

// A fake network: records every call, answers by address. `routes` can override any of them.
function makeFetch(routes = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status });
    if (u.endsWith('/rest/v1/rpc/place_take_slot')) return routes.slot ? routes.slot(u, init) : json({ ok: true });
    if (u === 'https://maps-api.apple.com/v1/token') return routes.appleToken ? routes.appleToken(u, init) : json({ accessToken: 'apple-access-1', expiresInSeconds: 1800 });
    if (u.startsWith('https://maps-api.apple.com/v1/search')) return routes.appleSearch ? routes.appleSearch(u, init) : json({ results: [appleResult('Apple Cafe', near(0.0002, 0))] });
    if (u.startsWith('https://places.googleapis.com/')) return routes.google ? routes.google(u, init) : json({ places: [googlePlace('Google Biryani', near(0.0002, 0))] });
    throw new Error(`unexpected call ${u}`);
  };
  fn.calls = calls;
  return fn;
}

function request(body, headers = {}) {
  return new Request(`${SUPA}/functions/v1/place-lookup`, {
    method: 'POST',
    headers: { authorization: 'Bearer person-token', apikey: 'anon-key-123', origin: 'https://atewithme.com', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function call(body, { env, routes, headers, now } = {}) {
  resetCaches();
  const fetch = makeFetch(routes);
  const res = await handleRequest(request(body, headers), { env: env || makeEnv(), fetch, now });
  return { out: await res.json(), res, fetch };
}

// ---------- the request ----------
test('only a real position, and optionally apple or google, is accepted', () => {
  assert.equal(shapeProblem({ lat: LAT, lon: LON }), null);
  assert.equal(shapeProblem({ lat: LAT, lon: LON, provider: 'apple' }), null);
  assert.equal(shapeProblem({ lat: LAT, lon: LON, provider: 'google' }), null);
  for (const bad of [null, [], 'x', 3, {}, { lat: LAT }, { lat: '19', lon: '72' }, { lat: NaN, lon: 1 }, { lat: 91, lon: 0 }, { lat: 0, lon: 181 },
    { lat: LAT, lon: LON, provider: 'bing' }, { lat: LAT, lon: LON, q: 'pizza' }, { lat: LAT, lon: LON, radius: 5000 }]) {
    assert.ok(shapeProblem(bad), `refused: ${JSON.stringify(bad)}`);
  }
});

test('a bad, oversize or unreadable body is refused without counting anything or calling a provider', async () => {
  for (const body of ['not json', JSON.stringify({ lat: 1 }), JSON.stringify({ lat: LAT, lon: LON, pad: 'x'.repeat(5000) })]) {
    const { out, fetch } = await call(body, { env: makeEnv({ APPLE_MAPS_TEAM_ID: 't' }) });
    assert.deepEqual(out, { ok: false, reason: 'bad_request' });
    assert.equal(fetch.calls.length, 0);
  }
});

test('the kill switch answers "paused" and touches nothing', async () => {
  for (const off of ['false', 'FALSE', '0', 'off', 'no']) {
    const { out, fetch } = await call({ lat: LAT, lon: LON }, { env: makeEnv({ PLACES_ENABLED: off }) });
    assert.deepEqual(out, { ok: false, reason: 'paused' });
    assert.equal(fetch.calls.length, 0);
  }
  const { out } = await call({ lat: LAT, lon: LON }, { env: makeEnv({ PLACES_ENABLED: 'true' }) });
  assert.equal(out.ok, true);
});

test('with no provider set up it says so BEFORE counting a look-up, and sends nothing anywhere', async () => {
  const { out, fetch } = await call({ lat: LAT, lon: LON }, { env: (n) => ({ SUPABASE_URL: SUPA, SUPABASE_ANON_KEY: 'a' })[n] });
  assert.deepEqual(out, { ok: false, reason: 'not_configured' });
  assert.equal(fetch.calls.length, 0, 'no allowance used, no provider asked');
});

test('a provider is used only when ALL its secrets are present', async () => {
  const k = await appleKey();
  const env = (extra) => makeEnv({ GOOGLE_PLACES_API_KEY: '', ...extra });
  assert.deepEqual(providerOrder('apple', env({})), []);
  assert.deepEqual(providerOrder('apple', env({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K' })), [], 'no private key yet');
  assert.deepEqual(providerOrder('apple', env({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem })), ['apple']);
  assert.deepEqual(providerOrder('apple', makeEnv({})), ['google']);
  assert.deepEqual(providerOrder('google', makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem })), ['google', 'apple']);
  assert.deepEqual(providerOrder('apple', makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem })), ['apple', 'google']);
  assert.deepEqual(providerOrder(undefined, makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem })), ['google', 'apple'], 'no hint: Google first');
});

// ---------- the person's allowance ----------
test('the look-up is counted with THE PERSON\'S own token, before any provider is asked', async () => {
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'google' });
  assert.equal(out.ok, true);
  const slot = fetch.calls[0];
  assert.ok(slot.url.endsWith('/rest/v1/rpc/place_take_slot'), 'the allowance is the first call');
  assert.equal(slot.init.headers.Authorization, 'Bearer person-token');
  assert.equal(slot.init.headers.apikey, 'anon-key-123');
  assert.ok(fetch.calls.slice(1).every((c) => !c.url.includes('rpc/')));
});

test('over the limit: "daily_cap" and no provider is asked (nothing is spent)', async () => {
  const { out, fetch } = await call({ lat: LAT, lon: LON }, { routes: { slot: () => new Response(JSON.stringify({ ok: false })) } });
  assert.deepEqual(out, { ok: false, reason: 'daily_cap' });
  assert.equal(fetch.calls.length, 1);
});

test('when the allowance cannot be checked, the look-up is not made (fail closed, because it costs money)', async () => {
  for (const slot of [() => new Response('{}', { status: 500 }), () => { throw new Error('down'); }, () => new Response('{"x":1}')]) {
    const { out, fetch } = await call({ lat: LAT, lon: LON }, { routes: { slot } });
    assert.deepEqual(out, { ok: false, reason: 'usage_check_failed' });
    assert.equal(fetch.calls.length, 1);
  }
  const { out } = await call({ lat: LAT, lon: LON }, { headers: { authorization: '' } });
  assert.equal(out.reason, 'usage_check_failed', 'no sign-in at all');
});

// ---------- Google ----------
test('Google: the key travels in a header (never the address), the search is for food within the radius, nearest first', async () => {
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'google' });
  const g = fetch.calls.find((c) => c.url.startsWith('https://places.googleapis.com/'));
  assert.ok(!g.url.includes('google-secret-key-XYZ') && !g.url.includes('?'), 'no key and no query in the address');
  assert.equal(g.init.headers['X-Goog-Api-Key'], 'google-secret-key-XYZ');
  assert.match(g.init.headers['X-Goog-FieldMask'], /places\.displayName/);
  const sent = JSON.parse(g.init.body);
  assert.equal(sent.rankPreference, 'DISTANCE');
  assert.equal(sent.locationRestriction.circle.radius, NEARBY_METERS);
  assert.deepEqual(sent.locationRestriction.circle.center, { latitude: LAT, longitude: LON });
  assert.ok(sent.includedTypes.includes('restaurant') && sent.includedTypes.includes('cafe'));
  assert.ok(!sent.includedTypes.includes('lodging') && !sent.includedTypes.includes('store'), 'food places only');
  assert.equal(out.provider, 'google');
  assert.equal(out.place.name, 'Google Biryani');
  assert.equal(out.place.city, 'Mumbai');
  assert.equal(out.place.region, 'Maharashtra');
  assert.equal(out.place.country, 'India');
  assert.equal(out.place.countryCode, 'IN');
  assert.equal(out.place.street, '12 Hill Road');
  assert.equal(out.place.area, 'Bandra West');
  assert.equal(out.place.cuisine, 'indian', 'the type says what kind of restaurant');
  assert.ok(out.place.distance_m <= NEARBY_METERS);
});

test('Google: the nearest named food place wins, anything beyond the radius is ignored, nothing nearby is "place: null"', async () => {
  const places = [googlePlace('Far Away', near(0.0030, 0)), googlePlace('Next Door', near(0.0006, 0)), googlePlace('Right Here', near(0.0001, 0))];
  const { out } = await call({ lat: LAT, lon: LON, provider: 'google' }, { routes: { google: () => new Response(JSON.stringify({ places })) } });
  assert.equal(out.place.name, 'Right Here');
  const { out: none } = await call({ lat: LAT, lon: LON, provider: 'google' }, { routes: { google: () => new Response(JSON.stringify({ places: [googlePlace('Far Away', near(0.0030, 0))] })) } });
  assert.deepEqual(none, { ok: true, provider: 'google', place: null });
  const { out: empty } = await call({ lat: LAT, lon: LON, provider: 'google' }, { routes: { google: () => new Response('{}') } });
  assert.deepEqual(empty, { ok: true, provider: 'google', place: null });
});

test('Google: a type the service does not know (400) is retried once with the plain food types', async () => {
  let n = 0;
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'google' }, { routes: { google: (u, init) => {
    n += 1;
    return n === 1 ? new Response('{"error":{}}', { status: 400 }) : new Response(JSON.stringify({ places: [googlePlace('Plain Cafe', near(0.0001, 0))] }));
  } } });
  assert.equal(out.place.name, 'Plain Cafe');
  const sent = fetch.calls.filter((c) => c.url.startsWith('https://places.googleapis.com/')).map((c) => JSON.parse(c.init.body).includedTypes);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].length < sent[0].length);
});

// ---------- Apple ----------
test('Apple: the token is signed with the private key (ES256, key id, team id, short life) and can be verified', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'TEAM123456', APPLE_MAPS_KEY_ID: 'KEY1234567', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const jwt = await appleSignedToken(env, 1_800_000_000);
  const [h, c, s] = jwt.split('.');
  const dec = (x) => JSON.parse(Buffer.from(x, 'base64url').toString());
  assert.deepEqual(dec(h), { alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' });
  assert.deepEqual(dec(c), { iss: 'TEAM123456', iat: 1_800_000_000, exp: 1_800_000_000 + 25 * 60 });
  const sig = Buffer.from(s, 'base64url');
  assert.equal(sig.length, 64, 'the raw r||s form a JWT needs');
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k.kp.publicKey, sig, new TextEncoder().encode(`${h}.${c}`)), true);
  assert.equal(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k.kp.publicKey, sig, new TextEncoder().encode(`${h}.${c}x`)), false);
});

test('the private key may be pasted with real line breaks, with "\\n" typed out, or on one line', async () => {
  const k = await appleKey();
  const oneLine = k.pem.replace(/\n/g, ' ').trim();
  const typed = k.pem.trim().replace(/\n/g, '\\n');
  const want = Buffer.from(pemToDer(k.pem)).toString('hex');
  assert.equal(Buffer.from(pemToDer(oneLine)).toString('hex'), want);
  assert.equal(Buffer.from(pemToDer(typed)).toString('hex'), want);
});

test('Apple: signs in once, searches near the position with the access token, and picks the nearest food place', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const results = [appleResult('Far Cafe', near(0.0030, 0)), appleResult('Shop', near(0.0001, 0), { poiCategory: 'Store' }), appleResult('Near Dosa', near(0.0003, 0.0001))];
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleSearch: () => new Response(JSON.stringify({ results })) } });
  const token = fetch.calls.find((c) => c.url === 'https://maps-api.apple.com/v1/token');
  assert.match(token.init.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/, 'signed token');
  const search = fetch.calls.find((c) => c.url.startsWith('https://maps-api.apple.com/v1/search'));
  assert.equal(search.init.headers.Authorization, 'Bearer apple-access-1');
  const q = new URL(search.url).searchParams;
  assert.equal(q.get('searchLocation'), `${LAT},${LON}`);
  assert.equal(q.get('resultTypeFilter'), 'Poi');
  assert.match(q.get('includePoiCategories'), /Restaurant/);
  assert.equal(out.provider, 'apple');
  assert.equal(out.place.name, 'Near Dosa', 'not the far one, not the shop');
  assert.equal(out.place.city, 'Mumbai');
  assert.equal(out.place.country, 'India');
  assert.equal(out.place.countryCode, 'IN');
  assert.equal(out.place.street, '12 Hill Road');
  assert.equal(out.place.area, 'Bandra');
  assert.equal(out.place.category, 'Restaurant');
});

test('Apple: a food place only far away is not "here": place is null, and the other provider is not asked', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const results = [appleResult('Far Cafe', near(0.0030, 0))];
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleSearch: () => new Response(JSON.stringify({ results })) } });
  assert.deepEqual(out, { ok: true, provider: 'apple', place: null });
  assert.ok(!fetch.calls.some((c) => c.url.startsWith('https://places.googleapis.com/')));
});

test('Apple: the access token is reused for later look-ups (one sign-in, two searches) until it is nearly over', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  resetCaches();
  const fetch = makeFetch();
  let nowMs = 1_800_000_000_000;
  const go = async () => (await handleRequest(request({ lat: LAT, lon: LON, provider: 'apple' }), { env, fetch, now: () => nowMs })).json();
  assert.equal((await go()).ok, true);
  nowMs += 10 * 60 * 1000;
  assert.equal((await go()).ok, true);
  assert.equal(fetch.calls.filter((c) => c.url === 'https://maps-api.apple.com/v1/token').length, 1);
  nowMs += 25 * 60 * 1000;   // 35 minutes in: the 30-minute token is over
  assert.equal((await go()).ok, true);
  assert.equal(fetch.calls.filter((c) => c.url === 'https://maps-api.apple.com/v1/token').length, 2);
});

test('Apple: a filter the service does not know (400) is retried once without the filters', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  let n = 0;
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleSearch: () => {
    n += 1;
    return n === 1 ? new Response('{}', { status: 400 }) : new Response(JSON.stringify({ results: [appleResult('Plain Place', near(0.0001, 0))] }));
  } } });
  assert.equal(out.place.name, 'Plain Place');
  const searches = fetch.calls.filter((c) => c.url.startsWith('https://maps-api.apple.com/v1/search'));
  assert.equal(searches.length, 2);
  assert.ok(!new URL(searches[1].url).searchParams.has('includePoiCategories'));
});

// ---------- falling back, and never leaking ----------
test('if the preferred provider cannot answer, the other one is used; if neither can, the app is told "unavailable"', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const { out } = await call({ lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleToken: () => new Response('no', { status: 401 }) } });
  assert.equal(out.ok, true);
  assert.equal(out.provider, 'google', 'Apple refused, Google answered');
  const both = await call({ lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleToken: () => new Response('no', { status: 401 }), google: () => new Response('x', { status: 403 }) } });
  assert.deepEqual(both.out, { ok: false, reason: 'unavailable', detail: 'apple:token:401,google:search:403' });
  const timedOut = await call({ lat: LAT, lon: LON, provider: 'google' }, { routes: { google: () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); } } });
  assert.equal(timedOut.out.reason, 'unavailable');
  assert.match(timedOut.out.detail, /google:timeout/);
});

test('"nothing food-like nearby" from the preferred provider is an answer: the other provider is NOT asked (no second charge)', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const { out, fetch } = await call({ lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleSearch: () => new Response(JSON.stringify({ results: [] })) } });
  assert.deepEqual(out, { ok: true, provider: 'apple', place: null });
  assert.ok(!fetch.calls.some((c) => c.url.startsWith('https://places.googleapis.com/')));
});

test('no secret, no key text and no provider message ever reaches the answer', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'TEAMSECRET1', APPLE_MAPS_KEY_ID: 'KEYSECRET22', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const leak = new Response('Invalid key google-secret-key-XYZ for team TEAMSECRET1 BEGIN PRIVATE KEY', { status: 403 });
  for (const provider of ['apple', 'google']) {
    const { out } = await call({ lat: LAT, lon: LON, provider }, { env, routes: { appleToken: () => leak.clone(), google: () => leak.clone() } });
    const text = JSON.stringify(out);
    assert.equal(out.reason, 'unavailable', `${provider}: the answer is a plain reason`);
    for (const secret of ['google-secret-key-XYZ', 'TEAMSECRET1', 'KEYSECRET22', 'PRIVATE KEY', 'Invalid key']) assert.ok(!text.includes(secret), `${provider}: ${secret}`);
  }
});

test('a browser from another address gets no permission header', async () => {
  const ok = await call({ lat: LAT, lon: LON }, { headers: { origin: 'https://atewithme.com' } });
  assert.equal(ok.res.headers.get('access-control-allow-origin'), 'https://atewithme.com');
  const evil = await call({ lat: LAT, lon: LON }, { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.res.headers.get('access-control-allow-origin'), null);
  resetCaches();
  const pre = await handleRequest(new Request(`${SUPA}/functions/v1/place-lookup`, { method: 'OPTIONS', headers: { origin: 'https://atewithme.com' } }), { env: makeEnv(), fetch: makeFetch() });
  assert.equal(pre.status, 200);
});

test('distance is measured on the ground (about 11 m for 0.0001 degree of latitude)', () => {
  const d = distanceMeters(LAT, LON, LAT + 0.0001, LON);
  assert.ok(d > 10 && d < 12, String(d));
  assert.equal(Math.round(distanceMeters(LAT, LON, LAT, LON)), 0);
});

test('the normalisers survive junk', () => {
  for (const junk of [null, undefined, {}, { results: 'x' }, { places: [null, 1, {}, { displayName: {} }] }, { results: [null, {}, { name: 'x' }] }]) {
    assert.equal(normalizeApple(junk, LAT, LON), null);
    assert.equal(normalizeGoogle(junk, LAT, LON), null);
  }
});

// ---------- typed search (first outside user's feedback, 2026-12-12: "when I write my address it should fetch from the map") ----------
test('search shape: 3 to 80 plain characters, a position only as a pair, and nothing else', () => {
  assert.equal(shapeProblem({ query: 'Dean street works' }), null);
  assert.equal(shapeProblem({ query: 'Dean street works', lat: LAT, lon: LON, provider: 'apple' }), null);
  for (const bad of [{ query: 'ab' }, { query: '   a  ' }, { query: 'x'.repeat(MAX_QUERY_CHARS + 1) }, { query: 5 }, { query: null }, { query: ['a', 'b', 'c'] },
    { query: 'good one', lat: LAT }, { query: 'good one', lon: LON }, { query: 'good one', lat: 'x', lon: 'y' }, { query: 'good one', lat: 99, lon: 0 },
    { query: 'good one', provider: 'bing' }, { query: 'good one', extra: 1 }, { query: 'line\nbreak' }, { query: 'nul\u0000byte' }]) {
    assert.ok(shapeProblem(bad), `refused: ${JSON.stringify(bad).slice(0, 60)}`);
  }
  assert.equal(searchShapeProblem({ query: 'Dean street works', lat: LAT, lon: LON }), null);
  assert.equal(shapeProblem({ lat: LAT, lon: LON }), null, 'the Here look-up is unchanged');
});

test('a search that is refused is never counted and no provider is asked', async () => {
  const { out, fetch } = await call({ query: 'ab' });
  assert.deepEqual(out, { ok: false, reason: 'bad_request' });
  assert.equal(fetch.calls.length, 0);
});

test('Apple search: signs in, asks for the typed text near the person, returns up to five named places, counts one look-up', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const results = Array.from({ length: 7 }, (_, i) => appleResult(`Dean ${i}`, near(0.001 * (i + 1), 0)));
  results.splice(2, 0, { name: '', coordinate: near(0, 0) }, { name: 'No position' });
  const { out, fetch } = await call({ query: 'Dean street works', lat: LAT, lon: LON, provider: 'apple' }, { env, routes: { appleSearch: () => new Response(JSON.stringify({ results })) } });
  const search = fetch.calls.find((c) => c.url.startsWith('https://maps-api.apple.com/v1/search'));
  const q = new URL(search.url).searchParams;
  assert.equal(q.get('q'), 'Dean street works');
  assert.equal(q.get('searchLocation'), `${LAT},${LON}`);
  assert.equal(q.get('resultTypeFilter'), null, 'any kind of place, not only restaurants: the person may be typing an address');
  assert.equal(search.init.headers.Authorization, 'Bearer apple-access-1');
  assert.equal(out.ok, true); assert.equal(out.provider, 'apple');
  assert.equal(out.places.length, MAX_SEARCH_RESULTS);
  assert.deepEqual(out.places.map((p) => p.name), ['Dean 0', 'Dean 1', 'Dean 2', 'Dean 3', 'Dean 4'], 'junk entries skipped, order kept');
  assert.equal(out.places[0].city, 'Mumbai');
  assert.ok(Number.isFinite(out.places[0].distance_m));
  assert.equal(fetch.calls.filter((c) => c.url.endsWith('/rest/v1/rpc/place_take_slot')).length, 1, 'one search is one look-up');
});

test('Apple search without a position: no searchLocation is sent and no distance is claimed', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const { out, fetch } = await call({ query: 'Dean street works', provider: 'apple' }, { env });
  const q = new URL(fetch.calls.find((c) => c.url.startsWith('https://maps-api.apple.com/v1/search')).url).searchParams;
  assert.equal(q.get('searchLocation'), null);
  assert.equal(out.places[0].distance_m, null);
});

test('Google search: the key in a header, the text and a bias towards the person in the body, five at most', async () => {
  const places = Array.from({ length: 8 }, (_, i) => googlePlace(`Place ${i}`, near(0.001 * i, 0)));
  const { out, fetch } = await call({ query: 'Dean street works', lat: LAT, lon: LON, provider: 'google' }, { routes: { google: () => new Response(JSON.stringify({ places })) } });
  const g = fetch.calls.find((c) => c.url.startsWith('https://places.googleapis.com/'));
  assert.equal(g.url, 'https://places.googleapis.com/v1/places:searchText');
  assert.ok(!g.url.includes('google-secret-key-XYZ') && !g.url.includes('Dean'), 'neither the key nor the typed text is in the address');
  assert.equal(g.init.headers['X-Goog-Api-Key'], 'google-secret-key-XYZ');
  const sent = JSON.parse(g.init.body);
  assert.equal(sent.textQuery, 'Dean street works');
  assert.equal(sent.maxResultCount, MAX_SEARCH_RESULTS);
  assert.deepEqual(sent.locationBias.circle.center, { latitude: LAT, longitude: LON });
  assert.equal(out.places.length, MAX_SEARCH_RESULTS);
  assert.equal(out.places[0].name, 'Place 0');
  assert.equal(out.places[0].cuisine, 'indian');
});

test('a search that matches nothing is an answer (an empty list), not an error, and the other provider is not asked', async () => {
  const k = await appleKey();
  const env = makeEnv({ APPLE_MAPS_TEAM_ID: 'T', APPLE_MAPS_KEY_ID: 'K', APPLE_MAPS_PRIVATE_KEY: k.pem });
  const { out, fetch } = await call({ query: 'zzzzqqq', provider: 'apple' }, { env, routes: { appleSearch: () => new Response(JSON.stringify({ results: [] })) } });
  assert.deepEqual(out, { ok: true, provider: 'apple', places: [] });
  assert.ok(!fetch.calls.some((c) => c.url.startsWith('https://places.googleapis.com/')));
});

test('a search obeys the same allowance and the same failures as the Here look-up', async () => {
  const capped = await call({ query: 'Dean street works', provider: 'google' }, { routes: { slot: () => new Response(JSON.stringify({ ok: false })) } });
  assert.deepEqual(capped.out, { ok: false, reason: 'daily_cap' });
  assert.ok(!capped.fetch.calls.some((c) => c.url.startsWith('https://places.googleapis.com/')), 'nothing is spent over the limit');
  const unchecked = await call({ query: 'Dean street works', provider: 'google' }, { routes: { slot: () => new Response('nope', { status: 500 }) } });
  assert.equal(unchecked.out.reason, 'usage_check_failed');
  const none = await call({ query: 'Dean street works' }, { env: (n) => ({ SUPABASE_URL: SUPA, SUPABASE_ANON_KEY: 'k' })[n] });
  assert.equal(none.out.reason, 'not_configured');
  assert.ok(!none.fetch.calls.some((c) => c.url.endsWith('place_take_slot')), 'unconfigured: nothing counted');
  const down = await call({ query: 'Dean street works', provider: 'google' }, { routes: { google: () => new Response('boom', { status: 503 }) } });
  assert.equal(down.out.reason, 'unavailable');
  assert.ok(!JSON.stringify(down.out).includes('Dean street works'), 'the typed text is never echoed into an error');
  const paused = await call({ query: 'Dean street works' }, { env: makeEnv({ PLACES_ENABLED: 'false' }) });
  assert.equal(paused.out.reason, 'paused');
});

test('the search normalisers survive junk', () => {
  assert.deepEqual(normalizeAppleSearch(null, 1, 2), []);
  assert.deepEqual(normalizeAppleSearch({ results: [null, 3, {}, { name: 'x' }] }, 1, 2), []);
  assert.deepEqual(normalizeGoogleSearch({ places: [null, {}, { displayName: { text: 'x' } }] }, 1, 2), []);
  assert.deepEqual(normalizeGoogleSearch(undefined), []);
});
