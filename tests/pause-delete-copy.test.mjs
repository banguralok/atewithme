// The pause and delete screens must say what the app really does: entries an owner has
// already shared STAY with the people they were shared with, even while the owner is
// paused or has requested deletion (decision 2026-10-10, see CLAUDE.md). An earlier
// version of this copy promised the opposite ("anything already shared is hidden").
//
// A real deletion (not just a pause) goes further than "stays visible": ownership of
// each shared entry actually transfers, in full, to the first person it was shared with
// (see run-scheduled-deletions). The 2026-10-16 wording update made that precise --
// WHO (the first recipient, not just "the other person") and WHAT (the full text and
// any companion names in it, not just continued visibility) -- so the checks below guard
// both halves: the copy must name the first recipient and must say the content itself,
// not only access to it, moves across.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

const SCREENS = ['profile.html', 'account-paused.html', 'js/account-paused.js', 'js/profile-page.js'];

const STALE_PROMISES = [
  /already shared (is|are) hidden/i,
  /you'd already shared (is|are) hidden/i,
  /hidden from the people you shared/i,
  /shared (it|them|this) .{0,40}\bis hidden\b/i,
];

for (const file of SCREENS) {
  test(`${file} does not promise that shared entries are hidden`, () => {
    const text = read(file);
    for (const stale of STALE_PROMISES) {
      assert.doesNotMatch(text, stale, `${file} still contains the old promise ${stale}`);
    }
  });
}

for (const file of ['profile.html', 'account-paused.html', 'js/account-paused.js', 'js/profile-page.js']) {
  test(`${file} says shared entries stay with the people they were shared with`, () => {
    assert.match(read(file), /stay(s)? with the people you shared/i);
  });
}

test('the pending-deletion explanation keeps its other promises', () => {
  const text = read('js/account-paused.js');
  assert.match(text, /permanently erased/i);
});

// Where a screen describes what happens to a shared entry on real deletion (not every
// screen does -- the plain pause state has nothing to say here, since nothing transfers
// until deletion actually runs), it must name the first recipient and the full content,
// not a vague "the other person" / "stays with them" that could as easily describe mere
// continued visibility.
const DELETION_TRANSFER_SCREENS = ['profile.html', 'account-paused.html', 'js/account-paused.js'];
for (const file of DELETION_TRANSFER_SCREENS) {
  test(`${file} says a shared entry transfers in full to the first person it was shared with`, () => {
    const text = read(file);
    assert.match(text, /first person you shared/i, `${file} does not name the first recipient`);
    assert.match(text, /companion names/i, `${file} does not say the full content (including companion names) transfers`);
    assert.doesNotMatch(text, /become the other person's own/i, `${file} still has the old, vaguer wording`);
  });
}
