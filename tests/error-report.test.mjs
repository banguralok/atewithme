// The error reporter on the device side (js/error-report.js; migration 068, audit row 18.91). The promises: it tells the admin about bugs and
// nothing else; what it sends carries no one's address, e-mail, id, token or query string; it never raises an error of its own; it stays quiet
// when nobody is signed in, when the phone is offline, for browser noise, for the same error twice, and past five in one page load; and every
// page that signs people in carries it.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SRC = read('js/error-report.js');
const plain = (v) => JSON.parse(JSON.stringify(v));

// A page with a person (or nobody) signed in, and the two event hooks the reporter installs.
function load({ session = { user: 'x' }, rpcResult = { error: null }, rpcThrows = false, sessionThrows = false, noClient = false, online = true, path = '/entries.html', platform = null, search = '?token_hash=SECRETSECRETSECRETSECRETSECRETSECRET#frag' } = {}) {
  const calls = { rpc: [], getSession: 0 };
  const listeners = {};
  const client = {
    auth: { getSession: async () => { calls.getSession += 1; if (sessionThrows) throw new Error('boom'); return { data: { session } }; } },
    rpc: async (name, args) => { calls.rpc.push([name, args]); if (rpcThrows) throw new Error('network'); return rpcResult; },
  };
  const location = { href: `https://atewithme.com${path}${search}`, origin: 'https://atewithme.com', pathname: path, search };
  const window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    Capacitor: platform ? { getPlatform: () => platform } : undefined,
  };
  const ctx = vm.createContext({ window, location, navigator: { onLine: online }, URL, console, setTimeout, Promise });
  if (!noClient) ctx.supabaseClient = client;
  vm.runInContext(`${SRC}\n;globalThis.__R = AteWithMeErrorReport;`, ctx);
  return { R: ctx.__R, calls, listeners, ctx, location };
}
const settle = () => new Promise((r) => setTimeout(r, 15));

test('blanking: addresses, e-mails, ids, long codes and long numbers never leave the device', () => {
  const { R } = load();
  assert.equal(
    R.scrub('fail at https://atewithme.com/confirm?token_hash=abc for a.b@c.com id 123e4567-e89b-12d3-a456-426614174000 call 9876543210 key ' + 'x'.repeat(40)),
    'fail at [url] for [email] id [id] call [number] key [token]');
  assert.equal(R.scrub('a\nb\tc\u0000d'), 'a b c d');
  assert.equal(R.scrub('x y '.repeat(200)).length, 240);
  assert.equal(R.scrub(null), '');
  assert.equal(R.scrub('see capacitor://localhost/x and data:text/html;base64,AAAA'), 'see [url] and [data]');
});

test('the script is named only for a file of this site, as path:line', () => {
  const { R } = load();
  assert.equal(R.sourceOf('https://atewithme.com/js/entries-list.js', 42), 'js/entries-list.js:42');
  assert.equal(R.sourceOf('https://atewithme.com/js/entries-list.js?v=3', 7), 'js/entries-list.js:7');
  assert.equal(R.sourceOf('https://evil.example/js/x.js', 1), 'unknown');
  assert.equal(R.sourceOf('chrome-extension://abc/inject.js', 1), 'unknown');
  assert.equal(R.sourceOf('', 1), 'unknown');
  assert.equal(R.sourceOf('https://atewithme.com/js/a.js', 'x'), 'js/a.js');
});

test('a signed-in person\'s error is sent once, with the page path only (never the query or the #part) and nothing else', async () => {
  const { R, calls } = load({ platform: 'ios' });
  assert.equal(await R.report({ message: 'x is not a function', filename: 'https://atewithme.com/js/entries-list.js', line: 10, kind: 'error' }), true);
  assert.deepEqual(plain(calls.rpc), [['report_client_error', { p_page: '/entries.html', p_source: 'js/entries-list.js:10', p_message: 'x is not a function', p_kind: 'error', p_platform: 'ios' }]]);
  assert.ok(!JSON.stringify(calls.rpc).includes('SECRET') && !JSON.stringify(calls.rpc).includes('token_hash'));
  assert.deepEqual(Object.keys(calls.rpc[0][1]).sort(), ['p_kind', 'p_message', 'p_page', 'p_platform', 'p_source'], 'no account, no user agent, no address');
});

test('nobody signed in: nothing is sent', async () => {
  const { R, calls } = load({ session: null });
  assert.equal(await R.report({ message: 'boom', filename: 'https://atewithme.com/js/a.js', line: 1 }), false);
  assert.equal(calls.rpc.length, 0);
});

test('the same error twice in one visit is sent once; past five different ones nothing more is sent', async () => {
  const { R, calls } = load();
  for (let i = 0; i < 3; i += 1) await R.report({ message: 'same', filename: 'https://atewithme.com/js/a.js', line: 1 });
  assert.equal(calls.rpc.length, 1);
  for (let i = 0; i < 10; i += 1) await R.report({ message: `different ${i}`, filename: 'https://atewithme.com/js/a.js', line: 1 });
  assert.equal(calls.rpc.length, 5, 'five in all for this page load');
});

test('noise nobody can act on is not sent: extensions, "Script error.", a dropped network, a cancelled request, being offline', async () => {
  const { R, calls } = load();
  for (const message of ['Script error.', 'Script error', 'ResizeObserver loop limit exceeded', 'Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'The operation was aborted.', 'AbortError: x', 'The Internet connection appears to be offline.', '']) {
    assert.equal(await R.report({ message, filename: 'https://atewithme.com/js/a.js', line: 1 }), false, message);
  }
  assert.equal(await R.report({ message: 'real bug', filename: 'chrome-extension://abc/x.js', line: 1 }), false, 'a browser extension');
  assert.equal(await R.report({ message: 'real bug', filename: 'moz-extension://abc/x.js', line: 1 }), false);
  assert.equal(calls.rpc.length, 0);
  const off = load({ online: false });
  assert.equal(await off.R.report({ message: 'real bug', filename: 'https://atewithme.com/js/a.js', line: 1 }), false);
  assert.equal(off.calls.rpc.length, 0);
});

test('reporting never raises an error: a failing network, a failing session, no client at all, or odd input', async () => {
  for (const opts of [{ rpcThrows: true }, { sessionThrows: true }, { noClient: true }, { rpcResult: { error: { message: 'x' } } }]) {
    const { R } = load(opts);
    await assert.doesNotReject(R.report({ message: 'boom', filename: 'https://atewithme.com/js/a.js', line: 1 }));
    await assert.doesNotReject(R.report({}));
    await assert.doesNotReject(R.report({ message: { not: 'a string' }, filename: 42, line: {} }));
  }
});

test('both browser events are listened for, and a strange event cannot make the handler throw', async () => {
  const { listeners, calls } = load();
  assert.equal(typeof listeners.error, 'function');
  assert.equal(typeof listeners.unhandledrejection, 'function');
  listeners.error({ message: 'from the event', filename: 'https://atewithme.com/js/b.js', lineno: 9 });
  listeners.unhandledrejection({ reason: new Error('a promise failed') });
  await settle();
  assert.equal(calls.rpc.length, 2);
  assert.equal(calls.rpc[0][1].p_kind, 'error');
  assert.equal(calls.rpc[1][1].p_kind, 'promise');
  assert.equal(calls.rpc[1][1].p_message, 'a promise failed');
  for (const odd of [null, undefined, {}, { reason: null }, { reason: 42 }, { reason: { message: 5 } }, { message: null }]) {
    assert.doesNotThrow(() => listeners.error(odd));
    assert.doesNotThrow(() => listeners.unhandledrejection(odd));
  }
});

test('every page that signs people in loads the reporter straight after the Supabase settings, and no other page does (the confirm page, which handles a one-time link, loads only what it needs)', () => {
  const pages = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html'));
  let withConfig = 0;
  for (const f of pages) {
    const html = read(f);
    const hasConfig = html.includes('<script src="js/supabase-config.js"></script>');
    const hasReport = html.includes('js/error-report.js');
    if (f === 'confirm.html') {
      assert.ok(!hasReport, 'confirm.html loads only what it needs (tests/app-link-confirm.test.mjs)');
    } else if (hasConfig) {
      withConfig += 1;
      assert.ok(html.includes('<script src="js/supabase-config.js"></script>\n<script src="js/error-report.js"></script>'), `${f}: the reporter must follow supabase-config.js`);
    } else {
      assert.ok(!hasReport, `${f}: no Supabase settings, so nothing to report to`);
    }
  }
  assert.ok(withConfig >= 29);
});

test('the offline shell carries it, and the page security rules already allow it (own scripts only)', () => {
  assert.match(read('service-worker.js'), /'js\/error-report\.js'/);
  const toml = read('netlify.toml');
  assert.match(toml, /script-src 'self'/);
  assert.ok(!/error-report/.test(toml), 'no special rule for it');
  assert.ok(!/eval\(|new Function|document\.write|innerHTML/.test(SRC), 'it builds no HTML and runs no text as code');
  assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(SRC), 'it keeps nothing on the device');
});
