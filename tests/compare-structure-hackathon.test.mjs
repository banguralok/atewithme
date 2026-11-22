// The structure comparison can leave out the unrelated hackathon objects that share the beta stage (tw_*), only when asked,
// and never hides an 8w/me difference (supabase/ENVIRONMENTS.md, "Unrelated projects on the beta stage").
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('../scripts/compare_structure.py', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'cmp-'));
const write = (name, obj) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(obj)); return p; };
const run = (a, b, ...flags) => spawnSync('python3', ['-I', script, a, b, ...flags], { encoding: 'utf8' });

const prod = write('prod.json', { tables: ['public.entries', 'public.profiles'], policies: ['entries: owner has full access'] });
const beta = write('beta.json', { tables: ['public.entries', 'public.profiles', 'public.tw_orgs', 'public.tw_sessions'], policies: ['entries: owner has full access', 'tw_orgs: members read'] });
const betaPlusRealDifference = write('beta2.json', { tables: ['public.entries', 'public.profiles', 'public.tw_orgs', 'public.footw_bar'], policies: ['entries: owner has full access'] });

test('without the flag, hackathon tables show up as a difference (nothing is hidden by default)', () => {
  const r = run(beta, prod, '--ignore-test-kit');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /public\.tw_orgs/);
});

test('with the flag, only tw_ objects are left out, and the two stages compare equal', () => {
  const r = run(beta, prod, '--ignore-test-kit', '--ignore-hackathon');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('with the flag, a real 8w/me difference is still reported (and a name that merely contains "tw_" inside a word is not skipped)', () => {
  const r = run(betaPlusRealDifference, prod, '--ignore-test-kit', '--ignore-hackathon');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /public\.footw_bar/);
  assert.doesNotMatch(r.stdout, /tw_orgs/);
});
