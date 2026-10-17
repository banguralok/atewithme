// Accept-first sharing (audit item 6.3, "Option A on top of B"). A share from someone you have not said
// yes to is an OFFER: it gives no access to the entry, its photos, or the sender's places and dates until
// it is accepted. The rules live in the database (supabase/migrations/032_accept_first_sharing.sql,
// exercised for real by the matrix in supabase/tests/harness.sql). These tests pin the app's half and the
// parts of the migration that must never quietly change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeClient, loadStorage, plain, ME } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (text) => text.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const MIGRATION = code(read('supabase/migrations/032_accept_first_sharing.sql'));
const VALUE_CHECKS = code(read('supabase/migrations/030_value_checks.sql'));
const NOTIFICATIONS = read('js/notifications.js');
const ENTRY_VIEW = read('js/entry-view.js');
const STORAGE = read('js/storage.js');
const EDGE_FUNCTION = read('supabase/functions/run-scheduled-deletions/index.ts');

// ---------- the app calls the database the way the migration expects ----------
function recordingClient() {
  const calls = [];
  const builder = (table) => {
    const filters = [];
    const q = {
      eq(col, val) { filters.push([col, val]); return q; },
      select() { return q; },
      order() { return q; },
      delete() { calls.push({ kind: 'delete', table, filters }); return q; },
      then(resolve, reject) { return Promise.resolve({ data: [], error: null, status: 200 }).then(resolve, reject); },
    };
    return q;
  };
  return {
    calls,
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    from: builder,
    rpc: (name, args) => { calls.push({ kind: 'rpc', name, args }); return Promise.resolve({ data: null, error: null, status: 200 }); },
  };
}
const api = (client) => loadStorage(client).api;

test('accepting calls accept_share, once for this share or "always" for this person', async () => {
  const client = recordingClient();
  const storage = api(client);
  assert.equal(await storage.acceptShare('e1', false), true);
  assert.equal(await storage.acceptShare('e2', true), true);
  assert.equal(await storage.acceptShare(null, true), false);
  assert.deepEqual(plain(client.calls.map((c) => [c.name, c.args])), [
    ['accept_share', { p_entry: 'e1', p_always: false }],
    ['accept_share', { p_entry: 'e2', p_always: true }],
  ]);
});

test('declining calls decline_share, with or without blocking the sender', async () => {
  const client = recordingClient();
  const storage = api(client);
  assert.equal(await storage.declineShare('e1'), true);
  assert.equal(await storage.declineShare('e2', true), true);
  assert.deepEqual(plain(client.calls.map((c) => [c.name, c.args])), [
    ['decline_share', { p_entry: 'e1', p_block: false }],
    ['decline_share', { p_entry: 'e2', p_block: true }],
  ]);
});

test('"always accept" is listed from, and ended through, the person\'s own trusted list', async () => {
  const client = recordingClient();
  const storage = api(client);
  assert.deepEqual(plain(await storage.listTrusted()), []);
  assert.equal(await storage.stopTrusting('p1'), true);
  assert.deepEqual(plain(client.calls), [{ kind: 'delete', table: 'sender_trust', filters: [['sender_id', 'p1']] }]);
});

test('the sender sees "accepted" or "waiting"; a declined offer reads as waiting too', async () => {
  const rows = [
    { entry_id: 'e1', shared_with: 'a', status: 'accepted' },
    { entry_id: 'e1', shared_with: 'b', status: 'pending' },
    { entry_id: 'e1', shared_with: 'c', status: 'declined' },
    { entry_id: 'e2', shared_with: 'd', status: 'accepted' },
  ];
  const statuses = await api(fakeClient({ tables: { shares: rows } })).getShareStatuses('e1');
  assert.deepEqual(plain([...statuses]), [['a', 'accepted'], ['b', 'waiting'], ['c', 'waiting']]);
});

test('only accepted shares count as connections or as "shared with you"', async () => {
  const rows = [
    { id: '1', entry_id: 'e1', shared_by: ME, shared_with: 'a', status: 'accepted', created_at: '2026-01-01T00:00:00Z' },
    { id: '2', entry_id: 'e2', shared_by: ME, shared_with: 'b', status: 'pending', created_at: '2026-01-02T00:00:00Z' },
    { id: '3', entry_id: 'e3', shared_by: ME, shared_with: 'c', status: 'declined', created_at: '2026-01-03T00:00:00Z' },
    { id: '4', entry_id: 'e4', shared_by: ME, shared_with: 'd', created_at: '2026-01-04T00:00:00Z' },        // from before 032: no status = accepted
    { id: '5', entry_id: 'e5', shared_by: 'x', shared_with: ME, status: 'accepted', created_at: '2026-01-05T00:00:00Z' },
    { id: '6', entry_id: 'e6', shared_by: 'y', shared_with: ME, status: 'pending', created_at: '2026-01-06T00:00:00Z' },
  ];
  const storage = api(fakeClient({ tables: { shares: rows } }));
  assert.deepEqual(plain(await storage.listMyShares()).map((s) => s.userId), ['a', 'd']);
  assert.deepEqual(plain(await storage.listSharesToMe()).map((s) => s.entryId), ['e5']);
});

// ---------- the rules in the migration ----------
test('a share carries a status; every existing share stays accepted and existing relationships stay trusted', () => {
  assert.match(MIGRATION, /add column if not exists status text not null default 'accepted'\s+check \(status in \('pending', 'accepted', 'declined'\)\)/);
  assert.match(MIGRATION, /insert into public\.sender_trust \(recipient_id, sender_id\)\s+select distinct s\.shared_with, s\.shared_by from public\.shares s/);
});

test('a share is pending unless the recipient trusts the sender, and the sender cannot choose', () => {
  const fn = /create or replace function public\.shares_set_status\(\)[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(fn, /auth\.uid\(\) is not distinct from new\.shared_by and new\.shared_with <> new\.shared_by/);
  assert.match(fn, /then 'accepted' else 'pending' end/);
  assert.match(fn, /new\.status := 'accepted'/, 'on someone\'s behalf, or by the database owner, it stands');
  assert.match(MIGRATION, /create trigger shares_set_status before insert on public\.shares\s+for each row/);
  assert.doesNotMatch(MIGRATION, /create policy[^;]*on public\.shares for update/i, 'no update rule: nobody can edit a share into "accepted"');
});

test('trust: only the recipient can see or end their list, and it is only ever given by accept_share', () => {
  assert.match(MIGRATION, /alter table public\.sender_trust enable row level security;/);
  assert.match(MIGRATION, /grant select, delete on public\.sender_trust to authenticated;/);
  assert.doesNotMatch(MIGRATION, /on public\.sender_trust for insert/i);
  assert.match(MIGRATION, /on public\.sender_trust for select using \(recipient_id = \(select auth\.uid\(\)\)\)/);
  assert.match(MIGRATION, /if p_always then\s+insert into public\.sender_trust/);
});

test('every rule that read a share as permission now needs an ACCEPTED one', () => {
  assert.match(MIGRATION, /create policy "entries: readable if shared with you"[\s\S]*?s\.shared_with = \(select auth\.uid\(\)\) and s\.status = 'accepted'/);
  assert.match(MIGRATION, /create policy "photos: readable if the entry is shared with you" on storage\.objects[\s\S]*?s\.status = 'accepted'/);
  const view = /create or replace view public\.entry_signatures as[\s\S]*?;\n/.exec(MIGRATION)[0];
  assert.match(view, /s\.status = 'accepted'/);
  assert.match(view, /from public\.blocks b/, 'and never across a block or a mute');
});

test('the offer notification names the sender and nothing about the entry', () => {
  const fn = /create or replace function public\.notify_entry_shared\(\)[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  const pending = /if new\.status = 'pending' then([\s\S]*?)else/.exec(fn)[1];
  assert.match(pending, /'share_request'/);
  assert.match(pending, /wants to share a meal with you/);
  assert.doesNotMatch(pending, /v_food|entries\.food/, 'the dish title never appears in an offer');
  assert.match(fn, /tg_op = 'UPDATE'/, 'accepting or declining clears the offer from the bell');
});

test('the notification types the database allows are the previous list plus share_request', () => {
  const list = (text) => [...(/notifications_type_chk\s+check \(type in \(([^)]*)\)\)/.exec(text)[1]).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(list(MIGRATION).sort(), [...list(VALUE_CHECKS), 'share_request'].sort());
});

test('accepting only touches the caller\'s own pending offers; declining is silent and cannot be pushed back', () => {
  assert.match(MIGRATION, /where entry_id = p_entry and shared_with = \(select auth\.uid\(\)\) and status = 'pending'/);
  assert.match(MIGRATION, /raise exception 'no pending offer' using errcode = 'P0002'/);
  assert.match(MIGRATION, /update public\.shares set status = 'declined'/, 'a declined share stays on record, so sharing it again does nothing');
  assert.match(MIGRATION, /revoke all on function public\.accept_share\(uuid, boolean\) from public, anon;/);
  assert.match(MIGRATION, /revoke all on function public\.decline_share\(uuid, boolean\) from public, anon;/);
});

test('a block or a mute ends "always accept", and unmuting brings waiting offers to notice', () => {
  const fn = /create or replace function public\.block_user[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(fn, /delete from public\.sender_trust where recipient_id = \(select auth\.uid\(\)\) and sender_id = p_user/);
  assert.match(fn, /delete from public\.reactions r/, 'the reactions fix from 031 is kept');
  assert.match(MIGRATION, /create trigger blocks_after_delete after delete on public\.blocks/);
});

// ---------- the app ----------
test('an offer card offers four choices and never links to the entry before it is accepted', () => {
  const card = /async function buildOfferCard[\s\S]*?\n  async function buildCard/.exec(NOTIFICATIONS)[0];
  for (const attr of ['data-accept', 'data-accept-always', 'data-decline', 'data-decline-block']) assert.ok(card.includes(attr), attr);
  assert.match(card, /AteWithMeStorage\.acceptShare\(n\.entryId, false\)/);
  assert.match(card, /AteWithMeStorage\.acceptShare\(n\.entryId, true\)/);
  assert.match(card, /AteWithMeStorage\.declineShare\(n\.entryId, false\)/);
  assert.match(card, /AteWithMeStorage\.declineShare\(n\.entryId, true\)/);
  const firstRender = /card\.innerHTML = `[\s\S]*?`;/.exec(card)[0];
  assert.doesNotMatch(firstRender, /entry-view\.html/, 'nothing links to an entry that cannot be opened yet');
  assert.match(card, /settled\(`<div>✅ Accepted\.\$\{seeIt\}/, 'the link appears only once accepted');
  assert.match(card, /They are not told if you decline/);
});

test('an offer is never moved to the archive, and opening an entry does not mark offers as seen', () => {
  assert.match(NOTIFICATIONS, /isOfferType\(n\) \|\| new Date\(n\.createdAt\)\.getTime\(\) >= cutoff/);
  assert.match(NOTIFICATIONS, /!isOfferType\(n\) && new Date\(n\.createdAt\)\.getTime\(\) < cutoff/);
  const seen = /markEntryNotificationsSeen[\s\S]*?\.in\('type', \[([^\]]*)\]\)/.exec(STORAGE)[1];
  assert.doesNotMatch(seen, /share_request/);
});

test('always accepting settles every other offer card from that person; blocking removes them', () => {
  assert.match(NOTIFICATIONS, /const othersFromSender = \(\) =>/);
  assert.match(NOTIFICATIONS, /othersFromSender\(\)\.forEach\(\(\{ el, other \}\) => \{\s*other\.status = 'dismissed';/);
  assert.match(NOTIFICATIONS, /gone\(true\)/);
});

test('the share panel marks people who have not accepted yet and says what the mark means', () => {
  assert.match(ENTRY_VIEW, /id="share-waiting-note"/);
  assert.match(ENTRY_VIEW, /⏳ means they haven't accepted yet/);
  assert.match(ENTRY_VIEW, /AteWithMeStorage\.getShareStatuses\(entry\.id\)/);
  assert.match(ENTRY_VIEW, /statuses\.get\(c\.dataset\.userId\) === 'waiting'/);
  assert.match(ENTRY_VIEW, /refreshWaiting\(\);\s*\n\s*\} else \{/, 'refreshed after every new share, since whether it waits depends on who it is');
});

test('the profile page lists the people you always accept, with a way back to "ask me each time"', () => {
  assert.ok(read('profile.html').includes('id="trusted-list"'));
  const js = read('js/profile-page.js');
  assert.match(js, /AteWithMeStorage\.listTrusted\(\)/);
  assert.match(js, /AteWithMeStorage\.stopTrusting\(btn\.dataset\.untrust\)/);
});

test('account deletion hands an entry only to someone who accepted it, and stops if shares cannot be read', () => {
  assert.match(EDGE_FUNCTION, /\.eq\('status', 'accepted'\)/);
  assert.match(EDGE_FUNCTION, /if \(sharesErr\) throw new Error\(/);
  assert.doesNotMatch(EDGE_FUNCTION, /const \{ data: shares \} = await/, 'a failed read must not look like "nobody was shared it"');
});
