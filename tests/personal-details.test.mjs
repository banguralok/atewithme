// Migration 051 and the app change that goes with it (audit items 3.10, 3.3, 3.11, 4.6): the app collects a month and a day for a
// birthday and an anniversary, never the year, and no home address and no names or dates for a spouse, children or other family.
// The database keeps the rule whatever app version is open; the app and the pages stop asking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const migration = read('../supabase/migrations/051_stop_collecting_personal_details.sql');
const kit = read('../supabase/tests/harness.sql');
const squash = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

// ---------- the database ----------
function oneTimeCleanup(sql) {
  const a = sql.search(/update public\.profiles\s+set home_address = null, home_coords = null, family_members = '\[\]'::jsonb\s+where home_address is not null/);
  const endMark = 'where cardinality(companion_family_ids) > 0;';
  const b = sql.indexOf(endMark, a) + endMark.length;
  assert.ok(a >= 0 && b > a, 'the one-time cleanup is in the file');
  return sql.slice(a, b);
}

test('the beta test kit runs the migration\'s one-time cleanup word for word', () => {
  assert.equal(squash(oneTimeCleanup(kit)), squash(oneTimeCleanup(migration)));
});

test('the two rules cannot be called from outside and run without special rights', () => {
  for (const fn of ['minimise_profile_details', 'minimise_entry_details']) {
    assert.ok(migration.includes(`revoke all on function public.${fn}() from public, anon, authenticated`), fn);
    const m = migration.match(new RegExp(`create or replace function public\\.${fn}\\(\\) returns trigger\\s+language plpgsql set search_path = ''`));
    assert.ok(m, `${fn} pins its search path`);
  }
  assert.ok(!/security definer/i.test(migration.replace(/--[^\n]*/g, '')), 'neither rule needs special rights');
  assert.ok(!/create policy/i.test(migration), 'no policy is created or changed');
});

test('the rule on profiles keeps month and day with the placeholder year 2000 and keeps no address and no family', () => {
  assert.match(migration, /new\.birthday := make_date\(2000, extract\(month from new\.birthday\)::integer, extract\(day from new\.birthday\)::integer\)/);
  assert.match(migration, /new\.anniversary := make_date\(2000, extract\(month from new\.anniversary\)::integer, extract\(day from new\.anniversary\)::integer\)/);
  assert.match(migration, /new\.home_address := null;\s+new\.home_coords := null;\s+new\.family_members := '\[\]'::jsonb;/);
  assert.match(migration, /create trigger profiles_minimise_details before insert or update on public\.profiles/);
  assert.match(migration, /create trigger entries_minimise_details before insert or update of companion_family_ids on public\.entries/);
});

test('the family table of 046 and everything behind it is removed, and the profile trigger goes before the table', () => {
  const sync = migration.indexOf('drop trigger if exists profiles_sync_family');
  const table = migration.indexOf('drop table if exists public.family_members');
  assert.ok(sync > 0 && table > sync);
  for (const fn of ['sync_family_members()', 'scrub_removed_family_member()', 'scrub_entry_family_ids()', 'family_safe_date(text)']) {
    assert.ok(migration.includes(`drop function if exists public.${fn}`), fn);
  }
});

test('the migration does not recreate what it removes', () => {
  assert.ok(!/create table[^;]*family_members/i.test(migration));
});

// ---------- the profile module ----------
function loadProfileModule() {
  const sent = [];
  const supabaseClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1', email: 'a@example.com' } } } }) },
    from: () => ({ update: (row) => { sent.push(row); return { eq: async () => ({ error: null }) }; } }),
  };
  const AteWithMeWrites = { write: (fn) => fn() };
  const api = vm.runInNewContext(`${read('../js/profile.js')}\n;AteWithMeProfile`, { supabaseClient, AteWithMeWrites, Date, console });
  return { api, sent };
}

test('saving the profile sends only a month and a day, with the placeholder year, and nothing about an address or a family', async () => {
  const { api, sent } = loadProfileModule();
  await api.save({ name: 'A', avatar: '😋', birthday: '03-14', anniversary: '1984-02-29', homeAddress: '1 Road', homeCoords: { lat: 1, lon: 2 }, familyMembers: [{ id: 'x', name: 'Ayaan' }] });
  assert.equal(sent[0].birthday, '2000-03-14');
  assert.equal(sent[0].anniversary, '2000-02-29', '29 February still fits');
  for (const key of ['home_address', 'home_coords', 'family_members']) assert.ok(!(key in sent[0]), `${key} is not sent`);
  assert.ok(!JSON.stringify(sent[0]).includes('Ayaan') && !JSON.stringify(sent[0]).includes('1 Road'));
});

test('a day that does not exist, or text that is not a date, is saved as no date', async () => {
  const { api, sent } = loadProfileModule();
  await api.save({ name: 'A', birthday: '02-30', anniversary: 'garbage' });
  await api.save({ name: 'A', birthday: '13-01', anniversary: null });
  await api.save({ name: 'A', birthday: undefined, anniversary: '2026-04-31' });
  assert.deepEqual(sent.map((r) => [r.birthday, r.anniversary]), [[null, null], [null, null], [null, null]]);
});

test('monthDayOf gives "MM-DD" for a stored date and null for nothing', () => {
  const { api } = loadProfileModule();
  assert.equal(api.monthDayOf('2000-09-12'), '09-12');
  assert.equal(api.monthDayOf('1975-09-12'), '09-12');
  assert.equal(api.monthDayOf(null), null);
  assert.equal(api.monthDayOf(''), null);
});

test('the profile module no longer reads, writes or caches an address or a family list', () => {
  const profile = read('../js/profile.js');
  for (const word of ['home_address', 'home_coords', 'family_members', 'homeAddress', 'homeCoords', 'familyMembers']) {
    assert.ok(!profile.includes(word), `js/profile.js should not mention ${word}`);
  }
});

// ---------- the pages ----------
test('the profile page asks for a month and a day, never a year, and has no address or family section', () => {
  const html = read('../profile.html');
  assert.ok(!/type="date"/.test(html), 'no date box that could hold a year');
  for (const id of ['profile-birthday-month', 'profile-birthday-day', 'profile-anniversary-month', 'profile-anniversary-day']) {
    assert.match(html, new RegExp(`<select[^>]*\\bid="${id}"`), id);
  }
  for (const gone of ['family-list', 'add-family-btn', 'family-form', 'profile-home-address', 'use-home-geo-btn', "Where's home", 'Add a Family Member']) {
    assert.ok(!html.includes(gone), `profile.html should not contain ${gone}`);
  }
  assert.match(html, /never the year/);
});

test('the profile script builds a month list of twelve and keeps 29 February as a real day', () => {
  const js = read('../js/profile-page.js');
  assert.match(js, /DAYS_IN_MONTH = \[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31\]/);
  assert.ok(!/familyMembers|homeCoords|homeAddress/.test(js));
});

test('no script reads a saved family member or a home position any more', () => {
  for (const file of ['capture.js', 'labels.js', 'occasions.js', 'search.js', 'wishlist.js', 'entries-list.js', 'year-review.js', 'graph.js', 'graph-nudge.js', 'stats.js', 'ask.js', 'ai.js', 'geo.js', 'storage.js']) {
    const js = read(`../js/${file}`);
    for (const word of ['familyMembers', 'FamilyIds', 'familyMemberDisplayName', 'resolveFamilyMemberNames', 'matchFamilyIds', 'homeCoords', 'homeAddress']) {
      assert.ok(!js.includes(word), `js/${file} should not mention ${word}`);
    }
  }
});

test('the who-was-there step has no saved-family row, and names can still be typed or picked from contacts', () => {
  const js = read('../js/capture.js');
  assert.ok(!js.includes('wo-family'));
  assert.ok(js.includes('id="wo-names"') && js.includes('wo-contacts'), 'typing names and picking contacts stay');
});

test('the AI prompt and its answer shape carry no family list', () => {
  const ai = read('../js/ai.js');
  assert.ok(!/mentionedFamily|Known family members/.test(ai));
});

test('a birthday or an anniversary stored with the placeholder year still matches a meal on that day', () => {
  const ctx = { document: { addEventListener() {} }, console, window: {}, AteWithMeProfile: { get: () => ({ birthday: '2000-03-14', anniversary: '2000-02-29' }) } };
  const { findMatchingOccasion } = vm.runInNewContext(`${read('../js/labels.js')}\n;({ findMatchingOccasion })`, ctx);
  assert.deepEqual({ ...findMatchingOccasion('2026-03-14') }, { reason: 'birthday', label: 'your birthday' });
  assert.deepEqual({ ...findMatchingOccasion('2024-02-29') }, { reason: 'anniversary', label: 'your anniversary' });
  assert.equal(findMatchingOccasion('2026-03-15'), null);
});
