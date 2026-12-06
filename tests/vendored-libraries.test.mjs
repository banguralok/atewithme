// The Supabase client is served from this site (audit 2.6): one pinned file whose bytes are checked against the hash every
// page carries, so a page cannot quietly load a different build, and the service worker keeps it for offline use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const FILE = 'js/vendor/supabase-js-2.118.0.js';
const bytes = readFileSync(new URL(`../${FILE}`, import.meta.url));
const SHA384 = `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
const pages = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html'));

test('the file is the pinned release, byte for byte (the hash the pages used when they loaded it from the network)', () => {
  assert.equal(SHA384, 'sha384-UagCvVPT5XXA0Hx+nJYUAGBFseHT9zBgpJMSebsAxl9lciTwbT+39j5VfRjdP5Tp');
  assert.match(bytes.toString('utf8', 0, 300), /@supabase\/supabase-js@2\.118\.0\/dist\/umd\/supabase\.js/);
  assert.match(read('js/vendor/NOTICES.txt'), new RegExp(SHA384.replace(/[+/]/g, '\\$&')));
});

test('every page that uses the client loads this copy with the file\'s own hash, and nothing else is loaded for it', () => {
  let using = 0;
  for (const f of pages) {
    const html = read(f);
    const tags = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]*supabase-js[^"]*)"[^>]*>/g)];
    if (!tags.length) continue;
    using += 1;
    assert.equal(tags.length, 1, `${f}: one client`);
    assert.match(tags[0][0], new RegExp(`src="${FILE.replace(/\./g, '\\.')}"`), `${f} loads the copy from this site`);
    assert.ok(tags[0][0].includes(`integrity="${SHA384}"`), `${f}: the hash is the file's`);
    assert.doesNotMatch(tags[0][0], /crossorigin/, `${f}: a same-site script needs no crossorigin`);
    assert.ok(html.indexOf(FILE) < html.indexOf('js/supabase-config.js'), `${f}: the client loads before the config that uses it`);
  }
  assert.ok(using >= 27, `only ${using} pages found`);
});

test('no page, script or config reaches the code network for the client any more', () => {
  for (const f of pages) assert.doesNotMatch(read(f), /cdn\.jsdelivr\.net\/npm\/@supabase/, f);
  for (const f of readdirSync(new URL('../js/', import.meta.url)).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(read(`js/${f}`), /cdn\.jsdelivr\.net\/npm\/@supabase/, f);
});

test('the service worker keeps the client for offline use and the cache name moved on when the list changed', () => {
  const sw = read('service-worker.js');
  assert.ok(sw.includes(`'${FILE}'`));
  assert.match(sw, /const CACHE_NAME = 'atewithme-v10';/);
  assert.match(sw, /new URL\(req\.url\)\.origin !== self\.location\.origin\) return;/, 'only this site\'s own files are handled');
});

test('the dev servers still find the client\'s tag to put their own scripts after it', () => {
  const py = read('scripts/dev-server.py');
  const re = /CDN_TAG_RE = re\.compile\(rb'([^']+)'\)/.exec(py)[1];
  const tag = `<script src="${FILE}" integrity="${SHA384}"></script>`;
  const js = new RegExp(re.replace(/\\\./g, '\\.'));
  assert.match(tag, js);
});
