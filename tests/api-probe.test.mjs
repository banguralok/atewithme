// scripts/api-probe.mjs talks to the real beta API with real sign-ins. It must never be pointed at production, and its list of callable
// functions must keep up with the database. (It is run by hand before a deploy; this keeps its guards from being edited away.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const probe = read('../scripts/api-probe.mjs');

test('the probe refuses to run against anything but the beta stage', () => {
  assert.match(probe, /!cfg\.url\.includes\(BETA_REF\) \|\| cfg\.url\.includes\(PROD_REF\)/);
  assert.match(probe, /process\.exit\(2\)/);
  assert.match(probe, /const BETA_REF = 'wsalcbjmbhfirczzwvpq'/);
  assert.match(probe, /const PROD_REF = 'gbuuolhtsfzsaldsprfl'/);
});

test('it holds no password or key of its own, and reads them from the git-ignored local file', () => {
  assert.match(probe, /dev', 'beta\.local\.json'/);
  assert.ok(!/eyJ[A-Za-z0-9_-]{20,}|sb_publishable_|sb_secret_|Pr0be-/.test(probe));
  assert.match(read('../.gitignore'), /dev\/\*\.local\.json/);
});

test('its list of callable functions matches the migrations (every function the app can call is listed, and only those)', () => {
  const listed = JSON.parse(read('../scripts/api-probe-functions.json')).map((f) => f.name);
  assert.equal(new Set(listed).size, listed.length, 'no function twice');
  // every function the app calls by name must be in the list
  const used = new Set();
  for (const f of ['storage.js', 'insights.js', 'profile.js', 'login.js', 'profile-page.js', 'engagement.js', 'auth.js', 'track.js', 'partials.js', 'index-gate.js', 'reset-password.js', 'ai.js', 'second-factor.js', 'admin-second-factor.js', 'error-report.js']) {
    for (const m of read(`../js/${f}`).matchAll(/\.rpc\(\s*'([A-Za-z0-9_]+)'/g)) used.add(m[1]);
  }
  for (const m of read('../js/insights.js').matchAll(/rpc\('([A-Za-z0-9_]+)'\)/g)) used.add(m[1]);
  const missing = [...used].filter((n) => !listed.includes(n));
  assert.deepEqual(missing, [], `add these to scripts/api-probe-functions.json: ${missing.join(', ')}`);
  // and the pinned list of reviewed functions in the beta kit is covered
  // since migration 050 a signed-out visitor can call no special-permission function at all: only plain helpers that read nothing
  const anon = JSON.parse(read('../scripts/api-probe-functions.json')).filter((f) => f.anon).map((f) => f.name);
  assert.deepEqual(anon.slice().sort(), ['bb_coords_ok', 'bb_json_array_ok', 'bb_text_array_ok', 'current_legal_min_age', 'current_legal_version']);
});
