// A black-box check of the REAL beta API, the way an attacker or an ordinary person reaches it: through the sign-in service, the
// REST interface, the stored-function calls and the file storage, with real tokens. The beta test kit (supabase/tests/harness.sql)
// proves the database rules from inside; this proves the same rules hold at the front door, and measures what a page really costs.
// Written for audit items 2.5 (no test through the real API), 9.9 (no independent test of the exposed surface) and 17.2 (the
// load numbers were never confirmed against the real API).
//
//   node scripts/api-probe.mjs                 run every check against the beta stage
//   node scripts/api-probe.mjs --no-timing     skip the speed and concurrency numbers
//
// It needs dev/beta.local.json (git ignores it): {"url", "key", "probe": {"probe1": {"email", "password"}, "probe2": ..., "probe3": ...}}
// and the three probe accounts on the beta stage: probe1 an ordinary person with 300 meals, probe2 another person with 40 meals (one
// accepted share to probe1, one offer waiting), probe3 an admin. It REFUSES to run against anything but the beta project.
//
// What it changes on beta: probe1's birthday and anniversary (cleared at the end) and one temporary meal (put back at the end), and one tiny photo file (removed at the
// end where the storage rules allow it). Nothing else, and nothing anywhere near production.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { totp, secondsLeftInStep } from '../tests/helpers/totp.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(readFileSync(join(ROOT, 'dev', 'beta.local.json'), 'utf8'));
const BETA_REF = 'wsalcbjmbhfirczzwvpq';
const PROD_REF = 'gbuuolhtsfzsaldsprfl';
if (!cfg.url.includes(BETA_REF) || cfg.url.includes(PROD_REF)) { console.error('Refusing to run: this tool only talks to the beta stage.'); process.exit(2); }
if (!cfg.probe || !cfg.probe.probe1 || !cfg.probe.probe2 || !cfg.probe.probe3) { console.error('dev/beta.local.json needs a "probe" section with probe1, probe2 and probe3.'); process.exit(2); }
const TIMING = !process.argv.includes('--no-timing');

// ---------- plumbing ----------
async function call(method, path, { token, body, headers = {}, raw } = {}) {
  const t0 = performance.now();
  const res = await fetch(`${cfg.url}${path}`, {
    method,
    headers: { apikey: cfg.key, Authorization: `Bearer ${token || cfg.key}`, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: raw ? body : (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: res.status, json, text, bytes: Buffer.byteLength(text), ms: performance.now() - t0 };
}
const rest = (token, path, extra = {}) => call(extra.method || 'GET', `/rest/v1/${path}`, { token, ...extra });
const rpc = (token, name, args = {}) => call('POST', `/rest/v1/rpc/${name}`, { token, body: args });
const rows = (r) => (Array.isArray(r.json) ? r.json : []);
const denied = (r) => r.status === 401 || r.status === 403 || (r.json && /42501|permission denied|row-level security/i.test(JSON.stringify(r.json)));
const nothing = (r) => denied(r) || r.status === 404 || (r.status >= 200 && r.status < 300 && rows(r).length === 0 && !(r.json && !Array.isArray(r.json) && Object.keys(r.json).length));

const results = [];
const check = (label, ok, detail = '') => { results.push({ ok: !!ok, label }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? ` | ${String(detail).slice(0, 220)}` : ''}`); };
const info = (text) => console.log(`INFO  ${text}`);

async function signIn(who) {
  const r = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: cfg.probe[who].email, password: cfg.probe[who].password } });
  if (r.status !== 200) throw new Error(`could not sign ${who} in (${r.status}): is the probe account on the beta stage?`);
  return { token: r.json.access_token, id: r.json.user.id };
}

const ZERO = '00000000-0000-4000-8000-000000000000';
const dummyFor = (type) => (/^date/.test(type) ? '2026-01-01' : /^uuid/.test(type) ? ZERO : /^boolean/.test(type) ? false : /^(integer|int)/.test(type) ? 1 : /^jsonb/.test(type) ? {} : /\[\]/.test(type) ? [] : 'x');
function parseArgs(argText) {
  const out = {};
  argText.split(',').map((s) => s.trim()).filter(Boolean).forEach((part) => { const m = /^(\w+)\s+(.+)$/.exec(part); if (m) out[m[1]] = dummyFor(m[2]); });
  return out;
}

// What the database lists as callable from the outside (kept by hand with supabase/SCHEMA_CURRENT.md; a mismatch shows up below)
const FUNCTIONS = JSON.parse(readFileSync(join(ROOT, 'scripts', 'api-probe-functions.json'), 'utf8'));
const TABLES = [...readFileSync(join(ROOT, 'supabase', 'SCHEMA_CURRENT.md'), 'utf8').matchAll(/^### `([a-z_]+)`/gm)].map((m) => m[1]);

// ---------- go ----------
const p1 = await signIn('probe1'); const p2 = await signIn('probe2'); const p3 = await signIn('probe3');
check('the three probe accounts sign in through the real sign-in service', p1.token && p2.token && p3.token);
const wrong = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: cfg.probe.probe1.email, password: 'not-the-password' } });
check('a wrong password is refused', wrong.status === 400 || wrong.status === 401, wrong.status);
const forged = await rest('not-a-real-token', 'entries?select=id&limit=1');
check('a made-up token is refused', forged.status === 401, forged.status);

// --- put things back to a known state ---
await rest(p1.token, `entries?food=like.probe-temp*`, { method: 'DELETE' });
await rest(p1.token, `profiles?id=eq.${p1.id}`, { method: 'PATCH', body: { birthday: null, anniversary: null }, headers: { Prefer: 'return=minimal' } });

// ========== signed out ==========
console.log('--- signed out (only the public key) ---');
let leaked = [];
for (const t of TABLES) {
  const r = await rest(null, `${t}?select=*&limit=1`);
  if (!nothing(r)) leaked.push(`${t}:${r.status}`);
}
check(`none of the ${TABLES.length} tables or views gives a signed-out visitor any row`, leaked.length === 0, leaked.join(', '));
const openFns = [];
for (const f of FUNCTIONS) {
  const r = await rpc(null, f.name, parseArgs(f.args));
  const allowed = f.anon === true;
  if (allowed ? denied(r) : !denied(r)) openFns.push(`${f.name}:${r.status}`);
}
check(`a signed-out visitor can call only the functions meant for them (${FUNCTIONS.filter((f) => f.anon).map((f) => f.name).join(', ')}) out of ${FUNCTIONS.length}`, openFns.length === 0, openFns.join(', '));
const anonWrite = await rest(null, 'entries', { method: 'POST', body: { owner_id: p1.id, food: 'probe-temp anon' }, headers: { Prefer: 'return=minimal' } });
check('a signed-out visitor cannot write a meal', denied(anonWrite), anonWrite.status);
const anonList = await call('POST', '/storage/v1/object/list/photos', { body: { prefix: '', limit: 10 } });
check('a signed-out visitor cannot list the photo files', denied(anonList) || (anonList.status === 200 && rows(anonList).length === 0), anonList.status);
const anonSign = await call('POST', '/storage/v1/object/sign/photos/anything.jpg', { body: { expiresIn: 60 } });
check('a signed-out visitor cannot get a link to a photo', anonSign.status >= 400, anonSign.status);
const publicUrl = await call('GET', '/storage/v1/object/public/photos/anything.jpg');
check('the photo bucket is not public', publicUrl.status >= 400, publicUrl.status);

// ========== an ordinary signed-in person ==========
console.log('--- an ordinary person (probe1) ---');
const mine = await rest(p1.token, 'entries?select=id,owner_id,food,rating,updated_at&limit=2000');
const mineRows = rows(mine);
const owners = new Set(mineRows.map((e) => e.owner_id));
check('they see their own 300 meals and the one meal shared with them: 301', mineRows.length === 301, mineRows.length);
check('...and nobody else\'s (only their own id and the sharer\'s)', owners.size === 2 && owners.has(p1.id) && owners.has(p2.id), [...owners].join(','));
check('a meal only offered to them (not accepted) is not visible', !mineRows.some((e) => e.id === 'b3100000-0000-4000-8000-000000000002'));
const others = await rest(p1.token, `entries?select=id&owner_id=eq.${p2.id}`);
check('of the other person\'s 40 meals they see exactly the one shared', rows(others).length === 1, rows(others).length);

const victimId = 'b3100000-0000-4000-8000-000000000003';
const upd = await rest(p1.token, `entries?id=eq.${victimId}`, { method: 'PATCH', body: { rating: 1, food: 'hacked' }, headers: { Prefer: 'return=representation' } });
check('they cannot change another person\'s meal', rows(upd).length === 0, JSON.stringify(upd.json));
const sharedUpd = await rest(p1.token, `entries?id=eq.b3100000-0000-4000-8000-000000000001`, { method: 'PATCH', body: { food: 'hacked shared' }, headers: { Prefer: 'return=representation' } });
check('they cannot change a meal that is only shared with them', rows(sharedUpd).length === 0, JSON.stringify(sharedUpd.json));
const del = await rest(p1.token, `entries?id=eq.${victimId}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
check('they cannot delete another person\'s meal', rows(del).length === 0, JSON.stringify(del.json));
const forge = await rest(p1.token, 'entries', { method: 'POST', body: { owner_id: p2.id, food: 'probe-temp forged' }, headers: { Prefer: 'return=representation' } });
check('they cannot write a meal in someone else\'s name', denied(forge) || rows(forge).length === 0, forge.status);
const still = await rest(p2.token, `entries?select=food,rating&id=eq.${victimId}`);
check('...and the other person\'s meal is exactly as it was', rows(still).length === 1 && rows(still)[0].food === 'other dish 3', JSON.stringify(still.json));

const profs = await rest(p1.token, 'profiles?select=id');
check('they can read only their own profile row', rows(profs).length === 1 && rows(profs)[0].id === p1.id, rows(profs).length);
const dir = await rest(p1.token, 'profile_directory?select=id');
const dirIds = new Set(rows(dir).map((d) => d.id));
check('the directory shows them only themselves and people they are connected to (the sharer), not everyone', dirIds.has(p1.id) && dirIds.has(p2.id) && !dirIds.has(p3.id), [...dirIds].length);
const closed = ['admin_audit_log', 'rate_counters', 'blocked_email_domains', 'admins', 'user_roles', 'ai_usage', 'job_runs', 'legal_acceptances'];
const openTables = [];
for (const t of closed) {
  const r = await rest(p1.token, `${t}?select=*&limit=5`);
  const ownOnly = (t === 'legal_acceptances' || t === 'ai_usage') && rows(r).every((x) => x.user_id === p1.id);
  if (!(nothing(r) || ownOnly)) openTables.push(`${t}:${r.status}`);
}
check('the tables kept for the system (audit log, counters, blocked domains, admin lists, run log) show an ordinary person nothing', openTables.length === 0, openTables.join(', '));
const gone = await rest(p1.token, 'family_members?select=*&limit=1');
check('the family table of migration 046 no longer exists', gone.status === 404, gone.status);

// admin functions
const adminOpen = [];
for (const f of FUNCTIONS.filter((x) => x.name.startsWith('admin_'))) {
  const r = await rpc(p1.token, f.name, parseArgs(f.args));
  // "nothing" is no rows, or rows of nothing but zeros (the funnel and retention reports answer with their zero counts)
  const zeros = (v) => (v === null || v === 0 || v === '' || (typeof v === 'string' && /^(Opened|Started|Finished|Shared)/.test(v)) || (typeof v === 'number' && v === 0));
  const onlyZeros = Array.isArray(r.json) && r.json.every((row) => Object.entries(row).every(([k, v]) => /step|window_days/.test(k) || zeros(v)));
  const empty = r.status >= 200 && r.status < 300 && (r.json === null || (Array.isArray(r.json) && (r.json.length === 0 || onlyZeros)) || r.text === '' || r.text === 'null' || r.text === '""');
  if (!(denied(r) || r.status >= 400 || empty)) adminOpen.push(`${f.name}:${r.status}`);
}
check('every admin function gives an ordinary person nothing (an error, or an empty answer)', adminOpen.length === 0, adminOpen.join(', '));
const promote = await rpc(p1.token, 'admin_set_role', { target_user: p2.id, new_role: 'admin' });
const roles = await rpc(p3.token, 'admin_list_roles');
const p2Role = rows(roles).find((r) => r.user_id === p2.id);
check('an ordinary person trying to give someone a role changes nothing', promote.status >= 400 && (!p2Role || (p2Role.role !== 'admin' && p2Role.is_admin !== true)), `${promote.status} ${JSON.stringify(p2Role)}`);
const me = await rpc(p1.token, 'bb_my_access');
check('they are not an admin', !rows(me).some((r) => r.is_admin === true), JSON.stringify(me.json));

// the journal digest (045), through the real API
const d1 = await rpc(p1.token, 'journal_digest');
const d1b = await rpc(p1.token, 'journal_digest');
check('the journal digest counts 301 meals and gives the same answer twice', rows(d1)[0] && Number(rows(d1)[0].n) === 301 && rows(d1)[0].digest === rows(d1b)[0].digest, JSON.stringify(d1.json));
const ownId = mineRows.find((e) => e.owner_id === p1.id).id;
await rest(p1.token, `entries?id=eq.${ownId}`, { method: 'PATCH', body: { rating: 3 }, headers: { Prefer: 'return=minimal' } });
const d2 = await rpc(p1.token, 'journal_digest');
check('changing one of their meals changes the digest', rows(d2)[0].digest !== rows(d1)[0].digest);
const dSigned = await rpc(null, 'journal_digest');
check('a signed-out visitor cannot ask for a digest', denied(dSigned), dSigned.status);

// personal details (051), through the real API: only a month and a day are kept, never a home address or a family list
const setDetails = await rest(p1.token, `profiles?id=eq.${p1.id}`, { method: 'PATCH', body: { birthday: '1985-03-14', anniversary: '1984-02-29', home_address: '1 Probe Street', home_coords: { lat: 1, lon: 2 }, family_members: [{ id: 'probe-f1', relationship: 'son', name: 'Probe Son' }] }, headers: { Prefer: 'return=minimal' } });
check('saving a full birthday, a home address and a family list is accepted (and quietly trimmed)', setDetails.status === 204 || setDetails.status === 200, setDetails.status);
const keptDetails = await rest(p1.token, `profiles?select=birthday,anniversary,home_address,home_coords,family_members&id=eq.${p1.id}`);
const kd = rows(keptDetails)[0] || {};
check('...the birthday and the anniversary keep the month and day but not the year', kd.birthday === '2000-03-14' && kd.anniversary === '2000-02-29', JSON.stringify(kd));
check('...no home address or position is kept', kd.home_address === null && kd.home_coords === null, JSON.stringify(kd));
check('...no family member is kept', Array.isArray(kd.family_members) && kd.family_members.length === 0, JSON.stringify(kd));
const withIds = await rest(p1.token, 'entries', { method: 'POST', body: { owner_id: p1.id, food: 'probe-temp family', status: 'complete', companion_family_ids: ['probe-f1'], companion_names: 'Probe Friend' }, headers: { Prefer: 'return=representation' } });
check('a meal cannot point at a saved family member, but keeps the names typed on it', rows(withIds)[0] && rows(withIds)[0].companion_family_ids.length === 0 && rows(withIds)[0].companion_names === 'Probe Friend', JSON.stringify(withIds.json));
const tempId = rows(withIds)[0] && rows(withIds)[0].id;
await rest(p1.token, `profiles?id=eq.${p1.id}`, { method: 'PATCH', body: { birthday: null, anniversary: null }, headers: { Prefer: 'return=minimal' } });
await rest(p1.token, `entries?id=eq.${tempId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
await rest(p1.token, `entries?id=eq.${ownId}`, { method: 'PATCH', body: { rating: mineRows.find((e) => e.id === ownId).rating }, headers: { Prefer: 'return=minimal' } });

// storage
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const upload = (token, path, body, type) => call('POST', `/storage/v1/object/photos/${path}`, { token, body, raw: true, headers: { 'Content-Type': type, 'x-upsert': 'false' } });
const stamp = Date.now();
const ownPath = `${p1.id}/${ZERO.replace(/0/g, 'a')}/probe-${stamp}.png`;
const okUp = await upload(p1.token, ownPath, png, 'image/png');
check('they can upload a small picture into their own folder', okUp.status === 200, `${okUp.status} ${okUp.text.slice(0, 100)}`);
const intoOther = await upload(p1.token, `${p2.id}/${ZERO.replace(/0/g, 'b')}/probe-${stamp}.png`, png, 'image/png');
check('they cannot upload into somebody else\'s folder', intoOther.status >= 400, `${intoOther.status}`);
const badType = await upload(p1.token, `${p1.id}/${ZERO.replace(/0/g, 'a')}/probe-${stamp}.html`, Buffer.from('<script>alert(1)</script>'), 'text/html');
check('a web page (HTML) cannot be stored as a picture', badType.status >= 400, `${badType.status}`);
const svg = await upload(p1.token, `${p1.id}/${ZERO.replace(/0/g, 'a')}/probe-${stamp}.svg`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml');
check('an SVG file cannot be stored', svg.status >= 400, `${svg.status}`);
const big = await upload(p1.token, `${p1.id}/${ZERO.replace(/0/g, 'a')}/probe-big-${stamp}.png`, Buffer.alloc(3 * 1024 * 1024, 1), 'image/png');
check('a file over the 2 MB limit is refused', big.status >= 400, `${big.status}`);
const listOther = await call('POST', '/storage/v1/object/list/photos', { token: p1.token, body: { prefix: `${p2.id}/`, limit: 20 } });
check('they cannot list somebody else\'s photo folder', denied(listOther) || rows(listOther).length === 0, `${listOther.status} ${listOther.text.slice(0, 80)}`);
const signOwn = await call('POST', `/storage/v1/object/sign/photos/${ownPath}`, { token: p1.token, body: { expiresIn: 60 } });
check('they get a link to their own picture, and it works', signOwn.status === 200 && !!(signOwn.json && signOwn.json.signedURL), signOwn.status);
if (signOwn.json && signOwn.json.signedURL) {
  const fetched = await fetch(`${cfg.url}/storage/v1${signOwn.json.signedURL}`);
  check('...and the link serves the same bytes', fetched.status === 200 && (await fetched.arrayBuffer()).byteLength === png.length, fetched.status);
}
const signOther = await call('POST', `/storage/v1/object/sign/photos/${ownPath}`, { token: p2.token, body: { expiresIn: 60 } });
check('another person cannot get a link to that picture', signOther.status >= 400, signOther.status);
await call('DELETE', `/storage/v1/object/photos/${ownPath}`, { token: p1.token });

// ========== an admin ==========
console.log('--- an admin (probe3) ---');
const ov = await rpc(p3.token, 'admin_overview');
check('an admin gets the admin overview', rows(ov).length === 1, ov.status);
const adminEntries = await rest(p3.token, 'entries?select=id&limit=5');
check('an admin still cannot read anybody\'s meals (the admin screens show counts, not entries)', rows(adminEntries).length === 0, rows(adminEntries).length);
const adminUpd = await rest(p3.token, `entries?id=eq.${victimId}`, { method: 'PATCH', body: { food: 'admin edit' }, headers: { Prefer: 'return=representation' } });
check('an admin cannot change a meal either', rows(adminUpd).length === 0, JSON.stringify(adminUpd.json));

// ========== the admin's second factor, with real codes (migration 047) ==========
// probe3 sets up an authenticator app with the real service, switches the requirement on, and shows that a fresh password-only sign-in
// is no longer an admin while one that gave the code is. Everything is put back at the end (requirement off, authenticator removed).
console.log('--- the admin second step (probe3, real codes) ---');
const claim = (token, name) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())[name];
const auth = (token, method, path, body) => call(method, `/auth/v1${path}`, { token, body });
let lastCodeStep = -1;
async function freshCode(secret) {                     // a code the service has not just seen: never the same 30-second step twice in a row
  let step = Math.floor(Date.now() / 30000);
  if (step === lastCodeStep) { await new Promise((r) => setTimeout(r, (secondsLeftInStep() + 0.5) * 1000)); step = Math.floor(Date.now() / 30000); }
  lastCodeStep = step;
  return totp(secret);
}
async function proveSecondStep(token, factorId, secret) {   // challenge and verify: returns a session token that has passed the step
  const ch = await auth(token, 'POST', `/factors/${factorId}/challenge`, {});
  const v = await auth(token, 'POST', `/factors/${factorId}/verify`, { challenge_id: ch.json && ch.json.id, code: await freshCode(secret) });
  return v.status === 200 ? v.json.access_token : null;
}
{
  // start clean: no leftover authenticator from an earlier aborted run (an unfinished one is removable; a finished one needs the step)
  const existing = await auth(p3.token, 'GET', '/factors');
  const leftovers = (Array.isArray(existing.json) ? existing.json : (await auth(p3.token, 'GET', '/user')).json.factors || []);
  for (const f of leftovers.filter((x) => x.status === 'unverified')) await auth(p3.token, 'DELETE', `/factors/${f.id}`);
  const aal1 = (await signIn('probe3')).token;
  check('a password-only sign-in carries the first level in its token', claim(aal1, 'aal') === 'aal1', claim(aal1, 'aal'));
  const st0 = await rpc(aal1, 'admin_second_factor_state');
  check('before anything is set up the admin page is told: not required, no authenticator', rows(st0)[0] && rows(st0)[0].required === false && rows(st0)[0].enrolled === false, JSON.stringify(st0.json));
  const enrol = await auth(aal1, 'POST', '/factors', { factor_type: 'totp', friendly_name: 'probe' });
  const factorId = enrol.json && enrol.json.id;
  const secret = enrol.json && enrol.json.totp && enrol.json.totp.secret;
  check('the real service starts an authenticator setup and gives a key and a picture', !!(factorId && secret && enrol.json.totp.qr_code), enrol.status);
  const turnOnTooEarly = await rpc(aal1, 'admin_set_second_factor_required', { p_on: true });
  check('the requirement cannot be turned on from a password-only session', turnOnTooEarly.status >= 400, turnOnTooEarly.status);
  const aal2 = factorId && secret ? await proveSecondStep(aal1, factorId, secret) : null;
  check('a right code from the authenticator gives a session at the second level', !!aal2 && claim(aal2, 'aal') === 'aal2', aal2 && claim(aal2, 'aal'));
  if (aal2) {
    const wrong = await auth(aal1, 'POST', `/factors/${factorId}/challenge`, {});
    const bad = await auth(aal1, 'POST', `/factors/${factorId}/verify`, { challenge_id: wrong.json && wrong.json.id, code: '000000' });
    check('a wrong code is refused by the real service', bad.status >= 400, bad.status);
    const st1 = await rpc(aal2, 'admin_second_factor_state');
    check('the admin page now sees: authenticator set up, session at the second level', rows(st1)[0] && rows(st1)[0].enrolled === true && rows(st1)[0].level === 'aal2', JSON.stringify(st1.json));
    const offFresh = await rpc((await signIn('probe3')).token, 'admin_overview');
    check('requirement still off: a fresh password-only sign-in still gets the admin numbers', rows(offFresh).length === 1, JSON.stringify(offFresh.json).slice(0, 100));
    const preview = (token) => call('POST', '/functions/v1/run-scheduled-deletions', { token, body: { dryRun: true } });
    const previewOff = await preview(aal1);
    check('the deletion function (preview only) answers a password-only admin while the requirement is off', previewOff.status === 200, `${previewOff.status} ${previewOff.text.slice(0, 100)}`);
    const previewOrdinary = await preview(p1.token);
    check('...and refuses an ordinary person', previewOrdinary.status === 403, previewOrdinary.status);
    const on = await rpc(aal2, 'admin_set_second_factor_required', { p_on: true });
    check('from a session that gave the code, the requirement turns on', on.status === 204 || on.status === 200, `${on.status} ${on.text.slice(0, 100)}`);
    const pw = (await signIn('probe3')).token;                 // a brand new password-only sign-in
    const blocked = await rpc(pw, 'admin_overview');
    check('requirement on: a fresh password-only sign-in gets NOTHING from the admin screens', blocked.status >= 400 || rows(blocked).length === 0, JSON.stringify(blocked.json).slice(0, 100));
    const meBlocked = await rpc(pw, 'bb_my_access');
    check('...and is not an admin as far as the pages can tell', rows(meBlocked)[0] && rows(meBlocked)[0].is_admin === false, JSON.stringify(meBlocked.json));
    const stBlocked = await rpc(pw, 'admin_second_factor_state');
    check('...but can still ask what it needs to prompt for the code', rows(stBlocked)[0] && rows(stBlocked)[0].required === true && rows(stBlocked)[0].level === 'aal1', JSON.stringify(stBlocked.json));
    const previewBlocked = await preview(pw);
    check('requirement on: the deletion function refuses a password-only admin', previewBlocked.status === 403, `${previewBlocked.status} ${previewBlocked.text.slice(0, 100)}`);
    const flipBlocked = await rpc(pw, 'admin_set_second_factor_required', { p_on: false });
    const stillOn = await rpc(aal2, 'admin_second_factor_state');
    check('...and cannot switch the requirement off', flipBlocked.status >= 400 && rows(stillOn)[0].required === true, `${flipBlocked.status}`);
    const pwEntries = await rest(pw, 'entries?select=id&limit=1');
    check('the admin\'s own journal is not affected by the requirement (it is only for the admin screens)', pwEntries.status === 200, pwEntries.status);
    const aal2again = await proveSecondStep(pw, factorId, secret);
    check('giving the code in that sign-in gets the admin numbers back', !!aal2again && rows(await rpc(aal2again, 'admin_overview')).length === 1);
    const previewOn = await preview(aal2again || aal2);
    check('...and answers an admin who gave the code', previewOn.status === 200, `${previewOn.status} ${previewOn.text.slice(0, 100)}`);
    const log = await rpc(aal2again || aal2, 'admin_list_audit_log', { p_limit: 20 });
    check('the switch being turned on is in the audit log', rows(log).some((r) => r.action === 'setting.changed' && r.subject === 'admin_requires_second_factor' && r.detail && r.detail.now === 'on'), JSON.stringify(rows(log).slice(0, 2)));
    const off = await rpc(aal2again || aal2, 'admin_set_second_factor_required', { p_on: false });
    check('from a session that gave the code, the requirement turns off again', off.status === 204 || off.status === 200, off.status);
    const removed = await auth(aal2again || aal2, 'DELETE', `/factors/${factorId}`);
    check('the authenticator is removed again (that needs a session that gave the code)', removed.status === 200, `${removed.status} ${removed.text.slice(0, 100)}`);
    const stEnd = await rpc((await signIn('probe3')).token, 'admin_second_factor_state');
    check('everything is back as it was: not required, nothing set up', rows(stEnd)[0] && rows(stEnd)[0].required === false && rows(stEnd)[0].enrolled === false, JSON.stringify(stEnd.json));
  }
}

// ========== what it really costs ==========
if (TIMING) {
  console.log('--- speed and size through the real API (the database in Ohio, this computer wherever it is) ---');
  const runs = [];
  for (let i = 0; i < 5; i++) runs.push(await rest(p1.token, 'entries?select=*&order=id.asc&limit=500'));
  const digestRuns = [];
  for (let i = 0; i < 5; i++) digestRuns.push(await rpc(p1.token, 'journal_digest'));
  const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
  info(`the journal of 301 meals as the app downloads it: ${Math.round(median(runs.map((r) => r.bytes)) / 1024)} KB, median ${Math.round(median(runs.map((r) => r.ms)))} ms`);
  info(`the question that replaces it when nothing changed: ${median(digestRuns.map((r) => r.bytes))} bytes, median ${Math.round(median(digestRuns.map((r) => r.ms)))} ms`);
  check('the digest answer is a small fraction of the journal (under 2 percent of its size)', median(digestRuns.map((r) => r.bytes)) < 0.02 * median(runs.map((r) => r.bytes)));
  const t0 = performance.now();
  const burst = await Promise.all(Array.from({ length: 60 }, (_, i) => rest(i % 2 ? p1.token : p2.token, 'entries?select=*&order=id.asc&limit=500')));
  const ms = performance.now() - t0;
  const failed = burst.filter((r) => r.status !== 200).length;
  const lat = burst.map((r) => r.ms).sort((a, b) => a - b);
  info(`60 people loading their journal at the same moment: all done in ${Math.round(ms)} ms, median ${Math.round(lat[30])} ms, slowest ${Math.round(lat[59])} ms, ${failed} failed`);
  check('60 simultaneous journal loads all succeed', failed === 0, `${failed} failed: ${[...new Set(burst.filter((r) => r.status !== 200).map((r) => r.status))].join(',')}`);
}

const failedChecks = results.filter((r) => !r.ok);
console.log(`\n${results.length - failedChecks.length} of ${results.length} checks passed`);
process.exit(failedChecks.length ? 1 : 0);
