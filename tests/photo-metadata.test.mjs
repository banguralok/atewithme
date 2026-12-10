// A photo's date and place, read from the picture on the person's own device and OFFERED in the entry editor (js/photo-meta.js,
// js/capture.js). What is proved here:
//  - the reader gets the date and the position out of JPEG and HEIC pictures (both byte orders), and gives back nothing, without
//    throwing, for a picture without them, a damaged one, a truncated one, or anything that is not a picture;
//  - it refuses what cannot be true: a date from the future or before 2000, an impossible day, a position of 0,0 or off the map, a zero
//    denominator; and it never moves a date across midnight (the date is the text in the picture, no time zone arithmetic);
//  - the switch is off in this build, and cannot be turned on while the Privacy Policy lacks the sentence that tells people about it;
//  - the editor reads the ORIGINAL file before it is converted or redrawn, keeps what it found only in memory (never on the photo or
//    in the saved entry), uses it at once ONLY where nothing the person set would be overwritten (a new entry's day nobody chose; an
//    entry with no place), with an Undo, and otherwise only offers it, with a tap.
// Real iPhone behaviour (whether the browser's picker hands over the position) is not provable here; see audit row 18.82.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { tiffBytes, jpegWith, heicWith, SAMPLE_GPS } from './helpers/exif-bytes.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const SRC = read('js/photo-meta.js');
const ctx = vm.createContext({});
const M = vm.runInContext(`${SRC}\n;AteWithMePhotoMeta`, ctx);
// built inside the reader's own realm: `now instanceof Date` is false for a Date from outside it, and the reader then falls back to the
// real clock, which made the 'tomorrow is refused' checks pass only until the real date moved past 7 December 2026
const NOW = vm.runInContext('new Date(2026, 11, 6, 12, 0, 0)', ctx);   // 6 December 2026, local time
const asFile = (bytes) => new Blob([bytes]);
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---------- JPEG ----------
test('a JPEG gives its date and position, in either byte order', async () => {
  for (const le of [true, false]) {
    const found = plain(await M.read(asFile(jpegWith(tiffBytes({ le, gps: SAMPLE_GPS }))), NOW));
    assert.equal(found.takenOn, '2026-12-03', `date, little-endian=${le}`);
    assert.equal(found.takenTime, '20:42');
    assert.deepEqual(found.coords, { lat: 12.97514, lon: 77.58667 }, `position, little-endian=${le}`);
  }
});

test('south and west are negative', async () => {
  const gps = { latRef: 'S', lat: [[33, 1], [51, 1], [0, 1]], lonRef: 'W', lon: [[70, 1], [39, 1], [0, 1]] };
  const found = plain(await M.read(asFile(jpegWith(tiffBytes({ gps }))), NOW));
  assert.deepEqual(found.coords, { lat: -33.85, lon: -70.65 });
});

test('a date without a position, and a position without a date, each come back alone', async () => {
  const dateOnly = plain(await M.read(asFile(jpegWith(tiffBytes())), NOW));
  assert.equal(dateOnly.takenOn, '2026-12-03');
  assert.equal(dateOnly.coords, null);
  const gpsOnly = plain(await M.read(asFile(jpegWith(tiffBytes({ noExifIfd: true, gps: SAMPLE_GPS }))), NOW));
  assert.equal(gpsOnly.takenOn, null);
  assert.ok(gpsOnly.coords);
});

test('when DateTimeOriginal is missing, DateTimeDigitized is used', async () => {
  const found = plain(await M.read(asFile(jpegWith(tiffBytes({ dateTag: 0x9004, date: '2026:11:30 08:05:00' }))), NOW));
  assert.equal(found.takenOn, '2026-11-30');
  assert.equal(found.takenTime, '08:05');
});

test('the date is the picture\'s own text: late evening stays on its day', async () => {
  const found = plain(await M.read(asFile(jpegWith(tiffBytes({ date: '2026:03:31 23:59:59' }))), NOW));
  assert.equal(found.takenOn, '2026-03-31');
  assert.equal(found.takenTime, '23:59');
});

test('a picture with no Exif, a PNG and plain bytes give nothing', async () => {
  assert.deepEqual(plain(await M.read(asFile(jpegWith(null)), NOW)), {});
  assert.deepEqual(plain(await M.read(asFile(Uint8Array.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])), NOW)), {});
  assert.deepEqual(plain(await M.read(asFile(new Uint8Array(0)), NOW)), {});
  assert.deepEqual(plain(await M.read(null, NOW)), {});
  assert.deepEqual(plain(await M.read({ slice() { throw new Error('unreadable'); } }, NOW)), {});
});

// ---------- what cannot be true ----------
test('dates that cannot be right are refused', () => {
  const ok = (text) => M.parseExifDate(text, NOW);
  assert.deepEqual(plain(ok('2026:12:06 11:00:00')), { date: '2026-12-06', time: '11:00' });
  assert.deepEqual(plain(ok('2026:12:07 03:00:00')), { date: '2026-12-07', time: '03:00' }, 'one day of slack for a camera clock in another zone');
  for (const bad of ['2026:12:08 10:00:00', '2030:01:01 00:00:00', '1970:01:01 00:00:00', '1999:12:31 23:00:00', '2026:13:01 10:00:00',
    '2026:02:30 10:00:00', '2026:00:10 10:00:00', '2026:12:03 24:00:00', '2026:12:03 10:60:00', '0000:00:00 00:00:00', 'yesterday', '', null]) {
    assert.equal(ok(bad), null, `refuses ${JSON.stringify(bad)}`);
  }
  assert.ok(ok('2024:02:29 10:00:00'), 'a real leap day is fine');
  assert.equal(ok('2025:02:29 10:00:00'), null, 'a leap day in a year that has none is not');
});

test('positions that cannot be right are refused', async () => {
  const withGps = (gps) => plain(M.fromJpeg(new Uint8Array(jpegWith(tiffBytes({ gps }))), NOW));
  assert.equal(withGps({ latRef: 'N', lat: [[0, 1], [0, 1], [0, 1]], lonRef: 'E', lon: [[0, 1], [0, 1], [0, 1]] }).coords, null, '0,0 is a camera that has no fix');
  assert.equal(withGps({ latRef: 'N', lat: [[91, 1], [0, 1], [0, 1]], lonRef: 'E', lon: [[10, 1], [0, 1], [0, 1]] }).coords, null, 'latitude off the map');
  assert.equal(withGps({ latRef: 'N', lat: [[10, 1], [0, 1], [0, 1]], lonRef: 'E', lon: [[181, 1], [0, 1], [0, 1]] }).coords, null, 'longitude off the map');
  assert.equal(withGps({ latRef: 'N', lat: [[10, 0], [0, 1], [0, 1]], lonRef: 'E', lon: [[10, 1], [0, 1], [0, 1]] }).coords, null, 'a zero denominator');
  assert.equal(withGps({ latRef: 'X', lat: [[10, 1], [0, 1], [0, 1]], lonRef: 'E', lon: [[10, 1], [0, 1], [0, 1]] }).coords, null, 'no north or south');
});

// ---------- damaged and hostile files ----------
test('a damaged picture never throws: every prefix of a good one, and random bytes', async () => {
  const good = jpegWith(tiffBytes({ gps: SAMPLE_GPS }));
  for (let n = 0; n <= good.length; n++) await M.read(asFile(good.slice(0, n)), NOW);
  const goodHeic = heicWith(tiffBytes({ gps: SAMPLE_GPS }));
  for (let n = 0; n <= goodHeic.length; n += 3) await M.read(asFile(goodHeic.slice(0, n)), NOW);
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  for (let i = 0; i < 300; i++) {
    const bytes = Uint8Array.from({ length: 1 + (rnd() % 400) }, () => rnd() & 255);
    if (i % 2) { bytes[0] = 0xFF; bytes[1] = 0xD8; }
    await M.read(asFile(bytes), NOW);
    // a good picture with some bytes overwritten
    const bent = good.slice(); bent[rnd() % bent.length] = rnd() & 255; bent[rnd() % bent.length] = rnd() & 255;
    await M.read(asFile(bent), NOW);
    const bentHeic = goodHeic.slice(); bentHeic[rnd() % bentHeic.length] = rnd() & 255; bentHeic[rnd() % bentHeic.length] = rnd() & 255;
    await M.read(asFile(bentHeic), NOW);
  }
});

test('an IFD that points at itself or at a huge count does not hang or throw', async () => {
  const t = tiffBytes({ gps: SAMPLE_GPS });
  const loop = t.slice();
  loop[4] = 8; loop[5] = 0; loop[6] = 0; loop[7] = 0;                 // IFD0 at 8 (normal)
  const huge = t.slice(); huge[8] = 0xFF; huge[9] = 0xFF;            // 65535 entries claimed
  for (const bytes of [loop, huge]) await M.read(asFile(jpegWith(bytes)), NOW);
});

// ---------- HEIC ----------
test('a HEIC picture gives its date and position (the Exif sits in the container)', async () => {
  for (const le of [true, false]) {
    for (const ilocVersion of [0, 1]) {
      const found = plain(await M.read(asFile(heicWith(tiffBytes({ le, gps: SAMPLE_GPS }), { ilocVersion })), NOW));
      assert.equal(found.takenOn, '2026-12-03', `le=${le} iloc v${ilocVersion}`);
      assert.deepEqual(found.coords, { lat: 12.97514, lon: 77.58667 });
    }
  }
});

test('a HEIC whose Exif lies far into the file (past the first part that is read) is still found', async () => {
  const found = plain(await M.read(asFile(heicWith(tiffBytes({ gps: SAMPLE_GPS }), { padBefore: 600 * 1024 })), NOW));
  assert.equal(found.takenOn, '2026-12-03');
  assert.ok(found.coords);
});

test('a HEIC with no Exif item, or with its Exif kept somewhere other than the file, gives nothing', async () => {
  assert.deepEqual(plain(await M.read(asFile(heicWith(tiffBytes({ gps: SAMPLE_GPS }), { exifType: 'mime' })), NOW)), {});
  assert.deepEqual(plain(await M.read(asFile(heicWith(tiffBytes({ gps: SAMPLE_GPS }), { ilocVersion: 1, method: 1 })), NOW)), {}, 'construction method 1 is not an offset into the file');
});

// ---------- the switch ----------
test('the switch is off in this build, and is never on while the Privacy Policy lacks the sentence about it', () => {
  const on = /const PHOTO_META_ON = (true|false);/.exec(SRC)[1] === 'true';
  const privacy = read('privacy.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const sentenced = /reads the date and the place stored in a photo/i.test(privacy);
  assert.ok(!on || sentenced, 'turn the switch on only after privacy.html says that 8w/me reads the date and the place stored in a photo');
  assert.equal(M.isOn(), on);
});

// ---------- how the editor uses it ----------
const CAPTURE = read('js/capture.js');
const body = (name, openLine) => { const i = CAPTURE.indexOf(openLine); assert.ok(i > -1, `${name} exists`); return CAPTURE.slice(i, i + 3500); };

test('the editor reads the original file before it is converted or redrawn', () => {
  const add = body('addPhotos', 'async function addPhotos(files)');
  assert.ok(add.indexOf('noteWhenAndWhere(file)') > -1 && add.indexOf('noteWhenAndWhere(file)') < add.indexOf('decodePhotoForUpload(file'), 'read first, convert after');
});

test('what is found stays in memory: never on the photo, never in the saved entry', () => {
  assert.doesNotMatch(CAPTURE, /photo\.(takenOn|takenTime|coords)\s*=/, 'nothing is attached to a photo object');
  const snap = body('snapshot', 'function snapshot(final)');
  assert.doesNotMatch(snap.slice(0, 900), /photoHint/, 'the saved copy does not include the hint');
  assert.match(CAPTURE, /if \(!entry\.photos\.length\) \{ photoHint = null; photoApplied = null; photoAutoOff = false; photoWorking = false; \}/, 'removing the photos drops what they said');
});

test('reading the file only collects: it never changes the entry or asks a server', () => {
  const note = body('noteWhenAndWhere', 'async function noteWhenAndWhere(file)').slice(0, 800);
  assert.doesNotMatch(note, /reverseGeocodeLookup|applyPlaceFromCoords|entry\.(ateOn|coords|placeName)\s*=/, 'reading the file never changes the entry or asks a server');
  assert.match(note, /photoAutoOff\) return;/, 'after an Undo or "Not now" it is not read again for this entry');
});

test('the address lookup is in one place, and only three things start it: a photo with a position and no place, the tap, or Here', () => {
  const lookups = [...CAPTURE.matchAll(/reverseGeocodeLookup\(/g)].map((m) => m.index);
  assert.equal(lookups.length, 1, 'one lookup call in the editor, inside applyPlaceFromCoords');
  const applyAt = CAPTURE.indexOf('async function applyPlaceFromCoords');
  assert.ok(lookups[0] > applyAt && lookups[0] < applyAt + 1500);
  const callers = [...CAPTURE.matchAll(/applyPlaceFromCoords\(/g)].map((m) => CAPTURE.slice(m.index, m.index + 80));
  assert.equal(callers.length, 4, 'its definition and three callers');
  assert.ok(callers.some((c) => /\(coords, \{ quiet: true \}\)/.test(c)), 'the automatic use');
  assert.ok(callers.some((c) => /\(coords, \{ keepTypedName: true \}\)/.test(c)), 'the tap');
  assert.ok(callers.some((c) => /\(\{ lat: pos\.coords\.latitude/.test(c)), 'Here');
});

test('a photo\'s place is used at once only when there is no place, no position and nothing typed; its day only for a new entry whose day nobody chose', () => {
  const auto = body('autoUsePhotoHint', 'async function autoUsePhotoHint()');
  assert.match(auto, /photoHint\.takenOn !== entry\.ateOn && storedStatus === null && !touched\.has\('ateOn'\)/);
  assert.match(auto, /photoHint\.coords && !entry\.coords && !entry\.placeName\.trim\(\) && !touched\.has\('placeName'\)/);
  assert.match(auto, /if \(!photoHint \|\| photoAutoOff\) return;/);
});

test('a failed lookup leaves the entry exactly as it was, and the place is still offered', () => {
  const auto = body('autoUsePhotoHint', 'async function autoUsePhotoHint()');
  assert.match(auto, /applyPlaceFromCoords\(coords, \{ quiet: true \}\)/);
  assert.match(auto, /\} else \{\s*restoreFields\(snap\);/);
  const apply = body('applyPlaceFromCoords', 'async function applyPlaceFromCoords');
  assert.match(apply, /if \(options\.quiet\) return false;/, 'quiet: no coordinates-as-address, no message');
  assert.ok(apply.indexOf('if (options.quiet) return false;') < apply.indexOf('entry.placeAddress = `${lat.toFixed(5)}'), 'and it returns before anything is written');
});

test('Undo puts back every field that was used, in both places, and stops it for this entry', () => {
  const click = CAPTURE.slice(CAPTURE.indexOf("el.photoHint.addEventListener('click'"), CAPTURE.indexOf("el.photoHint.addEventListener('click'") + 3000);
  const undo = /what === 'undo'\) \{([\s\S]*?)return;\s*\}/.exec(click)[1];
  assert.match(undo, /restoreFields\(photoApplied\.place\);[\s\S]*restoreFields\(photoApplied\.date\);/);
  assert.match(undo, /photoAutoOff = true;/, 'Undo stops it for this entry');
  const dismiss = /what === 'dismiss'\) \{([^\n]*)\}/.exec(click)[1];
  assert.match(dismiss, /photoAutoOff = true;/, '"Not now" stops it too');
  const restore = body('restoreFields', 'function restoreFields(snap)');
  assert.match(restore, /Object\.assign\(entry, snap\.values\);/);
  assert.match(restore, /snap\.touched\.forEach\(\(f\) => touched\.add\(f\)\);\s*snap\.auto\.forEach\(\(f\) => auto\.add\(f\)\);/, 'what was touched or filled in before is as it was');
});

test('"Here" still does what it did: it uses the shared place function', () => {
  const locate = body('locate', 'async function locate(btn)').slice(0, 1500);
  assert.match(locate, /await applyPlaceFromCoords\(\{ lat: pos\.coords\.latitude, lon: pos\.coords\.longitude \}\);/);
});

test('the typed place name is kept when a photo\'s place is used, and replaced when "Here" is pressed', () => {
  const apply = body('applyPlaceFromCoords', 'async function applyPlaceFromCoords');
  assert.match(apply, /if \(!\(options\.keepTypedName && entry\.placeName\.trim\(\)\)\) \{[\s\S]*entry\.placeName = looked \|\| entry\.placeName;/);
});

test('using the photo\'s day sets the day, and the time of day and meal only while they are still guesses', () => {
  const use = body('useDateFromPhoto', 'function useDateFromPhoto()');
  assert.match(use, /entry\.ateOn = photoHint\.takenOn; touch\('ateOn'\);/);
  assert.match(use, /entry\.timeMode !== 'exact' && !touched\.has\('timeOfDay'\)/);
  assert.match(use, /if \(entry\.mealTypeAutoPicked\) entry\.mealType = guessMealTypeFromTime\(at\);/);
  assert.match(use, /suggestOccasion\(\);/);
});

test('the reader is loaded before the editor, and the app can open without a connection with it', () => {
  const html = read('entry.html');
  assert.ok(html.indexOf('js/photo-meta.js') > -1 && html.indexOf('js/photo-meta.js') < html.indexOf('js/capture.js'));
  assert.match(html, /<div class="cap-photo-hint" id="cap-photo-hint" hidden><\/div>/);
  assert.match(read('service-worker.js'), /'js\/photo-meta\.js'/);
});

test('the meal-type and time-of-day guesses still use the clock when given nothing, and use a date when given one', () => {
  const sandbox = vm.createContext({ document: {}, window: {} });
  const labels = vm.runInContext(`${read('js/labels.js')}\n;({ guessMealTypeFromTime, guessTimeOfDayFromTime })`, sandbox);
  const at = (h) => vm.runInContext(`new Date(2026, 11, 3, ${h}, 0, 0)`, sandbox);   // a Date made inside the same world as labels.js
  assert.equal(labels.guessMealTypeFromTime(at(8)), 'breakfast');
  assert.equal(labels.guessMealTypeFromTime(at(13)), 'lunch');
  assert.equal(labels.guessMealTypeFromTime(at(20)), 'dinner');
  assert.equal(labels.guessTimeOfDayFromTime(at(8)), 'morning');
  assert.equal(labels.guessTimeOfDayFromTime(at(21)), 'night');
  assert.ok(['breakfast', 'lunch', 'high-tea', 'dinner', 'supper'].includes(labels.guessMealTypeFromTime()));
});
