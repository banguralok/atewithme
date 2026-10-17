// Automatic account deletion (audit item 4.2): a daily 00:00 UTC sweep, an admin's manual fallback,
// a run log, and what the Insights page says about it. The sweep logic itself runs inside Supabase
// (edge function + database), so these tests pin the parts that must never quietly change: who may
// start a sweep, that a preview can never be started by the scheduler, that no secret is committed,
// and the sentence an admin reads when the daily run has gone quiet.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const FUNCTION_TS = read('supabase/functions/run-scheduled-deletions/index.ts');
const MIGRATION = read('supabase/migrations/029_scheduled_deletion_sweep.sql');
const INSIGHTS_JS = read('js/insights.js');
const INSIGHTS_HTML = read('insights.html');

// ---------- what the admin is told ----------
const { describeDeletionRuns } = vm.runInNewContext(
  `${INSIGHTS_JS}\n;({ describeDeletionRuns })`,
  { document: { addEventListener() {} }, console }
);
const HOUR = 3600000;
const NOW = Date.parse('2026-10-18T06:00:00Z');
const run = (over = {}) => ({ triggered_by: 'cron', dry_run: false, started_at: '2026-10-18T00:00:02Z', finished_at: '2026-10-18T00:00:09Z', ok: true, due: 0, processed: 0, failed: 0, error: null, ...over });

test('no automatic run yet is explained, not alarming', () => {
  const said = describeDeletionRuns([], NOW);
  assert.equal(said.warn, false);
  assert.match(said.text, /first is scheduled for 00:00 UTC/);
  // manual runs and previews do not count as the daily run
  assert.equal(describeDeletionRuns([run({ triggered_by: 'manual' }), run({ dry_run: true })], NOW).warn, false);
});

test('a healthy daily run says what it did', () => {
  assert.match(describeDeletionRuns([run()], NOW).text, /Nothing was due/);
  assert.match(describeDeletionRuns([run({ due: 3, processed: 3 })], NOW).text, /3 of 3 due account\(s\) erased/);
  assert.equal(describeDeletionRuns([run()], NOW).warn, false);
});

test('a failed daily run is a warning that names the error and points to the manual button', () => {
  const said = describeDeletionRuns([run({ ok: false, error: 'The scheduler is not configured' })], NOW);
  assert.equal(said.warn, true);
  assert.match(said.text, /failed: The scheduler is not configured/);
  assert.match(said.text, /Process Due Deletions/);
});

test('over 26 hours of silence is a warning; just under is not', () => {
  const quiet = describeDeletionRuns([run({ started_at: new Date(NOW - 27 * HOUR).toISOString() })], NOW);
  assert.equal(quiet.warn, true);
  assert.match(quiet.text, /has not reported in/);
  assert.equal(describeDeletionRuns([run({ started_at: new Date(NOW - 25 * HOUR).toISOString() })], NOW).warn, false);
});

test('a run still going is reported as such', () => {
  assert.match(describeDeletionRuns([run({ finished_at: null, ok: null })], NOW).text, /has not finished yet/);
});

// ---------- who may start a sweep ----------
test('the function has exactly two ways in: the scheduler secret, or a signed-in admin', () => {
  assert.match(FUNCTION_TS, /req\.headers\.get\('x-cron-secret'\)/);
  assert.match(FUNCTION_TS, /admin\.rpc\('verify_cron_secret'/);
  assert.match(FUNCTION_TS, /secretOk !== true/, 'only an explicit true lets the scheduler in');
  assert.match(FUNCTION_TS, /\.from\('admins'\)/, 'the admin path still checks the real admins table');
  assert.match(FUNCTION_TS, /Admin access required\./);
  assert.match(FUNCTION_TS, /Not signed in\./);
});

test('only an admin can ask for a preview; the scheduler never can', () => {
  const guarded = /if \(triggeredBy === 'manual'\) \{[^}]*dryRun = /s.test(FUNCTION_TS);
  assert.ok(guarded, 'dryRun is read only inside the manual branch');
  assert.equal((FUNCTION_TS.match(/dryRun = /g) || []).length, 2, 'dryRun is assigned only to initialise it and to read an admin\'s request');
});

test('a run is bounded and cannot overlap itself', () => {
  assert.match(FUNCTION_TS, /MAX_ACCOUNTS_PER_RUN = 25/);
  assert.match(FUNCTION_TS, /due\.slice\(0, MAX_ACCOUNTS_PER_RUN\)/);
  assert.match(FUNCTION_TS, /already in progress/);
  assert.match(FUNCTION_TS, /\.is\('finished_at', null\)/);
});

test('one account failing cannot stop the others', () => {
  assert.match(FUNCTION_TS, /One account failing must never stop the others/);
});

test('every run, automatic or manual, is written to the run log', () => {
  assert.match(FUNCTION_TS, /\.from\('job_runs'\)\s*\.insert\(\{ job: JOB, triggered_by: triggeredBy, dry_run: dryRun \}\)/);
  assert.match(FUNCTION_TS, /finishRun\(/);
});

// ---------- the database side ----------
test('the daily job is 00:00 UTC and calls only the sweep function', () => {
  assert.match(MIGRATION, /cron\.schedule\('run-scheduled-deletions', '0 0 \* \* \*'/);
  assert.match(MIGRATION, /select public\.call_deletion_sweep\(\)/);
});

test('no secret, key or address is written into the migration', () => {
  assert.doesNotMatch(MIGRATION, /eyJ[A-Za-z0-9_-]{10,}/, 'no JWT-looking key');
  assert.doesNotMatch(MIGRATION, /create_secret\s*\(/, 'secrets are created outside the repo, per environment');
  assert.doesNotMatch(MIGRATION, /https:\/\/[a-z0-9]{20}\.supabase\.co/, 'no project address');
});

test('the secret check and the sweep caller are closed to signed-in people and the public', () => {
  assert.match(MIGRATION, /revoke all on function public\.verify_cron_secret\(text\) from public, anon, authenticated;\s*grant execute on function public\.verify_cron_secret\(text\) to service_role;/);
  assert.match(MIGRATION, /revoke all on function public\.call_deletion_sweep\(\) from public, anon, authenticated;/);
});

test('the run log has row security on, no policy, and no direct access for the app\'s roles', () => {
  assert.match(MIGRATION, /alter table public\.job_runs enable row level security;/);
  assert.match(MIGRATION, /revoke all on public\.job_runs from anon, authenticated;/);
  assert.doesNotMatch(MIGRATION, /create policy[^;]*job_runs/i);
});

test('an admin reads the log only through the admin-gated function', () => {
  assert.match(MIGRATION, /where r\.job = p_job and public\.bb_is_admin\(\)/);
  assert.match(MIGRATION, /revoke all on function public\.admin_last_job_runs\(text\) from public, anon;/);
});

test('a missing scheduler setting is logged as a failed run, never silent', () => {
  assert.match(MIGRATION, /insert into public\.job_runs[\s\S]*The scheduler is not configured/);
});

// ---------- the page ----------
test('every control the script reaches for exists on the page', () => {
  for (const id of ['run-deletions-btn', 'preview-deletions-btn', 'deletions-status', 'deletions-results', 'deletions-lastrun']) {
    assert.ok(INSIGHTS_HTML.includes(`id="${id}"`), `insights.html is missing #${id}`);
    assert.ok(INSIGHTS_JS.includes(`'${id}'`), `insights.js never looks up #${id}`);
  }
  assert.match(INSIGHTS_JS, /rpc\('admin_last_job_runs'\)/);
  assert.match(INSIGHTS_JS, /\{ body: \{ dryRun \} \}/);
});

test('the page no longer says the erasure is only run by hand', () => {
  assert.doesNotMatch(INSIGHTS_HTML, /run by hand, only for accounts/);
  assert.match(INSIGHTS_HTML, /every day at 00:00 UTC/);
});
