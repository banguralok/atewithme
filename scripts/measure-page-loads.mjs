// What does each page cost to open, before and after a data-loading change?
//
//   node scripts/measure-page-loads.mjs                       # live (multiuser-edition) vs this working tree
//   node scripts/measure-page-loads.mjs --before <file.js>    # compare against another storage.js
//   node scripts/measure-page-loads.mjs --json out.json       # also write the numbers
//
// It runs the REAL js/storage.js (both versions) against a counting fake of the Supabase API,
// replays the storage calls each page makes when it opens (read from the page scripts, see
// PAGES below), and counts requests, rows, bytes and signed links. It also checks that the
// pictures each page would draw are exactly the same before and after: an optimisation that
// changes what the user sees is a bug.
//
// Network time is not simulated: it grows with these counts, but a number made up here would
// look more exact than it is.
import vm from 'node:vm';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const ROOT = new URL('../', import.meta.url);
const AFTER_SRC = readFileSync(new URL('js/storage.js', ROOT), 'utf8');
const BEFORE_SRC = flag('--before')
  ? readFileSync(flag('--before'), 'utf8')
  : execFileSync('git', ['show', 'multiuser-edition:js/storage.js'], { cwd: ROOT.pathname, encoding: 'utf8' });

const ME = 'me';

// ---------- data: journals of three sizes ----------
function rng(seed) { let s = seed; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; }
const pad = (i) => String(i).padStart(6, '0');
const TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'x'.repeat(230) + '.' + 'y'.repeat(43);   // a signed link carries a ~300 character token

function journal({ entries, photoShare, avgPhotos, videoShare, fileShare, sharedIn, owners, people, trips, mediaYear, thumbShare = 0 }) {
  const rand = rng(entries * 31 + 7);
  const ownerIds = Array.from({ length: owners }, (_, i) => `owner${pad(i)}`);
  const rows = [];
  for (let i = 0; i < entries; i += 1) {
    const mine = i >= sharedIn;
    const id = `e${pad(i)}`;
    const owner = mine ? ME : ownerIds[i % owners];
    const nPhotos = rand() < photoShare ? Math.max(1, Math.round(avgPhotos + (rand() - 0.5) * 2)) : 0;
    const day = new Date(Date.UTC(mediaYear, 11, 31) - i * 86400000 * (365 / Math.max(entries, 365)) * 1.0);
    rows.push({
      id, owner_id: owner, status: 'complete', food: `Dish number ${i} with a name`, meal_type: 'dinner', cuisine: 'italian',
      ate_on: day.toISOString().slice(0, 10), time_mode: 'fuzzy', time_of_day: 'evening', place_name: `Place ${i % 40}`,
      place_address: `${i % 90} Some Street, Some City, Some Country`, place_type: 'restaurant', place_source: 'typed',
      coords: null, companion_types: ['friends'], companion_family_ids: [], companion_names: 'Sam, Priya', made_by: 'restaurant',
      reason: 'craving', ingredients_text: 'tomato, basil, cheese, olive oil', liked_qualities: ['taste', 'texture'],
      rating: 1 + (i % 5), would_eat_again: 'yes', personal_rank: null, reflection: 'It was really good and worth going back for, the sauce especially.',
      drinks: 'water', city: 'Some City', country: 'Some Country', food_source: 'restaurant', ai_parsed: false,
      trip_id: mine && trips && i % 9 === 0 ? `t${(i / 9 | 0) % trips}` : null,
      created_at: day.toISOString(), updated_at: new Date(day.getTime() + 3600000).toISOString(),
      photos: Array.from({ length: nPhotos }, (_, k) => ({ path: `${owner}/${id}/${k}-photo.jpg`, width: 1600, height: 1200, size: 270000, caption: null, ...(rand() < thumbShare ? { thumbPath: `${owner}/${id}/${k}-thumb.jpg` } : {}) })),
      videos: rand() < videoShare ? [{ kind: 'file', path: `${owner}/${id}/clip.mp4`, name: 'clip.mp4', type: 'video/mp4', size: 4000000 }] : [],
      ingredients_file: rand() < fileShare ? { path: `${owner}/${id}/menu.pdf`, name: 'menu.pdf', type: 'application/pdf', size: 90000 } : null,
    });
  }
  const directory = [
    ...ownerIds.map((id, i) => ({ id, name: `Owner ${i}`, avatar: null })),
    ...Array.from({ length: Math.max(0, people - owners) }, (_, i) => ({ id: `person${pad(i)}`, name: `Person ${i}`, avatar: '🍜' })),
  ];
  const tripRows = Array.from({ length: trips }, (_, i) => ({ id: `t${i}`, name: `Trip ${i}` }));
  return { rows, directory, trips: tripRows, ownerIds };
}

const SCENARIOS = {
  'Today (the biggest real journal: 11 entries, 22 people)': journal({ entries: 11, photoShare: 0.3, avgPhotos: 2, videoShare: 0, fileShare: 0, sharedIn: 3, owners: 3, people: 22, trips: 1, mediaYear: 2026 }),
  'A year in (300 entries, 300 people)': journal({ entries: 300, photoShare: 0.35, avgPhotos: 2.2, videoShare: 0.04, fileShare: 0.03, sharedIn: 40, owners: 12, people: 300, trips: 6, mediaYear: 2026 }),
  'Heavy logger (1,500 entries, 2,000 people)': journal({ entries: 1500, photoShare: 0.4, avgPhotos: 2.5, videoShare: 0.08, fileShare: 0.05, sharedIn: 150, owners: 30, people: 2000, trips: 12, mediaYear: 2026 }),
  'Heavy logger, photos uploaded with thumbnails': journal({ entries: 1500, photoShare: 0.4, avgPhotos: 2.5, videoShare: 0.08, fileShare: 0.05, sharedIn: 150, owners: 30, people: 2000, trips: 12, mediaYear: 2026, thumbShare: 1 }),
};

// ---------- a counting fake of the Supabase API ----------
function countingClient(data) {
  const m = { requests: 0, entryRows: 0, entryBytes: 0, dirRows: 0, dirBytes: 0, signRequests: 0, links: 0, linkBytes: 0 };
  const tables = { entries: data.rows, profile_directory: data.directory, trips: data.trips };
  function builder(table) {
    const filters = []; let order = null; let limit = null; let single = false;
    const q = {
      select() { return q; },
      eq(col, val) { filters.push((r) => r[col] === val); return q; },
      neq(col, val) { filters.push((r) => r[col] !== val); return q; },
      gt(col, val) { filters.push((r) => r[col] > val); return q; },
      in(col, val) { filters.push((r) => val.includes(r[col])); return q; },
      order(col, o) { order = { col, asc: !(o && o.ascending === false) }; return q; },
      limit(n) { limit = n; return q; },
      single() { single = true; return q; },
      then(resolve, reject) {
        let rows = (tables[table] || []).filter((r) => filters.every((f) => f(r)));
        if (order) rows = rows.slice().sort((a, b) => (a[order.col] === b[order.col] ? 0 : (a[order.col] > b[order.col] ? 1 : -1) * (order.asc ? 1 : -1)));
        if (limit !== null) rows = rows.slice(0, limit);
        rows = rows.slice(0, 1000);   // the API's silent cap
        const bytes = JSON.stringify(rows).length;
        m.requests += 1;
        if (table === 'profile_directory') { m.dirRows += rows.length; m.dirBytes += bytes; } else { m.entryRows += rows.length; m.entryBytes += bytes; }
        if (single) return Promise.resolve(rows[0] ? { data: { ...rows[0] }, error: null } : { data: null, error: { message: 'no rows' } }).then(resolve, reject);
        return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(resolve, reject);
      },
    };
    return q;
  }
  const sign = (p) => `https://project.supabase.co/storage/v1/object/sign/photos/${p}?token=${TOKEN}`;
  const client = {
    from: builder,
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    storage: { from: () => ({
      createSignedUrls: async (paths) => {
        const out = paths.map((p) => ({ path: p, signedUrl: sign(p), error: null }));
        m.signRequests += 1; m.links += paths.length; m.linkBytes += JSON.stringify(out).length;
        return { data: out, error: null };
      },
      createSignedUrl: async (p) => { m.signRequests += 1; m.links += 1; m.linkBytes += sign(p).length; return { data: { signedUrl: sign(p) }, error: null }; },
    }) },
  };
  return { client, m };
}

function load(src, client) {
  const context = vm.createContext({ supabaseClient: client, console: { warn() {}, error() {}, log() {} }, crypto: globalThis.crypto, atob: globalThis.atob, Blob: globalThis.Blob, setTimeout });
  return vm.runInContext(`${src}\n;AteWithMeStorage`, context);
}

// ---------- the pages: what each one does when it opens ----------
// Each page's `after` function makes the storage calls the page script makes today and returns the
// picture links it would draw (`drawn`) and the names it would show (`names`); the same function is
// run against the live storage.js and this branch's. (`before` functions are kept for history only:
// they model the pages as they were before B-1.) Source lines are given so the model can be
// checked against the code.
const owners = (list, myId) => [...new Set(list.map((e) => e.ownerId).filter((id) => id && id !== myId))];
const first = (e) => e.photos && e.photos[0];
const cu = (p) => p && (p.thumbUrl || p.url);   // the small-card picture: thumbnail, else original
// The names a page shows are the owners' names, however it fetched them.
const ownerNames = (list, dir) => owners(list, ME).map((id) => [id, (dir.find((p) => p.id === id) || {}).name]).sort();

const PAGES = [
  { page: 'Entries list', src: 'entries-list.js:228-236',
    before: async (api) => { const dir = await api.listDirectory(); const list = await api.listEntries(); return { drawn: list.map((e) => first(e) && cu(first(e))).filter(Boolean), firstScreen: list.slice(0, 20).map((e) => first(e) && cu(first(e))).filter(Boolean), names: ownerNames(list, dir) }; },
    after: async (api) => { const list = await api.listEntries({ photos: 'cover' }); const dir = await api.getDirectoryEntries(owners(list, ME)); return { drawn: list.map((e) => first(e) && cu(first(e))).filter(Boolean), firstScreen: list.slice(0, 20).map((e) => first(e) && cu(first(e))).filter(Boolean), names: ownerNames(list, dir) }; } },
  { page: 'Ranking', src: 'ranking.js:131',
    before: async (api) => ({ drawn: (await api.listEntries()).map((e) => first(e) && cu(first(e))).filter(Boolean) }),
    after: async (api) => ({ drawn: (await api.listEntries({ photos: 'cover' })).map((e) => first(e) && cu(first(e))).filter(Boolean) }) },
  { page: 'Trips', src: 'trips.js:48-75',
    before: async (api) => { const list = (await api.listEntries()).filter((e) => e.ownerId === ME); return { drawn: tripCovers(list).flat().map((p) => p.thumbUrl || p.url) }; },
    after: async (api) => { const list = (await api.listEntries({ photos: 'none' })).filter((e) => e.ownerId === ME); await api.attachCovers(tripCoverEntries(list)); return { drawn: tripCovers(list).flat().map((p) => p.thumbUrl || p.url) }; } },
  { page: 'Year review', src: 'year-review.js:285-300',
    before: async (api) => { const list = (await api.listEntries()).filter((e) => e.ownerId === ME); return { drawn: yearCovers(list).map((e) => cu(first(e))) }; },
    after: async (api) => { const list = (await api.listEntries({ photos: 'none' })).filter((e) => e.ownerId === ME); await api.attachCovers(yearCovers(list)); return { drawn: yearCovers(list).map((e) => cu(first(e))) }; } },
  { page: 'Stats', src: 'stats.js:143 (already text-only)',
    before: async (api) => { await api.listEntries({ media: false }); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Ask (opening it)', src: 'ask.js:131-139',
    before: async (api) => { const [list, dir] = await Promise.all([api.listEntries(), api.listDirectory()]); return { drawn: [], names: ownerNames(list, dir) }; },
    after: async (api) => { const list = await api.listEntries({ photos: 'none' }); const dir = await api.getDirectoryEntries(owners(list, ME)); return { drawn: [], names: ownerNames(list, dir) }; } },
  { page: 'Ask (each question sent)', src: 'ask.js:176',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Patterns', src: 'patterns.js:623',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Recommend', src: 'recommend.js:43',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Wishlist', src: 'wishlist.js:224 (people suggestions still use the directory)',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Log a meal (capture)', src: 'capture.js:196',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Trip page', src: 'trip-view.js:122-124',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { const list = (await api.listEntries({ photos: 'none' })).filter((e) => e.ownerId === ME); const t = tripsOf(list)[0]; const inTrip = list.filter((e) => e.tripId === t); await api.attachCovers(inTrip); return { drawn: inTrip.filter((e) => first(e)).map((e) => cu(first(e))) }; } },
  { page: 'Trip share card (tap Share)', src: 'trip-view.js:139-150',
    before: async (api) => { const list = (await api.listEntries()).filter((e) => e.ownerId === ME); return { drawn: shareCovers(list).map((e) => first(e).url) }; },
    after: async (api) => { const list = (await api.listEntries({ photos: 'none' })).filter((e) => e.ownerId === ME); await api.attachCovers(shareCovers(list), { original: true }); return { drawn: shareCovers(list).map((e) => first(e).url) }; } },
  { page: 'Header search (first use, any page)', src: 'search.js:33',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'Duplicate check (each use)', src: 'dedupe.js:16',
    before: async (api) => { await api.listEntries(); return { drawn: [] }; },
    after: async (api) => { await api.listEntries({ photos: 'none' }); return { drawn: [] }; } },
  { page: 'One entry, you own it', src: 'entry-view.js:249-256 (unchanged)',
    before: async (api, d) => { const e = await api.getEntry(d.rows.find((r) => r.owner_id === ME && r.photos.length)?.id || d.rows[d.rows.length - 1].id); const dir = await api.listDirectory(); return { drawn: e.photos.map((p) => p.url), names: dir.map((p) => p.id) }; },
    after: async (api, d) => { const e = await api.getEntry(d.rows.find((r) => r.owner_id === ME && r.photos.length)?.id || d.rows[d.rows.length - 1].id); const dir = await api.listDirectory(); return { drawn: e.photos.map((p) => p.url), names: dir.map((p) => p.id) }; } },
  { page: 'One entry, shared with you', src: 'entry-view.js:249-256',
    before: async (api, d) => { const e = await api.getEntry(d.rows[0].id); const dir = await api.listDirectory(); return { drawn: e.photos.map((p) => p.url), names: (dir.find((p) => p.id === e.ownerId) || {}).name }; },
    after: async (api, d) => { const e = await api.getEntry(d.rows[0].id); const dir = await api.getDirectoryEntries([e.ownerId]); return { drawn: e.photos.map((p) => p.url), names: (dir.find((p) => p.id === e.ownerId) || {}).name }; } },
];

// What the pages draw (copied from the page code, so the parity check compares like with like):
function tripCoverEntries(list) { return tripsOf(list).flatMap((t) => list.filter((e) => e.tripId === t).filter((e) => first(e)).slice(0, 3)); }   // trips.js: three covers per trip
function tripCovers(list) { return tripsOf(list).map((t) => list.filter((e) => e.tripId === t).filter((e) => first(e)).slice(0, 3).map((e) => first(e))); }
function tripsOf(list) { return [...new Set(list.map((e) => e.tripId).filter(Boolean))].sort(); }
function yearCovers(list) { return list.filter((e) => String(e.ateOn).startsWith('2026') && e.status === 'complete').filter((e) => first(e)).slice(0, 6); }   // year-review.js: six covers
function shareCovers(list) { return list.filter((e) => e.tripId === tripsOf(list)[0]).filter((e) => first(e)).slice(0, 4); }   // the card draws four

// ---------- image bytes: what the pictures a page draws weigh ----------
// An original is what the upload left (photo.size, about 270 KB here); a thumbnail is about 40 KB.
const THUMB_BYTES = 40000;
const pathOf = (url) => { const m = /\/sign\/photos\/(.*?)\?token/.exec(url || ''); return m ? m[1] : null; };
const normalise = (urls) => (urls || []).map((u) => String(u).replace(/\?token=.*$/, '').replace(/-(thumb|photo)\.jpg$/, ''));
function imageBytes(data, urls) {
  const sizes = new Map();
  data.rows.forEach((r) => r.photos.forEach((p) => { sizes.set(p.path, p.size); if (p.thumbPath) sizes.set(p.thumbPath, THUMB_BYTES); }));
  return (urls || []).reduce((n, u) => n + (sizes.get(pathOf(u)) || 0), 0);
}

// ---------- run ----------
async function measure(src, run, data) {
  const { client, m } = countingClient(data);
  const api = load(src, client);
  const out = await run(api, data);
  return { m, out };
}

const results = [];
for (const [scenario, data] of Object.entries(SCENARIOS)) {
  for (const p of PAGES) {
    // Since B-1 the live code and this branch make the same page calls; what differs is storage.js.
    const before = await measure(BEFORE_SRC, p.after, data);
    const after = await measure(AFTER_SRC, p.after, data);
    const same = p.intended ? true : JSON.stringify(normalise(before.out.drawn)) === JSON.stringify(normalise(after.out.drawn)) && JSON.stringify(before.out.names) === JSON.stringify(after.out.names);
    const imgBefore = imageBytes(data, before.out.firstScreen || before.out.drawn);
    const imgAfter = imageBytes(data, after.out.firstScreen || after.out.drawn);
    results.push({ scenario, page: p.page, src: p.src, before: before.m, after: after.m, drawn: p.intended ? after.out.drawn.length : before.out.drawn.length, same, intended: p.intended || null, imageBytes: { before: imgBefore, after: imgAfter } });
  }
}

const kb = (b) => (b / 1024).toFixed(b < 10240 ? 1 : 0);
for (const scenario of Object.keys(SCENARIOS)) {
  const d = SCENARIOS[scenario];
  const withPhotos = d.rows.filter((r) => r.photos.length).length;
  const files = d.rows.reduce((n, r) => n + r.photos.length + r.videos.length + (r.ingredients_file ? 1 : 0), 0);
  console.log(`\n=== ${scenario}: ${d.rows.length} entries visible, ${withPhotos} with photos, ${files} media files, ${d.directory.length} people in the directory`);
  const rowsKB = results.find((x) => x.scenario === scenario).before.entryBytes;
  console.log(`    (the journal itself, ${kb(rowsKB)} KB of rows, is downloaded the same way before and after)`);
  console.log('page'.padEnd(36) + 'links signed'.padStart(18) + 'signing KB'.padStart(18) + 'people rows'.padStart(16) + 'pictures drawn'.padStart(16) + 'image MB'.padStart(14) + '  same?');
  for (const r of results.filter((x) => x.scenario === scenario)) {
    console.log(
      r.page.padEnd(36) +
      `${r.before.links} → ${r.after.links}`.padStart(18) +
      `${kb(r.before.linkBytes)} → ${kb(r.after.linkBytes)}`.padStart(18) +
      `${r.before.dirRows} → ${r.after.dirRows}`.padStart(16) +
      String(r.drawn).padStart(16) + `${(r.imageBytes.before / 1e6).toFixed(1)} → ${(r.imageBytes.after / 1e6).toFixed(1)}`.padStart(14) + (r.intended ? `  new: ${r.intended}` : (r.same ? '  same' : '  DIFFERENT')));
  }
}
const different = results.filter((r) => !r.same);
const intended = [...new Set(results.filter((r) => r.intended).map((r) => `${r.page}: ${r.intended}`))];
console.log(different.length ? `\n${different.length} page(s) would draw something different: ${different.map((r) => r.scenario + ' / ' + r.page).join('; ')}` : '\nEvery page draws exactly the same pictures and names before and after' + (intended.length ? `, except the announced change${intended.length > 1 ? 's' : ''}: ${intended.join('; ')}.` : '.'));
if (flag('--json')) writeFileSync(flag('--json'), JSON.stringify(results, null, 2));
process.exit(different.length ? 1 : 0);
