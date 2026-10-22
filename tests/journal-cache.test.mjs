// The journal copy and reused photo links (audit items 2.10, 8.8, 5.6). A page used to download the whole journal every time; now it
// asks the database one small question (public.journal_digest, migration 045) and uses the copy this browser kept when the answer is
// the same. These tests run the real js/storage.js against a fake database and a fake IndexedDB, and check three things:
//   1. it saves the download (a second page asks the question and downloads nothing),
//   2. it never shows an old journal (any change, any other person, any doubt: a fresh download),
//   3. what a page gets is exactly what a download would have given it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeClient, loadStorage, plain, entryRows, ME } from './helpers/fake-client.mjs';
import { fakeIndexedDB } from './helpers/fake-idb.mjs';

const tick = () => new Promise((r) => setTimeout(r, 5));

function hash(str) { let h = 5381; for (let i = 0; i < str.length; i += 1) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return String(h); }
const digestOf = (rows) => ({ n: rows.length, digest: hash(JSON.stringify(rows.slice().sort((a, b) => (a.id < b.id ? -1 : 1)))) });

// A fake database with the digest function, a controllable clock, and the browser pieces the copy lives in.
function setup({ rows = entryRows(30), uid = ME, noRpc = false, rpcError = false, idb = fakeIndexedDB(), session = new Map(), clock = { t: Date.UTC(2026, 9, 21, 12, 0, 0) }, storage } = {}) {
  const tables = { entries: rows };
  const rpcLog = [];
  function page() {   // a fresh copy of the app, as after moving to another page; the browser's storage stays
    const client = fakeClient({ tables, storage });
    client.auth.getSession = async () => ({ data: { session: { user: { id: uid } } } });
    const handlers = [];
    client.auth.onAuthStateChange = (fn) => { handlers.push(fn); };
    if (!noRpc) {
      client.rpc = async (name) => {
        rpcLog.push({ name, requestsBefore: client.requests.length });
        if (rpcError) return { data: null, error: { message: 'function public.journal_digest() does not exist' } };
        return { data: [digestOf(tables.entries)], error: null };
      };
    }
    const sessionStorage = {
      getItem: (k) => (session.has(k) ? session.get(k) : null), setItem: (k, v) => { session.set(k, String(v)); }, removeItem: (k) => { session.delete(k); },
    };
    class FakeDate extends Date { static now() { return clock.t; } }
    const loaded = loadStorage(client, { indexedDB: idb, sessionStorage, structuredClone, Date: FakeDate });
    return { ...loaded, client, signOut: () => handlers.forEach((h) => h('SIGNED_OUT')) };
  }
  return { tables, rpcLog, idb, session, clock, page };
}

const downloads = (client) => client.requests.filter((r) => r.table === 'entries').length;

test('the first page downloads the journal and keeps a copy; the next page downloads nothing', async () => {
  const env = setup({ rows: entryRows(1200) });
  const a = env.page();
  const first = await a.api.listEntries({ media: false });
  assert.equal(first.length, 1200);
  assert.equal(downloads(a.client), 3, 'three pages of 500, 500, 200');
  await tick();
  const b = env.page();
  const second = await b.api.listEntries({ media: false });
  assert.equal(downloads(b.client), 0, 'the copy was used');
  assert.deepEqual(plain(second), plain(first), 'exactly what a download gave');
});

test('the question is asked before anything is downloaded', async () => {
  const env = setup({ rows: entryRows(20) });
  const a = env.page();
  await a.api.listEntries({ media: false });
  assert.deepEqual(env.rpcLog.map((r) => [r.name, r.requestsBefore]), [['journal_digest', 0]]);
});

test('any change to a meal means a fresh download, and the page shows the change', async () => {
  const env = setup({ rows: entryRows(40) });
  await env.page().api.listEntries({ media: false });
  await tick();
  env.tables.entries[7].rating = 4;                 // a column changes without a new "edited" time
  const b = env.page();
  const list = await b.api.listEntries({ media: false });
  assert.equal(downloads(b.client), 1);
  assert.equal(list.find((e) => e.id === env.tables.entries[7].id).rating, 4);
  await tick();
  const c = env.page();
  await c.api.listEntries({ media: false });
  assert.equal(downloads(c.client), 0, 'and the new download became the copy');
});

test('a meal added, removed, or swapped for another is noticed', async () => {
  const env = setup({ rows: entryRows(40) });
  await env.page().api.listEntries({ media: false });
  await tick();
  const extra = { ...entryRows(1)[0], id: 'e-extra', food: 'New dish' };
  env.tables.entries.push(extra);
  let p = env.page(); let list = await p.api.listEntries({ media: false });
  assert.equal(list.length, 41); assert.equal(downloads(p.client), 1);
  await tick();
  env.tables.entries.splice(env.tables.entries.findIndex((e) => e.id === 'e-extra'), 1);
  p = env.page(); list = await p.api.listEntries({ media: false });
  assert.equal(list.length, 40); assert.equal(downloads(p.client), 1);
  await tick();
  // one goes and another, with an OLDER edited time, comes in: the count is the same
  const old = { ...entryRows(1)[0], id: 'e-old', food: 'Old dish', updated_at: '2001-01-01T00:00:00.000Z' };
  env.tables.entries.splice(3, 1, old);
  p = env.page(); list = await p.api.listEntries({ media: false });
  assert.equal(list.length, 40); assert.equal(downloads(p.client), 1, 'a swap is not mistaken for no change');
  assert.ok(list.some((e) => e.id === 'e-old'));
});

test('a change made between the question and the download cannot make an old copy look current', async () => {
  const env = setup({ rows: entryRows(30) });
  const a = env.page();
  const original = a.client.rpc;
  a.client.rpc = async (name) => {        // the answer is given, then a meal changes before the download starts
    const answer = await original(name);
    env.tables.entries[2].rating = 1;
    return answer;
  };
  const list = await a.api.listEntries({ media: false });
  assert.equal(list.find((e) => e.id === env.tables.entries[2].id).rating, 1, 'the page has the newer data');
  await tick();
  const b = env.page();
  await b.api.listEntries({ media: false });
  assert.equal(downloads(b.client), 1, 'the copy was made under the old answer, so it is not trusted');
});

test('a different person is never shown another person\'s copy', async () => {
  const env = setup({ rows: entryRows(20), uid: 'user-a' });
  await env.page().api.listEntries({ media: false });
  await tick();
  const b = setup({ rows: entryRows(20), uid: 'user-b', idb: env.idb, session: env.session, clock: env.clock }).page();
  await b.api.listEntries({ media: false });
  assert.equal(downloads(b.client), 1);
  assert.equal(env.idb.dump().filter(([k]) => k === 'meta').map(([, v]) => v.uid)[0], 'user-b', 'one person\'s copy at a time');
});

test('without the digest function (an older database) or when it fails, every page downloads, as before', async () => {
  for (const flags of [{ noRpc: true }, { rpcError: true }]) {
    const env = setup({ rows: entryRows(25), ...flags });
    const a = env.page(); await a.api.listEntries({ media: false });
    const b = env.page(); const list = await b.api.listEntries({ media: false });
    assert.equal(downloads(a.client), 1); assert.equal(downloads(b.client), 1);
    assert.equal(list.length, 25);
    assert.deepEqual(env.idb.dump(), [], 'no copy is kept on a guess');
  }
});

test('a browser that cannot keep a copy works as before', async () => {
  const noIdb = setup({ rows: entryRows(25), idb: undefined });
  for (const idb of [null, fakeIndexedDB({ failOpen: true }), fakeIndexedDB({ failTransactions: true })]) {
    const env = setup({ rows: entryRows(25), idb });
    const a = env.page(); const list = await a.api.listEntries({ media: false });
    const b = env.page(); await b.api.listEntries({ media: false });
    assert.equal(list.length, 25);
    assert.equal(downloads(b.client), 1);
  }
  assert.ok(noIdb);
});

test('a copy not used for half an hour is dropped', async () => {
  const env = setup({ rows: entryRows(25) });
  await env.page().api.listEntries({ media: false });
  await tick();
  env.clock.t += 29 * 60 * 1000;
  let p = env.page(); await p.api.listEntries({ media: false });
  assert.equal(downloads(p.client), 0, 'still fresh at 29 minutes');
  await tick();
  env.clock.t += 31 * 60 * 1000;
  p = env.page(); await p.api.listEntries({ media: false });
  assert.equal(downloads(p.client), 1, 'gone after 31 minutes without use');
});

test('a copy that does not add up is ignored', async () => {
  const env = setup({ rows: entryRows(25) });
  await env.page().api.listEntries({ media: false });
  await tick();
  // the stored rows are cut short (a half-finished write): the count in the label no longer matches
  const stored = env.idb.dump();
  const short = stored.find(([k]) => k === 'rows')[1].slice(0, 10);
  await new Promise((resolve) => { const o = env.idb.open('atewithme-journal'); o.onsuccess = () => { const tx = o.result.transaction('copies', 'readwrite'); tx.objectStore('copies').put(short, 'rows'); tx.oncomplete = resolve; }; });
  const p = env.page(); const list = await p.api.listEntries({ media: false });
  assert.equal(list.length, 25);
  assert.equal(downloads(p.client), 1);
});

test('signing out removes the copy and the kept photo links', async () => {
  const env = setup({ rows: entryRows(25) });
  const a = env.page();
  await a.api.listEntries({ media: false });
  await tick();
  env.session.set('awm:photo-links', JSON.stringify({ 'x/y.jpg': ['https://u', env.clock.t] }));
  a.signOut();
  await tick(); await tick();
  assert.deepEqual(env.idb.dump(), [], 'the copy is gone');
  assert.equal(env.session.has('awm:photo-links'), false);
  const p = env.page(); await p.api.listEntries({ media: false });
  assert.equal(downloads(p.client), 1);
  await tick();
  await p.api.clearLocalCopies();
  assert.deepEqual(env.idb.dump(), [], 'clearLocalCopies (what the sign-out button calls) does the same');
});

test('two lists asked for at the same moment share one load, and cannot change each other\'s data', async () => {
  const env = setup({ rows: entryRows(60).map((r) => ({ ...r, liked_qualities: ['tasty'] })) });
  const a = env.page();
  const [x, y] = await Promise.all([a.api.listEntries({ media: false }), a.api.listEntries({ media: false })]);
  assert.equal(downloads(a.client), 1, 'one download for both');
  assert.equal(env.rpcLog.length, 1);
  x[0].likedQualities.push('changed by the first page');           // changing a list inside the first page's meal...
  assert.deepEqual(plain(y.find((e) => e.id === x[0].id).likedQualities), ['tasty'], '...must not reach the second page');
  assert.equal(y.length, 60);
});

test('an answer that is not "a count and a fingerprint" is not trusted: the journal is downloaded and no copy is kept', async () => {
  for (const answer of [{ data: [{ digest: 'x' }], error: null }, { data: [{ n: 3 }], error: null }, { data: [], error: null }, { data: null, error: null },
    { data: [{ n: 25, digest: 'x' }], error: { message: 'failed' } }]) {
    const env = setup({ rows: entryRows(25) });
    const a = env.page();
    a.client.rpc = async () => answer;
    await a.api.listEntries({ media: false });
    const b = env.page();
    b.client.rpc = async () => answer;
    await b.api.listEntries({ media: false });
    assert.equal(downloads(b.client), 1, JSON.stringify(answer));
    assert.deepEqual(env.idb.dump(), [], JSON.stringify(answer));
  }
});

test('a change made on this page while a load is under way is not missed by the next ask', async () => {
  const env = setup({ rows: entryRows(40) });
  const a = env.page();
  const from = a.client.from;
  a.client.from = (table) => { const b = from(table); b.delete = () => ({ eq: async () => ({ error: null }) }); return b; };
  const slow = a.api.listEntries({ media: false });          // under way...
  await a.api.deleteEntry('e000001');                         // ...when this page changes something
  const fresh = await a.api.listEntries({ media: false });   // so this one must not join the load that started before
  await slow;
  assert.equal(downloads(a.client), 2, 'the second ask started its own load');
  assert.equal(fresh.length, 40);
});

test('a failed download still gives an empty list and a logged error, and keeps no copy', async () => {
  const env = setup({ rows: entryRows(1200) });
  const a = env.page();
  a.client.requests.length = 0;
  const failing = fakeClient({ tables: { entries: entryRows(1200) }, failRequests: [1, 2] });
  failing.rpc = async () => ({ data: [{ n: 1200, digest: 'd' }], error: null });
  const { api, logs } = loadStorage(failing, { indexedDB: env.idb, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  assert.deepEqual(plain(await api.listEntries({ media: false })), []);
  assert.equal(logs.error.length, 1);
  assert.deepEqual(env.idb.dump(), []);
});

// ---------- photo links ----------
const link = (p, n) => `https://x/sign/${p}?token=${n}`;
function signingStorage() {
  const calls = [];
  return { calls, storage: { from: () => ({
    createSignedUrls: async (paths) => { calls.push(paths.slice()); return { data: paths.map((p) => ({ path: p, signedUrl: link(p, calls.length) })), error: null }; },
    createSignedUrl: async (p) => { calls.push([p]); return { data: { signedUrl: link(p, `s${calls.length}`) }, error: null }; },
  }) } };
}
const photoEntry = (id, ...paths) => ({ ...entryRows(1)[0], id, photos: paths.map((path) => ({ path })) });

test('a photo link asked for on one page is reused on the next, so the browser can reuse the picture', async () => {
  const s = signingStorage();
  const rows = [photoEntry('p1', 'u/p1/a.jpg'), photoEntry('p2', 'u/p2/b.jpg')];
  const env = setup({ rows, storage: s.storage });
  const first = await env.page().api.listEntries({ photos: 'all' });
  const second = await env.page().api.listEntries({ photos: 'all' });
  assert.equal(s.calls.length, 1, 'signed once, for both pages');
  const urlOf = (list, id) => list.find((e) => e.id === id).photos[0].url;
  assert.equal(urlOf(second, 'p1'), urlOf(first, 'p1'), 'the same address, so the same cached picture');
  assert.equal(urlOf(second, 'p2'), urlOf(first, 'p2'));
  assert.ok(urlOf(first, 'p1').startsWith('https://x/sign/u/p1/a.jpg'));
});

test('only links not already held are asked for', async () => {
  const s = signingStorage();
  const env = setup({ rows: [photoEntry('p1', 'u/p1/a.jpg')], storage: s.storage });
  await env.page().api.listEntries({ photos: 'all' });
  env.tables.entries.push(photoEntry('p2', 'u/p2/b.jpg'));
  await env.page().api.listEntries({ photos: 'all' });
  assert.deepEqual(plain(s.calls[1]), ['u/p2/b.jpg']);
});

test('a link is not reused once it is 40 minutes old (it works for 60)', async () => {
  const s = signingStorage();
  const env = setup({ rows: [photoEntry('p1', 'u/p1/a.jpg')], storage: s.storage });
  await env.page().api.listEntries({ photos: 'all' });
  env.clock.t += 39 * 60 * 1000;
  await env.page().api.listEntries({ photos: 'all' });
  assert.equal(s.calls.length, 1);
  env.clock.t += 2 * 60 * 1000;
  await env.page().api.listEntries({ photos: 'all' });
  assert.equal(s.calls.length, 2);
});

test('asking again for a photo ("Try again") replaces what was kept, and a missing file is forgotten', async () => {
  const calls = [];
  let answer = (p) => ({ data: { signedUrl: link(p, 'fresh') }, error: null });
  const storage = { from: () => ({
    createSignedUrls: async (paths) => { calls.push('batch'); return { data: paths.map((p) => ({ path: p, signedUrl: link(p, 'old') })), error: null }; },
    createSignedUrl: async (p) => { calls.push('one'); return answer(p); },
  }) };
  const env = setup({ rows: [photoEntry('p1', 'u/p1/a.jpg')], storage });
  const page = env.page();
  const first = await page.api.listEntries({ photos: 'all' });
  assert.match(first.find((e) => e.id === 'p1').photos[0].url, /token=old/);
  const r = await page.api.refreshPhotoLink('u/p1/a.jpg');
  assert.match(r.url, /token=fresh/);
  const next = await env.page().api.listEntries({ photos: 'all' });
  assert.match(next.find((e) => e.id === 'p1').photos[0].url, /token=fresh/, 'the page after a retry gets the working link');
  answer = () => ({ data: null, error: { message: 'Object not found', statusCode: '404' } });
  assert.deepEqual(plain(await page.api.refreshPhotoLink('u/p1/a.jpg')), { reason: 'missing' });
  await env.page().api.listEntries({ photos: 'all' });
  assert.equal(calls.filter((c) => c === 'batch').length, 2, 'a file that is gone is asked about again, not served from memory');
});

test('without session storage, links are simply asked for each time', async () => {
  const s = signingStorage();
  const client = fakeClient({ tables: { entries: [photoEntry('p1', 'u/p1/a.jpg')] }, storage: s.storage });
  const { api } = loadStorage(client);
  await api.listEntries({ photos: 'all' }); await api.listEntries({ photos: 'all' });
  assert.equal(s.calls.length, 2);
});
