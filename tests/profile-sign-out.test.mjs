// The header's sign-out icon is hidden on a phone (css/style.css, max-width 860px), so the Profile page carries its own Sign out button
// (owner's request 2026-12-06). Proved here: the button is on the page, outside anything the phone layout hides, and calls the same
// signOut() the header icon uses (js/auth.js), which clears this browser's local copies before ending the session.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const HTML = read('profile.html');
const JS = read('js/profile-page.js');
const CSS = read('css/style.css');

test('the Profile page has a visible Sign out button, above the account controls', () => {
  const at = HTML.indexOf('id="profile-sign-out-btn"');
  assert.ok(at > 0, 'button exists');
  assert.ok(HTML.slice(at - 40, at + 400).includes('Sign out'), 'it says Sign out');
  assert.ok(at < HTML.indexOf('id="account-danger-zone"'), 'it sits before the pause and delete controls, not inside them');
  assert.ok(!/id="profile-sign-out-btn"[^>]*(hidden|display:\s*none)/.test(HTML), 'it is not hidden');
});

test('it is not one of the elements the phone layout hides', () => {
  const hidden = CSS.match(/\.nav-links, \.nav-new, \.nav-signout \{ display: none; \}/);
  assert.ok(hidden, 'the header icon is the thing hidden on a phone');
  assert.ok(!HTML.includes('class="icon-btn nav-signout" id="profile-sign-out-btn"'));
  assert.ok(!/class="[^"]*nav-signout[^"]*"[^>]*id="profile-sign-out-btn"|id="profile-sign-out-btn"[^>]*class="[^"]*nav-signout/.test(HTML));
});

test('the button calls signOut() from js/auth.js, and the page loads that script first', () => {
  assert.match(JS, /getElementById\('profile-sign-out-btn'\)[\s\S]{0,400}await signOut\(\)/);
  assert.ok(HTML.indexOf('js/auth.js') > 0 && HTML.indexOf('js/auth.js') < HTML.indexOf('js/profile-page.js'));
  const auth = read('js/auth.js');
  const fn = auth.slice(auth.indexOf('async function signOut'));
  assert.ok(fn.indexOf('clearLocalCopies') > 0 && fn.indexOf('clearLocalCopies') < fn.indexOf('auth.signOut()'));
});
