// The food graph keeps each meal as a joining node, the way a graph database (Neo4j) would: a meal ties together who was there, the
// dish, the place and the occasion. Without it, "Dal Makhani" linked to Mehfil, EROS, Yash and Pankaj cannot say which place went
// with which person. The owner's own example (2026-12-12) is the fixture: Dal Makhani with Yash at Mehfil for a birthday, and with
// Pankaj at EROS at an office party. Meals are not drawn as nodes by default (that would be a hairball); the view expands them for
// the thing you tap. Occasion is a node type of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const GRAPH_JS = read('js/graph.js');
const VIEW_JS = read('js/graph-view.js');

function loadGraph() {
  const ctx = vm.createContext({
    Map, Set, Date, Math, Number, String, Object, Array, JSON, RegExp,
    reasonLabel: (v) => (v ? ({ birthday: '🎂 Birthday', anniversary: '💍 Anniversary', everyday: '🍽️ Everyday Meal' }[v] || `✏️ ${v}`) : ''),
  });
  vm.runInContext(`${GRAPH_JS}\nthis.G = AteWithMeGraph;`, ctx);
  return ctx.G;
}
const G = loadGraph();
const plain = (v) => JSON.parse(JSON.stringify(v));

let n = 0;
const entry = (o) => ({ id: `e${++n}`, status: 'complete', ownerId: 'me', rating: 4, createdAt: '2026-03-01T10:00:00Z', ...o });
const ME = { meId: 'me', meName: 'Alok', names: new Map(), outShares: new Map(), now: new Date('2026-12-12T12:00:00') };

const entries = () => [
  entry({ id: 'm1', food: 'Dal Makhani', placeName: 'Mehfil', companionNames: 'Yash', reason: 'birthday', ateOn: '2026-03-10' }),
  entry({ id: 'm2', food: 'Dal makhani', placeName: 'EROS', companionNames: 'Pankaj', reason: 'Office party', ateOn: '2026-04-02' }),
  entry({ id: 'm3', food: 'Pizza', placeName: 'Dominos', companionNames: 'Pankaj', ateOn: '2026-05-01' }),
  entry({ id: 'm4', food: 'Biryani', companionNames: 'Yash', ateOn: '2026-02-01' }),
  entry({ id: 'm5', food: 'Dosa', companionNames: 'Pankaj', reason: 'everyday', ateOn: '2026-02-20' }),
];
const labelsOf = (meal) => plain(meal.items.map((i) => i.label));

test('occasion is a kind of thing in the graph: birthdays and typed occasions, but not "everyday meal"', () => {
  assert.ok(G.TYPES.includes('occasion'));
  assert.equal(G.TYPE_LABEL.occasion, 'Occasion');
  assert.equal(G.TYPE_PLURAL.occasion, 'Occasions');
  const M = G.build(entries(), ME);
  const occ = [...M.reg.values()].filter((x) => x.type === 'occasion').map((x) => x.label).sort();
  assert.deepEqual(occ, ['Birthday', 'Office party'], 'the emoji is stripped, a typed occasion keeps its words, "everyday" is not an occasion');
  assert.equal(M.totals.occasions, 2);
});

test('the Yash and Pankaj example: from Dal Makhani you reach exactly two meals, each with its own person, place and occasion', () => {
  const M = G.build(entries(), ME);
  const dal = [...M.reg.values()].find((x) => x.type === 'dish' && /dal makhani/i.test(x.label));
  assert.equal(dal.count, 2, 'one dish node, two meals');
  const meals = G.mealsFor(M, dal.id);
  assert.equal(meals.length, 2);
  // newest first: the EROS meal (April) before the Mehfil meal (March)
  assert.deepEqual(labelsOf(meals[0]).sort(), ['Dal makhani', 'EROS', 'Office party', 'Pankaj'].sort());
  assert.deepEqual(labelsOf(meals[1]).sort(), ['Birthday', 'Dal Makhani', 'Mehfil', 'Yash'].sort());
  // and never mixed: Yash is not tied to EROS, Pankaj not to Mehfil
  assert.ok(!labelsOf(meals[0]).includes('Yash') && !labelsOf(meals[0]).includes('Mehfil'));
  assert.ok(!labelsOf(meals[1]).includes('Pankaj') && !labelsOf(meals[1]).includes('EROS'));
});

test('each link in a meal has a name, like a typed relationship: with, of, at, for', () => {
  const M = G.build(entries(), ME);
  const [first] = G.mealsFor(M, [...M.reg.values()].find((x) => x.label === 'EROS').id);
  const rel = Object.fromEntries(first.items.map((i) => [i.label, i.rel]));
  assert.equal(rel.Pankaj, 'with');
  assert.equal(rel['Dal makhani'], 'of');
  assert.equal(rel.EROS, 'at');
  assert.equal(rel['Office party'], 'for');
});

test('from a person you reach only their meals, newest first, with the date', () => {
  const M = G.build(entries(), ME);
  const pankaj = [...M.reg.values()].find((x) => x.label === 'Pankaj');
  const meals = G.mealsFor(M, pankaj.id);
  assert.deepEqual(plain(meals.map((m) => m.id)), ['m3', 'm2', 'm5']);
  assert.equal(meals[0].date, '2026-05-01');
  assert.equal(G.mealsFor(M, pankaj.id, 2).length, 2, 'a limit is honoured');
  assert.deepEqual(plain(G.mealsFor(M, 'you')), [], 'You is in every meal, so nothing is expanded for You');
  assert.deepEqual(plain(G.mealsFor(M, 'd:nothing')), []);
});

test('meals are kept out of the counts: no meal nodes, and the levels and "new" counts are the same as before', () => {
  const M = G.build(entries(), ME);
  assert.ok(M.nodes.every((x) => x.type !== 'meal'), 'a meal is not a drawn node');
  assert.ok([...M.reg.values()].every((x) => x.type !== 'meal'));
  assert.equal(M.totals.entries, 5);
  const withoutOccasions = G.build(entries().map((e) => ({ ...e, reason: null })), ME);
  assert.equal(M.level.name, withoutOccasions.level.name, 'occasions do not move a level');
  assert.equal(M.level.progress, withoutOccasions.level.progress);
  assert.equal(M.totals.people, withoutOccasions.totals.people);
  assert.equal(M.totals.dishes, withoutOccasions.totals.dishes);
});

test('occasions are capped like everything else: a journal of many typed occasions does not fill the picture', () => {
  const many = Array.from({ length: 20 }, (_, i) => entry({ food: `Dish ${i}`, reason: `Occasion number ${i}`, ateOn: '2026-06-01' }));
  assert.equal(G.build(many, ME).nodes.filter((x) => x.type === 'occasion').length, 6);
  assert.equal(G.build(many, { ...ME, compact: true }).nodes.filter((x) => x.type === 'occasion').length, 3);
});

test("someone else's shared meal brings only its owner, never invented company, and a meal knows whose it is", () => {
  const names = new Map([['u2', { name: 'Zed', avatar: null }]]);
  const shared = entry({ id: 's1', ownerId: 'u2', food: 'Ramen', placeName: 'Ichiban', companionNames: 'Someone Else', reason: 'anniversary', ateOn: '2026-07-01' });
  const M = G.build([...entries(), shared], { ...ME, names });
  const meal = G.mealsFor(M, [...M.reg.values()].find((x) => x.label === 'Ramen').id)[0];
  assert.ok(!labelsOf(meal).includes('Someone Else'));
  assert.equal(meal.items.find((i) => i.label === 'Zed').rel, 'shared by');
  assert.equal(meal.mine, false);
  assert.ok(labelsOf(meal).includes('Anniversary'));
});

test('describe() lists the meals of a thing, each with its people, place and occasion, and does not break for the new kind', () => {
  const M = G.build(entries(), ME);
  const dal = [...M.reg.values()].find((x) => x.type === 'dish' && /dal makhani/i.test(x.label));
  const d = G.describe(M, dal.id);
  assert.equal(d.meals.length, 2);
  assert.equal(d.meals[0].title, 'Dal makhani');
  assert.ok(d.meals[0].items.some((i) => i.label === 'EROS' && i.rel === 'at'));
  const birthday = [...M.reg.values()].find((x) => x.type === 'occasion' && x.label === 'Birthday');
  const o = G.describe(M, birthday.id);
  assert.equal(o.sub, 'Occasion');
  assert.equal(o.meals.length, 1);
  assert.ok(o.sections.some((s) => s.items.some((i) => i.label === 'Mehfil')), 'the places behind an occasion');
  assert.ok(o.sections.some((s) => s.items.some((i) => i.label === 'Yash')), 'and who was there');
});

// ---------- the drawn graph (feedback 2026-12-12: cramped, tap hides the graph, meals should join person, dish, place, occasion) ----------
const CSS = read('css/style.css');
const STATS = read('stats.html');
const ENTRIES = read('entries.html');

test('Occasion is a kind of thing in the picture: colour, icon, resting place, switch and count', () => {
  assert.match(VIEW_JS, /TYPE_ICON = \{[^}]*occasion: 'calendar'/);
  assert.match(VIEW_JS, /ANCHOR = \{[^}]*occasion: \[/);
  assert.match(VIEW_JS, /layers: \{[^}]*occasion: true/);
  assert.match(VIEW_JS, /\['person', 'place', 'dish', 'cuisine', 'taste', 'occasion', 'you'\]\.map/, 'a glow gradient per kind');
  assert.match(VIEW_JS, /occasion: M\.totals\.occasions/, 'the switch shows how many there are');
  assert.match(CSS, /--kg-occasion: light-dark\(/);
  assert.match(CSS, /\.kg-t-occasion \{ --c: var\(--kg-occasion\); \}/);
});

test('the picture can be wider than the box and slides sideways, instead of squeezing every thing into one view', () => {
  assert.match(VIEW_JS, /function sizeWorld\(M\)/);
  assert.match(VIEW_JS, /S\.vw >= 820 \? 8000 : 11000/, 'a roomy desktop box keeps its picture; a phone gets room per thing');
  assert.match(VIEW_JS, /clamp\(\(M\.nodes\.length \* per\) \/ \(S\.vw \* S\.vh\), 1, 2\.4\)/);
  assert.match(VIEW_JS, /const homeX = \(\) => \(S\.vw - S\.W\) \/ 2;/, 'it starts centred on You');
  assert.match(VIEW_JS, /S\.z = \{ k: 1, x: homeX\(\), y: 0 \};/);
  assert.match(VIEW_JS, /svg\.setAttribute\('viewBox', `0 0 \$\{S\.vw\} \$\{S\.vh\}`\)/, 'the svg is the size of the box, not of the picture');
  assert.match(VIEW_JS, /compact: S\.vw < 560/);
  assert.match(VIEW_JS, /if \(pts\.length === 1 && canPan\(\)\)/, 'one finger slides it even when not zoomed in');
  assert.doesNotMatch(VIEW_JS, /pts\.length === 1 && S\.z\.k > 1/);
  assert.match(CSS, /\.kg-stage\.can-slide #kg-svg \{ cursor: grab; \}/);
  assert.doesNotMatch(CSS.slice(CSS.indexOf('#kg-svg {'), CSS.indexOf('#kg-svg {') + 200), /touch-action: none/, 'up and down still scrolls the page past the graph');
});

test('a tap still lands on its node: the pointer is captured only once the finger has really dragged', () => {
  assert.match(VIEW_JS, /if \(Math\.hypot\(dx, dy\) < 6\) return;/);
  assert.match(VIEW_JS, /gesture\.moved = true;\s*try \{ svg\.setPointerCapture/);
  const down = VIEW_JS.slice(VIEW_JS.indexOf("svg.addEventListener('pointerdown', (ev) => {\n      touches.set"));
  assert.doesNotMatch(down.slice(0, down.indexOf("svg.addEventListener('pointermove'")), /gesture\.mode === 'pan'[\s\S]*setPointerCapture/);
});

test('tapping a thing never hides it: the sheet is shorter and the picture is lifted so the thing (and its meals) sit above the sheet', () => {
  assert.doesNotMatch(VIEW_JS, /world\.style\.transform/, 'the old nudge ignored the zoom and could leave the node under the sheet');
  assert.match(VIEW_JS, /function revealNode\(id, force\)/);
  assert.match(VIEW_JS, /panel\.offsetHeight \+ 16/, 'it measures the sheet instead of guessing');
  assert.match(VIEW_JS, /revealNode\(id\);\s*\/\/ after the sheet is open/, 'looked at after the sheet is open');
  assert.match(VIEW_JS, /const lift = \(\) => \(S\.pad \? Math\.max\(S\.pad, Math\.round\(S\.vh \* 0\.6\)\) : 0\);/, 'a node at the very bottom can still be lifted clear');
  assert.match(VIEW_JS, /const centerOn = \(id\) => revealNode\(id, true\);/);
  assert.match(CSS, /position: absolute; inset: auto 8px 8px; block-size: auto; max-block-size: 42%;/);
  assert.doesNotMatch(CSS, /max-block-size: 58%/);
  assert.match(VIEW_JS, /clearSelection\(\) \{[\s\S]*?S\.pad = 0;[\s\S]*?applyZoom\(true\);/, 'closing the sheet lets the picture settle back');
});

test('tapping a thing opens its meals as hubs joined to the people, dish, place and occasion of each meal, and a meal can be picked out', () => {
  assert.match(VIEW_JS, /<g id="kg-meals" class="kg-meals"><\/g>/);
  assert.match(VIEW_JS, /G\.mealsFor\(S\.model, id, MEALS_SHOWN\)/);
  assert.match(VIEW_JS, /const MEALS_SHOWN = 6;/, 'a few at a time, so a thing eaten 300 times is not a hairball');
  assert.match(VIEW_JS, /if \(ends\.length < 2\) return;/, 'a meal with nothing else in the picture draws nothing');
  assert.match(VIEW_JS, /E\.nodes\.has\(it\.id\) && S\.vis\.get\(it\.id\)/, 'only parts that are in the picture and switched on');
  assert.match(VIEW_JS, /t\.textContent = it\.rel;/, 'each line says what it is (with, of, at, for)');
  assert.match(VIEW_JS, /E\.meals\.forEach\(\(rec\) => rec\.ends\.forEach\(\(x\) => set\.add\(x\)\)\);/, 'the parts of the meals light up with the thing');
  assert.match(VIEW_JS, /if \(focus\) \{ focus\.ends\.forEach\(\(x\) => set\.add\(x\)\); return set; \}/, 'one picked meal lights only its own parts');
  assert.match(VIEW_JS, /if \(t\.dataset\.meal\) \{ setMealFocus\(/);
  assert.match(VIEW_JS, /\.filter\(\(m\) => !S\.cutoff \|\| String\(m\.date\) <= S\.cutoff\)/, 'the replay hides meals that have not happened yet');
  assert.match(VIEW_JS, /paintMeals\(\);\s*\}\s*function livePositions/, 'hubs follow the nodes while they fly in');
  assert.match(VIEW_JS, /esc\(\[m\.when, \.\.\.bits\]\.filter\(Boolean\)\.join\(' · '\)\)/, 'what a person typed is escaped');
  assert.match(CSS, /\.kg-meals\[data-focus="1"\] \.kg-meal:not\(\.is-focus\) \{ opacity: \.16; \}/);
  assert.match(CSS, /\.kg-meal\.is-focus \.kg-mrel, \.kg-meal\.is-focus \.kg-mdate \{ opacity: 1; \}/, 'names and dates only for the picked meal, so they do not run into each other');
  assert.match(CSS, /\.kg-mbtn \{[^}]*min-block-size: 44px/, 'a tap target a thumb can hit');
});

test('the bright line from You to every thing is still there', () => {
  assert.match(VIEW_JS, /class: 'kg-edge is-hub is-tie'/);
  assert.match(VIEW_JS, /if \(S\.vis\.size\) refreshEdges\(\);/);
});

test('the scripts are versioned so a phone fetches the new graph', () => {
  assert.match(STATS, /js\/graph\.js\?v=3/);
  assert.match(STATS, /js\/graph-view\.js\?v=4/);
  assert.match(ENTRIES, /js\/graph\.js\?v=2/);
});

test('a wider picture gives nodes more room instead of making them bigger: node size follows the box on screen', () => {
  assert.match(VIEW_JS, /function makeSim\(model, W, H, seed, view\)/);
  assert.match(VIEW_JS, /Math\.sqrt\(\(\(view \? view\.w \* view\.h : W \* H\)\) \/ \(900 \* 560\)\)/);
  assert.match(VIEW_JS, /makeSim\(M, S\.W, S\.H, seedPositions, \{ w: S\.vw, h: S\.vh \}\)/);
});

test('starting to slide the picture does not close the meals that are open: empty space clears on a tap that never moved', () => {
  assert.doesNotMatch(VIEW_JS, /svg\.addEventListener\('pointerdown', \(ev\) => \{ if \(ev\.target === svg \|\| ev\.target\.closest\('#kg-orbits'\)\) clearSelection\(\); \}\);/);
  assert.match(VIEW_JS, /emptyTap = \(ev\.target === svg \|\| ev\.target\.closest\('#kg-orbits'\)\)/);
  assert.match(VIEW_JS, /svg\.addEventListener\('pointerup', \(ev\) => \{\s*const t = emptyTap;[\s\S]*?Math\.hypot\(ev\.clientX - t\.x, ev\.clientY - t\.y\) < 6\) clearSelection\(\);/);
  assert.match(VIEW_JS, /svg\.addEventListener\('pointercancel', \(\) => \{ emptyTap = null; \}\);/, 'a page scroll that starts on the graph clears nothing');
});

test('a meal diamond has a thumb-sized target, and every page asks for the stylesheet that draws it', () => {
  assert.match(VIEW_JS, /el\('circle', \{ class: 'kg-meal-hit', r: 17 \}, hub\)/);
  assert.match(CSS, /\.kg-meal-hit \{ fill: transparent; stroke: none; \}/);
  for (const page of ['stats.html', 'index.html', 'entries.html', 'profile.html', 'entry.html']) assert.match(read(page), /css\/style\.css\?v=24/, page);
});
