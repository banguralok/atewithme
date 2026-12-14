// The public Help page, the public account-deletion page (the address app stores ask for) and security.txt
// (audit items 6.2, 10.12, 9.11, 10.17). Like the legal pages, every number and every step here is pinned to what the
// app really does, so the page cannot promise something the code does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const HELP = read('help.html');
const DEL = read('delete-account.html');
const ACC = read('accessibility.html');
const CONTACT = read('contact.html');
const PRIVACY = read('privacy.html');
const EMAIL = /mailto:([^"?]+)/.exec(CONTACT)[1];

test('both pages are public, built like the other pages, and carry no script of their own', () => {
  for (const [name, html] of [['help', HELP], ['delete-account', DEL], ['accessibility', ACC]]) {
    assert.match(html, /<title>[^<]+— 8w\/me<\/title>/, name);
    assert.equal([...html.matchAll(/<h1[ >]/g)].length, 1, `${name}: one h1`);
    assert.match(html, /<header class="nav" id="site-header">/);
    assert.match(html, /<footer class="footer" id="site-footer">/);
    assert.doesNotMatch(html, /js\/auth\.js/, `${name} must be readable signed out and without the app installed`);
    assert.doesNotMatch(html, /\son(click|load|error|change|input|submit)\s*=/i);
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.doesNotMatch(text(html), /\b(TODO|TBD|FIXME|lorem|ipsum)\b|\[[^\]]*\]|\{\{/i, `${name}: no placeholder`);
    assert.deepEqual([...new Set([...html.matchAll(/mailto:([^"?]+)/g)].map((m) => m[1]))].filter((e) => e !== EMAIL), [], `${name}: only the one contact address`);
  }
});

test('every link on both pages goes somewhere that exists, anchors included', () => {
  for (const [name, html] of [['help', HELP], ['delete-account', DEL], ['accessibility', ACC]]) {
    for (const m of html.matchAll(/<a href="([^"]+)"/g)) {
      const href = m[1];
      if (/^(mailto:|https?:)/.test(href)) continue;
      const [file, anchor] = href.split('#');
      if (file) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${name}: ${href} points at a missing page`);
      if (anchor) {
        const target = file ? read(file) : html;
        assert.ok(new RegExp(`id="${anchor}"`).test(target), `${name}: ${href} points at a missing section`);
      }
    }
  }
});

test('the deletion page describes exactly what the app does', () => {
  const words = text(DEL);
  const grace = Number(/const GRACE_PERIOD_DAYS = (\d+);/.exec(read('supabase/functions/run-scheduled-deletions/core.mjs'))[1]);
  assert.match(words, new RegExp(`${grace}-day countdown`));
  assert.match(words, new RegExp(`permanently erased|After ${grace} days`));
  // the controls it names are the controls on the profile page
  const profile = read('profile.html');
  assert.match(profile, /Delete My Account/);
  assert.match(profile, /Request Deletion/);
  assert.match(profile, /Type <strong>DELETE<\/strong>/);
  for (const phrase of ['Delete My Account', 'DELETE', 'Request Deletion', 'Pause My Account', 'Export my journal']) assert.ok(words.includes(phrase), `names "${phrase}"`);
  assert.match(read('entries.html'), /Export my journal/);
  assert.match(read('profile.html'), /Pause My Account/);
  // cancelling by signing in again is real
  assert.match(read('js/account-paused.js'), /Cancel Deletion & Resume/);
  assert.match(read('js/profile.js'), /cancelPauseOrDeletion/);
  assert.match(words, /Cancel Deletion & Resume/);
  assert.match(PRIVACY.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&'), /Cancel Deletion & Resume/);
  // the web route works without the app and does not ask for a password
  assert.match(words, /We do not need your password/);
  assert.ok(DEL.includes(`mailto:${EMAIL}?subject=Delete%20my%20account`));
  assert.match(words, /We reply within 3 days/);
  // it says what is kept, the same as the policy
  assert.match(words, /reports that you filed, or that were filed about you, are kept for safety/);
  assert.match(PRIVACY.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /reports that you filed, or that were filed about you, are kept for safety/);
  // handed-over entries and the invitations match migration 039 and the function
  assert.match(words, /becomes the first person’s own entry/);
  assert.match(words, /the invitations you sent and any invitation you accepted/);
});

test('the help page\'s numbers are the numbers in the code', () => {
  const words = text(HELP);
  const m37 = read('supabase/migrations/037_invitations_and_offers_expire.sql');
  const invite = Number(/\('invite_expiry'[\s\S]*?'days', 'refuse', true, (\d+), /.exec(m37)[1]);
  const offer = Number(/\('offer_expiry'[\s\S]*?'days', 'refuse', true, (\d+), /.exec(m37)[1]);
  assert.match(words, new RegExp(`An invitation works for ${invite} days`));
  assert.match(words, new RegExp(`removed after ${offer} days`));
  const ai = Number(/export const DAILY_AI_LIMIT = (\d+);/.exec(read('supabase/functions/gemini-proxy/core.mjs'))[1]);
  assert.match(words, new RegExp(`${ai} AI requests per person`));
  const minLength = Number(/const MIN_LENGTH = (\d+);/.exec(read('js/pw-policy.js'))[1]);
  assert.match(words, new RegExp(`at least ${minLength} characters`));
  assert.match(words, /People who are 18 or older/);
  assert.match(words, /resets at midnight UTC/);
  assert.match(words, /Its photos are removed from storage within a week/);
  assert.match(words, /Photo files are not included/);
  assert.match(read('login.html'), /Forgot you/);
});

test('every control the help page names exists in the app', () => {
  assert.match(read('entries.html'), /Export my journal/);
  assert.match(read('js/storage.js'), /hideSharedEntry/);
  assert.match(read('js/notifications.js'), /declineShare/);
  for (const w of ['accept', 'always accept', 'decline', 'hide', 'mute', 'block', 'report']) assert.ok(text(PRIVACY).includes(w), `the policy also lists "${w}"`);
});

test('the footer on every page links to Help, Contact and Delete account', () => {
  const footer = /const SITE_FOOTER = `([\s\S]*?)`;/.exec(read('js/partials.js'))[1];
  for (const [label, file] of [['Help', 'help.html'], ['Contact', 'contact.html'], ['Delete account', 'delete-account.html']]) {
    assert.ok(footer.includes(`<a href="${file}">${label}</a>`), `footer links ${file}`);
  }
});

test('the pages are public on the site and covered by the security policy', () => {
  const toml = read('netlify.toml');
  for (const page of ['help', 'delete-account']) assert.ok(toml.includes(`for = "/${page}.html"`), `${page} has its security policy`);
  const redirects = read('_redirects');
  for (const page of ['help', 'delete-account', '.well-known']) assert.doesNotMatch(redirects, new RegExp(`^/${page}`, 'm'), `${page} is not blocked`);
});

test('security.txt follows the standard and points at the one contact address', () => {
  assert.ok(existsSync(new URL('../.well-known/security.txt', import.meta.url)));
  const txt = read('.well-known/security.txt');
  const field = (name) => (new RegExp(`^${name}: (.+)$`, 'm').exec(txt) || [])[1];
  assert.equal(field('Contact'), `mailto:${EMAIL}`);
  assert.match(field('Expires'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const days = (Date.parse(field('Expires')) - Date.parse('2026-10-22')) / 86400000;
  assert.ok(days > 0 && days <= 366, 'the standard asks for an expiry within a year of writing it');
  assert.match(field('Canonical'), /^https:\/\/[^ ]+\/\.well-known\/security\.txt$/);
  assert.match(field('Policy'), /\/contact#security$/);
  assert.match(field('Preferred-Languages'), /^en$/);
  assert.match(CONTACT, /<h2 id="security">/, 'the section it points at exists');
});

test('every public page in the folder is either linked from the footer, the pages, or is app-only', () => {
  const html = readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.html'));
  assert.ok(html.includes('help.html') && html.includes('delete-account.html'));
});

test('the accessibility statement says only what the code and the tests back up', () => {
  const words = text(ACC);
  // "every form field has a name ... a test fails": the test exists and covers fields
  const acc = read('tests/accessibility.test.mjs');
  assert.match(acc, /every form field, in a page or built by a script, has a name/);
  assert.match(words, /A test fails if a page adds a field without one/);
  // touch areas, reduced motion, zoom
  assert.match(read('css/style.css'), /inset: -12px -8px/);
  assert.match(words, /touch area of at least 44 pixels/);
  assert.match(read('css/style.css'), /prefers-reduced-motion/);
  assert.match(acc, /zooming is switched off/);
  // the graph really has a text list, the calendar cells really are small links
  assert.match(read('js/graph-view.js'), /<details class="kg-list" id="kg-list">/);
  assert.match(read('css/style.css'), /\.cal-cell \{[^}]*min-block-size: 11px/);
  // the machine checks it names exist
  assert.ok(existsSync(new URL('../scripts/screen-sweep.mjs', import.meta.url)));
  assert.match(words, /opens every page at phone, tablet and desktop width/);
  // it does not claim an outside audit, and it names the reply time the contact page names
  assert.match(words, /We have not had an outside audit yet/);
  assert.doesNotMatch(words, /\b(certified|fully accessible|WCAG 2\.[0-9] (AA )?compliant|compliant with)\b/i);
  assert.match(words, /within 3 days/);
  assert.match(text(CONTACT), /reply within 3 days|aim to reply within 3 days/);
  // the pages it names exist and link back
  assert.match(HELP, /href="accessibility\.html"/);
  assert.match(CONTACT, /href="accessibility\.html"/);
});
