// The sign-up link that opens the app instead of the website (first outside user's feedback, 2026-12-12).
// What is proved: the confirm page turns a well-formed emailed link into a session and sends the person on, and says so plainly
// for a used, damaged or foreign link; the app only ever follows OUR confirm page on OUR address; the site tells Apple which links
// open the app (served as JSON), and the app declares it. What a test cannot reach: Apple fetching the association file, iOS handing
// the link to the app, and the Supabase email template being changed (the owner does that in the dashboard, see RELEASE_NOTES.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const load = (file, name) => vm.runInNewContext(`${read(file)}\n;${name}`, { URL, URLSearchParams });
const Confirm = load('js/confirm.js', 'AteWithMeConfirm');
const Links = load('js/app-links.js', 'AteWithMeAppLinks');
const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f607182';

test('the confirm page reads only a well-formed link of ours', () => {
  assert.deepEqual({ ...Confirm.parse(`?token_hash=${HASH}&type=signup`) }, { tokenHash: HASH, type: 'signup', next: 'entries.html' });
  assert.equal(Confirm.parse(`?token_hash=${HASH}&type=recovery`).next, 'reset-password.html', 'a reset link goes to the new-password page');
  assert.equal(Confirm.parse(`?token_hash=${HASH}&type=magiclink`).next, 'entries.html');
  for (const bad of ['', '?', `?token_hash=${HASH}`, '?type=signup', `?token_hash=short&type=signup`, `?token_hash=${HASH}&type=admin`,
    `?token_hash=${HASH}&type=__proto__`, `?token_hash=${HASH}&type=toString`, `?token_hash=<script>&type=signup`, `?token_hash=${'x'.repeat(300)}&type=signup`]) {
    assert.equal(Confirm.parse(bad), null, `refused: ${bad.slice(0, 40)}`);
  }
});

test('verify: a good link gives a session and a next page; every failure is a plain message, never a thrown error', async () => {
  const calls = [];
  const client = (result) => ({ auth: { verifyOtp: async (a) => { calls.push(a); if (result instanceof Error) throw result; return result; } } });
  const ok = await Confirm.verify(client({ data: { session: { access_token: 'x' } }, error: null }), `?token_hash=${HASH}&type=signup`);
  assert.deepEqual({ ok: ok.ok, next: ok.next }, { ok: true, next: 'entries.html' });
  assert.deepEqual({ ...calls[0] }, { token_hash: HASH, type: 'signup' });

  const used = await Confirm.verify(client({ data: null, error: { message: 'Token has expired or is invalid' } }), `?token_hash=${HASH}&type=signup`);
  assert.equal(used.ok, false); assert.equal(used.message, Confirm.MESSAGES.used);
  const noSession = await Confirm.verify(client({ data: { session: null }, error: null }), `?token_hash=${HASH}&type=signup`);
  assert.equal(noSession.ok, false, 'no session means not signed in');
  const threw = await Confirm.verify(client(new Error('network')), `?token_hash=${HASH}&type=signup`);
  assert.equal(threw.ok, false); assert.equal(threw.message, Confirm.MESSAGES.used);

  const before = calls.length;
  const bad = await Confirm.verify(client({ data: { session: {} }, error: null }), '?type=signup');
  assert.equal(bad.ok, false); assert.equal(bad.message, Confirm.MESSAGES.bad);
  assert.equal(calls.length, before, 'a damaged link never reaches the server');
});

test('the confirm page removes the one-time token from the address once it has worked', () => {
  const js = read('js/confirm.js');
  assert.match(js, /replaceState\(null, '', window\.location\.pathname\)[\s\S]*location\.replace\(result\.next\)/);
});

test('the app follows only our confirm page on our own address', () => {
  assert.equal(Links.target(`https://atewithme.com/confirm?token_hash=${HASH}&type=signup`), `confirm.html?token_hash=${HASH}&type=signup`);
  assert.equal(Links.target(`https://atewithme.com/confirm.html?token_hash=${HASH}&type=signup`), `confirm.html?token_hash=${HASH}&type=signup`);
  assert.equal(Links.target(`https://www.atewithme.com/confirm?x=1`), 'confirm.html?x=1');
  for (const no of [null, undefined, '', 'confirm', 'not a url', 'http://atewithme.com/confirm?x=1', 'https://evil.com/confirm?x=1',
    'https://atewithme.com.evil.com/confirm?x=1', 'https://atewithme.com@evil.com/confirm?x=1', 'https://evil.com/?https://atewithme.com/confirm',
    'https://atewithme.com/entries.html', 'https://atewithme.com/confirm/../delete-account.html', 'javascript:alert(1)',
    'com.alokbangur.atewithme://login-callback?code=1', 'https://atewithme.netlify.app/confirm?x=1']) {
    assert.equal(Links.target(no), null, `not followed: ${no}`);
  }
});

test('in the app: a link that arrives while open, and the link that started the app, both go to the confirm page', async () => {
  const make = (launchUrl, pathname = '/entries.html') => {
    const listeners = {}; const replaced = [];
    const win = {
      location: { pathname, replace: (u) => replaced.push(u) },
      Capacitor: { isNativePlatform: () => true, registerPlugin: () => ({
        addListener: (name, fn) => { listeners[name] = fn; },
        getLaunchUrl: async () => (launchUrl ? { url: launchUrl } : undefined),
      }) },
    };
    return { win, listeners, replaced };
  };
  const link = `https://atewithme.com/confirm?token_hash=${HASH}&type=signup`;
  const open = make(null);
  assert.equal(await Links.start(open.win), true);
  open.listeners.appUrlOpen({ url: link });
  open.listeners.appUrlOpen({ url: 'https://evil.com/confirm?x=1' });
  open.listeners.appUrlOpen({});
  assert.deepEqual(open.replaced, [`confirm.html?token_hash=${HASH}&type=signup`], 'only ours, once');

  const cold = make(link);
  await Links.start(cold.win);
  assert.deepEqual(cold.replaced, [`confirm.html?token_hash=${HASH}&type=signup`], 'the link that started the app');

  const already = make(link, '/confirm.html');
  await Links.start(already.win);
  assert.deepEqual(already.replaced, [], 'already on the confirm page: no loop');

  // iOS reports the same launch link for the life of the app: after the confirm page has done its work and the person is on entries.html,
  // that link must NOT send them back to a used token (and, from there, round and round)
  const store = new Map();
  const session = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const first = make(link); first.win.sessionStorage = session;
  await Links.start(first.win);
  assert.equal(first.replaced.length, 1, 'followed the first time');
  const later = make(link, '/entries.html'); later.win.sessionStorage = session;
  await Links.start(later.win);
  later.listeners.appUrlOpen({ url: link });
  assert.deepEqual(later.replaced, [], 'the same link on a later page of the same session is not followed again');
  const another = `https://atewithme.com/confirm?token_hash=${HASH.slice(0, -1)}9&type=signup`;
  later.listeners.appUrlOpen({ url: another });
  assert.equal(later.replaced.length, 1, 'a different link (a new email) is still followed');
  const broken = make(link); broken.win.sessionStorage = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  await Links.start(broken.win);
  assert.equal(broken.replaced.length, 1, 'storage that refuses does not stop the link working');

  assert.equal(await Links.start({ location: { pathname: '/' }, Capacitor: { isNativePlatform: () => false } }), false, 'a browser does nothing');
  assert.equal(await Links.start({ location: { pathname: '/' } }), false);
});

test('Apple is told which links open the app: the file is valid, names the team and the app, covers /confirm, and is served as JSON', () => {
  const aasa = JSON.parse(read('.well-known/apple-app-site-association'));
  const detail = aasa.applinks.details[0];
  assert.deepEqual(detail.appIDs, ['667KU3FY2P.com.alokbangur.atewithme']);
  assert.deepEqual(detail.components.map((c) => c['/']), ['/confirm', '/confirm.html'], 'nothing else is handed to the app');
  assert.match(read('netlify.toml'), /for = "\/\.well-known\/apple-app-site-association"\s*\n\s*\[headers\.values\]\s*\n\s*Content-Type = "application\/json"/);
  assert.match(read('ios/App/App/App.entitlements'), /com\.apple\.developer\.associated-domains<\/key>\s*<array>\s*<string>applinks:atewithme\.com<\/string>/);
  assert.equal(JSON.parse(read('capacitor.config.json')).appId, 'com.alokbangur.atewithme', 'the id in the file is the app\'s');
});

test('the pages the app opens on carry the handler, and the confirm page loads only what it needs', () => {
  for (const page of ['index.html', 'login.html', 'entries.html']) assert.match(read(page), /<script src="js\/app-links\.js\?v=1"><\/script>/, page);
  assert.ok(read('service-worker.js').includes("'js/app-links.js'"), 'listed for offline use');
  const confirm = read('confirm.html');
  const scripts = [...confirm.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1].split('?')[0]);
  assert.deepEqual(scripts, ['js/vendor/supabase-js-2.118.0.js', 'js/escape.js', 'js/supabase-config.js', 'js/confirm.js']);
  assert.match(read('netlify.toml'), /for = "\/confirm\.html"/);
  assert.match(read('netlify.toml'), /for = "\/confirm"\n/);
});
