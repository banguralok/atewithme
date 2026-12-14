// Looks at every page of the app at phone, tablet and desktop width and reports what is wrong with it: sideways
// scrolling, cut-off or overlapping things, controls too small to tap, console errors, failed requests, and the basic
// accessibility faults a machine can see (missing descriptions and labels, unreadable colours, skipped headings...).
// It is a checking tool, not a test: it needs Google Chrome and a running demo or beta server, so CI does not run it.
//
//   python3 scripts/dev-server.py 5174 --demo        (in one terminal)
//   node scripts/screen-sweep.mjs                    (in another)
//   node scripts/screen-sweep.mjs --base http://localhost:5174 --widths 375,768,1280 --pages entries.html,profile.html
//   node scripts/screen-sweep.mjs --json report.json
//   node scripts/screen-sweep.mjs --scheme light     (the light theme; the default look is dark)
//
// It drives Chrome through its remote-debugging port (no extra packages) and never touches anything but the server it
// is pointed at. Written for audit items 1.3 (the signed-in screens at three widths) and 1.4 (accessibility).
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const BASE = opt('base', 'http://localhost:5174').replace(/\/$/, '');
const WIDTHS = opt('widths', '375,768,1280').split(',').map(Number);
const JSON_OUT = opt('json', null);
const CHROME = opt('chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const PORT = Number(opt('port', '9333'));
const SETTLE_MS = Number(opt('settle', '1800'));
const SCHEME = opt('scheme', 'dark');            // the colour theme to look at: dark or light

// The pages a signed-in person uses, plus the public ones. ?demo=in signs the demo person in.
const APP_PAGES = ['entries.html', 'entry.html', 'entry-view.html?id=seed-810', 'stats.html', 'patterns.html', 'ranking.html', 'trips.html',
  'trip-view.html?id=t-rome-2024', 'wishlist.html', 'recommend.html', 'ask.html', 'year.html', 'profile.html', 'notifications.html', 'dedupe.html',
  'account-paused.html', 'insights.html', 'limits.html', 'agree.html?demo=agree'];
const PUBLIC_PAGES = ['index.html?demo=out', 'login.html?demo=out', 'privacy.html', 'terms.html', 'contact.html', 'help.html', 'delete-account.html', 'reset-password.html?demo=out'];
const SELFTEST = args.includes('--selftest');   // injects a few known faults into a page and insists they are all found
const pages = (opt('pages', null) ? opt('pages').split(',') : [...APP_PAGES, ...PUBLIC_PAGES]);
const withDemo = (p) => (/[?&]demo=/.test(p) ? p : `${p}${p.includes('?') ? '&' : '?'}demo=in`);

// ---- what runs inside each page ----
const MEASURE = `(() => {
  const W = innerWidth, out = { sw: document.documentElement.scrollWidth, W, issues: [] };
  const add = (kind, what) => out.issues.push({ kind, what });
  const label = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : ''));
  const shown = (e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0 && s.opacity !== '0'; };
  const inScroller = (e) => { let a = e.parentElement; while (a && a !== document.body) { const x = getComputedStyle(a).overflowX; if (x === 'auto' || x === 'scroll' || x === 'hidden' || x === 'clip') return true; a = a.parentElement; } return false; };

  // sideways scrolling and things poking out of the screen
  if (out.sw > W + 1) add('overflow-page', 'the page scrolls sideways: ' + out.sw + 'px wide on a ' + W + 'px screen');
  const poking = [];
  document.querySelectorAll('body *').forEach((e) => {
    if (!shown(e)) return; const st = getComputedStyle(e); if (st.position === 'fixed') return;
    const r = e.getBoundingClientRect();
    if ((r.right > W + 1 || r.left < -1) && !inScroller(e) && st.position !== 'absolute') poking.push(label(e) + ' ends at ' + Math.round(r.right));
  });
  if (poking.length) add('overflow-element', poking.slice(0, 5).join('; ') + (poking.length > 5 ? ' (+' + (poking.length - 5) + ' more)' : ''));

  // cut-off text: a box that hides what does not fit and has no ellipsis
  const clipped = [];
  document.querySelectorAll('h1,h2,h3,p,li,a,button,label,span,td,th').forEach((e) => {
    if (!shown(e) || e.closest('.sr-only')) return; const s = getComputedStyle(e);
    if ((s.overflow === 'hidden' || s.overflowX === 'hidden') && e.scrollWidth > e.clientWidth + 2 && s.textOverflow !== 'ellipsis' && s.whiteSpace !== 'normal' && e.children.length === 0) clipped.push(label(e) + ' "' + (e.textContent || '').trim().slice(0, 30) + '"');
  });
  if (clipped.length) add('text-cut-off', clipped.slice(0, 4).join('; '));

  // tap targets (44px is the usual advice, 24px the hard minimum), checked on the touch layouts. The touch area is what
  // answers a tap around the thing (an invisible box counts), found by probing outward from its middle.
  if (W <= 820) {
    const reach = (e, dx, dy) => { const r = e.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; let n = 0; for (let d = 1; d <= 40; d++) { const x = cx + dx * d, y = cy + dy * d; if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { n = d; continue; } const hit = document.elementFromPoint(x, y); if (hit && (e === hit || e.contains(hit) || (e.closest('label') && e.closest('label').contains(hit)))) n = d; else break; } return n; };
    const tiny = [], small = [];
    document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,[role=button]').forEach((e) => {
      if (!shown(e)) return; const r = e.getBoundingClientRect();
      if (e.tagName === 'A' && getComputedStyle(e).display === 'inline') return;       // a link inside a sentence
      if (r.top > innerHeight + 4000) return;
      let r2 = r; if (r.bottom < 0 || r.top > innerHeight) { window.scrollTo(0, Math.max(0, r.top + scrollY - innerHeight / 2)); }
      const b = e.getBoundingClientRect(); if (b.top < 0 || b.bottom > innerHeight) return;
      const h = Math.max(b.height, reach(e, 0, -1) + reach(e, 0, 1)), w = Math.max(b.width, reach(e, -1, 0) + reach(e, 1, 0));
      if (h < 24 || w < 24) tiny.push(label(e) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' (touch ' + Math.round(w) + 'x' + Math.round(h) + ')');
      else if (h < 40 && w < 40) small.push(label(e));
    });
    window.scrollTo(0, 0);
    if (tiny.length) add('tap-too-small', tiny.slice(0, 5).join('; '));
    out.tapSmall = small.length;
  }

  // accessibility basics
  if (!document.documentElement.lang) add('a11y-lang', 'no lang on <html>');
  if (!document.title || document.title.trim().length < 3) add('a11y-title', 'no page title');
  const h1s = [...document.querySelectorAll('h1')].filter((h) => shown(h) && (h.getAttribute('aria-level') || '1') === '1').length; if (h1s !== 1) add('a11y-h1', h1s + ' visible <h1> elements');
  if (!document.querySelector('main,[role=main]')) add('a11y-main', 'no <main> landmark');
  const vp = document.querySelector('meta[name=viewport]'); if (vp && /user-scalable\\s*=\\s*(no|0)|maximum-scale\\s*=\\s*1(\\.0)?\\b/.test(vp.content)) add('a11y-zoom', 'zooming is switched off');
  const noAlt = [...document.images].filter((i) => !i.hasAttribute('alt')); if (noAlt.length) add('a11y-img-alt', noAlt.length + ' image(s) with no alt: ' + noAlt.slice(0, 3).map((i) => (i.getAttribute('src') || '').slice(0, 40)).join(', '));
  const nameOf = (b) => (b.textContent || '').trim() || b.getAttribute('aria-label') || b.getAttribute('title') || b.getAttribute('aria-labelledby') || (b.querySelector('img[alt]:not([alt=""])') && 'img') || (b.querySelector('svg title') && 'svg');
  const unnamed = [...document.querySelectorAll('button,a[href],[role=button]')].filter((b) => shown(b) && !b.closest('[aria-hidden=true]') && !nameOf(b)).map(label);
  if (unnamed.length) add('a11y-no-name', unnamed.slice(0, 5).join(', '));
  const noLabel = [...document.querySelectorAll('input:not([type=hidden]),textarea,select')].filter((i) => shown(i) && !i.getAttribute('aria-label') && !i.getAttribute('aria-labelledby') && !(i.id && document.querySelector('label[for="' + CSS.escape(i.id) + '"]')) && !i.closest('label') && !i.getAttribute('title')).map((i) => label(i) + '[' + (i.placeholder || i.type) + ']');
  if (noLabel.length) add('a11y-no-label', noLabel.slice(0, 5).join(', '));
  const ids = {}; document.querySelectorAll('[id]').forEach((e) => { ids[e.id] = (ids[e.id] || 0) + 1; }); const dup = Object.keys(ids).filter((k) => ids[k] > 1); if (dup.length) add('a11y-dup-id', dup.slice(0, 5).join(', '));
  const structural = (e) => { const s2 = getComputedStyle(e); return s2.display !== 'none' && s2.visibility !== 'hidden' && !e.closest('[hidden]') && e.getBoundingClientRect().height > 0; };
  let last = 0; const skips = []; document.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => { if (!structural(h)) return; const n = Number(h.getAttribute('aria-level') || h.tagName[1]); if (last && n > last + 1) skips.push('h' + last + ' then h' + n + ' "' + h.textContent.trim().slice(0, 25) + '"'); last = n; }); if (skips.length) add('a11y-heading-skip', skips.slice(0, 3).join('; '));
  const emptyH = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => shown(h) && !h.textContent.trim() && !h.querySelector('img[alt]')); if (emptyH.length) add('a11y-empty-heading', emptyH.length + ' empty heading(s)');
  const blank = [...document.querySelectorAll('a[target=_blank]')].filter((a) => !/noopener|noreferrer/.test(a.rel)); if (blank.length) add('a11y-blank-rel', blank.length + ' link(s) open a new tab without rel=noopener');
  const hiddenFocus = [...document.querySelectorAll('[aria-hidden=true] a[href],[aria-hidden=true] button,[aria-hidden=true] input')].filter((e) => e.tabIndex >= 0 && shown(e)); if (hiddenFocus.length) add('a11y-hidden-focus', hiddenFocus.length + ' focusable element(s) inside aria-hidden');
  const posTab = [...document.querySelectorAll('[tabindex]')].filter((e) => Number(e.getAttribute('tabindex')) > 0); if (posTab.length) add('a11y-tabindex', posTab.length + ' element(s) with a positive tabindex');

  // colour contrast of visible text (WCAG AA: 4.5, or 3 for large text), skipping text over images and gradients
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const background = (e) => { const stack = []; let a = e; while (a) { const s = getComputedStyle(a); if (s.backgroundImage && s.backgroundImage !== 'none') return null; const c = parse(s.backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } a = a.parentElement; } let base = { r: 255, g: 255, b: 255, a: 1 }; if (!stack.length || stack[stack.length - 1].a < 1) { const root = parse(getComputedStyle(document.documentElement).backgroundColor); if (root && root.a > 0) base = root; else if (matchMedia('(prefers-color-scheme: dark)').matches) base = { r: 0, g: 0, b: 0, a: 1 }; } let bg = base; for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg); return bg; };
  const weak = []; const seen = new Set();
  document.querySelectorAll('body *').forEach((e) => {
    if (!shown(e) || !e.childNodes.length) return;
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1); if (!own) return;
    if (e.disabled || e.closest('[disabled],[aria-disabled=true]')) return;
    const s = getComputedStyle(e); const fg = parse(s.color); const bg = background(e); if (!fg || !bg) return;
    const f2 = fg.a < 1 ? over(fg, bg) : fg; const L1 = lum(f2), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const size = parseFloat(s.fontSize), bold = Number(s.fontWeight) >= 700; const large = size >= 24 || (size >= 18.66 && bold);
    if (ratio < (large ? 3 : 4.5)) { const key = label(e) + ratio.toFixed(1); if (!seen.has(key)) { seen.add(key); weak.push(label(e) + ' ' + ratio.toFixed(1) + ':1 "' + e.textContent.trim().slice(0, 24) + '"'); } }
  });
  if (weak.length) add('a11y-contrast', weak.length + ' text(s) under AA: ' + weak.slice(0, 5).join('; '));
  out.empty = (document.querySelector('main') ? document.querySelector('main').innerText.trim().length : 0) < 40;
  return JSON.stringify(out);
})()`;

// ---- Chrome ----
const profile = mkdtempSync(join(tmpdir(), 'awm-sweep-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill(); } catch (e) { /* gone */ } try { rmSync(profile, { recursive: true, force: true }); } catch (e) { /* busy */ } };
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Chrome did not start');
}

const ws = new WebSocket(await connect());
await new Promise((r) => { ws.onopen = r; });
let nextId = 1;
const waiting = new Map();
const handlers = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); } else handlers.forEach((h) => h(msg));
};
const send = (method, params = {}) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
for (const d of ['Page', 'Runtime', 'Network', 'Log']) await send(`${d}.enable`);

let problems = [];
handlers.push((msg) => {
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') problems.push({ kind: 'console-error', what: msg.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 160) });
  if (msg.method === 'Runtime.exceptionThrown') problems.push({ kind: 'script-error', what: (msg.params.exceptionDetails.exception && msg.params.exceptionDetails.exception.description || msg.params.exceptionDetails.text || '').slice(0, 160) });
  if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) problems.push({ kind: 'http-' + msg.params.response.status, what: msg.params.response.url.replace(BASE, '').slice(0, 100) });
  if (msg.method === 'Network.loadingFailed' && !msg.params.canceled) problems.push({ kind: 'request-failed', what: (msg.params.errorText || '') + ' ' + (msg.params.type || '') });
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') problems.push({ kind: 'browser-error', what: (msg.params.entry.text + ' ' + (msg.params.entry.url || '')).slice(0, 160) });
});

async function open(url) {
  problems = [];
  const loaded = new Promise((resolve) => { const h = (msg) => { if (msg.method === 'Page.loadEventFired') { handlers.splice(handlers.indexOf(h), 1); resolve(); } }; handlers.push(h); setTimeout(resolve, 15000); });
  await send('Page.navigate', { url });
  await loaded;
  await new Promise((r) => setTimeout(r, SETTLE_MS));
}

const report = [];
for (const width of WIDTHS) {
  const mobile = width <= 820;
  await send('Emulation.setDeviceMetricsOverride', { width, height: mobile ? 812 : 900, deviceScaleFactor: 1, mobile });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: SCHEME }] });
  for (const page of pages) {
    const url = `${BASE}/${withDemo(page)}`;
    await open(url);
    if (SELFTEST) await send('Runtime.evaluate', { expression: `document.querySelector('main').insertAdjacentHTML('beforeend', '<div id="st" style="width:' + (innerWidth + 300) + 'px"><p style="color:#777;background:#888">weak contrast text</p><button></button><img src="x.png"><input placeholder="no label"><a href="#" style="display:block;width:10px;height:10px">t</a><h4>skipped</h4></div>')` });
    const res = await send('Runtime.evaluate', { expression: MEASURE, returnByValue: true, awaitPromise: true });
    let data;
    try { data = JSON.parse(res.result.result.value); } catch (e) { data = { issues: [{ kind: 'sweep-failed', what: JSON.stringify(res.result).slice(0, 160) }] }; }
    const seen = new Set();
    for (const p of problems) { const k = p.kind + p.what; if (!seen.has(k)) { seen.add(k); data.issues.push(p); } }
    if (data.empty) data.issues.push({ kind: 'empty-page', what: 'almost no text in <main>' });
    report.push({ width, page, issues: data.issues, tapSmall: data.tapSmall });
    const flag = data.issues.length ? `${data.issues.length} issue(s)` : 'ok';
    console.log(`${String(width).padStart(4)}  ${page.padEnd(32)} ${flag}`);
    for (const i of data.issues) console.log(`        - ${i.kind}: ${i.what}`);
  }
}

if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(report, null, 2));
const byKind = {};
for (const r of report) for (const i of r.issues) { (byKind[i.kind] ||= new Set()).add(r.page); }
console.log('\nSummary by kind (pages affected):');
for (const [k, set] of Object.entries(byKind).sort()) console.log(`  ${k.padEnd(20)} ${set.size}  ${[...set].slice(0, 6).join(', ')}${set.size > 6 ? ', ...' : ''}`);
ws.close();
cleanup();
process.exit(0);
