// A change the owner has parked (supabase/PARKED.txt) must never ride along with other deploys: its migration is not on the deployed
// branch, and the push gate refuses a branch that carries one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const parkedLines = readFileSync(path.join(root, 'supabase/PARKED.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const parked = parkedLines.map((l) => l.split('|').map((x) => x.trim()));

test('every parked change names its branch, its date and why', () => {
  // (there may be none: nothing is parked today, and the lines that are added later are checked here)
  for (const [name, branch, date, why] of parked) {
    assert.match(name, /^\d{3}_[a-z0-9_]+$/, name);
    assert.match(branch, /^parked\//, `${name}: the work lives on a parked/ branch`);
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/, `${name}: a date`);
    assert.ok(why && why.length > 10, `${name}: a reason`);
  }
});

test('no parked migration is in supabase/migrations on this branch', () => {
  for (const [name] of parked) {
    assert.ok(!existsSync(path.join(root, 'supabase/migrations', `${name}.sql`)), `${name}.sql must stay on its parked branch`);
    assert.ok(!existsSync(path.join(root, 'supabase/verified', `${name}.json`)), `${name}.json (its proof) must stay on its parked branch`);
  }
});

test('the release gate refuses a branch that carries a parked migration', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'parked-'));
  mkdirSync(path.join(dir, 'scripts'));
  mkdirSync(path.join(dir, 'supabase/migrations'), { recursive: true });
  mkdirSync(path.join(dir, 'supabase/verified'), { recursive: true });
  for (const f of ['release_status.py', 'release_lib.py']) copyFileSync(path.join(root, 'scripts', f), path.join(dir, 'scripts', f));
  writeFileSync(path.join(dir, 'supabase/PARKED.txt'), '060_thing | parked/thing | 2026-10-29 | parked for the test of the gate\n');
  writeFileSync(path.join(dir, 'supabase/migrations/060_thing.sql'), 'select 1;\n');
  const r = spawnSync('python3', [path.join(dir, 'scripts/release_status.py'), '--require-complete'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'the push is refused');
  assert.match(r.stderr, /060_thing: parked by the owner/);
  // and a clean tree with the same list passes
  const clean = mkdtempSync(path.join(tmpdir(), 'parked-'));
  mkdirSync(path.join(clean, 'scripts')); mkdirSync(path.join(clean, 'supabase/migrations'), { recursive: true }); mkdirSync(path.join(clean, 'supabase/verified'), { recursive: true });
  for (const f of ['release_status.py', 'release_lib.py']) copyFileSync(path.join(root, 'scripts', f), path.join(clean, 'scripts', f));
  writeFileSync(path.join(clean, 'supabase/PARKED.txt'), '060_thing | parked/thing | 2026-10-29 | parked for the test of the gate\n');
  const ok = spawnSync('python3', [path.join(clean, 'scripts/release_status.py'), '--require-complete'], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /PARKED, not in this branch: 060_thing/);
});

test('this checkout passes the gate', () => {
  const r = spawnSync('python3', [path.join(root, 'scripts/release_status.py'), '--require-complete'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(readdirSync(path.join(root, 'supabase/migrations')).length > 0);
});
