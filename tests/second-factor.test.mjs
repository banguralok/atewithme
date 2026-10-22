// The second step of signing in (audit item 12.2): js/second-factor.js against a fake authenticator service. What matters: only a
// well-formed code is ever sent, the code is checked against the person's own verified authenticator, a half-finished setup never blocks
// a new one, and nothing is asked of a person who has no authenticator.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../js/second-factor.js', import.meta.url), 'utf8');

function load({ levels = { currentLevel: 'aal1', nextLevel: 'aal2' }, factors = { all: [], totp: [] }, verifyError = null, enrollResult, rpc, noMfa = false } = {}) {
  const calls = [];
  const mfa = {
    getAuthenticatorAssuranceLevel: async () => { calls.push(['level']); return { data: levels, error: null }; },
    listFactors: async () => { calls.push(['list']); return { data: factors, error: null }; },
    challengeAndVerify: async (a) => { calls.push(['verify', a]); return { data: {}, error: verifyError }; },
    enroll: async (a) => { calls.push(['enroll', a]); return enrollResult || { data: { id: 'new-factor', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABCD EFGH' } }, error: null }; },
    unenroll: async (a) => { calls.push(['unenroll', a]); return { error: null }; },
  };
  const ctx = vm.createContext({ supabaseClient: { auth: noMfa ? {} : { mfa }, rpc: rpc || (async () => ({ data: [], error: null })) }, document: {} });
  const api = vm.runInContext(`${SRC}\n;AteWithMeSecondFactor`, ctx);
  return { api, calls };
}
const verified = (id = 'f1') => ({ id, factor_type: 'totp', status: 'verified' });

test('a code is six digits, however it was typed; anything else is not a code', () => {
  const { api } = load();
  for (const [typed, want] of [['123456', '123456'], [' 123 456 ', '123456'], ['123-456', '123456'], ['000000', '000000']]) assert.equal(api.cleanCode(typed), want, typed);
  for (const bad of ['', '12345', '1234567', 'abcdef', '12 34 5a', '١٢٣٤٥٦', null, undefined, '123456; drop table', '1e5678']) assert.equal(api.cleanCode(bad), null, String(bad));
});

test('a session needs the code only when an authenticator is set up and the password is all it has passed so far', async () => {
  assert.equal(await load({ levels: { currentLevel: 'aal1', nextLevel: 'aal2' } }).api.needsCode(), true);
  assert.equal(await load({ levels: { currentLevel: 'aal2', nextLevel: 'aal2' } }).api.needsCode(), false, 'already passed');
  assert.equal(await load({ levels: { currentLevel: 'aal1', nextLevel: 'aal1' } }).api.needsCode(), false, 'no authenticator set up');
  assert.equal(await load({ noMfa: true }).api.needsCode(), false, 'no such service here: nothing is asked');
  const broken = load();
  broken.api.level = undefined;
  const { api } = load({ levels: null });
  assert.equal(await api.needsCode(), false, 'an unreadable answer asks nothing of the person');
});

test('a code is checked against the person\'s own verified authenticator, once cleaned', async () => {
  const { api, calls } = load({ factors: { all: [verified('mine')], totp: [verified('mine')] } });
  assert.deepEqual({ ...(await api.verify(' 123 456 ')) }, { ok: true });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find((c) => c[0] === 'verify'))), ['verify', { factorId: 'mine', code: '123456' }]);
});

test('with an unfinished authenticator listed first, the code is still checked against the verified one', async () => {
  const unfinished = { id: 'unfinished', factor_type: 'totp', status: 'unverified' };
  const { api, calls } = load({ factors: { all: [unfinished, verified('real')], totp: [unfinished, verified('real')] } });
  assert.equal((await api.verify('123456')).ok, true);
  assert.equal(JSON.parse(JSON.stringify(calls.find((c) => c[0] === 'verify')))[1].factorId, 'real');
});

test('a malformed code never reaches the service', async () => {
  const { api, calls } = load({ factors: { all: [verified()], totp: [verified()] } });
  const r = await api.verify('12345');
  assert.equal(r.ok, false);
  assert.match(r.message, /six digits/);
  assert.equal(calls.length, 0);
});

test('a wrong code, a rate limit and a missing authenticator each get a plain sentence', async () => {
  const f = { all: [verified()], totp: [verified()] };
  const wrong = await load({ factors: f, verifyError: { message: 'Invalid TOTP code entered' } }).api.verify('123456');
  assert.match(wrong.message, /didn't work.*newest code/);
  const limited = await load({ factors: f, verifyError: { message: 'Too many requests, rate limit exceeded' } }).api.verify('123456');
  assert.match(limited.message, /Too many tries/);
  const none = await load().api.verify('123456');
  assert.equal(none.ok, false);
  assert.match(none.message, /No authenticator app is set up/);
});

test('setting up removes an unfinished earlier attempt first, then gives the picture and the key', async () => {
  const unfinished = { id: 'old', factor_type: 'totp', status: 'unverified' };
  const { api, calls } = load({ factors: { all: [unfinished, verified('keep')], totp: [verified('keep')] } });
  const r = await api.startSetup();
  assert.equal(r.ok, true);
  assert.equal(r.factorId, 'new-factor');
  assert.equal(r.secret, 'ABCD EFGH');
  assert.match(r.qr, /^data:image\/svg\+xml/);
  const names = calls.map((c) => c[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter((c) => c[0] === 'unenroll'))), [['unenroll', { factorId: 'old' }]], 'only the unfinished one is removed, never the working one');
  assert.ok(names.indexOf('unenroll') < names.indexOf('enroll'));
});

test('a failed setup says so', async () => {
  const r = await load({ enrollResult: { data: null, error: { message: 'MFA enrollment is disabled' } } }).api.startSetup();
  assert.equal(r.ok, false);
  assert.ok(r.message);
});

test('finishing the setup needs a well-formed first code', async () => {
  const { api, calls } = load();
  assert.equal((await api.finishSetup('new-factor', 'nope')).ok, false);
  assert.equal(calls.length, 0);
  assert.equal((await api.finishSetup('new-factor', '654321')).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['verify', { factorId: 'new-factor', code: '654321' }]);
});

test('giving up a setup removes exactly the unfinished authenticator', async () => {
  const { api, calls } = load({ factors: { all: [verified('keep'), { id: 'half', factor_type: 'totp', status: 'unverified' }], totp: [verified('keep')] } });
  assert.equal((await api.cancelSetup('half')).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['unenroll', { factorId: 'half' }]]);
  assert.equal((await load().api.cancelSetup(undefined)).ok, true, 'nothing to give up: nothing done');
});

test('removing the authenticator removes the verified one, and nothing if there is none', async () => {
  const { api, calls } = load({ factors: { all: [verified('mine')], totp: [verified('mine')] } });
  assert.equal((await api.removeFactor()).ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter((c) => c[0] === 'unenroll'))), [['unenroll', { factorId: 'mine' }]]);
  const none = load();
  assert.equal((await none.api.removeFactor()).ok, true);
  assert.equal(none.calls.filter((c) => c[0] === 'unenroll').length, 0);
});

test('the admin page asks the database, and only someone on the admin list gets an answer', async () => {
  const on = load({ rpc: async (n) => ({ data: n === 'admin_second_factor_state' ? [{ required: true, enrolled: true, level: 'aal1' }] : null, error: null }) });
  assert.deepEqual({ ...(await on.api.adminState()) }, { required: true, enrolled: true, level: 'aal1' });
  assert.equal(await on.api.adminNeedsCode(), true, 'required and only the password so far');
  const passed = load({ rpc: async () => ({ data: [{ required: true, enrolled: true, level: 'aal2' }], error: null }) });
  assert.equal(await passed.api.adminNeedsCode(), false);
  const off = load({ rpc: async () => ({ data: [{ required: false, enrolled: false, level: 'aal1' }], error: null }) });
  assert.equal(await off.api.adminNeedsCode(), false, 'not required: nothing is asked');
  const stranger = load({ rpc: async () => ({ data: [], error: null }) });
  assert.equal(await stranger.api.adminState(), null);
  assert.equal(await stranger.api.adminNeedsCode(), false);
  const failing = load({ rpc: async () => ({ data: null, error: { message: 'x' } }) });
  assert.equal(await failing.api.adminNeedsCode(), false);
});

test('the sign-in page and the admin pages use it, and the page text promises nothing it does not do', () => {
  const login = readFileSync(new URL('../js/login.js', import.meta.url), 'utf8');
  assert.match(login, /AteWithMeSecondFactor\.needsCode\(\)/);
  assert.ok((login.match(/needsCode\(\)/g) || []).length >= 2, 'after the password, and when a half-signed-in session is already there');
  for (const f of ['insights.js', 'limits.js']) assert.match(readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'), /AteWithMeSecondFactor\.adminNeedsCode\(\)/, f);
  const card = readFileSync(new URL('../js/admin-second-factor.js', import.meta.url), 'utf8');
  assert.match(card, /admin_set_second_factor_required/);
  assert.ok(!/ordinary people|everyone/i.test(card), 'the card is for the admin only');
});
