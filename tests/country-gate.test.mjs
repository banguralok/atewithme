// The country gate (netlify/edge-functions, audit row 18.74). The promises: only the countries the owner named get the app, everyone else
// gets one plain page and can still read the legal pages and write to us; a visitor it cannot place is let in; any fault in the gate lets
// people through rather than shutting everybody out; there is a kill switch; and the gate only runs on pages, not on the files they load.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rules = await import(new URL('../netlify/edge-functions/lib/country-rules.mjs', import.meta.url));
const { shouldBlock, ALLOWED_COUNTRIES, OPEN_PAGES } = rules;

// The edge function itself, with its one import pointed at the real rules file, written where Node can load it.
const GATE_SRC = read('netlify/edge-functions/country-gate.js');
const dir = mkdtempSync(join(tmpdir(), 'gate-'));
const rulesUrl = new URL('../netlify/edge-functions/lib/country-rules.mjs', import.meta.url).href;
writeFileSync(join(dir, 'gate.mjs'), GATE_SRC.replace("'./lib/country-rules.mjs'", JSON.stringify(rulesUrl)));
const gate = await import(pathToFileURL(join(dir, 'gate.mjs')).href);

function run({ country, path = '/entries.html', method = 'GET', rewrite, next }) {
  const calls = { next: 0, rewrite: [] };
  const context = {
    geo: country === undefined ? {} : { country: { code: country } },
    next: async () => { calls.next += 1; if (next) throw next; return new Response('the app'); },
    rewrite: async (to) => { calls.rewrite.push(to); if (rewrite) throw rewrite; return new Response('<h1>not here</h1>', { headers: { 'content-type': 'text/html' } }); },
  };
  return gate.default(new Request(`https://atewithme.com${path}`, { method }), context).then((res) => ({ res, calls }));
}

test('the countries the owner named are let in, and the United States territories with the United States', () => {
  assert.deepEqual(ALLOWED_COUNTRIES.slice(0, 9), ['US', 'CA', 'GB', 'AU', 'CH', 'IN', 'SG', 'MY', 'AE']);
  for (const c of ALLOWED_COUNTRIES) assert.equal(shouldBlock({ country: c, pathname: '/entries.html' }), false, c);
  assert.equal(shouldBlock({ country: 'gb', pathname: '/' }), false, 'the code is read in any case');
  assert.deepEqual(ALLOWED_COUNTRIES.slice(9), ['PR', 'GU', 'VI', 'AS', 'MP']);
});

test('every other country is stopped, the sanctioned ones and the European Union included', () => {
  for (const c of ['CN', 'RU', 'BY', 'KP', 'IR', 'CU', 'SY', 'FR', 'DE', 'IE', 'NL', 'BR', 'NG', 'KE', 'ZA', 'EG', 'PK', 'JP']) {
    assert.equal(shouldBlock({ country: c, pathname: '/' }), true, c);
    assert.equal(shouldBlock({ country: c, pathname: '/entries.html' }), true, c);
    assert.equal(shouldBlock({ country: c, pathname: '/login' }), true, c);
  }
});

test('the legal pages, the contact page and the deletion page stay open from anywhere', () => {
  for (const page of OPEN_PAGES) {
    for (const path of [`/${page}.html`, `/${page}`, `/${page}/`, `/${page.toUpperCase()}.HTML`]) {
      assert.equal(shouldBlock({ country: 'CN', pathname: path }), false, path);
    }
  }
  for (const must of ['terms', 'privacy', 'contact', 'delete-account', 'not-available']) assert.ok(OPEN_PAGES.includes(must), must);
  assert.equal(shouldBlock({ country: 'CN', pathname: '/.well-known/security.txt' }), false);
  assert.equal(shouldBlock({ country: 'CN', pathname: '/robots.txt' }), false);
  // ...but not the app pages that merely start with the same letters
  assert.equal(shouldBlock({ country: 'CN', pathname: '/privacy-extra.html' }), true);
  assert.equal(shouldBlock({ country: 'CN', pathname: '/terms.html.evil' }), true);
  assert.equal(shouldBlock({ country: 'CN', pathname: '/x/terms.html' }), true);
});

test('a visitor it cannot place is let in, and so is anything that is not a plain page request', () => {
  for (const country of [undefined, '', null, '  ', 'XX1', 'A', '??', 'T1']) {
    assert.equal(shouldBlock({ country, pathname: '/entries.html' }), false, String(country));
  }
  assert.equal(shouldBlock({ country: 'CN', pathname: '/entries.html', method: 'POST' }), false);
  assert.equal(shouldBlock({ country: 'CN', pathname: '/entries.html', method: 'head' }), true);
  assert.equal(shouldBlock({ country: 'CN', pathname: '/entries.html', off: true }), false, 'the kill switch');
});

test('the function: an allowed country goes to the app, and the blocked page is a 403 that is never kept or indexed', async () => {
  const ok = await run({ country: 'IN' });
  assert.equal(ok.calls.next, 1); assert.deepEqual(ok.calls.rewrite, []);
  assert.equal(await ok.res.text(), 'the app');
  const no = await run({ country: 'CN' });
  assert.equal(no.calls.next, 0);
  assert.deepEqual(no.calls.rewrite, ['/not-available.html']);
  assert.equal(no.res.status, 403);
  assert.equal(no.res.headers.get('cache-control'), 'no-store');
  assert.equal(no.res.headers.get('x-robots-tag'), 'noindex');
  assert.match(await no.res.text(), /not here/);
  const home = await run({ country: 'RU', path: '/' });
  assert.equal(home.res.status, 403, 'the home page too');
  const open = await run({ country: 'RU', path: '/terms.html' });
  assert.equal(open.calls.next, 1, 'the Terms are open to all');
  const unknown = await run({ country: undefined });
  assert.equal(unknown.calls.next, 1);
  const noGeo = await gate.default(new Request('https://atewithme.com/entries.html'), { next: async () => new Response('the app'), rewrite: async () => { throw new Error('no'); } });
  assert.equal(await noGeo.text(), 'the app', 'no location information at all');
});

test('a fault in the gate lets the visitor through instead of shutting the site', async () => {
  const broke = await run({ country: 'CN', rewrite: new Error('the page could not be read') });
  assert.equal(broke.calls.next, 1);
  assert.equal(await broke.res.text(), 'the app');
});

test('the gate runs on pages only, falls back to letting people in if it breaks, and the file that holds it is not served', () => {
  assert.match(GATE_SRC, /onError: 'bypass'/);
  assert.match(GATE_SRC, /path: '\/\*'/);
  for (const e of ['/css/*', '/js/*', '/fonts/*', '/icons/*', '/*.js', '/*.json', '/*.png', '/*.woff2']) assert.ok(GATE_SRC.includes(`'${e}'`), `${e} is not gated`);
  assert.match(GATE_SRC, /COUNTRY_GATE/);
  assert.match(read('_redirects'), /^\/netlify\/\*\s+\/index\.html\s+404!/m);
  assert.doesNotMatch(read('netlify/edge-functions/lib/country-rules.mjs').replace(/\/\/.*$/gm, ''), /Deno|fetch\(|process\./, 'the rules are plain data and one function');
});

test('the page a blocked visitor sees: plain, not indexed, no way into the app, and the legal pages and a way to write to us', () => {
  const html = read('not-available.html');
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /isn’t available in your country yet/);
  for (const l of ['terms.html', 'privacy.html', 'contact.html', 'mailto:hello@atewithme.com']) assert.ok(html.includes(l), l);
  assert.doesNotMatch(html, /href="(index|login|entries)\.html"/, 'no link into the app: it would only come back here');
  assert.deepEqual([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]), ['<script>'], 'only the theme line every page has');
  assert.doesNotMatch(html, /src="js\//);
  assert.match(read('netlify.toml'), /for = "\/not-available\.html"/);
});

test('the Terms say where 8w/me is offered, and the sanctions places the gate also stops are named there', () => {
  const terms = read('terms.html').replace(/<[^>]+>/g, ' ');
  assert.match(terms, /offered in some countries only/);
  for (const place of ['Cuba', 'Iran', 'North Korea', 'Syria', 'Crimea', 'Donetsk', 'Luhansk']) assert.ok(terms.includes(place), place);
  assert.match(terms, /age of adulthood where you live is higher than 18/);
});
