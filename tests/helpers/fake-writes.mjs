// A small in-memory database that behaves like the API where write retries care: unique keys answer
// "duplicate" (23505, HTTP 409), and any write can be made to FAIL in the ways the real one does:
//   { status: 503 }                    refused: the request never ran
//   { status: 504, applied: true }     the write was committed, but the reply was lost
//   { status: 504, applied: false }    timed out before it ran
//   { status: 0 }                      network drop (like fetch throwing), nothing applied
// `faults(n, info)` is asked for the n-th WRITE (1-based) and returns one of those or null.
// `after()` on a fault runs right after the write is applied, to stage "someone else saved meanwhile".
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const WRITE_RETRY_JS = readFileSync(new URL('../../js/write-retry.js', import.meta.url), 'utf8');
const STORAGE_JS = readFileSync(process.env.STORAGE_JS_PATH || new URL('../../js/storage.js', import.meta.url), 'utf8');

export function fakeDb({ tables = {}, unique = {}, faults = () => null, readFaults = () => null, uploadFaults = () => null, rpcs = {} } = {}) {
  const ops = [];        // every write attempt: { n, table, kind, applied, status }
  const uploads = [];    // every upload attempt
  const objects = new Map();
  let writeNo = 0;
  let readNo = 0;
  let uploadNo = 0;
  const rows = (t) => (tables[t] ||= []);
  const copy = (r) => JSON.parse(JSON.stringify(r));

  const conflicts = (t, row, except) => rows(t).some((r) => r !== except && (
    (r.id !== undefined && r.id === row.id) || (unique[t] || []).some((cols) => cols.every((c) => r[c] === row[c]))
  ));
  const duplicate = () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' }, status: 409 });

  function builder(table) {
    const st = { kind: 'select', values: null, filters: [], returning: false, shape: null, onConflict: null };
    const matches = () => rows(table).filter((r) => st.filters.every((f) => f(r)));
    const shaped = (list) => {
      if (st.shape === 'single') return list.length === 1 ? { data: copy(list[0]), error: null, status: 200 } : { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, status: 406 };
      if (st.shape === 'maybe') return { data: list[0] ? copy(list[0]) : null, error: null, status: 200 };
      return { data: copy(list), error: null, status: 200 };
    };
    function apply() {
      if (st.kind === 'insert') {
        const incoming = Array.isArray(st.values) ? st.values : [st.values];
        for (const row of incoming) if (conflicts(table, row)) return duplicate();
        const stored = incoming.map((r) => copy(r));
        stored.forEach((r) => rows(table).push(r));
        return st.returning ? shaped(stored) : { data: null, error: null, status: 201 };
      }
      if (st.kind === 'upsert') {
        const row = copy(st.values);
        const keys = st.onConflict ? st.onConflict.split(',') : ['id'];
        const at = rows(table).findIndex((r) => keys.every((k) => r[k] === row[k]));
        if (at >= 0) rows(table)[at] = { ...rows(table)[at], ...row }; else rows(table).push(row);
        return { data: null, error: null, status: 201 };
      }
      if (st.kind === 'update') { const hit = matches(); hit.forEach((r) => Object.assign(r, copy(st.values))); return st.returning ? shaped(hit) : { data: null, error: null, status: 204 }; }
      if (st.kind === 'delete') { const gone = new Set(matches()); tables[table] = rows(table).filter((r) => !gone.has(r)); return { data: null, error: null, status: 204 }; }
      return null;
    }
    function exec() {
      if (st.kind === 'select') {
        readNo += 1;
        const fault = readFaults(readNo, { table });
        if (fault) return { data: null, error: { message: 'read failed' }, status: fault.status };
        return shaped(matches());
      }
      writeNo += 1;
      const n = writeNo;
      const fault = faults(n, { table, kind: st.kind, values: st.values }) || null;
      if (fault && !fault.applied) {
        ops.push({ n, table, kind: st.kind, applied: false, status: fault.status, values: st.values });
        return { data: null, error: { message: fault.status ? `HTTP ${fault.status}` : 'TypeError: Failed to fetch' }, status: fault.status };
      }
      const result = apply();
      ops.push({ n, table, kind: st.kind, applied: !result.error, status: result.status, values: st.values });
      if (fault && fault.after) fault.after();
      if (fault) return { data: null, error: { message: fault.status ? `HTTP ${fault.status}` : 'TypeError: Failed to fetch' }, status: fault.status };
      return result;
    }
    const q = {
      select() { if (st.kind !== 'select') st.returning = true; return q; },
      insert(v) { st.kind = 'insert'; st.values = v; return q; },
      upsert(v, opts) { st.kind = 'upsert'; st.values = v; st.onConflict = opts && opts.onConflict; return q; },
      update(v) { st.kind = 'update'; st.values = v; return q; },
      delete() { st.kind = 'delete'; return q; },
      eq(c, v) { st.filters.push((r) => r[c] === v); return q; },
      in(c, vs) { st.filters.push((r) => vs.includes(r[c])); return q; },
      single() { st.shape = 'single'; return q; },
      maybeSingle() { st.shape = 'maybe'; return q; },
      limit() { return q; },
      order() { return q; },
      then(resolve, reject) { return Promise.resolve(exec()).then(resolve, reject); },
    };
    return q;
  }

  // rpc() counts as a write for the fault numbering; its body is given by the test.
  function rpc(name, args) {
    const run = () => {
      writeNo += 1;
      const n = writeNo;
      const fault = faults(n, { table: `rpc:${name}`, kind: 'rpc', values: args }) || null;
      if (fault && !fault.applied) {
        ops.push({ n, table: `rpc:${name}`, kind: 'rpc', applied: false, status: fault.status, values: args });
        return { data: null, error: { message: fault.status ? `HTTP ${fault.status}` : 'TypeError: Failed to fetch' }, status: fault.status };
      }
      const body = rpcs[name];
      if (!body) return { data: null, error: { code: '42883', message: `no such function ${name}` }, status: 404 };
      const result = body(args, { rows, copy });
      ops.push({ n, table: `rpc:${name}`, kind: 'rpc', applied: !result.error, status: result.status || 200, values: args });
      if (fault && fault.after) fault.after();
      if (fault) return { data: null, error: { message: fault.status ? `HTTP ${fault.status}` : 'TypeError: Failed to fetch' }, status: fault.status };
      return result;
    };
    return { then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); } };
  }

  const client = {
    from: builder,
    rpc,
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-me' } } } }) },
    storage: {
      from: () => ({
        createSignedUrls: async (paths) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://files.test/${p}` })), error: null }),
        upload: async (path, blob) => {
          uploadNo += 1;
          const fault = uploadFaults(uploadNo, { path }) || null;
          uploads.push({ n: uploadNo, path, fault: !!fault });
          if (fault && !fault.applied) return { data: null, error: { message: fault.status ? `HTTP ${fault.status}` : 'Failed to fetch', statusCode: fault.status ? String(fault.status) : undefined } };
          if (objects.has(path)) return { data: null, error: { statusCode: '409', message: 'The resource already exists' } };
          objects.set(path, blob);
          if (fault) return { data: null, error: { message: `HTTP ${fault.status}`, statusCode: String(fault.status) } };
          return { data: { path }, error: null };
        },
      }),
    },
  };
  return { client, tables, rows, ops, uploads, objects, writes: () => ops.filter((o) => o.applied).length };
}

// Loads the real write-retry.js and storage.js against the fake, with a clock that does not wait.
export function loadWithDb(dbOptions = {}, extraContext = {}) {
  const db = fakeDb(dbOptions);
  const waits = [];
  const context = vm.createContext({
    supabaseClient: db.client,
    console: { warn() {}, error() {}, log() {} },
    crypto: globalThis.crypto, atob: globalThis.atob, Blob: globalThis.Blob,
    setTimeout: (fn, ms) => { waits.push(ms); fn(); return 0; },
    ...extraContext,
  });
  vm.runInContext(`${WRITE_RETRY_JS}\n;globalThis.AteWithMeWrites = AteWithMeWrites;`, context);
  const api = vm.runInContext(`${STORAGE_JS}\n;AteWithMeStorage`, context);
  return { api, db, waits, context };
}
