// The 15-minute idle sign-out must never cost anyone their work. Coming back within 15 minutes changes
// nothing; coming back later signs the person out, but only after the page they were on has saved what it
// held, and the sign-in page sends them straight back to it. These tests run the real js/idle-timeout.js
// in a sandbox and check the editor (js/capture.js) and the sign-in page (js/login.js) are wired to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const IDLE_JS = read('js/idle-timeout.js');
const CAPTURE_JS = read('js/capture.js');
const LOGIN_JS = read('js/login.js');
const MIN = 60 * 1000;

// A browser just big enough for the script: a store for the "last activity" stamp, listeners it can add and
// we can fire, a page address, timers we control, and a signOut that records what it was asked to do.
function sandbox({ pathname = '/entry.html', search = '?id=abc-123', activityAgoMin, capacitor } = {}) {
  const store = {};
  if (activityAgoMin !== undefined) store.bb_last_activity = String(Date.now() - activityAgoMin * MIN);
  const log = [];
  const listeners = {};
  const timers = [];
  const doc = {
    visibilityState: 'visible',
    addEventListener: (evt, fn) => { (listeners[evt] = listeners[evt] || []).push(fn); },
    removeEventListener: (evt, fn) => { listeners[evt] = (listeners[evt] || []).filter((f) => f !== fn); },
  };
  const ctx = {
    document: doc,
    window: { location: { pathname, search }, ...(capacitor ? { Capacitor: capacitor } : {}) },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    URLSearchParams,
    Promise,
    signOut: (to) => { log.push(`signOut ${to}`); },
    Date,
  };
  vm.createContext(ctx);
  vm.runInContext(`${IDLE_JS}\nthis.Idle = AteWithMeIdleTimeout;`, ctx);
  return {
    idle: ctx.Idle,
    log,
    store,
    timers,
    fire: (evt) => (listeners[evt] || []).slice().forEach((fn) => fn()),
    setAway: (min) => { store.bb_last_activity = String(Date.now() - min * MIN); },
    settle: async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); },
  };
}
const session = { user: { last_sign_in_at: '2020-01-01T00:00:00Z' } };
const parse = (entry) => {
  const url = new URL(entry.replace(/^signOut /, ''), 'https://x.test/');
  return { page: url.pathname.slice(1), reason: url.searchParams.get('reason'), redirect: url.searchParams.get('redirect') };
};

test('coming back within 15 minutes changes nothing', async () => {
  const sb = sandbox({ activityAgoMin: 14 });
  let ran = false;
  sb.idle.beforeSignOut(() => { ran = true; });
  sb.idle.start(session);
  sb.fire('visibilitychange');
  await sb.settle();
  assert.deepEqual(sb.log, []);
  assert.equal(ran, false);
});

test('coming back after 15 minutes saves first, then signs out and asks to return to the same entry', async () => {
  const sb = sandbox({ activityAgoMin: 1 });
  sb.idle.beforeSignOut(async () => { sb.log.push('saved the draft'); return true; });
  sb.idle.start(session);
  sb.setAway(16);
  sb.fire('visibilitychange');
  await sb.settle();
  assert.equal(sb.log.length, 2);
  assert.equal(sb.log[0], 'saved the draft', 'the save comes before the sign-out');
  assert.deepEqual(parse(sb.log[1]), { page: 'login.html', reason: 'idle', redirect: 'entry.html?id=abc-123' });
});

test('a tab found stale on arrival also saves first and keeps the link back', async () => {
  const sb = sandbox({ activityAgoMin: 40 });
  sb.idle.beforeSignOut(() => { sb.log.push('saved'); });
  sb.idle.start(session);
  await sb.settle();
  assert.equal(sb.log[0], 'saved');
  assert.deepEqual(parse(sb.log[1]), { page: 'login.html', reason: 'idle', redirect: 'entry.html?id=abc-123' });
});

test('a save that did not go through is reported to the sign-in page, and signing out still happens', async () => {
  for (const hook of [() => false, async () => false, () => { throw new Error('offline'); }, async () => { throw new Error('offline'); }]) {
    const sb = sandbox({ activityAgoMin: 20 });
    sb.idle.beforeSignOut(hook);
    sb.idle.start(session);
    await sb.settle();
    assert.equal(sb.log.length, 1);
    assert.equal(parse(sb.log[0]).reason, 'idle-unsaved');
    assert.equal(parse(sb.log[0]).redirect, 'entry.html?id=abc-123');
  }
});

test('a save that hangs cannot keep anyone signed in: after the cap the sign-out goes ahead', async () => {
  const sb = sandbox({ activityAgoMin: 20 });
  sb.idle.beforeSignOut(() => new Promise(() => {}));
  sb.idle.start(session);
  await sb.settle();
  assert.deepEqual(sb.log, [], 'still waiting for the save');
  const cap = sb.timers.find((t) => t.ms === 6000);
  assert.ok(cap, 'a 6-second cap was set');
  cap.fn();
  await sb.settle();
  assert.equal(sb.log.length, 1);
  assert.equal(parse(sb.log[0]).reason, 'idle-unsaved');
});

test('every page that registered a save gets to run it; one failing marks the whole thing unsaved', async () => {
  const sb = sandbox({ activityAgoMin: 20 });
  const ran = [];
  sb.idle.beforeSignOut(() => { ran.push('a'); return true; });
  sb.idle.beforeSignOut(() => { ran.push('b'); return false; });
  sb.idle.start(session);
  await sb.settle();
  assert.deepEqual(ran.sort(), ['a', 'b']);
  assert.equal(parse(sb.log[0]).reason, 'idle-unsaved');
});

test('with nothing to save the sign-out is immediate and still returns to the page', async () => {
  const sb = sandbox({ activityAgoMin: 20, pathname: '/trips.html', search: '' });
  sb.idle.start(session);
  await sb.settle();
  assert.deepEqual(parse(sb.log[0]), { page: 'login.html', reason: 'idle', redirect: 'trips.html' });
});

test('only a plain page of this app is ever offered as the way back', async () => {
  const cases = [
    ['/app/entry.html', '?id=1&x=2', 'entry.html?id=1&x=2'],
    ['/entry.html', '', 'entry.html'],
    ['/', '', null],
    ['/js/evil', '?x=1', null],
    ['/entry.html', '?id=a b', null],
    ['/..%2f.html', '', null],
  ];
  for (const [pathname, search, want] of cases) {
    const sb = sandbox({ activityAgoMin: 20, pathname, search });
    sb.idle.start(session);
    await sb.settle();
    assert.equal(parse(sb.log[0]).redirect, want, `${pathname}${search}`);
  }
});

test('signing out happens once, however many times the idle check fires', async () => {
  const sb = sandbox({ activityAgoMin: 1 });
  let slow;
  sb.idle.beforeSignOut(() => new Promise((resolve) => { slow = resolve; }));
  sb.idle.start(session);
  sb.setAway(30);
  sb.fire('visibilitychange');
  sb.fire('visibilitychange');
  await sb.settle();
  slow(true);
  await sb.settle();
  assert.equal(sb.log.filter((l) => l.startsWith('signOut')).length, 1);
});

// ---------- the editor ----------
test('the entry editor registers a save for the idle sign-out, as a draft and never as a finished entry', () => {
  const block = /AteWithMeIdleTimeout\.beforeSignOut\(async \(\) => \{([\s\S]*?)\n    \}\);/.exec(CAPTURE_JS)[1];
  assert.match(block, /await saveChain;/, 'a save already under way finishes first');
  assert.match(block, /return save\(\);/, 'and the latest edits go in through the normal save, which is a draft for a new entry');
  assert.doesNotMatch(block, /final\s*:\s*true/, 'never completes an entry on its own');
});

test('a finished entry nobody touched is left alone; a changed or draft one is saved', () => {
  assert.match(CAPTURE_JS, /storedStatus === 'complete' && editSeq <= savedSeq\) return true;/);
  // edits are counted when they are made and credited only when a save has really taken them in
  assert.match(CAPTURE_JS, /function scheduleSave\(delay = 700\) \{\s*editSeq \+= 1;/);
  assert.match(CAPTURE_JS, /const seq = editSeq;[\s\S]*?if \(ok\) savedSeq = Math\.max\(savedSeq, seq\);/);
});

test('nothing in the editor changes when the idle script is not on the page', () => {
  assert.match(CAPTURE_JS, /if \(typeof AteWithMeIdleTimeout !== 'undefined'\) \{\s*AteWithMeIdleTimeout\.beforeSignOut/);
});

// ---------- the sign-in page ----------
test('the sign-in page returns to the entry and says what happened', () => {
  assert.match(LOGIN_JS, /reason === 'idle'/);
  assert.match(LOGIN_JS, /reason === 'idle-unsaved'/);
  assert.match(LOGIN_JS, /Anything you had written is saved/);
  assert.match(LOGIN_JS, /your last change could not be saved/);
  // the way back still goes through the one safe check
  assert.match(LOGIN_JS, /const backTo = safeRedirectTarget\(/);
  assert.match(LOGIN_JS, /window\.location\.href = await resolveRedirect\(safeRedirectTarget\(params\.get\('redirect'\)\)\);/);
});

// The store apps stay signed in: no idle timer there. The website, on a computer or a phone's browser, keeps it.
const inTheApp = { isNativePlatform: () => true, getPlatform: () => 'ios' };
const capacitorOnTheWeb = { isNativePlatform: () => false, getPlatform: () => 'web' };

test('in the store app, reopening after a long time does not sign anyone out', async () => {
  const sb = sandbox({ activityAgoMin: 3 * 24 * 60, capacitor: inTheApp });
  sb.idle.start(session);
  sb.fire('visibilitychange');
  await sb.settle();
  assert.deepEqual(sb.log, [], 'no sign-out');
});

test('in the store app, nothing is watched and nothing is saved before a sign-out that never comes', async () => {
  const sb = sandbox({ activityAgoMin: 600, capacitor: inTheApp });
  let ran = false;
  sb.idle.beforeSignOut(() => { ran = true; });
  sb.idle.start(session);
  sb.setAway(600);
  for (const evt of ['visibilitychange', 'touchstart', 'scroll']) sb.fire(evt);
  await sb.settle();
  assert.deepEqual(sb.log, []);
  assert.equal(ran, false);
});

test('in a phone browser or on a computer the 15 minutes still apply, even with Capacitor on the page', async () => {
  for (const capacitor of [undefined, capacitorOnTheWeb]) {
    const sb = sandbox({ activityAgoMin: 16, capacitor });
    sb.idle.start(session);
    await sb.settle();
    assert.equal(sb.log.length, 1, `signed out (${capacitor ? 'Capacitor, web' : 'plain browser'})`);
    assert.equal(parse(sb.log[0]).reason, 'idle');
  }
});

test('a broken Capacitor object never stops the website from signing out an idle person', async () => {
  const broken = { isNativePlatform: () => { throw new Error('boom'); } };
  const sb = sandbox({ activityAgoMin: 16, capacitor: broken });
  sb.idle.start(session);
  await sb.settle();
  assert.equal(sb.log.length, 1);
});
