// The audit, as a test. Every page that loads the journal says how much media it needs, and a
// page that loads no links must never read one. If someone adds a page, changes a mode, or
// starts showing a photo where none is loaded, this fails and says which page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const JS_DIR = new URL('../js/', import.meta.url);
const files = readdirSync(JS_DIR).filter((f) => f.endsWith('.js') && f !== 'storage.js');
const source = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, JS_DIR), 'utf8')]));

// What each page needs. Changing a mode is a decision: change it here on purpose.
const EXPECTED = {
  'ask.js': ['none', 'none'],
  'capture.js': ['none'],
  'dedupe.js': ['none', 'none', 'none', 'none'],
  'entries-list.js': ['cover'],   // any entry can appear on the page (filters, paging, "on this day")
  'patterns.js': ['none'],
  'ranking.js': ['cover'],        // a thumbnail for every ranked entry
  'recommend.js': ['none'],
  'search.js': ['none'],
  'stats.js': ['none'],
  'trip-view.js': ['none'],
  'trips.js': ['none'],           // three covers per trip, linked with attachCovers
  'wishlist.js': ['none'],
  'year-review.js': ['none'],     // six covers, linked with attachCovers
};

function modesIn(text) {
  const out = [];
  for (const m of text.matchAll(/listEntries\(([^)]*)\)/g)) {
    const arg = m[1].trim();
    const mode = /photos:\s*'(none|cover|all)'/.exec(arg);
    out.push(mode ? mode[1] : `UNSPECIFIED(${arg || 'no options'})`);
  }
  return out;
}

test('every page that loads the journal says what media it needs', () => {
  const found = {};
  for (const [file, text] of Object.entries(source)) {
    const modes = modesIn(text);
    if (modes.length) found[file] = modes;
  }
  assert.deepEqual(found, EXPECTED);
});

test('a page that loads no links never reads a photo link unless it links its covers first', () => {
  for (const [file, modes] of Object.entries(EXPECTED)) {
    if (!modes.includes('none')) continue;
    if (file === 'capture.js') continue;   // its own test below
    const text = source[file];
    const readsLink = /photos\[\d\]\.(thumbU|u)rl|photo\.(thumbU|u)rl|\bp\.(thumbU|u)rl\b|\.videos?\b[^;\n]*\.url|ingredientsFile\.url/.test(text);
    if (readsLink) assert.match(text, /attachCovers\(/, `${file} reads a photo link but never calls attachCovers`);
  }
});

test('pages that load only covers read nothing but the first photo', () => {
  for (const [file, modes] of Object.entries(EXPECTED)) {
    if (!modes.includes('cover')) continue;
    const text = source[file];
    assert.doesNotMatch(text, /photos\[(?!0\])/, `${file} reads a photo other than the cover`);
    assert.doesNotMatch(text, /\.videos?\b[^;\n]*\.url|ingredientsFile\.url/, `${file} reads a video or file link`);
  }
});

test('everything that draws covers for the trip and year share cards links them first', () => {
  assert.match(source['trip-view.js'], /attachCovers\([^)]*\)[\s\S]{0,200}shareTrip\(/);
  assert.match(source['year-review.js'], /attachCovers\([^)]*\)[\s\S]{0,200}renderPage\(/);
});

test('the trip page links the covers of its own entries before it draws their cards', () => {
  const text = source['trip-view.js'];
  assert.match(text, /attachCovers\(tripEntries\(\)\)[\s\S]{0,200}renderTripEntries\(\)/);
  assert.match(text, /class="entry-media"/, 'each card has a picture area');
  // An entry with no photo shows the same "No Photo" placeholder as every other list
  // (entries-list.js), not a made-up picture and not its own special shortcut into editing
  // (that used to point straight at entry.html#media -- a different treatment from every
  // other list in the app, which this test now guards against drifting back to).
  assert.match(text, /entry-plate[^`]*No Photo/, 'no photo: the same entry-plate "No Photo" placeholder entries-list.js uses');
  assert.doesNotMatch(text, /entry-media-add|#media"/, 'no special "straight into editing" shortcut -- the card opens the entry, same as every other list');
  assert.match(text, /trip-photo-nudge/, 'a short encouragement when some meals have no photo');
});

test('the entry page loads its one entry with every link (it shows all the media)', () => {
  assert.doesNotMatch(source['entry-view.js'], /listEntries\(/);
  assert.match(source['entry-view.js'], /getEntry\(/);
});

test('nothing downloads the whole people directory; only the connection list and named people are read', () => {
  // Since migration 034 the directory holds only the person and their connections, so "the whole
  // directory" is the person's own connections and no one else. It is read in two places: the owner's
  // "share with..." panel and the wishlist's "who recommended" suggestions. There is no search of strangers.
  assert.deepEqual(Object.entries(source).filter(([, text]) => /\blistDirectory\(/.test(text)).map(([file]) => file), []);
  assert.deepEqual(Object.entries(source).filter(([, text]) => /\bsearchDirectory\(/.test(text)).map(([file]) => file), []);
  const readers = Object.entries(source)
    .filter(([, text]) => /\blistConnections\(/.test(text))
    .map(([file]) => file)
    .sort();
  assert.deepEqual(readers, ['entry-view.js', 'wishlist.js']);   // (storage.js itself is not in this list)
});

test('the capture screen shows links only for the entry being edited, never for the list', () => {
  const text = source['capture.js'];
  // The entry on screen is loaded whole (every link) ...
  assert.match(text, /AteWithMeStorage\.getEntry\(/);
  // ... and the list it also loads (recent places, history) is used for text only.
  const listLines = text.split('\n').filter((line) => /\ballEntries\b/.test(line));
  assert.ok(listLines.length > 0);
  listLines.forEach((line) => {
    const withoutTheCall = line.replace(/listEntries\([^)]*\)/g, '');   // its option says "photos: 'none'"
    assert.doesNotMatch(withoutTheCall, /photos|videos|ingredientsFile|\.url\b/, line.trim());
  });
});

test('small covers show the thumbnail (falling back to the original); share cards ask for the original', () => {
  // every place that draws a card-sized cover
  for (const file of ['entries-list.js', 'occasions.js', 'ranking.js', 'trips.js', 'trip-view.js', 'year-review.js']) {
    assert.match(source[file], /thumbUrl \|\| /, `${file} should draw thumbUrl, falling back to url`);
    assert.doesNotMatch(source[file].replace(/\(?[\w.\[\]]*thumbUrl \|\| [\w.\[\]]*\.url\)?/g, ''), /(photos\[0\]|photo|\bp)\.url\b/, `${file} still reads a bare .url for a cover`);
  }
  // the share cards draw the full photo, so they link originals first
  assert.match(source['trip-view.js'], /attachCovers\([\s\S]{0,160}?\{ original: true \}\)[\s\S]{0,200}shareTrip\(/);
  assert.match(source['year-review.js'], /attachCovers\([\s\S]{0,160}?\{ original: true \}\)[\s\S]{0,200}shareYear\(/);
  // the entry page and share-card.js read the original (`url`) and never the thumbnail
  assert.doesNotMatch(source['entry-view.js'], /thumbUrl/);
  assert.doesNotMatch(source['share-card.js'], /thumbUrl/);
});
