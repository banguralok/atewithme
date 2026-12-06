// The date a photo was taken, and where, read from the picture itself (audit item "photo date and place from metadata").
//
// Everything here happens on the person's own device. The original file is read in the browser, a few bytes of it, and what comes
// out is only held in memory for the entry editor to use (js/capture.js): at once, with an Undo, where nothing the person set would
// be overwritten (a new entry's day; an entry with no place), and otherwise only offered ("Use this date", "Use this place").
// Nothing is uploaded by this file, nothing is kept on the photo, and the picture that is saved is still the shrunk, redrawn copy
// with no hidden data in it (js/labels.js compressImageFile; the upload check in supabase/functions/check-uploads removes anything
// left). Looking up the address for a place is done by the editor, not here: it sends the position to OpenStreetMap (the same
// lookup as the "Here" button), which is why the Privacy Policy sentence must be live before the switch is on.
//
// What it reads: the Exif block of a JPEG (the APP1 segment) or of a HEIC/HEIF picture (an item inside the container). Exif
// holds DateTimeOriginal (wall-clock time, no time zone) and, if the camera was allowed to record it, a GPS position. iPhones in
// the browser's file picker often leave the position out (the picker has a Location switch) and sometimes the whole Exif block;
// then this returns nothing and the editor simply stays as it was. It never throws.
//
// The switch: PHOTO_META_ON below. It stays false until the Privacy Policy sentence about this is live (tests/photo-metadata.test.mjs
// refuses a build where it is true and the sentence is missing).
const AteWithMePhotoMeta = (() => {
  const PHOTO_META_ON = false;
  const READ_BYTES = 256 * 1024;      // the Exif block of a photo is in the first part of the file
  const MAX_EXIF_BYTES = 1024 * 1024; // an Exif item bigger than this is not worth reading

  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

  // ---------- small readers over a Uint8Array, every one bounds-checked ----------
  function u16(b, o, le) { return (o >= 0 && o + 2 <= b.length) ? (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]) : null; }
  function u32(b, o, le) {
    if (o < 0 || o + 4 > b.length) return null;
    return le ? (b[o] + b[o + 1] * 256 + b[o + 2] * 65536 + b[o + 3] * 16777216) : (b[o] * 16777216 + b[o + 1] * 65536 + b[o + 2] * 256 + b[o + 3]);
  }
  function ascii(b, o, n) {
    if (o < 0 || n < 0 || o + n > b.length) return null;
    let s = '';
    for (let i = 0; i < n; i++) { if (b[o + i] === 0) break; s += String.fromCharCode(b[o + i]); }
    return s;
  }

  // The bytes of one IFD entry's value, or null when they lie outside the buffer.
  function entryValue(b, tiff, entryAt, le) {
    const type = u16(b, entryAt + 2, le);
    const count = u32(b, entryAt + 4, le);
    const size = TYPE_SIZE[type];
    if (type === null || count === null || !size || count > 1000) return null;
    const total = size * count;
    const at = total <= 4 ? entryAt + 8 : (u32(b, entryAt + 8, le) === null ? -1 : tiff + u32(b, entryAt + 8, le));
    if (at < 0 || at + total > b.length) return null;
    return { type, count, at };
  }

  // Walks one IFD and returns { tag: value-descriptor }.
  function readIfd(b, tiff, ifdOffset, le) {
    const out = {};
    const start = tiff + ifdOffset;
    const n = u16(b, start, le);
    if (n === null || n > 500) return out;
    for (let i = 0; i < n; i++) {
      const at = start + 2 + i * 12;
      const tag = u16(b, at, le);
      if (tag === null) break;
      const v = entryValue(b, tiff, at, le);
      if (v) { v.raw = u32(b, at + 8, le); out[tag] = v; }
    }
    return out;
  }

  function rational(b, o, le) {
    const num = u32(b, o, le); const den = u32(b, o + 4, le);
    if (num === null || den === null || den === 0) return null;
    return num / den;
  }

  function degrees(b, v, le) {
    if (!v || v.type !== 5 || v.count !== 3) return null;
    const d = rational(b, v.at, le); const m = rational(b, v.at + 8, le); const s = rational(b, v.at + 16, le);
    if (d === null || m === null || s === null) return null;
    return d + m / 60 + s / 3600;
  }

  // "2026:12:03 20:42:11" -> { date: '2026-12-03', time: '20:42' }; null for anything that is not a real, past date.
  function parseExifDate(text, now) {
    const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(text || ''));
    if (!m) return null;
    const [year, month, day, hour, minute] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
    if (year < 2000 || month < 1 || month > 12 || hour > 23 || minute > 59 || Number(m[6]) > 59) return null;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day < 1 || day > daysInMonth) return null;
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    // a photo cannot be from tomorrow; one day of slack covers a camera clock set in another time zone
    const today = now instanceof Date ? now : new Date();
    const limit = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const limitText = `${limit.getFullYear()}-${String(limit.getMonth() + 1).padStart(2, '0')}-${String(limit.getDate()).padStart(2, '0')}`;
    if (date > limitText) return null;
    return { date, time: `${m[4]}:${m[5]}` };
  }

  // The Exif TIFF structure, starting at `tiff` inside `b`.
  function parseTiff(b, tiff, now) {
    const result = { date: null, time: null, coords: null };
    const order = ascii(b, tiff, 2);
    const le = order === 'II';
    if ((order !== 'II' && order !== 'MM') || u16(b, tiff + 2, le) !== 42) return result;
    const ifd0Offset = u32(b, tiff + 4, le);
    if (ifd0Offset === null) return result;
    const ifd0 = readIfd(b, tiff, ifd0Offset, le);

    if (ifd0[0x8769] && ifd0[0x8769].raw !== null) {
      const exif = readIfd(b, tiff, ifd0[0x8769].raw, le);
      for (const tag of [0x9003, 0x9004]) {   // DateTimeOriginal, then DateTimeDigitized
        const v = exif[tag];
        if (!v || v.type !== 2) continue;
        const parsed = parseExifDate(ascii(b, v.at, v.count), now);
        if (parsed) { result.date = parsed.date; result.time = parsed.time; break; }
      }
    }

    if (ifd0[0x8825] && ifd0[0x8825].raw !== null) {
      const gps = readIfd(b, tiff, ifd0[0x8825].raw, le);
      const latRef = gps[1] && gps[1].type === 2 ? ascii(b, gps[1].at, 1) : null;
      const lonRef = gps[3] && gps[3].type === 2 ? ascii(b, gps[3].at, 1) : null;
      let lat = degrees(b, gps[2], le);
      let lon = degrees(b, gps[4], le);
      if (lat !== null && lon !== null && (latRef === 'N' || latRef === 'S') && (lonRef === 'E' || lonRef === 'W')) {
        if (latRef === 'S') lat = -lat;
        if (lonRef === 'W') lon = -lon;
        const real = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        if (real && !(lat === 0 && lon === 0)) result.coords = { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 };
      }
    }
    return result;
  }

  // ---------- JPEG: the Exif block is the APP1 segment that starts "Exif\0\0" ----------
  function fromJpeg(b, now) {
    if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
    let o = 2;
    while (o + 4 <= b.length) {
      if (b[o] !== 0xFF) return null;
      const marker = b[o + 1];
      if (marker === 0xFF) { o += 1; continue; }        // fill byte
      if (marker === 0xDA || marker === 0xD9) return null; // the picture itself starts: no Exif before it
      if ((marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { o += 2; continue; }
      const len = u16(b, o + 2, false);
      if (len === null || len < 2) return null;
      if (marker === 0xE1 && ascii(b, o + 4, 4) === 'Exif' && b[o + 8] === 0 && b[o + 9] === 0) {
        return parseTiff(b.subarray(0, Math.min(b.length, o + 2 + len)), o + 10, now);
      }
      o += 2 + len;
    }
    return null;
  }

  // ---------- HEIC / HEIF: ISO base media boxes; the Exif is an item named in `iinf` and located by `iloc` ----------
  function boxes(b, start, end) {
    const list = [];
    let o = start;
    while (o + 8 <= end) {
      let size = u32(b, o, false);
      const type = ascii(b, o + 4, 4);
      let header = 8;
      if (size === 1) { const hi = u32(b, o + 8, false); const lo = u32(b, o + 12, false); if (hi === null || lo === null || hi > 0) break; size = lo; header = 16; }
      else if (size === 0) size = end - o;
      if (size < header || o + size > end) { if (type === 'meta' && o + header <= end) { list.push({ type, body: o + header, end }); } break; }
      list.push({ type, body: o + header, end: o + size });
      o += size;
    }
    return list;
  }

  // Where the Exif item's bytes are in the file: { offset, length }, or null.
  function heicExifLocation(b) {
    const top = boxes(b, 0, b.length);
    if (!top.some((x) => x.type === 'ftyp')) return null;
    const meta = top.find((x) => x.type === 'meta');
    if (!meta) return null;
    const inner = boxes(b, meta.body + 4, meta.end);   // meta is a "full box": 4 bytes of version and flags first
    const iinf = inner.find((x) => x.type === 'iinf');
    const iloc = inner.find((x) => x.type === 'iloc');
    if (!iinf || !iloc) return null;

    // which item is the Exif?
    let exifId = null;
    const iinfVersion = b[iinf.body];
    let at = iinf.body + 4 + (iinfVersion === 0 ? 2 : 4);
    for (const infe of boxes(b, at, iinf.end)) {
      if (infe.type !== 'infe') continue;
      const version = b[infe.body];
      if (version < 2) continue;
      const id = version === 2 ? u16(b, infe.body + 4, false) : u32(b, infe.body + 4, false);
      const typeAt = infe.body + 4 + (version === 2 ? 2 : 4) + 2;
      if (ascii(b, typeAt, 4) === 'Exif') { exifId = id; break; }
    }
    if (exifId === null) return null;

    // where is that item?
    const version = b[iloc.body];
    const sizes = u16(b, iloc.body + 4, false);
    if (sizes === null) return null;
    const offsetSize = sizes >> 12; const lengthSize = (sizes >> 8) & 15; const baseSize = (sizes >> 4) & 15;
    const indexSize = version === 1 || version === 2 ? sizes & 15 : 0;
    const num = (o, n) => (n === 0 ? 0 : n === 4 ? u32(b, o, false) : n === 8 ? (u32(b, o, false) === 0 ? u32(b, o + 4, false) : null) : null);
    let p = iloc.body + 6;
    let itemCount;
    if (version < 2) { itemCount = u16(b, p, false); p += 2; } else { itemCount = u32(b, p, false); p += 4; }
    if (itemCount === null || itemCount > 5000) return null;
    for (let i = 0; i < itemCount; i++) {
      let id;
      if (version < 2) { id = u16(b, p, false); p += 2; } else { id = u32(b, p, false); p += 4; }
      let method = 0;                                   // construction method: 0 = an offset into the file itself
      if (version === 1 || version === 2) { const m = u16(b, p, false); method = m === null ? -1 : m & 15; p += 2; }
      p += 2;                                           // data reference index
      const base = num(p, baseSize); p += baseSize;
      const extents = u16(b, p, false); p += 2;
      if (id === null || base === null || extents === null || extents > 50) return null;
      let first = null;
      for (let e = 0; e < extents; e++) {
        if (indexSize) p += indexSize;
        const off = num(p, offsetSize); p += offsetSize;
        const len = num(p, lengthSize); p += lengthSize;
        if (off === null || len === null) return null;
        if (first === null) first = { offset: base + off, length: len };
      }
      if (id === exifId && method === 0 && first && first.length > 8 && first.length <= MAX_EXIF_BYTES) return first;
    }
    return null;
  }

  // The Exif item starts with a 4-byte count of bytes to skip before the TIFF header.
  function parseHeicExifItem(item, now) {
    const skip = u32(item, 0, false);
    if (skip === null || 4 + skip + 8 > item.length) return null;
    return parseTiff(item, 4 + skip, now);
  }

  // ---------- the public entry points ----------
  function readBlob(blob) {
    if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(blob);
    });
  }

  function tidy(found) {
    if (!found || (!found.date && !found.coords)) return {};
    return { takenOn: found.date || null, takenTime: found.time || null, coords: found.coords || null };
  }

  // Reads a File (the ORIGINAL the person picked, before any conversion or redraw). Resolves { takenOn, takenTime, coords } with
  // whatever the picture holds, or {} when it holds nothing usable. Never rejects.
  async function read(file, now) {
    try {
      if (!file || typeof file.slice !== 'function') return {};
      const head = new Uint8Array(await readBlob(file.slice(0, READ_BYTES)));
      if (head[0] === 0xFF && head[1] === 0xD8) return tidy(fromJpeg(head, now));
      const location = heicExifLocation(head);
      if (!location) return {};
      const item = new Uint8Array(await readBlob(file.slice(location.offset, location.offset + location.length)));
      return tidy(parseHeicExifItem(item, now));
    } catch (err) {
      return {};
    }
  }

  function isOn() { return PHOTO_META_ON === true; }

  return { read, isOn, fromJpeg, heicExifLocation, parseHeicExifItem, parseTiff, parseExifDate, PHOTO_META_ON };
})();
