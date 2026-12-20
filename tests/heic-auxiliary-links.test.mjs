// HEIC photos from newer iPhones (2026-12-06: the owner's own files from an iPhone 16 Pro, all four of which the app refused with
// "format not supported"). Their "iref" box links extra pictures and metadata to the main picture with "auxl" and "cdsc"
// references, and the old libheif inside heic2any then refuses the whole file. js/labels.js hideHeicAuxiliaryLinks renames those two
// reference types in a COPY of the bytes (same length, nothing moves) and normalizeToDecodableImage tries once more with that copy.
// Proved here: only those two types change and only in the copy; garbage and damaged files never throw; the retry happens only after
// a "not supported" answer, only once, and an ordinary conversion is untouched. (The real files are not in the repository; they were
// run through the real converter in the browser, see audit row 18.84.)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const LABELS = readFileSync(new URL('../js/labels.js', import.meta.url), 'utf8');
const enc = (s) => Array.from(s, (c) => c.charCodeAt(0));
const u32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u16 = (v) => [(v >> 8) & 255, v & 255];
const box = (type, payload) => [...u32(8 + payload.length), ...enc(type), ...payload];
const ref = (type, from, to) => box(type, [...u16(from), ...u16(to.length), ...to.flatMap(u16)]);

// ftyp, then meta holding an iinf stand-in and an iref with the given links, then a little "picture data"
function heic(links, { withIref = true } = {}) {
  const iref = withIref ? box('iref', [0, 0, 0, 0, ...links.flatMap(([t, f, to]) => ref(t, f, to))]) : [];
  const meta = box('meta', [0, 0, 0, 0, ...box('hdlr', new Array(20).fill(1)), ...iref, ...box('pitm', [0, 0, 0, 0, 0, 49])]);
  return Uint8Array.from([...box('ftyp', [...enc('heic'), 0, 0, 0, 0, ...enc('mif1')]), ...meta, ...box('mdat', [9, 8, 7, 6, 5, 4, 3, 2, 1, 0])]);
}
const LINKS = [['dimg', 49, [1, 2, 3]], ['auxl', 50, [49]], ['thmb', 51, [49]], ['cdsc', 52, [49]], ['auxl', 53, [49]]];

const sandbox = (heic2any) => {
  const calls = [];
  const ctx = vm.createContext({ document: {}, window: {}, Blob, Uint8Array, Array, Error, heic2any: heic2any && ((arg) => { calls.push(arg); return heic2any(arg, calls.length); }) });
  const api = vm.runInContext(`${LABELS}\n;({ hideHeicAuxiliaryLinks, normalizeToDecodableImage })`, ctx);
  return { api, calls };
};
const typesAt = (bytes) => { const out = []; for (let i = 0; i + 4 <= bytes.length; i++) { const t = String.fromCharCode(...bytes.subarray(i, i + 4)); if (['auxl', 'cdsc', 'thmb', 'dimg', 'zzzz'].includes(t)) out.push(t); } return out; };

test('the "auxl" and "cdsc" links are renamed in a copy; "dimg", "thmb" and every other byte stay', () => {
  const { api } = sandbox();
  const original = heic(LINKS);
  const before = Uint8Array.from(original);
  const cleaned = api.hideHeicAuxiliaryLinks(original);
  assert.ok(cleaned, 'something was renamed');
  assert.deepEqual([...original], [...before], 'the original bytes are not touched');
  assert.equal(cleaned.length, original.length, 'the same length, so no offset moves');
  assert.deepEqual(typesAt(cleaned), ['dimg', 'zzzz', 'thmb', 'zzzz', 'zzzz']);
  const changed = [...cleaned].map((v, i) => (v !== original[i] ? i : -1)).filter((i) => i >= 0);
  assert.equal(changed.length, 12, 'three links x four type bytes, nothing else');
});

test('a file with nothing to hide, no iref, no meta, or no HEIC structure gives null', () => {
  const { api } = sandbox();
  assert.equal(api.hideHeicAuxiliaryLinks(heic([['dimg', 49, [1]], ['thmb', 50, [49]]])), null, 'only ordinary links');
  assert.equal(api.hideHeicAuxiliaryLinks(heic([], { withIref: false })), null, 'no iref');
  assert.equal(api.hideHeicAuxiliaryLinks(Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), null, 'a JPEG');
  assert.equal(api.hideHeicAuxiliaryLinks(new Uint8Array(0)), null);
  assert.equal(api.hideHeicAuxiliaryLinks(null), null);
  assert.equal(api.hideHeicAuxiliaryLinks('text'), null);
});

test('damaged files never throw: every prefix, and bytes bent at random', () => {
  const { api } = sandbox();
  const good = heic(LINKS);
  for (let n = 0; n <= good.length; n++) api.hideHeicAuxiliaryLinks(good.slice(0, n));
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  for (let i = 0; i < 500; i++) {
    const bent = good.slice();
    bent[rnd() % bent.length] = rnd() & 255; bent[rnd() % bent.length] = rnd() & 255;
    const result = api.hideHeicAuxiliaryLinks(bent);
    if (result) assert.equal(result.length, bent.length);
  }
});

// ---------- the retry ----------
const fileOf = (bytes) => ({ name: 'IMG_0001.HEIC', type: 'image/heic', arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

test('an ordinary conversion is done once, with the original file', async () => {
  const { api, calls } = sandbox(async () => new Blob(['jpeg']));
  const file = fileOf(heic(LINKS));
  const out = await api.normalizeToDecodableImage(file);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].blob, file, 'the original file, not a copy');
  assert.equal(await out.text(), 'jpeg');
});

test('"not supported" on the original: tries once more with the links hidden, and uses that result', async () => {
  const { api, calls } = sandbox(async (arg, n) => {
    if (n === 1) throw { code: 2, message: 'ERR_LIBHEIF format not supported' };
    return new Blob(['from the copy']);
  });
  const file = fileOf(heic(LINKS));
  const out = await api.normalizeToDecodableImage(file);
  assert.equal(calls.length, 2);
  assert.deepEqual(typesAt(await bytesOf(calls[1].blob)), ['dimg', 'zzzz', 'thmb', 'zzzz', 'zzzz'], 'the second try got the copy with the links hidden');
  assert.equal(await out.text(), 'from the copy');
});

test('still "not supported" after the retry: the old explanation, after exactly two tries', async () => {
  const { api, calls } = sandbox(async () => { throw { code: 2, message: 'ERR_LIBHEIF format not supported' }; });
  await assert.rejects(api.normalizeToDecodableImage(fileOf(heic(LINKS))), /isn't supported by any in-browser HEIC converter/);
  assert.equal(calls.length, 2);
});

test('"not supported" with nothing to hide: no retry, the old explanation', async () => {
  const { api, calls } = sandbox(async () => { throw { code: 2, message: 'ERR_LIBHEIF format not supported' }; });
  await assert.rejects(api.normalizeToDecodableImage(fileOf(heic([['dimg', 49, [1]]]))), /isn't supported by any in-browser HEIC converter/);
  assert.equal(calls.length, 1);
});

test('any other failure is reported as it was, with no retry', async () => {
  const { api, calls } = sandbox(async () => { throw { code: 1, message: 'out of memory' }; });
  await assert.rejects(api.normalizeToDecodableImage(fileOf(heic(LINKS))), /HEIC conversion failed: out of memory/);
  assert.equal(calls.length, 1);
});

test('a file that cannot be read for the retry gives the old explanation, not a crash', async () => {
  const { api } = sandbox(async () => { throw { code: 2, message: 'ERR_LIBHEIF format not supported' }; });
  const file = { name: 'a.heic', type: 'image/heic', arrayBuffer: async () => { throw new Error('gone'); } };
  await assert.rejects(api.normalizeToDecodableImage(file), /isn't supported by any in-browser HEIC converter/);
});

test('a JPEG is passed straight through', async () => {
  const { api, calls } = sandbox(async () => new Blob(['x']));
  const jpeg = { name: 'a.jpg', type: 'image/jpeg' };
  assert.equal(await api.normalizeToDecodableImage(jpeg), jpeg);
  assert.equal(calls.length, 0);
});
