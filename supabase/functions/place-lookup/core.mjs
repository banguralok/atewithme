// The logic of the place look-up, kept apart from index.ts so it can be tested in Node (tests/place-lookup.test.mjs) without
// Deno. index.ts only wires it to Deno.serve, the environment and fetch.
//
// What it is for. The Here button (and the place of a photo) used to ask OpenStreetMap, whose answer for a spot inside a restaurant
// is usually the building or the road, with no name. This function asks Apple Maps (for Apple devices) or Google's Places service
// (for Android and everything else) for the nearest FOOD place within NEARBY_METERS of the position, and answers with its name, its
// address and its city. Both keys stay on the server: Apple's private key signs a short-lived token, Google's key travels in a header.
//
// What it does, in order, for every call (all answers are HTTP 200 with an {ok, ...} envelope, like the AI proxy):
//   1. kill switch: PLACES_ENABLED=false answers "paused" without touching anything;
//   2. size cap and shape: only {lat, lon, provider?} (the Here look-up: the nearest food place) or {query, lat?, lon?, provider?} (a
//      typed "Search maps": up to MAX_SEARCH_RESULTS places) gets through, with a real position or a 3 to 80 character query. A typed
//      search uses the same allowance: one tap is one slot;
//   3. if neither Apple nor Google is set up (no secrets) it says so BEFORE counting anything, and the app falls back to OpenStreetMap;
//   4. the per-person limit: place_take_slot() (migration 066) counts the look-up against the signed-in person, using THEIR token;
//   5. only then the provider call(s), each with a timeout: the preferred one first (the app says apple or google by the device),
//      the other one only if the first could not answer (not when it simply found no food place nearby).
// A provider's own error text is never passed on (it could name the key or the account): the app gets a reason and, for the admin's
// debugging, the provider and an HTTP status number, nothing else.
//
// Secrets (Edge Functions > Secrets), all optional, a provider is used only when all of its secrets are present:
//   APPLE_MAPS_TEAM_ID, APPLE_MAPS_KEY_ID, APPLE_MAPS_PRIVATE_KEY   (the .p8 file's whole text, with or without line breaks)
//   GOOGLE_PLACES_API_KEY                                            (restricted to the Places API (New) in Google Cloud)
//   PLACES_ENABLED          "false" pauses every look-up at once
//   ALLOWED_ORIGINS         extra web addresses allowed to call this function from a browser, comma separated

export const MAX_BODY_BYTES = 2048;
export const NEARBY_METERS = 100;
export const PROVIDER_TIMEOUT_MS = 8000;
const APPLE_API = 'https://maps-api.apple.com';
const GOOGLE_NEARBY = 'https://places.googleapis.com/v1/places:searchNearby';
const GOOGLE_TEXT = 'https://places.googleapis.com/v1/places:searchText';
export const MAX_QUERY_CHARS = 80;
export const MAX_SEARCH_RESULTS = 5;
const APPLE_TOKEN_LIFETIME_S = 25 * 60;       // the signed token we send to Apple; Apple answers with its own access token (30 minutes)
const APPLE_FOOD_CATEGORIES = ['Restaurant', 'Cafe', 'Bakery', 'FoodMarket', 'Brewery', 'Winery', 'Nightlife'];
const GOOGLE_FOOD_TYPES = [
  'restaurant', 'cafe', 'coffee_shop', 'bakery', 'bar', 'pub', 'meal_takeaway', 'meal_delivery', 'fast_food_restaurant',
  'food_court', 'ice_cream_shop', 'dessert_shop', 'candy_store', 'juice_shop', 'tea_house', 'sandwich_shop', 'deli',
];
const GOOGLE_FOOD_TYPES_MINIMAL = ['restaurant', 'cafe', 'bakery', 'bar', 'meal_takeaway'];

// ---------- who may call this from a browser (same rule as the AI proxy) ----------
export const ALLOWED_ORIGINS = [
  'https://atewithme.netlify.app',
  'https://atewithme.com',
  'https://www.atewithme.com',
];
const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/[a-z0-9-]+--atewithme\.netlify\.app$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/,
];

export function originAllowed(origin, extra) {
  if (typeof origin !== 'string' || !origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin))) return true;
  const more = String(extra || '').split(',').map((o) => o.trim()).filter(Boolean);
  return more.includes(origin);
}

export function corsFor(req, env) {
  const headers = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const origin = req.headers.get('origin');
  if (originAllowed(origin, env('ALLOWED_ORIGINS'))) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function jsonResponse(obj, cors) {
  return new Response(JSON.stringify(obj), { status: 200, headers: { ...cors, 'Content-Type': 'application/json' } });
}

export function placesPaused(env) {
  return /^(false|0|off|no)$/i.test((env('PLACES_ENABLED') || '').trim());
}

// null when the body is {lat, lon} (and optionally provider) with a real position, otherwise a short reason.
export function shapeProblem(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return 'the body must be an object';
  if (Object.prototype.hasOwnProperty.call(body, 'query')) return searchShapeProblem(body);
  if (!Object.keys(body).every((k) => ['lat', 'lon', 'provider'].includes(k))) return 'unexpected field';
  const { lat, lon, provider } = body;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return 'lat and lon must be numbers';
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return 'that is not a position on Earth';
  if (provider !== undefined && provider !== 'apple' && provider !== 'google') return 'provider must be apple or google';
  return null;
}

// A typed search: {query, lat?, lon?, provider?}. The position is only to put places near the person first; without it the service
// ranks by its own idea of relevance.
export function searchShapeProblem(body) {
  if (!Object.keys(body).every((k) => ['query', 'lat', 'lon', 'provider'].includes(k))) return 'unexpected field';
  const { query, lat, lon, provider } = body;
  if (typeof query !== 'string') return 'query must be text';
  const q = query.trim();
  if (q.length < 3 || q.length > MAX_QUERY_CHARS) return `query must be 3 to ${MAX_QUERY_CHARS} characters`;
  if (/[\u0000-\u001f\u007f]/.test(q)) return 'query has control characters';
  if ((lat === undefined) !== (lon === undefined)) return 'give both lat and lon, or neither';
  if (lat !== undefined) {
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return 'lat and lon must be numbers';
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return 'that is not a position on Earth';
  }
  if (provider !== undefined && provider !== 'apple' && provider !== 'google') return 'provider must be apple or google';
  return null;
}

export function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const clean = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

// ---------- which providers are set up ----------
export function appleConfigured(env) {
  return !!(clean(env('APPLE_MAPS_TEAM_ID')) && clean(env('APPLE_MAPS_KEY_ID')) && clean(env('APPLE_MAPS_PRIVATE_KEY'), 4000));
}
export function googleConfigured(env) {
  return !!clean(env('GOOGLE_PLACES_API_KEY'));
}
// The providers to try, in order: the one the app asked for, then the other. Only the ones that are set up.
export function providerOrder(preferred, env) {
  const first = preferred === 'apple' ? 'apple' : 'google';
  const second = first === 'apple' ? 'google' : 'apple';
  const ok = { apple: appleConfigured(env), google: googleConfigured(env) };
  return [first, second].filter((p) => ok[p]);
}

// ---------- Apple Maps ----------
const b64url = (bytes) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

export function pemToDer(pem) {
  const text = String(pem || '').replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '').replace(/-----END [A-Z ]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(text);
  const der = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) der[i] = bin.charCodeAt(i);
  return der;
}

// The signed token Apple asks for: ES256, header {alg, kid, typ}, claims {iss: team id, iat, exp}.
export async function appleSignedToken(env, nowSec) {
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(env('APPLE_MAPS_PRIVATE_KEY')), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = { alg: 'ES256', kid: clean(env('APPLE_MAPS_KEY_ID')), typ: 'JWT' };
  const claims = { iss: clean(env('APPLE_MAPS_TEAM_ID')), iat: nowSec, exp: nowSec + APPLE_TOKEN_LIFETIME_S };
  const input = `${b64urlText(JSON.stringify(header))}.${b64urlText(JSON.stringify(claims))}`;
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(input)));
  return `${input}.${b64url(signature)}`;
}

let appleAccess = { token: null, expiresAtMs: 0, keyId: null };
export function resetCaches() { appleAccess = { token: null, expiresAtMs: 0, keyId: null }; }

async function timedFetch(doFetch, url, init) {
  return doFetch(url, { ...init, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
}

// Apple's access token (valid 30 minutes), kept and reused until a minute before it ends. Throws {status} when Apple refuses.
async function appleAccessToken(env, doFetch, nowMs) {
  const keyId = clean(env('APPLE_MAPS_KEY_ID'));
  if (appleAccess.token && appleAccess.keyId === keyId && nowMs < appleAccess.expiresAtMs - 60000) return appleAccess.token;
  const signed = await appleSignedToken(env, Math.floor(nowMs / 1000));
  const res = await timedFetch(doFetch, `${APPLE_API}/v1/token`, { headers: { Authorization: `Bearer ${signed}` } });
  if (!res.ok) throw Object.assign(new Error('apple token'), { status: res.status, stage: 'token' });
  const out = await res.json();
  if (!out || typeof out.accessToken !== 'string') throw Object.assign(new Error('apple token'), { status: 502, stage: 'token' });
  appleAccess = { token: out.accessToken, keyId, expiresAtMs: nowMs + (Number(out.expiresInSeconds) || 1800) * 1000 };
  return appleAccess.token;
}

export function normalizeApple(json, lat, lon) {
  const results = json && Array.isArray(json.results) ? json.results : [];
  let best = null;
  for (const r of results) {
    const c = r && r.coordinate;
    const name = clean(r && r.name);
    if (!name || !c || typeof c.latitude !== 'number' || typeof c.longitude !== 'number') continue;
    if (r.poiCategory && !APPLE_FOOD_CATEGORIES.includes(r.poiCategory)) continue;
    const d = distanceMeters(lat, lon, c.latitude, c.longitude);
    if (d <= NEARBY_METERS && (!best || d < best.d)) best = { r, d };
  }
  if (!best) return null;
  return applePlace(best.r, best.d);
}

function applePlace(r, d) {
  const s = r.structuredAddress || {};
  return {
    name: clean(r.name),
    address: Array.isArray(r.formattedAddressLines) ? clean(r.formattedAddressLines.join(', '), 300) : null,
    street: clean(s.fullThoroughfare || s.thoroughfare),
    area: clean(s.subLocality),
    city: clean(s.locality),
    region: clean(s.administrativeArea),
    country: clean(r.country),
    countryCode: clean(r.countryCode, 8),
    lat: r.coordinate.latitude,
    lon: r.coordinate.longitude,
    distance_m: Number.isFinite(d) ? Math.round(d) : null,
    category: clean(r.poiCategory),
    cuisine: null,
  };
}

// Apple's answer to a typed search: up to MAX_SEARCH_RESULTS named places, nearest first when the person's position is known.
export function normalizeAppleSearch(json, lat, lon) {
  const results = json && Array.isArray(json.results) ? json.results : [];
  const known = Number.isFinite(lat) && Number.isFinite(lon);
  const out = [];
  for (const r of results) {
    const c = r && r.coordinate;
    if (!clean(r && r.name) || !c || typeof c.latitude !== 'number' || typeof c.longitude !== 'number') continue;
    out.push(applePlace(r, known ? distanceMeters(lat, lon, c.latitude, c.longitude) : NaN));
    if (out.length >= MAX_SEARCH_RESULTS) break;
  }
  return out;
}

async function appleSearch(env, doFetch, query, lat, lon, nowMs) {
  const token = await appleAccessToken(env, doFetch, nowMs);
  const params = new URLSearchParams({ q: query, lang: 'en-US' });
  if (Number.isFinite(lat) && Number.isFinite(lon)) params.set('searchLocation', `${lat},${lon}`);
  const res = await timedFetch(doFetch, `${APPLE_API}/v1/search?${params}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) appleAccess = { token: null, expiresAtMs: 0, keyId: null };
  if (!res.ok) throw Object.assign(new Error('apple search'), { status: res.status, stage: 'search' });
  return normalizeAppleSearch(await res.json(), lat, lon);
}

async function appleLookup(env, doFetch, lat, lon, nowMs) {
  const token = await appleAccessToken(env, doFetch, nowMs);
  const dLat = 0.0015;
  const dLon = 0.0015 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const region = [lat + dLat, lon + dLon, lat - dLat, lon - dLon].map((n) => n.toFixed(6)).join(',');   // north, east, south, west
  const ask = async (extra) => {
    const params = new URLSearchParams({ q: 'restaurant', searchLocation: `${lat},${lon}`, searchRegion: region, lang: 'en-US', ...extra });
    return timedFetch(doFetch, `${APPLE_API}/v1/search?${params}`, { headers: { Authorization: `Bearer ${token}` } });
  };
  let res = await ask({ resultTypeFilter: 'Poi', includePoiCategories: APPLE_FOOD_CATEGORIES.join(',') });
  if (res.status === 400) res = await ask({});   // a filter this version of the service does not know: ask the plain way
  if (res.status === 401) appleAccess = { token: null, expiresAtMs: 0, keyId: null };   // the access token was refused: sign a new one next time
  if (!res.ok) throw Object.assign(new Error('apple search'), { status: res.status, stage: 'search' });
  return normalizeApple(await res.json(), lat, lon);
}

// ---------- Google Places (New) ----------
const GOOGLE_CUISINE = {
  indian_restaurant: 'indian', chinese_restaurant: 'chinese', thai_restaurant: 'thai', mexican_restaurant: 'mexican',
  japanese_restaurant: 'japanese', sushi_restaurant: 'japanese', ramen_restaurant: 'japanese', italian_restaurant: 'italian',
  pizza_restaurant: 'pizza', mediterranean_restaurant: 'mediterranean', greek_restaurant: 'mediterranean',
  lebanese_restaurant: 'mediterranean', american_restaurant: 'american', hamburger_restaurant: 'american',
};

function component(list, type) {
  const found = Array.isArray(list) ? list.find((c) => c && Array.isArray(c.types) && c.types.includes(type)) : null;
  return found || null;
}

export function normalizeGoogle(json, lat, lon) {
  const places = json && Array.isArray(json.places) ? json.places : [];
  let best = null;
  for (const p of places) {
    const loc = p && p.location;
    const name = clean(p && p.displayName && p.displayName.text);
    if (!name || !loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') continue;
    const d = distanceMeters(lat, lon, loc.latitude, loc.longitude);
    if (d <= NEARBY_METERS && (!best || d < best.d)) best = { p, d };
  }
  if (!best) return null;
  return googlePlace(best.p, best.d);
}

function googlePlace(p, d) {
  const comps = p.addressComponents;
  const country = component(comps, 'country');
  const route = component(comps, 'route');
  const number = component(comps, 'street_number');
  const types = Array.isArray(p.types) ? p.types : [];
  const cuisineType = [p.primaryType, ...types].find((t) => GOOGLE_CUISINE[t]);
  return {
    name: clean(p.displayName.text),
    address: clean(p.formattedAddress, 300),
    street: clean([number && number.longText, route && route.longText].filter(Boolean).join(' ')),
    area: clean((component(comps, 'sublocality_level_1') || component(comps, 'sublocality') || {}).longText),
    city: clean((component(comps, 'locality') || component(comps, 'postal_town') || component(comps, 'administrative_area_level_2') || {}).longText),
    region: clean((component(comps, 'administrative_area_level_1') || {}).longText),
    country: clean(country && country.longText),
    countryCode: clean(country && country.shortText, 8),
    lat: p.location.latitude,
    lon: p.location.longitude,
    distance_m: Number.isFinite(d) ? Math.round(d) : null,
    category: clean(p.primaryType) || clean(types[0]),
    cuisine: cuisineType ? GOOGLE_CUISINE[cuisineType] : null,
  };
}

export function normalizeGoogleSearch(json, lat, lon) {
  const places = json && Array.isArray(json.places) ? json.places : [];
  const known = Number.isFinite(lat) && Number.isFinite(lon);
  const out = [];
  for (const p of places) {
    const loc = p && p.location;
    if (!clean(p && p.displayName && p.displayName.text) || !loc || typeof loc.latitude !== 'number' || typeof loc.longitude !== 'number') continue;
    out.push(googlePlace(p, known ? distanceMeters(lat, lon, loc.latitude, loc.longitude) : NaN));
    if (out.length >= MAX_SEARCH_RESULTS) break;
  }
  return out;
}

async function googleSearch(env, doFetch, query, lat, lon) {
  const key = clean(env('GOOGLE_PLACES_API_KEY'));
  const body = { textQuery: query, maxResultCount: MAX_SEARCH_RESULTS, languageCode: 'en' };
  if (Number.isFinite(lat) && Number.isFinite(lon)) body.locationBias = { circle: { center: { latitude: lat, longitude: lon }, radius: 20000 } };
  const res = await timedFetch(doFetch, GOOGLE_TEXT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,   // in a header, never in the address
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.primaryType,places.types,places.addressComponents',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Object.assign(new Error('google search'), { status: res.status, stage: 'search' });
  return normalizeGoogleSearch(await res.json(), lat, lon);
}

async function googleLookup(env, doFetch, lat, lon) {
  const key = clean(env('GOOGLE_PLACES_API_KEY'));
  const ask = (includedTypes) => timedFetch(doFetch, GOOGLE_NEARBY, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': key,   // in a header, never in the address (an address ends up in logs; a header does not)
      'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.primaryType,places.types,places.addressComponents',
    },
    body: JSON.stringify({
      includedTypes,
      maxResultCount: 10,
      rankPreference: 'DISTANCE',
      languageCode: 'en',
      locationRestriction: { circle: { center: { latitude: lat, longitude: lon }, radius: NEARBY_METERS } },
    }),
  });
  let res = await ask(GOOGLE_FOOD_TYPES);
  if (res.status === 400) res = await ask(GOOGLE_FOOD_TYPES_MINIMAL);   // a type this version of the service does not know: ask with the plain ones
  if (!res.ok) throw Object.assign(new Error('google nearby'), { status: res.status, stage: 'search' });
  return normalizeGoogle(await res.json(), lat, lon);
}

// ---------- the person's allowance (migration 066) ----------
async function takeSlot(req, env, doFetch) {
  const auth = req.headers.get('authorization');
  const url = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY') || req.headers.get('apikey');
  if (!auth || !url || !anon) return { error: true };
  try {
    const res = await doFetch(`${url}/rest/v1/rpc/place_take_slot`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { error: true };
    const out = await res.json();
    return out && typeof out.ok === 'boolean' ? out : { error: true };
  } catch (_e) {
    return { error: true };
  }
}

async function readSmallBody(req) {
  if (!req.body) return { text: '' };
  const reader = req.body.getReader();
  const chunks = [];
  let bytes = 0;
  let tooLarge = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > MAX_BODY_BYTES) { tooLarge = true; chunks.length = 0; } else if (!tooLarge) { chunks.push(value); }
      if (bytes > 1024 * 1024) { await reader.cancel(); break; }
    }
  } catch (_e) {
    return { failed: true };
  }
  if (tooLarge) return { tooLarge: true };
  const all = new Uint8Array(bytes);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return { text: new TextDecoder().decode(all) };
}

export async function handleRequest(req, { env, fetch: doFetch, now = () => Date.now() }) {
  const cors = corsFor(req, env);
  const reply = (obj) => jsonResponse(obj, cors);

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (placesPaused(env)) return reply({ ok: false, reason: 'paused' });

  const upload = await readSmallBody(req);
  if (upload.failed || upload.tooLarge) return reply({ ok: false, reason: 'bad_request' });
  let body;
  try { body = JSON.parse(upload.text); } catch (_e) { return reply({ ok: false, reason: 'bad_request' }); }
  if (shapeProblem(body)) return reply({ ok: false, reason: 'bad_request' });

  const order = providerOrder(body.provider, env);
  if (!order.length) return reply({ ok: false, reason: 'not_configured' });   // nothing is counted, nothing is sent anywhere

  const slot = await takeSlot(req, env, doFetch);
  if (slot.error) return reply({ ok: false, reason: 'usage_check_failed' });
  if (!slot.ok) return reply({ ok: false, reason: 'daily_cap' });

  const failures = [];
  const searching = typeof body.query === 'string';
  const query = searching ? body.query.trim() : '';
  for (const provider of order) {
    try {
      if (searching) {
        const places = provider === 'apple'
          ? await appleSearch(env, doFetch, query, body.lat, body.lon, now())
          : await googleSearch(env, doFetch, query, body.lat, body.lon);
        return reply({ ok: true, provider, places });   // an empty list is an answer too: nothing matched
      }
      const place = provider === 'apple'
        ? await appleLookup(env, doFetch, body.lat, body.lon, now())
        : await googleLookup(env, doFetch, body.lat, body.lon);
      return reply({ ok: true, provider, place });   // place is null when there is no food place within NEARBY_METERS
    } catch (e) {
      failures.push(`${provider}:${e && e.stage ? `${e.stage}:` : ''}${e && Number.isFinite(e.status) ? e.status : (e && e.name === 'TimeoutError' ? 'timeout' : 'error')}`);
    }
  }
  return reply({ ok: false, reason: 'unavailable', detail: failures.join(',') });
}
