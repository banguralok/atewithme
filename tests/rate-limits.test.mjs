// Per-person speed limits (audit items 8.1 and 9.3) and the closing of the forged-notification route found while
// building them (migration 036). The rules themselves run in the database and are exercised for real by the
// matrix in supabase/tests/harness.sql (beta stage). These tests pin everything around them that must not drift:
// that every table a person can write to is guarded, that the numbers in the migration, the demo and the page
// agree, that the guards fail open and the secrets stay closed, and that the app and the admin page behave.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadStorage, ME } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const M35 = code(read('supabase/migrations/035_rate_limits.sql'));
const M36 = code(read('supabase/migrations/036_close_forged_notifications.sql'));
const HARNESS = read('supabase/tests/harness.sql').replace(/''/g, "'");      // the kit writes an apostrophe as two
const FAKE = read('dev/fake-supabase.js');
const LIMITS_JS = read('js/limits.js');
const ESCAPE_JS = read('js/escape.js');
const WRITE_RETRY_JS = read('js/write-retry.js');

// ---------- the numbers in the migration ----------
function seedRows() {
  const block = /insert into public\.rate_limits[\s\S]*?on conflict \(key\) do nothing;/.exec(M35)[0];
  const rows = [];
  // ('key', 'label', 'description', 'windows', 'mode', can_disable, per_hour, per_day, new_account, d_hour, d_day, d_new, order)
  const re = /\('([a-z_]+)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'(hour_day|day|day_newaccount)',\s*'(refuse|drop)',\s*(true|false),\s*(null|\d+),\s*(null|\d+),\s*(null|\d+),\s*(null|\d+),\s*(null|\d+),\s*(null|\d+),\s*(\d+)\)/g;
  for (const m of block.matchAll(re)) {
    const n = (v) => (v === 'null' ? null : Number(v));
    rows.push({ key: m[1], label: m[2].replace(/''/g, "'"), windows: m[4], mode: m[5], can_disable: m[6] === 'true',
      per_hour: n(m[7]), per_day: n(m[8]), new_account: n(m[9]), d_hour: n(m[10]), d_day: n(m[11]), d_new: n(m[12]) });
  }
  return rows;
}

test('the migration seeds exactly the thirteen kinds, and each one is consistent with its windows', () => {
  const rows = seedRows();
  assert.deepEqual(rows.map((r) => r.key).sort(), [
    'ai_per_day', 'duplicate_reports', 'entries', 'events', 'invites_total', 'new_people_invites', 'new_people_shares',
    'offers_per_person', 'place_notes', 'reactions', 'reports', 'trips', 'wishlist',
  ]);
  for (const r of rows) {
    // the original values (used by Reset) equal the starting values
    assert.deepEqual([r.d_hour, r.d_day, r.d_new], [r.per_hour, r.per_day, r.new_account], `${r.key}: defaults`);
    if (r.windows === 'hour_day') { assert.ok(r.per_hour && r.per_day && r.per_hour <= r.per_day && r.new_account === null, r.key); }
    if (r.windows === 'day') { assert.ok(r.per_day && r.per_hour === null && r.new_account === null, r.key); }
    if (r.windows === 'day_newaccount') { assert.ok(r.per_day && r.new_account && r.new_account <= r.per_day && r.per_hour === null, r.key); }
  }
  assert.equal(rows.find((r) => r.key === 'ai_per_day').can_disable, false, 'the AI allowance can never be switched off');
  assert.equal(rows.filter((r) => !r.can_disable).length, 1);
  assert.deepEqual(rows.filter((r) => r.mode === 'drop').map((r) => r.key), ['events'], 'only analytics events are dropped silently');
  // the numbers the older limits had before they became settings
  const get = (k) => rows.find((r) => r.key === k);
  assert.deepEqual([get('new_people_shares').per_day, get('new_people_shares').new_account], [20, 5]);
  assert.deepEqual([get('new_people_invites').per_day, get('new_people_invites').new_account], [20, 5]);
  assert.equal(get('reports').per_day, 20);
  assert.equal(get('ai_per_day').per_day, 5, 'the proxy still passes 5 and the table now decides: they must start equal');
});

test('the demo stub has the same kinds and numbers as the migration, so the page can be judged in the demo', () => {
  const rows = seedRows();
  const stub = [...FAKE.matchAll(/\['([a-z_]+)', '((?:[^'\\]|\\.)*)', '(?:[^'\\]|\\.)*', '(hour_day|day|day_newaccount)', '(refuse|drop)', (true|false), (null|\d+), (null|\d+), (null|\d+), (null|\d+), (null|\d+)\]/g)]
    .map((m) => ({ key: m[1], windows: m[3], mode: m[4], can_disable: m[5] === 'true', per_hour: m[6] === 'null' ? null : Number(m[6]), per_day: m[7] === 'null' ? null : Number(m[7]), new_account: m[8] === 'null' ? null : Number(m[8]) }));
  assert.equal(stub.length, rows.length);
  for (const r of rows) {
    const s = stub.find((x) => x.key === r.key);
    assert.ok(s, `${r.key} missing from the demo`);
    assert.deepEqual([s.windows, s.mode, s.can_disable, s.per_hour, s.per_day, s.new_account], [r.windows, r.mode, r.can_disable, r.per_hour, r.per_day, r.new_account], r.key);
  }
});

// ---------- every place a person can write is guarded ----------
test('every table a person can insert into has a guard, keyed to the column RLS ties to the signed-in person', () => {
  const triggers = [...M35.matchAll(/create trigger rate_limit_(\w+) before insert on public\.(\w+)\s+for each row execute function public\.rate_limit_guard\('(\w+)', '(\w+)'(?:, '([\w,]+)')?\)/g)]
    .map((m) => ({ table: m[2], key: m[3], owner: m[4], natural: m[5] }));
  const byTable = Object.fromEntries(triggers.map((t) => [t.table, t]));
  assert.deepEqual(Object.keys(byTable).sort(), ['entries', 'events', 'invites', 'place_notes', 'reactions', 'trips', 'wishlist']);
  // owner columns: the ones the insert policies compare with auth.uid() (checked against the live policies on beta)
  assert.deepEqual(Object.fromEntries(triggers.map((t) => [t.table, t.owner])),
    { entries: 'owner_id', reactions: 'user_id', wishlist: 'owner_id', trips: 'owner_id', place_notes: 'owner_id', invites: 'invited_by', events: 'user_id' });
  assert.equal(byTable.place_notes.natural, 'owner_id,place_name', 'editing a note that exists is an upsert on this key, not a new note');
  const seeded = new Set(seedRows().map((r) => r.key));
  for (const t of triggers) assert.ok(seeded.has(t.key), `${t.table}: unknown kind ${t.key}`);
  // shares: the same person again and again, and the three older limits
  assert.match(M35, /create trigger shares_recipient_guard before insert on public\.shares/);
  assert.match(M35, /bb_rate_take\(new\.shared_by, 'offers_per_person', new\.shared_with::text\)/);
  for (const fn of ['shares_throttle', 'invites_throttle', 'reports_throttle']) {
    const body = new RegExp(`create or replace function public\\.${fn}\\(\\)[\\s\\S]*?\\n\\$\\$;`).exec(M35);
    assert.ok(body && /from public\.rate_limits/.test(body[0]), `${fn} reads its numbers from the table`);
  }
  const ai = /create or replace function public\.ai_take_slot[\s\S]*?\n\$\$;/.exec(M35)[0];
  assert.match(ai, /rl\.key = 'ai_per_day'/);
});

test('every kind named in the migration code exists in the seed', () => {
  const seeded = new Set(seedRows().map((r) => r.key));
  const take = /bb_rate_take\((?:[^()]|\(\))*?'(\w+)'/g;      // the arguments may contain auth.uid()
  const used = new Set([...M35.matchAll(take)].map((m) => m[1]));
  for (const k of [...M36.matchAll(take)].map((m) => m[1])) used.add(k);
  assert.ok(used.has('offers_per_person') && used.has('duplicate_reports'));
  for (const k of used) assert.ok(seeded.has(k), `bb_rate_take is called with an unknown kind ${k}`);
});

// ---------- the brake fails open; the numbers and counters stay closed ----------
test('the guards fail open: only the deliberate refusal stops a write', () => {
  for (const fn of ['rate_limit_guard', 'shares_recipient_guard']) {
    const body = new RegExp(`create or replace function public\\.${fn}\\(\\)[\\s\\S]*?\\n\\$\\$;`).exec(M35)[0];
    assert.match(body, /when sqlstate '54000' then\s+raise;/, `${fn}: the refusal is re-raised`);
    assert.match(body, /when others then\s+return new;/, `${fn}: anything else lets the row through`);
  }
});

test('nobody but the admin functions can read or change the numbers, counters and change log', () => {
  for (const t of ['rate_limits', 'rate_counters', 'rate_limit_changes']) {
    assert.match(M35, new RegExp(`alter table public\\.${t} enable row level security;`));
    assert.match(M35, new RegExp(`revoke all on public\\.${t} from anon, authenticated;`));
  }
  assert.doesNotMatch(M35, /create policy/i, 'no policy on those tables: nothing reads them directly');
  assert.doesNotMatch(M35, /grant (select|insert|update|delete|all)[^;]* on public\.rate_/i);
  for (const fn of ['bb_rate_take(uuid, text, text)', 'rate_limit_guard()', 'shares_recipient_guard()']) {
    assert.ok(M35.includes(`revoke execute on function public.${fn} from public, anon, authenticated;`), fn);
  }
  for (const [fn, sig] of [['admin_list_rate_limits', '()'], ['admin_set_rate_limit', '(text, integer, integer, integer, boolean)'],
    ['admin_reset_rate_limit', '(text)'], ['admin_rate_limit_changes', '()']]) {
    const body = new RegExp(`create or replace function public\\.${fn}\\([\\s\\S]*?\\n\\$\\$;`).exec(M35)[0];
    assert.match(body, /bb_is_admin\(\)/, `${fn} refuses anyone who is not an admin`);
    assert.ok(M35.includes(`revoke all on function public.${fn}${sig} from public, anon;`), `${fn}: closed to the signed-out`);
    assert.ok(M35.includes(`grant execute on function public.${fn}${sig} to authenticated;`), fn);
  }
  assert.match(M35, /security definer set search_path = ''/);
  assert.equal([...M35.matchAll(/language (?:plpgsql|sql)[^\n]*security definer/g)].length, [...M35.matchAll(/security definer set search_path = ''/g)].length, 'every definer function pins its search_path');
});

// ---------- 036: the forged-notification route ----------
test('036: a person can create only the reminders the app creates, and change only the status afterwards', () => {
  const app = [...new Set([...read('js/engagement.js').matchAll(/^\s{4}(nudge_[a-z_]+):/gm)].map((m) => m[1]))].sort();
  const policy = /with check \(user_id = \(select auth\.uid\(\)\) and type in \(([^)]*)\)\)/.exec(M36);
  assert.ok(policy, 'the insert rule names the allowed kinds');
  assert.deepEqual([...policy[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort(), app, 'the database allows exactly the reminders the app creates');
  assert.match(M36, /revoke update on public\.notifications from authenticated;\s*grant update \(status\) on public\.notifications to authenticated;/);
  assert.match(M36, /create unique index if not exists notifications_one_nudge[\s\S]*?where type in \('nudge_new_user', 'nudge_week', 'nudge_month'\)/);
});

test('036: the duplicate report accepts only the kinds the app sends, with the checks in the right order', () => {
  const kinds = [...read('js/duplicates.js').matchAll(/'(possible_duplicate(?:_unshared)?|missing_details)'/g)].map((m) => m[1]);
  const allowed = [...(/p_type not in \(([^)]*)\)/.exec(M36)[1]).matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(kinds)].sort(), allowed, 'exactly the kinds duplicates.js sends');
  const body = /create or replace function public\.report_possible_duplicate[\s\S]*?\n\$\$;/.exec(M36)[0];
  const order = ['not your entry', 'other entry/owner mismatch', 'unknown kind of report', 'missing or too long', 'that is your own entry',
    'not an entry you can compare', 'rate_limit_reached'].map((s) => body.indexOf(s));
  assert.ok(order.every((i) => i > 0) && order.every((v, i) => i === 0 || v > order[i - 1]), 'checks run: ownership, kind, size, self, visibility, speed, then the writes');
  assert.match(body, /entry_signatures s\s+where s\.id = p_other_entry_id and s\.owner_id = p_other_owner_id/);
  assert.match(body, /char_length\(p_message\) > 500/);
  const longest = Math.max(...[...read('js/duplicates.js').matchAll(/`([^`]*)`/g)].map((m) => m[1].length));
  assert.ok(longest < 400, 'the app\'s own messages fit under the 500-character cap with room for a long place name');
});

// ---------- the app ----------
test('the app\'s messages do not quote numbers the admin can now change', () => {
  const view = read('js/entry-view.js');
  assert.doesNotMatch(view, /\b20 a day\b|\b5 for a brand-new account\b/);
  assert.match(view, /refusal === 'fast'/);
});

function rateLimitError() {
  return { message: 'rate_limit_reached', details: 'entries', code: '54000' };
}

test('a refused save is final, tagged, and announced once to the page; an ordinary failure is not announced', async () => {
  const events = [];
  const ctx = vm.createContext({
    setTimeout, Math, console, Promise, String, Number,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    window: { dispatchEvent: (e) => events.push(e) },
  });
  vm.runInContext(`${WRITE_RETRY_JS}\nthis.W = AteWithMeWrites;`, ctx);
  let calls = 0;
  const limited = await ctx.W.write(async () => { calls += 1; return { data: null, error: rateLimitError(), status: 500 }; }, { idempotent: true });
  assert.equal(calls, 1, 'a refusal is never repeated');
  assert.equal(limited.rateLimited, true);
  assert.deepEqual(events.map((e) => [e.type, e.detail.key]), [['atewithme:rate-limited', 'entries']]);
  const ordinary = await ctx.W.write(async () => ({ data: null, error: { message: 'new row violates check constraint' }, status: 400 }), { idempotent: true });
  assert.equal(ordinary.rateLimited, undefined);
  assert.equal(events.length, 1);
  assert.equal(ctx.W.isRateLimited({ error: { message: 'something else', details: '' } }), false);
});

test('a journal import stops at the speed limit, says how far it got, and counts what was saved', async () => {
  const saved = [];
  let upserts = 0;
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    from: () => ({
      upsert: (row) => {
        upserts += 1;
        if (upserts > 3) return Promise.resolve({ data: null, error: rateLimitError(), status: 500 });
        saved.push(row.id);
        return Promise.resolve({ data: null, error: null, status: 200 });
      },
    }),
    rpc: async () => ({ data: null, error: null }),
  };
  const { api } = loadStorage(client);
  const entries = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`id${i}`, { id: `id${i}`, food: `dish ${i}`, status: 'complete' }]));
  const result = await api.importFromJson(JSON.stringify({ entries }), 'merge');
  assert.equal(result.ok, true);
  assert.equal(result.count, 3);
  assert.equal(result.total, 10);
  assert.equal(result.stoppedByLimit, true);
  assert.equal(upserts, 4, 'it stopped at the first refusal instead of trying the other six');
  assert.match(read('js/entries-list.js'), /import the same file again: what is already in is skipped/);
});

// ---------- the admin page ----------
function loadPage({ admin = true, rpc } = {}) {
  const els = {};
  const el = (id) => (els[id] ||= { id, style: {}, innerHTML: '', textContent: '', classList: { add() {}, remove() {}, toggle() {} }, listeners: {}, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } });
  const ready = [];
  const ctx = vm.createContext({
    console, Date, Number, String, Promise, Math, JSON, RegExp,
    document: { getElementById: el, addEventListener: (t, f) => { if (t === 'atewithme:ready') ready.push(f); } },
    window: { confirm: () => true },
    AteWithMeProfile: { get: () => ({ isAdmin: admin }) },
    supabaseClient: { rpc },
  });
  vm.runInContext(`${ESCAPE_JS}\n${LIMITS_JS}\nthis.P = AteWithMeLimitsPage;`, ctx);
  return { ctx, els, el, ready, P: ctx.P };
}

const ROWS = [
  { key: 'entries', label: 'Meals logged', description: 'desc', windows: 'hour_day', mode: 'refuse', can_disable: true, enabled: true, per_hour: 1000, per_day: 3000, new_account_per_day: null, busiest_hour: 4, busiest_day: 12, updated_by_name: null, updated_at: '2026-10-20T10:00:00Z' },
  { key: 'new_people_shares', label: 'New people shared with', description: 'd', windows: 'day_newaccount', mode: 'refuse', can_disable: true, enabled: true, per_hour: null, per_day: 20, new_account_per_day: 5, busiest_hour: null, busiest_day: 17, updated_by_name: 'Alok', updated_at: '2026-10-20T11:00:00Z' },
  { key: 'ai_per_day', label: 'AI requests', description: 'd', windows: 'day', mode: 'refuse', can_disable: false, enabled: true, per_hour: null, per_day: 5, new_account_per_day: null, busiest_hour: null, busiest_day: 2, updated_by_name: null, updated_at: '2026-10-20T10:00:00Z' },
];

test('limits page: numbers are parsed strictly, fields follow the windows, near-limit is flagged', () => {
  const { P } = loadPage({ rpc: async () => ({ data: [], error: null }) });
  for (const good of ['1', ' 42 ', '100000']) assert.notEqual(P.parseNumber(good), null, good);
  for (const bad of ['', '0', '-1', '1.5', '1e3', '100001', 'abc', '١٢', '12 3', null, undefined]) assert.equal(P.parseNumber(bad), null, String(bad));
  assert.deepEqual([...P.fieldsFor(ROWS[0])], ['per_hour', 'per_day']);
  assert.deepEqual([...P.fieldsFor(ROWS[1])], ['per_day', 'new_account_per_day']);
  assert.deepEqual([...P.fieldsFor(ROWS[2])], ['per_day']);
  assert.equal(P.nearLimit({ ...ROWS[1] }), true, '17 of 20 is 85 percent');
  assert.equal(P.nearLimit(ROWS[0]), false);
  assert.equal(P.nearLimit({ ...ROWS[1], enabled: false }), false, 'a switched-off limit has nothing to be near');
  assert.equal(P.usageNote(ROWS[0]), '4 this hour, 12 today');
  assert.equal(P.usageNote(ROWS[2]), '2 today');
  assert.equal(P.describeChange({ old_values: { enabled: true, per_hour: 60, per_day: 300, new_account_per_day: null }, new_values: { enabled: true, per_hour: 20, per_day: 300, new_account_per_day: null } }), 'per hour 60 → 20');
  assert.equal(P.describeChange({ old_values: { enabled: true, per_hour: 5 }, new_values: { enabled: false, per_hour: 5 } }), 'on → switched off');
});

test('limits page: text from the database is escaped everywhere it is drawn', () => {
  const { P } = loadPage({ rpc: async () => ({ data: [], error: null }) });
  const hostile = '"><img src=x onerror=alert(1)>';
  const row = { ...ROWS[0], key: hostile, label: hostile, description: hostile, updated_by_name: hostile };
  const html = P.renderTable([row]) + P.renderChanges([{ changed_at: '2026-10-20T10:00:00Z', changed_by_name: hostile, label: hostile, old_values: {}, new_values: {} }]);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /"><img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('limits page: a non-admin is shown the polite refusal and no limits are requested', async () => {
  const calls = [];
  const { els, el, ready } = loadPage({ admin: false, rpc: async (n) => { calls.push(n); return { data: [], error: null }; } });
  await ready[0]();
  assert.equal(el('limits-denied').style.display, 'block');
  assert.equal(el('limits-body').style.display, undefined);
  assert.deepEqual(calls, []);
  assert.ok(els);
});

test('limits page: saving sends the numbers the admin typed, checks them first, and shows the database\'s refusal', async () => {
  const calls = [];
  let refuse = null;
  const rpc = async (name, args) => {
    calls.push([name, args]);
    if (name === 'admin_list_rate_limits') return { data: ROWS, error: null };
    if (name === 'admin_rate_limit_changes') return { data: [], error: null };
    return refuse ? { data: null, error: { message: refuse } } : { data: null, error: null };
  };
  const { el, ready } = loadPage({ rpc });
  await ready[0]();
  assert.equal(el('limits-body').style.display, 'block');
  const rendered = el('limits-table').innerHTML;
  assert.match(rendered, /data-act="save" data-key="entries"/);
  assert.match(rendered, /data-key="ai_per_day" data-field="enabled"[^>]*\bdisabled/, 'the AI allowance has no off switch');
  assert.doesNotMatch(rendered, /data-key="entries" data-field="enabled"[^>]*\bdisabled/, 'the others can be switched off');
  assert.match(rendered, /⚠️ 17 today/, 'the near-limit row is flagged');

  // a tiny stand-in for one table row: the inputs the admin typed into
  const make = (fields) => {
    const inputs = Object.fromEntries(Object.entries(fields).map(([k, v]) => [`[data-field="${k}"]`, v]));
    const rowEl = { querySelector: (sel) => inputs[sel] || null };
    const btn = { dataset: { act: 'save', key: 'entries' }, disabled: false, closest: (s) => (s === 'tr' ? rowEl : null) };
    return { btn, event: { target: { closest: (s) => (s === '[data-act]' ? btn : null) } } };
  };
  const click = (fields, act = 'save', key = 'entries') => {
    const { btn, event } = make(fields);
    btn.dataset.act = act; btn.dataset.key = key;
    return el('limits-table').listeners.click[0](event).then(() => btn);
  };

  await click({ per_hour: { value: '50' }, per_day: { value: '400' }, enabled: { checked: true } });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter((c) => c[0] === 'admin_set_rate_limit').map((c) => c[1]))),
    [{ p_key: 'entries', p_per_hour: 50, p_per_day: 400, p_new_account_per_day: null, p_enabled: true }]);
  assert.match(el('limits-status').textContent, /Saved “Meals logged”/);

  const before = calls.length;
  await click({ per_hour: { value: '500' }, per_day: { value: '400' }, enabled: { checked: true } });
  assert.equal(calls.length, before, 'an hourly number above the daily one is caught on the page, nothing is sent');
  assert.match(el('limits-status').textContent, /hourly number cannot be above the daily number/);
  await click({ per_hour: { value: '0' }, per_day: { value: '400' }, enabled: { checked: true } });
  assert.equal(calls.length, before, 'zero is caught on the page');
  await click({ per_hour: { value: '1e3' }, per_day: { value: '400' }, enabled: { checked: true } });
  assert.equal(calls.length, before, 'a number written as 1e3 is caught on the page');

  refuse = 'admin only';
  await click({ per_hour: { value: '50' }, per_day: { value: '400' }, enabled: { checked: true } });
  assert.match(el('limits-status').textContent, /Not saved: admin only/, 'the database\'s refusal is shown, not hidden');

  refuse = null;
  await click({}, 'reset');
  assert.ok(calls.some((c) => c[0] === 'admin_reset_rate_limit' && c[1].p_key === 'entries'));
});

test('the page exists with the same protections as the other admin page', () => {
  const html = read('limits.html');
  const insights = read('insights.html');
  const scripts = (h) => [...h.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(scripts(html).filter((s) => !s.includes('limits.js')), scripts(insights).filter((s) => !s.includes('insights.js')), 'the same scripts load, in the same order, with the same integrity hash');
  assert.ok(html.includes('integrity="sha384-'));
  assert.match(insights, /href="limits\.html"/, 'linked from the Insights page');
  assert.match(read('netlify.toml'), /for = "\/limits\.html"/, 'it has its own security policy');
});

test('the admin tables are in the matrix, and the matrix checks the attacks, not just the happy path', () => {
  for (const must of ['a person cannot forge a "possible duplicate" notice', 'a stranger cannot put a notice in anyone\'s bell',
    'one request that inserts five is refused as a whole', 'back-dated rows do not dodge the limit', 'if the counting breaks, a save still goes through',
    'the forged route to a stranger\'s entry stays shut', 'cannot change its kind afterwards', 'saving an entry that already exists (autosave, an upsert) is not counted']) {
    assert.ok(HARNESS.includes(must), `harness.sql lacks the check: ${must}`);
  }
});
