// The "Here" button of the entry editor (js/capture.js locate). 2026-12-02: an entry was saved with no place, no address and no
// position, so the lookup had never answered, and the person saw nothing: the failure message went only to a line under the
// writing box, hidden behind the Where sheet. What is proved here: every failure now says what to do and is written next to the sheet's
// own button as well; the wait is 20 seconds, not 10; the lookup asks for the nearest NAMED place (the restaurant), with the ordinary
// address as the fall-back (js/geo.js, tests/geocode-etiquette.test.mjs); and a position with no name is said plainly instead of
// "Location added". The browser's own location permission and a real phone are not something a test can reach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CAPTURE = readFileSync(new URL('../js/capture.js', import.meta.url), 'utf8');
const from = (needle, length = 3200) => { const i = CAPTURE.indexOf(needle); assert.ok(i > -1, `${needle} exists`); return CAPTURE.slice(i, i + length); };
const locate = from('async function locate(btn)');
const failure = from('function geoFailureMessage(err)', 1200);

test('every way the position can fail is said out loud, in words that say what to do', () => {
  assert.match(locate, /\(err\) => \{\s*geoSay\(geoFailureMessage\(err\), 'error'\);/);
  assert.match(locate, /if \(!navigator\.geolocation\) \{ geoSay\(/);
  assert.match(failure, /err\.code === 1[\s\S]*Settings → Privacy & Security → Location Services → Safari Websites/, 'denied on an iPhone: where to switch it on');
  assert.match(failure, /err\.code === 1[\s\S]*site settings/, 'denied elsewhere');
  assert.match(failure, /err\.code === 3[\s\S]*in time/, 'too slow');
  assert.match(failure, /Couldn't find your position/, 'anything else');
  assert.match(failure, /just type the place/, 'and typing is always the way out');
});

test('the message reaches the sheet\'s own status as well as the line under the box, and is kept for the sheet to show', () => {
  const say = from('function geoSay(message, kind)', 500);
  assert.match(say, /lastGeoMessage = message \|\| '';\s*say\(message, kind\);/);
  assert.match(say, /getElementById\('wh-geo-status'\)[\s\S]*status\.textContent = message/);
  const sheet = from("$('wh-geo').addEventListener('click'", 500);
  assert.match(sheet, /entry\.placeName \? `📍 \$\{entry\.placeName\}` : lastGeoMessage/, 'the sheet no longer blanks the message');
});

test('it waits 20 seconds for a position, and the cached position may be a minute old', () => {
  assert.match(locate, /\{ timeout: 20000, maximumAge: 60000 \}/);
});

// the lookup itself: in locate() on this branch's parent, in the shared applyPlaceFromCoords (which "Here" and a photo's place both use) after the merge
const lookupBody = CAPTURE.includes('async function applyPlaceFromCoords') ? from('async function applyPlaceFromCoords', 2200) : locate;

test('the lookup asks for the nearest named place, and a position with no name is not called "Location added"', () => {
  assert.match(lookupBody, /reverseGeocodeLookup\(lat, lon, \{ poi: true \}\)/);
  assert.doesNotMatch(lookupBody, /Location added/);
  assert.match(lookupBody, /if \(entry\.placeName\.trim\(\)\) geoSay\(`📍 \$\{entry\.placeName\}`, 'ok'\);\s*else geoSay\("Found the spot, but the map has no name for it/);
});

test('only the entry editor asks for the named place; the other pages keep their single ordinary request', () => {
  const all = ['entries-list.js', 'patterns.js', 'stats.js', 'photo-finds.js', 'storage.js', 'entry-view.js', 'trips.js', 'wishlist.js', 'ranking.js'];
  for (const f of all) {
    let text = '';
    try { text = readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'); } catch (e) { continue; }
    assert.doesNotMatch(text, /poi:\s*true/, `${f} does not ask for the named place`);
  }
});
