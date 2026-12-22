// The public demo site: the live pages on invented data, no sign-in, no Supabase project, shown to every country, built into the git
// branch `demo` (scripts/make-demo-branch.mjs). What matters: the live branches never carry any of it, and the demo can reach nothing real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeDemo, DEMO_URL, LIVE_REF, BANNER_MARK, TAGS_MARK, ROBOTS, CDN_TAG_RE, DEV_RULE } from '../scripts/make-demo-branch.mjs';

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
    assert.ok(after.startsWith(`\n${TAGS_MARK}\n<script src="/dev/seed.js"></script>\n<script src="/dev/fake-supabase.js"></script>`), `${f}: the data comes right after the client, seed first`);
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
