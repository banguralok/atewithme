// The Insights page opens one section at a time and fetches a section only when it is opened (ADMIN_INSIGHTS_DESIGN.md).
// The helpers that decide this are pure, so they are tested here without a page; the markup is checked against the script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const JS = readFileSync(new URL('../js/insights.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../insights.html', import.meta.url), 'utf8');
const ESC = readFileSync(new URL('../js/escape.js', import.meta.url), 'utf8');
const { sectionFromHash, sectionIsFresh, pageArgs, pageHasMore, describeAttention, personRowHtml, INSIGHTS_PAGE_SIZE, INSIGHTS_PAGES,
  topLoggerPreset, topLoggerArgs, topLoggerTiedRanks, topLoggerRowHtml, topLoggerSummary, TOP_LOGGER_SIZES, TOP_LOGGER_HEAD } = vm.runInNewContext(
  `${ESC}\n${JS}\n;({ sectionFromHash, sectionIsFresh, pageArgs, pageHasMore, describeAttention, personRowHtml, INSIGHTS_PAGE_SIZE, INSIGHTS_PAGES,
    topLoggerPreset, topLoggerArgs, topLoggerTiedRanks, topLoggerRowHtml, topLoggerSummary, TOP_LOGGER_SIZES, TOP_LOGGER_HEAD })`,
  { document: { addEventListener() {} }, console }
);
const plain = (v) => JSON.parse(JSON.stringify(v));
const NAMES = ['overview', 'growth', 'people', 'toploggers', 'usage', 'safety', 'accounts', 'audit'];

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


// ---------- the Top loggers report (migration 069) ----------
const utc = (iso) => new Date(`${iso}T12:00:00Z`);

test('the shortcut buttons work out UTC days, the same days the database counts', () => {
  assert.deepEqual(plain(topLoggerPreset('last7', utc('2026-12-16'))), { from: '2026-12-10', to: '2026-12-16' }, 'seven days including today');
  assert.deepEqual(plain(topLoggerPreset('last30', utc('2026-12-16'))), { from: '2026-11-17', to: '2026-12-16' }, 'thirty days including today');
  assert.deepEqual(plain(topLoggerPreset('thismonth', utc('2026-12-16'))), { from: '2026-12-01', to: '2026-12-16' });
  assert.deepEqual(plain(topLoggerPreset('lastmonth', utc('2026-12-16'))), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(plain(topLoggerPreset('lastmonth', utc('2027-01-05'))), { from: '2026-12-01', to: '2026-12-31' }, 'last month across a new year');
  assert.deepEqual(plain(topLoggerPreset('lastmonth', utc('2027-03-10'))), { from: '2027-02-01', to: '2027-02-28' }, 'a short month');
  assert.deepEqual(plain(topLoggerPreset('last7', utc('2027-01-03'))), { from: '2026-12-28', to: '2027-01-03' }, 'a week across a new year');
  assert.deepEqual(plain(topLoggerPreset('all', utc('2026-12-16'))), { from: '', to: '' });
  assert.equal(topLoggerPreset('nonsense', utc('2026-12-16')), null);
  // late in the evening in a western time zone it is already tomorrow in UTC: the shortcut follows UTC
  assert.equal(topLoggerPreset('last7', new Date('2026-12-16T23:30:00Z')).to, '2026-12-16');
  assert.equal(topLoggerPreset('last7', new Date('2026-12-17T00:10:00Z')).to, '2026-12-17');
});

test('the form asks the database for a period, an open end, or the whole history, and refuses nonsense before asking', () => {
  assert.deepEqual(plain(topLoggerArgs('2026-12-01', '2026-12-31', '25')), { args: { p_from: '2026-12-01', p_to: '2026-12-31', p_limit: 25 } });
  assert.deepEqual(plain(topLoggerArgs('', '', '10')), { args: { p_from: null, p_to: null, p_limit: 10 } }, 'both empty is all time');
  assert.deepEqual(plain(topLoggerArgs('2026-12-01', '', 10)), { args: { p_from: '2026-12-01', p_to: null, p_limit: 10 } });
  assert.deepEqual(plain(topLoggerArgs('2026-12-31', '2026-12-31', 10)).args.p_from, '2026-12-31', 'one day is allowed');
  assert.ok(topLoggerArgs('2026-12-31', '2026-12-01', 10).error, 'ends before it starts');
  assert.ok(topLoggerArgs('2026-02-31', '', 10).error, 'a date that rolls over is not a date');
  assert.ok(topLoggerArgs('tomorrow', '', 10).error);
  assert.ok(topLoggerArgs('', '12/31/2026', 10).error);
  assert.equal(topLoggerArgs('', '', '7').args.p_limit, 10, 'a size that is not on the menu becomes 10');
  assert.equal(topLoggerArgs('', '', 'DROP').args.p_limit, 10);
  assert.deepEqual(plain(TOP_LOGGER_SIZES), [10, 25, 50, 100]);
  assert.ok(Math.max(...TOP_LOGGER_SIZES) <= 100, 'never more than the database allows');
});

test('people on the same rank are marked as a tie, and so is the last rank when more people share it than fit', () => {
  const r = (rank, extra) => Object.assign({ rank, tied_beyond_limit: false }, extra);
  assert.deepEqual(plain(topLoggerTiedRanks([r(1), r(2), r(2), r(4)])), [2]);
  assert.deepEqual(plain(topLoggerTiedRanks([r(1), r(2), r(3)])), []);
  assert.deepEqual(plain(topLoggerTiedRanks([r(1), r(2, { tied_beyond_limit: true })])), [2], 'someone with the last rank is not shown');
  assert.deepEqual(plain(topLoggerTiedRanks([r(1), r(2), r(2, { tied_beyond_limit: true })])), [2], 'not listed twice');
  assert.deepEqual(plain(topLoggerTiedRanks([])), []);
});

test('a row of the ranking escapes everything it shows, marks ties and account states, and dashes what is missing', () => {
  const base = { rank: 2, user_id: '11111111-2222-4333-8444-555555555555', name: '<img src=x onerror=alert(1)>', joined_at: '2026-11-02T10:00:00+00:00', account_state: 'deleting',
    entries: 9, active_days: 4, different_dishes: 7, with_photo: 3, first_entry: '2026-12-01', last_entry: '2026-12-15' };
  const row = topLoggerRowHtml(base, [2]);
  assert.ok(!row.includes('<img') && row.includes('&lt;img'), 'the name is escaped');
  assert.ok(row.includes('2 (tie)') && row.includes('>deleting<'));
  assert.ok(row.includes('2026-11-02') && row.includes('<code>11111111-2222-4333-8444-555555555555</code>'));
  assert.equal((row.match(/<td>/g) || []).length, TOP_LOGGER_HEAD.length, 'one cell for each heading');
  const plainRow = topLoggerRowHtml(Object.assign({}, base, { name: null, account_state: 'active', joined_at: null, first_entry: null }), []);
  assert.ok(plainRow.includes('(no name set)') && !plainRow.includes('>active<') && !plainRow.includes('(tie)') && plainRow.includes('—'));
  assert.ok(topLoggerRowHtml(Object.assign({}, base, { account_state: 'paused' }), []).includes('>paused<'));
  const odd = topLoggerRowHtml(Object.assign({}, base, { user_id: '<b>id</b>', rank: '<i>1</i>' }), []);
  assert.ok(!odd.includes('<b>') && !odd.includes('<i>') && odd.includes('&lt;b&gt;'), 'the id and the rank are escaped too');
});

test('the summary says how many people and entries the period holds, in plain words', () => {
  const row = { people_in_range: 12, entries_in_range: 87, tied_beyond_limit: false };
  assert.equal(topLoggerSummary([row], '2026-12-01', '2026-12-31'), '12 people logged 87 entries (2026-12-01 to 2026-12-31, days counted in UTC).');
  assert.ok(topLoggerSummary([row], '', '').includes('all time'));
  assert.ok(topLoggerSummary([row], '2026-12-01', '').includes('2026-12-01 to today'));
  assert.ok(topLoggerSummary([row], '', '2026-12-31').includes('the beginning to 2026-12-31'));
  assert.ok(topLoggerSummary([{ people_in_range: 1, entries_in_range: 1 }], '', '').startsWith('1 person logged 1 entry '));
  assert.ok(topLoggerSummary([Object.assign({}, row, { tied_beyond_limit: true })], '', '').includes('share the last rank'));
  assert.equal(topLoggerSummary([], '', ''), 'Nobody logged a complete entry in this period.');
});

test('the Top loggers tab asks only for the ranking function, with the form fields it reads', () => {
  assert.ok(JS.includes("rpc('admin_top_loggers', asked.args)"));
  for (const id of ['toplog-form', 'toplog-from', 'toplog-to', 'toplog-size', 'toplog-summary', 'toplog-status', 'insights-toploggers']) {
    assert.equal((HTML.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, id);
    assert.ok(JS.includes(`'${id}'`), `the script reads ${id}`);
  }
  const panelOf = (id) => HTML.slice(0, HTML.indexOf(`id="${id}"`)).match(/id="panel-([a-z]+)"/g).pop();
  assert.equal(panelOf('insights-toploggers'), 'id="panel-toploggers"');
  for (const p of ['last7', 'last30', 'thismonth', 'lastmonth', 'all']) assert.ok(HTML.includes(`data-toplog-preset="${p}"`), p);
  assert.ok(HTML.indexOf('id="tab-people"') < HTML.indexOf('id="tab-toploggers"') && HTML.indexOf('id="tab-toploggers"') < HTML.indexOf('id="tab-usage"'), 'the tab sits between People and Usage');
  const MIG = readFileSync(new URL('../supabase/migrations/069_admin_top_loggers.sql', import.meta.url), 'utf8');
  assert.ok(MIG.includes('function public.admin_top_loggers(') && MIG.includes('bb_is_admin()') && MIG.includes("e.status = 'complete'"));
});

test('a refused or failed request does not leave the last ranking on the page beside the error', () => {
  const refused = JS.slice(JS.indexOf('if (asked.error)'), JS.indexOf('const rows = await rpc(\'admin_top_loggers\''));
  assert.ok(refused.includes("topSummary.textContent = ''") && refused.includes("topEl.innerHTML = ''"), 'cleared when the period is refused');
  const failed = JS.slice(JS.indexOf('const showTopLoggers'), JS.indexOf("document.getElementById('toplog-form')"));
  assert.ok(failed.includes("topSummary.textContent = ''") && failed.includes("topEl.innerHTML = ''"), 'cleared when the database call fails');
});
