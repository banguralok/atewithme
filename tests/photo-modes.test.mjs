// Loading a journal must not cost a signed link per file when the page shows none of them.
// listEntries takes a photo mode ('none' by default, 'cover', 'all'); a page that shows a few
// covers links exactly those with attachCovers() before it draws. These tests run the real
// js/storage.js against a fake client that records every signing request.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeClient, loadStorage, plain, pad, entryRows, ME } from './helpers/fake-client.mjs';

// Entries with 0, 1, 2 or 3 photos in rotation; some have a video file, a video link and an attached file.
function entriesWithMedia(n) {
  return entryRows(n).map((r, i) => {
    const photos = Array.from({ length: i % 4 }, (_, k) => ({ path: `u/${r.id}/p${k}.jpg`, width: 800, height: 600, caption: null }));
    const videos = i % 5 === 0
      ? [{ kind: 'file', path: `u/${r.id}/v.mp4`, name: 'v.mp4' }, { kind: 'link', url: 'https://example.com/v' }]
      : [];
    const ingredients_file = i % 7 === 0 ? { path: `u/${r.id}/menu.pdf`, name: 'menu.pdf' } : null;
    return { ...r, photos, videos, ingredients_file };
  });
}

function recordingStorage() {
  const batches = [];
  const storage = {
    from: () => ({
      createSignedUrls: async (paths) => {
        batches.push(paths);
        return { data: paths.map((p) => ({ path: p, signedUrl: `https://x/${p}` })), error: null };
      },
    }),
  };
  return { storage, batches };
}

const flat = (batches) => batches.flat();

test("the default asks Storage for nothing, and photos keep their paths and counts", async () => {
  const rows = entriesWithMedia(40);
  const { api } = loadStorage(fakeClient({ tables: { entries: rows } }));   // storage throws if touched
  const list = await api.listEntries();
  assert.equal(list.length, 40);
  list.forEach((e) => {
    const row = rows.find((r) => r.id === e.id);
    assert.equal(e.photos.length, row.photos.length, 'the "N photos" badge still has its number');
    assert.equal(e.videos.length, row.videos.length);
    e.photos.forEach((p, i) => { assert.equal(p.path, row.photos[i].path); assert.equal(p.url, null); });
  });
});

test("{ photos: 'none' }, the old { media: false } and an unknown value all load without links", async () => {
  for (const opts of [{ photos: 'none' }, { media: false }, { photos: 'thumbnails' }, {}, undefined]) {
    const { api } = loadStorage(fakeClient({ tables: { entries: entriesWithMedia(8) } }));
    const list = await api.listEntries(opts);
    assert.ok(list.every((e) => e.photos.every((p) => p.url === null)), JSON.stringify(opts));
  }
});

test("'cover' links only the first photo of each entry, in one batch", async () => {
  const rows = entriesWithMedia(40);
  const { storage, batches } = recordingStorage();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'cover' });
  const withPhotos = rows.filter((r) => r.photos.length);
  assert.equal(batches.length, 1, 'one signing request');
  assert.equal(flat(batches).length, withPhotos.length, 'one link per entry that has a photo');
  assert.deepEqual(plain(new Set(flat(batches))), plain(new Set(withPhotos.map((r) => r.photos[0].path))));
  list.forEach((e) => {
    if (e.photos[0]) assert.equal(e.photos[0].url, `https://x/${e.photos[0].path}`);
    e.photos.slice(1).forEach((p) => assert.equal(p.url, null, 'the other photos are not linked'));
    e.videos.forEach((v) => { if (v.kind !== 'link') assert.equal(v.url, null); });
    if (e.ingredientsFile) assert.equal(e.ingredientsFile.url, null);
  });
});

test("'all' links every photo, every video file and every attached file, once each", async () => {
  const rows = entriesWithMedia(40);
  const expected = new Set(rows.flatMap((r) => [
    ...r.photos.map((p) => p.path),
    ...r.videos.filter((v) => v.kind !== 'link').map((v) => v.path),
    ...(r.ingredients_file ? [r.ingredients_file.path] : []),
  ]));
  const { storage, batches } = recordingStorage();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'all' });
  assert.equal(batches.length, 1);
  assert.deepEqual(plain(new Set(flat(batches))), plain(expected));
  assert.equal(flat(batches).length, expected.size, 'no path signed twice');
  list.forEach((e) => {
    e.photos.forEach((p) => assert.ok(p.url));
    e.videos.forEach((v) => { if (v.kind === 'link') assert.equal(v.url, 'https://example.com/v'); else assert.ok(v.url); });
    if (e.ingredientsFile) assert.ok(e.ingredientsFile.url);
  });
});

test('the backup export still carries every link', async () => {
  const rows = entriesWithMedia(12);
  const { storage, batches } = recordingStorage();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const out = JSON.parse(await api.exportAllAsJson());
  const withPhotos = Object.values(out.entries).filter((e) => e.photos.length);
  assert.ok(withPhotos.length > 0);
  assert.ok(withPhotos.every((e) => e.photos.every((p) => p.url)));
  assert.ok(flat(batches).length >= rows.reduce((n, r) => n + r.photos.length, 0));
});

test('the same journal in the three modes asks for 0, one-per-photo-entry and all links', async () => {
  const rows = entriesWithMedia(200);
  const counts = {};
  for (const mode of ['none', 'cover', 'all']) {
    const { storage, batches } = recordingStorage();
    const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
    await api.listEntries({ photos: mode });
    counts[mode] = flat(batches).length;
  }
  assert.equal(counts.none, 0);
  assert.equal(counts.cover, rows.filter((r) => r.photos.length).length);
  assert.ok(counts.all > counts.cover * 1.5, `all (${counts.all}) should be well above cover (${counts.cover})`);
});

// ---------- attachCovers ----------
test('attachCovers links the first photo of just the entries given, in one batch, in place', async () => {
  const rows = entriesWithMedia(30);
  const { storage, batches } = recordingStorage();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'none' });
  const mine = list.filter((e) => e.photos.length).slice(0, 5);
  const returned = await api.attachCovers(mine);
  assert.equal(batches.length, 1);
  assert.equal(flat(batches).length, 5);
  assert.equal(returned.length, 5);
  mine.forEach((e) => {
    assert.equal(e.photos[0].url, `https://x/${e.photos[0].path}`, 'filled in on the same objects');
    e.photos.slice(1).forEach((p) => assert.equal(p.url, null));
  });
  const untouched = list.filter((e) => !mine.includes(e));
  assert.ok(untouched.every((e) => e.photos.every((p) => p.url === null)), 'entries not given stay unlinked');
});

test('attachCovers skips entries that already have a link, have no photo, or are missing', async () => {
  const { storage, batches } = recordingStorage();
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }));
  const done = { photos: [{ path: 'a', url: 'https://already' }] };
  const none = { photos: [] };
  assert.deepEqual(plain(await api.attachCovers([done, none, null, undefined, {}])), plain([done, none, {}]));
  assert.equal(batches.length, 0, 'nothing to sign, so Storage is not asked');
  assert.equal(done.photos[0].url, 'https://already');
  assert.deepEqual(plain(await api.attachCovers(undefined)), []);
  assert.deepEqual(plain(await api.attachCovers([])), []);
});

test('attachCovers twice signs once', async () => {
  const { storage, batches } = recordingStorage();
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }));
  const e = { photos: [{ path: 'p1' }, { path: 'p2' }] };
  await api.attachCovers([e]);
  await api.attachCovers([e]);
  assert.equal(batches.length, 1);
});

test('if signing fails the page still draws: the cover is simply unlinked', async () => {
  const storage = { from: () => ({
    createSignedUrls: async () => ({ data: null, error: { message: 'nope' } }),
    createSignedUrl: async () => ({ data: null, error: { message: 'nope' } }),
  }) };
  const { api } = loadStorage(fakeClient({ tables: { entries: [] }, storage }));
  const e = { photos: [{ path: 'p1' }] };
  await api.attachCovers([e]);
  assert.equal(e.photos[0].url, null);
});

// ---------- the people directory, by id ----------
const people = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${pad(i)}`, name: `Person ${i}`, avatar: null }));

test('getDirectoryEntries asks only for the people given, once each, and not at all for nobody', async () => {
  const client = fakeClient({ tables: { profile_directory: people(500) } });
  const { api } = loadStorage(client);
  assert.deepEqual(plain(await api.getDirectoryEntries([])), []);
  assert.deepEqual(plain(await api.getDirectoryEntries([null, undefined, ''])), []);
  assert.equal(client.requests.length, 0);
  const out = await api.getDirectoryEntries([`p${pad(3)}`, `p${pad(3)}`, `p${pad(7)}`]);
  assert.deepEqual(plain(out.map((p) => p.id).sort()), [`p${pad(3)}`, `p${pad(7)}`]);
  assert.equal(client.requests.length, 1);
});

test('a long list of people goes in batches of 100, so the request address stays short', async () => {
  const client = fakeClient({ tables: { profile_directory: people(500) } });
  const { api } = loadStorage(client);
  const ids = people(250).map((p) => p.id);
  const out = await api.getDirectoryEntries(ids);
  assert.equal(out.length, 250);
  assert.deepEqual(plain(client.requests.map((r) => r.filters[0].val.length).sort((a, b) => a - b)), [50, 100, 100]);
});

test('one failed batch of people does not lose the others', async () => {
  const client = fakeClient({ tables: { profile_directory: people(300) }, failRequests: [2] });
  const { api } = loadStorage(client);
  const out = await api.getDirectoryEntries(people(300).map((p) => p.id));
  assert.equal(out.length, 200);
});
