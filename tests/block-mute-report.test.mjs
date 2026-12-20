// Hide, mute, block and report (audit item 6.3). Before this, a person could not decline, hide, block
// or report anything shared with them, and anyone could share with anyone without limit. The rules
// live in the database (supabase/migrations/031_block_mute_report.sql, exercised for real by the
// matrix in supabase/tests/harness.sql). These tests pin the app's half: that it calls the database
// the way the migration expects, that a refusal is never repeated, that the controls exist only
// where they should, and that the lists the app offers equal the lists the database accepts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStorage, plain, ME } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const MIGRATION = read('supabase/migrations/031_block_mute_report.sql').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const ENTRY_VIEW = read('js/entry-view.js');
const NOTIFICATIONS = read('js/notifications.js');

// ---------- the app calls the database the way the migration expects ----------
function recordingClient({ failWith = null } = {}) {
  const calls = [];
  const result = () => (failWith ? { data: null, error: failWith, status: failWith.status || 400 } : { data: null, error: null, status: 200 });
  const builder = (table) => {
    const filters = [];
    const q = {
      eq(col, val) { filters.push([col, val]); return q; },
      select() { return q; },
      order() { return q; },
      insert(row) { calls.push({ kind: 'insert', table, row }); return Promise.resolve(result()); },
      delete() { calls.push({ kind: 'delete', table, filters }); return q; },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    };
    return q;
  };
  return {
    calls,
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
    from: builder,
    rpc: (name, args) => { calls.push({ kind: 'rpc', name, args }); return Promise.resolve(result()); },
  };
}
const api = (client) => loadStorage(client).api;

test('blocking and muting call block_user with the right kind; the default is a block', async () => {
  const client = recordingClient();
  const storage = api(client);
  assert.equal(await storage.blockUser('p1'), true);
  assert.equal(await storage.blockUser('p2', 'mute'), true);
  assert.equal(await storage.blockUser('p3', 'anything else'), true);
  assert.deepEqual(plain(client.calls.map((c) => [c.name, c.args])), [
    ['block_user', { p_user: 'p1', p_kind: 'block' }],
    ['block_user', { p_user: 'p2', p_kind: 'mute' }],
    ['block_user', { p_user: 'p3', p_kind: 'block' }],
  ]);
  assert.equal(await storage.blockUser(null), false);
  assert.equal(client.calls.length, 3, 'no request for a missing person');
});

test('unblocking removes the row for that person only', async () => {
  const client = recordingClient();
  assert.equal(await api(client).unblockUser('p1'), true);
  assert.deepEqual(plain(client.calls), [{ kind: 'delete', table: 'blocks', filters: [['blocked_id', 'p1']] }]);
});

test('hiding a shared entry is a silent decline of that one share (the sender can never push it back)', async () => {
  const client = recordingClient();
  assert.equal(await api(client).hideSharedEntry('entry-9'), true);
  assert.deepEqual(plain(client.calls), [{ kind: 'rpc', name: 'decline_share', args: { p_entry: 'entry-9', p_block: false } }]);
});

test('a report carries the reporter, the person, the entry, a closed reason and a trimmed note', async () => {
  const client = recordingClient();
  const res = await api(client).reportUser({ userId: 'p1', entryId: 'entry-9', reason: 'harassment', note: `  ${'x'.repeat(600)}  ` });
  assert.deepEqual(plain(res), { ok: true, limited: false });
  const row = plain(client.calls[0].row);
  assert.equal(client.calls[0].table, 'reports');
  assert.deepEqual([row.reporter_id, row.reported_id, row.entry_id, row.reason], [ME, 'p1', 'entry-9', 'harassment']);
  assert.equal(row.note.length, 500);
  const empty = await api(recordingClient()).reportUser({ userId: 'p1', reason: 'spam', note: '   ' });
  assert.equal(empty.ok, true);
});

test('a report with an unknown reason or no person is refused without any request', async () => {
  const client = recordingClient();
  const storage = api(client);
  assert.equal((await storage.reportUser({ userId: 'p1', reason: 'because' })).ok, false);
  assert.equal((await storage.reportUser({ reason: 'spam' })).ok, false);
  assert.equal(client.calls.length, 0);
});

test('a failed report is never sent twice (a repeat would file it twice), and the daily limit is recognised', async () => {
  const flaky = recordingClient({ failWith: { message: 'service unavailable', status: 503 } });
  const res = await api(flaky).reportUser({ userId: 'p1', reason: 'spam' });
  assert.equal(res.ok, false);
  assert.equal(flaky.calls.length, 1, 'one attempt only');
  const limited = recordingClient({ failWith: { code: '54000', message: 'report_limit_reached', status: 400 } });
  assert.deepEqual(plain(await api(limited).reportUser({ userId: 'p1', reason: 'spam' })), { ok: false, limited: true });
});

test('the daily limit on sharing with new people is told apart from other refusals', async () => {
  const limited = api(recordingClient({ failWith: { code: '54000', message: 'share_limit_reached', status: 400 } }));
  assert.equal(await limited.shareEntry('e1', 'p1'), false);
  assert.equal(limited.shareRefusalReason(), 'limit');
  // a refusal for any other reason (including "they blocked you") says nothing special, on purpose
  const other = api(recordingClient({ failWith: { code: '42501', message: 'new row violates row-level security policy', status: 403 } }));
  assert.equal(await other.shareEntry('e1', 'p1'), false);
  assert.equal(other.shareRefusalReason(), null);
  // and the reason does not linger into the next attempt
  const ok = api(recordingClient());
  assert.equal(await ok.shareEntry('e1', 'p1'), true);
  assert.equal(ok.shareRefusalReason(), null);
});

test('the admin queue is read through its function and resolved with a closed set of actions', async () => {
  const client = recordingClient();
  const storage = api(client);
  await storage.listReports();
  await storage.resolveReport('r1', 'pause_sharing', 'checked');
  assert.deepEqual(plain(client.calls.map((c) => [c.name, c.args])), [
    ['admin_list_reports', null],   // no arguments
    ['admin_resolve_report', { p_id: 'r1', p_action: 'pause_sharing', p_note: 'checked' }],
  ]);
});

// ---------- the lists the app offers are the lists the database accepts ----------
test('the report reasons the app offers equal the ones the database accepts', () => {
  const inDb = [...(/reason\s+text not null check \(reason in \(([^)]*)\)\)/.exec(MIGRATION)[1]).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const storage = api(recordingClient());
  assert.deepEqual([...storage.REPORT_REASONS].sort(), inDb.sort());
  const options = [...ENTRY_VIEW.matchAll(/<option value="([a-z]+)">/g)].map((m) => m[1]);
  assert.deepEqual(options.sort(), inDb.sort(), 'the report form offers exactly those');
});

test('the limits in the app\'s message match the database', () => {
  assert.match(MIGRATION, /then 5 else 20 end/);
  assert.match(MIGRATION, /errcode = '54000'/);
  // The numbers are now set by the admin (migration 035), so the app's message must not quote them.
  assert.doesNotMatch(ENTRY_VIEW, /20 a day, 5 for a brand-new account/);
  assert.match(ENTRY_VIEW, /reached today's limit for sharing with new people\./);
  assert.match(MIGRATION, />= 20 then/, 'at most 20 reports a day');
});

// ---------- the rules in the migration ----------
test('blocks: only the blocker can see or undo their list, and adding goes through block_user', () => {
  assert.match(MIGRATION, /alter table public\.blocks enable row level security;/);
  assert.match(MIGRATION, /grant select, delete on public\.blocks to authenticated;/);
  assert.doesNotMatch(MIGRATION, /create policy[^;]*on public\.blocks for insert/i, 'no direct insert');
  assert.match(MIGRATION, /on public\.blocks for select using \(blocker_id = \(select auth\.uid\(\)\)\)/);
  assert.match(MIGRATION, /revoke all on function public\.block_user\(uuid, text\) from public, anon;/);
});

test('a block ends the shares both ways, and a mute does not', () => {
  assert.match(MIGRATION, /if p_kind = 'block' then[\s\S]*?delete from public\.shares[\s\S]*?end if;/);
  assert.match(MIGRATION, /\(shared_by = p_user and shared_with = \(select auth\.uid\(\)\)\)\s*or \(shared_by = \(select auth\.uid\(\)\) and shared_with = p_user\)/);
});

test('muted and blocked people\'s entries are hidden by the entries rule itself, for every page', () => {
  assert.match(MIGRATION, /create policy "entries: readable if shared with you" on public\.entries for select[\s\S]*?from public\.blocks b where b\.blocker_id = \(select auth\.uid\(\)\) and b\.blocked_id = entries\.owner_id/);
});

test('only a real block (not a mute) stops sharing and hides the blocker from search', () => {
  assert.match(MIGRATION, /b\.blocked_id = \(select auth\.uid\(\)\) and b\.kind = 'block'/);
  assert.match(MIGRATION, /and not public\.bb_is_blocked_by\(shared_with\)/);
  assert.match(MIGRATION, /using \(\(select auth\.role\(\)\) = 'authenticated' and not public\.bb_is_blocked_by\(id\)\)/);
});

test('the recipient may delete a share that points at them in the database (the app now uses decline_share instead); strangers still may not', () => {
  assert.match(MIGRATION, /for delete\s+using \(shared_by = \(select auth\.uid\(\)\) or shared_with = \(select auth\.uid\(\)\)\)/);
});

test('a muted sender\'s new shares stay silent, and the limit cannot be slipped past in one request', () => {
  assert.match(MIGRATION, /blocks b where b\.blocker_id = new\.shared_with and b\.blocked_id = new\.shared_by\) then\s+return new;/);
  assert.match(MIGRATION, /create trigger shares_throttle before insert on public\.shares\s+for each row/, 'a per-row trigger, not a policy, so one bulk insert is counted row by row');
  assert.match(MIGRATION, /create trigger reports_throttle before insert on public\.reports\s+for each row/);
  assert.match(MIGRATION, /if auth\.uid\(\) is distinct from new\.shared_by then\s+return new;/, 'a share made on someone\'s behalf (an accepted invite) is not limited');
});

test('reports: filed by the reporter about an entry they can see; read only by them and admins; never editable', () => {
  assert.match(MIGRATION, /alter table public\.reports enable row level security;/);
  assert.match(MIGRATION, /grant select, insert on public\.reports to authenticated;/);
  assert.match(MIGRATION, /reporter_id = \(select auth\.uid\(\)\)\s+and reported_id is not null\s+and \(entry_id is null or exists \(select 1 from public\.entries e where e\.id = reports\.entry_id\)\)/);
  assert.match(MIGRATION, /where public\.bb_is_admin\(\)/);
  assert.match(MIGRATION, /if not public\.bb_is_admin\(\) then\s+raise exception 'admin only' using errcode = '42501';/);
  assert.match(MIGRATION, /check \(reporter_id is distinct from reported_id\)/);
});

// ---------- where the controls appear ----------
test('the hide, mute, block and report controls are drawn for recipients only', () => {
  assert.match(ENTRY_VIEW, /const safetyHtml = !isOwner\s*\?/);
  for (const id of ['hide-share-btn', 'mute-btn', 'block-btn', 'report-btn', 'report-form', 'report-reason', 'report-note', 'report-also-block', 'report-send', 'safety-status']) {
    assert.ok(ENTRY_VIEW.includes(`id="${id}"`), `entry-view.js draws #${id}`);
    assert.ok(ENTRY_VIEW.includes(`'${id}'`), `entry-view.js wires #${id}`);
  }
});

test('every refusal explains what will happen and says the other person is not told', () => {
  assert.match(ENTRY_VIEW, /Hide this from your view\? \$\{who\} won't be told\./);
  assert.match(ENTRY_VIEW, /Mute \$\{who\}\?[^`]*They won't be told\./);
  assert.match(ENTRY_VIEW, /Block \$\{who\}\?[^`]*They won't be told\./);
  assert.match(NOTIFICATIONS, /They will not be told/);
});

test('a share notification offers Mute and Block without opening the entry; no other notification does', () => {
  assert.match(NOTIFICATIONS, /if \(n\.type === 'shared_with_you' && n\.otherUserId\) \{\s*extra = /);
  assert.equal((NOTIFICATIONS.match(/data-mute/g) || []).length >= 2, true);
  assert.match(NOTIFICATIONS, /AteWithMeStorage\.blockUser\(n\.otherUserId, kind\)/);
});

test('the profile page lists blocked and muted people with an undo; the Insights page shows the queue', () => {
  const profileHtml = read('profile.html');
  const profileJs = read('js/profile-page.js');
  assert.ok(profileHtml.includes('id="blocked-list"') && profileHtml.includes('id="blocked-status"'));
  assert.match(profileJs, /AteWithMeStorage\.listBlocks\(\)/);
  assert.match(profileJs, /AteWithMeStorage\.unblockUser\(btn\.dataset\.unblock\)/);
  const insightsHtml = read('insights.html');
  const insightsJs = read('js/insights.js');
  assert.ok(insightsHtml.includes('id="insights-reports"') && insightsHtml.includes('id="reports-status"'));
  assert.match(insightsJs, /kind: 'reports'[\s\S]{0,120}key: 'reports'/, 'the queue is read a page at a time (064)');
  assert.match(insightsJs, /AteWithMeStorage\.resolveReport\(btn\.dataset\.report, action\)/);
  assert.match(insightsJs, /data-action="pause_sharing"/);
  assert.match(insightsJs, /data-action="dismiss"/);
});
