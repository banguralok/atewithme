// Automatic account deletion (audit item 4.2): a daily 00:00 UTC sweep, an admin's manual fallback,
// a run log, and what the Insights page says about it. The sweep logic itself runs inside Supabase
// (edge function + database), so these tests pin the parts that must never quietly change: who may
// start a sweep, that a preview can never be started by the scheduler, that no secret is committed,
// and the sentence an admin reads when the daily run has gone quiet.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import {
  handleRequest, originAllowed, ALLOWED_ORIGINS, MAX_ACCOUNTS_PER_RUN, ORPHAN_MIN_AGE, ORPHAN_BATCH, ORPHAN_MAX_ROUNDS,
} from '../supabase/functions/run-scheduled-deletions/core.mjs';
import { originAllowed as proxyOriginAllowed, ALLOWED_ORIGINS as PROXY_ALLOWED_ORIGINS } from '../supabase/functions/gemini-proxy/core.mjs';
import { makeWorld, makeCreateClient, ENV } from './helpers/fake-admin.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const FUNCTION_TS = read('supabase/functions/run-scheduled-deletions/index.ts');
const plain = (v) => JSON.parse(JSON.stringify(v));
const MIGRATION = read('supabase/migrations/029_scheduled_deletion_sweep.sql');
const INSIGHTS_JS = read('js/insights.js');
const INSIGHTS_HTML = read('insights.html');

// ---------- what the admin is told ----------
const { describeDeletionRuns, describeAiModel } = vm.runInNewContext(
  `${INSIGHTS_JS}\n;({ describeDeletionRuns, describeAiModel })`,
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

// ---------- the function itself, run against a fake database ----------
const DAY = 24 * 3600 * 1000;
const T0 = Date.parse('2026-10-22T00:00:00Z');
const isoAgo = (days) => new Date(T0 - days * DAY).toISOString();

function setup({ origin } = {}) {
  const world = makeWorld({ now: T0 });
  const call = async ({ secret, token, body, headers = {} } = {}) => {
    const h = { ...headers };
    if (secret) h['x-cron-secret'] = secret;
    if (token) h.Authorization = `Bearer ${token}`;
    if (origin) h.origin = origin;
    const req = new Request('https://x.supabase.co/functions/v1/run-scheduled-deletions', {
      method: 'POST', headers: h, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = await handleRequest(req, { env: (k) => ENV[k], createClient: makeCreateClient(world), now: () => T0 });
    return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
  };
  const admin = world.addUser('admin-1');
  world.tables.admins.push({ user_id: admin });
  world.tokens['admin-token'] = admin;
  const ordinary = world.addUser('ordinary-1');
  world.tokens['ordinary-token'] = ordinary;
  const cron = () => call({ secret: world.cronSecret });
  return { world, call, cron };
}

const due = (world, id, daysAgo = 31) => world.addUser(id, { deletion_requested_at: isoAgo(daysAgo) });

test('the function has exactly two ways in: the scheduler secret, or a signed-in admin', async () => {
  const { world, call } = setup();
  due(world, 'leaver');
  assert.equal((await call()).status, 401, 'no secret, no sign-in');
  assert.equal((await call({ secret: 'wrong'.repeat(10) })).status, 401, 'a wrong secret');
  assert.equal((await call({ secret: world.cronSecret.slice(0, 39) })).status, 401, 'a secret that is nearly right');
  assert.equal((await call({ token: 'nobody-token' })).status, 401, 'a token that belongs to nobody');
  assert.equal((await call({ token: 'ordinary-token' })).status, 403, 'a signed-in person who is not an admin');
  assert.equal(world.deletedUsers.length, 0, 'every refusal left everyone alone');
  assert.equal(world.tables.job_runs.length, 0, 'and wrote no run');
  assert.equal((await call({ token: 'admin-token' })).status, 200);
});

test('a wrong secret is not rescued by a valid admin token sent with it', async () => {
  const { world, call } = setup();
  due(world, 'leaver');
  const out = await call({ secret: 'wrong'.repeat(10), token: 'admin-token' });
  assert.equal(out.status, 401);
  assert.equal(world.deletedUsers.length, 0);
});

test('only an admin can ask for a preview; the scheduler never can', async () => {
  const { world, call, cron } = setup();
  due(world, 'leaver');
  // the scheduler sends a preview request: it is ignored, a real run happens
  const sneaky = await call({ secret: world.cronSecret, body: { dryRun: true } });
  assert.equal(sneaky.json.dryRun, undefined);
  assert.deepEqual(plain(world.deletedUsers), ['leaver']);
  // an admin's preview lists and changes nothing
  due(world, 'leaver-2');
  const preview = await call({ token: 'admin-token', body: { dryRun: true } });
  assert.equal(preview.json.dryRun, true);
  assert.equal(preview.json.due, 1);
  assert.deepEqual(plain(preview.json.wouldProcess.map((p) => p.userId)), ['leaver-2']);
  assert.deepEqual(plain(world.deletedUsers), ['leaver'], 'nobody more was erased');
  assert.equal(world.tables.job_runs.at(-1).dry_run, true);
  // anything other than a literal true is not a preview
  due(world, 'leaver-3');
  await call({ token: 'admin-token', body: { dryRun: 'true' } });
  assert.ok(world.deletedUsers.includes('leaver-2') && world.deletedUsers.includes('leaver-3'), 'the string "true" is not a preview');
  void cron;
});

test('a run an admin starts by hand is written to the audit log with who they are; the scheduler\'s is not (it is nobody)', async () => {
  const { world, call, cron } = setup();
  await call({ token: 'admin-token', body: { dryRun: true } });
  await call({ token: 'admin-token' });
  await cron();
  const rows = world.tables.admin_audit_log;
  assert.deepEqual(plain(rows.map((r) => [r.actor, r.action])), [['admin-1', 'deletion_run.preview'], ['admin-1', 'deletion_run.manual']]);
  assert.equal(rows[1].detail.run_id, world.tables.job_runs[1].id, 'it points at the run it started');
  assert.equal((await call({ token: 'ordinary-token' })).status, 403);
  assert.equal(world.tables.admin_audit_log.length, 2, 'a refused caller writes nothing');
});

test('if the audit row cannot be written, the run still goes ahead (the run log still shows it happened)', async () => {
  const { world, call } = setup();
  due(world, 'leaver');
  delete world.tables.admin_audit_log;                      // the fake then answers "no such table" instead of throwing
  const out = await call({ token: 'admin-token' });
  assert.equal(out.status, 200);
  assert.deepEqual(plain(world.deletedUsers), ['leaver']);
});

test('only accounts whose 30 days are over are erased', async () => {
  const { world, cron } = setup();
  due(world, 'old', 31);
  due(world, 'recent', 10);
  due(world, 'edge-just-inside', 29.99);
  world.addUser('never-asked');
  const out = await cron();
  assert.deepEqual(plain(world.deletedUsers), ['old']);
  assert.equal(out.json.processed, 1);
  assert.ok(world.users.has('recent') && world.users.has('edge-just-inside') && world.users.has('never-asked'));
});

test('a run is bounded: 25 accounts, the rest wait for the next run', async () => {
  const { world, cron } = setup();
  for (let i = 0; i < 30; i++) due(world, `leaver-${String(i).padStart(2, '0')}`, 40 - i * 0.1);
  const out = await cron();
  assert.equal(out.json.processed, MAX_ACCOUNTS_PER_RUN);
  assert.equal(out.json.remaining, 5);
  assert.equal(world.deletedUsers.length, 25);
  assert.equal(world.deletedUsers[0], 'leaver-00', 'the longest-waiting go first');
});

test('a run cannot overlap itself; a dead one (older than ten minutes) does not block', async () => {
  const { world, call, cron } = setup();
  due(world, 'leaver');
  world.tables.job_runs.push({ id: 'live', job: 'run-scheduled-deletions', dry_run: false, started_at: new Date(T0 - 2 * 60 * 1000).toISOString(), finished_at: null });
  const blocked = await cron();
  assert.equal(blocked.status, 409);
  assert.match(blocked.json.error, /already in progress/);
  assert.equal(world.deletedUsers.length, 0);
  // a preview does not need the lock
  assert.equal((await call({ token: 'admin-token', body: { dryRun: true } })).status, 200);
  // a run that never finished and is old is treated as dead
  world.tables.job_runs[0].started_at = new Date(T0 - 11 * 60 * 1000).toISOString();
  assert.equal((await cron()).status, 200);
  assert.deepEqual(plain(world.deletedUsers), ['leaver']);
});

test('every real run is written to the run log, with what it did', async () => {
  const { world, cron } = setup();
  due(world, 'leaver');
  const entry = world.addEntry('leaver');
  world.addFile(`leaver/${entry}/a.jpg`);
  await cron();
  const row = world.tables.job_runs.at(-1);
  assert.equal(row.job, 'run-scheduled-deletions');
  assert.equal(row.triggered_by, 'cron');
  assert.equal(row.dry_run, false);
  assert.equal(row.ok, true);
  assert.equal(row.due, 1);
  assert.equal(row.processed, 1);
  assert.equal(row.failed, 0);
  assert.ok(row.finished_at);
  assert.equal(row.detail.results[0].entriesErased, 1);
  assert.ok(row.detail.orphans, 'the unclaimed-files result is in the log too');
});

// ---------- what happens to one account ----------
test('an entry nobody accepted is erased with its photos; an accepted one is handed to the first person, who is told', async () => {
  const { world, cron } = setup();
  const leaver = due(world, 'leaver');
  const first = world.addUser('first-recipient');
  const second = world.addUser('second-recipient');
  const alone = world.addEntry(leaver, 'Alone dish');
  const offered = world.addEntry(leaver, 'Offered, never accepted');
  const shared = world.addEntry(leaver, 'Shared dish');
  world.addShare(offered, leaver, first, 'pending');
  world.addShare(shared, leaver, second, 'accepted', '2026-02-01T00:00:00Z');
  world.addShare(shared, leaver, first, 'accepted', '2026-01-01T00:00:00Z');   // accepted earlier: this one is first
  for (const e of [alone, offered, shared]) { world.addFile(`leaver/${e}/p.jpg`); world.addFile(`leaver/${e}/p-thumb.jpg`); }

  await cron();

  assert.ok(!world.users.has('leaver'), 'the account is gone');
  assert.equal(world.tables.entries.find((e) => e.id === alone), undefined);
  assert.equal(world.tables.entries.find((e) => e.id === offered), undefined, 'an offer nobody accepted gave nobody a claim');
  const handed = world.tables.entries.find((e) => e.id === shared);
  assert.equal(handed.owner_id, 'first-recipient', 'the one who accepted first');
  assert.equal(world.tables.shares.filter((s) => s.entry_id === shared).length, 0, 'the old share rows are gone');
  const told = world.tables.notifications.filter((n) => n.type === 'entry_transferred');
  assert.equal(told.length, 1);
  assert.equal(told[0].user_id, 'first-recipient');
  assert.equal(told[0].entry_id, shared);
  assert.doesNotMatch(told[0].message, /leaver/, 'the message carries no name');
  // files: the erased entries\' files are gone, the handed-over entry\'s files stay
  assert.deepEqual(plain([...world.objects.keys()].sort()), [`leaver/${shared}/p-thumb.jpg`, `leaver/${shared}/p.jpg`].sort());
});

test('after the person is gone, everything else in their storage folder goes too, except entries handed on', async () => {
  const { world, cron } = setup();
  const leaver = due(world, 'leaver');
  const buddy = world.addUser('buddy');
  const shared = world.addEntry(leaver);
  world.addShare(shared, leaver, buddy);
  const earlier = 'deadbeef-0000-4000-8000-00000000aaaa';       // an entry the person deleted months ago
  world.addFile(`leaver/${shared}/keep.jpg`);
  world.addFile(`leaver/${earlier}/old-1.jpg`);
  world.addFile(`leaver/${earlier}/old-2.jpg`);
  world.addFile('leaver/loose-file.jpg');
  world.addUser('someone-else');
  world.addEntry('someone-else', 'Theirs', 'aaaaaaaa-0000-4000-8000-000000000001');
  world.addFile('someone-else/aaaaaaaa-0000-4000-8000-000000000001/theirs.jpg');
  const out = await cron();
  assert.deepEqual(plain([...world.objects.keys()].sort()), [`leaver/${shared}/keep.jpg`, 'someone-else/aaaaaaaa-0000-4000-8000-000000000001/theirs.jpg'].sort());
  assert.equal(out.json.results[0].filesRemoved, 3);
});

test('a folder with more than a page of files is cleared completely', async () => {
  const { world, cron } = setup();
  due(world, 'leaver');
  const old = 'deadbeef-0000-4000-8000-00000000bbbb';
  for (let i = 0; i < 1250; i++) world.addFile(`leaver/${old}/f${String(i).padStart(4, '0')}.jpg`);
  await cron();
  assert.equal([...world.objects.keys()].filter((p) => p.startsWith('leaver/')).length, 0);
});

test('if the auth service refuses to delete the person, their files are NOT swept and the failure is logged', async () => {
  const { world, cron } = setup();
  const leaver = due(world, 'stuck');
  due(world, 'fine');
  world.deleteUserFails.add('stuck');
  const old = 'deadbeef-0000-4000-8000-00000000cccc';
  world.addFile(`stuck/${old}/keep-for-now.jpg`, isoAgo(1));   // too new for the unclaimed-files clean-up, so only the erasure sweep could remove it
  const out = await cron();
  assert.ok(world.users.has('stuck'), 'still there');
  assert.ok(!world.users.has('fine'), 'one failing account does not stop the next');
  assert.equal(out.json.failed, 1);
  assert.ok(world.objects.has(`stuck/${old}/keep-for-now.jpg`), 'a live account keeps what it has left');
  const row = world.tables.job_runs.at(-1);
  assert.equal(row.ok, false);
  assert.match(row.error, /1 account\(s\) could not be fully deleted/);
  assert.equal(row.failed, 1);
  void leaver;
});

test('if the shares of an entry cannot be read, the account is left alone rather than erased wrongly', async () => {
  const { world, cron } = setup();
  const leaver = due(world, 'careful');
  const buddy = world.addUser('buddy');
  const shared = world.addEntry(leaver, 'Shared');
  world.addShare(shared, leaver, buddy);
  world.sharesReadFails.add(shared);
  world.addFile(`careful/${shared}/p.jpg`);
  const out = await cron();
  assert.ok(world.users.has('careful'));
  assert.equal(world.tables.entries.find((e) => e.id === shared).owner_id, 'careful', 'not erased, not handed over');
  assert.ok(world.objects.has(`careful/${shared}/p.jpg`));
  assert.equal(out.json.failed, 1);
  assert.match(world.tables.job_runs.at(-1).detail.results[0].error, /could not read the shares/);
});

// ---------- files nobody points to ----------
test('unclaimed files are removed through Storage after the accounts, and counted', async () => {
  const { world, cron } = setup();
  const live = world.addEntry('ordinary-1', 'Live');
  const gone = 'deadbeef-0000-4000-8000-00000000dddd';
  world.addFile(`ordinary-1/${live}/live.jpg`, isoAgo(30));
  world.addFile(`ordinary-1/${gone}/gone-a.jpg`, isoAgo(30));
  world.addFile(`ordinary-1/${gone}/gone-b.jpg`, isoAgo(30));
  world.addFile(`ordinary-1/${gone}/too-new.jpg`, isoAgo(1));
  const out = await cron();
  assert.deepEqual(plain([...world.objects.keys()].sort()), [`ordinary-1/${gone}/too-new.jpg`, `ordinary-1/${live}/live.jpg`].sort());
  assert.equal(out.json.unclaimedFilesRemoved, 2);
  const asked = world.rpcCalls.find((c) => c.name === 'orphan_photo_paths');
  assert.deepEqual(plain(asked.args), { p_older_than: ORPHAN_MIN_AGE, p_limit: ORPHAN_BATCH });
});

test('a preview only counts unclaimed files; nothing is removed', async () => {
  const { world, call } = setup();
  const gone = 'deadbeef-0000-4000-8000-00000000eeee';
  world.addFile(`ordinary-1/${gone}/a.jpg`, isoAgo(30));
  const out = await call({ token: 'admin-token', body: { dryRun: true } });
  assert.equal(out.json.unclaimedFiles, 1);
  assert.equal(world.objects.size, 1);
  assert.equal(world.removeCalls.length, 0);
});

test('a long backlog is cleared a few rounds at a time, not all at once', async () => {
  const { world, cron } = setup();
  const gone = 'deadbeef-0000-4000-8000-00000000ffff';
  for (let i = 0; i < ORPHAN_BATCH * ORPHAN_MAX_ROUNDS + 50; i++) world.addFile(`ordinary-1/${gone}/f${String(i).padStart(5, '0')}.jpg`, isoAgo(30));
  const out = await cron();
  assert.equal(out.json.unclaimedFilesRemoved, ORPHAN_BATCH * ORPHAN_MAX_ROUNDS);
  assert.equal(world.objects.size, 50, 'the rest waits for tomorrow');
});

test('when the database refuses the list as too long to be real, nothing is removed and the run says so', async () => {
  const { world, cron } = setup();
  world.addFile(`ordinary-1/deadbeef-0000-4000-8000-000000001111/a.jpg`, isoAgo(30));
  world.orphanRpcError = 'too_many_unclaimed_files: 900 of 1000 photo files look unclaimed; nothing was listed.';
  const out = await cron();
  assert.equal(world.objects.size, 1);
  assert.equal(world.removeCalls.length, 0);
  const row = world.tables.job_runs.at(-1);
  assert.equal(row.ok, false);
  assert.match(row.error, /Clearing unclaimed files failed: could not look up unclaimed files: too_many_unclaimed_files/);
  assert.equal(out.json.ok, true, 'the accounts part still succeeded and is reported');
});

test('if Storage will not remove a file, the loop stops instead of asking again for ever', async () => {
  const { world, cron } = setup();
  const p = 'ordinary-1/deadbeef-0000-4000-8000-000000002222/stuck.jpg';
  world.addFile(p, isoAgo(30));
  world.removeFailsFor.add(p);
  await cron();
  assert.equal(world.rpcCalls.filter((c) => c.name === 'orphan_photo_paths').length, 1);
  assert.match(world.tables.job_runs.at(-1).error, /would not remove/);
});

// ---------- who may call it from a browser ----------
test('the answer names the caller\'s address only when it is the app\'s own', async () => {
  const mine = setup({ origin: 'https://atewithme.netlify.app' });
  const ok = await mine.call({ token: 'admin-token', body: { dryRun: true } });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://atewithme.netlify.app');
  const stranger = setup({ origin: 'https://evil.example' });
  const no = await stranger.call({ token: 'admin-token', body: { dryRun: true } });
  assert.equal(no.headers.get('access-control-allow-origin'), null);
  const scheduler = setup();
  assert.equal((await scheduler.cron()).headers.get('access-control-allow-origin'), null, 'not a browser: nothing to allow');
  assert.ok(/x-cron-secret/.test(ok.headers.get('access-control-allow-headers')));
});

test('both functions use the same list of allowed addresses', () => {
  const probes = ['https://atewithme.netlify.app', 'https://atewithme.com', 'https://www.atewithme.com', 'https://beta--atewithme.netlify.app',
    'http://localhost:5174', 'http://127.0.0.1:5175', 'https://evil.example', 'https://atewithme.netlify.app.evil.example',
    'http://atewithme.netlify.app', 'https://localhost', '', 'null', 'https://evilatewithme.netlify.app', 'https://a.b--atewithme.netlify.app'];
  for (const o of probes) assert.equal(originAllowed(o), proxyOriginAllowed(o), o);
  assert.deepEqual(plain(ALLOWED_ORIGINS), plain(PROXY_ALLOWED_ORIGINS));
});

test('the wiring file only hands the real client and environment to the core', () => {
  assert.match(FUNCTION_TS, /import \{ handleRequest \} from '\.\/core\.mjs'/);
  assert.match(FUNCTION_TS, /createClient \} from 'jsr:@supabase\/supabase-js@2'/);
  assert.doesNotMatch(FUNCTION_TS, /service_role|eyJ[A-Za-z0-9_-]{10,}/);
  assert.ok(FUNCTION_TS.split('\n').length < 25, 'no logic crept into index.ts');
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

test('with the second step required of admins, an admin who has only typed the password is refused, and one who passed it is not', async () => {
  const { world, call } = setup();
  due(world, 'leaver');
  world.secondFactorRequired = true;
  world.aal = {};
  assert.equal((await call({ token: 'admin-token', body: { dryRun: true } })).status, 403, 'password only');
  world.aal['admin-token'] = 'aal1';
  assert.equal((await call({ token: 'admin-token', body: { dryRun: true } })).status, 403, 'a session at the first level');
  world.aal['admin-token'] = 'aal2';
  assert.equal((await call({ token: 'admin-token', body: { dryRun: true } })).status, 200, 'the second step passed');
  assert.equal((await call({ token: 'ordinary-token' })).status, 403, 'an ordinary person is refused whatever the setting');
  world.secondFactorRequired = false;
  world.aal['admin-token'] = 'aal1';
  assert.equal((await call({ token: 'admin-token', body: { dryRun: true } })).status, 200, 'switched off: as before');
  assert.equal((await call({ secret: world.cronSecret })).status, 200, 'the scheduler is not affected either way');
});

test('the function asks the database whether the caller is an admin, as the caller (no table read of its own)', () => {
  const core = readFileSync(new URL('../supabase/functions/run-scheduled-deletions/core.mjs', import.meta.url), 'utf8');
  assert.match(core, /callerClient\.rpc\('bb_is_admin'\)/);
  assert.match(core, /isAdmin !== true/);
  assert.ok(!/from\('admins'\)/.test(core), 'no separate admin-list check that could drift from the database\'s');
});

test('the AI model line on Insights: nothing while the model is fine, a warning from the first failure until a line says it works again', () => {
  const failed = { triggered_by: 'app', ok: false, started_at: '2026-10-21T08:30:00Z', error: 'The model "m" was not found, and no fallback model is set, so AI requests are failing.' };
  const recovered = { triggered_by: 'app', ok: true, started_at: '2026-10-21T10:00:00Z', error: null };
  assert.equal(describeAiModel([]), null, 'no lines at all: nothing to say');
  assert.equal(describeAiModel(undefined), null);
  assert.equal(describeAiModel([recovered, failed]), null, 'the newest line says it works again');
  const said = describeAiModel([failed]);
  assert.match(said, /^⚠️ The AI helper has a problem with its model \(since 2026-10-21 08:30 UTC\)/);
  assert.match(said, /The model "m" was not found/);
  assert.match(said, /GEMINI_MODEL/);
  assert.match(said, /no deploy needed/);
  assert.equal(describeAiModel([failed, recovered]) !== null, true, 'a failure newer than the recovery shows again');
});
