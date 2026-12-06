// The Insights page opens one section at a time and fetches a section only when it is opened (ADMIN_INSIGHTS_DESIGN.md).
// The helpers that decide this are pure, so they are tested here without a page; the markup is checked against the script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const JS = readFileSync(new URL('../js/insights.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../insights.html', import.meta.url), 'utf8');
const ESC = readFileSync(new URL('../js/escape.js', import.meta.url), 'utf8');
const { sectionFromHash, sectionIsFresh, pageArgs, pageHasMore, describeAttention, personRowHtml, INSIGHTS_PAGE_SIZE, INSIGHTS_PAGES } = vm.runInNewContext(
  `${ESC}\n${JS}\n;({ sectionFromHash, sectionIsFresh, pageArgs, pageHasMore, describeAttention, personRowHtml, INSIGHTS_PAGE_SIZE, INSIGHTS_PAGES })`,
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

test('the long lists are read 25 rows at a time, each page asking for the rows after the last one shown', () => {
  assert.equal(INSIGHTS_PAGE_SIZE, 25);
  assert.deepEqual(plain(pageArgs('people', null)), { p_limit: 25 }, 'the first page has no cursor');
  const person = { user_id: 'u-1', joined_at: '2026-12-06T20:24:30.226523+00:00' };
  assert.deepEqual(plain(pageArgs('people', person, { p_q: 'pri' })), { p_q: 'pri', p_after_created: '2026-12-06T20:24:30.226523+00:00', p_after_id: 'u-1', p_limit: 25 },
    'the cursor is handed back exactly as the database gave it (microseconds and all), with the search kept');
  assert.deepEqual(plain(pageArgs('audit', { id: 7, at: '2026-12-06T20:24:30.1+00:00' })), { p_after_at: '2026-12-06T20:24:30.1+00:00', p_after_id: 7, p_limit: 25 });
  const open = { id: 'r-1', status: 'open', created_at: '2026-12-06T20:24:30.5+00:00' };
  assert.deepEqual(plain(pageArgs('reports', open)), { p_after_open: true, p_after_at: '2026-12-06T20:24:30.5+00:00', p_after_id: 'r-1', p_limit: 25 });
  assert.equal(pageArgs('reports', { id: 'r-2', status: 'dismissed', created_at: 'x' }).p_after_open, false, 'a closed report is after every open one');
  // a page is asked for by the function whose name the script and the migration share
  assert.deepEqual(Object.values(INSIGHTS_PAGES).map((p) => p.fn).sort(), ['admin_audit_page', 'admin_people_page', 'admin_reports_page']);
  const MIG = readFileSync(new URL('../supabase/migrations/064_admin_insights_paging.sql', import.meta.url), 'utf8');
  for (const p of Object.values(INSIGHTS_PAGES)) assert.ok(MIG.includes(`function public.${p.fn}(`), p.fn);
});

test('"Show more" appears only when the last row of a page says there is more', () => {
  assert.equal(pageHasMore([{ has_more: false }, { has_more: true }]), true);
  assert.equal(pageHasMore([{ has_more: true }, { has_more: false }]), false);
  assert.equal(pageHasMore([]), false);
  assert.equal(pageHasMore(null), false);
  assert.equal(pageHasMore([{}]), false, 'a row that does not say is not a yes');
});

test('the Overview lists only what needs a look, with the section to open', () => {
  assert.deepEqual(plain(describeAttention({ open_reports: 0, abuse_signals: '0', deletions_due: 0, deletions_counting_down: 0 })), []);
  assert.deepEqual(plain(describeAttention({})), []);
  const got = plain(describeAttention({ open_reports: 3, abuse_signals: 1, deletions_due: 0, deletions_counting_down: 20 }));
  assert.deepEqual(got.map((g) => [g.count, g.href]), [[3, '#safety'], [1, '#safety'], [20, '#accounts']]);
  assert.equal(got[0].label, 'open reports');
  assert.equal(got[1].label, 'sign of abuse right now');
});

test('a person row escapes the name, and shows the admin and account-state badges', () => {
  const row = personRowHtml({ name: '<img src=x onerror=alert(1)>', joined_at: '2026-12-06T20:24:30+00:00', is_admin: false, account_state: 'deleting', entries: 3,
    first_entry: '2026-11-26', last_entry: '2026-12-03', days_opened: 4, days_opened_without_logging: 2, pct_pure_remember: 50, last_seen: '2026-12-03' });
  assert.ok(!row.includes('<img'), 'the name is escaped');
  assert.ok(row.includes('&lt;img'));
  assert.ok(row.includes('>deleting<') && !row.includes('>admin<'));
  assert.ok(row.includes('2026-12-06') && row.includes('50%'));
  const bare = personRowHtml({ name: null, joined_at: null, is_admin: true, account_state: 'active', entries: 0, first_entry: null, last_entry: null, days_opened: 0, days_opened_without_logging: 0, pct_pure_remember: null, last_seen: null });
  assert.ok(bare.includes('(no name set)') && bare.includes('>admin<') && !bare.includes('>active<'));
  assert.ok(bare.includes('—'), 'missing values are dashes');
});

test('the page no longer downloads a whole list: no call to the unbounded functions, and every list asks for a page', () => {
  for (const old of ["rpc('admin_people')", "rpc('admin_list_roles')", "rpc('admin_weekly')", "admin_list_audit_log", "listReports"]) {
    assert.ok(!JS.includes(old), `${old} is gone from the Insights script`);
  }
  assert.ok(JS.includes("rpc('admin_weekly_recent'") && JS.includes("rpc('admin_attention_counts')"));
  assert.ok(/pageArgs\(kind, last/.test(JS), 'the pager sends the cursor of the last row');
  assert.ok(HTML.includes('id="people-search-form"') && HTML.includes('id="weekly-more"') && HTML.includes('id="insights-attention"'));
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
  for (const id of ['insights-overview', 'insights-retention', 'insights-funnel', 'insights-sharing', 'insights-people', 'insights-attention',
    'insights-weekly', 'insights-pages', 'deletions-results', 'insights-reports', 'insights-abuse', 'insights-audit']) {
    assert.equal((HTML.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
  }
  const panelOf = (id) => HTML.slice(0, HTML.indexOf(`id="${id}"`)).match(/id="panel-([a-z]+)"/g).pop();
  assert.equal(panelOf('insights-weekly'), 'id="panel-growth"');
  assert.equal(panelOf('insights-pages'), 'id="panel-usage"');
  assert.equal(panelOf('insights-reports'), 'id="panel-safety"');
  assert.equal(panelOf('insights-audit'), 'id="panel-audit"');
});
