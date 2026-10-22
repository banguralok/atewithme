// Erasing an account leaves nothing of the person behind (migration 039; audit 2.3, 4.2, 4.5). The database behaviour is
// proved on the beta stage by supabase/tests/harness.sql; these pin the shape of the migration so a later edit cannot
// quietly undo it, and that the function that uses it asks the right question.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SQL = read('supabase/migrations/039_erasure_completeness.sql');
const KIT = read('supabase/tests/harness.sql');
const CORE = read('supabase/functions/run-scheduled-deletions/core.mjs');

test('both invitation links cascade, so an invitation goes with either person', () => {
  assert.match(SQL, /invites_invited_by_fkey\s+foreign key \(invited_by\) references public\.profiles \(id\) on delete cascade/);
  assert.match(SQL, /invites_claimed_by_fkey\s+foreign key \(claimed_by\) references public\.profiles \(id\) on delete cascade/);
});

test('a departing person\'s notifications are removed before their profile goes, but "now fully yours" stays', () => {
  assert.match(SQL, /delete from public\.notifications\s+where other_user_id = old\.id\s+and type <> 'entry_transferred';/);
  assert.match(SQL, /create trigger a_forget_departing_person before delete on public\.profiles/);
  assert.match(SQL, /revoke all on function public\.forget_departing_person\(\) from public, anon, authenticated;/);
});

test('the unclaimed-files list is for the service role only, and has its circuit breaker', () => {
  assert.match(SQL, /revoke all on function public\.orphan_photo_paths\(interval, integer, boolean\) from public, anon, authenticated;\s*grant execute on function public\.orphan_photo_paths\(interval, integer, boolean\) to service_role;/);
  assert.match(SQL, /v_orphans > greatest\(100, v_total \/ 4\)/);
  assert.match(SQL, /v_entries = 0/);
  assert.match(SQL, /raise exception 'too_many_unclaimed_files/);
  assert.match(SQL, /greatest\(coalesce\(p_older_than, interval '3 days'\), interval '1 hour'\)/, 'a caller cannot ask for brand-new files');
  assert.match(SQL, /bucket_id = 'photos'/);
});

test('the function asks for files older than the migration\'s own default and never forces', () => {
  assert.match(CORE, /ORPHAN_MIN_AGE = '3 days'/);
  assert.match(CORE, /rpc\('orphan_photo_paths', \{ p_older_than: ORPHAN_MIN_AGE, p_limit: ORPHAN_BATCH \}\)/);
  assert.doesNotMatch(CORE, /p_force/);
});

test('the beta test kit exercises the new rules', () => {
  for (const phrase of ['039: the invitations a person sent go when they go', '039: an invitation someone claimed goes when the claimer goes',
    '039: what was about them is gone from other inboxes', '039: "this entry is now fully yours" stays', '039: a person blocked by someone they had asked can still be erased',
    '039: only files whose entry is gone and which are old enough are listed', '039: far too many unclaimed files is refused', '039: with files but no entries at all']) {
    assert.ok(KIT.includes(phrase), `kit lost: ${phrase}`);
  }
});
