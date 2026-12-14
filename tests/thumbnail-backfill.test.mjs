// Giving photos saved before thumbnails existed their small copy (AteWithMeStorage.backfillThumbnails).
// It writes to people's entries, so what matters here is what it must NOT do: touch anything but the
// photo's thumbPath, bump updated_at, overwrite an edit made at the same moment, point at a missing file,
// or touch someone else's entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadWithDb } from './helpers/fake-writes.mjs';

const T = '2026-10-10T04:31:41.689189+00:00';
const ME = 'user-me';
const THUMB = { thumbDataUrl: 'data:image/jpeg;base64,AAAA', thumbWidth: 480, thumbHeight: 360, thumbSize: 3 };
const pathOf = (i) => `${ME}/e${i}/p${i}-photo.jpg`;
const row = (i, extra = {}) => ({ id: `e${i}`, owner_id: ME, food: `dish ${i}`, updated_at: T, photos: [{ path: pathOf(i), width: 1024, height: 768, size: 80000, caption: null }], ...extra });
const mapped = (i, extra = {}) => ({ id: `e${i}`, ownerId: ME, photos: [{ path: pathOf(i), width: 1024, height: 768 }], ...extra });

function setup({ rows = [row(1)], dbOptions = {}, thumb = async () => THUMB, download = async () => new Response(new Blob(['x'.repeat(50)])) } = {}) {
  const downloads = [];
  const local = new Map();
  const ctx = {
    fetch: async (url) => { downloads.push(url); return download(url); },
    makeThumbnailFromBlob: (blob) => thumb(blob),
    localStorage: { getItem: (k) => (local.has(k) ? local.get(k) : null), setItem: (k, v) => local.set(k, v) },
  };
  const loaded = loadWithDb({ tables: { entries: rows }, ...dbOptions }, ctx);
  return { ...loaded, downloads, local };
}

test('backfill: an old photo gets its small copy beside it, recorded on the entry, and nothing else changes', async () => {
  const { api, db, downloads } = setup();
  assert.equal(await api.backfillThumbnails([mapped(1)]), 1);
  assert.deepEqual(downloads, [`https://files.test/${pathOf(1)}`]);
  const thumbPath = pathOf(1).replace('-photo.jpg', '-thumb.jpg');
  assert.ok(db.objects.has(thumbPath), 'the small copy is stored in the same folder');
  const stored = db.rows('entries')[0];
  assert.equal(stored.photos[0].thumbPath, thumbPath);
  assert.deepEqual({ ...stored.photos[0], thumbPath: undefined }, { path: pathOf(1), width: 1024, height: 768, size: 80000, caption: null, thumbPath: undefined });
  assert.equal(stored.updated_at, T, 'updated_at is untouched, so the journal keeps its order');
  assert.equal(stored.food, 'dish 1');
  assert.equal(db.ops.length, 1, 'exactly one write, to this entry');
  assert.equal(db.ops[0].kind, 'update');
  assert.deepEqual(Object.keys(db.ops[0].values), ['photos'], 'only the photos column is written');
});

test('backfill: it only touches the first photo of an entry', async () => {
  const two = row(1, { photos: [{ path: pathOf(1), width: 1024, height: 768 }, { path: `${ME}/e1/second-photo.jpg`, width: 1024, height: 768 }] });
  const { api, db, downloads } = setup({ rows: [two] });
  await api.backfillThumbnails([{ id: 'e1', ownerId: ME, photos: two.photos }]);
  assert.equal(downloads.length, 1);
  assert.ok(db.rows('entries')[0].photos[0].thumbPath);
  assert.equal(db.rows('entries')[0].photos[1].thumbPath, undefined);
});

test('backfill: it leaves alone what does not need it: already done, already small, someone else\'s entry, no photo', async () => {
  const { api, db, downloads } = setup({ rows: [] });
  const entries = [
    mapped(1, { photos: [{ path: pathOf(1), width: 1024, height: 768, thumbPath: 'x-thumb.jpg' }] }),
    mapped(2, { photos: [{ path: pathOf(2), width: 480, height: 360 }] }),
    mapped(3, { photos: [{ path: pathOf(3), width: 300, height: 200 }] }),
    mapped(4, { ownerId: 'someone-else' }),
    { id: 'e5', ownerId: ME, photos: [] },
    { id: 'e6', ownerId: ME },
  ];
  assert.equal(await api.backfillThumbnails(entries), 0);
  assert.equal(downloads.length, 0);
  assert.equal(db.ops.length, 0);
});

test('backfill: a few per visit, not the whole journal at once', async () => {
  const { api, db, downloads } = setup({ rows: [1, 2, 3, 4, 5].map((i) => row(i)) });
  assert.equal(await api.backfillThumbnails([1, 2, 3, 4, 5].map((i) => mapped(i))), 3);
  assert.equal(downloads.length, 3);
  assert.equal(db.rows('entries').filter((r) => r.photos[0].thumbPath).length, 3);
  assert.equal(await api.backfillThumbnails([1, 2, 3, 4, 5].map((i) => mapped(i))), 2, 'the next visit does the rest, and not the ones tried already');
  assert.equal(db.rows('entries').filter((r) => r.photos[0].thumbPath).length, 5);
});

test('backfill: NO OVERWRITE. The entry is edited at the very moment of the write: nothing is written, the edit stays', async () => {
  const { api, db } = setup({
    dbOptions: { faults: (n, info) => {
      if (info.kind === 'update') { Object.assign(db.rows('entries')[0], { food: 'edited just now', updated_at: '2026-10-11T12:00:00.000+00:00' }); }
      return null;
    } },
  });
  assert.equal(await api.backfillThumbnails([mapped(1)]), 0);
  const stored = db.rows('entries')[0];
  assert.equal(stored.food, 'edited just now');
  assert.equal(stored.photos[0].thumbPath, undefined, 'tried again on a later visit');
});

test('backfill: it merges into the entry as it is NOW, so a photo added since the list loaded is kept', async () => {
  const { api, db } = setup({
    download: async () => {
      // while the original downloads, the person adds a second photo to the entry
      const r = db.rows('entries')[0];
      r.photos = [...r.photos, { path: `${ME}/e1/new-photo.jpg`, width: 1024, height: 768 }];
      r.updated_at = '2026-10-11T12:00:00.000+00:00';
      return new Response(new Blob(['x']));
    },
  });
  assert.equal(await api.backfillThumbnails([mapped(1)]), 1);
  const stored = db.rows('entries')[0];
  assert.equal(stored.photos.length, 2, 'the newly added photo is still there');
  assert.ok(stored.photos[0].thumbPath);
  assert.equal(stored.updated_at, '2026-10-11T12:00:00.000+00:00');
});

test('backfill: the entry never points at a small copy that was not stored', async () => {
  const { api, db } = setup({ dbOptions: { uploadFaults: () => ({ status: 403 }) } });
  assert.equal(await api.backfillThumbnails([mapped(1)]), 0);
  assert.equal(db.rows('entries')[0].photos[0].thumbPath, undefined);
  assert.equal(db.ops.length, 0, 'no write to the entry at all');
});

test('backfill: a lost reply on the entry update is repeated safely: recorded once, the rest of the entry untouched', async () => {
  const { api, db } = setup({ dbOptions: { faults: (n) => (n === 1 ? { status: 504, applied: true } : null) } });
  assert.equal(await api.backfillThumbnails([mapped(1)]), 1);
  const stored = db.rows('entries')[0];
  assert.equal(stored.photos.length, 1);
  assert.equal(stored.photos[0].thumbPath, pathOf(1).replace('-photo.jpg', '-thumb.jpg'));
  assert.equal(stored.updated_at, T);
});

test('backfill: running it again does nothing more', async () => {
  const { api, db, downloads } = setup();
  await api.backfillThumbnails([mapped(1)]);
  const after = JSON.stringify(db.rows('entries'));
  const fresh = [mapped(1, { photos: [{ ...db.rows('entries')[0].photos[0] }] })];
  assert.equal(await api.backfillThumbnails(fresh), 0);
  assert.equal(JSON.stringify(db.rows('entries')), after);
  assert.equal(downloads.length, 1);
});

test('backfill: a photo that cannot be shrunk is remembered on this device and not downloaded again', async () => {
  const { api, downloads, local } = setup({ thumb: async () => ({}) });
  assert.equal(await api.backfillThumbnails([mapped(1)]), 0);
  assert.equal(downloads.length, 1);
  assert.ok(String(local.get('atewithme:thumb-skip')).includes(pathOf(1)));
  // a later page view (a fresh load of the script) skips it
  const again = setup({ thumb: async () => ({}) });
  again.local.set('atewithme:thumb-skip', local.get('atewithme:thumb-skip'));
  assert.equal(await again.api.backfillThumbnails([mapped(1)]), 0);
  assert.equal(again.downloads.length, 0);
});

test('backfill: it never throws, whatever goes wrong, and a failure on one photo does not stop the next', async () => {
  let calls = 0;
  const flaky = setup({ rows: [row(1), row(2)], download: async () => { calls += 1; if (calls === 1) throw new TypeError('Failed to fetch'); return new Response(new Blob(['x'])); } });
  assert.equal(await flaky.api.backfillThumbnails([mapped(1), mapped(2)]), 1);

  const notOk = setup({ download: async () => new Response('gone', { status: 404 }) });
  assert.equal(await notOk.api.backfillThumbnails([mapped(1)]), 0);

  const boom = setup({ thumb: async () => { throw new Error('canvas exploded'); } });
  assert.equal(await boom.api.backfillThumbnails([mapped(1)]), 0);
  assert.equal(boom.db.ops.length, 0);
});

test('backfill: without the shrink function (a page that did not load labels.js) it does nothing', async () => {
  const { api, downloads } = setup();
  const bare = setup();
  bare.context.makeThumbnailFromBlob = undefined;
  assert.equal(await bare.api.backfillThumbnails([mapped(1)]), 0);
  assert.equal(bare.downloads.length, 0);
  assert.equal(downloads.length, 0);
});

test('backfill: an entry whose file is gone is given up on after three visits, so it cannot block the ones behind it', async () => {
  const { api, local, downloads } = setup({ rows: [row(1)], download: async () => new Response('gone', { status: 404 }) });
  const storageKey = 'atewithme:thumb-fail';
  for (let visit = 1; visit <= 3; visit++) {
    const fresh = setup({ rows: [row(1)], download: async () => new Response('gone', { status: 404 }) });
    if (local.get(storageKey)) fresh.local.set(storageKey, local.get(storageKey));
    await fresh.api.backfillThumbnails([mapped(1)]);
    local.set(storageKey, fresh.local.get(storageKey));
    assert.equal(fresh.downloads.length, 1, `visit ${visit} still tries`);
  }
  const after = setup({ rows: [row(1)] });
  after.local.set(storageKey, local.get(storageKey));
  assert.equal(await after.api.backfillThumbnails([mapped(1)]), 0);
  assert.equal(after.downloads.length, 0, 'the fourth visit leaves it alone');
  void api; void downloads;
});

test('backfill: with a broken entry first in the list, the next one still gets done within the visit', async () => {
  const rows = [row(1), row(2)];
  const { api, db } = setup({ rows, download: async (url) => (String(url).includes('/e1/') ? new Response('gone', { status: 404 }) : new Response(new Blob(['x']))) });
  assert.equal(await api.backfillThumbnails([mapped(1), mapped(2)]), 1);
  assert.equal(db.rows('entries')[1].photos[0].thumbPath, pathOf(2).replace('-photo.jpg', '-thumb.jpg'));
});
