// A small in-memory stand-in for the parts of supabase-js that the edge functions use, so their logic can run in Node:
// tables with eq/not/lt/gt/is/order/limit filters, insert/update/delete, rpc handlers, auth.getUser,
// auth.admin.deleteUser (with the cascades the database does), and a storage bucket with list/remove.
// Deliberately plain: it answers what the code asks and refuses what it does not know, so a new kind of
// call in the function shows up as a failing test instead of a silent pass.

let nextId = 1;
const newId = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;

export function makeWorld({ cronSecret = 'c'.repeat(40), now = Date.parse('2026-10-22T00:00:00Z') } = {}) {
  const world = {
    now,
    cronSecret,
    tables: { profiles: [], entries: [], shares: [], notifications: [], job_runs: [], admins: [], admin_audit_log: [] },
    users: new Set(),
    tokens: {},                       // bearer token -> user id
    objects: new Map(),               // storage path -> { created_at }
    deleteUserFails: new Set(),       // user ids whose deletion the auth service refuses
    sharesReadFails: new Set(),       // entry ids whose shares cannot be read
    rpcCalls: [],
    removeCalls: [],
    removeFailsFor: new Set(),        // paths Storage will say it removed nothing for
    orphanRpcError: null,             // set to a message to make the unclaimed-files lookup fail
    orphanProvider: null,             // (args) => array of paths; default: derived from objects/entries
    deletedUsers: [],
  };
  world.addUser = (id, extra = {}) => {
    world.users.add(id);
    world.tables.profiles.push({ id, deletion_requested_at: null, ...extra });
    return id;
  };
  world.addEntry = (owner, food = 'Dish', id = newId()) => {
    world.tables.entries.push({ id, owner_id: owner, food });
    return id;
  };
  world.addShare = (entry, by, withUser, status = 'accepted', created_at = '2026-01-01T00:00:00Z') => {
    world.tables.shares.push({ entry_id: entry, shared_by: by, shared_with: withUser, status, created_at });
  };
  world.addFile = (path, created_at = '2026-01-01T00:00:00Z') => { world.objects.set(path, { created_at }); };
  world.entryFolderOf = (path) => path.split('/')[1];
  return world;
}

class Query {
  constructor(world, table) {
    this.world = world; this.table = table; this.op = 'select'; this.filters = []; this.payload = null;
    this.orderBy = null; this.max = null; this.wantsRow = null; this.returning = false; this.eqs = [];
  }
  select() { if (this.op !== 'select') this.returning = true; return this; }
  insert(row) { this.op = 'insert'; this.payload = row; return this; }
  update(fields) { this.op = 'update'; this.payload = fields; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(col, val) { this.eqs.push([col, val]); this.filters.push((r) => r[col] === val); return this; }
  is(col, val) { this.filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val)); return this; }
  not(col, how, val) {
    if (how !== 'is') throw new Error(`fake: not(${how}) is not supported`);
    this.filters.push((r) => !(val === null ? r[col] === null || r[col] === undefined : r[col] === val));
    return this;
  }
  lt(col, val) { this.filters.push((r) => r[col] !== null && r[col] !== undefined && String(r[col]) < String(val)); return this; }
  gt(col, val) { this.filters.push((r) => r[col] !== null && r[col] !== undefined && String(r[col]) > String(val)); return this; }
  order(col, { ascending = true } = {}) { this.orderBy = { col, ascending }; return this; }
  limit(n) { this.max = n; return this; }
  maybeSingle() { this.wantsRow = 'maybe'; return this; }
  single() { this.wantsRow = 'one'; return this; }
  then(resolve, reject) { return Promise.resolve(this.run()).then(resolve, reject); }

  run() {
    const rows = this.world.tables[this.table];
    if (!rows) return { data: null, error: { message: `fake: no table ${this.table}` } };
    if (this.table === 'shares' && this.op === 'select' && this.eqs.some(([c, v]) => c === 'entry_id' && this.world.sharesReadFails.has(v))) {
      return { data: null, error: { message: 'shares unavailable' } };
    }
    if (this.op === 'insert') {
      const made = { id: newId(), ...this.payload };
      rows.push(made);
      return this.shape(this.returning || this.wantsRow ? [made] : null);
    }
    let hit = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === 'update') { hit.forEach((r) => Object.assign(r, this.payload)); return this.shape(null); }
    if (this.op === 'delete') {
      for (const r of hit) rows.splice(rows.indexOf(r), 1);
      return this.shape(null);
    }
    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      hit = [...hit].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (ascending ? 1 : -1));
    }
    if (this.max !== null) hit = hit.slice(0, this.max);
    return this.shape(hit.map((r) => ({ ...r })));
  }

  shape(data) {
    if (this.wantsRow) return { data: data && data[0] ? data[0] : null, error: null };
    return { data, error: null };
  }
}

function storageApi(world) {
  return {
    from(bucket) {
      if (bucket !== 'photos') throw new Error(`fake: unknown bucket ${bucket}`);
      return {
        async list(prefix, { limit = 100, offset = 0 } = {}) {
          const seen = new Map();
          for (const [path, meta] of world.objects) {
            if (!path.startsWith(`${prefix}/`)) continue;
            const rest = path.slice(prefix.length + 1);
            const [first, ...more] = rest.split('/');
            if (more.length) seen.set(first, { name: first, id: null });
            else seen.set(first, { name: first, id: `obj-${path}`, created_at: meta.created_at });
          }
          const all = [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
          return { data: all.slice(offset, offset + limit), error: null };
        },
        async remove(paths) {
          world.removeCalls.push([...paths]);
          const removed = [];
          for (const p of paths) {
            if (world.removeFailsFor.has(p)) continue;
            if (world.objects.delete(p)) removed.push({ name: p });
          }
          return { data: removed, error: null };
        },
      };
    },
  };
}

function rpcApi(world) {
  return async (name, args) => {
    world.rpcCalls.push({ name, args });
    if (name === 'verify_cron_secret') return { data: args.p_secret === world.cronSecret, error: null };
    if (name === 'orphan_photo_paths') {
      if (world.orphanRpcError) return { data: null, error: { message: world.orphanRpcError } };
      if (world.orphanProvider) return { data: world.orphanProvider(args).map((path) => ({ path })), error: null };
      const live = new Set(world.tables.entries.map((e) => e.id));
      const cutoff = world.now - 3 * 24 * 3600 * 1000;
      const paths = [...world.objects]
        .filter(([p, m]) => Date.parse(m.created_at) < cutoff && /^[0-9a-f-]{36}$/.test(p.split('/')[1] || '') && !live.has(p.split('/')[1]))
        .map(([p]) => p).sort().slice(0, args.p_limit);
      return { data: paths.map((path) => ({ path })), error: null };
    }
    return { data: null, error: { message: `fake: unknown rpc ${name}` } };
  };
}

export function makeCreateClient(world) {
  return function createClient(url, key, opts) {
    const headers = (opts && opts.global && opts.global.headers) || {};
    const isService = key === 'service-key';
    const client = {
      from: (table) => new Query(world, table),
      rpc: (name, args) => {
        if (name === 'bb_is_admin') {       // as the database answers it: on the admin list and, when the second step is required, a session that passed it
          const token = String(headers.Authorization || '').replace(/^Bearer /, '');
          const id = world.tokens[token];
          const onList = !!id && world.tables.admins.some((a) => a.user_id === id);
          const passed = !world.secondFactorRequired || (world.aal && world.aal[token] === 'aal2');
          return Promise.resolve({ data: onList && !!passed, error: null });
        }
        return rpcApi(world)(name, args);
      },
      storage: storageApi(world),
      auth: {
        async getUser() {
          const token = String(headers.Authorization || '').replace(/^Bearer /, '');
          const id = world.tokens[token];
          return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { message: 'bad token' } };
        },
        admin: {
          async deleteUser(id) {
            if (!isService) return { error: { message: 'not allowed' } };
            if (world.deleteUserFails.has(id)) return { error: { message: 'auth service refused' } };
            world.users.delete(id);
            world.deletedUsers.push(id);
            const t = world.tables;
            t.profiles = t.profiles.filter((p) => p.id !== id);
            t.entries = t.entries.filter((e) => e.owner_id !== id);
            t.shares = t.shares.filter((s) => s.shared_by !== id && s.shared_with !== id);
            t.notifications = t.notifications.filter((n) => n.user_id !== id);
            return { error: null };
          },
        },
      },
    };
    // tables are replaced by filter() above, so Query reads them through the world each time
    return client;
  };
}

export const ENV = {
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
};
