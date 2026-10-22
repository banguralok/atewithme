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

async function reverseGeocodeLookup(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) throw new Error('geocode failed');
  const key = `${la.toFixed(4)},${lo.toFixed(4)}`;
  if (geocodeCache.has(key)) return geocodeCache.get(key);
  const run = geocodeChain.then(async () => {
    if (geocodeCache.has(key)) return geocodeCache.get(key);
    if (Date.now() < geocodeBlockedUntil) throw new Error('geocode failed');
    const wait = geocodeLastAt + GEOCODE_MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    geocodeLastAt = Date.now();
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${la}&lon=${lo}&extratags=1`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (res.status === 429 || res.status === 403) geocodeBlockedUntil = Date.now() + GEOCODE_BLOCK_MS;
    if (!res.ok) throw new Error('geocode failed');
    const data = await res.json();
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

// Infers place type / maker / cuisine from a reverse-geocode result and the
// user's saved home location (if any). Never guesses "home" from OSM data
// alone — home only comes from proximity to the profile's saved coords.
function inferPlaceContext(geocodeData, coords) {
  const context = { placeType: null, madeBy: null, cuisine: null, isHome: false };

  const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
  if (profile && profile.homeCoords && coords) {
    const dist = distanceMeters(coords.lat, coords.lon, profile.homeCoords.lat, profile.homeCoords.lon);
    if (dist < 150) {
      context.placeType = 'home';
      context.isHome = true;
      return context;
    }
  }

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
