// The service worker keeps the app's own files so it opens with no connection (audit 6.7). It is run for real here with a
// fake cache and a fake network, and the list it keeps is checked against what the pages really load.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SW = read('service-worker.js');
const ROOT_FILES = readdirSync(new URL('../', import.meta.url));
const PAGES = ROOT_FILES.filter((f) => f.endsWith('.html'));
const ADMIN = ['insights.html', 'limits.html'];

function boot({ online = true, stored = {} } = {}) {
  const handlers = {};
  const caches = new Map();                                    // name -> Map(url -> response)
  const bucket = (name) => { if (!caches.has(name)) caches.set(name, new Map()); return caches.get(name); };
  for (const [url, body] of Object.entries(stored)) bucket('atewithme-v12').set(`https://x.test${url}`, { body });
  const cacheApi = {
    open: async (name) => ({
      addAll: async (urls) => { for (const u of urls) bucket(name).set(new URL(u, 'https://x.test/').href, { body: `shell:${u}` }); },
      put: async (req, res) => { bucket(name).set(req.url, res); },
    }),
    keys: async () => [...caches.keys()],
    delete: async (n) => caches.delete(n),
    match: async (req, opts = {}) => {
      const target = typeof req === 'string' ? new URL(req, 'https://x.test/').href : req.url;
      for (const m of caches.values()) {
        for (const [url, res] of m) {
          if (url === target || (opts.ignoreSearch && url.split('?')[0] === target.split('?')[0])) return res;
        }
      }
      return undefined;
    },
  };
  const net = [];
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, location: { origin: 'https://x.test' }, skipWaiting() { self.skipped = true; }, clients: { claim() { self.claimed = true; } } };
  const ctx = vm.createContext({
    self, caches: cacheApi, URL, Response: class { constructor(body) { this.body = body; } clone() { return new this.constructor(this.body); } static error() { const r = new this.prototype.constructor('<error>'); r.isError = true; return r; } },
    fetch: async (req) => { net.push(req.url); if (!online) throw new Error('offline'); return new ctx.Response(`net:${new URL(req.url).pathname}`); },
  });
  vm.runInContext(SW, ctx);
  const fetchEvent = async (url, init = {}) => {
    let answer;
    const event = { request: { url: `https://x.test${url}`, method: 'GET', mode: 'navigate', ...init }, respondWith: (p) => { answer = p; } };
    handlers.fetch(event);
    return answer === undefined ? 'passed through' : answer;
  };
  return { handlers, caches, net, self, fetchEvent, bucket };
}

test('installing keeps the whole list in one cache, and takes over at once', async () => {
  const w = boot();
  let waited;
  w.handlers.install({ waitUntil: (p) => { waited = p; } });
  await waited;
  const kept = [...w.bucket('atewithme-v12').keys()].map((u) => u.replace('https://x.test/', ''));
  assert.ok(kept.includes('entries.html') && kept.includes('js/auth.js') && kept.includes('js/vendor/supabase-js-2.118.0.js'));
  assert.equal(w.self.skipped, true);
});

test('activating deletes older caches and keeps the current one', async () => {
  const w = boot();
  w.bucket('atewithme-v5').set('a', {}); w.bucket('atewithme-v8').set('b', {}); w.bucket('atewithme-v12').set('c', {});
  let waited;
  w.handlers.activate({ waitUntil: (p) => { waited = p; } });
  await waited;
  assert.deepEqual([...w.caches.keys()], ['atewithme-v12']);
  assert.equal(w.self.claimed, true);
});

test('online: the network answers and the answer is kept; offline: the kept copy is used', async () => {
  const on = boot({ online: true });
  const res = await on.fetchEvent('/entries.html');
  assert.equal(res.body, 'net:/entries.html');
  await Promise.resolve();
  assert.equal(on.bucket('atewithme-v12').get('https://x.test/entries.html').body, 'net:/entries.html', 'the answer was remembered');
  const off = boot({ online: false, stored: { '/entries.html': 'kept entries' } });
  assert.equal((await off.fetchEvent('/entries.html')).body, 'kept entries');
});

test('offline: the same page with a different query string still opens the saved page', async () => {
  const off = boot({ online: false, stored: { '/entry-view.html': 'saved shell', '/js/partials.js': 'saved js' } });
  assert.equal((await off.fetchEvent('/entry-view.html?id=9764890a')).body, 'saved shell');
  assert.equal((await off.fetchEvent('/js/partials.js?v=7', { mode: 'no-cors' })).body, 'saved js');
});

test('offline: a plain address opens the page behind it, and "/" opens the landing page', async () => {
  const off = boot({ online: false, stored: { '/entries.html': 'saved entries', '/index.html': 'saved home' } });
  assert.equal((await off.fetchEvent('/entries')).body, 'saved entries');
  assert.equal((await off.fetchEvent('/')).body, 'saved home');
  assert.equal((await off.fetchEvent('/entries/')).body, 'saved entries');
});

test('offline with nothing kept is a network error, as before; a file address is never treated as a page', async () => {
  const off = boot({ online: false, stored: { '/entries.html': 'x', '/data.json.html': 'wrong page', '/nope.png.html': 'wrong page' } });
  assert.equal((await off.fetchEvent('/nope')).isError, true);
  assert.equal((await off.fetchEvent('/nope.png', { mode: 'no-cors' })).isError, true);
  assert.equal((await off.fetchEvent('/data.json')).isError, true, 'a dotted address is not turned into .html');
});

test('only GET requests for this site are handled; everything else goes straight through', async () => {
  const w = boot();
  assert.equal(await w.fetchEvent('/x', { method: 'POST' }), 'passed through');
  assert.equal(await w.fetchEvent('/x', { url: 'https://other.example/x' }), 'passed through');
  assert.equal(await w.fetchEvent('/x', { url: 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js' }), 'passed through');
  assert.deepEqual(w.net, [], 'nothing was fetched on their behalf');
});

test('the saved list is complete: every signed-in page and every script and style it loads is in it, and exists', () => {
  const shell = [...(/const APP_SHELL = \[([\s\S]*?)\];/.exec(SW)[1]).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.equal(new Set(shell).size, shell.length, 'no file listed twice');
  for (const f of shell) assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), `${f} is listed but missing (one missing file stops the whole list being saved)`);
  const app = PAGES.filter((f) => read(f).includes('js/auth.js') && !ADMIN.includes(f));
  assert.ok(app.length >= 18);
  const wanted = new Set(app);
  for (const f of app) for (const m of read(f).matchAll(/(?:src|href)="((?:js|css)\/[^"?]+)/g)) if (!/insights\.js|limits\.js/.test(m[1])) wanted.add(m[1]);
  const missing = [...wanted].filter((f) => !shell.includes(f));
  assert.deepEqual(missing, [], 'listed nowhere in APP_SHELL: add them (and bump CACHE_NAME)');
  for (const f of ADMIN) assert.ok(!shell.includes(f), `${f} is for admins only and is saved when they first open it`);
});

test('the cache name changes whenever the list does (v12 adds the push notification scripts and handlers; v11 and v10 added the photo date-and-place reader and the place look-up; v9 added the social sign-in script; v8 added the photo-finds page; v7 was the first with the complete list)', () => {
  assert.match(SW, /const CACHE_NAME = 'atewithme-v12';/);
});
