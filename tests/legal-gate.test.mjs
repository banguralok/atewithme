// Accounts are for people 18 or older, and the person says so (audit items 3.2, 3.3, 10.3; migration 038).
// What is proved here: the version and the age are the same in the pages, the app, the demo and the database
// migration; both boxes are required and only a real "true" counts; sign-up sends the confirmation; anyone who has
// not agreed is sent to the agreement page and back (never to another site); the agreement page cannot loop; and the
// gate lets people through when it cannot tell, rather than locking them out. The database side (the guard, the record,
// who can read or write it) is proved by the 038 block of supabase/tests/harness.sql on the beta stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const AUTH_JS = read('js/auth.js');
const LOGIN_JS = read('js/login.js');
const AGREE_JS = read('js/agree.js');
const PARTIALS_JS = read('js/partials.js');
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const VERSION = /const VERSION = '(\d{4}-\d{2}-\d{2})';/.exec(AUTH_JS)[1];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const prettyDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };

// ---------- the same version and age everywhere ----------
test('the version is the date on both pages, in the demo, in the database and in its tests', () => {
  for (const page of ['terms.html', 'privacy.html']) {
    assert.ok(text(read(page)).includes(`Last updated: ${prettyDate(VERSION)}`), `${page} says it was last updated ${prettyDate(VERSION)}`);
  }
  assert.match(read('dev/fake-supabase.js'), new RegExp(`const LEGAL_VERSION = '${VERSION}';`));
  // the database's version is the one in the highest-numbered migration that sets it
  const migrations = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
  const setters = migrations.filter((f) => /create or replace function public\.current_legal_version\(\)/.test(read(`supabase/migrations/${f}`)));
  assert.ok(setters.length >= 1, 'a migration sets the version');
  const latest = read(`supabase/migrations/${setters[setters.length - 1]}`);
  assert.match(latest, new RegExp(`select '${VERSION}'::text`), `the database's version is ${VERSION}`);
  assert.match(read('supabase/tests/harness.sql'), new RegExp(`'038: the version people agree to is the date on the pages', v_ver, '${VERSION}'`));
});

test('the age is 18 in the app, the database, the sign-up boxes and the agreement page', () => {
  assert.match(AUTH_JS, /const MIN_AGE = 18;/);
  const m = read('supabase/migrations/038_age_and_terms_confirmation.sql');
  assert.match(m, /current_legal_min_age\(\) returns integer\nlanguage sql immutable set search_path = ''\nas \$\$ select 18 \$\$/);
  for (const page of ['login.html', 'agree.html']) assert.match(text(read(page)), /I am 18 or older\./, page);
});

test('the confirmation is built in one place and nowhere else in the app', () => {
  const places = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js')).filter((f) => /age_confirmed|legal_version/.test(read(`js/${f}`)));
  assert.deepEqual(places, ['auth.js'], 'only auth.js names the sign-up fields');
  assert.match(AUTH_JS, /function signUpData\(\) \{\s*return \{ age_confirmed: true, legal_version: VERSION \};/);
});

// ---------- the logic in js/auth.js ----------
function authContext(extra = {}) {
  const ctx = { URLSearchParams, ...extra };
  vm.createContext(ctx);
  vm.runInContext(`${AUTH_JS}\nthis.AteWithMeLegal = AteWithMeLegal; this.requireAuth = requireAuth; this.pageToComeBackTo = pageToComeBackTo;`, ctx);
  return ctx;
}
const memoryStorage = (initial = {}) => { const m = new Map(Object.entries(initial)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; };

test('both boxes must be ticked, and only a real true counts', () => {
  const { AteWithMeLegal } = authContext();
  assert.deepEqual(plain(AteWithMeLegal.checkAnswers(true, true)), { ok: true });
  for (const [age, terms, focus] of [[false, false, 'age'], [true, false, 'terms'], [false, true, 'age'], [undefined, undefined, 'age'], [null, true, 'age'], [true, null, 'terms']]) {
    const r = AteWithMeLegal.checkAnswers(age, terms);
    assert.equal(r.ok, false, `${age}/${terms}`);
    assert.equal(r.focus, focus, `${age}/${terms}`);
    assert.ok(r.reason.length > 20, 'says what to do');
  }
  // a word or a number is not a tick
  for (const odd of ['true', 'yes', 1, {}, [], 'on']) {
    assert.equal(AteWithMeLegal.checkAnswers(odd, true).ok, false, `age ${JSON.stringify(odd)}`);
    assert.equal(AteWithMeLegal.checkAnswers(true, odd).ok, false, `terms ${JSON.stringify(odd)}`);
  }
  assert.match(AteWithMeLegal.checkAnswers(false, true).reason, /18 or older/);
  // a word is not a tick even when neither box is a real one: the answer is the same as for two empty boxes
  assert.match(AteWithMeLegal.checkAnswers('true', 'yes').reason, /tick both boxes/);
  assert.equal(AteWithMeLegal.checkAnswers('true', 'yes').focus, 'age');
  assert.match(AteWithMeLegal.checkAnswers(true, 'yes').reason, /agree to the Terms/);
});

test('sign-up carries the confirmation the database asks for', () => {
  const { AteWithMeLegal } = authContext();
  assert.deepEqual(JSON.parse(JSON.stringify(AteWithMeLegal.signUpData())), { age_confirmed: true, legal_version: VERSION });
  assert.match(AteWithMeLegal.signUpRefusal({ message: 'legal_confirmation_required' }), /out of date/);
  assert.equal(AteWithMeLegal.signUpRefusal({ message: 'User already registered' }), null);
  assert.equal(AteWithMeLegal.signUpRefusal(null), null);
});

function clientWith({ rows = [], error = null, boom = false, rpcError = null, signedIn = true } = {}) {
  const calls = { eq: [], from: [], rpc: [] };
  return {
    calls,
    client: {
      auth: { getSession: async () => ({ data: { session: signedIn ? { user: { id: 'u1' } } : null }, error: null }) },
      from(table) {
        calls.from.push(table);
        const q = {
          select() { return q; },
          eq(col, val) { calls.eq.push([col, val]); return q; },
          limit() { if (boom) throw new Error('network'); return Promise.resolve({ data: rows, error }); },
        };
        return q;
      },
      rpc: async (name, args) => { calls.rpc.push([name, args]); return { data: null, error: rpcError }; },
    },
  };
}
const session = { user: { id: 'u1' } };

test('the gate asks for this person and this version, and only sends them away when it is sure', async () => {
  const none = clientWith({ rows: [] });
  let storage = memoryStorage();
  let ctx = authContext({ supabaseClient: none.client, sessionStorage: storage });
  assert.equal(await ctx.AteWithMeLegal.needsAgreement(session), true, 'no record: asked');
  assert.deepEqual(none.calls.from, ['legal_acceptances']);
  assert.deepEqual(none.calls.eq, [['user_id', 'u1'], ['version', VERSION]]);
  assert.equal(storage.map.size, 0, 'nothing remembered');

  const has = clientWith({ rows: [{ version: VERSION }] });
  storage = memoryStorage();
  ctx = authContext({ supabaseClient: has.client, sessionStorage: storage });
  assert.equal(await ctx.AteWithMeLegal.needsAgreement(session), false);
  assert.equal(storage.getItem(`atewithme:legal-ok:u1`), VERSION, 'remembered for the rest of the session');

  // remembered: no request at all
  const again = clientWith({ rows: [] });
  ctx = authContext({ supabaseClient: again.client, sessionStorage: memoryStorage({ 'atewithme:legal-ok:u1': VERSION }) });
  assert.equal(await ctx.AteWithMeLegal.needsAgreement(session), false);
  assert.equal(again.calls.from.length, 0, 'no request when it is remembered');

  // remembered for an older version, or for someone else: asked
  for (const stored of [{ 'atewithme:legal-ok:u1': '2020-01-01' }, { 'atewithme:legal-ok:u2': VERSION }]) {
    const c = clientWith({ rows: [] });
    ctx = authContext({ supabaseClient: c.client, sessionStorage: memoryStorage(stored) });
    assert.equal(await ctx.AteWithMeLegal.needsAgreement(session), true, JSON.stringify(stored));
  }
});

test('when the gate cannot tell, it lets the person through', async () => {
  for (const options of [{ error: { message: 'relation does not exist' } }, { boom: true }]) {
    const c = clientWith(options);
    const ctx = authContext({ supabaseClient: c.client, sessionStorage: memoryStorage() });
    assert.equal(await ctx.AteWithMeLegal.needsAgreement(session), false, JSON.stringify(options));
  }
  const ctx = authContext({ supabaseClient: clientWith().client, sessionStorage: memoryStorage() });
  assert.equal(await ctx.AteWithMeLegal.needsAgreement(null), false, 'no session');
  assert.equal(await ctx.AteWithMeLegal.needsAgreement({ user: {} }), false, 'no id');
  // storage that throws (private window) is fine
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const c = clientWith({ rows: [{ version: VERSION }] });
  const ctx2 = authContext({ supabaseClient: c.client, sessionStorage: broken });
  assert.equal(await ctx2.AteWithMeLegal.needsAgreement(session), false);
});

test('agreeing: unticked boxes call nothing; ticked boxes call the database once and are remembered', async () => {
  const c = clientWith();
  const storage = memoryStorage();
  const ctx = authContext({ supabaseClient: c.client, sessionStorage: storage });
  for (const [a, t] of [[false, false], [true, false], [false, true], ['true', 'true']]) {
    assert.equal((await ctx.AteWithMeLegal.accept(a, t)).ok, false);
  }
  assert.equal(c.calls.rpc.length, 0, 'nothing was sent');
  const ok = await ctx.AteWithMeLegal.accept(true, true);
  assert.deepEqual(plain(ok), { ok: true });
  assert.deepEqual(plain(c.calls.rpc), [['accept_legal_terms', { p_version: VERSION, p_age_confirmed: true, p_terms_agreed: true }]]);
  assert.equal(storage.getItem('atewithme:legal-ok:u1'), VERSION);
});

test('agreeing: a failure says so, keeps the person on the page and remembers nothing', async () => {
  const storage = memoryStorage();
  let c = clientWith({ rpcError: { message: 'legal_version_stale' } });
  let ctx = authContext({ supabaseClient: c.client, sessionStorage: storage });
  let r = await ctx.AteWithMeLegal.accept(true, true);
  assert.equal(r.ok, false);
  assert.match(r.reason, /reload the page/i);
  c = clientWith({ rpcError: { message: 'fetch failed' } });
  ctx = authContext({ supabaseClient: c.client, sessionStorage: storage });
  r = await ctx.AteWithMeLegal.accept(true, true);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Check your connection/);
  c = clientWith({ signedIn: false });
  ctx = authContext({ supabaseClient: c.client, sessionStorage: storage });
  r = await ctx.AteWithMeLegal.accept(true, true);
  assert.equal(r.ok, false);
  assert.match(r.reason, /signed out/);
  assert.equal(c.calls.rpc.length, 0);
  assert.equal(storage.map.size, 0, 'nothing remembered after a failure');
});

// ---------- the gate on every signed-in page ----------
async function visit(pathname, search, { rows = [], cached = false } = {}) {
  const window = { location: { pathname, search, hash: '', href: '' } };
  const c = clientWith({ rows });
  const ctx = authContext({ window, supabaseClient: c.client, sessionStorage: memoryStorage(cached ? { 'atewithme:legal-ok:u1': VERSION } : {}) });
  const got = await ctx.requireAuth();
  return { got, href: window.location.href, requests: c.calls.from.length };
}

test('someone who has not agreed is sent to the agreement page, which sends them straight back', async () => {
  const r = await visit('/entry.html', '?id=9764890a-3829-4ac2-bad9-c58160c297c3');
  assert.equal(r.got, null, 'the page does not go on');
  assert.equal(new URL(r.href, 'https://x.test/').pathname, '/agree.html');
  assert.equal(new URL(r.href, 'https://x.test/').searchParams.get('redirect'), 'entry.html?id=9764890a-3829-4ac2-bad9-c58160c297c3');
  const plain = await visit('/entries.html', '');
  assert.equal(new URL(plain.href, 'https://x.test/').searchParams.get('redirect'), 'entries.html');
});

test('someone who has agreed (or cannot be told apart) goes straight on', async () => {
  const agreed = await visit('/entries.html', '', { rows: [{ version: VERSION }] });
  assert.ok(agreed.got && agreed.got.user.id === 'u1');
  assert.equal(agreed.href, '');
  const remembered = await visit('/entries.html', '', { cached: true });
  assert.ok(remembered.got);
  assert.equal(remembered.requests, 0, 'no extra request once remembered');
});

test('the agreement page is exempt, in both spellings, so it cannot send people round in a circle', async () => {
  for (const path of ['/agree.html', '/agree', '/app/agree.html']) {
    const r = await visit(path, '?redirect=entries.html', { rows: [] });
    assert.ok(r.got, `${path} shows the page`);
    assert.equal(r.href, '', `${path} does not redirect`);
    assert.equal(r.requests, 0, `${path} asks nothing`);
  }
  // other pages with "agree" in the name are not exempt
  const r = await visit('/disagree.html', '', { rows: [] });
  assert.equal(r.got, null);
  // the paused-account redirect must leave the agreement page alone too
  assert.match(PARTIALS_JS, /const onAgreePage = \/\(\^\|\\\/\)agree\(\\\.html\)\?\$\/\.test\(window\.location\.pathname\);/);
  assert.match(PARTIALS_JS, /profile\.accountPaused && !onPausedPage && !onAgreePage/);
  assert.match(AUTH_JS, /if \(!\/\(\^\|\\\/\)agree\(\\\.html\)\?\$\/\.test\(String\(window\.location\.pathname \|\| ''\)\)\) \{/);
});

test('the signed-out are still sent to sign in, as before, with no agreement check', async () => {
  const window = { location: { pathname: '/entries.html', search: '', hash: '', href: '' } };
  const c = clientWith({ signedIn: false });
  const ctx = authContext({ window, supabaseClient: c.client, sessionStorage: memoryStorage() });
  assert.equal(await ctx.requireAuth(), null);
  assert.equal(window.location.href, 'login.html?redirect=entries.html');
  assert.equal(c.calls.from.length, 0);
});

// ---------- a stand-in for a page, to drive the sign-up form and the agreement page ----------
function standIn() {
  const els = new Map();
  const doc = {
    listeners: {},
    addEventListener(type, fn) { (doc.listeners[type] ||= []).push(fn); },
    getElementById(id) {
      if (!els.has(id)) {
        const el = {
          id, value: '', checked: false, disabled: false, textContent: '', style: {}, listeners: {}, focusCount: 0,
          type: /^legal-(age|terms)$/.test(id) ? 'checkbox' : 'text',
          classList: { set: new Set(), toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
          addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
          focus() { el.focusCount += 1; doc.focused = id; },
          click() { if (el.type === 'checkbox') el.checked = !el.checked; (el.listeners.click || []).forEach((f) => f({ preventDefault() {} })); },
        };
        els.set(id, el);
      }
      return els.get(id);
    },
  };
  return { doc, el: (id) => doc.getElementById(id) };
}
const settle = () => new Promise((r) => setImmediate(r));
const plain = (x) => JSON.parse(JSON.stringify(x));   // objects made inside the stand-in page are not the test's own

async function loginPage({ search = '', signUpResult, rpc } = {}) {
  const { doc, el } = standIn();
  const signUps = [];
  const window = { location: { pathname: '/login.html', search, hash: '', href: '', origin: 'https://x.test' } };
  const supabaseClient = {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      signUp: async (args) => { signUps.push(args); return signUpResult || { data: { user: { identities: [{}] }, session: { user: { id: 'u9' } } }, error: null }; },
      signInWithPassword: async () => ({ error: null }),
    },
    rpc: rpc || (async () => ({ data: [] })),
  };
  const ctx = {
    URLSearchParams, document: doc, window, supabaseClient, sessionStorage: memoryStorage(),
    AteWithMePwToggle: { attach() {} },
    AteWithMePasswordPolicy: { MIN_LENGTH: 10, strengthLabel: () => 'ok', validate: () => ({ ok: true }) },
  };
  vm.createContext(ctx);
  vm.runInContext(`${AUTH_JS}\n${LOGIN_JS}`, ctx);
  doc.listeners.DOMContentLoaded.forEach((f) => f());
  // Switching to "create an account" clears the confirm-password box, as it should: fill in after switching.
  const fill = () => {
    el('login-email').value = 'new.person@example.test';
    el('login-password').value = 'Correct-horse-battery-91';
    el('login-password-confirm').value = 'Correct-horse-battery-91';
  };
  fill();
  return { el, signUps, window, doc, fill };
}

test('the sign-up form: boxes appear only for a new account, always unticked, and refuse an account without both', async () => {
  const page = await loginPage();
  const { el } = page;
  el('toggle-mode-btn').click();                       // to "create an account"
  page.fill();
  assert.equal(el('legal-confirm-wrap').style.display, 'block');
  assert.equal(el('legal-age').checked, false);
  assert.equal(el('legal-terms').checked, false);
  // nothing ticked
  el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 0, 'no account is asked for');
  assert.ok(el('login-status').classList.contains('error'));
  assert.match(el('login-status').textContent, /tick both boxes/);
  assert.equal(page.doc.focused, 'legal-age');
  // only the age box
  el('legal-age').click();
  el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 0);
  assert.match(el('login-status').textContent, /Terms and the Privacy Policy/);
  assert.equal(page.doc.focused, 'legal-terms');
  // only the terms box
  el('legal-age').click(); el('legal-terms').click();
  el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 0);
  assert.match(el('login-status').textContent, /18 or older/);
  assert.equal(page.doc.focused, 'legal-age');
});

test('the sign-up form: with both ticked the account is asked for, carrying the confirmation', async () => {
  const page = await loginPage();
  const { el } = page;
  el('toggle-mode-btn').click();
  page.fill();
  el('legal-age').click(); el('legal-terms').click();
  el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 1);
  const sent = page.signUps[0];
  assert.equal(sent.email, 'new.person@example.test');
  assert.equal(sent.password, 'Correct-horse-battery-91');
  assert.deepEqual(JSON.parse(JSON.stringify(sent.options.data)), { age_confirmed: true, legal_version: VERSION });
  assert.match(page.window.location.href, /^profile\.html\?welcome=1/, 'then on to the welcome page');
});

test('the sign-up form: switching away and back unticks the boxes, and the sign-in mode shows none', async () => {
  const page = await loginPage();
  const { el } = page;
  el('toggle-mode-btn').click();
  el('legal-age').click(); el('legal-terms').click();
  el('toggle-mode-btn').click();                       // back to sign in
  assert.equal(el('legal-confirm-wrap').style.display, 'none');
  assert.equal(el('legal-age').checked, false);
  assert.equal(el('legal-terms').checked, false);
  el('toggle-mode-btn').click();                       // and to sign up again: still unticked
  assert.equal(el('legal-age').checked, false);
  assert.equal(el('legal-terms').checked, false);
});

test('the sign-up form: a link that invites someone opens straight on the sign-up form, boxes unticked', async () => {
  const page = await loginPage({ search: '?invite=11111111-2222-3333-4444-555555555555' });
  assert.equal(page.el('legal-confirm-wrap').style.display, 'block');
  assert.equal(page.el('legal-age').checked, false);
  page.el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 0);
});

test('the sign-up form: a refusal by the database for want of the confirmation is explained, not shown raw', async () => {
  const page = await loginPage({ signUpResult: { data: { user: null, session: null }, error: { message: 'legal_confirmation_required', status: 500 } } });
  const { el } = page;
  el('toggle-mode-btn').click();
  page.fill();
  el('legal-age').click(); el('legal-terms').click();
  el('login-btn').click(); await settle();
  assert.match(el('login-status').textContent, /out of date/);
  assert.doesNotMatch(el('login-status').textContent, /legal_confirmation_required/);
  assert.equal(el('login-btn').disabled, false, 'the button works again');
});

test('the sign-up form: a disposable-mail address is turned away with a plain sentence, before the account is asked for', async () => {
  const asked = [];
  const page = await loginPage({ rpc: async (name, args) => { asked.push([name, plain(args)]); return { data: name === 'email_domain_allowed' ? false : [] }; } });
  const { el } = page;
  el('toggle-mode-btn').click();
  page.fill();
  el('legal-age').click(); el('legal-terms').click();
  el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 0, 'no account is asked for');
  assert.deepEqual(asked, [['email_domain_allowed', { p_email: 'new.person@example.test' }]]);
  assert.equal(el('login-status').textContent, "That email service can't be used to sign up. Please use your regular email address.");
  assert.ok(el('login-status').classList.contains('error'));
  assert.equal(el('login-btn').disabled, false, 'the button still works');
  assert.equal(page.doc.focused, 'login-email', 'the person is put back in the email box');
});

test('the sign-up form: trouble asking about the address never blocks a sign-up; only a plain false does', async () => {
  for (const rpc of [async () => { throw new Error('offline'); }, async () => ({ data: null, error: { message: 'boom' } }), async () => ({ data: [] }), async () => ({ data: true })]) {
    const page = await loginPage({ rpc });
    const { el } = page;
    el('toggle-mode-btn').click();
    page.fill();
    el('legal-age').click(); el('legal-terms').click();
    el('login-btn').click(); await settle();
    assert.equal(page.signUps.length, 1, 'the account is asked for');
  }
});

test('the sign-up form: if the database refuses a disposable address anyway, the person is told plainly, not "email_domain_not_allowed"', async () => {
  const page = await loginPage({ signUpResult: { data: { user: null, session: null }, error: { message: 'email_domain_not_allowed', status: 500 } } });
  const { el } = page;
  el('toggle-mode-btn').click();
  page.fill();
  el('legal-age').click(); el('legal-terms').click();
  el('login-btn').click(); await settle();
  assert.equal(el('login-status').textContent, "That email service can't be used to sign up. Please use your regular email address.");
  assert.doesNotMatch(el('login-status').textContent, /email_domain_not_allowed/);
});

test('the sign-up form: both password checks still come first', async () => {
  const page = await loginPage();
  const { el } = page;
  el('toggle-mode-btn').click();
  page.fill();
  el('legal-age').click(); el('legal-terms').click();
  el('login-password-confirm').value = 'something else entirely';
  el('login-btn').click(); await settle();
  assert.equal(page.signUps.length, 0);
  assert.match(el('login-status').textContent, /don't match/);
});

async function agreePage({ search = '?redirect=ranking.html', rpcError = null } = {}) {
  const { doc, el } = standIn();
  const rpcs = [];
  const signedOut = [];
  const window = { location: { pathname: '/agree.html', search, hash: '', href: '' } };
  const supabaseClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }), signOut: async () => { signedOut.push(true); return {}; } },
    rpc: async (name, args) => { rpcs.push([name, args]); return { data: null, error: rpcError }; },
  };
  const ctx = { URLSearchParams, document: doc, window, supabaseClient, sessionStorage: memoryStorage() };
  vm.createContext(ctx);
  vm.runInContext(`${AUTH_JS}\n${AGREE_JS}`, ctx);
  doc.listeners['atewithme:ready'].forEach((f) => f());
  return { el, rpcs, window, doc, signedOut };
}

test('the agreement page: unticked boxes change nothing; ticked boxes agree and return the person to where they were', async () => {
  const page = await agreePage();
  page.el('agree-btn').click(); await settle();
  assert.equal(page.rpcs.length, 0);
  assert.match(page.el('agree-status').textContent, /tick both boxes/);
  assert.ok(page.el('agree-status').classList.contains('error'));
  assert.equal(page.doc.focused, 'legal-age', 'the first box that is missing gets the focus');
  assert.equal(page.window.location.href, '');
  page.el('legal-age').click();
  page.el('agree-btn').click(); await settle();
  assert.equal(page.rpcs.length, 0, 'one box is not enough');
  assert.equal(page.doc.focused, 'legal-terms', 'the second box gets the focus when it is the one missing');
  assert.match(page.el('agree-status').textContent, /agree to the Terms/);
  page.el('legal-terms').click();
  page.el('agree-btn').click(); await settle();
  assert.deepEqual(plain(page.rpcs), [['accept_legal_terms', { p_version: VERSION, p_age_confirmed: true, p_terms_agreed: true }]]);
  assert.equal(page.window.location.href, 'ranking.html');
});

test('the agreement page: a failure keeps the person here with the button working again', async () => {
  const page = await agreePage({ rpcError: { message: 'fetch failed' } });
  page.el('legal-age').click(); page.el('legal-terms').click();
  page.el('agree-btn').click(); await settle();
  assert.equal(page.window.location.href, '', 'did not move on');
  assert.equal(page.el('agree-btn').disabled, false);
  assert.ok(page.el('agree-status').classList.contains('error'));
  assert.match(page.el('agree-status').textContent, /Check your connection/);
});

test('the agreement page: "Sign out" signs out and nothing is recorded', async () => {
  const page = await agreePage();
  page.el('agree-signout').click(); await settle();
  assert.equal(page.signedOut.length, 1, 'the real sign-out ran');
  assert.equal(page.window.location.href, 'index.html');
  assert.equal(page.rpcs.length, 0, 'nothing was agreed');
});

test('the agreement page only ever returns to a plain page of this app', async () => {
  const cases = [
    ['?redirect=ranking.html', 'ranking.html'],
    ['?redirect=entry.html%3Fid%3D5', 'entry.html?id=5'],
    ['?redirect=https%3A%2F%2Fevil.test%2F', 'entries.html'],
    ['?redirect=%2F%2Fevil.test', 'entries.html'],
    ['?redirect=javascript%3Aalert(1)', 'entries.html'],
    ['?redirect=%2Fentries.html', 'entries.html'],
    ['?redirect=entries.html%20onclick%3D1', 'entries.html'],
    ['?redirect=agree.html', 'entries.html'],
    ['?redirect=agree.html%3Fredirect%3Dagree.html', 'entries.html'],
    ['?redirect=..%2Fsecret.html', 'entries.html'],
    ['?redirect=', 'entries.html'],
    ['', 'entries.html'],
  ];
  for (const [search, want] of cases) {
    const page = await agreePage({ search });
    page.el('legal-age').click(); page.el('legal-terms').click();
    page.el('agree-btn').click(); await settle();
    assert.equal(page.window.location.href, want, search || '(none)');
  }
});

test('the agreement page and the sign-in page accept the same return address', () => {
  const rule = (src) => /\/\^\[a-z\]\[a-z0-9-\]\*\\\.html\(\?:\[\?#\]\[\^\\s\]\*\)\?\$\/i/.exec(src)?.[0];
  assert.ok(rule(AGREE_JS), 'the agreement page has the rule');
  assert.equal(rule(AGREE_JS), rule(LOGIN_JS), 'the same rule as the sign-in page');
});

// ---------- the pages ----------
test('the pages ask the right questions and start unticked', () => {
  for (const page of ['login.html', 'agree.html']) {
    const html = read(page);
    const boxes = [...html.matchAll(/<input type="checkbox" id="(legal-age|legal-terms)"([^>]*)>/g)];
    assert.deepEqual(boxes.map((m) => m[1]).sort(), ['legal-age', 'legal-terms'], `${page} has the two boxes`);
    for (const m of boxes) assert.doesNotMatch(m[2], /checked|required|disabled/, `${page}: ${m[1]} starts unticked`);
    assert.match(html, /I agree to the <a href="terms\.html" target="_blank" rel="noopener">Terms<\/a> and the <a href="privacy\.html" target="_blank" rel="noopener">Privacy Policy<\/a>\./, page);
  }
  assert.match(read('login.html'), /id="legal-confirm-wrap" style="display: none;"/, 'the sign-up boxes are hidden until "create an account"');
});

test('the agreement page is built like a gated page, and is not indexed', () => {
  const html = read('agree.html');
  assert.match(html, /<title>[^<]+— 8w\/me<\/title>/);
  assert.equal([...html.matchAll(/<h1[ >]/g)].length, 1);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(html, /\son(click|load|error|change|input|submit)\s*=/i);
  const order = ['js/auth.js', 'js/partials.js', 'js/profile.js', 'js/agree.js'].map((s) => html.indexOf(`<script src="${s}`));
  assert.ok(order.every((n) => n > 0), 'loads what it needs');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in the order the page needs them');
  assert.match(html, /sign out/i);
  assert.match(html, /<a href="contact\.html"[^>]*>write to us<\/a>/);
  assert.match(read('netlify.toml'), /for = "\/agree\.html"/, 'it has its security policy');
});

// ---------- the demo stand-in for the database keeps the same rules ----------
test('the demo database refuses a sign-up without the confirmation and an agreement without both ticks', () => {
  const src = read('dev/fake-supabase.js');
  assert.match(src, /if \(meta\.age_confirmed !== true \|\| meta\.legal_version !== LEGAL_VERSION\)/);
  assert.match(src, /if \(a\.p_version !== LEGAL_VERSION\) throw new Error\('legal_version_stale'\);/);
  assert.match(src, /if \(a\.p_age_confirmed !== true \|\| a\.p_terms_agreed !== true\) throw new Error\('legal_confirmation_required'\);/);
});

// ---------- the migration says what the app relies on ----------
test('the migration keeps the guard, the record and the locked-down table the app relies on', () => {
  const m = read('supabase/migrations/038_age_and_terms_confirmation.sql');
  assert.match(m, /create trigger a_legal_signup_guard before insert on auth\.users/);
  assert.match(m, /create trigger on_auth_user_legal after insert on auth\.users/);
  assert.match(m, /revoke all on public\.legal_acceptances from anon, authenticated;\ngrant select on public\.legal_acceptances to authenticated;/);
  assert.doesNotMatch(m, /grant (insert|update|delete|all)[^;]*legal_acceptances/i, 'nobody writes the table directly');
  assert.match(m, /source in \('signup', 'agree_page'\)/);
  const harness = read('supabase/tests/harness.sql');
  assert.ok((harness.match(/'038: /g) || []).length >= 45, 'the database tests cover the guard, the record and the access rules');
});
