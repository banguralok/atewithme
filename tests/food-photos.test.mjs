// "Find meals in my photos" (Android app). The promise to the person is: the looking happens on the phone, nothing is sent
// anywhere until they choose, and no AI service is involved. These tests keep that promise true, and check the rules that turn
// photos into meals. The native side cannot run here; its code and manifest are checked as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const FOOD_JS = read('js/food-photos.js');
const PAGE_JS = read('js/photo-finds.js');
const PLUGIN = read('android/app/src/main/java/com/alokbangur/atewithme/FoodPhotosPlugin.java');
const MANIFEST = read('android/app/src/main/AndroidManifest.xml');
const SWIFT = read('ios/App/App/FoodPhotosPlugin.swift');
const MAIN = read('android/app/src/main/java/com/alokbangur/atewithme/MainActivity.java');

function load({ storage = {}, window = {}, paused = false } = {}) {
  const ctx = vm.createContext({
    window, localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
    },
    Date, Math, Number, JSON, Array, Uint8Array, atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  });
  // The shipped file is paused (PAUSED = true). Every test but the pause test runs the feature as it behaves when switched on.
  const source = paused ? FOOD_JS : FOOD_JS.replace('const PAUSED = true;', 'const PAUSED = false;');
  assert.ok(paused || source !== FOOD_JS, 'the PAUSED switch must exist so the tests can run the feature switched on');
  vm.runInContext(`${source}\nthis.FP = AteWithMeFoodPhotos;`, ctx);
  return { FP: ctx.FP, storage };
}

const plain = (v) => JSON.parse(JSON.stringify(v));
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);
const MIN = 60 * 1000;
const photo = (id, minutes, extra = {}) => ({ id, takenMs: T0 + minutes * MIN, score: 0.9, label: 'Food', preview: 'data:image/jpeg;base64,AA==', ...extra });

test('photos taken close together are one meal, a long gap starts the next, newest meal first', () => {
  const { FP } = load();
  const meals = FP.groupIntoMeals([photo(1, 0), photo(2, 20), photo(3, 60), photo(4, 400), photo(5, 410)]);
  assert.deepEqual(plain(meals.map((m) => m.photos.map((p) => p.id))), [[4, 5], [1, 2, 3]]);
  assert.equal(meals[0].startMs, T0 + 400 * MIN);
});

test('a meal holds at most five photos, the most an entry can keep', () => {
  const { FP } = load();
  const meals = FP.groupIntoMeals([1, 2, 3, 4, 5, 6, 7].map((i) => photo(i, i)));
  assert.deepEqual(plain(meals.map((m) => m.photos.length)).sort(), [2, 5]);
});

test('photos taken far apart are different meals even when close in time; photos with no place still group by time', () => {
  const { FP } = load();
  const here = { lat: 40.7, lon: -74.0 };
  const farAway = { lat: 40.8, lon: -74.0 };   // about 11 km
  const near = { lat: 40.7005, lon: -74.0 };   // about 55 m
  assert.equal(FP.groupIntoMeals([photo(1, 0, here), photo(2, 10, farAway)]).length, 2);
  assert.equal(FP.groupIntoMeals([photo(1, 0, here), photo(2, 10, near)]).length, 1);
  assert.equal(FP.groupIntoMeals([photo(1, 0, here), photo(2, 10)]).length, 1);
  assert.equal(FP.groupIntoMeals([photo(1, 0), photo(2, 10)]).length, 1);
});

test('a photo with no date is left out, and no photos is no meals', () => {
  const { FP } = load();
  assert.equal(FP.groupIntoMeals([{ id: 1 }, null]).length, 0);
  assert.equal(FP.groupIntoMeals([]).length, 0);
  assert.equal(FP.groupIntoMeals(undefined).length, 0);
});

test('the place of a meal is the first photo that has one, else none', () => {
  const { FP } = load();
  const [g] = FP.groupIntoMeals([photo(1, 0), photo(2, 5, { lat: 1.5, lon: 2.5 })]);
  assert.deepEqual({ ...FP.placeOf(g) }, { lat: 1.5, lon: 2.5 });
  assert.equal(FP.placeOf(FP.groupIntoMeals([photo(3, 0)])[0]), null);
});

test('meal type and time of day are always words the database accepts', () => {
  const { FP } = load();
  const meals = ['breakfast', 'lunch', 'high-tea', 'dinner', 'supper', 'snack', 'light-munching'];
  const times = ['early-morning', 'morning', 'midday', 'afternoon', 'evening', 'night', 'late-night'];
  for (let h = 0; h < 24; h += 1) {
    const d = new Date(2026, 10, 1, h, 30);
    assert.ok(meals.includes(FP.mealTypeFor(d)), `meal at ${h}`);
    assert.ok(times.includes(FP.timeOfDayFor(d)), `time at ${h}`);
  }
  assert.equal(FP.mealTypeFor(new Date(2026, 10, 1, 8, 0)), 'breakfast');
  assert.equal(FP.mealTypeFor(new Date(2026, 10, 1, 19, 0)), 'dinner');
});

test('outside the phone apps nothing is offered', () => {
  assert.equal(load().FP.isSupported(), false);
  assert.equal(load({ window: { Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' } } }).FP.isSupported(), false);
  // a platform with no such plugin must not pretend
  assert.equal(load({ window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'electron' } } }).FP.isSupported(), false);
});

test('inside the iPhone app the feature is offered, and photo ids there are text', () => {
  const ios = { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { FoodPhotos: { scan() {} } } } };
  const { FP } = load({ window: ios });
  assert.equal(FP.isSupported(), true, 'found through Capacitor.Plugins, which is where the iPhone bridge puts it');
  assert.equal(load({ window: { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} } } }).FP.isSupported(), false, 'no plugin, no feature');
  assert.match(FP.settingsHint(), /iPhone Settings app/);
  assert.match(load().FP.settingsHint(), /Android settings/);
  FP.saveState('u9', { ids: ['ABC/L0/001', 5], scannedUpToMs: 1 });
  assert.deepEqual(plain(FP.loadState('u9').ids), ['ABC/L0/001', 5]);
});

test('what was dealt with is kept per person, and broken storage means a fresh start, not an error', () => {
  const { FP, storage } = load();
  assert.deepEqual(plain(FP.loadState('u1')), { ids: [], made: [], scannedUpToMs: 0 });
  FP.saveState('u1', { ids: [1, 2, 3], scannedUpToMs: 99 });
  assert.deepEqual(JSON.parse(storage['atewithme:photo-finds:u1']), { ids: [1, 2, 3], made: [], scannedUpToMs: 99 });
  assert.equal(FP.loadState('u2').ids.length, 0, 'another person on the same phone starts empty');
  storage['atewithme:photo-finds:u3'] = '{not json';
  assert.equal(FP.loadState('u3').ids.length, 0);
});

test('the first look goes back 120 days, a later one starts a day before the last look, and skips what was dealt with', () => {
  const { FP } = load();
  const now = Date.UTC(2026, 10, 3);
  const first = FP.scanOptions({ ids: [7], scannedUpToMs: 0 }, now);
  assert.equal(first.sinceMs, now - 120 * 24 * 3600 * 1000);
  assert.deepEqual([...first.skipIds], [7]);
  const later = FP.scanOptions({ ids: [], scannedUpToMs: now - 3 * 24 * 3600 * 1000 }, now);
  assert.equal(later.sinceMs, now - 4 * 24 * 3600 * 1000);
});

test('the promise: the looking never leaves the phone and uses no AI service', () => {
  // native side: no network classes at all
  assert.doesNotMatch(PLUGIN, /java\.net|HttpURLConnection|okhttp|OkHttp|WebView|loadUrl|FirebaseML|play-services-mlkit|cloud/i);
  assert.match(PLUGIN, /com\.google\.mlkit\.vision\.label/, 'it uses the on-device labeller');
  assert.doesNotMatch(read('android/app/build.gradle'), /play-services-mlkit|firebase|vision-cloud|generativeai/i);
  // page side: no AI call, no direct network call; photos go only through the normal save path, after the person ticks them
  for (const [name, src] of [['js/photo-finds.js', PAGE_JS], ['js/food-photos.js', FOOD_JS]]) {
    assert.doesNotMatch(src, /AteWithMeAI|gemini|functions\.invoke|\bfetch\(|XMLHttpRequest|sendBeacon/i, `${name} makes no network call of its own`);
  }
  assert.match(PAGE_JS, /AteWithMeStorage\.saveEntry/);
  assert.match(PAGE_JS, /getStatus[\s\S]*requestAccess/, 'the page explains first, and only then asks Android');
});

test('the promise holds on the iPhone too: Apple\'s on-device classifier, no network, no AI service', () => {
  assert.doesNotMatch(SWIFT, /URLSession|URLRequest|WKWebView|NWConnection|CFNetwork|Firebase|CoreML.*cloud|gemini/i);
  assert.match(SWIFT, /VNClassifyImageRequest/, 'it uses the on-device classifier');
  assert.match(SWIFT, /isNetworkAccessAllowed = false/, 'looking never reaches out to iCloud');
  assert.match(SWIFT, /jsName = "FoodPhotos"/);
  for (const m of ['getStatus', 'requestAccess', 'cancel', 'scan', 'getPhoto']) assert.match(SWIFT, new RegExp(`name: "${m}"`), `${m} is exposed`);
  assert.match(read('ios/App/App/MainViewController.swift'), /registerPluginInstance\(FoodPhotosPlugin\(\)\)/);
  assert.match(read('ios/App/App/SceneDelegate.swift'), /rootViewController = MainViewController\(\)/, 'the app starts our screen, or the plugin is never registered');
  const plist = read('ios/App/App/Info.plist');
  assert.match(plist, /NSPhotoLibraryUsageDescription/);
  // The photo search never uses the camera, location or contacts. The camera text exists only because the photo picker offers "Take Photo"
  // when a person adds a photo by hand, and App Review needs the words; it must say the camera is used only when the person chooses.
  assert.doesNotMatch(plist, /NSContactsUsageDescription/);
  // 2026-12-12: location text added for the entry editor's Here button only (tests/app-feedback-fixes.test.mjs); the photo search above still never uses it
  assert.match(plist, /NSLocationWhenInUseUsageDescription<\/key>\s*<string>[^<]*only when you tap Here/);
  assert.match(plist, /NSCameraUsageDescription<\/key>\s*<string>[^<]*only when you choose/);
  assert.doesNotMatch(SWIFT, /AVCapture|UIImagePickerController|CLLocationManager|CNContact/, 'the plugin itself never touches the camera, location or contacts');
});

test('the permission is asked for only when the person taps, never on load', () => {
  assert.doesNotMatch(FOOD_JS, /requestAccess\(\)\s*;?\s*\n\s*(?:\}|\))\s*\)?\s*;?\s*$/m);
  const before = PAGE_JS.slice(0, PAGE_JS.indexOf("$('pf-start').addEventListener"));
  assert.doesNotMatch(before.replace(/\/\/.*$/gm, ''), /requestAccess\(/, 'requestAccess is only called inside the button handler');
});

test('the app declares exactly the photo permissions it needs and registers the plugin', () => {
  for (const p of ['READ_MEDIA_IMAGES', 'READ_MEDIA_VISUAL_USER_SELECTED', 'ACCESS_MEDIA_LOCATION']) {
    assert.match(MANIFEST, new RegExp(`android\\.permission\\.${p}"`));
  }
  assert.match(MANIFEST, /READ_EXTERNAL_STORAGE" android:maxSdkVersion="32"/, 'the old storage permission only on old Android');
  assert.doesNotMatch(MANIFEST, /MANAGE_EXTERNAL_STORAGE|WRITE_EXTERNAL_STORAGE|READ_MEDIA_VIDEO|READ_MEDIA_AUDIO|CAMERA|RECORD_AUDIO|ACCESS_BACKGROUND_LOCATION|READ_CONTACTS/);  // coarse and fine location are declared for the Here button only (2026-12-12)
  assert.match(MAIN, /registerPlugin\(FoodPhotosPlugin\.class\);\s*\n\s*super\.onCreate/, 'registered before the bridge starts');
});

test('the journal card and the page are listed for offline use, and the card only appears in the Android app', () => {
  const sw = read('service-worker.js');
  for (const f of ['photo-finds.html', 'js/food-photos.js', 'js/photo-finds.js']) assert.ok(sw.includes(`'${f}'`), `${f} is in the offline list`);
  assert.match(read('entries.html'), /id="photo-finds-card"[^>]*display: none/);
  assert.match(FOOD_JS, /if \(!host \|\| !isSupported\(\) \|\| cardHidden\(\)\) return;/);
});

test('photos with people in them are offered too: the cut-off is 0.3, not 0.6 (iPhone report, 2026-12-12)', () => {
  const { FP } = load();
  assert.equal(FP.limits.MIN_SCORE, 0.3);
  const now = Date.UTC(2026, 11, 12);
  assert.equal(FP.scanOptions({ ids: [], made: [], scannedUpToMs: 0 }, now).minScore, 0.3);
  assert.equal(FP.scanOptions({ ids: [], made: [], scannedUpToMs: 0 }, now, true).minScore, 0.3);
});

test('"Look again at all my photos" re-offers what was left unticked but never what already became a draft', () => {
  const { FP, storage } = load();
  const now = Date.UTC(2026, 11, 12);
  const state = { ids: ['a', 'b', 'c'], made: ['c'], scannedUpToMs: now - 3600 * 1000 };
  const normal = FP.scanOptions(state, now);
  assert.deepEqual([...normal.skipIds], ['a', 'b', 'c'], 'a normal look skips everything dealt with');
  assert.equal(normal.sinceMs, now - 25 * 3600 * 1000);
  const again = FP.scanOptions(state, now, true);
  assert.deepEqual([...again.skipIds], ['c'], 'only the photo that became a draft is skipped');
  assert.equal(again.sinceMs, now - 120 * 24 * 3600 * 1000, 'the whole look-back, not just since the last look');
  FP.saveState('u5', state);
  assert.deepEqual(plain(FP.loadState('u5').made), ['c'], 'which photos became drafts is kept');
  storage['atewithme:photo-finds:u6'] = JSON.stringify({ ids: ['x'], scannedUpToMs: 5 });
  assert.deepEqual(plain(FP.loadState('u6').made), [], 'a record from before this change has no drafts listed and still loads');
});

test('there is always a way forward: the finds page lets the person pick photos themselves, from the phone library picker', () => {
  const page = read('photo-finds.html');
  for (const id of ['pf-manual', 'pf-manual-results', 'pf-everything', 'pf-manual-input']) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /<input type="file" id="pf-manual-input" accept="image\/\*" multiple hidden/);
  assert.ok(page.indexOf('id="pf-manual-input"') > page.indexOf('id="pf-done"'), 'the picker input');
  assert.match(page, /<script src="js\/photo-meta\.js"><\/script>\s*<script src="js\/food-photos\.js"><\/script>/, 'photo dates and places are read before the page script runs');
  assert.match(PAGE_JS, /\$\('pf-manual-input'\)\.addEventListener\('change'/);
  assert.match(PAGE_JS, /FP\.groupPicked\(items\)/, 'photos picked by hand are grouped into meals by the same rules as the scan');
  assert.doesNotMatch(PAGE_JS, /i \+= FP\.limits\.MAX_PER_MEAL/, 'no more cutting picks into blind batches of five');
  assert.match(PAGE_JS, /runScan\(true\)/, 'the whole look again');
  assert.match(PAGE_JS, /everything !== true\) state = \{ \.\.\.state, scannedUpToMs: startedAt \}/, 'a full re-look does not move the last-looked marker');
  assert.match(PAGE_JS, /made: \(state\.made \|\| \[\]\)\.concat\(madeIds\)/, 'drafts are remembered');
  assert.doesNotMatch(PAGE_JS.slice(PAGE_JS.indexOf('choose photos myself')), /FP\.photoFile|FP\.scan\(/, 'the manual route never uses the library scan');
});

test('photos picked by hand group like the scan: one meal is one draft, different days are different drafts, five at most', () => {
  const { FP } = load();
  const pick = (name, minutes, coords = null) => ({ file: name, ms: T0 + minutes * MIN, coords });
  const names = (groups) => plain(groups.map((g) => g.files));
  // three photos of one dinner, picked in any order
  assert.deepEqual(names(FP.groupPicked([pick('c', 30), pick('a', 0), pick('b', 10)])), [['a', 'b', 'c']]);
  // photos from different days (the old code would have put these in one draft)
  const days = FP.groupPicked([pick('mon1', 0), pick('mon2', 15), pick('tue', 24 * 60), pick('wed', 48 * 60)]);
  assert.deepEqual(names(days), [['mon1', 'mon2'], ['tue'], ['wed']], 'oldest meal first');
  assert.equal(days[0].startMs, T0, 'a draft starts at its first photo');
  // lunch and dinner on the same day stay apart
  assert.equal(FP.groupPicked([pick('lunch', 0), pick('dinner', 7 * 60)]).length, 2);
  // more than five photos in one sitting make a second draft
  assert.deepEqual(plain(FP.groupPicked([1, 2, 3, 4, 5, 6, 7].map((i) => pick(`p${i}`, i))).map((g) => g.files.length)), [5, 2]);
  // far apart in place splits even when close in time; the place of a draft is its first photo that has one
  const here = { lat: 40.7, lon: -74.0 };
  const farAway = { lat: 40.8, lon: -74.0 };
  const split = FP.groupPicked([pick('x', 0, here), pick('y', 10, farAway)]);
  assert.equal(split.length, 2);
  assert.deepEqual(plain(FP.groupPicked([pick('p', 0), pick('q', 5, here)])[0].place), here);
  assert.equal(FP.groupPicked([pick('p', 0), pick('q', 5)])[0].place, null, 'no place known, none invented');
  assert.deepEqual(plain(FP.groupPicked([])), []);
  assert.deepEqual(plain(FP.groupPicked(undefined)), []);
});

test('paused: the shipped file offers nothing, even on a phone with the plugin, and the page says so', () => {
  assert.match(FOOD_JS, /const PAUSED = true;/, 'the feature is paused in the shipped code');
  const phone = { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { FoodPhotos: {} } } };
  const { FP } = load({ paused: true, window: phone });
  assert.equal(FP.isPaused(), true);
  assert.equal(FP.isSupported(), false, 'the card on the journal page is not shown and the page does not start');
  assert.equal(load({ window: phone }).FP.isSupported(), true, 'switched on, the same phone is supported (the switch is the only difference)');
  assert.match(PAGE_JS, /FP\.isPaused\(\)[^\n]*pf-paused-text|pf-paused-text[\s\S]{0,80}hidden = false/);
  const page = read('photo-finds.html');
  assert.match(page, /id="pf-paused-text" hidden>[^<]*paused for now/);
  assert.match(page, /id="pf-unsupported-text"/);
});
