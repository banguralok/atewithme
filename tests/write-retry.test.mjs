// Writes that are repeated after a failure must never create a second row or overwrite newer data.
// The database here is fake but strict (unique keys answer 23505) and can lose a reply AFTER committing,
// which is the case that makes blind retries dangerous.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadWithDb } from './helpers/fake-writes.mjs';

const plain = (v) => JSON.parse(JSON.stringify(v));
const T0 = '2026-10-11T10:00:00.000Z';
const entry = (over = {}) => ({ id: 'e1', status: 'complete', food: 'dal', createdAt: T0, updatedAt: T0, photos: [], videos: [], ...over });
const REFUSED = { status: 503 };
const LOST_REPLY = { status: 504, applied: true };
const TIMEOUT_BEFORE_RUN = { status: 504, applied: false };

// ---------- the helper itself ----------
test('failure kinds: 429 and 503 were refused, 502/504/network are unknown, everything else is final', () => {
  const { context } = loadWithDb();
  const W = context.AteWithMeWrites;
  const kind = (status, message = '') => W.failureKind({ status, error: { message } });
  assert.equal(kind(429), 'refused');
  assert.equal(kind(503), 'refused');
  assert.equal(kind(502), 'unknown');
  assert.equal(kind(504), 'unknown');
  assert.equal(kind(0, 'TypeError: Failed to fetch'), 'unknown');
  for (const s of [400, 401, 403, 404, 409, 422, 500]) assert.equal(kind(s), 'final', String(s));
  assert.equal(kind(0, 'something else'), 'final');
});

test('a write with no policy is never repeated, whatever went wrong', async () => {
  const { context, waits } = loadWithDb();
  let calls = 0;
  const result = await context.AteWithMeWrites.write(async () => { calls += 1; return { data: null, error: { message: 'x' }, status: 503 }; });
  assert.equal(calls, 1);
  assert.ok(result.error);
  assert.deepEqual(waits, []);
});

test('after an unknown failure a write that is not idempotent and cannot be checked is not repeated', async () => {
  const { context } = loadWithDb();
  let calls = 0;
  await context.AteWithMeWrites.write(async () => { calls += 1; return { data: null, error: { message: 'x' }, status: 504 }; }, {});
  assert.equal(calls, 1);
});

// ---------- saving an entry ----------
test('save: works first time with one write', async () => {
  const { api, db, waits } = loadWithDb();
  assert.equal(await api.saveEntry(entry()), true);
  assert.equal(db.rows('entries').length, 1);
  assert.equal(db.ops.length, 1);
  assert.deepEqual(waits, []);
});

test('save: refused (503) twice, then works: one row, three tries, short waits', async () => {
  const { api, db, waits } = loadWithDb({ faults: (n) => (n <= 2 ? REFUSED : null) });
  assert.equal(await api.saveEntry(entry()), true);
  assert.equal(db.rows('entries').length, 1);
  assert.equal(db.ops.length, 3);
  assert.equal(waits.length, 2);
});

test('save: the reply was lost AFTER the save committed: it is checked, found stored, and not written again', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? LOST_REPLY : null) });
  assert.equal(await api.saveEntry(entry({ food: 'first' })), true);
  assert.equal(db.rows('entries').length, 1);
  assert.equal(db.writes(), 1, 'exactly one write reached the database');
  assert.equal(db.ops.length, 1, 'and it was not attempted again');
});

test('save: timed out BEFORE it ran: the check finds nothing stored, so it is saved again, once', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? TIMEOUT_BEFORE_RUN : null) });
  assert.equal(await api.saveEntry(entry({ food: 'first' })), true);
  assert.equal(db.rows('entries').length, 1);
  assert.equal(db.rows('entries')[0].food, 'first');
  assert.equal(db.writes(), 1);
  assert.equal(db.ops.length, 2);
});

test('save: a network drop is treated as unknown and checked the same way', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? { status: 0, applied: true } : null) });
  assert.equal(await api.saveEntry(entry()), true);
  assert.equal(db.rows('entries').length, 1);
  assert.equal(db.ops.length, 1);
});

test('save: NO OVERWRITE. Reply lost, and meanwhile something newer was saved: the repeat is skipped and the newer copy stays', async () => {
  const newer = { id: 'e1', status: 'complete', food: 'edited on my phone', created_at: T0, updated_at: '2026-10-11T10:00:05.000Z', owner_id: 'user-me' };
  let db;
  ({ api: globalThis.__api, db } = loadWithDb({
    faults: (n) => (n === 1 ? { status: 504, applied: true, after: () => { Object.assign(db.rows('entries')[0], newer); } } : null),
  }));
  const ok = await globalThis.__api.saveEntry(entry({ food: 'older save', updatedAt: '2026-10-11T10:00:01.000Z' }));
  assert.equal(ok, true, 'reported as done: nothing was lost, the newer copy won');
  assert.equal(db.rows('entries').length, 1);
  assert.equal(db.rows('entries')[0].food, 'edited on my phone');
  assert.equal(db.ops.length, 1, 'no second write was sent');
});

test('save: if the check itself cannot be done, nothing is written blind; it waits and checks again', async () => {
  const { api, db } = loadWithDb({
    faults: (n) => (n === 1 ? LOST_REPLY : null),
    readFaults: (n) => (n === 1 ? { status: 503 } : null),
  });
  assert.equal(await api.saveEntry(entry()), true);
  assert.equal(db.ops.length, 1, 'only the first write; the second look found it stored');
  assert.equal(db.rows('entries').length, 1);
});

test('save: errors a repeat cannot fix are returned at once (not signed in for it, bad data, rule says no)', async () => {
  for (const status of [400, 401, 403, 422, 500]) {
    const { api, db } = loadWithDb({ faults: () => ({ status }) });
    assert.equal(await api.saveEntry(entry()), false, String(status));
    assert.equal(db.ops.length, 1, String(status));
  }
});

test('save: gives up after three repeats and says so', async () => {
  const { api, db } = loadWithDb({ faults: () => REFUSED });
  assert.equal(await api.saveEntry(entry()), false);
  assert.equal(db.ops.length, 4);
  assert.equal(db.rows('entries').length, 0);
});

test('save: two saves of one entry never overlap and land in the order asked, even while the first is being repeated', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? REFUSED : null) });
  const first = api.saveEntry(entry({ food: 'first', updatedAt: '2026-10-11T10:00:01.000Z' }));
  const second = api.saveEntry(entry({ food: 'second', updatedAt: '2026-10-11T10:00:02.000Z' }));
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(db.ops.map((o) => o.values.food), ['first', 'first', 'second']);
  assert.equal(db.rows('entries')[0].food, 'second');
});

test('save: saves of different entries do not wait for each other', async () => {
  const { api, db } = loadWithDb();
  await Promise.all([api.saveEntry(entry({ id: 'a' })), api.saveEntry(entry({ id: 'b' }))]);
  assert.equal(db.rows('entries').length, 2);
});

test('save: a photo is uploaded once even if its reply was lost; the entry points at that one file', async () => {
  const { api, db } = loadWithDb({ uploadFaults: (n) => (n === 1 ? LOST_REPLY : null) });
  const photo = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 10, height: 10, size: 3 };
  assert.equal(await api.saveEntry(entry({ photos: [photo] })), true);
  assert.equal(db.objects.size, 1, 'one file stored, not two');
  const stored = db.rows('entries')[0].photos[0].path;
  assert.ok(db.objects.has(stored));
  assert.equal(db.uploads.length, 2, 'it was asked twice, the second answer "already exists" counted as done');
  assert.equal(new Set(db.uploads.map((u) => u.path)).size, 1, 'both tries used the same path');
});

// ---------- sharing ----------
const shareDb = (faults) => loadWithDb({ unique: { shares: [['entry_id', 'shared_with']] }, faults });

test('share: one entry can be shared with many different people', async () => {
  const { api, db } = shareDb();
  assert.equal(await api.shareEntry('e1', 'ann'), true);
  assert.equal(await api.shareEntry('e1', 'bob'), true);
  assert.equal(await api.shareEntry('e2', 'ann'), true);
  assert.equal(db.rows('shares').length, 3);
});

test('share: sharing the same entry with the same person again is not written twice, and is not an error', async () => {
  const { api, db } = shareDb();
  assert.equal(await api.shareEntry('e1', 'ann'), true);
  assert.equal(await api.shareEntry('e1', 'ann'), true, 'already shared = the wanted state exists');
  assert.equal(db.rows('shares').length, 1);
});

test('share: reply lost after it committed: still exactly one row, reported as shared', async () => {
  const { api, db } = shareDb((n) => (n === 1 ? LOST_REPLY : null));
  assert.equal(await api.shareEntry('e1', 'ann'), true);
  assert.equal(db.rows('shares').length, 1);
});

test('share: refused, then works: one row', async () => {
  const { api, db } = shareDb((n) => (n <= 2 ? REFUSED : null));
  assert.equal(await api.shareEntry('e1', 'ann'), true);
  assert.equal(db.rows('shares').length, 1);
});

test('share: even without the unique rule, the repeat reuses the same row id, so it cannot add a second row', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? LOST_REPLY : null) });   // no unique pair configured
  assert.equal(await api.shareEntry('e1', 'ann'), true);
  assert.equal(db.rows('shares').length, 1);
  assert.equal(new Set(db.ops.map((o) => o.values.id)).size, 1);
});

test('unshare: repeating a delete is harmless; sharing again afterwards works', async () => {
  const { api, db } = shareDb((n) => (n === 2 ? LOST_REPLY : null));
  await api.shareEntry('e1', 'ann');
  assert.equal(await api.unshareEntry('e1', 'ann'), true);
  assert.equal(db.rows('shares').length, 0);
  assert.equal(await api.shareEntry('e1', 'ann'), true);
  assert.equal(db.rows('shares').length, 1);
});

// ---------- things created with an id of their own ----------
test('create trip: reply lost after it committed: one trip, and the caller still gets it back', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? LOST_REPLY : null) });
  const trip = await api.createTrip('Goa', { city: 'Panaji' });
  assert.equal(db.rows('trips').length, 1);
  assert.equal(trip.name, 'Goa');
  assert.equal(trip.id, db.rows('trips')[0].id);
});

test('create wish: reply lost after it committed: one wish, and the caller still gets it back', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? LOST_REPLY : null) });
  const wish = await api.createWish({ title: 'Saffron', kind: 'place' });
  assert.equal(db.rows('wishlist').length, 1);
  assert.equal(wish.title, 'Saffron');
});

test('create invite: reply lost after it committed: one invite, and the caller gets its id', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? LOST_REPLY : null) });
  const id = await api.createInvite({ entryId: 'e1', email: 'a@b.c' });
  assert.equal(db.rows('invites').length, 1);
  assert.equal(id, db.rows('invites')[0].id);
});

test('create trip: refused three times in a row gives up with null and stores nothing', async () => {
  const { api, db } = loadWithDb({ faults: () => REFUSED });
  assert.equal(await api.createTrip('Goa'), null);
  assert.equal(db.rows('trips').length, 0);
});

// ---------- reactions ----------
const reactionDb = (faults, rows = []) => loadWithDb({ unique: { reactions: [['entry_id', 'user_id']] }, faults, tables: { reactions: rows } });

test('react: reply lost after it committed: one reaction, and it comes back in force', async () => {
  const { api, db } = reactionDb((n) => (n === 1 ? LOST_REPLY : null));
  const out = await api.toggleReaction('e1', 'love', null);
  assert.equal(db.rows('reactions').length, 1);
  assert.equal(out.kind, 'love');
  assert.equal(out.id, db.rows('reactions')[0].id);
});

test('react: a reaction already there from another device is used, set to the kind asked for, and not duplicated', async () => {
  const { api, db } = reactionDb(() => null, [{ id: 'old', entry_id: 'e1', user_id: 'user-me', kind: 'yum' }]);
  const out = await api.toggleReaction('e1', 'love', null);
  assert.deepEqual({ id: out.id, kind: out.kind }, { id: 'old', kind: 'love' });
  assert.equal(db.rows('reactions').length, 1);
  assert.equal(db.rows('reactions')[0].kind, 'love');
});

test('react: taking one back and changing its kind are repeated safely', async () => {
  const { api, db } = reactionDb((n) => (n === 1 ? LOST_REPLY : null), [{ id: 'r1', entry_id: 'e1', user_id: 'user-me', kind: 'yum' }]);
  assert.deepEqual(plain(await api.toggleReaction('e1', 'love', { id: 'r1', kind: 'yum' })), { id: 'r1', kind: 'love' });
  assert.equal(db.rows('reactions')[0].kind, 'love');
  const second = reactionDb((n) => (n === 1 ? LOST_REPLY : null), [{ id: 'r1', entry_id: 'e1', user_id: 'user-me', kind: 'love' }]);
  assert.equal(await second.api.toggleReaction('e1', 'love', { id: 'r1', kind: 'love' }), null);
  assert.equal(second.db.rows('reactions').length, 0);
});

// ---------- simple set-to-value and delete writes ----------
test('delete entry, trip, wish and a trip assignment survive a lost reply', async () => {
  const { api, db } = loadWithDb({
    tables: { entries: [{ id: 'e1', trip_id: null }], trips: [{ id: 't1' }], wishlist: [{ id: 'w1' }] },
    faults: (n) => (n % 2 === 1 ? LOST_REPLY : null),   // every first try loses its reply, every repeat works
  });
  assert.equal(await api.assignEntryToTrip('e1', 't1'), true);
  assert.equal(db.rows('entries')[0].trip_id, 't1');
  assert.equal(await api.deleteEntry('e1'), true);
  assert.equal(await api.deleteTrip('t1'), true);
  assert.equal(await api.deleteWish('w1'), true);
  assert.equal(db.rows('entries').length + db.rows('trips').length + db.rows('wishlist').length, 0);
});

test('place note: saved with the same stamp on every attempt, so a repeat is the same write', async () => {
  const { api, db } = loadWithDb({ faults: (n) => (n === 1 ? REFUSED : null) });
  assert.equal(await api.savePlaceNote('Saffron', 'garlic naan'), true);
  assert.equal(db.rows('place_notes').length, 1);
  assert.equal(db.ops[0].values.updated_at, db.ops[1].values.updated_at);
});

// ---------- the safety net: a new write has to be classified ----------
test('every write in the app goes through the helper, except these on purpose', () => {
  const allowed = [
    { file: 'engagement.js', text: "from('notifications').insert" },   // nudges: a duplicate nudge is worse than a missed one
    { file: 'track.js', text: "from('events').insert" },               // analytics: never worth a retry
    { file: 'storage.js', text: "delete().eq('owner_id', ownerId)" },  // import "replace": not atomic, not repeated blind
  ];
  const unclassified = [];
  for (const file of readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(new URL(`../js/${file}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\.(insert|update|upsert)\(|\.delete\(\)/g)) {
      const before = src.slice(0, m.index);
      const lineStart = before.lastIndexOf('\n') + 1;
      const statementStart = Math.max(before.lastIndexOf(';\n'), before.lastIndexOf('{\n'), before.lastIndexOf('}\n'));
      const inHelper = before.lastIndexOf('AteWithMeWrites.write(') > statementStart;
      const lineText = src.slice(Math.max(0, m.index - 80), m.index + 60);
      const isAllowed = allowed.some((a) => a.file === file && lineText.includes(a.text.split('.')[0]) && src.slice(Math.max(0, m.index - 120), m.index + 80).includes(a.text));
      const isComment = src.slice(lineStart, m.index).includes('//');
      if (!inHelper && !isAllowed && !isComment) unclassified.push(`${file}: ${src.slice(lineStart, m.index + m[0].length).trim()}`);
    }
  }
  assert.deepEqual(unclassified, [], 'classify each of these writes (give it a policy) or add it to the allowed list on purpose');
});

test('every page that loads storage.js or profile.js loads write-retry.js first', () => {
  const pages = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html'));
  let checked = 0;
  for (const page of pages) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    for (const script of ['js/storage.js', 'js/profile.js']) {
      const at = html.indexOf(script);
      if (at === -1) continue;
      const writes = html.indexOf('js/write-retry.js');
      assert.ok(writes !== -1 && writes < at, `${page} must load write-retry.js before ${script}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 20, `checked ${checked} script tags`);
});

// ---------- reporting a possible duplicate (migration 026 makes the database skip a pending repeat) ----------
// Stands in for the database function: two notifications for a first report, none while they are pending.
const reportRpc = (args, { rows }) => {
  const mine = { user_id: 'user-me', type: args.p_type, entry_id: args.p_my_entry_id, other_entry_id: args.p_other_entry_id, status: 'pending' };
  const theirs = { user_id: args.p_other_owner_id, type: args.p_type, entry_id: args.p_other_entry_id, other_entry_id: args.p_my_entry_id, status: 'pending' };
  for (const row of [mine, theirs]) {
    const exists = rows('notifications').some((r) => r.status === 'pending' && ['user_id', 'type', 'entry_id', 'other_entry_id'].every((k) => r[k] === row[k]));
    if (!exists) rows('notifications').push(row);
  }
  return { data: null, error: null, status: 200 };
};

test('report duplicate: reply lost after it committed: the repeat adds nothing, and it is reported as done', async () => {
  const { api, db } = loadWithDb({ rpcs: { report_possible_duplicate: reportRpc }, faults: (n) => (n === 1 ? LOST_REPLY : null) });
  assert.equal(await api.reportPossibleDuplicate('e1', 'other', 'e9', 'possible_duplicate', 'm'), true);
  assert.equal(db.rows('notifications').length, 2, 'one for each person, not four');
  assert.equal(db.ops.length, 2, 'it was sent twice');
});

test('report duplicate: refused twice, then works: still two notifications', async () => {
  const { api, db } = loadWithDb({ rpcs: { report_possible_duplicate: reportRpc }, faults: (n) => (n <= 2 ? REFUSED : null) });
  assert.equal(await api.reportPossibleDuplicate('e1', 'other', 'e9', 'possible_duplicate', 'm'), true);
  assert.equal(db.rows('notifications').length, 2);
});

test('report duplicate: a rule saying no (not your entry) is returned at once, not repeated', async () => {
  const { api, db } = loadWithDb({ rpcs: { report_possible_duplicate: () => ({ data: null, error: { code: 'P0001', message: 'not your entry' }, status: 400 }) } });
  assert.equal(await api.reportPossibleDuplicate('e1', 'other', 'e9', 'possible_duplicate', 'm'), false);
  assert.equal(db.ops.length, 1);
});

test('the two database functions that remove or claim things are still never repeated', async () => {
  const body = () => ({ data: null, error: { message: 'x' }, status: 503 });
  const { api, db } = loadWithDb({ rpcs: { resolve_duplicate_by_removing_mine: body } });
  assert.equal(await api.resolveDuplicateByRemovingMine('e1', 'e2', false), false);
  assert.equal(db.ops.length, 1, 'resolve_duplicate_by_removing_mine deletes the caller\'s entry, so a repeat is not safe');
  const src = readFileSync(new URL('../js/login.js', import.meta.url), 'utf8');
  assert.ok(!/AteWithMeWrites[^;]*claim_pending_invites/.test(src), 'claim_pending_invites stays unrepeated');
});
