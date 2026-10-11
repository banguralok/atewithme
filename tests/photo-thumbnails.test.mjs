// Thumbnails (Step 3 / A5). A new photo is saved with a small copy beside it (`thumbPath`); card
// views link the small copy, the entry page and share cards the original; photos from before
// thumbnails, and thumbnails that cannot be saved or linked, fall back to the original.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fakeClient, loadStorage, plain, entryRows } from './helpers/fake-client.mjs';

const dataUrl = (text = 'x') => `data:image/jpeg;base64,${Buffer.from(text).toString('base64')}`;
const ENTRY = 'entry-1';
const OWNER = 'user-me';

// ---------- saving ----------
function savingClient({ failThumbs = 0 } = {}) {
  const uploads = [];
  const saved = [];
  let thumbFailures = failThumbs;
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: OWNER } } } }) },
    from: () => ({ upsert: async (row) => { saved.push(row); return { error: null }; } }),
    storage: { from: () => ({
      upload: async (path, blob, opts) => {
        if (/-thumb\.jpg$/.test(path) && thumbFailures > 0) { thumbFailures -= 1; return { error: { message: 'nope' } }; }
        uploads.push({ path, opts, type: blob.type });
        return { error: null };
      },
    }) },
  };
  return { client, uploads, saved };
}

test('a new photo is saved with its thumbnail beside it, in the same folder, cached for a year', async () => {
  const { client, uploads, saved } = savingClient();
  const { api } = loadStorage(client);
  const photo = { dataUrl: dataUrl('big'), thumbDataUrl: dataUrl('small'), width: 1024, height: 768, size: 3, caption: 'dinner' };
  assert.equal(await api.saveEntry({ id: ENTRY, photos: [photo] }), true);
  assert.equal(uploads.length, 2);
  const [original, thumb] = uploads;
  assert.match(original.path, new RegExp(`^${OWNER}/${ENTRY}/[0-9a-f-]{36}-photo\\.jpg$`));
  assert.equal(thumb.path, original.path.replace(/-photo\.jpg$/, '-thumb.jpg'), 'same folder, named after the original');
  assert.equal(original.opts.cacheControl, '31536000');
  assert.equal(thumb.opts.cacheControl, '31536000');
  assert.equal(original.opts.upsert, false);
  assert.equal(thumb.opts.upsert, true, 'a retried thumbnail upload is safe');
  const [row] = saved[0].photos;
  assert.deepEqual(plain(row), { path: original.path, width: 1024, height: 768, size: 3, caption: 'dinner', thumbPath: thumb.path });
});

test('the caller\'s photo remembers both paths, so saving again uploads nothing', async () => {
  const { client, uploads } = savingClient();
  const { api } = loadStorage(client);
  const photo = { dataUrl: dataUrl('big'), thumbDataUrl: dataUrl('small') };
  await api.saveEntry({ id: ENTRY, photos: [photo] });
  assert.ok(photo.path && photo.thumbPath);
  assert.equal(photo.thumbDataUrl, undefined, 'the thumbnail data is dropped once it is uploaded');
  const before = uploads.length;
  await api.saveEntry({ id: ENTRY, photos: [photo] });
  assert.equal(uploads.length, before);
});

test('a photo too small to need a thumbnail is saved exactly as before', async () => {
  const { client, uploads, saved } = savingClient();
  const { api } = loadStorage(client);
  await api.saveEntry({ id: ENTRY, photos: [{ dataUrl: dataUrl('tiny'), width: 400, height: 300, size: 1 }] });
  assert.equal(uploads.length, 1);
  assert.equal('thumbPath' in saved[0].photos[0], false);
});

test('if the thumbnail cannot be uploaded the photo still saves, and the next save tries again', async () => {
  const { client, uploads, saved } = savingClient({ failThumbs: 1 });
  const { api } = loadStorage(client);
  const photo = { dataUrl: dataUrl('big'), thumbDataUrl: dataUrl('small') };
  assert.equal(await api.saveEntry({ id: ENTRY, photos: [photo] }), true);
  assert.equal('thumbPath' in saved[0].photos[0], false, 'saved without a thumbnail, so the original is used');
  assert.ok(photo.thumbDataUrl, 'the thumbnail is kept for another try');
  await api.saveEntry({ id: ENTRY, photos: [photo] });
  assert.ok(saved[1].photos[0].thumbPath, 'the retry worked');
  assert.equal(uploads.filter((u) => /-photo\.jpg$/.test(u.path)).length, 1, 'the original was not uploaded twice');
});

test('a photo that already has a thumbnail keeps it when the entry is saved again', async () => {
  const { client, uploads, saved } = savingClient();
  const { api } = loadStorage(client);
  await api.saveEntry({ id: ENTRY, photos: [{ path: 'u/e/a-photo.jpg', thumbPath: 'u/e/a-thumb.jpg', width: 1, height: 1, size: 1, url: 'https://x', thumbUrl: 'https://y' }] });
  assert.equal(uploads.length, 0);
  assert.deepEqual(plain(saved[0].photos[0]), { path: 'u/e/a-photo.jpg', width: 1, height: 1, size: 1, caption: null, thumbPath: 'u/e/a-thumb.jpg' }, 'links are not saved');
});

// ---------- reading ----------
function mediaRows() {
  return entryRows(6).map((r, i) => ({
    ...r,
    photos: i === 5 ? [] : [
      i < 3
        ? { path: `u/${r.id}/p-photo.jpg`, thumbPath: `u/${r.id}/p-thumb.jpg`, width: 1024, height: 768 }   // new: has a thumbnail
        : { path: `u/${r.id}/old-photo.jpg`, width: 1024, height: 768 },                                  // from before thumbnails
      { path: `u/${r.id}/second-photo.jpg` },
    ],
  }));
}
function signing({ missing = [] } = {}) {
  const batches = [];
  const storage = { from: () => ({
    createSignedUrls: async (paths) => {
      batches.push(paths);
      return { data: paths.map((p) => (missing.includes(p) ? { path: p, signedUrl: null, error: 'gone' } : { path: p, signedUrl: `https://x/${p}` })), error: null };
    },
    createSignedUrl: async (p) => (missing.includes(p) ? { data: null, error: { message: 'gone' } } : { data: { signedUrl: `https://x/${p}` }, error: null }),
  }) };
  return { storage, batches };
}

test("cover mode links the thumbnail when there is one and the original when there is not", async () => {
  const rows = mediaRows();
  const { storage, batches } = signing();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'cover' });
  const signed = batches.flat();
  assert.equal(signed.length, 5, 'one link per entry that has a photo');
  assert.ok(signed.filter((p) => /-thumb\.jpg$/.test(p)).length === 3);
  assert.ok(signed.filter((p) => /old-photo\.jpg$/.test(p)).length === 2);
  assert.ok(!signed.some((p) => /second-photo/.test(p)), 'only the first photo');
  for (const e of list) {
    const row = rows.find((r) => r.id === e.id);
    const cover = e.photos[0];
    if (!cover) continue;
    if (row.photos[0].thumbPath) { assert.equal(cover.thumbUrl, `https://x/${row.photos[0].thumbPath}`); assert.equal(cover.url, null, 'the original is not linked'); }
    else { assert.equal(cover.thumbUrl, null); assert.equal(cover.url, `https://x/${row.photos[0].path}`); }
  }
});

test('a thumbnail that cannot be linked falls back to the original', async () => {
  const rows = mediaRows();
  const { storage } = signing({ missing: [`u/${rows[0].id}/p-thumb.jpg`] });
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'cover' });
  const e = list.find((x) => x.id === rows[0].id);
  assert.equal(e.photos[0].thumbUrl, null);
  assert.equal(e.photos[0].url, `https://x/u/${rows[0].id}/p-photo.jpg`);
});

test("'all' (the entry page) links originals only, never thumbnails", async () => {
  const rows = mediaRows();
  const { storage, batches } = signing();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'all' });
  assert.ok(!batches.flat().some((p) => /-thumb\.jpg$/.test(p)));
  list.forEach((e) => e.photos.forEach((p) => { assert.ok(p.url); assert.equal(p.thumbUrl, null); }));
});

test('attachCovers links the thumbnail by default and the original with { original: true }', async () => {
  const rows = mediaRows();
  const { storage, batches } = signing();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'none' });
  const withThumb = list.filter((e) => e.photos[0] && e.photos[0].thumbPath).slice(0, 2);
  await api.attachCovers(withThumb);
  assert.deepEqual(plain(batches.at(-1)), plain(withThumb.map((e) => e.photos[0].thumbPath)));
  withThumb.forEach((e) => { assert.ok(e.photos[0].thumbUrl); assert.equal(e.photos[0].url, null); });
  await api.attachCovers(withThumb);
  assert.equal(batches.length, 1, 'already linked: nothing more is signed');
  await api.attachCovers(withThumb, { original: true });
  assert.deepEqual(plain(batches.at(-1)), plain(withThumb.map((e) => e.photos[0].path)), 'the share cards get the full photo');
  withThumb.forEach((e) => assert.ok(e.photos[0].url));
  await api.attachCovers(withThumb, { original: true });
  assert.equal(batches.length, 2, 'and not twice');
});

test('attachCovers on a photo without a thumbnail links the original either way', async () => {
  const rows = mediaRows();
  const { storage, batches } = signing();
  const { api } = loadStorage(fakeClient({ tables: { entries: rows }, storage }));
  const list = await api.listEntries({ photos: 'none' });
  const old = list.find((e) => e.photos[0] && !e.photos[0].thumbPath);
  await api.attachCovers([old]);
  assert.equal(old.photos[0].url, `https://x/${old.photos[0].path}`);
  assert.equal(batches.length, 1);
  await api.attachCovers([old], { original: true });
  assert.equal(batches.length, 1, 'already has the original');
});

// ---------- making the thumbnail (js/labels.js) ----------
// LABELS_JS_PATH points the tests at another copy of labels.js (to check that they fail on an old one).
const LABELS_JS = readFileSync(process.env.LABELS_JS_PATH || new URL('../js/labels.js', import.meta.url), 'utf8');

function imageEnvironment({ failThumbCanvas = false } = {}) {
  const canvases = [];
  const context = vm.createContext({
    console,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    Image: class {
      set src(_) { setTimeout(() => this.onload && this.onload(), 0); }
    },
    document: {
      createElement: () => {
        const c = {
          width: 0, height: 0, drawn: null, quality: null,
          getContext() {
            if (failThumbCanvas && canvases[0] === c) throw new Error('no memory');   // the thumbnail is drawn first
            return { imageSmoothingQuality: null, drawImage: (img, x, y, w, h) => { c.drawn = [w, h]; } };
          },
          toDataURL(type, q) { c.quality = q; return `data:${type};base64,${'A'.repeat(Math.max(8, Math.round(c.width * c.height / 50)))}`; },
        };
        canvases.push(c);
        return c;
      },
    },
  });
  vm.runInContext(LABELS_JS, context);
  return { context, canvases };
}
async function compress(w, h, opts = {}, envOpts = {}) {
  const env = imageEnvironment(envOpts);
  // the fake Image reports the size we want
  env.context.Image = class { set src(_) { this.width = w; this.height = h; setTimeout(() => this.onload && this.onload(), 0); } };
  const result = await vm.runInContext('(file, o) => compressImageFile(file, o)', env.context)({ name: 'a.jpg', type: 'image/jpeg' }, opts);
  return { result, canvases: env.canvases };
}

test('a large landscape photo gets a 480 px thumbnail drawn from the full-size image', async () => {
  const { result, canvases } = await compress(4000, 3000);
  assert.equal(result.width, 1024); assert.equal(result.height, 768);
  assert.equal(result.thumbWidth, 480); assert.equal(result.thumbHeight, 360);
  assert.ok(result.thumbDataUrl.startsWith('data:image/jpeg;base64,'));
  assert.ok(result.thumbSize < result.size / 3, 'much smaller than the full copy');
  const thumbCanvas = canvases.find((c) => c.width === 480);
  assert.equal(thumbCanvas.quality, 0.7);
  assert.deepEqual(thumbCanvas.drawn, [480, 360]);
});

test('a portrait photo keeps its shape in the thumbnail', async () => {
  const { result } = await compress(3000, 4000);
  assert.equal(result.thumbWidth, 360); assert.equal(result.thumbHeight, 480);
});

test('a photo already 480 px or smaller gets no thumbnail', async () => {
  const { result } = await compress(480, 320);
  assert.equal(result.thumbDataUrl, undefined);
  assert.ok(result.dataUrl);
});

test('if making the thumbnail fails the photo still goes through without one', async () => {
  const { result } = await compress(4000, 3000, {}, { failThumbCanvas: true });
  assert.ok(result.dataUrl);
  assert.equal(result.thumbDataUrl, undefined);
});
