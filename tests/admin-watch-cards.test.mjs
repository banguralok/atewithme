// The two cards at the bottom of the Insights page: signs of abuse (migration 041) and what admins did (042).
// What is shown is escaped text built from what the database returns; these pin the wording and the escaping.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const INSIGHTS_JS = readFileSync(new URL('../js/insights.js', import.meta.url), 'utf8');
const INSIGHTS_HTML = readFileSync(new URL('../insights.html', import.meta.url), 'utf8');
const { describeAbuseSignal, describeAuditRow } = vm.runInNewContext(
  `${INSIGHTS_JS}\n;({ describeAbuseSignal, describeAuditRow })`,
  { document: { addEventListener() {} }, console }
);
const plain = (v) => JSON.parse(JSON.stringify(v));

test('an abuse signal reads as what, who, detail, when', () => {
  assert.deepEqual(plain(describeAbuseSignal({ kind: 'share_burst', subject: 'Sam (1a2b3c4d)', detail: '34 shares in the last hour', n: 34, latest: '2026-10-22T03:04:05.678+00:00' })),
    ['Many shares at once', 'Sam (1a2b3c4d)', '34 shares in the last hour', '2026-10-22 03:04 UTC']);
  for (const kind of ['share_burst', 'invite_burst', 'entry_burst', 'new_account_burst', 'report_target', 'block_target']) {
    assert.notEqual(describeAbuseSignal({ kind, subject: 'x', detail: 'y' })[0], kind, `${kind} has a plain label`);
  }
  assert.equal(describeAbuseSignal({ kind: 'something_new', subject: null, detail: null })[0], 'something_new', 'a new kind still shows');
  assert.deepEqual(plain(describeAbuseSignal({ kind: 'share_burst', subject: null, detail: '', latest: null })).slice(1), ['—', '—', '']);
});

test('an audit row reads as when, who, what, about whom, detail', () => {
  const at = '2026-10-22T01:02:03+00:00';
  assert.deepEqual(plain(describeAuditRow({ at, actor: 'abcdef12-0000', actor_name: 'Alok', action: 'role.update', subject: 'u1', detail: { role: 'general', was: 'power' } })),
    ['2026-10-22 01:02 UTC', 'Alok', 'Changed a role', 'u1', 'general (was power)']);
  assert.equal(describeAuditRow({ at, actor: 'abcdef12-0000', actor_name: null, action: 'admin.added', subject: 'u', detail: {} })[1], 'abcdef12…', 'an erased admin shows as the start of their id');
  assert.equal(describeAuditRow({ at, actor: null, action: 'admin.added', subject: 'u', detail: {} })[1], 'Database', 'no actor means a change made in the database');
  assert.equal(describeAuditRow({ at, actor: null, action: 'limit.changed', subject: 'reactions', detail: { was: { enabled: true, per_hour: 60, per_day: null }, now: { enabled: false, per_hour: 61, per_day: 301 } } })[4],
    'enabled true, per hour 60 → enabled false, per hour 61, per day 301');
  assert.equal(describeAuditRow({ at, actor: null, action: 'weird.new', subject: 's', detail: { a: 1 } })[2], 'weird.new');
  assert.equal(describeAuditRow({ at, actor: null, action: 'weird.new', subject: 's', detail: { a: 'x'.repeat(500) } })[4].length <= 120, true, 'a long detail is cut');
  assert.equal(describeAuditRow({ at, actor: null, action: 'x', subject: null, detail: null })[3], '—');
});

test('the page has both cards, in the table style of the others, and the script fills them from the two functions', () => {
  for (const id of ['insights-abuse', 'abuse-status', 'insights-audit']) {
    assert.ok(INSIGHTS_HTML.includes(`id="${id}"`), id);
    assert.ok(INSIGHTS_JS.includes(`'${id}'`), `insights.js never looks up #${id}`);
  }
  assert.match(INSIGHTS_JS, /rpc\('admin_abuse_signals'\)/);
  assert.match(INSIGHTS_JS, /kind: 'audit'[\s\S]{0,200}describeAuditRow/, 'the audit card is read a page at a time (064) and drawn with describeAuditRow');
  assert.match(INSIGHTS_HTML, /Signs of abuse/);
  assert.match(INSIGHTS_HTML, /What admins did/);
});

test('both cards load on their own, so the rest of the page works before the migrations are applied', () => {
  const tail = INSIGHTS_JS.slice(INSIGHTS_JS.indexOf('// ---------- signs of abuse, and what admins did'));
  assert.match(tail, /try \{[\s\S]{0,400}rpc\('admin_abuse_signals'\)[\s\S]{0,600}is migration 041 applied\?/, 'the abuse card keeps its own error line');
  // the audit record is a section of its own: a failure shows in that section's error box, not in the others
  assert.match(INSIGHTS_JS, /audit: \[loadAudit\]/);
  assert.match(INSIGHTS_JS, /Couldn't load this part/);
});

test('every kind of action the database records has a plain sentence', () => {
  const sql = readFileSync(new URL('../supabase/migrations/042_admin_audit_log.sql', import.meta.url), 'utf8');
  const fromSql = ['role.insert', 'role.update', 'role.delete', 'admin.added', 'admin.removed', 'limit.changed', 'email_domain.blocked', 'email_domain.unblocked',
    'report.actioned', 'report.dismissed', 'sharing.paused_by_other', 'sharing.resumed_by_other'];
  for (const action of fromSql) {
    const label = describeAuditRow({ at: null, actor: null, action, subject: 's', detail: {} })[2];
    assert.notEqual(label, action, `${action} is worded`);
  }
  assert.match(sql, /'role\.' \|\| lower\(tg_op\)/);
  assert.match(sql, /'report\.' \|\| new\.status/);
  assert.equal(describeAuditRow({ at: null, actor: null, action: 'deletion_run.manual', subject: 's', detail: {} })[2], 'Ran account deletions by hand');
});
