// Connections only (migration 034). The people directory used to be readable by every signed-in account,
// so anyone who signed up could list everyone. Now the database shows a person only themselves and their
// connections, a new person is reached by a request (an invitation that arrives as an offer), and the app
// has no way to search strangers. The rules themselves are exercised for real by the matrix in
// supabase/tests/harness.sql; these tests pin the migration's shape and the app's side.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readdirSync, readFileSync } from 'node:fs';
import { fakeClient, loadStorage, plain, ME } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (text) => text.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const MIGRATION = code(read('supabase/migrations/034_connections_only_directory.sql'));
const HARNESS = read('supabase/tests/harness.sql');
const jsFiles = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js'));

// ---------- the database ----------
test('the directory rule is one function, and it admits only me and my connections', () => {
  assert.match(MIGRATION, /create policy "profile_directory: you and your connections" on public\.profile_directory for select\s+using \(\(select auth\.role\(\)\) = 'authenticated' and public\.bb_can_see_person\(id\)\);/);
  assert.doesNotMatch(MIGRATION, /any signed-in user can read" on public\.profile_directory for select/, 'the open rule is gone');
  const fn = /function public\.bb_can_see_person[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(fn, /not public\.bb_is_blocked_by\(p_id\)/, 'someone who blocked you stays hidden');
  assert.match(fn, /p_id = \(select auth\.uid\(\)\)/, 'yourself');
  assert.match(fn, /s\.status = 'accepted'[\s\S]*?s\.shared_by = p_id and s\.shared_with = \(select auth\.uid\(\)\)[\s\S]*?s\.shared_by = \(select auth\.uid\(\)\) and s\.shared_with = p_id/, 'an accepted share, either direction');
  assert.match(fn, /s\.status = 'pending' and s\.shared_by = p_id and s\.shared_with = \(select auth\.uid\(\)\)/, 'whoever has an offer waiting for me, not the people I have offered to');
  assert.match(fn, /public\.blocks b where b\.blocker_id = \(select auth\.uid\(\)\) and b\.blocked_id = p_id/, 'people I blocked or muted, so I can undo it');
  assert.match(fn, /public\.sender_trust t where t\.recipient_id = \(select auth\.uid\(\)\) and t\.sender_id = p_id/);
  assert.doesNotMatch(fn, /status = 'declined'|status = 'pending' and s\.shared_by = \(select auth\.uid\(\)\)/, 'a declined or unanswered offer shows the recipient to nobody');
  assert.match(MIGRATION, /revoke all on function public\.bb_can_see_person\(uuid\) from public, anon;/);
});

test('following an invitation creates an offer, never access', () => {
  const claim = /create function public\.claim_pending_invites[\s\S]*?\n\$\$;/.exec(MIGRATION)[0];
  assert.match(claim, /returns table\(claimed_entry_id uuid, share_status text\)/);
  assert.match(claim, /set_config\('bb\.offer', '1', true\);\s+insert into public\.shares/);
  assert.match(claim, /set_config\('bb\.offer', '0', true\)/);
  assert.match(claim, /b\.blocker_id = me and b\.blocked_id = rec\.invited_by[\s\S]*?b\.blocker_id = rec\.invited_by and b\.blocked_id = me/, 'a block either way creates nothing');
  assert.match(claim, /exists \(select 1 from public\.entries where id = rec\.entry_id and owner_id = rec\.invited_by\)/, 'the 027 ownership check stays');
  assert.match(claim, /u\.email_confirmed_at is not null/, 'an unconfirmed address collects nothing');
  assert.match(MIGRATION, /revoke execute on function public\.claim_pending_invites\(uuid\) from public, anon;\s+grant execute on function public\.claim_pending_invites\(uuid\) to authenticated;/);
  const status = /function public\.shares_set_status\(\)[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(status, /current_setting\('bb\.offer', true\) = '1'[\s\S]*?then 'accepted' else 'pending' end/, 'pending unless the recipient already trusts the sender');
});

test('an offer is always announced, even when the recipient\'s own action created it', () => {
  const fn = /function public\.notify_entry_shared\(\)[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(fn, /auth\.uid\(\) is not distinct from new\.shared_with and new\.status <> 'pending'/);
  const pending = /if new\.status = 'pending' then([\s\S]*?)else/.exec(fn)[1];
  assert.doesNotMatch(pending, /v_food|entries\.food/, 'the offer still names the sender only');
});

test('invitations have a daily limit like shares do, counted row by row', () => {
  const fn = /function public\.invites_throttle\(\)[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(fn, /v_limit := case when .*then 5 else 20 end;/s);
  assert.match(fn, /errcode = '54000'/);
  assert.match(MIGRATION, /create trigger invites_throttle before insert on public\.invites\s+for each row/);
});

test('the matrix checks that a stranger sees nothing of anyone else in ANY table or view', () => {
  assert.match(HARNESS, /No open reads: a person with no connection and no data of their own \(kz\)/);
  assert.match(HARNESS, /has_table_privilege\('authenticated', c\.oid, 'select'\)/, 'it walks every relation a signed-in person can read, so a table added later is covered');
  assert.match(HARNESS, /relname in \('profile_directory', 'profiles'\) then '1' else '0'/);
});

// ---------- the app: no way to find a stranger ----------
test('there is no search of the directory any more, and nothing reads it without a list of ids', () => {
  const storage = read('js/storage.js');
  assert.doesNotMatch(storage, /searchDirectory|DIRECTORY_SEARCH|directoryPattern/);
  for (const file of jsFiles) {
    const src = read(`js/${file}`);
    if (file === 'storage.js') continue;
    assert.doesNotMatch(src, /\.from\('profile_directory'\)/, `${file} reads the directory directly`);
  }
  // inside storage.js: exactly two reads, one for named people and one for the connection list
  const reads = [...storage.matchAll(/\.from\('profile_directory'\)\s*\.select\('([^']*)'\)([^;]*?);/gs)];
  assert.equal(reads.length, 2);
  assert.ok(reads.some((m) => /\.in\('id', batch\)/.test(m[2])), 'by id');
  assert.ok(reads.some((m) => /\.order\('name'/.test(m[2])), 'the connection list');
  for (const m of reads) assert.equal(m[1], 'id, name, avatar', 'never more than name, avatar and id');
});

test('the connection list is the directory minus yourself, in name order, and fails soft', async () => {
  const rows = [
    { id: 'p2', name: 'Zed', avatar: '🙂' }, { id: ME, name: 'Me', avatar: '😎' }, { id: 'p1', name: 'Amy', avatar: '🙂' },
  ];
  const client = fakeClient({ tables: { profile_directory: rows } });
  const { api } = loadStorage(client);
  assert.deepEqual(plain(await api.listConnections()).map((p) => p.name), ['Amy', 'Zed']);
  assert.ok(client.requests.every((r) => !r.filters.some((f) => f.op === 'ilike')), 'no searching');
  const broken = loadStorage(fakeClient({ tables: { profile_directory: rows }, failRequests: [1, 2, 3, 4, 5, 6, 7, 8] }));
  assert.deepEqual(plain(await broken.api.listConnections()), []);
});

test('the share panel filters connections on the page and reaches new people by a request', () => {
  const view = read('js/entry-view.js');
  assert.doesNotMatch(view, /searchDirectory|Start typing a name|Type at least/);
  assert.match(view, /AteWithMeStorage\.listConnections\(\)/);
  assert.match(view, /Share with someone you're connected to/);
  assert.match(view, /Share with someone new/);
  assert.match(view, /They get a request to connect first: they see nothing of yours until they accept, and they can decline\./);
  assert.match(view, /Choose from your contacts/);
  assert.match(view, /id="invite-send-btn">Send request</);
  // a device without a contact picker says so instead of hiding the option silently
  assert.match(view, /can't open your contact list from here, so type their phone number or email/);
  // the waiting list only says what the sender already knows
  assert.match(view, /opened it — waiting for them to accept/);
  assert.match(view, /✅ connected/);
});

test('the wishlist suggests names from connections, not from a search', () => {
  const wish = read('js/wishlist.js');
  assert.doesNotMatch(wish, /searchDirectory|DIRECTORY_SEARCH/);
  assert.match(wish, /AteWithMeStorage\.listConnections\(\)/);
});

test('the request message names the sender and nothing about the meal', () => {
  const ctx = vm.createContext({});
  vm.runInContext(`${read('js/invite.js')}\nthis.msg = AteWithMeInvite.buildMessage;`, ctx);
  const text = ctx.msg({ senderName: 'Alok', food: 'a very private dinner', url: 'https://x.test/login.html?invite=1' });
  assert.match(text, /^Alok would like to share a food memory with you on 8w\/me\./);
  assert.match(text, /accept or decline: https:\/\/x\.test\/login\.html\?invite=1$/);
  assert.doesNotMatch(text, /private dinner/);
});

test('signing in from an invitation lands where the request can be answered', () => {
  const login = read('js/login.js');
  assert.match(login, /claimed\.share_status === 'accepted'\) return `entry-view\.html\?id=/);
  assert.match(login, /claimed\.share_status === 'pending'\) return 'notifications\.html';/);
  assert.doesNotMatch(login, /return claimedEntryId \?/, 'no longer opens the entry unconditionally');
});

test('the app picks up invitations addressed to the member\'s email once per session', async () => {
  const calls = [];
  const client = { rpc: (name, args) => { calls.push([name, args]); return Promise.resolve({ data: [], error: null }); } };
  const store = new Map();
  const sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  const { api } = loadStorage(client, { sessionStorage });
  assert.equal(await api.sweepInvitations(), true);
  assert.equal(await api.sweepInvitations(), false, 'the second call in the same session does nothing');
  assert.deepEqual(plain(calls), [['claim_pending_invites', null]]);
  assert.match(read('js/partials.js'), /AteWithMeStorage\.sweepInvitations\(\)/);
});

test('the daily limit on invitations is reported, not shown as a generic failure', async () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    from: () => ({
      insert: () => ({ select: () => ({ single: () => Promise.resolve({ data: null, error: { code: '54000', message: 'invite_limit_reached', status: 400 } }) }) }),
    }),
  };
  const { api } = loadStorage(client);
  assert.equal(await api.createInvite({ entryId: 'e1', phone: '+15550000000' }), null);
  assert.equal(api.shareRefusalReason(), 'limit');
});
