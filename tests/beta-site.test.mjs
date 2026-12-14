// The beta site (audit items 2.4, 14.2): the live code pointed at the beta-stage project, built into the git branch `beta`.
// What matters: the live site never carries any of it, and on the beta site the browser can reach the beta project only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeBeta, BETA, LIVE_REF, BANNER_MARK } from '../scripts/make-beta-branch.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const BETA_REF = 'wsalcbjmbhfirczzwvpq';
const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const onBeta = branch === 'beta';

function tempCopy() {
  const dir = mkdtempSync(path.join(tmpdir(), 'beta-'));
  mkdirSync(path.join(dir, 'js')); mkdirSync(path.join(dir, 'scripts'));
  for (const f of readdirSync(root).filter((x) => x.endsWith('.html') || x === 'netlify.toml')) copyFileSync(path.join(root, f), path.join(dir, f));
  copyFileSync(path.join(root, 'js/supabase-config.js'), path.join(dir, 'js/supabase-config.js'));
  copyFileSync(path.join(root, 'scripts/csp.mjs'), path.join(dir, 'scripts/csp.mjs'));
  return dir;
}

test('the beta project and key are the beta stage\'s (and not the live project)', () => {
  assert.equal(BETA.url, `https://${BETA_REF}.supabase.co`);
  assert.match(BETA.key, /^sb_publishable_/);
  assert.notEqual(BETA_REF, LIVE_REF);
});

test('building the beta site points the app and the browser policy at the beta project only', () => {
  const dir = tempCopy();
  makeBeta(dir);
  const config = readFileSync(path.join(dir, 'js/supabase-config.js'), 'utf8');
  assert.ok(config.includes(`const SUPABASE_URL = '${BETA.url}';`));
  assert.ok(config.includes(`const SUPABASE_ANON_KEY = '${BETA.key}';`));
  assert.ok(!config.includes(LIVE_REF), 'the live project is not named in the beta site\'s config');
  assert.ok(config.includes(BANNER_MARK) && config.includes('BETA'), 'the label is added');
  const toml = readFileSync(path.join(dir, 'netlify.toml'), 'utf8');
  assert.ok(!toml.includes(LIVE_REF), 'the policy refuses the live project');
  const policies = toml.match(/Content-Security-Policy = "[^"]+"/g) || [];
  assert.ok(policies.length > 40, 'every page keeps its policy');
  assert.ok(policies.every((p) => p.includes(`connect-src 'self' ${BETA.url} https://nominatim.openstreetmap.org`)), 'each page may call the beta project and the map lookup only');
});

test('building the beta site twice changes nothing the second time', () => {
  const dir = tempCopy();
  makeBeta(dir);
  const once = readFileSync(path.join(dir, 'js/supabase-config.js'), 'utf8');
  const toml = readFileSync(path.join(dir, 'netlify.toml'), 'utf8');
  makeBeta(dir);
  assert.equal(readFileSync(path.join(dir, 'js/supabase-config.js'), 'utf8'), once);
  assert.equal(readFileSync(path.join(dir, 'netlify.toml'), 'utf8'), toml);
});

test('the label uses text, not markup, so it cannot carry a script', () => {
  const dir = tempCopy();
  makeBeta(dir);
  const added = readFileSync(path.join(dir, 'js/supabase-config.js'), 'utf8').split(BANNER_MARK)[1];
  assert.ok(/textContent/.test(added) && !/innerHTML|insertAdjacentHTML|document\.write/.test(added));
});

test('the build refuses a config it does not recognise', () => {
  const dir = tempCopy();
  const f = path.join(dir, 'js/supabase-config.js');
  writeFileSyncCompat(f, readFileSync(f, 'utf8').replace("const SUPABASE_URL = '", "const SUPABASE_URL_X = '"));
  assert.throws(() => makeBeta(dir), /no longer has the one-line/);
});
import { writeFileSync as writeFileSyncCompat } from 'node:fs';

test('the script refuses to run on any branch but beta', { skip: onBeta }, () => {
  const r = spawnSync('node', [path.join(root, 'scripts/make-beta-branch.mjs')], { cwd: root, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /must only run on the branch "beta"/);
});

test('the live branches never contain the beta project', { skip: onBeta }, () => {
  const config = read('js/supabase-config.js');
  assert.ok(config.includes(`const SUPABASE_URL = 'https://${LIVE_REF}.supabase.co';`), 'the live site talks to the live project');
  assert.ok(!config.includes(BETA_REF) && !config.includes(BANNER_MARK));
  assert.ok(!read('netlify.toml').includes(BETA_REF), 'the live policy does not name the beta project');
});

test('on the beta branch the site talks to the beta project and the live one is refused', { skip: !onBeta }, () => {
  assert.ok(read('js/supabase-config.js').includes(BETA.url));
  assert.ok(!read('netlify.toml').includes(LIVE_REF));
});

test('the updater rebuilds beta from a source branch, never pushes, and refuses a dirty tree', () => {
  const sh = read('scripts/update-beta.sh');
  assert.match(sh, /git status --porcelain/);
  assert.match(sh, /git checkout -q -B beta "\$SRC"/);
  assert.ok(!/git push\s/.test(sh.replace(/^#.*$/gm, '').replace(/echo ".*"/g, '')), 'it does not push');
});

test('the netlify file is the generated one on every branch', () => {
  const r = spawnSync('node', [path.join(root, 'scripts/csp.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(path.join(root, 'scripts/update-beta.sh')));
});
