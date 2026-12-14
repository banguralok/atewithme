// A small browser driver for the end-to-end tests (audit item 2.5). It starts the demo server (the real app against an
// in-memory copy of dev/seed.js, no network) and a headless Chrome, and lets a test open pages, click, type and read
// what a person would see. No packages: Chrome's remote-debugging port and Node's built-in WebSocket.
//
//   node --test tests/e2e/*.e2e.mjs   (needs Google Chrome; set CHROME=/path/to/chrome if it is somewhere else)
//
// The unit tests (tests/*.test.mjs) run everywhere; these need a browser, so CI runs them as their own job.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = platform() === 'darwin'
    ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((p) => existsSync(p)) || candidates[0];
}

export const browserAvailable = () => existsSync(chromePath());

// Requests the demo makes to a file that does not exist ON PURPOSE, to show what a missing photo looks like (dev/seed.js).
const DEMO_ON_PURPOSE = /this-photo-does-not-exist|\/demo\/(missing|broken|flaky)-/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

// The demo server (scripts/dev-server.py --demo) on a free port.
export async function startDemoServer() {
  const port = await freePort();
  const proc = spawn('python3', [join(ROOT, 'scripts', 'dev-server.py'), String(port), '--demo'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/index.html`); if (r.ok) break; } catch (e) { /* not up yet */ }
    await sleep(125);
  }
  return { base: `http://127.0.0.1:${port}`, stop: () => { try { proc.kill(); } catch (e) { /* gone */ } } };
}

export class Browser {
  static async launch({ width = 1280, height = 900, mobile = false } = {}) {
    const b = new Browser();
    b.port = await freePort();
    b.profile = mkdtempSync(join(tmpdir(), 'awm-e2e-'));
    b.proc = spawn(chromePath(), ['--headless=new', `--remote-debugging-port=${b.port}`, `--user-data-dir=${b.profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-sandbox', 'about:blank'], { stdio: 'ignore' });
    let wsUrl = null;
    for (let i = 0; i < 80 && !wsUrl; i++) {
      try { const list = await (await fetch(`http://127.0.0.1:${b.port}/json`)).json(); const p = list.find((t) => t.type === 'page'); if (p) wsUrl = p.webSocketDebuggerUrl; } catch (e) { /* not up yet */ }
      if (!wsUrl) await sleep(125);
    }
    if (!wsUrl) throw new Error('Chrome did not start');
    b.ws = new WebSocket(wsUrl);
    await new Promise((r) => { b.ws.onopen = r; });
    b.nextId = 1; b.waiting = new Map(); b.listeners = []; b.errors = []; b.failed = [];
    b.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && b.waiting.has(msg.id)) { b.waiting.get(msg.id)(msg); b.waiting.delete(msg.id); } else b.listeners.forEach((h) => h(msg));
    };
    for (const d of ['Page', 'Runtime', 'Network', 'Log']) await b.send(`${d}.enable`);
    await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    b.listeners.push((msg) => {
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        b.errors.push('exception: ' + ((d.exception && d.exception.description) || d.text || '').slice(0, 300));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        b.errors.push('console.error: ' + msg.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 300));
      }
      if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400 && !DEMO_ON_PURPOSE.test(msg.params.response.url)) b.failed.push(`${msg.params.response.status} ${msg.params.response.url}`);
    });
    return b;
  }

  send(method, params = {}) {
    return new Promise((resolve) => { const id = this.nextId++; this.waiting.set(id, resolve); this.ws.send(JSON.stringify({ id, method, params })); });
  }

  // Open a page and wait for it to finish loading (the app then needs a moment to draw; use waitFor for that).
  async goto(url) {
    this.errors = []; this.failed = [];
    const loaded = new Promise((resolve) => {
      const h = (msg) => { if (msg.method === 'Page.loadEventFired') { this.listeners.splice(this.listeners.indexOf(h), 1); resolve(); } };
      this.listeners.push(h); setTimeout(resolve, 15000);
    });
    await this.send('Page.navigate', { url });
    await loaded;
  }

  // Run a JavaScript expression in the page and return its (JSON) value. An exception in it is thrown here.
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.result.exceptionDetails) throw new Error('in page: ' + ((res.result.exceptionDetails.exception && res.result.exceptionDetails.exception.description) || res.result.exceptionDetails.text));
    return res.result.result.value;
  }

  // Wait until an expression is truthy; the returned value is what it answered.
  async waitFor(expression, what = expression, ms = 8000) {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < ms) {
      try { last = await this.eval(expression); if (last) return last; } catch (e) { last = e.message; }
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${what}${typeof last === 'string' ? ' (last: ' + last.slice(0, 120) + ')' : ''}`);
  }

  text(selector) { return this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? e.innerText : null; })()`); }
  count(selector) { return this.eval(`document.querySelectorAll(${JSON.stringify(selector)}).length`); }
  exists(selector) { return this.eval(`!!document.querySelector(${JSON.stringify(selector)})`); }
  value(selector) { return this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? e.value : null; })()`); }
  url() { return this.eval('location.pathname + location.search'); }

  async click(selector) {
    await this.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, `"${selector}" to exist`);
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
  }

  // Click the first element matching the selector whose visible text contains the words.
  async clickText(selector, words) {
    const js = `(() => { const w = ${JSON.stringify(words.toLowerCase())}; const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => (x.innerText || x.value || '').toLowerCase().includes(w)); if (!e) return false; e.click(); return true; })()`;
    await this.waitFor(js, `"${words}" in ${selector}`);
  }

  // Set a field's value the way typing would (the page's input and change handlers run).
  async type(selector, value) {
    await this.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, `"${selector}" to exist`);
    await this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  }

  async close() {
    try { this.ws.close(); } catch (e) { /* gone */ }
    try { this.proc.kill(); } catch (e) { /* gone */ }
    await sleep(100);
    try { rmSync(this.profile, { recursive: true, force: true }); } catch (e) { /* busy */ }
  }
}
