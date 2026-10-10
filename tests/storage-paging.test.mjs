// "All my entries" must really be all of them. The API returns at most 1,000 rows per
// request and says nothing when it cuts a list short, so js/storage.js fetches the
// journal (and the other lists that must be complete) in pages. These tests run the
// real storage.js against a fake Supabase client that behaves like the real one,
// including the 1,000-row cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const STORAGE_JS = readFileSync(new URL('../js/storage.js', import.meta.url), 'utf8');
const ME = 'user-me';

// ---------- a fake Supabase that behaves like the real API where it matters here ----------
function fakeClient({ tables, maxRows = 1000, onRequest = () => {}, failRequests = [], storage } = {}) {
  const requests = [];
  function builder(table) {
    const filters = [];
    let order = null;
    let limit = null;
    const q = {
      select() { return q; },
      eq(col, val) { filters.push({ op: 'eq', col, val }); return q; },
      neq(col, val) { filters.push({ op: 'neq', col, val }); return q; },
      gt(col, val) { filters.push({ op: 'gt', col, val }); return q; },
      in(col, val) { filters.push({ op: 'in', col, val }); return q; },
      order(col, opts) { order = { col, asc: !(opts && opts.ascending === false) }; return q; },
      limit(n) { limit = n; return q; },
      then(resolve, reject) {
        const n = requests.length + 1;
        requests.push({ table, filters: filters.slice(), order, limit });
        onRequest(n, tables);
        if (failRequests.includes(n)) return Promise.resolve({ data: null, error: { message: `request ${n} failed` } }).then(resolve, reject);
        let rows = (tables[table] || []).filter((r) => filters.every((f) => {
          if (f.op === 'eq') return r[f.col] === f.val;
          if (f.op === 'neq') return r[f.col] !== f.val;
          if (f.op === 'gt') return r[f.col] > f.val;
          if (f.op === 'in') return f.val.includes(r[f.col]);
          return true;
        }));
        if (order) {
          rows = rows.slice().sort((a, b) => (a[order.col] === b[order.col] ? 0 : (a[order.col] > b[order.col] ? 1 : -1) * (order.asc ? 1 : -1)));
        }
        if (limit !== null) rows = rows.slice(0, limit);
        if (rows.length > maxRows) rows = rows.slice(0, maxRows);   // the silent cut-off
        return Promise.resolve({ data: rows.map((r) => ({ ...r })), error: null }).then(resolve, reject);
      },
    };
    return q;
  }
  return {
    requests,
    from: builder,
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    storage: storage || { from() { throw new Error('storage must not be touched in this test'); } },
  };
}

function loadStorage(client) {
  const logs = { warn: [], error: [] };
  const context = vm.createContext({
    supabaseClient: client,
    console: { warn: (...a) => logs.warn.push(a.join(' ')), error: (...a) => logs.error.push(a.join(' ')), log() {} },
    crypto: globalThis.crypto, atob: globalThis.atob, Blob: globalThis.Blob, setTimeout,
  });
  const api = vm.runInContext(`${STORAGE_JS}\n;AteWithMeStorage`, context);
  return { api, logs };
}

// storage.js runs in its own VM context, so its arrays and objects have different prototypes;
// compare them as plain data.
const plain = (x) => JSON.parse(JSON.stringify(x));
const pad = (i) => String(i).padStart(6, '0');
function entryRows(n, owner = ME) {
  // ids sort like the real ones do (a stable order); update times are shuffled so id order and newest order differ
  return Array.from({ length: n }, (_, i) => ({
    id: `e${pad(i)}`, owner_id: owner, food: `Dish ${i}`, status: 'complete',
    created_at: new Date(Date.UTC(2024, 0, 1) + i * 1000).toISOString(),
    updated_at: new Date(Date.UTC(2025, 0, 1) + ((i * 7919) % 100003) * 1000).toISOString(),
    photos: [], videos: [], ingredients_file: null,
  }));
}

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

test('by default the photo links of the whole list are signed in one batch', async () => {
  const rows = entryRows(3).map((r, i) => ({ ...r, photos: [{ path: `u/e/${i}.jpg` }, { path: `u/e/${i}-b.jpg` }] }));
  const batches = [];
  const storage = { from: () => ({ createSignedUrls: async (paths) => { batches.push(paths); return { data: paths.map((p) => ({ path: p, signedUrl: `https://x/${p}` })), error: null }; } }) };
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries();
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
