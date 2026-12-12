const RESTAURANT_PLACE_KINDS = [
  'restaurant', 'cafe', 'fast_food', 'bar', 'pub',
  'food_court', 'biergarten', 'ice_cream', 'canteen',
];

const OSM_CUISINE_TO_ATEWITHME = {
  indian: 'indian-restaurant',
  street_food: 'street-food',
  italian: 'italian',
  pizza: 'italian',
  chinese: 'chinese',
  thai: 'thai',
  mexican: 'mexican',
  japanese: 'japanese',
  sushi: 'japanese',
  mediterranean: 'mediterranean',
  american: 'american',
  burger: 'american',
};

// OpenStreetMap's free lookup service (Nominatim) has a usage policy: no more than one request a second, results
// kept rather than asked for again, and no hammering after it says no. This is the only place the app calls it,
// so the rules live here: calls go one at a time at least GEOCODE_MIN_GAP_MS apart (even across two pages' worth of
// requests), a place already looked up (to about 10 metres) is answered from memory, and after a "too many requests"
// or "blocked" answer the app stops asking for GEOCODE_BLOCK_MS. A failure is a plain "geocode failed", as before,
// and the callers already carry on without a place name.
const GEOCODE_MIN_GAP_MS = 1100;
const GEOCODE_BLOCK_MS = 10 * 60 * 1000;
const GEOCODE_CACHE_MAX = 200;
const geocodeCache = new Map();
let geocodeChain = Promise.resolve();
let geocodeLastAt = 0;
let geocodeBlockedUntil = 0;

// One request to the lookup service. `layer` is null for the ordinary street-address answer, or 'poi' for the nearest named
// place (a restaurant, cafe, shop): the ordinary answer for a spot inside a restaurant is usually the building or the road,
// with no name, while the 'poi' layer names the restaurant (checked 2026-12-06 at a well-known deli: building vs. its name).
// Every request goes through the same one-at-a-time, 1.1-second, stop-when-refused rules.
async function nominatimReverse(la, lo, layer) {
  if (Date.now() < geocodeBlockedUntil) throw new Error('geocode failed');
  const wait = geocodeLastAt + GEOCODE_MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  geocodeLastAt = Date.now();
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${la}&lon=${lo}&extratags=1${layer ? `&layer=${layer}` : ''}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (res.status === 429 || res.status === 403) geocodeBlockedUntil = Date.now() + GEOCODE_BLOCK_MS;
  if (!res.ok) throw new Error('geocode failed');
  return res.json();
}

// ---------- naming the place with Apple Maps or Google Maps (owner's request 2026-12-06) ----------
// OpenStreetMap's free service answers "the building" or "the road" for a spot inside a restaurant, and has few restaurant names in many
// places. So the entry editor asks our own server function `place-lookup` first. It holds the keys (they never reach this page) and asks
// Apple Maps for people on Apple devices (iPhone, iPad, Mac) and Google's Places service for everyone else (Android and the rest), for
// the nearest FOOD place within 100 metres. What comes back is one of:
//   ok          a named place, with its address and city (made to look like a Nominatim answer, so the code that reads it is unchanged)
//   none        the service looked and there is no food place there: the plain street address from OpenStreetMap is used, without
//               naming some nearby shop
//   cap         this person has used today's place look-ups (migration 066): they are told, and nothing else is asked
//   unavailable the function is not set up, paused, down or too slow: OpenStreetMap is used exactly as before
const PLACE_LOOKUP_TIMEOUT_MS = 20000;

function placeProviderForDevice() {
  const ua = (typeof navigator !== 'undefined' && navigator && navigator.userAgent) || '';
  return /iPhone|iPad|iPod|Macintosh/.test(ua) ? 'apple' : 'google';   // an iPad that asks for the desktop site says "Macintosh"
}

async function lookupPlaceFromServer(lat, lon) {
  if (typeof supabaseClient === 'undefined' || !supabaseClient || !supabaseClient.functions) return { status: 'unavailable' };
  try {
    const asked = supabaseClient.functions.invoke('place-lookup', { body: { lat, lon, provider: placeProviderForDevice() } });
    let timer;
    const tooSlow = new Promise((resolve) => { timer = setTimeout(() => resolve({ error: new Error('too slow') }), PLACE_LOOKUP_TIMEOUT_MS); });
    const { data, error } = await Promise.race([asked, tooSlow]);
    clearTimeout(timer);
    if (error || !data) return { status: 'unavailable' };
    if (data.ok) return data.place && data.place.name ? { status: 'ok', place: data.place, provider: data.provider } : { status: 'none' };
    if (data.reason === 'daily_cap') return { status: 'cap' };
    return { status: 'unavailable' };
  } catch (e) {
    return { status: 'unavailable' };
  }
}

// A typed search (the Where sheet's "Search maps"): up to five places that match the words, nearest first when the position is known.
// One search counts as one look-up against the same per-person allowance as the Here button. Never throws.
//   ok          { places: [...], provider }  (the list can be empty: nothing matched)
//   cap         today's look-ups are used up
//   unavailable the function is not set up, paused, down, too slow, or the text is not a search
async function searchPlacesFromServer(query, near) {
  const text = String(query || '').trim();
  if (text.length < 3 || text.length > 80) return { status: 'unavailable' };
  if (typeof supabaseClient === 'undefined' || !supabaseClient || !supabaseClient.functions) return { status: 'unavailable' };
  try {
    const body = { query: text, provider: placeProviderForDevice() };
    if (near && Number.isFinite(near.lat) && Number.isFinite(near.lon) && Math.abs(near.lat) <= 90 && Math.abs(near.lon) <= 180) { body.lat = near.lat; body.lon = near.lon; }
    const asked = supabaseClient.functions.invoke('place-lookup', { body });
    let timer;
    const tooSlow = new Promise((resolve) => { timer = setTimeout(() => resolve({ error: new Error('too slow') }), PLACE_LOOKUP_TIMEOUT_MS); });
    const { data, error } = await Promise.race([asked, tooSlow]);
    clearTimeout(timer);
    if (error || !data) return { status: 'unavailable' };
    if (data.ok && Array.isArray(data.places)) return { status: 'ok', places: data.places.filter((p) => p && p.name), provider: data.provider };
    if (data.reason === 'daily_cap') return { status: 'cap' };
    return { status: 'unavailable' };
  } catch (e) {
    return { status: 'unavailable' };
  }
}

// A named place from the function, in the shape of a Nominatim answer, so placeNameFromGeocode, shortAddressFromGeocode, cityFromGeocode,
// countryFromGeocode and inferPlaceContext read it as they always did. The place is a food place (that is all the function looks for),
// so `type` is 'restaurant': the entry gets the restaurant type and "made by a restaurant", and a cuisine when the service knows one.
function geocodeShapeFromPlace(place, provider) {
  const p = place || {};
  const address = {};
  if (p.street) address.road = p.street;
  if (p.area) address.suburb = p.area;
  if (p.city) address.city = p.city;
  if (p.region) address.state = p.region;
  if (p.country) address.country = p.country;
  return {
    name: p.name || null,
    display_name: [p.name, p.address].filter(Boolean).join(', '),
    type: 'restaurant',
    address,
    extratags: p.cuisine ? { cuisine: p.cuisine } : {},
    lat: p.lat,
    lon: p.lon,
    source: provider || null,
  };
}

// `options.poi`: ask for the nearest named place first (the entry editor does, to name the restaurant), and fall back to the
// ordinary street address when there is none. Anyone else (the pages that only group meals by city) leaves it out and makes
// the same single request as before.
async function reverseGeocodeLookup(lat, lon, options) {
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) throw new Error('geocode failed');
  const wantPoi = !!(options && options.poi);
  const key = `${la.toFixed(4)},${lo.toFixed(4)}${wantPoi ? ':poi' : ''}`;
  if (geocodeCache.has(key)) return geocodeCache.get(key);
  const run = geocodeChain.then(async () => {
    if (geocodeCache.has(key)) return geocodeCache.get(key);
    let data = null;
    let noFoodPlace = false;
    if (wantPoi) {
      const looked = await lookupPlaceFromServer(la, lo);
      if (looked.status === 'ok') data = geocodeShapeFromPlace(looked.place, looked.provider);
      else if (looked.status === 'cap') throw Object.assign(new Error('place look-ups used up'), { code: 'PLACE_CAP' });
      else if (looked.status === 'none') noFoodPlace = true;
    }
    if (wantPoi && !data && !noFoodPlace) {
      try {
        const named = await nominatimReverse(la, lo, 'poi');
        if (named && !named.error && named.name) data = named;
      } catch (err) { /* no named place, or the service said no: the ordinary answer below decides */ }
    }
    if (!data) data = await nominatimReverse(la, lo, null);
    if (geocodeCache.size >= GEOCODE_CACHE_MAX) geocodeCache.delete(geocodeCache.keys().next().value);
    geocodeCache.set(key, data);
    return data;
  });
  geocodeChain = run.catch(() => {});
  return run;
}

function placeNameFromGeocode(data) {
  return (data.name) || (data.address && (data.address.amenity || data.address.shop)) || null;
}

function shortAddressFromGeocode(data) {
  const a = data.address || {};
  const parts = [a.road, a.suburb || a.city || a.town || a.village, a.state].filter(Boolean);
  return parts.length ? parts.join(', ') : data.display_name || '';
}

// Nominatim names the same thing four different ways depending on how built-up
// the area is, so try them in order of how specific they are. Used by the
// patterns page to group meals by place without re-parsing a free-text address.
function cityFromGeocode(data) {
  const a = (data && data.address) || {};
  return a.city || a.town || a.village || a.municipality || a.suburb || a.county || null;
}

function countryFromGeocode(data) {
  const a = (data && data.address) || {};
  return a.country || null;
}

// Best-effort fallback for entries logged before city/country were captured.
// shortAddressFromGeocode() writes "road, locality, state", so the middle
// piece is usually the town. A guess, and treated as one: anything this can't
// work out simply doesn't appear in the place breakdown.
function cityFromSavedAddress(address) {
  if (!address) return null;
  const parts = String(address).split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) return parts[parts.length - 2] || null;
  if (parts.length === 2) return parts[1] || null;
  return null;
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Infers place type / maker / cuisine from a reverse-geocode result. The app keeps no home
// address, so it never guesses "home": a person picks "Home" as the place type themselves.
function inferPlaceContext(geocodeData, coords) {
  const context = { placeType: null, madeBy: null, cuisine: null };

  const address = geocodeData.address || {};
  const kind = address.amenity || geocodeData.type;
  if (RESTAURANT_PLACE_KINDS.includes(kind)) {
    context.placeType = 'restaurant';
    context.madeBy = 'chef-restaurant';
    const cuisineTag = geocodeData.extratags && geocodeData.extratags.cuisine;
    if (cuisineTag) {
      const firstTag = cuisineTag.split(';')[0].trim().toLowerCase();
      context.cuisine = OSM_CUISINE_TO_ATEWITHME[firstTag] || null;
    }
  }
  return context;
}
