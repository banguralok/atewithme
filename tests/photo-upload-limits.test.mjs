// What a person may upload (audit items 5.3 / 5.4 / 16.6): pictures are JPEG, PNG or HEIC, five per
// entry; videos are links only; the "attach a file" box also takes PDF, Word and plain text. The
// storage bucket enforces the same list on the server (supabase/migrations/028), so these tests
// also check that the app's list and the migration's list say the same thing -- otherwise the app
// would offer a file the server then refuses in the middle of a save.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadStorage, plain } from './helpers/fake-client.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const LABELS_JS = read('js/labels.js');
const CAPTURE_JS = read('js/capture.js');
const MIGRATION = read('supabase/migrations/028_photo_storage_limits.sql');

// labels.js is a plain script; run it with just enough of a browser around it to load.
function loadLabels() {
  const context = vm.createContext({ console, document: { addEventListener() {} }, window: {} });
  return vm.runInContext(`${LABELS_JS}\n;({ isAcceptedPhotoFile, acceptedAttachmentType, ATTACHMENT_TYPES_BY_EXTENSION })`, context);
}
const { isAcceptedPhotoFile, acceptedAttachmentType, ATTACHMENT_TYPES_BY_EXTENSION } = loadLabels();
const file = (name, type = '') => ({ name, type });

// ---------- which pictures are accepted ----------
test('JPEG, PNG and HEIC/HEIF pictures are accepted, however the browser labels them', () => {
  for (const f of [
    file('a.jpg', 'image/jpeg'), file('a.jpeg', 'image/jpeg'), file('a.jpg', 'image/jpg'),
    file('a.png', 'image/png'),
    file('IMG_1.heic', 'image/heic'), file('IMG_1.heif', 'image/heif'),
    file('IMG_1.HEIC', ''),                                 // desktop browsers often report no type for HEIC
    file('IMG_1.heic', 'application/octet-stream'),
    file('x.JPG', ''), file('x.PNG', ''),
  ]) assert.equal(isAcceptedPhotoFile(f), true, `${f.name} (${f.type || 'no type'}) should be accepted`);
});

test('every other kind of file is turned away as a photo', () => {
  for (const f of [
    file('a.webp', 'image/webp'), file('a.gif', 'image/gif'), file('a.svg', 'image/svg+xml'),
    file('a.tiff', 'image/tiff'), file('a.bmp', 'image/bmp'), file('a.dng', ''),
    file('a.dng', 'image/x-adobe-dng'),                       // ProRAW
    file('clip.mp4', 'video/mp4'), file('clip.mov', 'video/quicktime'), file('clip.mov', ''),
    file('menu.pdf', 'application/pdf'), file('notes.txt', 'text/plain'),
    file('run.exe', ''), file('noextension', ''), file('', ''),
  ]) assert.equal(isAcceptedPhotoFile(f), false, `${f.name} (${f.type || 'no type'}) should be turned away`);
});

test('a type the browser DOES report wins over the file name', () => {
  assert.equal(isAcceptedPhotoFile(file('holiday.jpg', 'image/webp')), false, 'a WebP renamed .jpg is still a WebP');
  assert.equal(isAcceptedPhotoFile(file('holiday.png', 'video/mp4')), false);
});

// ---------- the attach-a-file box ----------
test('the attach-a-file box takes pictures of those three kinds plus PDF, Word and plain text', () => {
  assert.equal(acceptedAttachmentType(file('r.pdf', 'application/pdf')), 'application/pdf');
  assert.equal(acceptedAttachmentType(file('r.doc', 'application/msword')), 'application/msword');
  assert.equal(acceptedAttachmentType(file('r.txt', 'text/plain')), 'text/plain');
  assert.equal(acceptedAttachmentType(file('r.jpg', 'image/jpg')), 'image/jpeg');
  assert.equal(acceptedAttachmentType(file('r.HEIC', '')), 'image/heic');
  // some systems label a Word file "octet-stream" or nothing: the name decides, and the answer is the real type
  assert.equal(acceptedAttachmentType(file('recipe.docx', '')), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(acceptedAttachmentType(file('recipe.docx', 'application/octet-stream')), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
});

test('the attach-a-file box turns away video, other pictures, archives and programs', () => {
  for (const f of [file('c.mp4', 'video/mp4'), file('c.gif', 'image/gif'), file('c.webp', 'image/webp'), file('c.svg', 'image/svg+xml'),
    file('a.zip', 'application/zip'), file('a.exe', ''), file('a.html', 'text/html'), file('a.js', 'text/javascript')]) {
    assert.equal(acceptedAttachmentType(f), null, `${f.name} (${f.type || 'no type'})`);
  }
});

// ---------- the app's list and the server's list are the same list ----------
test('the migration allows exactly the kinds the app accepts, and nothing else', () => {
  const list = /allowed_mime_types\s*=\s*array\[([^\]]*)\]/s.exec(MIGRATION);
  assert.ok(list, 'migration 028 sets allowed_mime_types');
  const server = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  const app = [...new Set(Object.values(ATTACHMENT_TYPES_BY_EXTENSION))].sort();
  assert.deepEqual(server, app);
  assert.ok(!server.some((t) => t.startsWith('video/')), 'no video type is allowed');
  assert.ok(!server.includes('image/svg+xml'), 'SVG can carry script and is not allowed');
});

test('the migration limits a file to 2 MB, above the app\'s own largest upload (a 1.5 MB attachment)', () => {
  assert.match(MIGRATION, /file_size_limit\s*=\s*2097152/);
  const attach = /MAX_FILE_BYTES = ([\d.]+) \* 1024 \* 1024/.exec(CAPTURE_JS);
  assert.ok(attach && Number(attach[1]) * 1024 * 1024 < 2097152, 'the largest file the app allows fits under the bucket limit');
});

// ---------- the editor ----------
test('five photos per entry, and no way left to upload a video file', () => {
  assert.match(CAPTURE_JS, /const MAX_PHOTOS = 5;/);
  assert.doesNotMatch(CAPTURE_JS, /mv-upload|mv-input|MAX_VIDEO_FILE_BYTES|accept="video\//, 'the clip-upload button and input are gone');
  assert.match(CAPTURE_JS, /id="mv-link"/, 'pasting a video link still works');
  assert.match(CAPTURE_JS, /id="mv-add"/);
});

test('the editor uses the shared allow-list for photos and attachments', () => {
  assert.match(CAPTURE_JS, /looksLikeImage = isAcceptedPhotoFile/);
  assert.match(CAPTURE_JS, /acceptedAttachmentType\(file\)/);
});

test('the photo picker still says image/* -- naming heic there would hand iPhone users raw HEIC', () => {
  // With image/* an iPhone converts HEIC to JPEG before the page ever sees it, which avoids the
  // in-browser HEIC converter (and its failure on newer HDR photos). Listing image/heic in the
  // picker's accept would switch that conversion off. The allow-list is applied after picking.
  const entryHtml = read('entry.html');
  assert.match(entryHtml, /<input type="file" id="cap-photo-input" accept="image\/\*" multiple hidden>/);
  assert.match(CAPTURE_JS, /id="d-file" accept="image\/\*,\.pdf,\.doc,\.docx,\.txt"/);
});

// ---------- saving ----------
function savingClient() {
  const uploads = [];
  const saved = [];
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'user-me' } } } }) },
    from: () => ({ upsert: async (row) => { saved.push(row); return { error: null }; } }),
    storage: { from: () => ({ upload: async (path, blob, opts) => { uploads.push({ path, type: blob.type, opts }); return { error: null }; } }) },
  };
  return { client, uploads, saved };
}
const b64 = (text) => Buffer.from(text).toString('base64');

test('an attached Word file the browser could not label is stored under its real type', async () => {
  const { client, uploads, saved } = savingClient();
  const { api } = loadStorage(client);
  const ok = await api.saveEntry({ id: 'e1', photos: [], videos: [], ingredientsFile: { name: 'recipe.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 5, dataUrl: `data:application/octet-stream;base64,${b64('hello')}` } });
  assert.equal(ok, true);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.match(saved[0].ingredients_file.path, /recipe\.docx$/);
});

test('an unlabelled file with a name the list does not know stays unlabelled, so the server refuses it', async () => {
  const { client, uploads } = savingClient();
  const { api } = loadStorage(client);
  await api.saveEntry({ id: 'e1', photos: [], videos: [], ingredientsFile: { name: 'tool.exe', type: '', size: 5, dataUrl: `data:application/octet-stream;base64,${b64('hello')}` } });
  assert.equal(uploads[0].type, 'application/octet-stream');
});

test('a photo is still stored as the JPEG it was made into', async () => {
  const { client, uploads } = savingClient();
  const { api } = loadStorage(client);
  await api.saveEntry({ id: 'e1', photos: [{ dataUrl: `data:image/jpeg;base64,${b64('jpeg')}`, width: 10, height: 10, size: 4 }], videos: [] });
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].type, 'image/jpeg');
});

test('a video file waiting to be uploaded is dropped without an upload; links and already-stored videos stay', async () => {
  const { client, uploads, saved } = savingClient();
  const { api } = loadStorage(client);
  const ok = await api.saveEntry({
    id: 'e1', photos: [], ingredientsFile: null,
    videos: [
      { kind: 'file', name: 'clip.mp4', type: 'video/mp4', size: 9, dataUrl: `data:video/mp4;base64,${b64('video')}` },   // started before videos became links only
      { kind: 'link', url: 'https://youtu.be/abc' },
      { kind: 'file', name: 'old.mp4', type: 'video/mp4', size: 9, path: 'user-me/e1/old.mp4' },                          // already stored: kept and still plays
    ],
  });
  assert.equal(ok, true, 'the save itself still succeeds');
  assert.equal(uploads.length, 0, 'no video is sent to storage');
  assert.deepEqual(plain(saved[0].videos.map((v) => (v.kind === 'link' ? v.url : v.path))), ['https://youtu.be/abc', 'user-me/e1/old.mp4']);
});
