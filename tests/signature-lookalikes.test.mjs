// Duplicate detection sees only entries that look like one of your own (migration 033). The rules live in the
// database and are exercised for real by the matrix in supabase/tests/harness.sql; these tests pin the
// connection between the database's copy of the matching rules and the app's (js/labels.js,
// js/duplicates.js), so one cannot drift from the other without a failing test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (text) => text.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
const MIGRATION = code(read('supabase/migrations/033_signatures_only_for_lookalikes.sql'));
const LABELS = read('js/labels.js');
const DUPLICATES = read('js/duplicates.js');

function loadApp() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${LABELS}\n${DUPLICATES}\nthis.noise = PLACE_NAME_NOISE_WORDS; this.norm = normalizePlaceName; this.alike = placesLikelySame; this.windowDays = DUPLICATE_DATE_WINDOW_DAYS;`, ctx);
  return ctx;
}

test('the database drops exactly the filler words the app drops', () => {
  const app = loadApp();
  const list = /w <> all \(array\[([^\]]*)\]\)/.exec(MIGRATION)[1];
  const sql = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(sql, [...app.noise]);
});

test('the database normalises a name with the same steps as the app', () => {
  assert.match(MIGRATION, /lower\(coalesce\(p, ''\)\)/);
  assert.match(MIGRATION, /lower\(coalesce\(p, ''\)\), '\[\^a-z0-9\\s\]', ' ', 'g'\)/);
  assert.match(MIGRATION, /'\\s\+', ' ', 'g'/);
  // and the app still does it that way
  const app = loadApp();
  assert.equal(app.norm('The Cafe Roma'), 'roma');
  assert.equal(app.norm("Joe's Pizza!"), 'joe s pizza');
});

test('two names are "alike" in the database by the rule the app uses', () => {
  const fn = /function public\.bb_places_alike[\s\S]*?\$\$;/.exec(MIGRATION)[0];
  assert.match(fn, /a = b/);
  assert.match(fn, /length\(a\) >= 4 and position\(a in b\) > 0/);
  assert.match(fn, /length\(b\) >= 4 and position\(b in a\) > 0/);
  const app = loadApp();
  // the same shape of rule in the app
  assert.match(DUPLICATES, /a === b \|\| \(a\.length >= 4 && b\.includes\(a\)\) \|\| \(b\.length >= 4 && a\.includes\(b\)\)/);
  assert.equal(app.alike('The Place B Restaurant', 'Place B'), true);
  assert.equal(app.alike('Place A', 'Place B'), false);
});

test('the date window in the database is the app\'s', () => {
  const app = loadApp();
  assert.equal(app.windowDays, 1);
  assert.match(MIGRATION, /abs\(me\.ate_on - e\.ate_on\) <= 1/);
});

test('another person\'s row appears only when connected, not blocked, and a look-alike of one of yours', () => {
  const view = /create or replace view public\.entry_signatures as[\s\S]*?;\n/.exec(MIGRATION)[0];
  assert.match(view, /e\.owner_id = auth\.uid\(\)/, 'your own rows are always yours');
  assert.match(view, /s\.status = 'accepted'/);
  assert.match(view, /from public\.blocks b/);
  assert.match(view, /p\.account_paused/);
  assert.match(view, /exists \(select 1 from me\s+where abs\(me\.ate_on - e\.ate_on\) <= 1\s+and public\.bb_places_alike\(me\.place, public\.bb_norm_place\(e\.place_name\)\)\)/);
  // "me" is only the caller's own completed entries
  const me = /with me as materialized \(([\s\S]*?)\)\s+select e\.id/.exec(view)[1];
  assert.match(me, /m\.owner_id = auth\.uid\(\)/);
  assert.match(me, /m\.status = 'complete'/);
});

test('the view keeps its columns, so the app\'s two reads of it keep working', () => {
  assert.match(MIGRATION, /select e\.id, e\.owner_id, e\.place_name, e\.ate_on, e\.coords, e\.created_at/);
  const storage = read('js/storage.js');
  const reads = [...storage.matchAll(/\.from\('entry_signatures'\)\s*\.select\('([^']*)'\)/g)].map((m) => m[1]);
  assert.equal(reads.length, 2);
  for (const cols of reads) assert.equal(cols, 'id, owner_id, place_name, ate_on, coords, created_at');
});

test('the helpers can be run by signed-in people and not by the signed-out', () => {
  for (const fn of ['bb_norm_place\\(text\\)', 'bb_places_alike\\(text, text\\)']) {
    assert.match(MIGRATION, new RegExp(`revoke all on function public\\.${fn} from public, anon;`));
    assert.match(MIGRATION, new RegExp(`grant execute on function public\\.${fn} to authenticated;`));
  }
});
