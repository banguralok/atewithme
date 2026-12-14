// The trip page: its meals, and the "Add entries" picker. A long journal means hundreds of
// meals to pick from, so the picker must scroll on its own, be searchable, and keep the meal
// you just added in view. These tests run the real js/trip-view.js against a fake page.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fakePage } from './helpers/fake-dom.mjs';

// TRIP_VIEW_JS points the tests at another copy of the script (to check that they fail on a broken or old one).
const ESCAPE = readFileSync(new URL('../js/escape.js', import.meta.url), 'utf8');   // the page scripts rely on the shared escape helper
const SCRIPT = ESCAPE + '\n' + readFileSync(process.env.TRIP_VIEW_JS || new URL('../js/trip-view.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../trip-view.html', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../css/style.css', import.meta.url), 'utf8');
const TRIP = 'trip-1';

function meal(i, over = {}) {
  return { id: `e${String(i).padStart(4, '0')}`, ownerId: 'me', status: 'complete', food: `Dish ${i}`, placeName: `Place ${i % 7}`, ateOn: '2026-03-01', rating: 3, tripId: null, photos: [], videos: [], ...over };
}

async function openTripPage({ inTrip = [], others = 600 } = {}) {
  const page = fakePage();
  page.el('add-entries-wrap').style.display = 'none';   // trip-view.html ships the picker hidden
  const data = [
    ...inTrip.map((o, i) => meal(i, { tripId: TRIP, ...o })),
    ...Array.from({ length: others }, (_, i) => meal(1000 + i)),
  ];
  const calls = { assign: [], attachCovers: 0, scrollBy: [] };
  const storage = {
    getCurrentUserId: async () => 'me',
    getTrip: async () => ({ id: TRIP, name: 'Test trip' }),
    listEntries: async () => data.map((e) => ({ ...e, photos: e.photos.map((p) => ({ ...p })) })),
    attachCovers: async (list) => { calls.attachCovers += 1; return list; },
    assignEntryToTrip: async (id, tripId) => { calls.assign.push([id, tripId]); data.find((e) => e.id === id).tripId = tripId; if (page.onAssign) page.onAssign(); return true; },
    deleteTrip: async () => {},
  };
  const context = vm.createContext({
    document: page.document,
    window: { location: { href: '', search: `?id=${TRIP}` }, scrollBy: (x, y) => calls.scrollBy.push([x, y]) },
    URLSearchParams, setTimeout, console,
    AteWithMeStorage: storage,
    AteWithMeShare: { shareTrip: async () => {} },
    AteWithMeIcons: { svg: () => '<svg></svg>' },
    ratingStarsLabel: (n) => '★'.repeat(n),
    formatDateLabel: (d) => String(d),
  });
  vm.runInContext(SCRIPT, context);
  assert.equal(page.ready.length, 1, 'the page script waits for the app to be ready');
  await page.ready[0]();
  return { page, data, calls, list: page.el('trip-entries-list'), just: page.el('trip-just-added'), justList: page.el('trip-just-added-list'), picker: page.el('add-entries-list'), search: page.el('add-entries-search'), count: page.el('add-entries-count'), toggle: page.el('add-entries-toggle'), wrap: page.el('add-entries-wrap') };
}

const chips = (picker) => [...picker.innerHTML.matchAll(/data-add="([^"]*)"/g)].map((m) => m[1]);
const cards = (list) => [...list.innerHTML.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]);

test('the page runs and draws the trip\'s own meals', async () => {
  const t = await openTripPage({ inTrip: [{}, {}, {}] });
  assert.deepEqual(cards(t.list), ['Dish 0', 'Dish 1', 'Dish 2']);
  assert.ok(t.calls.attachCovers >= 1, 'covers of the trip\'s meals are linked before drawing');
});

test('the picker holds at most 200 meals at a time and says how many there are', async () => {
  const t = await openTripPage({ others: 600 });
  await t.toggle.click();
  assert.equal(chips(t.picker).length, 200);
  assert.match(t.count.textContent, /Showing the 200 most recent of 600 meals not in a trip yet\. Search to find an older one\./);
  assert.equal(t.search.hidden, false, 'the search box is there');
});

test('a short list is shown whole, with its count', async () => {
  const t = await openTripPage({ others: 12 });
  await t.toggle.click();
  assert.equal(chips(t.picker).length, 12);
  assert.match(t.count.textContent, /^12 meals not in a trip yet\. Tap one to add it\.$/);
});

test('searching narrows the list by dish or place, and says so when nothing matches', async () => {
  const t = await openTripPage({ others: 600 });
  await t.toggle.click();
  t.search.value = 'dish 1234';
  await t.search.fire('input');
  assert.deepEqual(chips(t.picker), ['e1234']);
  assert.match(t.count.textContent, /1 of 600 meals match "dish 1234"\./);
  t.search.value = 'place 3';
  await t.search.fire('input');
  assert.ok(chips(t.picker).length > 0 && chips(t.picker).length <= 200);
  t.search.value = 'no such meal';
  await t.search.fire('input');
  assert.equal(chips(t.picker).length, 0);
  assert.match(t.picker.innerHTML, /No meals match that search\./);
  t.search.value = '';
  await t.search.fire('input');
  assert.equal(chips(t.picker).length, 200);
});

test('adding a meal shows it in a "Just added" box right above the picker, and keeps the picker where it was', async () => {
  const t = await openTripPage({ inTrip: [{}, {}], others: 600 });
  await t.toggle.click();
  assert.equal(t.just.hidden, true, 'nothing added yet, so no box');
  t.picker.scrollTop = 400;
  const [, , , fourth] = t.picker.found['[data-add]'];   // the buttons the page itself wired up
  const addedId = fourth.dataset.add;
  await fourth.click();
  assert.deepEqual(t.calls.assign.at(-1), [addedId, TRIP]);
  assert.equal(t.just.hidden, false);
  assert.deepEqual(cards(t.justList), [`Dish ${Number(addedId.slice(1))}`], 'the new meal is in the box above the picker');
  assert.deepEqual(cards(t.list), ['Dish 0', 'Dish 1'], 'the trip\'s own list is as it was, not shuffled');
  assert.equal(t.picker.scrollTop, 400, 'the picker keeps its place');
  assert.ok(!chips(t.picker).includes(addedId), 'and it is gone from the picker');
  assert.match(t.count.textContent, /599|Showing the 200 most recent of 599/);
});

test('meals added one after another stack in the box, newest nearest the picker', async () => {
  const t = await openTripPage({ inTrip: [{}], others: 50 });
  await t.toggle.click();
  const first = t.picker.found['[data-add]'][0].dataset.add;
  await t.picker.found['[data-add]'][0].click();
  const second = t.picker.found['[data-add]'][0].dataset.add;
  await t.picker.found['[data-add]'][0].click();
  assert.deepEqual(cards(t.justList), [`Dish ${Number(first.slice(1))}`, `Dish ${Number(second.slice(1))}`]);
  assert.deepEqual(cards(t.list), ['Dish 0']);
});

test('the picker is held still: the page scrolls by exactly how far the new card pushed it down', async () => {
  const t = await openTripPage({ inTrip: [{}, {}], others: 30 });
  await t.toggle.click();
  t.wrap.top = 300;
  t.page.onAssign = () => { t.wrap.top += 142; };   // the card that is about to appear is 142px tall
  await t.picker.found['[data-add]'][0].click();
  assert.deepEqual(t.calls.scrollBy, [[0, 142]]);
});

test('removing a meal from the trip puts it back in the picker', async () => {
  const t = await openTripPage({ inTrip: [{}, {}], others: 20 });
  await t.toggle.click();
  assert.equal(chips(t.picker).length, 20);
  const [first] = t.list.found['[data-remove]'];
  await first.click();
  assert.equal(cards(t.list).length, 1);
  assert.equal(chips(t.picker).length, 21, 'it can be added again without closing the picker');
});

test('with nothing left to add the picker says so and hides the search', async () => {
  const t = await openTripPage({ inTrip: [{}], others: 0 });
  await t.toggle.click();
  assert.equal(t.search.hidden, true);
  assert.equal(chips(t.picker).length, 0);
  assert.equal(t.page.el('add-entries-empty').style.display, 'block');
});

test('the page ships the pieces the script needs, and a box that scrolls on its own', () => {
  assert.match(HTML, /id="add-entries-search"/);
  assert.match(HTML, /id="add-entries-count"/);
  assert.match(HTML, /id="add-entries-list"[^>]*class="[^"]*add-entries-scroll|class="[^"]*add-entries-scroll[^"]*"[^>]*id="add-entries-list"/);
  const rule = /\.add-entries-scroll\s*\{([^}]*)\}/.exec(CSS);
  assert.ok(rule, 'the stylesheet styles the box');
  assert.match(rule[1], /max-block-size:\s*min\(38vh,\s*300px\)/);
  assert.match(rule[1], /overflow-y:\s*auto/);
  assert.match(CSS, /\.add-entries-scroll::-webkit-scrollbar\s*\{/, 'its scrollbar is always visible');
});

test('the trip\'s meals are above the "Add entries" picker on the page', () => {
  const at = (id) => HTML.indexOf(`id="${id}"`);
  assert.ok(at('trip-photo-nudge') > 0 && at('trip-entries-list') > 0 && at('add-entries-wrap') > 0);
  assert.ok(at('trip-photo-nudge') < at('trip-entries-list'), 'the note comes first');
  assert.ok(at('trip-entries-list') < at('add-entries-wrap'), 'then the trip\'s meals');
  assert.ok(at('trip-empty') < at('add-entries-wrap'), 'and the empty state is also above the picker');
  assert.ok(at('trip-entries-list') < at('trip-just-added') && at('trip-just-added') < at('add-entries-wrap'), 'the "Just added" box is between the trip\'s meals and the picker');
});

test('opening the picker brings it into view (it now sits below the trip\'s meals); closing it does not', async () => {
  const t = await openTripPage({ inTrip: Array.from({ length: 12 }, () => ({})), others: 30 });
  await t.toggle.click();
  assert.equal(t.wrap.scrolledIntoView, 1);
  assert.equal(t.wrap.lastScrollOpts.block, 'nearest');
  await t.toggle.click();                       // close
  assert.equal(t.wrap.style.display, 'none');
  assert.equal(t.wrap.scrolledIntoView, 1, 'closing it does not scroll');
});
