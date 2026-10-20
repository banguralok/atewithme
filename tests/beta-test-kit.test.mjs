// Audit item 8.9: the beta database check must run the test kit that is in the repo, not whatever copy was once
// pasted into the beta project. CI installs supabase/tests/harness.sql inside its own rolled-back transaction, the
// kit stamps every report it makes, and the places that accept a report (CI, record_beta_pass.py) refuse one made
// by a different kit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
const stamp = () => run('python3', ['scripts/harness_stamp.py']).stdout.trim();

test('the kit in the repo carries a current stamp, and its report says so on the first line', () => {
  const r = run('python3', ['scripts/harness_stamp.py', '--check']);
  assert.equal(r.status, 0, r.stderr);
  const sql = readFileSync(join(ROOT, 'supabase/tests/harness.sql'), 'utf8');
  assert.match(sql, /v_rep\s+text := 'INFO  test kit ' \|\| test_harness\.kit_stamp\(\)/);
});

test('editing the kit without re-stamping it is caught', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-'));
  const edited = readFileSync(join(ROOT, 'supabase/tests/harness.sql'), 'utf8').replace('test_harness.assert_beta()', 'test_harness.assert_beta( )');
  writeFileSync(join(dir, 'harness.sql'), edited);
  const py = `import sys; sys.path.insert(0, 'scripts'); import harness_stamp as h; t = open(${JSON.stringify(join(dir, 'harness.sql'))}).read(); sys.exit(0 if h.carried(t) == h.computed(t) else 1)`;
  assert.equal(run('python3', ['-c', py]).status, 1);
});

test('the CI database check installs the repo kit after the migrations and before the matrix', () => {
  const sql = run('bash', ['supabase/ci/beta_check.sh', '--print-sql']).stdout;
  const install = sql.indexOf('\\i supabase/tests/harness.sql');
  const matrix = sql.indexOf('select test_harness.run_matrix(true)');
  const lastMigration = sql.lastIndexOf('\\i supabase/migrations/');
  assert.ok(install > lastMigration && install < matrix, 'harness.sql must be installed between the last migration and the matrix');
  assert.ok(sql.indexOf('begin;') < install && install < sql.indexOf('rollback;'), 'the install must happen inside the transaction that is rolled back');
});

function checkReport({ kitLine, installed }) {
  const dir = mkdtempSync(join(tmpdir(), 'report-'));
  const passes = Array.from({ length: 60 }, (_, i) => `PASS  check ${i} | got=x want=x`).join('\n');
  writeFileSync(join(dir, 'matrix.txt'), `${kitLine === null ? '' : `${kitLine}\n`}${passes}\n`);
  writeFileSync(join(dir, 'perf.txt'), 'journal list:\nIndex Scan using x\nExecution Time: 1.5 ms\njournal list, owner filter added:\n');
  writeFileSync(join(dir, 'installed.txt'), `${installed}\n`);
  return run('python3', ['scripts/ci/check_report.py', join(dir, 'matrix.txt'), join(dir, 'perf.txt'), join(dir, 'installed.txt')]);
}

test('CI accepts a report made by the repo kit; it warns, but passes, when the copy on beta is stale', () => {
  const good = checkReport({ kitLine: `INFO  test kit ${stamp()}`, installed: stamp() });
  assert.equal(good.status, 0, good.stderr);
  assert.doesNotMatch(good.stdout, /WARNING/);
  const stale = checkReport({ kitLine: `INFO  test kit ${stamp()}`, installed: 'none' });
  assert.equal(stale.status, 0, stale.stderr);
  assert.match(stale.stdout, /WARNING: the test kit installed on the beta stage is none/);
});

test('CI refuses a report with no kit line or another kit\'s stamp', () => {
  const none = checkReport({ kitLine: null, installed: stamp() });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /does not say which test kit produced it/);
  const other = checkReport({ kitLine: 'INFO  test kit sha256:0123456789abcdef', installed: stamp() });
  assert.equal(other.status, 1);
  assert.match(other.stderr, /not the one in this checkout/);
});

function recordPass(kitLine) {
  const dir = mkdtempSync(join(tmpdir(), 'record-'));
  const passes = Array.from({ length: 60 }, (_, i) => `PASS  check ${i} | got=x want=x`).join('\n');
  writeFileSync(join(dir, 'report.txt'), `${kitLine === null ? '' : `${kitLine}\n`}${passes}\n`);
  return run('python3', ['scripts/record_beta_pass.py', 'supabase/migrations/034_connections_only_directory.sql', '--report', join(dir, 'report.txt')]);
}

test('recording a beta pass by hand refuses a report from an older or different kit', () => {
  const none = recordPass(null);
  assert.notEqual(none.status, 0);
  assert.match(none.stderr + none.stdout, /no "INFO  test kit sha256/);
  const other = recordPass('INFO  test kit sha256:0123456789abcdef');
  assert.notEqual(other.status, 0);
  assert.match(other.stderr + other.stdout, /out of date: install the repo file there/);
});
