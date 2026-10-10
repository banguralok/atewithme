// The pause and delete screens must say what the app really does: entries an owner has
// already shared STAY with the people they were shared with, even while the owner is
// paused or has requested deletion (decision 2026-10-10, see CLAUDE.md). An earlier
// version of this copy promised the opposite ("anything already shared is hidden").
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
  assert.match(text, /become the other person's own/i);
});
