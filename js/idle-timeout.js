// Auto sign-out after a stretch with no interaction — common session-timeout
// guidance (OWASP's session management advice) puts 15-30 minutes as the
// normal idle window for an ordinary app; this uses the short end of that.
//
// "Last activity" lives in localStorage, not a variable, for two reasons:
// it survives the tab being closed and reopened (so a session that sat idle
// overnight is caught the moment the app is opened again, not 15 minutes
// after), and it's shared across every open tab (so switching between two
// 8w/me tabs you're both using doesn't get either one logged out from
// under you).
//
// Signing out must never cost someone their work. Before it happens, every page that holds
// something unsaved (the entry editor) gets a short chance to save it
// (beforeSignOut), and the person is sent to sign in with a link back to the very page
// they were on, so a dinner photo hunted down in the camera app 20 minutes later
// ends where it started: in the same entry, with everything they typed.
//
// The iPhone and Android apps do not use this timer at all: a phone is locked with the person's own
// passcode or face, and they expect an app to stay signed in, so there the person stays signed in until
// they choose Sign out. Everywhere else (a computer, or a phone's web browser) the 15 minutes apply.
const AteWithMeIdleTimeout = (() => {
  const LIMIT_MS = 15 * 60 * 1000;
  const CHECK_INTERVAL_MS = 30 * 1000;
  const WRITE_THROTTLE_MS = 5 * 1000;
  const STORAGE_KEY = 'bb_last_activity';
  const FLUSH_TIMEOUT_MS = 6 * 1000;   // the most a save may delay signing out (a hung network must not keep anyone signed in)
  const ACTIVITY_EVENTS = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart', 'wheel'];

  let lastWrite = 0;
  let intervalId = null;
  let started = false;
  let signingOut = false;
  const beforeSignOutHooks = [];
  // When this session was signed in (Supabase's user.last_sign_in_at). Signing in
  // is activity: without it, anyone whose "last activity" stamp was stale — they
  // were idle-signed-out, or signed out themselves and came back later — would sign
  // in, land on the app, be judged idle against the OLD stamp and be thrown straight
  // back to the sign-in page, forever, because nothing on the sign-in page refreshes it.
  let signedInAt = 0;

  // True only inside the store apps (Capacitor adds window.Capacitor to its own pages and nowhere else).
  function inStoreApp() {
    try {
      const c = window.Capacitor;
      return !!(c && typeof c.isNativePlatform === 'function' && c.isNativePlatform());
    } catch (e) {
      return false;
    }
  }

  function readLastActivity() {
    const raw = localStorage.getItem(STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : Date.now();
  }

  // The most recent of "last touched the page" and "signed in".
  function lastActivity() {
    return Math.max(readLastActivity(), signedInAt);
  }

  // Called by the sign-in page the moment a sign-in succeeds, as a second guard
  // alongside signedInAt (a stamp written here also covers a client that does not
  // report last_sign_in_at).
  function markActive() {
    try { localStorage.setItem(STORAGE_KEY, String(Date.now())); } catch (e) {}
  }

  function touch() {
    const t = Date.now();
    if (t - lastWrite < WRITE_THROTTLE_MS) return;
    lastWrite = t;
    try { localStorage.setItem(STORAGE_KEY, String(t)); } catch (e) {}
  }

  function onVisible() {
    if (document.visibilityState === 'visible') check();
  }

  function check() {
    if (Date.now() - lastActivity() >= LIMIT_MS) forceLogout();
  }

  // A page that holds work not yet saved registers a function here. It is run just before an idle
  // sign-out; it should save and return (or resolve to) false if the save did not go through.
  function beforeSignOut(fn) {
    if (typeof fn === 'function') beforeSignOutHooks.push(fn);
  }

  // The page to come back to after signing in: a plain page name of this app with its query string
  // (entry.html?id=...), the only shape js/login.js accepts. Anything else means "no link".
  function resumeTarget() {
    try {
      const page = String(window.location.pathname || '').split('/').pop();
      const target = page + String(window.location.search || '');
      return /^[a-z][a-z0-9-]*\.html(?:\?[^\s#]*)?$/i.test(target) ? target : '';
    } catch (e) {
      return '';
    }
  }

  // True when every hook reported its work saved. Never rejects and never takes longer than
  // FLUSH_TIMEOUT_MS: signing out is the point, saving is the courtesy before it.
  async function runBeforeSignOutHooks() {
    if (beforeSignOutHooks.length === 0) return true;
    let timer = null;
    const runs = Promise.all(beforeSignOutHooks.map((fn) =>
      Promise.resolve().then(fn).then((r) => r !== false, () => false)));
    const cap = new Promise((resolve) => { timer = setTimeout(() => resolve([false]), FLUSH_TIMEOUT_MS); });
    const results = await Promise.race([runs, cap]);
    clearTimeout(timer);
    return results.every(Boolean);
  }

  async function forceLogout() {
    stop();
    if (signingOut) return;
    signingOut = true;
    const saved = await runBeforeSignOutHooks();
    const params = new URLSearchParams({ reason: saved ? 'idle' : 'idle-unsaved' });
    const back = resumeTarget();
    if (back) params.set('redirect', back);
    if (typeof signOut === 'function') signOut(`login.html?${params.toString()}`);
  }

  function stop() {
    started = false;
    if (intervalId) clearInterval(intervalId);
    intervalId = null;
    ACTIVITY_EVENTS.forEach((evt) => document.removeEventListener(evt, touch));
    document.removeEventListener('visibilitychange', onVisible);
  }

  function start(session) {
    if (started) return;
    if (inStoreApp()) return;   // stays signed in until the person signs out; no timer, nothing to check
    started = true;
    signedInAt = Date.parse(session && session.user && session.user.last_sign_in_at) || 0;
    // Found already stale on arrival (tab reopened after sitting closed, or
    // the OS suspended a background tab) counts the same as watching the
    // clock run out while sitting here.
    if (Date.now() - lastActivity() >= LIMIT_MS) {
      forceLogout();
      return;
    }
    touch();
    ACTIVITY_EVENTS.forEach((evt) => document.addEventListener(evt, touch, { passive: true }));
    document.addEventListener('visibilitychange', onVisible);
    intervalId = setInterval(check, CHECK_INTERVAL_MS);
  }

  return { start, markActive, beforeSignOut };
})();
