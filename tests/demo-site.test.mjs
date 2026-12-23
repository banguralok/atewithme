// The public demo site: the live pages on invented data, no sign-in, no Supabase project, shown to every country, built into the git
// branch `demo` (scripts/make-demo-branch.mjs). What matters: the live branches never carry any of it, and the demo can reach nothing real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { makeDemo, DEMO_URL, LIVE_REF, BANNER_MARK, TAGS_MARK, ROBOTS, CDN_TAG_RE, DEV_RULE, HOME_RULE } from '../scripts/make-demo-branch.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const onDemo = branch === 'demo';

function tempCopy() {
  const dir = mkdtempSync(path.join(tmpdir(), 'demo-'));
  for (const d of ['js', 'scripts', 'dev', 'netlify/edge-functions']) mkdirSync(path.join(dir, d), { recursive: true });
  for (const f of readdirSync(root).filter((x) => x.endsWith('.html') || x === 'netlify.toml' || x === '_redirects')) copyFileSync(path.join(root, f), path.join(dir, f));
  copyFileSync(path.join(root, 'js/supabase-config.js'), path.join(dir, 'js/supabase-config.js'));
  copyFileSync(path.join(root, 'scripts/csp.mjs'), path.join(dir, 'scripts/csp.mjs'));
  copyFileSync(path.join(root, 'scripts/demo-site.js'), path.join(dir, 'scripts/demo-site.js'));
  for (const f of ['seed.js', 'fake-supabase.js']) copyFileSync(path.join(root, 'dev', f), path.join(dir, 'dev', f));
  copyFileSync(path.join(root, 'netlify/edge-functions/country-gate.js'), path.join(dir, 'netlify/edge-functions/country-gate.js'));
  return dir;
}
const pagesIn = (dir) => readdirSync(dir).filter((x) => x.endsWith('.html'));

test('building the demo site points the app and the browser policy away from every real project', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  const config = readFileSync(path.join(dir, 'js/supabase-config.js'), 'utf8');
  assert.ok(config.includes(`const SUPABASE_URL = '${DEMO_URL}';`));
  assert.ok(!config.includes(LIVE_REF), 'the live project is not named in the demo config');
  assert.ok(config.includes(BANNER_MARK) && config.includes('[DEMO]'), 'the tab-title label is added');
  const toml = readFileSync(path.join(dir, 'netlify.toml'), 'utf8');
  assert.ok(!toml.includes(LIVE_REF), 'the policy refuses the live project');
  assert.ok(!toml.includes('wsalcbjmbhfirczzwvpq'), 'the policy refuses the beta project');
  assert.ok(!toml.includes('nominatim'), 'nothing a visitor types is sent to a map lookup');
  const policies = toml.match(/Content-Security-Policy = "[^"]+"/g) || [];
  assert.ok(policies.length > 40, 'every page keeps its policy');
  assert.ok(policies.every((p) => p.includes(`connect-src 'self' data: ${DEMO_URL}`)), 'each page may call itself, data: (the invented photos) and the dead demo address only');
});

test('every page that loads the Supabase client loads the invented data right after it, exactly once, and every page is noindex', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  makeDemo(dir);   // twice: nothing is added a second time
  let withClient = 0;
  for (const f of pagesIn(dir)) {
    const html = readFileSync(path.join(dir, f), 'utf8');
    assert.equal(html.split(ROBOTS).length - 1, 1, `${f}: one noindex tag`);
    const m = CDN_TAG_RE.exec(html);
    if (!m) { assert.ok(!html.includes(TAGS_MARK), `${f}: no client, no injected data`); continue; }
    withClient += 1;
    assert.equal(html.split(TAGS_MARK).length - 1, 1, `${f}: injected once`);
    const after = html.slice(m.index + m[0].length);
    assert.ok(after.startsWith(`\n${TAGS_MARK}\n<script src="/dev/seed.js"></script>\n<script src="/dev/fake-supabase.js"></script>\n<script src="/dev/demo-site.js"></script>`), `${f}: the data comes right after the client, seed first, the stand-ins last`);
  }
  assert.ok(withClient >= 25, 'the pages of the app are covered');
});

test('building the demo twice changes nothing the second time', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  const snap = () => ['js/supabase-config.js', 'netlify.toml', '_redirects', 'index.html', 'entries.html'].map((f) => readFileSync(path.join(dir, f), 'utf8'));
  const once = snap();
  makeDemo(dir);
  assert.deepEqual(snap(), once);
});

test('the invented-data files are reachable on the demo, the rest of the project stays hidden, and the country gate is gone', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  const rules = readFileSync(path.join(dir, '_redirects'), 'utf8');
  assert.ok(!rules.includes(DEV_RULE), 'the blanket /dev/* block is narrowed');
  assert.match(rules, /\/dev\/beta-probe\.js\s+\/index\.html\s+404!/);
  assert.match(rules, /\/dev\/beta\.local\.json\s+\/index\.html\s+404!/);
  assert.ok(!/\/dev\/(seed|fake-supabase)/.test(rules), 'seed.js and fake-supabase.js are not blocked');
  for (const hidden of ['/supabase/*', '/scripts/*', '/netlify/*', '/tests/*', '/.claude/*', '/LAUNCH_READINESS_AUDIT.md']) assert.ok(rules.includes(hidden), `${hidden} stays blocked`);
  assert.ok(!existsSync(path.join(dir, 'netlify/edge-functions/country-gate.js')), 'every country sees the demo');
  assert.ok(!/\/dev\/demo-site/.test(rules), 'the stand-in script is reachable');
});

test('the demo address opens the journal, once, and the stand-in script is copied into dev/', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  makeDemo(dir);
  const rules = readFileSync(path.join(dir, '_redirects'), 'utf8');
  assert.equal(rules.split(HOME_RULE).length - 1, 1, 'one home rule, even after two builds');
  assert.match(HOME_RULE, /^\/\s+\/entries\.html\s+302!$/, 'a forced redirect: Netlify would otherwise serve index.html because the file exists');
  assert.equal(readFileSync(path.join(dir, 'dev/demo-site.js'), 'utf8'), read('scripts/demo-site.js'), 'dev/demo-site.js is a copy of scripts/demo-site.js');
  assert.ok(!existsSync(path.join(root, 'dev/demo-site.js')) || onDemo, 'the source branch never carries the copy');
});

// Runs scripts/demo-site.js against a stand-in page, the way a browser would after dev/fake-supabase.js.
function loadStandIns() {
  let bar = null;
  const listeners = [];
  const window = { supabase: { createClient: () => ({ functions: { invoke: () => Promise.resolve({ passedThrough: true }) } }) } };
  const document = {
    addEventListener: (_e, fn) => listeners.push(fn),
    body: { children: [{ textContent: 'DEMO DATA — not your real journal · reset the demo', appendChild(n) { bar = n; } }] },
    createElement: () => ({ set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; } }),
  };
  vm.runInNewContext(read('scripts/demo-site.js'), { window, document });
  listeners.forEach((fn) => fn());
  return { client: window.supabase.createClient(), bar };
}
const askBody = (question, entries) => ({
  contents: [{ role: 'user', parts: [{ text: question }] }],
  systemInstruction: { parts: [{ text: `You are a friendly assistant answering questions about someone's personal food journal app called 8w/me.\nBelow is the journal data\n\n${JSON.stringify(entries)}\n\nRules:` }] },
});
const meals = [
  { owner: 'me', food: 'Chicken Biryani', placeName: 'Paradise', ateOn: '2026-03-02', rating: 4 },
  { owner: 'me', food: 'Hyderabadi Biryani', placeName: 'Bawarchi', ateOn: '2026-05-09', rating: 5 },
  { owner: 'Priya', food: 'Veg Biryani', placeName: 'Home', ateOn: '2026-06-01', rating: 5 },
  { owner: 'me', food: 'Tonkotsu Ramen', placeName: 'Ippudo', ateOn: '2026-04-11', rating: 3 },
];
const textOf = (r) => r.data.body.candidates[0].content.parts[0].text;

test('the demo stand-in answers "best X" and "how many" from the invented meals and says it is a stand-in', { skip: onDemo }, async () => {
  const { client } = loadStandIns();
  const best = textOf(await client.functions.invoke('gemini-proxy', { body: askBody('What was my best biryani?', meals) }));
  assert.match(best, /^Demo answer:/);
  assert.match(best, /Hyderabadi Biryani at Bawarchi on 2026-05-09, rated 5 of 5/, 'the top-rated entry of mine, not Priya\'s');
  assert.match(best, /You have 2 biryani entries/, 'only my own entries are counted');
  const none = textOf(await client.functions.invoke('gemini-proxy', { body: askBody('favourite sushi', meals) }));
  assert.match(none, /couldn't find any "sushi"/);
  const count = textOf(await client.functions.invoke('gemini-proxy', { body: askBody('How many meals did I log?', meals) }));
  assert.match(count, /3 meals logged by you, and 1 shared/);
  const other = textOf(await client.functions.invoke('gemini-proxy', { body: askBody('Why do I eat so late?', meals) }));
  assert.match(other, /cannot run the AI model/);
  assert.ok(![best, none, count, other].some((t) => t.trim() === '{}'), 'never the bare {} again');
});

test('the demo stand-in leaves every other call alone and labels the bar', { skip: onDemo }, async () => {
  const { client, bar } = loadStandIns();
  const smartFill = await client.functions.invoke('gemini-proxy', { body: { contents: [{ parts: [{ text: 'You extract structured data. Description: "x"' }] }] } });
  assert.deepEqual(smartFill, { passedThrough: true }, 'Smart fill still goes to the harness');
  const grounded = await client.functions.invoke('gemini-proxy', { body: { tools: [{ google_search: {} }], systemInstruction: askBody('x', []).systemInstruction } });
  assert.deepEqual(grounded, { passedThrough: true }, 'a web-grounded call is not taken over');
  const place = await client.functions.invoke('place-lookup', { body: {} });
  assert.deepEqual(place, { passedThrough: true });
  assert.match(bar.innerHTML, /AI features here are simple stand-ins/);
  assert.match(bar.innerHTML, /https:\/\/atewithme\.com/);
});

test('the invented person is not named after the owner', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  for (const f of ['seed.js', 'fake-supabase.js']) {
    const src = readFileSync(path.join(dir, 'dev', f), 'utf8');
    assert.ok(!/alok|bangur/i.test(src), `${f} names no real person`);
    assert.ok(src.includes('Sam'), `${f} has the neutral name`);
  }
  assert.ok(readFileSync(path.join(dir, 'dev/fake-supabase.js'), 'utf8').includes("email: 'sam@example.com'"));
});

test('the label only changes the tab title, with no markup, so it cannot carry a script', { skip: onDemo }, () => {
  const dir = tempCopy();
  makeDemo(dir);
  const added = readFileSync(path.join(dir, 'js/supabase-config.js'), 'utf8').split(BANNER_MARK)[1];
  assert.ok(/document\.title = '\[DEMO\] '/.test(added) && !/innerHTML|insertAdjacentHTML|document\.write|createElement/.test(added));
});

test('the build refuses a config or a redirect file it does not recognise', { skip: onDemo }, () => {
  const a = tempCopy();
  const f = path.join(a, 'js/supabase-config.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("const SUPABASE_URL = '", "const SUPABASE_URL_X = '"));
  assert.throws(() => makeDemo(a), /no longer has the one-line/);
  const b = tempCopy();
  const r = path.join(b, '_redirects');
  writeFileSync(r, readFileSync(r, 'utf8').replace(DEV_RULE, ''));
  assert.throws(() => makeDemo(b), /no longer has the \/dev\/\* rule/);
});

test('the script refuses to run on any branch but demo', { skip: onDemo }, () => {
  const r = spawnSync('node', [path.join(root, 'scripts/make-demo-branch.mjs')], { cwd: root, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /must only run on the branch "demo"/);
});

test('the live branches never contain the demo', { skip: onDemo }, () => {
  assert.ok(read('js/supabase-config.js').includes(`const SUPABASE_URL = 'https://${LIVE_REF}.supabase.co';`), 'the live site talks to the live project');
  assert.ok(!read('js/supabase-config.js').includes(BANNER_MARK));
  for (const f of pagesIn(root)) {
    const html = read(f);
    assert.ok(!html.includes(TAGS_MARK) && !/\/dev\/(seed|fake-supabase)/.test(html), `${f} does not load the demo data`);
  }
  assert.ok(read('_redirects').includes(DEV_RULE), 'the live site still blocks /dev/*');
  assert.ok(existsSync(path.join(root, 'netlify/edge-functions/country-gate.js')), 'the live site keeps its country gate');
});

test('the updater rebuilds demo from a source branch, never pushes, and refuses a dirty tree', () => {
  const sh = read('scripts/update-demo.sh');
  assert.match(sh, /git status --porcelain/);
  assert.match(sh, /git checkout -q -B demo "\$SRC"/);
  assert.ok(!/git push\s/.test(sh.replace(/^#.*$/gm, '').replace(/echo ".*"/g, '')), 'it does not push');
  // every kind of file the generator writes is staged, and the script fails if anything is left over (this was once missed for dev/)
  for (const staged of ['./*.html', 'js/supabase-config.js', 'netlify.toml', '_redirects', 'netlify', 'dev']) assert.ok(sh.includes(` ${staged}`), `${staged} is added to the commit`);
  assert.match(sh, /Refusing to finish: the swap changed files the commit did not include/);
});
