// Push notifications on the device side (js/push.js, js/notification-settings.js, the service worker's push handlers; migration 054).
// The promises: nothing is asked of the person until they tap; a device is registered with exactly what the server needs and nothing
// more; turning it off removes it; the card is hidden where push cannot work and says plainly what to do where it is blocked; a tap on a
// notification can only ever open a page of this app; and the service worker never shows more than the server sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PUSH_JS = read('js/push.js');
const SW = read('service-worker.js');
const plain = (v) => JSON.parse(JSON.stringify(v));

function memoryStore() { const d = {}; return { getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; }, d }; }

// A device: a browser or an app, with whatever the test gives it.
function load({ native = null, plugin = null, web = true, key = 'BPJ0abcdefghijklmnopqrstuvwxyz0123456789', permission = 'default', ask = 'granted', subscription = null, userAgent = 'Mozilla/5.0 (X11)', standalone = false, rpcError = null, prefs = null, tz = 'Asia/Kolkata' } = {}) {
  const calls = { rpc: [], subscribe: [], unsubscribed: 0, requested: 0 };
  const sub = subscription && {
    endpoint: subscription.endpoint,
    toJSON: () => ({ endpoint: subscription.endpoint, keys: subscription.keys }),
    unsubscribe: async () => { calls.unsubscribed += 1; return true; },
  };
  let current = sub;
  const registration = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async (opts) => {
        calls.subscribe.push(opts);
        current = { endpoint: 'https://fcm.googleapis.com/fcm/send/new', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'P', auth: 'A' } }), unsubscribe: async () => { calls.unsubscribed += 1; return true; } };
        return current;
      },
    },
  };
  const store = memoryStore();
  const window = { localStorage: store, matchMedia: () => ({ matches: standalone }) };
  if (web) window.PushManager = function PushManager() {};
  if (native) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => native, Plugins: plugin ? { PushNotifications: plugin } : {} };
  const NotificationStub = { permission, requestPermission: async () => { calls.requested += 1; return ask; } };
  const ctx = vm.createContext({
    window, navigator: { userAgent, maxTouchPoints: 0, standalone: standalone || undefined, ...(web ? { serviceWorker: { ready: Promise.resolve(registration) } } : {}) },
    Notification: NotificationStub, Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: tz }) }) },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'), Uint8Array, Number, String, JSON, Promise, Error, setTimeout, clearTimeout, Array,
    AteWithMePushConfig: { vapidPublicKey: key },
    supabaseClient: { rpc: async (name, args) => { calls.rpc.push([name, args]); if (rpcError) return { data: null, error: { message: rpcError } }; return { data: name === 'get_notification_prefs' ? [prefs || { activity: true, nudges: true, memories: false, places: false, quiet_start: 21, quiet_end: 8 }] : null, error: null }; } },
  });
  vm.runInContext(`${PUSH_JS}\nthis.P = AteWithMePush;`, ctx);
  return { P: ctx.P, calls, store };
}

test('where push cannot work the card stays away: no key, no browser support, no plugin', async () => {
  assert.equal(load({ key: '' }).P.available(), false, 'no key yet, no browser push');
  assert.equal(load({ web: false }).P.available(), false, 'a browser with no push support');
  assert.equal(load({ native: 'ios' }).P.available(), false, 'the app has no push plugin yet');
  assert.equal(load({ native: 'android' }).P.available(), false);
  const s = await load({ key: '' }).P.status();
  assert.deepEqual(plain({ a: s.available, h: s.needsHomeScreen }), { a: false, h: false });
});

test('an iPhone browser is told to add the site to its Home Screen; once it is there, push is offered', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1';
  assert.equal(load({ userAgent: iphone }).P.needsHomeScreen(), true);
  assert.equal(load({ userAgent: iphone, standalone: true }).P.needsHomeScreen(), false);
  assert.equal(load({ userAgent: 'Mozilla/5.0 (Linux; Android 14)' }).P.needsHomeScreen(), false);
  assert.equal(load({ userAgent: iphone, web: false }).P.available(), false, 'in Safari the browser has no push at all');
});

test('nothing is asked until the person taps: loading and reading the status never ask for the permission', async () => {
  const d = load();
  const s = await d.P.status();
  assert.deepEqual(plain({ a: s.available, p: s.permission, s: s.subscribed }), { a: true, p: 'default', s: false });
  assert.equal(d.calls.requested, 0);
  assert.equal(d.calls.subscribe.length, 0);
  assert.equal(d.calls.rpc.length, 0);
  // the two places that ask (the browser's and the app's) are only inside the functions the button calls
  const code = PUSH_JS.replace(/\/\/.*$/gm, '');
  const from = code.indexOf('async function enableWeb'), to = code.indexOf('async function disable');
  const asks = [...code.matchAll(/requestPermissions?\(/g)].map((m) => m.index);
  assert.equal(asks.length, 2);
  assert.ok(asks.every((i) => i > from && i < to), 'asked only when the person turns it on');
});

test('turning it on in a browser: asks once, subscribes with the site key, and registers only the address and its two keys', async () => {
  const d = load();
  const r = await d.P.enable();
  assert.deepEqual(plain(r), { ok: true });
  assert.equal(d.calls.requested, 1);
  assert.equal(d.calls.subscribe.length, 1);
  assert.equal(d.calls.subscribe[0].userVisibleOnly, true, 'every push is shown to the person');
  assert.equal(d.calls.subscribe[0].applicationServerKey.length > 20, true, 'the site key, as bytes');
  assert.deepEqual(plain(d.calls.rpc), [['register_push_device', { p_kind: 'web', p_token: 'https://fcm.googleapis.com/fcm/send/new', p_p256dh: 'P', p_auth: 'A', p_tz: 'Asia/Kolkata' }]]);
});

test('a refusal is respected and explained; a dismissed question changes nothing; a failure is not shown as success', async () => {
  const denied = load({ ask: 'denied' });
  assert.deepEqual(plain(await denied.P.enable()), { ok: false, reason: 'denied' });
  assert.equal(denied.calls.subscribe.length, 0);
  assert.equal(denied.calls.rpc.length, 0, 'nothing is registered');
  const dismissed = load({ ask: 'default' });
  assert.deepEqual(plain(await dismissed.P.enable()), { ok: false, reason: 'dismissed' });
  const down = load({ rpcError: 'bad_web_subscription' });
  assert.deepEqual(plain(await down.P.enable()), { ok: false, reason: 'failed' });
  const noKeys = load({ subscription: { endpoint: 'https://fcm.googleapis.com/x', keys: {} } });
  assert.deepEqual(plain(await noKeys.P.enable()), { ok: false, reason: 'failed' }, 'a subscription without its keys is not registered');
  assert.deepEqual(plain(await load({ key: '' }).P.enable()), { ok: false, reason: 'unavailable' });
});

test('turning it off in a browser: the subscription ends and the server forgets the device', async () => {
  const d = load({ permission: 'granted', subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/old', keys: { p256dh: 'P', auth: 'A' } } });
  assert.equal((await d.P.status()).subscribed, true);
  assert.deepEqual(plain(await d.P.disable()), { ok: true });
  assert.equal(d.calls.unsubscribed, 1);
  assert.deepEqual(plain(d.calls.rpc), [['remove_push_device', { p_token: 'https://fcm.googleapis.com/fcm/send/old' }]]);
  assert.deepEqual(plain(await load({ permission: 'granted' }).P.disable()), { ok: true }, 'nothing to turn off is not an error');
});

test('in an app: the plugin is asked, the device token is registered under the right kind, and turning off forgets it', async () => {
  for (const kind of ['ios', 'android']) {
    const listeners = {};
    const plugin = {
      checkPermissions: async () => ({ receive: 'prompt' }),
      requestPermissions: async () => ({ receive: 'granted' }),
      addListener: (name, fn) => { listeners[name] = fn; return {}; },
      register: () => { setTimeout(() => listeners.registration({ value: 'DEVICE-TOKEN-abcdefghijklmnop' }), 0); },
    };
    const d = load({ native: kind, plugin, web: false });
    assert.equal(d.P.available(), true, kind);
    assert.equal(d.P.platform(), kind);
    assert.deepEqual(plain(await d.P.enable()), { ok: true });
    assert.deepEqual(plain(d.calls.rpc), [['register_push_device', { p_kind: kind, p_token: 'DEVICE-TOKEN-abcdefghijklmnop', p_p256dh: null, p_auth: null, p_tz: 'Asia/Kolkata' }]]);
    assert.equal(d.store.d['atewithme:push-token'], 'DEVICE-TOKEN-abcdefghijklmnop');
    assert.deepEqual(plain(await d.P.disable()), { ok: true });
    assert.deepEqual(plain(d.calls.rpc[1]), ['remove_push_device', { p_token: 'DEVICE-TOKEN-abcdefghijklmnop' }]);
    assert.equal(d.store.d['atewithme:push-token'], undefined);
  }
  const refused = load({ native: 'ios', web: false, plugin: { checkPermissions: async () => ({ receive: 'denied' }), requestPermissions: async () => ({ receive: 'denied' }), addListener() {}, register() {} } });
  assert.equal((await refused.P.status()).permission, 'denied');
  assert.deepEqual(plain(await refused.P.enable()), { ok: false, reason: 'denied' });
});

test('choices: read back as they are saved, quiet hours and all, in the person\'s own time zone', async () => {
  const d = load({ prefs: { activity: false, nudges: true, memories: true, places: false, quiet_start: 22, quiet_end: 7 } });
  assert.deepEqual(plain(await d.P.getPrefs()), { activity: false, nudges: true, memories: true, places: false, quietStart: 22, quietEnd: 7 });
  await d.P.setPrefs({ activity: true, nudges: false, memories: true, places: false, quietStart: '23', quietEnd: '6' });
  assert.deepEqual(plain(d.calls.rpc[1]), ['set_notification_prefs', { p_activity: true, p_nudges: false, p_memories: true, p_places: false, p_quiet_start: 23, p_quiet_end: 6, p_tz: 'Asia/Kolkata' }]);
  await assert.rejects(load({ rpcError: 'bad_hours' }).P.setPrefs({ activity: true, nudges: true, memories: true, places: false, quietStart: 25, quietEnd: 6 }));
  assert.equal(d.P.hourLabel(0), '12 AM'); assert.equal(d.P.hourLabel(9), '9 AM'); assert.equal(d.P.hourLabel(12), '12 PM'); assert.equal(d.P.hourLabel(21), '9 PM');
});

test('a tap on a notification can only open a page of this app', () => {
  const { P } = load();
  assert.equal(P.safePage('entry-view.html?id=1b2c-3d'), 'entry-view.html?id=1b2c-3d');
  for (const bad of ['https://evil.test/x', '//evil.test', 'javascript:alert(1)', '/entries.html', '../x.html', 'entries', '', null, undefined, 5, 'entries.html?x=<script>']) {
    assert.equal(P.safePage(bad), 'notifications.html', String(bad));
  }
  assert.match(P.settingsHint(), /browser/);
});

// ---------- the service worker ----------
function bootWorker({ openWindows = [] } = {}) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const navigated = [];
  const clients = openWindows.map((c) => ({ focus: async () => { c.focused = true; }, navigate: async (u) => { navigated.push(u); } , ...c }));
  const self = {
    addEventListener: (t, f) => { handlers[t] = f; }, location: { origin: 'https://x.test' }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => clients, openWindow: async (u) => { opened.push(u); } },
    registration: { showNotification: async (title, options) => { shown.push({ title, options }); } },
  };
  const ctx = vm.createContext({ self, caches: { open: async () => ({ addAll: async () => {}, put: async () => {} }), keys: async () => [], delete: async () => true, match: async () => undefined }, URL, Response: class {}, fetch: async () => ({}), String, Promise, RegExp, JSON, Error });
  vm.runInContext(SW, ctx);
  const push = async (data) => { let p; handlers.push({ data: data === undefined ? null : { json: () => (typeof data === 'function' ? data() : data) }, waitUntil: (x) => { p = x; } }); await p; };
  const click = async (data) => { let p; const note = { closed: false, close() { this.closed = true; }, data }; handlers.notificationclick({ notification: note, waitUntil: (x) => { p = x; } }); await p; return note; };
  return { shown, opened, navigated, push, click, handlers };
}

test('the service worker shows what the server sent, no more: a title, a few words, and a page of this app', async () => {
  const w = bootWorker();
  await w.push({ title: 'Someone reacted to your entry', body: 'Open 8w/me to see who.', url: 'notifications.html', secret: 'must not appear', image: 'https://evil.test/x.png' });
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, 'Someone reacted to your entry');
  assert.equal(w.shown[0].options.body, 'Open 8w/me to see who.');
  assert.deepEqual(plain(w.shown[0].options.data), { url: 'notifications.html' });
  assert.equal('image' in w.shown[0].options, false);
  assert.equal(w.shown[0].options.icon, 'icons/icon-192.png');
  assert.equal(JSON.stringify(w.shown[0]).includes('must not appear'), false);
});

test('a message with a bad address, no words or no data still shows something harmless, and the lengths are capped', async () => {
  const w = bootWorker();
  await w.push({ title: 'T', body: 'B', url: 'https://evil.test/phish' });
  await w.push({ title: 'T', body: 'B', url: '//evil.test' });
  await w.push(undefined);
  await w.push(() => { throw new Error('not json'); });
  await w.push({ title: 'x'.repeat(500), body: 'y'.repeat(900), url: 'entries.html' });
  assert.deepEqual(w.shown.slice(0, 4).map((s) => s.options.data.url), ['notifications.html', 'notifications.html', 'notifications.html', 'notifications.html']);
  assert.equal(w.shown[2].title, '8w/me', 'no data: the app\'s own name');
  assert.equal(w.shown[4].title.length, 120);
  assert.equal(w.shown[4].options.body.length, 300);
});

test('a tap opens the page in a window that is already open, or a new one, and only ever a page of this app', async () => {
  const open = [{}];
  const w = bootWorker({ openWindows: open });
  const note = await w.click({ url: 'entry-view.html?id=7' });
  assert.equal(note.closed, true);
  assert.equal(open[0].focused, true);
  assert.deepEqual(w.navigated, ['entry-view.html?id=7']);
  const w2 = bootWorker();
  await w2.click({ url: 'entries.html' });
  assert.deepEqual(w2.opened, ['entries.html']);
  const w3 = bootWorker();
  await w3.click({ url: 'https://evil.test/phish' });
  await w3.click(undefined);
  assert.deepEqual(w3.opened, ['notifications.html', 'notifications.html'], 'anything else goes to the notifications page');
});

// ---------- the pieces ----------
test('the card and its scripts are on the profile page, hidden until the script shows it, and the offline list has the new files', () => {
  const html = read('profile.html');
  assert.match(html, /<div class="field-group" id="notification-settings" hidden>/);
  for (const id of ['notif-enable', 'notif-disable', 'notif-activity', 'notif-nudges', 'notif-memories', 'notif-quiet-start', 'notif-quiet-end', 'notif-saved']) assert.ok(html.includes(`id="${id}"`), id);
  assert.doesNotMatch(html, /id="notif-places"/, 'no switch for what is not built yet (the nearby-place nudge)');
  const at = (f) => html.indexOf(`js/${f}`);
  assert.ok(at('push-config.js') > 0 && at('push-config.js') < at('push.js') && at('push.js') < at('notification-settings.js'));
  const sw = SW;
  for (const f of ['js/push.js', 'js/push-config.js', 'js/notification-settings.js']) assert.ok(sw.includes(`'${f}'`), f);
  const cfg = read('js/push-config.js');
  const m = cfg.match(/vapidPublicKey: '([^']*)'/);
  assert.ok(m, 'the config names a vapidPublicKey');
  // empty (browsers are not offered notifications) or an uncompressed P-256 point: 65 bytes, starting 0x04, written as 87 URL-safe characters
  assert.match(m[1], /^$|^B[A-Za-z0-9_-]{86}$/, 'the key is either empty or a public P-256 key (never the 43-character private half)');
  assert.ok(!/private/i.test(cfg.replace(/the private half|private half/gi, '')), 'no private key text in the config');
});

test('the notifications page shows an on-this-day note like any other that opens a meal', () => {
  const src = read('js/notifications.js');
  assert.equal((src.match(/n\.type === 'on_this_day'/g) || []).length, 2, 'in the list and in the archive');
});

test('nothing in the device side logs a token or a key', () => {
  for (const f of ['js/push.js', 'js/notification-settings.js', 'service-worker.js']) assert.doesNotMatch(read(f), /console\.(log|info|debug)/, f);
});

test('the key script makes a real pair: a 65-byte public key that belongs to the 32-byte private key, and stores nothing', async () => {
  const keys = await import(new URL('../scripts/make-vapid-keys.mjs', import.meta.url));
  const { publicKey, privateKey } = keys.makeKeys();
  assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
  assert.equal(Buffer.from(publicKey, 'base64url')[0], 4, 'an uncompressed point');
  assert.equal(Buffer.from(privateKey, 'base64url').length, 32);
  assert.equal(keys.publicFrom(privateKey), publicKey, 'the two belong together');
  const again = keys.makeKeys();
  assert.notEqual(again.privateKey, privateKey, 'a new pair every time');
  const src = read('scripts/make-vapid-keys.mjs');
  assert.doesNotMatch(src, /writeFile|appendFile|fetch\(|http/, 'it prints in the terminal and writes nothing');
  // the browser's own tool accepts such a key: it is what applicationServerKey expects
  const P = load().P;
  assert.equal(P.keyBytes(publicKey).length, 65);
});
