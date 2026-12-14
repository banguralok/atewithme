// "Continue with Google" (js/social-login.js, migration 052). The promises: a sign-in is only finished when this page started it and the
// provider's one-time code is exchanged with the proof key made at the start; a link that something else sends is ignored; where to go
// afterwards is a page of this app and never another site; the second client leaves nothing behind and never revokes the session it
// handed over; and the pieces the phones need (the link scheme, the two plugins) are in place and agree with the script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SOCIAL_JS = read('js/social-login.js');
const LOGIN_HTML = read('login.html');

const SCHEME = 'com.alokbangur.atewithme://login-callback';
const NOW = Date.UTC(2026, 10, 7, 10, 0, 0);

function memoryStore(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get length() { return Object.keys(data).length; },
    key: (i) => Object.keys(data)[i] ?? null,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

// A page, the two clients and (optionally) a phone. `exchange` answers exchangeCodeForSession.
function load({ platform = null, plugins = {}, location = 'https://atewithme.com/login.html', exchange, signIn, storage = {}, noBrowser = false, settings } = {}) {
  const store = memoryStore(storage);
  const calls = { createClient: [], signIn: [], exchange: [], setSession: [], browserOpen: [], browserClose: [], listeners: [], replaceState: [], fetch: [] };
  const url = new URL(location);
  const win = {
    localStorage: store,
    location: { href: url.href, origin: url.origin, pathname: url.pathname },
    history: { replaceState: (...a) => calls.replaceState.push(a) },
  };
  if (platform) {
    const all = {
      Browser: { open: async (o) => { calls.browserOpen.push(o); }, close: async () => { calls.browserClose.push(1); } },
      App: { addListener: (name, fn) => { calls.listeners.push({ name, fn }); return {}; }, getLaunchUrl: async () => plugins.launchUrl ?? null },
    };
    if (noBrowser) delete all.Browser;
    win.Capacitor = { isNativePlatform: () => true, getPlatform: () => platform, Plugins: all };
  }
  const oauthAuth = {
    signInWithOAuth: async (a) => { calls.signIn.push(a); return signIn ? signIn(a) : { data: { provider: a.provider, url: 'https://x.supabase.co/auth/v1/authorize?provider=google' }, error: null }; },
    exchangeCodeForSession: async (code) => {
      calls.exchange.push(code);
      // the real client keeps the session it was given under its storage key
      store.setItem('atewithme-oauth', '{"session":1}');
      return exchange ? exchange(code) : { data: { session: { access_token: 'AT', refresh_token: 'RT', user: { id: 'u1' } } }, error: null };
    },
  };
  const ctx = vm.createContext({
    window: win, URL, URLSearchParams, Date: class extends Date { static now() { return NOW; } }, JSON, Number, Promise, Object, Array, String, Error, setTimeout,
    SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
    fetch: async (url, init) => { calls.fetch.push({ url: String(url), init }); if (settings instanceof Error) throw settings; return settings === undefined ? { ok: true, json: async () => ({ external: { google: true } }) } : settings; },
    supabase: { createClient: (u, k, o) => { calls.createClient.push({ u, k, o }); return { auth: oauthAuth }; } },
    supabaseClient: { auth: { setSession: async (t) => { calls.setSession.push(t); return { data: { session: { ...t, user: { id: 'u1' } } }, error: null }; } } },
  });
  vm.runInContext(`${SOCIAL_JS}\nthis.S = AteWithMeSocial;`, ctx);
  return { S: ctx.S, win, store, calls };
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const saved = (store) => JSON.parse(store.getItem('atewithme:oauth-return'));

test('only Google is offered for now, and a provider that is not offered is refused before anything is stored', async () => {
  const { S, store, calls } = load();
  assert.deepEqual(plain(S.providers()), ['google']);
  assert.equal(S.isEnabled('apple'), false, 'Apple waits for the developer account and the Supabase provider');
  assert.equal(S.isEnabled('facebook'), false);
  const r = await S.start('apple', {});
  assert.equal(r.ok, false);
  assert.equal(store.getItem('atewithme:oauth-return'), null);
  assert.equal(calls.signIn.length, 0);
});

test('the website: leaves for the provider and comes back to login.html, with the proof key flow and a client of its own', async () => {
  const { S, store, calls } = load();
  const r = await S.start('google', { redirect: 'entry.html?id=7', invite: 'a1b2c3d4-0000-4000-8000-000000000001' });
  assert.equal(r.ok, true);
  assert.equal(calls.createClient.length, 1);
  assert.deepEqual(plain(calls.createClient[0].o.auth), { flowType: 'pkce', storageKey: 'atewithme-oauth', autoRefreshToken: false, detectSessionInUrl: false });
  const ask = calls.signIn[0];
  assert.equal(ask.provider, 'google');
  assert.equal(ask.options.redirectTo, 'https://atewithme.com/login.html', 'no query on the address given to the provider (its allow-list matches it)');
  assert.equal(ask.options.skipBrowserRedirect, false);
  assert.equal(ask.options.queryParams.prompt, 'select_account', 'the person chooses which Google account');
  const keep = saved(store);
  assert.equal(keep.redirect, 'entry.html?id=7');
  assert.equal(keep.invite, 'a1b2c3d4-0000-4000-8000-000000000001');
  assert.equal(keep.at, NOW);
});

test('where to go afterwards is a page of this app: anything else is dropped when it is saved', async () => {
  for (const bad of ['https://evil.test/x', '//evil.test/x', 'javascript:alert(1)', '/entries.html', '../x.html', 'entries', '', null, 5]) {
    const { S, store } = load();
    await S.start('google', { redirect: bad, invite: '../../x' });
    const keep = saved(store);
    assert.equal(keep.redirect, null, `${String(bad)} is not a page of this app`);
    assert.equal(keep.invite, null, 'an invitation id is letters, digits and dashes only');
  }
  const { S, store } = load();
  await S.start('google', { redirect: 'entry.html?id=7#top' });
  assert.equal(saved(store).redirect, 'entry.html?id=7#top');
});

test('a saved return that is stale or tampered with does not count as a sign-in waiting', () => {
  const stale = JSON.stringify({ at: NOW - 16 * 60 * 1000, redirect: 'entries.html', invite: null });
  assert.equal(load({ storage: { 'atewithme:oauth-return': stale } }).S.isWaiting(), false);
  assert.equal(load({ storage: { 'atewithme:oauth-return': '{not json' } }).S.isWaiting(), false);
  assert.equal(load({ storage: { 'atewithme:oauth-return': JSON.stringify({ redirect: 'entries.html' }) } }).S.isWaiting(), false, 'no time, no sign-in');
  assert.equal(load({ storage: { 'atewithme:oauth-return': JSON.stringify({ at: NOW + 3600 * 1000 }) } }).S.isWaiting(), false, 'not from the future');
  const fresh = JSON.stringify({ at: NOW - 60 * 1000, redirect: 'evil', invite: null });
  const { S } = load({ storage: { 'atewithme:oauth-return': fresh } });
  assert.equal(S.isWaiting(), true);
  assert.equal(plain(S.takeReturn()).redirect, null, 'a bad page name read back is dropped too');
  assert.equal(S.isWaiting(), false, 'taking it removes it');
});

test('the apps: the sign-in opens in the phone\'s own browser and comes back by the app\'s own link', async () => {
  for (const platform of ['ios', 'android']) {
    const { S, calls } = load({ platform });
    const r = await S.start('google', { redirect: 'entries.html' });
    assert.equal(r.ok, true, platform);
    assert.equal(calls.signIn[0].options.redirectTo, SCHEME);
    assert.equal(calls.signIn[0].options.skipBrowserRedirect, true, 'the page is not navigated away: the browser is opened instead');
    assert.deepEqual(plain(calls.browserOpen), [{ url: 'https://x.supabase.co/auth/v1/authorize?provider=google' }]);
  }
});

test('the apps: if the phone\'s browser cannot be opened, nothing is left saved and the person is told', async () => {
  const noPlugin = load({ platform: 'ios', noBrowser: true });
  const a = await noPlugin.S.start('google', {});
  assert.equal(a.ok, false);
  assert.equal(noPlugin.store.getItem('atewithme:oauth-return'), null);
  const noUrl = load({ platform: 'android', signIn: async () => ({ data: { url: null }, error: null }) });
  const b = await noUrl.S.start('google', {});
  assert.equal(b.ok, false);
  assert.equal(noUrl.store.getItem('atewithme:oauth-return'), null);
  const refused = load({ signIn: async () => ({ data: null, error: { message: 'provider is not enabled' } }) });
  const c = await refused.S.start('google', {});
  assert.equal(c.ok, false);
  assert.match(c.reason, /Try again, or use your email/);
  assert.equal(refused.store.getItem('atewithme:oauth-return'), null);
});

test('the callback is read from our own link or our own sign-in page, and from nothing else', () => {
  const { S } = load();
  assert.deepEqual(plain(S.parseCallback(`${SCHEME}?code=abc`)), { code: 'abc', error: null, errorCode: null, description: null });
  assert.equal(S.parseCallback(`${SCHEME}#code=abc`).code, 'abc', 'the code may arrive in the fragment');
  assert.equal(S.parseCallback(`${SCHEME}?error=access_denied&error_description=nope`).error, 'access_denied');
  assert.equal(S.parseCallback(`${SCHEME}#error=server_error&error_code=unexpected_failure&error_description=Database+error+saving+new+user`).errorCode, 'unexpected_failure');
  assert.equal(S.parseCallback('https://atewithme.com/login.html?code=abc').code, 'abc');
  assert.equal(S.parseCallback('com.alokbangur.atewithme://somewhere-else?code=abc'), null, 'another path of the app is not the callback');
  assert.equal(S.parseCallback('com.other.app://login-callback?code=abc'), null, 'another app\'s scheme');
  assert.equal(S.parseCallback('https://evil.test/login.html?code=abc'), null, 'another site\'s sign-in page');
  assert.equal(S.parseCallback('https://atewithme.com/entries.html?code=abc'), null, 'a code on any other page of ours is not a sign-in');
  assert.equal(S.parseCallback(`${SCHEME}`), null, 'neither a code nor an error');
  assert.equal(S.parseCallback('not a url'), null);
  assert.equal(S.parseCallback(undefined), null);
});

test('finishing: the code is exchanged, the session goes to the ordinary client, and the second client leaves nothing behind', async () => {
  const { S, store, calls } = load({ storage: { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000, redirect: 'entry.html?id=7', invite: null }), 'atewithme-oauth-code-verifier': 'v', 'atewithme:theme': 'dark', 'sb-main-auth-token': 'keep' } });
  const result = await S.complete(S.parseCallback('https://atewithme.com/login.html?code=abc'));
  assert.equal(result.ok, true);
  assert.deepEqual(plain(calls.exchange), ['abc']);
  assert.deepEqual(plain(calls.setSession), [{ access_token: 'AT', refresh_token: 'RT' }], 'only the two tokens are handed over');
  assert.equal(result.context.redirect, 'entry.html?id=7');
  assert.equal(store.getItem('atewithme:oauth-return'), null, 'the waiting record is used up');
  assert.equal(store.getItem('atewithme-oauth'), null, 'the copy of the session is wiped');
  assert.equal(store.getItem('atewithme-oauth-code-verifier'), null, 'and the proof key');
  assert.equal(store.getItem('atewithme:theme'), 'dark', 'nothing else in storage is touched');
  assert.equal(store.getItem('sb-main-auth-token'), 'keep', 'least of all the ordinary client\'s session');
});

test('finishing never signs the session out on the server (that would revoke what was just handed over)', () => {
  assert.doesNotMatch(SOCIAL_JS, /signOut\s*\(/);
});

test('a callback with no sign-in waiting is somebody else\'s link: nothing is exchanged or touched', async () => {
  const { S, calls, store } = load({ storage: { 'sb-main-auth-token': 'keep' } });
  const result = await S.complete(S.parseCallback('https://atewithme.com/login.html?code=abc'));
  assert.deepEqual(plain(result), { ok: false, ignored: true });
  assert.equal(calls.exchange.length, 0);
  assert.equal(calls.setSession.length, 0);
  assert.equal(store.getItem('sb-main-auth-token'), 'keep');
  assert.deepEqual(plain(await S.complete(null)), { ok: false, ignored: true });
});

test('replaying the same callback does nothing the second time', async () => {
  const { S, calls } = load({ storage: { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000 }) } });
  const cb = S.parseCallback(`${SCHEME}?code=abc`);
  assert.equal((await S.complete(cb)).ok, true);
  assert.equal((await S.complete(cb)).ignored, true);
  assert.equal(calls.exchange.length, 1);
});

test('when the exchange fails the ordinary client is not touched and the person is told plainly', async () => {
  const waiting = { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000 }) };
  const bad = load({ storage: waiting, exchange: async () => ({ data: { session: null }, error: { message: 'code verifier should be non-empty' } }) });
  const r = await bad.S.complete(bad.S.parseCallback(`${SCHEME}?code=abc`));
  assert.equal(r.ok, false);
  assert.match(r.reason, /Try again, or use your email/);
  assert.equal(bad.calls.setSession.length, 0);
  assert.equal(bad.store.getItem('atewithme-oauth'), null, 'even a failed exchange wipes what the second client kept');
  const thrown = load({ storage: waiting, exchange: async () => { throw new Error('network'); } });
  assert.equal((await thrown.S.complete(thrown.S.parseCallback(`${SCHEME}?code=abc`))).ok, false);
});

test('what the provider said is turned into a plain sentence', async () => {
  const waiting = { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000 }) };
  const denied = load({ storage: waiting });
  const a = await denied.S.complete(denied.S.parseCallback(`${SCHEME}?error=access_denied&error_description=The+user+denied+access`));
  assert.equal(a.ok, false); assert.equal(a.cancelled, true);
  assert.match(a.reason, /cancelled/);
  const dbRefused = load({ storage: waiting });
  const b = await dbRefused.S.complete(dbRefused.S.parseCallback(`${SCHEME}#error=server_error&error_code=unexpected_failure&error_description=Database+error+saving+new+user`));
  assert.equal(b.ok, false); assert.notEqual(b.cancelled, true);
  assert.match(b.reason, /couldn't create an account for that address/i);
  assert.equal(dbRefused.calls.exchange.length, 0, 'an error is never exchanged');
  const other = load({ storage: waiting });
  const c = await other.S.complete(other.S.parseCallback(`${SCHEME}?error=something_new`));
  assert.match(c.reason, /Try again, or use your email/);
  for (const r of [a, b, c]) assert.doesNotMatch(r.reason, /database|supabase|server_error|legal_confirmation/i, 'no internals shown to a person');
});

test('the website: a code in the address counts only while this page\'s sign-in is waiting, and only on the website', () => {
  const url = 'https://atewithme.com/login.html?code=abc';
  assert.equal(load({ location: url }).S.pendingWebCallback(), null, 'nothing waiting: leave the address alone');
  const waiting = { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000 }) };
  assert.equal(load({ location: url, storage: waiting }).S.pendingWebCallback().code, 'abc');
  assert.equal(load({ location: url, storage: waiting, platform: 'ios' }).S.pendingWebCallback(), null, 'in the apps the link comes by the app link, not the address');
  const { S, calls } = load({ location: url });
  S.cleanAddress();
  assert.deepEqual(plain(calls.replaceState), [[null, '', '/login.html']], 'the code is taken out of the address and the history');
});

test('the apps: the app link is acted on only when it is ours and a sign-in is waiting; the browser is closed first', async () => {
  const waiting = { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000, redirect: 'entries.html' }) };
  const { S, calls } = load({ platform: 'ios', storage: waiting });
  const results = [];
  assert.equal(await S.listenForAppLink((r) => results.push(r)), true);
  assert.equal(calls.listeners[0].name, 'appUrlOpen');
  await calls.listeners[0].fn({ url: 'com.alokbangur.atewithme://somewhere-else?code=abc' });
  await calls.listeners[0].fn({ url: 'https://evil.test/login.html?code=abc' });
  await calls.listeners[0].fn({});
  assert.equal(results.length, 0, 'not our callback');
  await calls.listeners[0].fn({ url: `${SCHEME}?code=abc` });
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, true);
  assert.equal(calls.browserClose.length, 1, 'the phone\'s browser is closed');
  await calls.listeners[0].fn({ url: `${SCHEME}?code=again` });
  assert.equal(results.length, 1, 'the same link twice does nothing: the waiting sign-in was used up');
  assert.equal(calls.exchange.length, 1);
});

test('the apps: a link with no sign-in waiting is ignored before the browser is touched', async () => {
  const { S, calls } = load({ platform: 'android' });
  const results = [];
  await S.listenForAppLink((r) => results.push(r));
  await calls.listeners[0].fn({ url: `${SCHEME}?code=abc` });
  assert.equal(results.length, 0);
  assert.equal(calls.exchange.length, 0);
  assert.equal(calls.browserClose.length, 0);
});

test('the apps: when the app was started by the link itself, the sign-in is finished from the launch link', async () => {
  const waiting = { 'atewithme:oauth-return': JSON.stringify({ at: NOW - 1000 }) };
  const { S } = load({ platform: 'ios', storage: waiting, plugins: { launchUrl: { url: `${SCHEME}?code=abc` } } });
  const results = [];
  await S.listenForAppLink((r) => results.push(r));
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, true);
  const idle = load({ platform: 'ios', plugins: { launchUrl: { url: `${SCHEME}?code=abc` } } });
  const none = [];
  await idle.S.listenForAppLink((r) => none.push(r));
  assert.equal(none.length, 0, 'an old launch link with nothing waiting does nothing');
});

test('on the website there is no app link to listen for', async () => {
  const { S } = load();
  assert.equal(await S.listenForAppLink(() => {}), false);
  assert.equal(S.isNativeApp(), false);
  assert.equal(load({ platform: 'ios' }).S.isNativeApp(), true);
  assert.equal(load({ platform: 'android' }).S.isNativeApp(), true);
});

// ---------- the pieces the phones and the page need ----------
test('the link scheme the script waits for is registered in the iPhone app and the Android app', () => {
  assert.equal(load().S.APP_CALLBACK, SCHEME);
  const plist = read('ios/App/App/Info.plist');
  assert.match(plist, /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>com\.alokbangur\.atewithme<\/string>/);
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /<data android:scheme="com\.alokbangur\.atewithme" android:host="login-callback" \/>/);
  assert.match(manifest, /android\.intent\.category\.BROWSABLE/);
  assert.match(manifest, /android:launchMode="singleTask"/, 'the link comes back to the running app, not a second copy');
});

test('both phones carry the two plugins the sign-in needs', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies['@capacitor/app'] && pkg.dependencies['@capacitor/browser']);
  const swift = read('ios/App/CapApp-SPM/Package.swift');
  assert.match(swift, /CapacitorApp/);
  assert.match(swift, /CapacitorBrowser/);
  const gradle = read('android/capacitor.settings.gradle');
  assert.match(gradle, /capacitor-app/);
  assert.match(gradle, /capacitor-browser/);
});

test('the sign-in page: the Google button is there but hidden until the script switches it on, and the script comes before the page logic', () => {
  assert.match(LOGIN_HTML, /<button type="button" class="social-btn" data-social-provider="google" hidden>/);
  assert.match(LOGIN_HTML, /<div class="social-signin" id="social-signin" hidden>/);
  assert.doesNotMatch(LOGIN_HTML, /data-social-provider="apple"/, 'no Apple button until Apple is set up');
  assert.ok(LOGIN_HTML.indexOf('js/social-login.js') > 0 && LOGIN_HTML.indexOf('js/social-login.js') < LOGIN_HTML.indexOf('js/login.js'));
  assert.match(LOGIN_HTML, /18 or older and agree to the Terms/, 'the person is told the age and Terms question comes next');
  assert.match(read('service-worker.js'), /'js\/social-login\.js'/);
});

test('the script makes one network request of its own (which providers the project has on) and keeps no tokens in the console', () => {
  assert.doesNotMatch(SOCIAL_JS, /XMLHttpRequest|sendBeacon|console\./);
  assert.equal([...SOCIAL_JS.matchAll(/\bget\(`|\bfetch\(/g)].length, 1, 'one call');
  assert.match(SOCIAL_JS, /\$\{SUPABASE_URL\}\/auth\/v1\/settings/);
});

test('a button is offered only for a provider the project has switched on, and nothing is offered when that cannot be learned', async () => {
  const on = load();
  assert.deepEqual(plain(await on.S.availableProviders()), ['google']);
  assert.equal(on.calls.fetch[0].url, 'https://x.supabase.co/auth/v1/settings');
  assert.equal(on.calls.fetch[0].init.headers.apikey, 'anon', 'the public key, as every request to the project sends');
  assert.deepEqual(plain(await load({ settings: { ok: true, json: async () => ({ external: { google: false, email: true } }) } }).S.availableProviders()), [], 'Google is off in the dashboard');
  assert.deepEqual(plain(await load({ settings: { ok: true, json: async () => ({ external: { apple: true, github: true } }) } }).S.availableProviders()), [], 'only providers this page knows count (Apple is on in the project but not built here)');
  assert.deepEqual(plain(await load({ settings: { ok: true, json: async () => ({ external: { google: 'true' } }) } }).S.availableProviders()), [], 'only a real true');
  assert.deepEqual(plain(await load({ settings: { ok: false, status: 500, json: async () => ({}) } }).S.availableProviders()), []);
  assert.deepEqual(plain(await load({ settings: { ok: true, json: async () => { throw new Error('not json'); } } }).S.availableProviders()), []);
  assert.deepEqual(plain(await load({ settings: new Error('offline') }).S.availableProviders()), []);
  assert.deepEqual(plain(await load({ settings: { ok: true, json: async () => null } }).S.availableProviders()), []);
});

test('migration 052: the provider is read from what the auth service wrote, the list is Google and Apple, and the guard can still call it', () => {
  const sql = read('supabase/migrations/052_social_sign_in.sql');
  assert.match(sql, /raw_app_meta_data ->> 'provider'/);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /raw_user_meta_data ->> 'provider'/, 'what the person sends (user_metadata) is never trusted for this');
  assert.match(sql, /array\['google', 'apple'\]/);
  // The guard runs as the auth service's role. A revoke on the list would make every sign-up fail with "permission denied".
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /revoke\s+execute\s+on\s+function\s+public\.legal_signup_social_providers/i);
  assert.match(sql, /errcode = 'P0001'/);
  assert.match(sql, /legal_confirmation_required/);
});
