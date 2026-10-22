// Migration 046 copies every existing family list into a real table, once, and the beta test kit runs that same statement against
// old-style lists. This keeps the two the same text, so the kit tests what the migration actually does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const migration = read('../supabase/migrations/046_family_members_table.sql');
const kit = read('../supabase/tests/harness.sql');

function oneTimeCopy(sql) {
  const a = sql.indexOf('insert into public.family_members (owner_id, id, relationship, name, birthday, anniversary, sort_order)\nselect distinct on (p.id');
  const b = sql.indexOf('on conflict (owner_id, id) do nothing;', a) + 'on conflict (owner_id, id) do nothing;'.length;
  assert.ok(a >= 0 && b > a, 'the one-time copy is in the file');
  return sql.slice(a, b);
}

test('the kit runs the migration\'s one-time copy word for word', () => {
  const squash = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
  assert.equal(squash(oneTimeCopy(kit.replace(/^ {8}/gm, ''))), squash(oneTimeCopy(migration)));
});

test('the migration never lets a client reach the table or the functions behind it', () => {
  assert.match(migration, /revoke all on public\.family_members from public, anon, authenticated/);
  for (const fn of ['sync_family_members()', 'scrub_removed_family_member()', 'scrub_entry_family_ids()', 'family_safe_date(text)']) {
    assert.ok(migration.includes(`revoke all on function public.${fn} from public, anon, authenticated`), fn);
  }
  assert.ok(!/create policy/i.test(migration), 'no policy: nothing reaches the table through row security either');
});

test('the app still reads and writes the profile list as before (the table is the database\'s own copy)', () => {
  const profile = read('../js/profile.js');
  assert.match(profile, /familyMembers: data\.family_members \|\| \[\]/);
  assert.match(profile, /family_members: \(profile\.familyMembers \|\| \[\]\)\.slice\(0, 30\)/);
  assert.ok(!/from\('family_members'\)/.test(profile + read('../js/profile-page.js') + read('../js/storage.js')), 'the app does not touch the table');
});

test('every database function that runs with special rights here pins its search path', () => {
  for (const name of ['sync_family_members', 'scrub_removed_family_member', 'scrub_entry_family_ids']) {
    const m = migration.match(new RegExp(`create or replace function public\\.${name}\\(\\)[^$]*?security definer set search_path = ''`, 's'));
    assert.ok(m, name);
  }
});
