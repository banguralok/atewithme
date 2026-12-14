// The server function that sends push notifications (supabase/functions/send-push). The promises: only the scheduler can start it; every
// queued push reaches every device of its person or is retried or dropped as it should be; a device the push service says is gone is
// removed; a missing key means "not switched on", never a crash or a lost message; and what is sent to Google and Apple is exactly what
// their documentation asks for, signed with the person's own key. Nothing here touches a network: the routes get a fake one.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';

const core = await import(new URL('../supabase/functions/send-push/core.mjs', import.meta.url));
const tr = await import(new URL('../supabase/functions/send-push/transports.mjs', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---------- a stand-in for the database ----------
function fakeAdmin({ secretOk = true, rows = [], claimError = null } = {}) {
  const calls = [];
  const admin = {
    calls,
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'verify_cron_secret') return { data: secretOk, error: null };
      if (name === 'claim_push_batch') return claimError ? { data: null, error: claimError } : { data: rows, error: null };
      return { data: null, error: null };
    },
  };
  return admin;
}
const envOf = (extra = {}) => (name) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service', ...extra }[name]);
const post = (headers = { 'x-cron-secret': 's3cret' }) => new Request('https://x.supabase.co/functions/v1/send-push', { method: 'POST', headers });
const run = async (admin, transports, req = post()) => core.handleRequest(req, { env: envOf(), createClient: () => admin, transports });
const row = (id, devices) => ({ id, user_id: 'u1', category: 'activity', title: 'Someone reacted to your entry', body: 'Open 8w/me to see who.', url: 'notifications.html', devices });
const dev = (id, kind) => ({ id, kind, token: `${kind}-token-${id}`, p256dh: 'k', auth: 'a' });
const names = (admin) => admin.calls.map((c) => c[0]);

test('only the scheduler can start it: no secret, a wrong secret, or the wrong method does nothing', async () => {
  const none = fakeAdmin();
  assert.equal((await run(none, {}, new Request('https://x/', { method: 'POST' }))).status, 401);
  assert.deepEqual(names(none), [], 'without the header the database is not even asked');
  const wrong = fakeAdmin({ secretOk: false });
  assert.equal((await run(wrong, {}, post({ 'x-cron-secret': 'nope' }))).status, 401);
  assert.deepEqual(names(wrong), ['verify_cron_secret'], 'a wrong secret claims nothing');
  assert.equal((await run(fakeAdmin(), {}, new Request('https://x/', { method: 'GET', headers: { 'x-cron-secret': 's3cret' } }))).status, 405);
  const notSetUp = await core.handleRequest(post(), { env: () => undefined, createClient: () => fakeAdmin(), transports: {} });
  assert.equal(notSetUp.status, 500);
});

test('a queued push goes to every device of the person, and is marked done', async () => {
  const sent = [];
  const transports = { web: async (d, p) => { sent.push(['web', d.token, p]); return 'ok'; }, android: async (d, p) => { sent.push(['android', d.token, p]); return 'ok'; } };
  const admin = fakeAdmin({ rows: [row(7, [dev('a', 'web'), dev('b', 'android')])] });
  const res = await run(admin, transports);
  assert.deepEqual(await res.json(), { claimed: 1, sent: 1, dropped: 0, retry: 0, unconfigured: 0 });
  assert.deepEqual(sent.map((s) => s[0]), ['web', 'android']);
  assert.deepEqual(sent[0][2], { title: 'Someone reacted to your entry', body: 'Open 8w/me to see who.', url: 'notifications.html' }, 'only the title, the words and the page: nothing else leaves');
  assert.deepEqual(admin.calls.filter((c) => c[0] === 'finish_push'), [['finish_push', { p_id: 7 }]]);
});

test('a device that is gone is removed, and the push still counts as sent if another device got it', async () => {
  const transports = { web: async () => 'gone', android: async () => 'ok' };
  const admin = fakeAdmin({ rows: [row(1, [dev('dead', 'web'), dev('live', 'android')])] });
  assert.equal((await (await run(admin, transports)).json()).sent, 1);
  assert.deepEqual(admin.calls.filter((c) => c[0] === 'drop_push_device'), [['drop_push_device', { p_id: 'dead' }]]);
  assert.deepEqual(admin.calls.filter((c) => c[0] === 'finish_push'), [['finish_push', { p_id: 1 }]]);
});

test('when every device is gone, or there is none, the push is finished and not tried again', async () => {
  const admin = fakeAdmin({ rows: [row(1, [dev('a', 'web')]), row(2, [])] });
  const res = await (await run(admin, { web: async () => 'gone' })).json();
  assert.equal(res.dropped, 2);
  assert.deepEqual(admin.calls.filter((c) => c[0] === 'finish_push').map((c) => c[1].p_error), [undefined, undefined], 'no error recorded: it is done');
});

test('a push that could not be delivered is left to be tried again, with the reason noted', async () => {
  const admin = fakeAdmin({ rows: [row(1, [dev('a', 'web')])] });
  const res = await (await run(admin, { web: async () => 'retry' })).json();
  assert.equal(res.retry, 1);
  const finish = admin.calls.find((c) => c[0] === 'finish_push');
  assert.match(finish[1].p_error, /try again/);
  const thrown = fakeAdmin({ rows: [row(1, [dev('a', 'web')])] });
  assert.equal((await (await run(thrown, { web: async () => { throw new Error('network down'); } })).json()).retry, 1, 'a route that throws is a retry, not a crash');
  const odd = fakeAdmin({ rows: [row(1, [dev('a', 'web')])] });
  assert.equal((await (await run(odd, { web: async () => 'maybe' })).json()).retry, 1, 'an answer nobody expected is a retry');
});

test('a kind of device with no keys is "not switched on": nothing is sent, nothing crashes, and the reason is noted', async () => {
  const admin = fakeAdmin({ rows: [row(1, [dev('a', 'ios')])] });
  const res = await (await run(admin, {})).json();
  assert.equal(res.unconfigured, 1);
  assert.match(admin.calls.find((c) => c[0] === 'finish_push')[1].p_error, /not switched on/);
  assert.equal(await core.deliver({ kind: 'sms' }, {}, { web: async () => 'ok' }), 'unconfigured');
  assert.equal(await core.deliver(null, {}, {}), 'unconfigured');
});

test('one bad push does not stop the rest, and a failure to read the queue is reported without sending anything', async () => {
  const seen = [];
  const transports = { web: async (d) => { seen.push(d.id); if (d.id === 'x') throw new Error('boom'); return 'ok'; } };
  const admin = fakeAdmin({ rows: [row(1, [dev('x', 'web')]), row(2, [dev('y', 'web')])] });
  const res = await (await run(admin, transports)).json();
  assert.deepEqual([res.retry, res.sent], [1, 1]);
  assert.deepEqual(seen, ['x', 'y']);
  const broken = fakeAdmin({ claimError: { message: 'db down' } });
  assert.equal((await run(broken, { web: async () => { throw new Error('must not be called'); } })).status, 500);
});

// ---------- Android: Firebase Cloud Messaging ----------
const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const rsaPem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' });
const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const ecPem = ec.privateKey.export({ type: 'pkcs8', format: 'pem' });
const decode = (s) => JSON.parse(Buffer.from(s, 'base64url').toString());

test('Android: it signs in to Google with the service account, then sends the message the way Firebase documents it', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') return new Response(JSON.stringify({ access_token: 'AT1', expires_in: 3600 }), { status: 200 });
    return new Response('{}', { status: 200 });
  };
  const account = { client_email: 'push@proj.iam.gserviceaccount.com', private_key: rsaPem, project_id: 'my-proj' };
  const send = tr.makeFcm({ serviceAccountJson: JSON.stringify(account), fetchImpl, subtle: crypto.webcrypto.subtle, now: () => 1_800_000_000_000 });
  assert.equal(await send({ token: 'dev-token-123' }, { title: 'T', body: 'B', url: 'notifications.html' }), 'ok');
  const [tokenCall, sendCall] = requests;
  const assertion = new URLSearchParams(tokenCall.init.body).get('assertion');
  const [h, c, sig] = assertion.split('.');
  assert.deepEqual(decode(h), { alg: 'RS256', typ: 'JWT' });
  const claims = decode(c);
  assert.equal(claims.iss, account.client_email);
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), rsa.publicKey, Buffer.from(sig, 'base64url')), 'signed with the account\'s own key');
  assert.equal(sendCall.url, 'https://fcm.googleapis.com/v1/projects/my-proj/messages:send');
  assert.equal(sendCall.init.headers.Authorization, 'Bearer AT1');
  assert.deepEqual(JSON.parse(sendCall.init.body), { message: { token: 'dev-token-123', notification: { title: 'T', body: 'B' }, data: { url: 'notifications.html' }, android: { priority: 'NORMAL' } } });
  await send({ token: 'dev-token-123' }, { title: 'T', body: 'B', url: 'x.html' });
  assert.equal(requests.filter((r) => r.url === 'https://oauth2.googleapis.com/token').length, 1, 'the access token is kept until shortly before it runs out');
});

test('Android: Firebase\'s answers become ok, gone, retry; and a missing or broken account means not switched on', async () => {
  const answer = (status, body = '{}') => async (url) => (url.includes('oauth2') ? new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 }), { status: 200 }) : new Response(body, { status }));
  const make = (fetchImpl) => tr.makeFcm({ serviceAccountJson: JSON.stringify({ client_email: 'e', private_key: rsaPem, project_id: 'p' }), fetchImpl, subtle: crypto.webcrypto.subtle });
  const d = { token: 't' }; const p = { title: 'a', body: 'b', url: 'c.html' };
  assert.equal(await make(answer(404))(d, p), 'gone');
  assert.equal(await make(answer(400, JSON.stringify({ error: { details: [{ errorCode: 'UNREGISTERED' }] } })))(d, p), 'gone');
  assert.equal(await make(answer(400, JSON.stringify({ error: { message: 'something else' } })))(d, p), 'retry');
  assert.equal(await make(answer(429))(d, p), 'retry');
  assert.equal(await make(answer(503))(d, p), 'retry');
  assert.equal(tr.makeFcm({ serviceAccountJson: undefined, fetchImpl: fetch, subtle: crypto.webcrypto.subtle }), null);
  assert.equal(tr.makeFcm({ serviceAccountJson: '{not json', fetchImpl: fetch, subtle: crypto.webcrypto.subtle }), null);
  assert.equal(tr.makeFcm({ serviceAccountJson: JSON.stringify({ client_email: 'e' }), fetchImpl: fetch, subtle: crypto.webcrypto.subtle }), null);
});

// ---------- iPhone: Apple's push service ----------
test('iPhone: it signs in to Apple with the team key and sends the message the way Apple documents it', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => { requests.push({ url, init }); return new Response('', { status: 200 }); };
  const apns = tr.makeApns({ keyP8: ecPem, keyId: 'KEY123', teamId: 'TEAM456', bundleId: 'com.alokbangur.atewithme', sandbox: false, fetchImpl, subtle: crypto.webcrypto.subtle, now: () => 1_800_000_000_000 });
  assert.equal(await apns({ token: 'abcdef0123456789' }, { title: 'T', body: 'B', url: 'entries.html' }), 'ok');
  const call = requests[0];
  assert.equal(call.url, 'https://api.push.apple.com/3/device/abcdef0123456789');
  assert.equal(call.init.headers['apns-topic'], 'com.alokbangur.atewithme');
  assert.equal(call.init.headers['apns-push-type'], 'alert');
  const [h, c, sig] = call.init.headers.authorization.replace('bearer ', '').split('.');
  assert.deepEqual(decode(h), { alg: 'ES256', typ: 'JWT', kid: 'KEY123' });
  assert.deepEqual(decode(c), { iss: 'TEAM456', iat: 1_800_000_000 });
  assert.ok(crypto.verify('SHA256', Buffer.from(`${h}.${c}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'signed with the team key');
  assert.deepEqual(JSON.parse(call.init.body), { aps: { alert: { title: 'T', body: 'B' }, sound: 'default' }, url: 'entries.html' });
  const sandbox = tr.makeApns({ keyP8: ecPem, keyId: 'k', teamId: 't', bundleId: 'b', sandbox: true, fetchImpl, subtle: crypto.webcrypto.subtle });
  await sandbox({ token: 'abcdef0123456789' }, { title: 'T', body: 'B', url: 'x.html' });
  assert.match(requests[1].url, /^https:\/\/api\.sandbox\.push\.apple\.com\//);
});

test('iPhone: Apple\'s answers become ok, gone, retry; and missing key parts mean not switched on', async () => {
  const make = (status, body = '') => tr.makeApns({ keyP8: ecPem, keyId: 'k', teamId: 't', bundleId: 'b', fetchImpl: async () => new Response(body, { status }), subtle: crypto.webcrypto.subtle });
  const d = { token: 'abcdef0123456789' }; const p = { title: 'a', body: 'b', url: 'c.html' };
  assert.equal(await make(410, JSON.stringify({ reason: 'Unregistered' }))(d, p), 'gone');
  assert.equal(await make(400, JSON.stringify({ reason: 'BadDeviceToken' }))(d, p), 'gone');
  assert.equal(await make(400, JSON.stringify({ reason: 'PayloadEmpty' }))(d, p), 'retry');
  assert.equal(await make(429)(d, p), 'retry');
  assert.equal(await make(500)(d, p), 'retry');
  for (const missing of ['keyP8', 'keyId', 'teamId', 'bundleId']) {
    const args = { keyP8: ecPem, keyId: 'k', teamId: 't', bundleId: 'b', fetchImpl: fetch, subtle: crypto.webcrypto.subtle, [missing]: '' };
    assert.equal(tr.makeApns(args), null, missing);
  }
});

// ---------- browsers ----------
test('browsers: only the browsers\' own push services are called, a gone subscription is removed, other failures are retried', async () => {
  const calls = [];
  const web = tr.makeWeb({ sendNotification: async (sub, body, opts) => { calls.push([sub, body, opts]); return {}; } });
  const good = { token: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'P', auth: 'A' };
  assert.equal(await web(good, { title: 'T', body: 'B', url: 'x.html' }), 'ok');
  assert.deepEqual(calls[0][0], { endpoint: good.token, keys: { p256dh: 'P', auth: 'A' } });
  assert.deepEqual(JSON.parse(calls[0][1]), { title: 'T', body: 'B', url: 'x.html' });
  assert.equal(calls[0][2].TTL, 86400);
  for (const bad of ['https://evil.example.com/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://169.254.169.254/x', '', undefined]) {
    assert.equal(await web({ token: bad, p256dh: 'P', auth: 'A' }, {}), 'gone', `${bad} is never called`);
  }
  assert.equal(calls.length, 1, 'only the good address was called');
  const errors = (statusCode) => tr.makeWeb({ sendNotification: async () => { const e = new Error('x'); e.statusCode = statusCode; throw e; } });
  assert.equal(await errors(410)(good, {}), 'gone');
  assert.equal(await errors(404)(good, {}), 'gone');
  assert.equal(await errors(429)(good, {}), 'retry');
  assert.equal(await errors(500)(good, {}), 'retry');
  assert.equal(tr.makeWeb({}), null);
});

test('the function file reads its keys from secrets only, sends nothing without them, and never writes a key into a reply', () => {
  const index = read('supabase/functions/send-push/index.ts');
  for (const name of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'FCM_SERVICE_ACCOUNT', 'APNS_KEY_P8', 'APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_BUNDLE_ID']) assert.ok(index.includes(`'${name}'`), name);
  assert.doesNotMatch(index, /-----BEGIN|sk_live|AAAA[0-9A-Za-z_-]{30}/, 'no key in the code');
  assert.match(index, /if \(!pub \|\| !priv\) return null;/);
  const coreSrc = read('supabase/functions/send-push/core.mjs');
  assert.match(coreSrc, /verify_cron_secret/);
  assert.doesNotMatch(coreSrc.replace(/\/\/.*$/gm, ''), /console\.|JSON\.stringify\(\s*(req|row|device)/, 'nothing about a person or a device is logged or echoed');
});
