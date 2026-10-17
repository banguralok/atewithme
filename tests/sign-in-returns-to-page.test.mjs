// Being sent to sign in from a page (no session, or a link opened while signed out) must bring the person
// back to that same page afterwards, including an entry being worked on (entry.html?id=...). The return
// link has to be in the one shape the sign-in page accepts, or it silently falls back to the journal.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const AUTH_JS = readFileSync(new URL('../js/auth.js', import.meta.url), 'utf8');
const LOGIN_JS = readFileSync(new URL('../js/login.js', import.meta.url), 'utf8');

// The same check js/login.js applies to the "redirect" parameter, taken from the file itself.
const acceptsRedirect = (() => {
  const m = /function safeRedirectTarget\(raw\) \{\s*if \(typeof raw === 'string' && (\/.*?\/i)\.test\(raw\)\)/s.exec(LOGIN_JS);
  assert.ok(m, 'found the check in login.js');
  const re = vm.runInNewContext(m[1]);
  return (value) => re.test(value);
})();

async function signedOutVisit(pathname, search) {
  const window = { location: { pathname, search, hash: '', href: '' } };
  const ctx = { window, supabaseClient: { auth: { getSession: async () => ({ data: { session: null }, error: null }) } } };
  vm.createContext(ctx);
  vm.runInContext(`${AUTH_JS}\nthis.requireAuth = requireAuth;`, ctx);
  const session = await ctx.requireAuth();
  return { session, href: window.location.href };
}

test('a signed-out visit to an entry being worked on comes back to that very entry', async () => {
  const { session, href } = await signedOutVisit('/entry.html', '?id=9764890a-3829-4ac2-bad9-c58160c297c3');
  assert.equal(session, null);
  const back = new URL(href, 'https://x.test/').searchParams.get('redirect');
  assert.equal(back, 'entry.html?id=9764890a-3829-4ac2-bad9-c58160c297c3');
  assert.ok(acceptsRedirect(back), 'the sign-in page accepts it, so it is not replaced by the journal');
});

test('the way back works from a page in a folder too, and for a plain page with no query', async () => {
  for (const [pathname, search, want] of [['/app/trips.html', '', 'trips.html'], ['/entries.html', '?q=1', 'entries.html?q=1']]) {
    const { href } = await signedOutVisit(pathname, search);
    const back = new URL(href, 'https://x.test/').searchParams.get('redirect');
    assert.equal(back, want);
    assert.ok(acceptsRedirect(back));
  }
});

test('an address that is not a page of this app sends no return link at all', async () => {
  for (const [pathname, search] of [['/', ''], ['/js/x', '?a=1'], ['/..', '']]) {
    const { href } = await signedOutVisit(pathname, search);
    assert.equal(href, 'login.html', `${pathname}${search}`);
  }
});
