// What a script can check about accessibility, kept true as pages change (audit 1.4): every form field has a name a screen
// reader can announce, every image says what it is (or says it is decoration), icon-only buttons are named, pages keep their
// language and let people zoom, and links that open a new tab cannot reach back. The look of things (contrast, touch size,
// overflow) is checked on real pages by scripts/screen-sweep.mjs, which needs a browser; this part needs nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
// Scripts are read without their comment lines: a comment that mentions <img> or <input> is not markup.
const read = (p) => { const text = readFileSync(new URL(p, root), 'utf8'); return p.endsWith('.js') ? text.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '') : text; };
const PAGES = readdirSync(root).filter((f) => f.endsWith('.html'));
const SCRIPTS = readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`);
const SOURCES = [...PAGES, ...SCRIPTS];

const tagsOf = (src, name) => [...src.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'g'))].map((m) => ({ attrs: m[1], at: m.index }));
const attr = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(attrs); return m ? m[1] : null; };

function fieldsWithoutName(src) {
  const labelFor = new Set([...src.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
  const bad = [];
  for (const name of ['input', 'textarea', 'select']) {
    for (const { attrs, at } of tagsOf(src, name)) {
      const type = attr(attrs, 'type');
      if (name === 'input' && ['hidden', 'submit', 'button', 'file', 'image', 'reset'].includes(type)) continue;
      if (/aria-label\s*=|aria-labelledby\s*=|\btitle\s*=/.test(attrs)) continue;
      const id = attr(attrs, 'id');
      if (id && labelFor.has(id)) continue;
      const before = src.slice(Math.max(0, at - 400), at);
      if (/<label\b[^>]*>(?:(?!<\/label>)[\s\S])*$/.test(before)) continue;      // inside a label
      bad.push(`${name}${id ? `#${id}` : ''}${attr(attrs, 'placeholder') ? ` (${attr(attrs, 'placeholder').slice(0, 30)})` : ''}`);
    }
  }
  return bad;
}

test('every form field, in a page or built by a script, has a name a screen reader can announce (a placeholder is not a name)', () => {
  const problems = [];
  for (const f of SOURCES) for (const b of fieldsWithoutName(read(f))) problems.push(`${f}: ${b}`);
  assert.deepEqual(problems, []);
});

test('the checker really notices an unnamed field (so the test above cannot pass by being blind)', () => {
  assert.deepEqual(fieldsWithoutName('<input id="a" placeholder="Name">'), ['input#a (Name)']);
  assert.deepEqual(fieldsWithoutName('<input id="a" aria-label="Name">'), []);
  assert.deepEqual(fieldsWithoutName('<label for="a">Name</label><input id="a">'), []);
  assert.deepEqual(fieldsWithoutName('<label>Name <input id="a"></label>'), []);
  assert.deepEqual(fieldsWithoutName('<input type="hidden" id="a"><input type="file" id="b">'), []);
  assert.deepEqual(fieldsWithoutName('<textarea id="t"></textarea><select id="s"></select>'), ['textarea#t', 'select#s']);
});

test('every image says what it shows, or says (alt="") that it is decoration', () => {
  const problems = [];
  for (const f of SOURCES) for (const { attrs } of tagsOf(read(f), 'img')) if (attr(attrs, 'alt') === null && !/\balt\b/.test(attrs) && !/\$\{[^}]*alt/.test(attrs)) problems.push(`${f}: <img ${attrs.trim().slice(0, 60)}>`);
  assert.deepEqual(problems, []);
});

test('buttons and links that hold only an icon are named', () => {
  const problems = [];
  for (const f of SOURCES) {
    const src = read(f);
    for (const m of src.matchAll(/<(button|a)\b([^>]*)>\s*(<(?:span|i|svg|img)\b[^>]*>(?:<\/(?:span|i)>)?|\$\{[^}]*[Ii]con[^}]*\})\s*<\/\1>/g)) {
      if (/aria-label\s*=|aria-labelledby\s*=|\btitle\s*=|aria-hidden\s*=\s*"true"/.test(m[2]) || /alt="[^"]+"/.test(m[3])) continue;
      problems.push(`${f}: <${m[1]}${m[2].slice(0, 60)}> holds only an icon`);
    }
  }
  assert.deepEqual(problems, []);
});

test('every page declares its language and lets people zoom', () => {
  for (const f of PAGES) {
    const html = read(f);
    assert.match(html, /<html lang="en"/, `${f}: no language`);
    const vp = /<meta name="viewport" content="([^"]*)"/.exec(html);
    assert.ok(vp, `${f}: no viewport tag`);
    assert.doesNotMatch(vp[1], /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/, `${f}: zooming is switched off`);
    assert.match(html, /<title>[^<]{3,}<\/title>/, `${f}: no page title`);
  }
});

test('links that open a new tab cannot reach back into this one', () => {
  const problems = [];
  for (const f of SOURCES) for (const { attrs } of tagsOf(read(f), 'a')) if (/target\s*=\s*"_blank"/.test(attrs) && !/rel\s*=\s*"[^"]*(noopener|noreferrer)/.test(attrs)) problems.push(`${f}: ${attrs.trim().slice(0, 70)}`);
  assert.deepEqual(problems, []);
});

test('nothing forces a tab order of its own, and no control is hidden from screen readers while still reachable', () => {
  for (const f of SOURCES) {
    const src = read(f);
    for (const { attrs } of [...tagsOf(src, 'a'), ...tagsOf(src, 'button'), ...tagsOf(src, 'input'), ...tagsOf(src, 'div'), ...tagsOf(src, 'span')]) {
      const t = attr(attrs, 'tabindex');
      if (t !== null && /^\d+$/.test(t)) assert.equal(Number(t) > 0, false, `${f}: a positive tabindex (${attrs.trim().slice(0, 60)})`);
    }
    for (const { attrs } of [...tagsOf(src, 'a'), ...tagsOf(src, 'button')]) {
      if (/aria-hidden\s*=\s*"true"/.test(attrs)) assert.match(attrs, /tabindex\s*=\s*"-1"/, `${f}: hidden from screen readers but still tabbable: ${attrs.trim().slice(0, 70)}`);
    }
  }
});

test('where a heading is built a level lower than its place in the outline, it says which level it is', () => {
  assert.match(read('js/trip-view.js'), /<h3 aria-level="2">\$\{escapeHtml\(title\)\}<\/h3>/);
  assert.equal([...read('js/graph-view.js').matchAll(/<h4>/g)].length, 0, 'the graph panel\'s h4 headings carry aria-level="3"');
  assert.ok([...read('js/graph-view.js').matchAll(/<h4 aria-level="3">/g)].length >= 6);
});

test('every page has exactly one top-level heading; a second card on the same page is a level-2 heading', () => {
  for (const f of PAGES) {
    const html = read(f);
    if (/Legacy redirect stub/.test(html)) continue;                       // a page that only forwards somewhere else
    const tops = [...html.matchAll(/<h1\b([^>]*)>/g)].filter((m) => !/aria-level\s*=\s*"([2-6])"/.test(m[1]));
    if (f === 'entry-view.html') { assert.equal(tops.length, 0); assert.match(read('js/entry-view.js'), /<h1\b/, 'the entry page draws its own h1'); continue; }
    assert.equal(tops.length, 1, `${f}: ${tops.length} top-level headings`);
  }
  assert.match(read('dedupe.html'), /<h1 aria-level="2">🧑 Clean Up People<\/h1>/);
});

test('small links and quiet buttons get a 44px touch area without moving anything', () => {
  const css = read('css/style.css');
  assert.match(css, /\.back-link, \.wizard-link-start, \.toggle-link, \.rec-source \{ position: relative; \}/);
  assert.match(css, /\.back-link::after, \.wizard-link-start::after, \.toggle-link::after, \.rec-source::after \{ content: ''; position: absolute; inset: -12px -8px; \}/);
});
