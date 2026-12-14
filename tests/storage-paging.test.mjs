// "All my entries" must really be all of them. The API returns at most 1,000 rows per
// request and says nothing when it cuts a list short, so js/storage.js fetches the
// journal (and the other lists that must be complete) in pages. These tests run the
// real storage.js against a fake Supabase client that behaves like the real one,
// including the 1,000-row cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeClient, loadStorage, plain, pad, entryRows, ME } from './helpers/fake-client.mjs';

// ---------- the journal ----------
for (const n of [0, 1, 499, 500, 501, 999, 1000, 1001, 2500]) {
  test(`listEntries returns all ${n} entries, once each, newest edit first`, async () => {
    const client = fakeClient({ tables: { entries: entryRows(n) } });
    const { api } = loadStorage(client);
    const list = await api.listEntries({ media: false });
    assert.equal(list.length, n);
    assert.equal(new Set(list.map((e) => e.id)).size, n, 'no entry may appear twice');
    for (let i = 1; i < list.length; i += 1) {
      assert.ok(Date.parse(list[i - 1].updatedAt) >= Date.parse(list[i].updatedAt), 'newest edit first');
    }
    assert.equal(client.requests.length, Math.floor(n / 500) + 1, 'one request per page, plus the short page that ends it');
  });
}

test('the 1,000-row cap that used to hide entries no longer does (2,500 entries, API capped at 1,000)', async () => {
  const { api } = loadStorage(fakeClient({ tables: { entries: entryRows(2500) }, maxRows: 1000 }));
  assert.equal((await api.listEntries({ media: false })).length, 2500);
});

test('each page resumes after the last id of the previous one', async () => {
  const client = fakeClient({ tables: { entries: entryRows(1200) } });
  const { api } = loadStorage(client);
  await api.listEntries({ media: false });
  const [p1, p2, p3] = client.requests;
  assert.equal(p1.filters.some((f) => f.op === 'gt'), false);
  assert.deepEqual(p2.filters.find((f) => f.op === 'gt'), { op: 'gt', col: 'id', val: `e${pad(499)}` });
  assert.deepEqual(p3.filters.find((f) => f.op === 'gt'), { op: 'gt', col: 'id', val: `e${pad(999)}` });
  assert.equal(p1.limit, 500);
});

test('entries edited while the journal is loading are neither skipped nor duplicated', async () => {
  const tables = { entries: entryRows(1500) };
  const edited = (id) => { const r = tables.entries.find((e) => e.id === id); r.updated_at = '2030-01-01T00:00:00.000Z'; };
  const client = fakeClient({
    tables,
    onRequest: (n) => { if (n === 2) { edited(`e${pad(10)}`); edited(`e${pad(1400)}`); } },   // one already fetched, one not yet
  });
  const { api } = loadStorage(client);
  const list = await api.listEntries({ media: false });
  assert.equal(list.length, 1500);
  assert.equal(new Set(list.map((e) => e.id)).size, 1500);
});

test('a page that fails once is retried; the journal still comes back whole', async () => {
  const client = fakeClient({ tables: { entries: entryRows(1200) }, failRequests: [2] });
  const { api, logs } = loadStorage(client);
  assert.equal((await api.listEntries({ media: false })).length, 1200);
  assert.equal(logs.error.length, 0);
});

test('a page that keeps failing gives an empty list and a logged error, like a failed load always did', async () => {
  const client = fakeClient({ tables: { entries: entryRows(1200) }, failRequests: [2, 3] });
  const { api, logs } = loadStorage(client);
  assert.deepEqual(plain(await api.listEntries({ media: false })), []);
  assert.equal(logs.error.length, 1);
});

test('a first request that fails gives an empty list', async () => {
  const { api } = loadStorage(fakeClient({ tables: { entries: entryRows(10) }, failRequests: [1, 2] }));
  assert.deepEqual(plain(await api.listEntries({ media: false })), []);
});

test('there is a ceiling of 20,000 entries, and it says so', async () => {
  const { api, logs } = loadStorage(fakeClient({ tables: { entries: entryRows(20300) } }));
  assert.equal((await api.listEntries({ media: false })).length, 20000);
  assert.equal(logs.warn.length, 1);
  assert.match(logs.warn[0], /20000/);
});

// ---------- photos: unchanged behaviour, guarded ----------
test('media:false never asks Storage for signed links', async () => {
  const rows = entryRows(3).map((r) => ({ ...r, photos: [{ path: 'u/e/a.jpg' }] }));
  const { api } = loadStorage(fakeClient({ tables: { entries: rows } }));   // storage throws if touched
  const list = await api.listEntries({ media: false });
  assert.equal(list[0].photos[0].url, null);
});

test("photos: 'all' signs the photo links of the whole list in one batch", async () => {
  const rows = entryRows(3).map((r, i) => ({ ...r, photos: [{ path: `u/e/${i}.jpg` }, { path: `u/e/${i}-b.jpg` }] }));
  const batches = [];
  const storage = { from: () => ({ createSignedUrls: async (paths) => { batches.push(paths); return { data: paths.map((p) => ({ path: p, signedUrl: `https://x/${p}` })), error: null }; } }) };
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'all' });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 6);
  assert.ok(list.every((e) => e.photos.every((p) => p.url && p.url.startsWith('https://x/'))));
});

// ---------- the other lists that must be complete ----------
test('other people\'s entry signatures (duplicate check) come back in full', async () => {
  const sigs = [...entryRows(1300, 'someone-else'), ...entryRows(40, ME).map((r) => ({ ...r, id: `m${r.id}` }))];
  const { api } = loadStorage(fakeClient({ tables: { entry_signatures: sigs } }));
  const out = await api.getOtherEntrySignatures();
  assert.equal(out.length, 1300);
  assert.ok(out.every((r) => r.owner_id === 'someone-else'));
});

test('everything you have shared out is listed in full', async () => {
  const shares = Array.from({ length: 1250 }, (_, i) => ({ id: `s${pad(i)}`, entry_id: `e${i}`, trip_id: null, shared_by: ME, shared_with: `p${i % 7}`, created_at: '2026-01-01T00:00:00Z' }));
  const { api } = loadStorage(fakeClient({ tables: { shares } }));
  const out = await api.listMyShares();
  assert.equal(out.length, 1250);
  assert.deepEqual(plain(out[0]), { entryId: 'e0', tripId: null, userId: 'p0' });
});

test('everything shared with you is listed in full, trip shares left out', async () => {
  const shares = Array.from({ length: 1250 }, (_, i) => ({ id: `s${pad(i)}`, entry_id: i % 10 === 0 ? null : `e${i}`, trip_id: i % 10 === 0 ? `t${i}` : null, shared_by: `p${i % 5}`, shared_with: ME, created_at: '2026-01-01T00:00:00Z' }));
  const { api } = loadStorage(fakeClient({ tables: { shares } }));
  const out = await api.listSharesToMe();
  assert.equal(out.length, 1250 - 125);
  assert.ok(out.every((r) => r.entryId && r.createdAt));
});
