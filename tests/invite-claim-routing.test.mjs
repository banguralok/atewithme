// Where a person lands after following an invitation link, and what they are told when it cannot be used (migrations
// 037 and 040). The database decides what a claim returns; this is the sign-in page's reading of the answer, run for
// real with the answer faked.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const LOGIN_JS = readFileSync(new URL('../js/login.js', import.meta.url), 'utf8');
const src = /async function resolveRedirect\(fallback\) \{[\s\S]*?\n  \}\n\n  function showStatus/.exec(LOGIN_JS);
assert.ok(src, 'found resolveRedirect in login.js');
const body = src[0].replace(/\n\n  function showStatus$/, '');

async function follow({ inviteId = 'abc', rows, store = {} }) {
  const notices = [];
  const ctx = vm.createContext({
    inviteId,
    supabaseClient: { rpc: async (name, args) => { ctx.called = { name, args }; return { data: rows, error: null }; } },
    sessionStorage: { setItem: (k, v) => { notices.push([k, v]); } },
    encodeURIComponent,
  });
  vm.runInContext(`${body}\nthis.resolveRedirect = resolveRedirect;`, ctx);
  const where = await ctx.resolveRedirect('entries.html');
  return { where, notices, called: ctx.called };
}
const E = 'b1000000-0000-4000-8000-000000000001';

test('no invitation in the link: nothing is asked and the person goes where they were going', async () => {
  const out = await follow({ inviteId: null, rows: [] });
  assert.equal(out.where, 'entries.html');
  assert.equal(out.called, undefined);
});

test('the link\'s own id is what is sent to the database', async () => {
  const out = await follow({ rows: [] });
  assert.deepEqual(JSON.parse(JSON.stringify(out.called)), { name: 'claim_pending_invites', args: { p_invite_id: 'abc' } });
});

test('a request waiting goes to the bell; one already accepted opens the entry', async () => {
  assert.equal((await follow({ rows: [{ claimed_entry_id: E, share_status: 'pending' }] })).where, 'notifications.html');
  assert.equal((await follow({ rows: [{ claimed_entry_id: E, share_status: 'accepted' }] })).where, `entry-view.html?id=${E}`);
  assert.equal((await follow({ rows: [{ claimed_entry_id: E, share_status: null }] })).where, 'entries.html', 'a claim that made no share changes nothing');
});

test('an expired invitation leaves the expiry note and goes on', async () => {
  const out = await follow({ rows: [{ claimed_entry_id: null, share_status: 'expired' }] });
  assert.equal(out.where, 'entries.html');
  assert.deepEqual(out.notices, [['atewithme:notice', 'invite-expired']]);
});

test('an invitation for another email address leaves its own note and goes on', async () => {
  const out = await follow({ rows: [{ claimed_entry_id: null, share_status: 'other_email' }] });
  assert.equal(out.where, 'entries.html');
  assert.deepEqual(out.notices, [['atewithme:notice', 'invite-other-email']]);
});

test('"other address" is never taken for a claim, even when it comes first', async () => {
  const out = await follow({ rows: [{ claimed_entry_id: null, share_status: 'other_email' }, { claimed_entry_id: E, share_status: 'pending' }] });
  assert.equal(out.where, 'notifications.html', 'the real claim after it still counts');
  assert.deepEqual(out.notices, [], 'and no confusing note is left for the page they land on');
});

test('expired wins over "other address" when both are in the answer', async () => {
  const out = await follow({ rows: [{ claimed_entry_id: null, share_status: 'expired' }, { claimed_entry_id: null, share_status: 'other_email' }] });
  assert.deepEqual(out.notices, [['atewithme:notice', 'invite-expired']]);
});

test('an unexpected answer (nothing, a stranger\'s status) never breaks the sign-in', async () => {
  assert.equal((await follow({ rows: null })).where, 'entries.html');
  assert.equal((await follow({ rows: [{ claimed_entry_id: null, share_status: 'something-new' }] })).where, 'entries.html');
});
