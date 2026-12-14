// Audit item 7.7: "a missed escape could run one person's code in another's session".
//
// Every page script is analysed together (tests/helpers/html-sinks.mjs) and every place that puts a value into HTML
// must be provably safe: escaped, a number, a literal, built only from such parts, or listed in
// tests/html-sinks-reviewed.json with the reason (and pinned to the function it was reviewed in).
//
// If this test fails on your change:
//   * the value comes from a person (a name, a note, a caption, a label for a free-text answer): wrap it in
//     escapeHtml(...) (or escapeUrl(...) for an address) -- that is almost always the fix;
//   * the value really is safe for a reason the analysis cannot see: node scripts/html-sinks.mjs --list shows it, and
//     --review "<key>" --reason "..." records the review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { scanProject, scanSource, loadReviewed } from './helpers/html-sinks.mjs';

const ROOT = new URL('../', import.meta.url);
const JS = new URL('js/', ROOT);
const sources = Object.fromEntries(readdirSync(JS).filter((f) => f.endsWith('.js')).sort()
  .map((f) => [f, readFileSync(new URL(f, JS), 'utf8')]));
const reviewed = loadReviewed(readFileSync(new URL('html-sinks-reviewed.json', import.meta.url), 'utf8'));

test('every value a page script puts into HTML is escaped, a number, or reviewed', () => {
  const r = scanProject(sources, reviewed);
  const lines = r.findings.map((f) => `  ${f.file}:${f.line}  ${f.expr}\n      key: ${f.key}`);
  assert.equal(r.findings.length, 0, `\n${r.findings.length} value(s) put into HTML without being escaped:\n${lines.join('\n')}\n`
    + 'Escape each with escapeHtml(), or review it: node scripts/html-sinks.mjs --list\n');
  assert.ok(r.templates > 250 && r.values > 800, `the scan looked at ${r.templates} templates / ${r.values} values; it should see the whole app`);
});

test('a review no longer counts when the function it was made in has changed, and unused reviews are removed', () => {
  const r = scanProject(sources, reviewed);
  assert.deepEqual([...r.staleReviews].filter((k) => !r.usedReviews.has(k)), [],
    'these reviews were made on an older version of their function: re-read the value, then node scripts/html-sinks.mjs --review again');
  const unused = [...reviewed.keys()].filter((k) => !r.usedReviews.has(k));
  assert.deepEqual(unused, [], 'these reviews match nothing any more: node scripts/html-sinks.mjs --prune');
  for (const [key, v] of reviewed) assert.ok(v.reason && v.reason.length > 20, `${key} needs a real reason`);
});

test('the scanner itself: finds an unescaped value, accepts escaped and numeric ones', () => {
  const bad = (code) => scanSource(code).findings.length;
  assert.equal(bad('function f(e){ return `<b>${e.food}</b>`; }'), 1);
  assert.equal(bad('function f(e){ return `<b>${escapeHtml(e.food)}</b>`; }'), 0);
  assert.equal(bad('function f(e){ return `<b class="${e.cls}">x</b>`; }'), 1);
  assert.equal(bad('function f(e){ return `<b>${e.items.length} items, ${Math.round(e.n * 2)}%</b>`; }'), 0);
  assert.equal(bad('function f(e){ el.innerHTML = e.html; }'), 1);
  assert.equal(bad('function f(e){ el.innerHTML = "<i>" + escapeHtml(e.t) + "</i>"; }'), 0);
  assert.equal(bad('function f(e){ el.innerHTML = "<i>" + e.t + "</i>"; }'), 1);
  assert.equal(bad('function f(e){ el.insertAdjacentHTML("beforeend", `<p>${e.t}</p>`); }'), 1);
  // a value passed in from a caller is judged by what every caller passes
  assert.equal(bad('function row(t){ return `<p>${t}</p>`; } function a(e){ return row(e.t); }'), 1);
  assert.equal(bad('function row(t){ return `<p>${t}</p>`; } function a(e){ return row("fixed") + row(escapeHtml(e.t)); }'), 0);
  // the label helpers echo free text ("✏️ <what the person typed>"), so their result is not safe by itself
  const label = 'const L = { a: "A" }; function lab(v){ return L[v] || `✏️ ${v}`; }';
  assert.equal(bad(`${label} function f(e){ return \`<b>\${lab(e.cuisine)}</b>\`; }`), 1);
  assert.equal(bad(`${label} function f(e){ return \`<b>\${escapeHtml(lab(e.cuisine))}</b>\`; }`), 0);
});

test('every escape function a script calls is defined where that script runs', () => {
  // A call to esc() in a script that has no esc() throws and half-draws the page (this happened once in a patch
  // to patterns.js). Each page script that uses an escaper it does not define itself must be loaded on pages that
  // also load a script that defines it.
  const r = scanProject(sources, reviewed);
  const pages = readdirSync(ROOT).filter((f) => f.endsWith('.html')).map((page) => ({
    page,
    scripts: new Set([...readFileSync(new URL(page, ROOT), 'utf8').matchAll(/<script\b[^>]*\bsrc="js\/([^"?]+)/g)].map((m) => m[1])),
  }));
  const problems = [];
  for (const use of r.escaperUses) {
    for (const { page, scripts } of pages) {
      if (!scripts.has(use.file)) continue;
      if (!use.providers.some((p) => scripts.has(p))) problems.push(`${use.file}:${use.line} calls ${use.name}() but ${page} loads no script that defines it`);
    }
  }
  assert.deepEqual([...new Set(problems)], []);
  assert.ok(r.escaperUses.length >= 0);
});

test('the scanner flags an escaper that is not defined', () => {
  const r = scanSource('function f(e){ return `<b>${esc(e.t)}</b>`; }');
  assert.equal(r.escaperUses.length, 1);
  assert.deepEqual(r.escaperUses[0].providers, []);
  assert.equal(scanSource('const esc = escapeHtml; function f(e){ return `<b>${esc(e.t)}</b>`; }').escaperUses.filter((u) => u.name === 'esc').length, 0);
});

test('every page loads the shared escape helper before any other app script', () => {
  const pages = readdirSync(ROOT).filter((f) => f.endsWith('.html'));
  let checked = 0;
  for (const page of pages) {
    const srcs = [...readFileSync(new URL(page, ROOT), 'utf8').matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
    const app = srcs.filter((s) => /^js\//.test(s) && !/^js\/vendor\//.test(s));   // a library has no app code to escape
    if (!app.length) continue;
    checked += 1;
    assert.equal(app[0], 'js/escape.js', `${page} must load js/escape.js before its other scripts (first is ${app[0]})`);
  }
  assert.ok(checked >= 20);
});
