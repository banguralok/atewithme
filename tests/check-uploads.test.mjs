// The upload checker (supabase/functions/check-uploads/core.mjs, migration 057; audit 16.6): every stored file is judged by its real bytes,
// hidden details are cut out of pictures without touching the picture, and nothing is deleted over a doubt. Real bytes in, real bytes out;
// the database and Storage are fakes. The browser proof that a cleaned photo still looks the same is in the audit entry (18.77).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  handleRequest, inspect, detectKind, isPlainText, stripJpeg, stripPng, kindOfDeclared, ALLOWED_ORIGINS,
  MAX_REMOVALS_PER_RUN, MAX_FILES_PER_RUN, JOB,
} from '../supabase/functions/check-uploads/core.mjs';
import { ALLOWED_ORIGINS as DELETION_ORIGINS } from '../supabase/functions/run-scheduled-deletions/core.mjs';
import { ALLOWED_ORIGINS as PROXY_ORIGINS } from '../supabase/functions/gemini-proxy/core.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const bytes = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const hex = (u8) => Buffer.from(u8).toString('hex');
const has = (u8, text) => Buffer.from(u8).includes(Buffer.from(text, 'latin1'));

// ---------- fixtures: pictures built byte by byte ----------
const u16 = (n) => [(n >> 8) & 255, n & 255];
const segment = (marker, body) => [0xff, marker, ...u16(body.length + 2), ...body];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

// Exif block with an orientation and a GPS position (the position is the sentence "GPS 40.7128 N 74.0060 W" so a test can look for it)
function exifBlock({ orientation = 1, little = false, gps = true } = {}) {
  const w16 = (n) => (little ? [n & 255, (n >> 8) & 255] : [(n >> 8) & 255, n & 255]);
  const w32 = (n) => (little ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const gpsText = ascii('GPS 40.7128 N 74.0060 W');
  const entries = 1 + (gps ? 1 : 0);
  const ifd0Length = 2 + entries * 12 + 4;
  const gpsOffset = 8 + ifd0Length;
  const tiff = [
    ...ascii(little ? 'II' : 'MM'), ...w16(42), ...w32(8),
    ...w16(entries),
    ...w16(0x0112), ...w16(3), ...w32(1), ...w16(orientation), 0, 0,
    ...(gps ? [...w16(0x8825), ...w16(4), ...w32(1), ...w32(gpsOffset)] : []),
    ...w32(0),
    ...(gps ? gpsText : []),
  ];
  return segment(0xe1, [...ascii('Exif\0\0'), ...tiff]);
}

const JFIF = segment(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const ICC = segment(0xe2, [...ascii('ICC_PROFILE\0'), 1, 1, 9, 9, 9, 9]);
const MPF = segment(0xe2, [...ascii('MPF\0'), 7, 7, 7, 7]);
const XMP = segment(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/\0'), ...ascii('<x:xmpmeta>GPS 40.7128 N</x:xmpmeta>')]);
const IPTC = segment(0xed, [...ascii('Photoshop 3.0\0'), 1, 2, 3]);
const COMMENT = segment(0xfe, ascii('taken at the corner of Main and 5th'));
const ADOBE = segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
const DQT = segment(0xdb, [0, ...new Array(64).fill(8)]);
const SOF = segment(0xc0, [8, ...u16(16), ...u16(16), 1, 1, 0x11, 0]);
const DHT = segment(0xc4, [0, ...new Array(16).fill(0), 0]);
const SOS = segment(0xda, [1, 1, 0, 0, 63, 0]);
const SCAN = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78, 0xff, 0x00, 0x9a];   // data with stuffed FF 00 and a restart marker
const EOI = [0xff, 0xd9];
const jpeg = (...middle) => bytes([0xff, 0xd8], ...middle, DQT, SOF, DHT, SOS, SCAN, EOI);
const jpegWithTrailer = (trailer, ...middle) => bytes([0xff, 0xd8], ...middle, DQT, SOF, DHT, SOS, SCAN, EOI, trailer);

const crcless = (type, data) => [...[(data.length >>> 24) & 255, (data.length >> 16) & 255, (data.length >> 8) & 255, data.length & 255], ...ascii(type), ...data, 0, 0, 0, 0];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (...chunks) => bytes(PNG_SIG, crcless('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), ...chunks, crcless('IDAT', [1, 2, 3, 4]), crcless('IEND', []));

const HEIC = bytes([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic', new Array(40).fill(7));
const PDF = bytes('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
const DOCX = bytes('PK', [3, 4], new Array(26).fill(0), '[Content_Types].xml', new Array(20).fill(1), 'word/document.xml', new Array(20).fill(2));
const ZIP_ONLY = bytes('PK', [3, 4], new Array(26).fill(0), 'notes.txt', new Array(20).fill(1));
const OLE = bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], new Array(60).fill(3));
const HTML = bytes('<html><script>alert(document.cookie)</script></html>');
const EXE = bytes('MZ', [0x90, 0, 3, 0, 0, 0, 4, 0], new Array(40).fill(0));

// ---------- what a file really is ----------

test('the real kind comes from the first bytes, whatever the label says', () => {
  assert.equal(detectKind(jpeg(JFIF)), 'jpeg');
  assert.equal(detectKind(png()), 'png');
  assert.equal(detectKind(HEIC), 'heic');
  assert.equal(detectKind(PDF), 'pdf');
  assert.equal(detectKind(OLE), 'doc');
  assert.equal(detectKind(bytes('{\\rtf1\\ansi hello')), 'doc');
  assert.equal(detectKind(DOCX), 'docx');
  assert.equal(detectKind(ZIP_ONLY), null, 'a zip that is not a Word file is nothing the bucket allows');
  assert.equal(detectKind(HTML), null);
  assert.equal(detectKind(EXE), null);
  assert.equal(detectKind(bytes([0, 0, 0, 24], 'ftypavif', new Array(30).fill(0))), null, 'AVIF is not on the list');
  assert.equal(detectKind(bytes()), null);
});

test('plain text has no signature: no NUL byte (or a UTF-16 byte-order mark) passes, binaries do not', () => {
  assert.ok(isPlainText(bytes('2 eggs\n1 cup flour\n')));
  assert.ok(isPlainText(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x0a])), 'an old Windows-1252 file with an accent');
  assert.ok(isPlainText(Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0x62, 0x00])), 'UTF-16 with a byte-order mark');
  assert.equal(isPlainText(EXE), false);
  assert.equal(isPlainText(Uint8Array.from([0x61, 0x00, 0x62])), false);
});

test('the declared type maps to a kind, with parameters ignored', () => {
  assert.equal(kindOfDeclared('image/jpeg'), 'jpeg');
  assert.equal(kindOfDeclared('text/plain;charset=UTF-8'), 'text');
  assert.equal(kindOfDeclared('IMAGE/PNG'), 'png');
  assert.equal(kindOfDeclared('text/html'), null);
  assert.equal(kindOfDeclared(undefined), null);
});

test('an impostor is removed: a web page, a program or a zip labelled as a photo or a document', () => {
  for (const [name, file, label] of [['html', HTML, 'image/jpeg'], ['exe', EXE, 'image/png'], ['zip', ZIP_ONLY, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['empty', bytes(), 'image/jpeg'], ['binary as text', EXE, 'text/plain']]) {
    const v = inspect(file, label);
    assert.equal(v.outcome, 'removed', name);
    assert.equal(v.detected, null, name);
  }
});

test('a real file of an allowed kind with the wrong label is kept (nothing to gain by deleting it), and the log says so', () => {
  const v = inspect(PDF, 'image/png');
  assert.equal(v.outcome, 'ok');
  assert.equal(v.detected, 'pdf');
  assert.match(v.note, /declared as png/);
  assert.equal(inspect(jpeg(JFIF), 'application/octet-stream').outcome, 'ok');
  assert.match(inspect(jpeg(JFIF), 'application/octet-stream').note, /not on the list/);
});

test('genuine documents and text pass; HEIC is verified but its hidden details cannot be removed here', () => {
  assert.equal(inspect(PDF, 'application/pdf').outcome, 'ok');
  assert.equal(inspect(OLE, 'application/msword').outcome, 'ok');
  assert.equal(inspect(DOCX, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').outcome, 'ok');
  assert.equal(inspect(bytes('flour, eggs'), 'text/plain').outcome, 'ok');
  const heic = inspect(HEIC, 'image/heic');
  assert.equal(heic.outcome, 'not_stripped');
  assert.equal(heic.detected, 'heic');
});

// ---------- JPEG ----------

test('a JPEG with GPS, a camera description, XMP, IPTC, a comment and trailing bytes comes out without any of it', () => {
  const trailer = bytes('PK', [3, 4], ascii('SECRET second picture with GPS 40.7128 N'));
  const input = jpegWithTrailer(trailer, JFIF, exifBlock({ orientation: 1 }), XMP, IPTC, COMMENT, MPF);
  const v = inspect(input, 'image/jpeg');
  assert.equal(v.outcome, 'stripped');
  const out = v.bytes;
  for (const gone of ['GPS 40.7128', 'Exif', 'xmpmeta', 'ns.adobe.com', 'Photoshop', 'Main and 5th', 'MPF', 'SECRET']) assert.equal(has(out, gone), false, `still there: ${gone}`);
  assert.match(v.note, /Exif/);
  assert.match(v.note, /XMP/);
  assert.match(v.note, /IPTC/);
  assert.match(v.note, /comment/);
  assert.match(v.note, /after the end of the picture/);
  assert.ok(out.length < input.length);
  assert.equal(detectKind(out), 'jpeg');
});

test('the picture itself is copied byte for byte: the compressed data, the tables and the frame header are untouched', () => {
  const input = jpeg(JFIF, exifBlock({ orientation: 1 }), COMMENT);
  const out = stripJpeg(input).bytes;
  const core = bytes(DQT, SOF, DHT, SOS, SCAN, EOI);
  assert.equal(hex(out.subarray(out.length - core.length)), hex(core));
});

test('the colour information stays: the JFIF header, the colour profile and the Adobe colour flag', () => {
  const out = stripJpeg(jpeg(JFIF, ICC, ADOBE, exifBlock(), MPF)).bytes;
  assert.ok(has(out, 'JFIF'));
  assert.ok(has(out, 'ICC_PROFILE'));
  assert.ok(has(out, 'Adobe'));
  assert.equal(has(out, 'MPF'), false);
});

test('the rotation flag survives so a raw phone photo does not turn sideways: orientation 6 in, orientation 6 out, nothing else of the Exif', () => {
  for (const little of [false, true]) {
    for (const orientation of [2, 3, 6, 8]) {
      const out = stripJpeg(jpeg(JFIF, exifBlock({ orientation, little }), XMP)).bytes;
      assert.equal(has(out, 'GPS'), false);
      const at = Buffer.from(out).indexOf(Buffer.from('Exif\0\0', 'latin1'));
      assert.ok(at > 0, 'a small Exif block with the rotation is there');
      const block = out.subarray(at - 4, at + 30);                   // marker, length, "Exif\0\0", 20 bytes of TIFF
      assert.equal(hex(block.subarray(0, 4)), 'ffe10022', 'the block is exactly the 34-byte rotation-only block');
      // read it back with the checker's own reader: stripping the output again changes nothing
      assert.equal(stripJpeg(out).changed, false);
      assert.equal(out[at + 6 + 8 + 2 + 9], orientation, `orientation ${orientation} (${little ? 'little' : 'big'}-endian input)`);
    }
  }
});

test('orientation 1 (the default) is not written back at all', () => {
  const out = stripJpeg(jpeg(JFIF, exifBlock({ orientation: 1 }))).bytes;
  assert.equal(has(out, 'Exif'), false);
});

test('a JPEG with no hidden details is NOT rewritten: the same bytes, so what the app made is untouched', () => {
  for (const clean of [jpeg(JFIF), jpeg(JFIF, ICC), jpeg(), jpeg(ADOBE)]) {
    const r = stripJpeg(clean);
    assert.equal(r.changed, false);
    assert.equal(r.bytes, clean, 'the very same array');
    assert.equal(inspect(clean, 'image/jpeg').outcome, 'ok');
  }
});

test('cleaning is stable: cleaning a cleaned file changes nothing, so a rewritten file is never rewritten again', () => {
  const once = stripJpeg(jpeg(JFIF, ICC, exifBlock({ orientation: 6 }), XMP, COMMENT)).bytes;
  const twice = stripJpeg(once);
  assert.equal(twice.changed, false);
  assert.equal(hex(twice.bytes), hex(once));
  const noJfif = stripJpeg(jpeg(exifBlock({ orientation: 8 }))).bytes;
  assert.equal(stripJpeg(noJfif).changed, false);
});

test('a JPEG whose inside cannot be read is left alone, never deleted: cut off, no picture, or a broken segment', () => {
  const whole = jpeg(JFIF, exifBlock());
  const cutOff = whole.subarray(0, whole.length - 8);                       // lost its end
  const noScan = bytes([0xff, 0xd8], JFIF, DQT, SOF, EOI);
  const brokenLength = bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xf0, 1, 2, 3]);
  const garbage = bytes([0xff, 0xd8, 0xff], new Array(50).fill(0x42));
  for (const [name, file] of [['cut off', cutOff], ['no scan', noScan], ['broken length', brokenLength], ['garbage', garbage]]) {
    const v = inspect(file, 'image/jpeg');
    assert.equal(v.outcome, 'kept_unparsed', name);
    assert.equal(v.detected, 'jpeg', name);
    assert.equal(v.bytes, undefined, name);
  }
});

test('a progressive JPEG (several scans) is walked to its real end', () => {
  const input = bytes([0xff, 0xd8], JFIF, exifBlock(), DQT, segment(0xc2, [8, ...u16(16), ...u16(16), 1, 1, 0x11, 0]), DHT, SOS, SCAN, DHT, SOS, SCAN, EOI, ascii('TRAILING'));
  const r = stripJpeg(input);
  assert.equal(r.changed, true);
  assert.equal(has(r.bytes, 'TRAILING'), false);
  assert.equal(Buffer.from(r.bytes).filter((b) => b === 0xda).length >= 2, true, 'both scans are still there');
});

// ---------- PNG ----------

test('a PNG loses its text, Exif, time stamp, unknown chunks and trailing bytes; the picture chunks stay', () => {
  const input = bytes(PNG_SIG, crcless('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]), crcless('iCCP', ascii('profile')), crcless('tEXt', ascii('Comment\0GPS 40.7128 N')),
    crcless('eXIf', ascii('MM\0*GPS 40.7128')), crcless('tIME', [7, 234, 1, 1, 1, 1, 1]), crcless('zzZz', ascii('sneaky')), crcless('pHYs', [0, 0, 0, 1, 0, 0, 0, 1, 1]),
    crcless('IDAT', [9, 9, 9]), crcless('IEND', []), ascii('TRAILING GPS'));
  const v = inspect(input, 'image/png');
  assert.equal(v.outcome, 'stripped');
  for (const gone of ['GPS', 'eXIf', 'tEXt', 'tIME', 'zzZz', 'sneaky', 'TRAILING']) assert.equal(has(v.bytes, gone), false, gone);
  for (const kept of ['IHDR', 'iCCP', 'pHYs', 'IDAT', 'IEND']) assert.ok(has(v.bytes, kept), kept);
  assert.equal(stripPng(v.bytes).changed, false, 'stable');
});

test('a PNG with nothing hidden is not rewritten; a cut-off or malformed one is left alone', () => {
  const clean = png(crcless('pHYs', [0, 0, 0, 1, 0, 0, 0, 1, 1]));
  assert.equal(stripPng(clean).bytes, clean);
  assert.equal(inspect(clean, 'image/png').outcome, 'ok');
  assert.equal(inspect(clean.subarray(0, clean.length - 5), 'image/png').outcome, 'kept_unparsed');
  assert.equal(inspect(bytes(PNG_SIG, crcless('IDAT', [1])), 'image/png').outcome, 'kept_unparsed', 'must start with IHDR');
  assert.equal(inspect(bytes(PNG_SIG, [0xff, 0xff, 0xff, 0xff], 'IHDR'), 'image/png').outcome, 'kept_unparsed', 'a length past the end');
});

// ---------- the run ----------

function fakeProject({ queue = [], files = {}, admin = false, secretOk = true, signedIn = true, running = [], current = true, removeFails = false,
  uploadFails = false, downloadFails = [], listFails = false, recordFails = false } = {}) {
  const log = { rpc: [], inserts: [], updates: [], removed: [], uploaded: [], recorded: [], audit: [], downloads: [] };
  const chain = (table, op) => {
    const q = { table, filters: [] };
    const api = {
      select() { return api; }, eq() { return api; }, is() { return api; }, gt() { return api; }, limit() { return api; },
      single: async () => ({ data: { id: 'run-1' }, error: null }),
      then(resolve) { resolve({ data: table === 'job_runs' && op === 'select' ? running : null, error: null }); },
    };
    return api;
  };
  const client = (key) => ({
    rpc: async (name, args) => {
      log.rpc.push(name);
      if (name === 'verify_cron_secret') return { data: secretOk };
      if (name === 'bb_is_admin') return { data: admin };
      if (name === 'pending_upload_checks') return listFails ? { data: null, error: { message: 'boom' } } : { data: queue, error: null };
      if (name === 'upload_check_current') return { data: current };
      if (name === 'record_upload_check') { if (recordFails) return { error: { message: 'no write' } }; log.recorded.push(args); return { data: null }; }
      if (name === 'prune_upload_checks') return { data: 0 };
      return { data: null };
    },
    auth: { getUser: async () => (signedIn ? { data: { user: { id: 'admin-1' } }, error: null } : { data: {}, error: { message: 'no' } }) },
    from: (table) => ({
      select: () => chain(table, 'select'),
      insert: (row) => { (table === 'admin_audit_log' ? log.audit : log.inserts).push({ table, row }); return chain(table, 'insert'); },
      update: (fields) => { log.updates.push({ table, fields }); return chain(table, 'update'); },
    }),
    storage: {
      from: () => ({
        download: async (name) => {
          log.downloads.push(name);
          if (downloadFails.includes(name)) return { data: null, error: { message: 'gone' } };
          const f = files[name];
          return f ? { data: new Blob([f]), error: null } : { data: null, error: { message: 'not found' } };
        },
        remove: async (names) => { if (removeFails) return { data: [], error: { message: 'refused' } }; log.removed.push(...names); return { data: names.map((n) => ({ name: n })), error: null }; },
        upload: async (name, body, options) => { if (uploadFails) return { error: { message: 'refused' } }; log.uploaded.push({ name, body, options }); return { error: null }; },
      }),
    },
  });
  const env = (n) => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' }[n]);
  return { log, deps: { env, createClient: client } };
}
const item = (name, declared = 'image/jpeg', over = {}) => ({ object_id: `id-${name}`, name, declared, size: 1000, updated_at: '2026-11-11T10:00:00Z', cache_control: 'max-age=31536000', ...over });
const call = (project, { headers = {}, body } = {}) => handleRequest(
  new Request('https://x.supabase.co/functions/v1/check-uploads', { method: 'POST', headers: { 'x-cron-secret': 's'.repeat(40), ...headers }, body: body ? JSON.stringify(body) : undefined }), project.deps);

test('the scheduler with a wrong secret is refused and nothing is listed; with no credentials at all, refused too', async () => {
  const p = fakeProject({ secretOk: false });
  assert.equal((await call(p)).status, 401);
  assert.ok(!p.log.rpc.includes('pending_upload_checks'));
  const q = fakeProject();
  const r = await handleRequest(new Request('https://x.supabase.co/f', { method: 'POST' }), q.deps);
  assert.equal(r.status, 401);
});

test('a signed-in person who is not an admin is refused; an admin gets in; the scheduler can never ask for a preview', async () => {
  const notAdmin = fakeProject({ admin: false });
  assert.equal((await call(notAdmin, { headers: { 'x-cron-secret': '', Authorization: 'Bearer t' } })).status, 403);
  const signedOut = fakeProject({ signedIn: false });
  assert.equal((await call(signedOut, { headers: { 'x-cron-secret': '', Authorization: 'Bearer t' } })).status, 401);
  const asAdmin = fakeProject({ admin: true, queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': jpeg(JFIF) } });
  const ok = await call(asAdmin, { headers: { 'x-cron-secret': '', Authorization: 'Bearer t' }, body: { dryRun: true } });
  assert.equal((await ok.json()).dryRun, true);
  assert.equal(asAdmin.log.audit[0].row.action, 'upload_check.preview');
  const cron = fakeProject({ queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': jpeg(JFIF) } });
  assert.equal((await (await call(cron, { body: { dryRun: true } })).json()).dryRun, false, 'a body from the scheduler is ignored');
});

test('nothing waiting: it answers at once, leaves no row in the run log and only tidies', async () => {
  const p = fakeProject({ queue: [] });
  const body = await (await call(p)).json();
  assert.deepEqual(body, { ok: true, dryRun: false, checked: 0 });
  assert.equal(p.log.inserts.length, 0);
  assert.ok(p.log.rpc.includes('prune_upload_checks'));
});

test('a clean photo is read and recorded as fine, and its bytes are never written back', async () => {
  const p = fakeProject({ queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': jpeg(JFIF) } });
  const body = await (await call(p)).json();
  assert.equal(body.counts.ok, 1);
  assert.equal(p.log.uploaded.length, 0);
  assert.equal(p.log.removed.length, 0);
  assert.equal(p.log.recorded[0].p_outcome, 'ok');
  assert.equal(p.log.inserts[0].row.job, JOB);
});

test('a photo with GPS is rewritten in place, same name, with its own type and cache time, and the record says what was removed (not the values)', async () => {
  const dirty = jpeg(JFIF, exifBlock({ orientation: 6 }), XMP);
  const p = fakeProject({ queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': dirty } });
  await call(p);
  assert.equal(p.log.uploaded.length, 1);
  const w = p.log.uploaded[0];
  assert.equal(w.name, 'u/e/a.jpg');
  assert.equal(w.options.upsert, true);
  assert.equal(w.options.contentType, 'image/jpeg');
  assert.equal(w.options.cacheControl, '31536000');
  assert.equal(has(w.body, 'GPS'), false);
  assert.equal(p.log.recorded[0].p_outcome, 'stripped');
  assert.doesNotMatch(p.log.recorded[0].p_note, /40\.7128/);
});

test('an impostor is removed from Storage and logged; a doubtful picture is left in place', async () => {
  const p = fakeProject({
    queue: [item('u/e/fake.jpg'), item('u/e/cut.jpg')],
    files: { 'u/e/fake.jpg': HTML, 'u/e/cut.jpg': jpeg(JFIF).subarray(0, 40) },
  });
  const body = await (await call(p)).json();
  assert.deepEqual(p.log.removed, ['u/e/fake.jpg']);
  assert.equal(body.counts.removed, 1);
  assert.equal(body.counts.kept_unparsed, 1);
  assert.equal(p.log.uploaded.length, 0);
  assert.deepEqual(p.log.recorded.map((r) => r.p_outcome), ['removed', 'kept_unparsed']);
});

test('the brake: more than five removals in one run holds the rest and marks the run failed, so a bug cannot mass-delete photos', async () => {
  const names = Array.from({ length: 8 }, (_, i) => `u/e/f${i}.jpg`);
  const p = fakeProject({ queue: names.map((n) => item(n)), files: Object.fromEntries(names.map((n) => [n, HTML])) });
  const body = await (await call(p)).json();
  assert.equal(p.log.removed.length, MAX_REMOVALS_PER_RUN);
  assert.equal(body.braked, true);
  assert.equal(body.ok, false);
  assert.equal(p.log.recorded.length, MAX_REMOVALS_PER_RUN, 'the held ones are not marked as checked, so they come round again');
  assert.equal(p.log.updates.at(-1).fields.ok, false);
  assert.match(p.log.updates.at(-1).fields.error, /Look at the run detail/);
});

test('a file that changed while it was being read is not touched', async () => {
  const p = fakeProject({ queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': HTML }, current: false });
  const body = await (await call(p)).json();
  assert.equal(p.log.removed.length, 0);
  assert.equal(p.log.recorded.length, 0);
  assert.equal(body.results[0].outcome, 'skipped');
  const q = fakeProject({ queue: [item('u/e/b.jpg')], files: { 'u/e/b.jpg': jpeg(JFIF, exifBlock()) }, current: false });
  await call(q);
  assert.equal(q.log.uploaded.length, 0);
});

test('a preview changes nothing and records nothing, but reports what it would do', async () => {
  const p = fakeProject({ admin: true, queue: [item('u/e/fake.jpg'), item('u/e/gps.jpg')], files: { 'u/e/fake.jpg': HTML, 'u/e/gps.jpg': jpeg(JFIF, exifBlock()) } });
  const body = await (await call(p, { headers: { 'x-cron-secret': '', Authorization: 'Bearer t' }, body: { dryRun: true } })).json();
  assert.equal(body.dryRun, true);
  assert.deepEqual(body.results.map((r) => r.outcome), ['removed', 'stripped']);
  assert.equal(p.log.removed.length + p.log.uploaded.length + p.log.recorded.length, 0);
});

test('a file it cannot read, or cannot write or remove, is counted as an error and tried again later, never recorded as checked', async () => {
  const p = fakeProject({ queue: [item('u/e/a.jpg'), item('u/e/b.jpg'), item('u/e/c.jpg')],
    files: { 'u/e/b.jpg': jpeg(JFIF, exifBlock()), 'u/e/c.jpg': HTML }, downloadFails: ['u/e/a.jpg'], uploadFails: true, removeFails: true });
  const body = await (await call(p)).json();
  assert.equal(body.counts.error, 3);
  assert.equal(p.log.recorded.length, 0);
  assert.equal(body.ok, false);
  const failedRecord = fakeProject({ queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': jpeg(JFIF) }, recordFails: true });
  assert.equal((await (await call(failedRecord)).json()).counts.error, 1);
});

test('a file over the size ceiling is not read into memory, and is recorded as such', async () => {
  const p = fakeProject({ queue: [item('u/e/huge.jpg', 'image/jpeg', { size: 50 * 1024 * 1024 })], files: {} });
  const body = await (await call(p)).json();
  assert.equal(p.log.downloads.length, 0);
  assert.equal(body.counts.too_large, 1);
});

test('one real run at a time', async () => {
  const p = fakeProject({ queue: [item('u/e/a.jpg')], files: { 'u/e/a.jpg': jpeg(JFIF) }, running: [{ id: 'other' }] });
  const r = await call(p);
  assert.equal(r.status, 409);
  assert.equal(p.log.downloads.length, 0);
});

test('it asks for at most the per-run number of files, only ones still for two minutes', async () => {
  let asked;
  const p = fakeProject({ queue: [] });
  const original = p.deps.createClient;
  p.deps.createClient = (...a) => { const c = original(...a); const r = c.rpc; c.rpc = async (n, args) => { if (n === 'pending_upload_checks') asked = args; return r(n, args); }; return c; };
  await call(p);
  assert.deepEqual(asked, { p_min_age: '2 minutes', p_limit: MAX_FILES_PER_RUN });
});

test('the three functions agree on which websites may call them', () => {
  assert.deepEqual(ALLOWED_ORIGINS, DELETION_ORIGINS);
  assert.deepEqual(ALLOWED_ORIGINS, PROXY_ORIGINS);
});

// ---------- the migration and the wiring ----------

const SQL = read('supabase/migrations/057_check_uploads.sql');
const INDEX = read('supabase/functions/check-uploads/index.ts');

test('057: the check log is closed to the app, goes with the person, and the lists are for the service role only', () => {
  assert.match(SQL, /alter table public\.upload_checks enable row level security;\s*revoke all on public\.upload_checks from anon, authenticated;/);
  assert.match(SQL, /owner_id\s+uuid references auth\.users \(id\) on delete cascade/);
  assert.doesNotMatch(SQL, /create policy[^;]*upload_checks/i);
  for (const sig of ['pending_upload_checks(interval, integer)', 'upload_check_current(uuid, timestamptz)',
    'record_upload_check(uuid, text, text, text, text, text, timestamptz)', 'prune_upload_checks()']) {
    assert.ok(SQL.includes(`revoke all on function public.${sig} from public, anon, authenticated;`), `${sig} revoked`);
    assert.ok(SQL.includes(`grant execute on function public.${sig} to service_role;`), `${sig} granted to the service role only`);
  }
  assert.match(SQL, /revoke all on function public\.call_upload_check\(\) from public, anon, authenticated;/);
  assert.equal((SQL.match(/security definer set search_path = ''/g) || []).length, 5, 'every function pins its search path');
});

test('057: only the photos bucket, only files that have been still for a while, and a changed file is looked at again', () => {
  assert.match(SQL, /o\.bucket_id = 'photos'/);
  assert.match(SQL, /o\.updated_at > c\.object_updated_at/);
  assert.match(SQL, /greatest\(o\.created_at, o\.updated_at\) < now\(\) - greatest\(coalesce\(p_min_age, interval '2 minutes'\), interval '1 minute'\)/);
});

test('057: the job runs every ten minutes through the same secrets as the deletion sweep, and a missing one is reported once a day', () => {
  assert.match(SQL, /cron\.schedule\('check-uploads', '\*\/10 \* \* \* \*'/);
  for (const name of ['sweep_url', 'sweep_anon_key', 'cron_secret']) assert.ok(SQL.includes(`name = '${name}'`), name);
  assert.match(SQL, /replace\(v_url, 'run-scheduled-deletions', 'check-uploads'\)/);
  assert.match(SQL, /r\.started_at > now\(\) - interval '1 day'\) then/);
  assert.match(SQL, /insert into public\.job_runs \(job, triggered_by, ok, finished_at, error\)\s+values \('check-uploads', 'cron'/);
});

test('the function is deployed as two files with the gateway check on, and wires Deno to the tested core', () => {
  assert.match(INDEX, /import \{ handleRequest \} from '\.\/core\.mjs';/);
  assert.match(INDEX, /Deno\.serve/);
  assert.match(INDEX, /BOTH files/);
});
