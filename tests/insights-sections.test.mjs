// The Insights page opens one section at a time and fetches a section only when it is opened (ADMIN_INSIGHTS_DESIGN.md).
// The helpers that decide this are pure, so they are tested here without a page; the markup is checked against the script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const JS = readFileSync(new URL('../js/insights.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../insights.html', import.meta.url), 'utf8');
const { sectionFromHash, sectionIsFresh, pageSlice, INSIGHTS_PAGE_SIZE } = vm.runInNewContext(
  `${JS}\n;({ sectionFromHash, sectionIsFresh, pageSlice, INSIGHTS_PAGE_SIZE })`,
  { document: { addEventListener() {} }, console }
);
const plain = (v) => JSON.parse(JSON.stringify(v));
const NAMES = ['overview', 'growth', 'people', 'usage', 'safety', 'accounts', 'audit'];

test('the address picks the section; anything unknown opens the first one', () => {
  assert.equal(sectionFromHash('#people', NAMES), 'people');
  assert.equal(sectionFromHash('people', NAMES), 'people');
  assert.equal(sectionFromHash('', NAMES), 'overview');
  assert.equal(sectionFromHash('#nope', NAMES), 'overview');
  assert.equal(sectionFromHash('#__proto__', NAMES), 'overview');
  assert.equal(sectionFromHash(undefined, NAMES), 'overview');
});

test('a section opened again within a minute is not fetched again; a missing or future time always is', () => {
  assert.equal(sectionIsFresh(1000, 1000 + 59999), true);
  assert.equal(sectionIsFresh(1000, 1000 + 60000), false);
  assert.equal(sectionIsFresh(undefined, 5), false);
  assert.equal(sectionIsFresh(null, 5), false);
  assert.equal(sectionIsFresh(5000, 4000), false, 'a clock that went backwards fetches again');
});

test('lists are shown 25 at a time and "Show more" never repeats or skips a row', () => {
  assert.equal(INSIGHTS_PAGE_SIZE, 25);
  const rows = Array.from({ length: 60 }, (_, i) => i);
  let p = pageSlice(rows, 0);
  assert.deepEqual([p.visible.length, p.shown, p.left], [25, 25, 35]);
  p = pageSlice(rows, p.shown);
  assert.deepEqual([p.visible.length, p.shown, p.left], [50, 50, 10]);
  p = pageSlice(rows, p.shown);
  assert.deepEqual([p.visible.length, p.shown, p.left], [60, 60, 0]);
  assert.deepEqual(plain(p.visible), rows, 'all rows once, in order');
  assert.deepEqual(plain(pageSlice([], 0)), { visible: [], shown: 0, left: 0 });
  assert.equal(pageSlice(rows.slice(0, 3), 0).left, 0, 'a short list has no button');
});

test('every section in the script has a tab and a panel, and nothing is fetched before a section is opened', () => {
  for (const name of NAMES) {
    assert.ok(HTML.includes(`id="tab-${name}"`), `tab for ${name}`);
    assert.ok(HTML.includes(`id="panel-${name}"`), `panel for ${name}`);
    assert.ok(new RegExp(`\\b${name}: \\[`).test(JS), `the script knows ${name}`);
  }
  // the old up-front fetch of everything at once is gone: no rpc call sits outside a loader function
  assert.ok(!/Promise\.all\(\[\s*rpc\('admin_overview'\)/.test(JS), 'no all-at-once fetch of the six reports');
  const before = JS.slice(JS.indexOf("document.addEventListener('atewithme:ready'"), JS.indexOf('async function loadOverview'));
  assert.ok(!/rpc\('admin_/.test(before), 'nothing is fetched before the sections are defined');
});

test('every panel starts hidden and names its tab; every tab starts unselected', () => {
  const panels = HTML.match(/<div class="insights-panel"[^>]*>/g) || [];
  assert.equal(panels.length, NAMES.length);
  for (const tag of panels) {
    assert.ok(/\bhidden\b/.test(tag), tag);
    assert.ok(/role="tabpanel"/.test(tag) && /aria-labelledby="tab-/.test(tag), tag);
  }
  assert.equal((HTML.match(/aria-selected="false"/g) || []).length, NAMES.length);
});

test('all the old reports are still on the page, each inside exactly one panel', () => {
  for (const id of ['insights-overview', 'insights-retention', 'insights-funnel', 'insights-sharing', 'insights-roles', 'insights-people',
    'insights-weekly', 'insights-pages', 'deletions-results', 'insights-reports', 'insights-abuse', 'insights-audit']) {
    assert.equal((HTML.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
  }
  const panelOf = (id) => HTML.slice(0, HTML.indexOf(`id="${id}"`)).match(/id="panel-([a-z]+)"/g).pop();
  assert.equal(panelOf('insights-weekly'), 'id="panel-growth"');
  assert.equal(panelOf('insights-pages'), 'id="panel-usage"');
  assert.equal(panelOf('insights-reports'), 'id="panel-safety"');
  assert.equal(panelOf('insights-audit'), 'id="panel-audit"');
});
