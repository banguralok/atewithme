// The app's use of OpenStreetMap's free lookup service follows its usage policy (audit 5.10): one request a second at
// most, no repeat asks for a place already looked up, and no hammering after a refusal. js/geo.js is run for real with a
// fake clock and a fake network.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const GEO_JS = readFileSync(new URL('../js/geo.js', import.meta.url), 'utf8');

function world({ respond } = {}) {
  let clock = 1_000_000;
  const calls = [];
  const sleeps = [];
  const ctx = vm.createContext({
    Date: { now: () => clock },
    setTimeout: (fn, ms) => { sleeps.push(ms); clock += ms; Promise.resolve().then(fn); return 0; },
    fetch: async (url, init) => {
      calls.push({ url, at: clock, init });
      return respond ? respond(url, calls.length) : { ok: true, status: 200, json: async () => ({ name: 'Place', n: calls.length }) };
    },
  });
  vm.runInContext(`${GEO_JS}\nthis.lookup = reverseGeocodeLookup; this.GAP = GEOCODE_MIN_GAP_MS; this.BLOCK = GEOCODE_BLOCK_MS;`, ctx);
  return { ctx, calls, sleeps, advance: (ms) => { clock += ms; }, now: () => clock };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test('one lookup asks for exactly the place wanted, with the right address and no cookies or extra headers', async () => {
  const w = world();
  const data = await w.ctx.lookup(40.7128, -74.006);
  assert.equal(plain(data).name, 'Place');
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=40.7128&lon=-74.006&extratags=1');
  assert.deepEqual(plain(w.calls[0].init), { headers: { Accept: 'application/json' } });
});

test('requests are at least 1.1 seconds apart, even when many are made at once', async () => {
  const w = world();
  const results = await Promise.all([1, 2, 3, 4].map((i) => w.ctx.lookup(10 + i, 20 + i)));
  assert.equal(results.length, 4);
  assert.equal(w.calls.length, 4);
  for (let i = 1; i < w.calls.length; i++) assert.ok(w.calls[i].at - w.calls[i - 1].at >= w.ctx.GAP, `gap ${i}: ${w.calls[i].at - w.calls[i - 1].at}`);
  assert.equal(w.ctx.GAP, 1100);
});

test('a place looked up before (to about 10 metres) is answered from memory, not asked for again', async () => {
  const w = world();
  const first = await w.ctx.lookup(40.71281, -74.00601);
  const again = await w.ctx.lookup(40.71284, -74.00604);        // 4 metres away: same key
  assert.equal(w.calls.length, 1);
  assert.equal(plain(again).n, plain(first).n);
  await w.ctx.lookup(40.7140, -74.0060);                         // 130 metres away: a new place
  assert.equal(w.calls.length, 2);
  const slept = w.sleeps.length;
  await w.ctx.lookup(40.71281, -74.00601);                       // a place already known does not even wait its turn
  assert.equal(w.sleeps.length, slept);
  assert.equal(w.calls.length, 2);
});

test('a place already known is answered at once, even while another lookup is still waiting on the network', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const w = world({ respond: async (url, n) => { if (n === 2) await gate; return { ok: true, status: 200, json: async () => ({ n }) }; } });
  await w.ctx.lookup(1, 1);                       // known now
  const slow = w.ctx.lookup(2, 2);                // in flight, waiting on the network
  const quick = await Promise.race([w.ctx.lookup(1, 1), new Promise((r) => setImmediate(() => r('still waiting')))]);
  assert.notEqual(quick, 'still waiting', 'the known place did not queue behind the slow one');
  release();
  assert.equal(plain(await slow).n, 2);
});

test('two identical lookups at the same moment make one request', async () => {
  const w = world();
  const [a, b] = await Promise.all([w.ctx.lookup(1.5, 2.5), w.ctx.lookup(1.5, 2.5)]);
  assert.equal(w.calls.length, 1);
  assert.equal(plain(a).n, plain(b).n);
});

test('after "too many requests" or "blocked", nothing is asked for ten minutes, then it tries again', async () => {
  for (const status of [429, 403]) {
    const w = world({ respond: (url, n) => (n === 1 ? { ok: false, status, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ ok: n }) }) });
    await assert.rejects(w.ctx.lookup(1, 1), /geocode failed/);
    assert.equal(w.calls.length, 1);
    w.advance(5 * 60 * 1000);
    await assert.rejects(w.ctx.lookup(2, 2), /geocode failed/);
    assert.equal(w.calls.length, 1, `${status}: no request while backing off`);
    w.advance(6 * 60 * 1000);
    const ok = await w.ctx.lookup(3, 3);
    assert.equal(w.calls.length, 2, `${status}: asks again after the pause`);
    assert.equal(plain(ok).ok, 2);
  }
});

test('an ordinary failure fails that one lookup only, and is not remembered as an answer', async () => {
  const w = world({ respond: (url, n) => (n === 1 ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ n }) }) });
  await assert.rejects(w.ctx.lookup(5, 5), /geocode failed/);
  const retry = await w.ctx.lookup(5, 5);
  assert.equal(plain(retry).n, 2);
  assert.equal(w.calls.length, 2);
});

test('a network error is a failure, and the queue is not stuck behind it', async () => {
  let n = 0;
  const w = world({ respond: () => { n += 1; if (n === 1) throw new Error('offline'); return { ok: true, status: 200, json: async () => ({ fine: true }) }; } });
  await assert.rejects(w.ctx.lookup(6, 6));
  assert.equal(plain(await w.ctx.lookup(7, 7)).fine, true);
});

test('coordinates that are not real never reach the network', async () => {
  const w = world();
  for (const [lat, lon] of [['abc', 1], [1, 'x'], [NaN, 1], [91, 0], [0, 181], [Infinity, 0], [undefined, 3], ['1;drop', 2]]) {
    await assert.rejects(w.ctx.lookup(lat, lon), /geocode failed/);
  }
  assert.equal(w.calls.length, 0);
});

test('the memory is bounded', async () => {
  const w = world();
  for (let i = 0; i < 230; i++) await w.ctx.lookup(10 + i * 0.001, 20);
  assert.equal(w.calls.length, 230);
  await w.ctx.lookup(10, 20);                    // the oldest was forgotten: asked for again
  assert.equal(w.calls.length, 231);
  await w.ctx.lookup(10 + 229 * 0.001, 20);      // the newest is still remembered
  assert.equal(w.calls.length, 231);
});

test('this is the only place the app talks to the lookup service, and the credit is on the Contact page', () => {
  for (const f of ['capture.js', 'profile-page.js', 'storage.js', 'insights.js', 'ask.js', 'menu-lookup.js', 'dedupe.js']) {
    assert.doesNotMatch(readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8'), /nominatim/i, f);
  }
  assert.match(readFileSync(new URL('../contact.html', import.meta.url), 'utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /© OpenStreetMap contributors/);
});

// ---------- the named-place lookup the entry editor asks for (2026-12-06) ----------
const named = { ok: true, status: 200, json: async () => ({ name: 'Chilly Paneer House', category: 'amenity', type: 'restaurant' }) };
const none = { ok: true, status: 200, json: async () => ({ error: 'Unable to geocode' }) };
const building = { ok: true, status: 200, json: async () => ({ name: '', category: 'building', type: 'apartments' }) };

test('asking for the named place: one request when the service names a place, with the poi layer', async () => {
  const w = world({ respond: () => named });
  const data = await w.ctx.lookup(40.7128, -74.006, { poi: true });
  assert.equal(plain(data).name, 'Chilly Paneer House');
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=40.7128&lon=-74.006&extratags=1&layer=poi');
});

test('asking for the named place when there is none: falls back to the ordinary address, a gap apart', async () => {
  const w = world({ respond: (url) => (url.includes('layer=poi') ? none : building) });
  const data = await w.ctx.lookup(40.7128, -74.006, { poi: true });
  assert.equal(plain(data).category, 'building');
  assert.equal(w.calls.length, 2);
  assert.match(w.calls[0].url, /layer=poi/);
  assert.doesNotMatch(w.calls[1].url, /layer=/);
  assert.ok(w.calls[1].at - w.calls[0].at >= w.ctx.GAP, 'the second request waits its turn too');
});

test('a refusal on the named-place request stops everything for the block period, with no second request', async () => {
  const w = world({ respond: () => ({ ok: false, status: 429, json: async () => ({}) }) });
  await assert.rejects(w.ctx.lookup(40.7128, -74.006, { poi: true }), /geocode failed/);
  assert.equal(w.calls.length, 1, 'the fallback is not tried after a refusal');
  await assert.rejects(w.ctx.lookup(41, -75, { poi: true }), /geocode failed/);
  assert.equal(w.calls.length, 1, 'and nothing is asked while blocked');
});

test('the named and the ordinary answer for one spot are remembered separately, each asked for once', async () => {
  const w = world({ respond: (url) => (url.includes('layer=poi') ? named : building) });
  await w.ctx.lookup(40.7128, -74.006, { poi: true });
  await w.ctx.lookup(40.7128, -74.006);
  await w.ctx.lookup(40.7128, -74.006, { poi: true });
  await w.ctx.lookup(40.7128, -74.006);
  assert.equal(w.calls.length, 2);
});

test('pages that leave the option out make the same single ordinary request as before', async () => {
  const w = world({ respond: () => building });
  await w.ctx.lookup(40.7128, -74.006);
  assert.equal(w.calls.length, 1);
  assert.doesNotMatch(w.calls[0].url, /layer=/);
});
