// Builds small, hand-made pictures for tests/photo-metadata.test.mjs: the Exif block (little or big endian), wrapped as a JPEG or as a
// HEIC container. Nothing here reads a real photo, so the tests hold no one's picture or place.
const enc = (s) => Array.from(s, (c) => c.charCodeAt(0));

export function tiffBytes({ le = true, date = '2026:12:03 20:42:11', dateTag = 0x9003, gps = null, noExifIfd = false } = {}) {
  const out = [];
  const w16 = (v) => { out.push(...(le ? [v & 255, (v >> 8) & 255] : [(v >> 8) & 255, v & 255])); };
  const w32 = (v) => { const b = [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; out.push(...(le ? b : b.reverse())); };
  const entry = (tag, type, count, value) => { w16(tag); w16(type); w32(count); w32(value); };
  const inline2 = (tag, ch) => { w16(tag); w16(2); w32(2); const b = [ch.charCodeAt(0), 0, 0, 0]; out.push(...b); };

  out.push(...enc(le ? 'II' : 'MM')); w16(42); w32(8);
  const ifd0Entries = (noExifIfd ? 0 : 1) + (gps ? 1 : 0);
  const ifd0Size = 2 + 12 * ifd0Entries + 4;
  const exifAt = 8 + ifd0Size;
  const exifSize = noExifIfd ? 0 : 2 + 12 + 4;
  const gpsAt = exifAt + exifSize;
  const gpsSize = gps ? 2 + 12 * 4 + 4 : 0;
  const dataAt = gpsAt + gpsSize;
  const dateAt = dataAt; const latAt = dateAt + 20; const lonAt = latAt + 24;

  w16(ifd0Entries);
  if (!noExifIfd) entry(0x8769, 4, 1, exifAt);
  if (gps) entry(0x8825, 4, 1, gpsAt);
  w32(0);
  if (!noExifIfd) { w16(1); entry(dateTag, 2, 20, dateAt); w32(0); }
  if (gps) {
    w16(4);
    inline2(1, gps.latRef); entry(2, 5, 3, latAt); inline2(3, gps.lonRef); entry(4, 5, 3, lonAt);
    w32(0);
  }
  const dateBytes = enc(date); while (dateBytes.length < 20) dateBytes.push(0);
  out.push(...dateBytes.slice(0, 20));
  const rationals = (list) => list.forEach(([n, d]) => { w32(n); w32(d); });
  if (gps) { rationals(gps.lat); rationals(gps.lon); }
  return Uint8Array.from(out);
}

export function jpegWith(tiff) {
  const jfif = [0xFF, 0xE0, 0x00, 0x10, ...enc('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const payload = tiff ? [...enc('Exif'), 0, 0, ...tiff] : [];
  const len = payload.length + 2;
  const app1 = tiff ? [0xFF, 0xE1, (len >> 8) & 255, len & 255, ...payload] : [];
  return Uint8Array.from([0xFF, 0xD8, ...jfif, ...app1, 0xFF, 0xDA, 0x00, 0x02, 1, 2, 3, 0xFF, 0xD9]);
}

const u32be = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u16be = (v) => [(v >> 8) & 255, v & 255];
const box = (type, payload) => [...u32be(8 + payload.length), ...enc(type), ...payload];

// A HEIC-shaped file: ftyp, meta (iinf + iloc), then mdat holding `padBefore` bytes of "picture" and the Exif item after them.
export function heicWith(tiff, { padBefore = 100, ilocVersion = 0, method = 0, exifType = 'Exif' } = {}) {
  const infe = (id, type) => box('infe', [2, 0, 0, 0, ...u16be(id), 0, 0, ...enc(type), 0]);
  const iinf = box('iinf', [0, 0, 0, 0, ...u16be(2), ...infe(1, 'hvc1'), ...infe(2, exifType)]);
  const exifItem = [...u32be(6), ...enc('Exif'), 0, 0, ...tiff];
  const ilocFor = (mdatStart) => {
    const item = (id, off, len) => (ilocVersion === 0
      ? [...u16be(id), ...u16be(0), ...u16be(1), ...u32be(off), ...u32be(len)]
      : [...u16be(id), ...u16be(method), ...u16be(0), ...u16be(1), ...u32be(off), ...u32be(len)]);
    const body = [ilocVersion, 0, 0, 0, 0x44, 0x00, ...u16be(2), ...item(1, mdatStart, padBefore), ...item(2, mdatStart + padBefore, exifItem.length)];
    return box('iloc', body);
  };
  const ftyp = box('ftyp', [...enc('heic'), 0, 0, 0, 0, ...enc('mif1'), ...enc('heic')]);
  const metaSize = box('meta', [0, 0, 0, 0, ...iinf, ...ilocFor(0)]).length;
  const mdatStart = ftyp.length + metaSize + 8;
  const meta = box('meta', [0, 0, 0, 0, ...iinf, ...ilocFor(mdatStart)]);
  const mdat = box('mdat', [...new Array(padBefore).fill(7), ...exifItem]);
  return Uint8Array.from([...ftyp, ...meta, ...mdat]);
}

export const SAMPLE_GPS = { latRef: 'N', lat: [[12, 1], [58, 1], [3050, 100]], lonRef: 'E', lon: [[77, 1], [35, 1], [1200, 100]] };
