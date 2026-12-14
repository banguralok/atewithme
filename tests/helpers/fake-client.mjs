// A fake Supabase client that behaves like the real API where the storage tests care
// (row cap, filters, ordering, signed links), and a loader that runs the real js/storage.js
// against it. Shared by the storage tests.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

// STORAGE_JS_PATH points the tests at another copy of storage.js (to check that they fail on an old one).
export const STORAGE_JS = readFileSync(process.env.STORAGE_JS_PATH || new URL('../../js/storage.js', import.meta.url), 'utf8');
export const ME = 'user-me';
const WRITE_RETRY_JS = readFileSync(new URL('../../js/write-retry.js', import.meta.url), 'utf8');

// ---------- a fake Supabase that behaves like the real API where it matters here ----------
// SQL LIKE as the database reads it: % is any run of characters, _ is any one character, and a
// backslash makes the next character literal. Case-insensitive, like ILIKE.
function likeToRegExp(pattern) {
  let re = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    const lit = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (c === '\\' && i + 1 < pattern.length) { i += 1; re += lit(pattern[i]); }
    else if (c === '%') re += '.*';
    else if (c === '_') re += '.';
    else re += lit(c);
  }
  return new RegExp(`${re}$`, 'is');
}

export function fakeClient({ tables, maxRows = 1000, onRequest = () => {}, failRequests = [], storage } = {}) {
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
      ilike(col, val) { filters.push({ op: 'ilike', col, val }); return q; },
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
          if (f.op === 'ilike') return likeToRegExp(f.val).test(String(r[f.col] ?? ''));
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

export function loadStorage(client, extra = {}) {
  const logs = { warn: [], error: [] };
  const context = vm.createContext({
    supabaseClient: client,
    console: { warn: (...a) => logs.warn.push(a.join(' ')), error: (...a) => logs.error.push(a.join(' ')), log() {} },
    crypto: globalThis.crypto, atob: globalThis.atob, Blob: globalThis.Blob, setTimeout,
    ...extra,
  });
  vm.runInContext(`${WRITE_RETRY_JS}\n;globalThis.AteWithMeWrites = AteWithMeWrites;`, context);   // storage.js's writes go through it
  const api = vm.runInContext(`${STORAGE_JS}\n;AteWithMeStorage`, context);
  return { api, logs };
}

// storage.js runs in its own VM context, so its arrays and objects have different prototypes;
// compare them as plain data.
export const plain = (x) => JSON.parse(JSON.stringify(x));
export const pad = (i) => String(i).padStart(6, '0');
export function entryRows(n, owner = ME) {
  // ids sort like the real ones do (a stable order); update times are shuffled so id order and newest order differ
  return Array.from({ length: n }, (_, i) => ({
    id: `e${pad(i)}`, owner_id: owner, food: `Dish ${i}`, status: 'complete',
    created_at: new Date(Date.UTC(2024, 0, 1) + i * 1000).toISOString(),
    updated_at: new Date(Date.UTC(2025, 0, 1) + ((i * 7919) % 100003) * 1000).toISOString(),
    photos: [], videos: [], ingredients_file: null,
  }));
}

