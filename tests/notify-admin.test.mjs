// The server function that e-mails the admin alerts (supabase/functions/notify-admin, migration 068). The promises: only the scheduler can start
// it; with no mail key nothing is claimed or sent; one e-mail carries everything claimed, with a subject of fixed words only; a send that fails
// leaves the alerts to be tried again and never leaks the key; and nothing from a report can reach the subject or add a header or a recipient.
// Nothing here touches a network: the mail service is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const core = await import(new URL('../supabase/functions/notify-admin/core.mjs', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function fakeAdmin({ secretOk = true, rows = [], claimError = null } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'verify_cron_secret') return { data: secretOk, error: null };
      if (name === 'claim_admin_alerts') return claimError ? { data: null, error: claimError } : { data: rows, error: null };
      return { data: null, error: null };
    },
  };
}
const envOf = (extra = {}) => (name) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', RESEND_API_KEY: 're_secretkey123', ...extra }[name]);
const post = (headers = { 'x-cron-secret': 's3cret' }) => new Request('https://x.supabase.co/functions/v1/notify-admin', { method: 'POST', headers });
const mail = () => { const sent = []; return { sent, fetchImpl: async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status: 200 }); } }; };
const run = async (admin, { env = envOf(), fetchImpl = mail().fetchImpl, req = post() } = {}) => core.handleRequest(req, { env, createClient: () => admin, fetchImpl });
const names = (admin) => admin.calls.map((c) => c[0]);
const alert = (id, kind, body, created_at = '2026-12-13T10:05:00Z') => ({ id, kind, body, created_at });

test('only the scheduler can start it: no secret, a wrong secret, or the wrong method does nothing', async () => {
  const none = fakeAdmin();
  assert.equal((await run(none, { req: new Request('https://x/', { method: 'POST' }) })).status, 401);
  assert.deepEqual(names(none), [], 'without the header the database is not even asked');
  const wrong = fakeAdmin({ secretOk: false });
  assert.equal((await run(wrong, { req: post({ 'x-cron-secret': 'nope' }) })).status, 401);
  assert.deepEqual(names(wrong), ['verify_cron_secret'], 'a wrong secret claims nothing');
  assert.equal((await run(fakeAdmin(), { req: new Request('https://x/', { method: 'GET', headers: { 'x-cron-secret': 's3cret' } }) })).status, 405);
  assert.equal((await core.handleRequest(post(), { env: () => undefined, createClient: () => fakeAdmin(), fetchImpl: async () => null })).status, 500);
});

test('with no mail key it does nothing at all: nothing is claimed, nothing is sent', async () => {
  const admin = fakeAdmin({ rows: [alert(1, 'error', 'x')] });
  const m = mail();
  const res = await run(admin, { env: envOf({ RESEND_API_KEY: undefined }), fetchImpl: m.fetchImpl });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { sent: 0, configured: false });
  assert.deepEqual(names(admin), ['verify_cron_secret'], 'the queue is left exactly as it was');
  assert.equal(m.sent.length, 0);
});

test('one e-mail carries everything claimed, to the admin mailbox, and the alerts are marked sent', async () => {
  const admin = fakeAdmin({ rows: [alert(1, 'signup', '2 new accounts since the last check.'), alert(2, 'error', '1 error people hit'), alert(3, 'health', 'The job "x" failed.')] });
  const m = mail();
  const res = await run(admin, { fetchImpl: m.fetchImpl });
  assert.deepEqual(await res.json(), { sent: 3, configured: true });
  assert.equal(m.sent.length, 1, 'one e-mail, not one per alert');
  const { url, init, body } = m.sent[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.headers.Authorization, 'Bearer re_secretkey123');
  assert.deepEqual(body.to, ['admin.atewithme@gmail.com']);
  assert.equal(body.from, '8w/me alerts <alerts@atewithme.com>');
  assert.equal(body.subject, '8w/me alert: server problems, errors, new sign-ups');
  assert.ok(!('html' in body), 'plain text only');
  assert.match(body.text, /New sign-ups\n-+\n\[2026-12-13 10:05 UTC\] 2 new accounts/);
  assert.deepEqual(admin.calls.filter((c) => c[0] === 'finish_admin_alerts'), [['finish_admin_alerts', { p_ids: [1, 2, 3] }]]);
});

test('nothing waiting is a quiet success', async () => {
  const admin = fakeAdmin({ rows: [] });
  const m = mail();
  const res = await run(admin, { fetchImpl: m.fetchImpl });
  assert.deepEqual(await res.json(), { sent: 0, configured: true });
  assert.equal(m.sent.length, 0);
  assert.deepEqual(names(admin), ['verify_cron_secret', 'claim_admin_alerts']);
});

test('a send that fails leaves the alerts to be tried again, and the key never appears in what is kept or answered', async () => {
  for (const fetchImpl of [async () => new Response('{"message":"bad key re_secretkey123"}', { status: 403 }), async () => { throw new Error('network re_secretkey123'); }]) {
    const admin = fakeAdmin({ rows: [alert(5, 'error', 'x')] });
    const res = await run(admin, { fetchImpl });
    assert.equal(res.status, 502, 'the scheduler records a failed call, which the health alert looks for');
    const text = await res.text();
    const finish = admin.calls.find((c) => c[0] === 'finish_admin_alerts');
    assert.deepEqual(finish[1].p_ids, [5]);
    assert.ok(finish[1].p_error, 'an error is recorded so the alert is not marked sent');
    assert.ok(!JSON.stringify([finish, text]).includes('re_secretkey123'));
  }
});

test('nothing from a report can reach the subject, add a header, or change who gets the mail', async () => {
  const evil = 'x\r\nBcc: someone@else.example\r\nSubject: hacked\u0000\u2028done';
  const admin = fakeAdmin({ rows: [alert(1, 'error', evil)] });
  const m = mail();
  await run(admin, { fetchImpl: m.fetchImpl });
  const { body } = m.sent[0];
  assert.equal(body.subject, '8w/me alert: errors');
  assert.deepEqual(body.to, ['admin.atewithme@gmail.com']);
  assert.ok(!/[\r\u0000\u2028]/.test(body.text));
  assert.ok(!Object.keys(body).includes('bcc') && !Object.keys(body).includes('headers'));
});

test('the recipient can be changed with a secret, but only to something that is an address', async () => {
  const sendWith = async (extra) => { const m = mail(); await run(fakeAdmin({ rows: [alert(1, 'error', 'x')] }), { env: envOf(extra), fetchImpl: m.fetchImpl }); return m.sent[0].body; };
  assert.deepEqual((await sendWith({ ALERT_TO: 'me@example.com' })).to, ['me@example.com']);
  assert.deepEqual((await sendWith({ ALERT_TO: 'not an address, bcc:x@y.zz' })).to, ['admin.atewithme@gmail.com'], 'a mis-set secret falls back to the admin mailbox');
  assert.equal((await sendWith({ ALERT_FROM: '8w/me <alerts@atewithme.com>' })).from, '8w/me <alerts@atewithme.com>');
});

test('the entry point only wires secrets to the core, and the migration pins what the core relies on', () => {
  const index = read('supabase/functions/notify-admin/index.ts');
  assert.match(index, /handleRequest\(req, \{ env, createClient, fetchImpl: fetch\.bind\(globalThis\) \}\)/);
  assert.ok(!/eyJ[A-Za-z0-9_-]{20,}|re_[A-Za-z0-9]{16,}/.test(index + read('supabase/functions/notify-admin/core.mjs')), 'no key in the code');
  const sql = read('supabase/migrations/068_admin_alerts.sql');
  assert.match(sql, /grant\s+execute on function public\.claim_admin_alerts\(integer\) to service_role;/);
  assert.match(sql, /grant\s+execute on function public\.finish_admin_alerts\(bigint\[\], text\) to service_role;/);
  assert.match(sql, />= 10 then\s+return;/, 'the day\'s allowance of ten e-mails is counted in the database');
  assert.match(sql, /regexp_replace\(v_url, '\/send-push\$', '\/notify-admin'\)/);
});
