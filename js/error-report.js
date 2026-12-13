// Tells the admin about an error a signed-in person's browser or app could not handle (migration 068, audit row 18.91). It listens for
// the browser's last-resort error events only, so it sees bugs, not the messages the pages show on purpose.
//
// What is sent: the page's path (never the query or the part after #, because /confirm?token_hash=... carries a one-time link), the
// script file and line, the error's message with addresses, e-mails, ids, long codes and long numbers already blanked (the database blanks
// them again), the kind (error or promise) and where it ran (web, ios or android). Nothing about the person: the database stores no account
// with a report, and a report cannot be tied back to anyone.
//
// What it will not do: raise an error of its own (everything is wrapped; a failed report is simply dropped), report when nobody is signed
// in or the phone is offline, report the same error twice in one visit, report more than five in one page load, or report the noise browsers
// make that nobody can act on (extensions, "Script error.", a network that dropped, a cancelled request).
const AteWithMeErrorReport = (() => {
  const MAX_PER_PAGE = 5;
  const seen = new Set();
  let sent = 0;

  function scrub(text) {
    let v = String(text == null ? '' : text);
    v = v.replace(/[\u0000-\u001F\u007F]+/g, ' ');
    v = v.replace(/(https?|ftp|file|blob|data|capacitor|ionic):\/\/\S*/gi, '[url]');
    v = v.replace(/data:\S*/gi, '[data]');
    v = v.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
    v = v.replace(/[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/g, '[id]');
    v = v.replace(/[A-Za-z0-9_-]{32,}/g, '[token]');
    v = v.replace(/[0-9]{6,}/g, '[number]');
    return v.replace(/\s+/g, ' ').trim().slice(0, 240);
  }

  // The script file as "js/name.js:line" (or "name.html:line"), only for a file of this site; anything else is "unknown".
  function sourceOf(filename, line) {
    try {
      if (!filename) return 'unknown';
      const url = new URL(String(filename), location.href);
      if (url.origin !== location.origin) return 'unknown';
      const path = url.pathname.replace(/^\//, '');
      if (!/^[A-Za-z0-9._/-]{1,90}$/.test(path)) return 'unknown';
      const n = Number(line);
      return Number.isInteger(n) && n > 0 && n < 1000000 ? `${path}:${n}` : path;
    } catch (_e) {
      return 'unknown';
    }
  }

  function pageOf() {
    try { return /^\/[A-Za-z0-9._/-]{0,78}$/.test(location.pathname) ? location.pathname : '/'; } catch (_e) { return '/'; }
  }
  function platform() {
    try {
      const c = window.Capacitor;
      const p = c && typeof c.getPlatform === 'function' ? c.getPlatform() : 'web';
      return p === 'ios' || p === 'android' ? p : 'web';
    } catch (_e) { return 'web'; }
  }

  // Things nobody can act on.
  const NOISE = /^(script error\.?|resizeobserver loop|resize observer loop|failed to fetch|load failed|networkerror|network request failed|the operation was aborted|the user aborted|aborterror|cancelled|canceled|the network connection was lost|a network error occurred|the internet connection appears to be offline)/i;
  const FOREIGN_FILE = /^(chrome|moz|safari|safari-web)-extension:|^webkit-masked-url:/i;

  function worthReporting(message, filename) {
    if (!message || NOISE.test(message)) return false;
    if (filename && FOREIGN_FILE.test(String(filename))) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return true;
  }

  async function signedIn() {
    try {
      if (typeof supabaseClient === 'undefined' || !supabaseClient || !supabaseClient.auth) return false;
      const { data } = await supabaseClient.auth.getSession();
      return !!(data && data.session);
    } catch (_e) { return false; }
  }

  async function report({ message, filename, line, kind }) {
    try {
      const clean = scrub(message);
      if (!worthReporting(clean, filename)) return false;
      const source = sourceOf(filename, line);
      const page = pageOf();
      const key = `${page}|${source}|${clean}`;
      if (seen.has(key) || sent >= MAX_PER_PAGE) return false;
      seen.add(key);
      if (!(await signedIn())) return false;
      sent += 1;
      const { error } = await supabaseClient.rpc('report_client_error', {
        p_page: page, p_source: source, p_message: clean, p_kind: kind === 'promise' ? 'promise' : 'error', p_platform: platform(),
      });
      return !error;
    } catch (_e) {
      return false;
    }
  }

  function install() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    window.addEventListener('error', (ev) => {
      try { report({ message: ev && ev.message, filename: ev && ev.filename, line: ev && ev.lineno, kind: 'error' }); } catch (_e) { /* never */ }
    });
    window.addEventListener('unhandledrejection', (ev) => {
      try {
        const r = ev && ev.reason;
        const message = r && typeof r === 'object' && r.message ? r.message : r;
        const stack = r && typeof r === 'object' && typeof r.stack === 'string' ? r.stack : '';
        const at = /(https?:\/\/[^\s)]+?):(\d+):\d+/.exec(stack);
        report({ message: typeof message === 'string' ? message : '', filename: at ? at[1] : '', line: at ? at[2] : 0, kind: 'promise' });
      } catch (_e) { /* never */ }
    });
  }

  install();
  return { report, scrub, sourceOf };
})();
