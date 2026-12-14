// Photo links: what happens when Storage refuses a signing request ("429 Too many connections issued to
// the database", seen on the real API), and the retry for a picture that fails to load once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeClient, loadStorage, plain } from './helpers/fake-client.mjs';

const refused = { data: null, error: { message: 'Too many connections issued to the database', statusCode: '429' } };
const link = (p) => `https://x/${p}`;
const ok = (paths) => ({ data: paths.map((p) => ({ path: p, signedUrl: link(p) })), error: null });

// A storage whose answers come from a script; records every call.
function scripted({ batch, single }) {
  const calls = { batch: [], single: [], maxSingleAtOnce: 0 };
  let active = 0;
  const storage = { from: () => ({
    createSignedUrls: async (paths) => { calls.batch.push(paths); return batch(calls.batch.length, paths); },
    createSignedUrl: async (path) => {
      calls.single.push(path);
      active += 1; calls.maxSingleAtOnce = Math.max(calls.maxSingleAtOnce, active);
      await new Promise((r) => setImmediate(r));
      active -= 1;
      return single(path, calls.single.length);
    },
  }) };
  return { storage, calls };
}

// A clock that does not wait, and remembers how long it was asked to.
function instantClock() {
  const waits = [];
  return { waits, setTimeout: (fn, ms) => { waits.push(ms); fn(); return 0; } };
}

test('a signing request that works first time is one request and no waiting (nothing changed for the normal case)', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({ batch: (n, paths) => ok(paths), single: () => { throw new Error('no single calls'); } });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const e = { photos: [{ path: 'a' }] };
  await api.attachCovers([e]);
  assert.equal(e.photos[0].url, link('a'));
  assert.equal(calls.batch.length, 1);
  assert.equal(calls.single.length, 0);
  assert.deepEqual(clock.waits, []);
});

test('a refused batch (429) is asked again after a short wait, and the pictures arrive', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({ batch: (n, paths) => (n < 3 ? refused : ok(paths)), single: () => { throw new Error('no single calls'); } });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const e = { photos: [{ path: 'warbler' }] };
  await api.attachCovers([e]);
  assert.equal(e.photos[0].url, link('warbler'), 'the cover is linked, not null');
  assert.equal(calls.batch.length, 3, 'refused twice, then served');
  assert.equal(clock.waits.length, 2);
  assert.ok(clock.waits[0] >= 300 && clock.waits[0] <= 450, `first wait ${clock.waits[0]}`);
  assert.ok(clock.waits[1] >= 800 && clock.waits[1] <= 1200, `second wait ${clock.waits[1]}`);
});

test('a server error (5xx) is retried too; a refusal that retrying cannot fix (403) is not', async () => {
  const clock = instantClock();
  const five = { data: null, error: { message: 'oops', statusCode: '503' } };
  const a = scripted({ batch: (n, paths) => (n < 2 ? five : ok(paths)), single: () => ({ data: null, error: { message: 'x' } }) });
  const x = loadStorage(fakeClient({ tables: { entries: [] }, storage: a.storage }), { setTimeout: clock.setTimeout });
  const e1 = { photos: [{ path: 'p' }] };
  await x.api.attachCovers([e1]);
  assert.equal(e1.photos[0].url, link('p'));
  assert.equal(a.calls.batch.length, 2);

  const forbidden = { data: null, error: { message: 'denied', statusCode: '403' } };
  const b = scripted({ batch: () => forbidden, single: () => ({ data: null, error: { message: 'denied', statusCode: '403' } }) });
  const y = loadStorage(fakeClient({ tables: { entries: [] }, storage: b.storage }), { setTimeout: clock.setTimeout });
  const e2 = { photos: [{ path: 'p' }] };
  await y.api.attachCovers([e2]);
  assert.equal(e2.photos[0].url, null);
  assert.equal(b.calls.batch.length, 1, 'no retry for a 403');
});

test('if Storage keeps refusing, it gives up after three more tries and the page still draws', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({ batch: () => refused, single: () => refused });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const e = { photos: [{ path: 'p' }] };
  await api.attachCovers([e]);
  assert.equal(e.photos[0].url, null);
  assert.equal(calls.batch.length, 4, 'one try and three retries');
  assert.equal(calls.single.length, 0, 'and no request per path afterwards: that would pile onto a service that said it is overloaded');
});

test('a big batch that is still refused after the retries does not turn into one request per photo', async () => {
  const clock = instantClock();
  const rows = Array.from({ length: 500 }, (_, i) => ({ photos: [{ path: `p${i}` }] }));
  const { storage, calls } = scripted({ batch: () => refused, single: () => refused });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  await api.attachCovers(rows);
  assert.equal(calls.batch.length, 4);
  assert.equal(calls.single.length, 0);
  assert.ok(rows.every((r) => r.photos[0].url === null), 'they show without a link, as before');
});

test('a batch that fails for a reason a repeat cannot fix still falls back to single requests, a few at a time', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({
    batch: () => ({ data: null, error: { message: 'bad request', statusCode: '400' } }),
    single: (path) => ({ data: { signedUrl: link(path) }, error: null }),
  });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const rows = ['a', 'b', 'c', 'd'].map((p) => ({ photos: [{ path: p }] }));
  await api.attachCovers(rows);
  assert.equal(calls.single.length, 4);
  rows.forEach((r, i) => assert.equal(r.photos[0].url, link(['a', 'b', 'c', 'd'][i])));
});

test('the real service\'s wording for a missing file ("Either the object does not exist or you do not have access to it") is an answer too', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({
    batch: (n, paths) => ({ data: paths.map((p) => (p.startsWith('gone') ? { path: p, signedUrl: null, error: 'Either the object does not exist or you do not have access to it' } : { path: p, signedUrl: link(p) })), error: null }),
    single: () => { throw new Error('a missing file must not cost a request of its own'); },
  });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const rows = [{ photos: [{ path: 'a' }] }, ...Array.from({ length: 300 }, (_, i) => ({ photos: [{ path: `gone${i}` }] }))];
  await api.attachCovers(rows);
  assert.equal(rows[0].photos[0].url, link('a'));
  assert.equal(calls.single.length, 0, '300 missing files, zero extra requests');
});

test('an item that failed for a temporary reason inside a good batch is asked for again, alone', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({
    batch: (n, paths) => ({ data: paths.map((p) => (p === 'flaky' ? { path: p, signedUrl: null, error: 'Too many connections issued to the database' } : { path: p, signedUrl: link(p) })), error: null }),
    single: (path) => ({ data: { signedUrl: link(path) }, error: null }),
  });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const rows = [{ photos: [{ path: 'a' }] }, { photos: [{ path: 'flaky' }] }];
  await api.attachCovers(rows);
  assert.deepEqual(calls.single, ['flaky']);
  assert.equal(rows[1].photos[0].url, link('flaky'));
});

test('a file the batch reports as not found is not asked for again (no request per missing file)', async () => {
  const clock = instantClock();
  const { storage, calls } = scripted({
    batch: (n, paths) => ({ data: paths.map((p) => (p === 'gone' ? { path: p, signedUrl: null, error: 'Object not found' } : { path: p, signedUrl: link(p) })), error: null }),
    single: () => { throw new Error('a missing file must not cost a request of its own'); },
  });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const rows = [{ photos: [{ path: 'a' }] }, { photos: [{ path: 'gone' }] }];
  await api.attachCovers(rows);
  assert.equal(rows[0].photos[0].url, link('a'));
  assert.equal(rows[1].photos[0].url, null);
  assert.equal(calls.single.length, 0);
});

test('paths the batch did not answer for are asked one at a time, three at once at most', async () => {
  const clock = instantClock();
  const paths = Array.from({ length: 12 }, (_, i) => `p${i}`);
  const { storage, calls } = scripted({
    batch: () => ({ data: [], error: null }),
    single: (path) => ({ data: { signedUrl: link(path) }, error: null }),
  });
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }), { setTimeout: clock.setTimeout });
  const rows = paths.map((p) => ({ photos: [{ path: p }] }));
  await api.attachCovers(rows);
  rows.forEach((r, i) => assert.equal(r.photos[0].url, link(paths[i])));
  assert.equal(calls.single.length, 12);
  assert.ok(calls.maxSingleAtOnce <= 3, `${calls.maxSingleAtOnce} at once`);
});

// ---------- a picture that fails to load once ----------
function pageWithPhotoRetry() {
  const listeners = [];
  const document = { addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }) };
  const clock = [];
  loadStorage(fakeClient({ tables: { entries: [] } }), { document, setTimeout: (fn, ms) => { clock.push({ fn, ms }); return 0; } });
  const img = (src, { connected = true } = {}) => {
    const attrs = { src };
    return {
      tagName: 'IMG', isConnected: connected, dataset: {},
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => { delete attrs[k]; },
      set src(v) { attrs.src = v; },
      get src() { return attrs.src; },
      attrs,
    };
  };
  const fire = (target) => listeners.find((l) => l.type === 'error').fn({ target });
  return { listeners, clock, img, fire };
}

test('a signed photo that fails to load is reloaded after a pause, three times at most', () => {
  const { listeners, clock, img, fire } = pageWithPhotoRetry();
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].capture, true, 'image errors do not bubble, so it listens in the capture phase');
  const i = img('https://x.supabase.co/storage/v1/object/sign/photos/u/e/a.jpg?token=t');
  fire(i);
  assert.equal(clock.length, 1);
  assert.equal(clock[0].ms, 600);
  clock[0].fn();
  assert.equal(i.attrs.src, 'https://x.supabase.co/storage/v1/object/sign/photos/u/e/a.jpg?token=t', 'asked for again, same link');
  fire(i);
  assert.equal(clock[1].ms, 2000);
  clock[1].fn();
  fire(i);
  assert.equal(clock[2].ms, 5000);
  clock[2].fn();
  fire(i);
  assert.equal(clock.length, 3, 'no fourth retry');
});

test('the retry leaves everything else alone: other images, other hosts, pictures that left the page or changed', () => {
  const { clock, img, fire } = pageWithPhotoRetry();
  fire(img('icons/logo.png'));
  fire(img('https://example.com/a.jpg'));
  fire({ tagName: 'DIV', getAttribute: () => 'x/storage/v1/object/sign/', dataset: {} });
  fire(img('null'));
  assert.equal(clock.length, 0);
  const gone = img('https://x.supabase.co/storage/v1/object/sign/photos/a.jpg?token=t', { connected: false });
  fire(gone);
  clock[0].fn();
  assert.equal(gone.attrs.src, 'https://x.supabase.co/storage/v1/object/sign/photos/a.jpg?token=t');
  const moved = img('https://x.supabase.co/storage/v1/object/sign/photos/b.jpg?token=t');
  fire(moved);
  moved.attrs.src = 'https://x.supabase.co/storage/v1/object/sign/photos/c.jpg?token=t';
  clock[1].fn();
  assert.ok(moved.attrs.src.includes('c.jpg'), 'a picture whose link was replaced meanwhile is not overwritten');
});
