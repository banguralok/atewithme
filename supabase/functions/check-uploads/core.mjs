// Checks every file stored in the "photos" bucket by what it REALLY is, not by what the uploader said it was (audit 16.6,
// migration 057). Run every ten minutes by the scheduler, or by an admin.
//
// Why it exists. The bucket already refuses files over 2 MB and file types outside a short list (migration 028), but Storage
// believes the type the uploader declares, and the app's own tidying (a photo is redrawn on the phone before it is sent, which
// drops the camera's hidden details) is a courtesy of the app, not a rule of the server. A person calling the storage API
// directly could store any bytes under an allowed label, and a raw camera photo keeps its exact GPS position and device details.
//
// What it does, for each file nobody has checked yet (or whose bytes changed since):
//   * works out the real kind from the first bytes: JPEG, PNG, HEIC/HEIF, PDF, Word (.doc / .docx) or plain text;
//   * a file that is none of those is REMOVED (an impostor: the app can never produce one), and the removal is logged;
//   * a JPEG or PNG that carries hidden details (Exif, GPS, XMP, IPTC, comments, text chunks, a thumbnail, anything after the
//     end of the picture) is rewritten WITHOUT them. This is not a re-encode: the picture's own bytes are copied untouched, so
//     it looks exactly the same. The one thing kept is a JPEG's rotation flag, because without it a raw phone photo would show
//     sideways. A photo the app made itself carries none of this and is never rewritten (its bytes stay identical);
//   * a file whose first bytes say it is a picture but whose inside cannot be read (cut off, odd) is LEFT as it is and logged:
//     never deleted over a doubt;
//   * HEIC is checked but its hidden details cannot be removed here (it would need a full HEIC reader); logged as "not_stripped".
// A brake stops a run that would remove more than MAX_REMOVALS_PER_RUN files: that is a bug or an attack to look at, not a clean-up.
//
// Who may start it: the scheduler (shared secret in x-cron-secret, checked through public.verify_cron_secret()) or a signed-in
// admin, exactly as run-scheduled-deletions. An admin may ask for a preview ({"dryRun": true}): everything is looked at and
// reported, nothing is changed or recorded. The scheduler can never ask for one.
//
// The logic lives here, apart from index.ts, so tests/check-uploads.test.mjs can run it in Node against a fake database.

export const PHOTOS_BUCKET = 'photos';
export const JOB = 'check-uploads';
export const MAX_FILES_PER_RUN = 20;
export const MAX_REMOVALS_PER_RUN = 5;
export const MIN_AGE = '2 minutes';                 // a file is judged only once it has been still this long (an upload in flight is not)
export const MAX_FILE_BYTES = 3 * 1024 * 1024;      // the bucket's own limit is 2 MB; anything bigger is not read into memory
export const OVERLAP_WINDOW_MS = 10 * 60 * 1000;    // a run still unfinished after this is treated as dead, not as running
export const TIME_BUDGET_MS = 100 * 1000;           // stop starting new files after this long (the platform allows about 150 s)
export const DEFAULT_CACHE_SECONDS = '3600';

// Same list and rule as supabase/functions/gemini-proxy and run-scheduled-deletions (tests check the three agree).
export const ALLOWED_ORIGINS = [
  'https://atewithme.netlify.app',
  'https://atewithme.com',
  'https://www.atewithme.com',
];
const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/[a-z0-9-]+--atewithme\.netlify\.app$/,        // Netlify branch and preview deploys
  /^http:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$/,        // a developer's own machine
];

export function originAllowed(origin, extra) {
  if (typeof origin !== 'string' || !origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin))) return true;
  const more = String(extra || '').split(',').map((o) => o.trim()).filter(Boolean);
  return more.includes(origin);
}

export function corsFor(req, env) {
  const headers = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const origin = req.headers.get('origin');
  if (originAllowed(origin, env('ALLOWED_ORIGINS'))) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function jsonResponse(obj, status, cors) {
  return new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

const messageOf = (e) => String((e && e.message) || e);

// ---------- what a file really is ----------

// The type names the bucket accepts (migration 028), mapped to the kind of file they promise.
const KIND_BY_MIME = {
  'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/pjpeg': 'jpeg',
  'image/png': 'png',
  'image/heic': 'heic', 'image/heif': 'heic', 'image/heic-sequence': 'heic', 'image/heif-sequence': 'heic',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/plain': 'text',
};
const CANONICAL_MIME = {
  jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', text: 'text/plain',
};
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);

export function kindOfDeclared(mime) {
  const base = String(mime || '').split(';')[0].trim().toLowerCase();
  return KIND_BY_MIME[base] || null;
}

const at = (b, i) => (i >= 0 && i < b.length ? b[i] : -1);
const hasSignature = (b, sig, from = 0) => sig.every((v, i) => at(b, from + i) === v);
function ascii(b, from, to) {
  let s = '';
  for (let i = from; i < to && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}
function indexOfAscii(b, text, limit = b.length) {
  const end = Math.min(b.length, limit) - text.length;
  outer: for (let i = 0; i <= end; i++) {
    for (let j = 0; j < text.length; j++) if (b[i + j] !== text.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

// The kind the first bytes say, or null. Plain text has no signature, so it is decided separately (isPlainText).
export function detectKind(b) {
  if (hasSignature(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (hasSignature(b, PNG_SIGNATURE)) return 'png';
  if (ascii(b, 4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(b, 8, 12))) return 'heic';
  if (indexOfAscii(b, '%PDF-', 1024) >= 0) return 'pdf';
  if (hasSignature(b, OLE_SIGNATURE) || ascii(b, 0, 6) === '{\\rtf1') return 'doc';
  if (hasSignature(b, [0x50, 0x4b, 0x03, 0x04]) && indexOfAscii(b, '[Content_Types].xml') >= 0 && indexOfAscii(b, 'word/') >= 0) return 'docx';
  return null;
}

// Plain text has no magic bytes. The test is deliberately lenient (an old Windows file in a legacy encoding must pass): no NUL
// byte anywhere, which every executable, archive and picture has, or a UTF-16 byte-order mark.
export function isPlainText(b) {
  if (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) return true;
  for (let i = 0; i < b.length; i++) if (b[i] === 0) return false;
  return true;
}

// ---------- JPEG: copy the picture, drop the hidden details ----------

const JPEG_KEEP_ALWAYS = new Set([0xe0, 0xee]);   // APP0 (JFIF header), APP14 (Adobe colour transform)
function jpegSegmentKept(marker, b, start, end) {
  if (JPEG_KEEP_ALWAYS.has(marker)) return true;
  if (marker === 0xe2) return ascii(b, start, start + 12) === 'ICC_PROFILE\0';   // colour profile kept; the multi-picture index is not
  if (marker >= 0xe1 && marker <= 0xef) return false;                             // Exif, XMP, IPTC, other application data
  if (marker === 0xfe) return false;                                             // comments
  return true;                                                                    // everything that makes the picture
}

// The rotation flag out of an Exif block (1 when there is none or it cannot be read).
function exifOrientation(b, start, end) {
  if (ascii(b, start, start + 6) !== 'Exif\0\0') return 1;
  const t = start + 6;
  const little = ascii(b, t, t + 2) === 'II';
  if (!little && ascii(b, t, t + 2) !== 'MM') return 1;
  const u16 = (i) => (i + 2 <= end ? (little ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]) : -1);
  const u32 = (i) => (i + 4 <= end ? (little ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] * 0x1000000)) : (b[i] * 0x1000000 + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3])) : -1);
  if (u16(t + 2) !== 42) return 1;
  const ifd = t + u32(t + 4);
  const count = u16(ifd);
  if (count < 0 || count > 512) return 1;
  for (let n = 0; n < count; n++) {
    const entry = ifd + 2 + n * 12;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const v = u16(entry + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

// A minimal Exif block holding the rotation flag and nothing else (34 bytes).
function orientationOnlyExif(value) {
  return Uint8Array.from([
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,               // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,   // big-endian TIFF header, first block at offset 8
    0x00, 0x01,                                       // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, value, 0x00, 0x00,   // Orientation, SHORT, 1 value
    0x00, 0x00, 0x00, 0x00,                           // no further block
  ]);
}

const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// Returns null when the inside cannot be read; otherwise { bytes, changed, removed: [names of what was dropped] }.
export function stripJpeg(b) {
  if (!hasSignature(b, [0xff, 0xd8, 0xff])) return null;
  const parts = [b.subarray(0, 2)];
  const removed = [];
  const note = (name) => { if (!removed.includes(name)) removed.push(name); };
  let orientation = 1;
  let i = 2;
  let sawFrame = false;
  let sawScan = false;
  let ended = false;
  let firstKeptIsApp0 = false;
  let keptCount = 0;

  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    const markerAt = i;
    while (at(b, i) === 0xff) i++;
    const marker = at(b, i);
    i++;
    if (marker < 0) return null;
    if (marker === 0xd9) { parts.push(b.subarray(markerAt, i)); ended = true; break; }   // end of picture
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xd8) { parts.push(b.subarray(markerAt, i)); continue; }
    if (marker === 0x00) return null;
    const length = (at(b, i) << 8) | at(b, i + 1);
    if (length < 2 || i + length > b.length) return null;
    const start = i + 2;
    const end = i + length;
    const whole = b.subarray(markerAt, end);

    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) sawFrame = true;

    if (marker === 0xe1) {
      if (ascii(b, start, start + 6) === 'Exif\0\0') { orientation = Math.max(orientation, exifOrientation(b, start, end)); note('Exif'); }
      else if (ascii(b, start, start + 28).startsWith('http://ns.adobe.com/xap/')) note('XMP');
      else note('application data');
    } else if (marker === 0xed) note('IPTC');
    else if (marker === 0xfe) note('comment');
    else if (marker === 0xe2 && !jpegSegmentKept(marker, b, start, end)) note('multi-picture index');
    else if (marker >= 0xe1 && marker <= 0xef && !jpegSegmentKept(marker, b, start, end)) note('application data');

    if (jpegSegmentKept(marker, b, start, end)) {
      if (keptCount === 0 && marker === 0xe0) firstKeptIsApp0 = true;
      keptCount += 1;
      parts.push(whole);
    }
    i = end;

    if (marker === 0xda) {            // start of scan: the compressed picture data follows, up to the next real marker
      sawScan = true;
      const scanStart = i;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const next = at(b, i + 1);
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
        if (next === 0xff) { i++; continue; }
        break;
      }
      parts.push(b.subarray(scanStart, i));
    }
  }
  if (!ended || !sawFrame || !sawScan) return null;
  if (i < b.length) note(`${b.length - i} bytes after the end of the picture`);

  // The rotation flag goes back, in its own tiny block, right after the JFIF header when there is one.
  if (orientation > 1 && orientation <= 8) {
    parts.splice(firstKeptIsApp0 ? 2 : 1, 0, orientationOnlyExif(orientation));
  }
  const out = concat(parts);
  const changed = !sameBytes(out, b);
  return { bytes: changed ? out : b, changed, removed: changed ? removed : [] };
}

// ---------- PNG: keep the chunks that make the picture ----------

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'cLLI',
  'pHYs', 'bKGD', 'hIST', 'sPLT', 'acTL', 'fcTL', 'fdAT']);

export function stripPng(b) {
  if (!hasSignature(b, PNG_SIGNATURE)) return null;
  const parts = [b.subarray(0, 8)];
  const removed = [];
  let i = 8;
  let first = true;
  let ended = false;
  while (i + 12 <= b.length) {
    const length = (b[i] * 0x1000000) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    if (length > 0x7fffffff || i + 12 + length > b.length) return null;
    const type = ascii(b, i + 4, i + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (first && type !== 'IHDR') return null;
    first = false;
    const chunk = b.subarray(i, i + 12 + length);
    if (PNG_KEEP.has(type)) parts.push(chunk);
    else {
      const name = type === 'eXIf' ? 'Exif' : (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') ? 'text' : type === 'tIME' ? 'time stamp' : 'other chunk';
      if (!removed.includes(name)) removed.push(name);
    }
    i += 12 + length;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended) return null;
  if (i < b.length) removed.push(`${b.length - i} bytes after the end of the picture`);
  const out = concat(parts);
  const changed = !sameBytes(out, b);
  return { bytes: changed ? out : b, changed, removed: changed ? removed : [] };
}

// ---------- one file, start to finish (pure: bytes in, verdict out) ----------

// outcome: ok | stripped | removed | kept_unparsed | not_stripped
export function inspect(bytes, declaredMime) {
  const declaredKind = kindOfDeclared(declaredMime);
  let kind = detectKind(bytes);
  if (!kind && declaredKind === 'text' && isPlainText(bytes)) kind = 'text';
  if (!kind) return { outcome: 'removed', detected: null, note: 'the bytes are not any file kind the bucket allows' };
  const mismatch = declaredKind && declaredKind !== kind ? `declared as ${declaredKind}` : (!declaredKind ? 'declared type not on the list' : null);
  if (kind === 'jpeg' || kind === 'png') {
    const r = kind === 'jpeg' ? stripJpeg(bytes) : stripPng(bytes);
    if (!r) return { outcome: 'kept_unparsed', detected: kind, note: `could not read the ${kind.toUpperCase()} structure; left as it is${mismatch ? `; ${mismatch}` : ''}` };
    if (r.changed) return { outcome: 'stripped', detected: kind, bytes: r.bytes, note: `removed: ${r.removed.join(', ')}${mismatch ? `; ${mismatch}` : ''}` };
    return { outcome: 'ok', detected: kind, note: mismatch };
  }
  if (kind === 'heic') return { outcome: 'not_stripped', detected: kind, note: `genuine HEIC; hidden details cannot be removed from this kind here${mismatch ? `; ${mismatch}` : ''}` };
  return { outcome: 'ok', detected: kind, note: mismatch };
}

// ---------- the run ----------

function cacheSecondsOf(cacheControl) {
  const m = /max-age=(\d{1,9})/.exec(String(cacheControl || ''));
  return m ? m[1] : DEFAULT_CACHE_SECONDS;
}

export async function handleRequest(req, { env, createClient, now = Date.now }) {
  const cors = corsFor(req, env);
  const reply = (obj, status = 200) => jsonResponse(obj, status, cors);

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const supabaseUrl = env('SUPABASE_URL');
  const anonKey = env('SUPABASE_ANON_KEY');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return reply({ ok: false, error: 'Server is missing Supabase environment configuration.' }, 500);
  }
  const admin = createClient(supabaseUrl, serviceKey);

  // ---- who is calling: the scheduler (secret) or a signed-in admin ----
  let triggeredBy;
  let actorId = null;
  const cronSecret = req.headers.get('x-cron-secret');
  if (cronSecret) {
    const { data: secretOk } = await admin.rpc('verify_cron_secret', { p_secret: cronSecret });
    if (secretOk !== true) return reply({ ok: false, error: 'Not authorised.' }, 401);
    triggeredBy = 'cron';
  } else {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return reply({ ok: false, error: 'Missing Authorization header.' }, 401);
    const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: userData, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !userData.user) return reply({ ok: false, error: 'Not signed in.' }, 401);
    const { data: isAdmin } = await callerClient.rpc('bb_is_admin');
    if (isAdmin !== true) return reply({ ok: false, error: 'Admin access required.' }, 403);
    triggeredBy = 'manual';
    actorId = userData.user.id;
  }

  // A preview is an admin's tool: the scheduler can never ask for one.
  let dryRun = false;
  if (triggeredBy === 'manual') {
    try {
      const body = await req.json();
      dryRun = !!(body && body.dryRun === true);
    } catch (_e) { /* no body, or not JSON: an ordinary run */ }
  }

  // ---- anything waiting? Most runs find nothing and leave no trace in the run log ----
  const { data: pending, error: pendingErr } = await admin.rpc('pending_upload_checks', { p_min_age: MIN_AGE, p_limit: MAX_FILES_PER_RUN });
  if (pendingErr) return reply({ ok: false, error: `could not list files to check: ${pendingErr.message}` }, 500);
  const queue = Array.isArray(pending) ? pending : [];
  if (!queue.length) {
    if (!dryRun) { try { await admin.rpc('prune_upload_checks'); } catch (_e) { /* tidy-up only */ } }
    return reply({ ok: true, dryRun, checked: 0 });
  }

  // ---- one real run at a time ----
  if (!dryRun) {
    const since = new Date(now() - OVERLAP_WINDOW_MS).toISOString();
    const { data: running } = await admin.from('job_runs').select('id').eq('job', JOB).eq('dry_run', false)
      .is('finished_at', null).gt('started_at', since).limit(1);
    if (running && running.length) return reply({ ok: false, error: 'A check is already in progress. Try again in a few minutes.' }, 409);
  }

  const { data: runRow } = await admin.from('job_runs')
    .insert({ job: JOB, triggered_by: triggeredBy, dry_run: dryRun }).select('id').single();
  const runId = runRow ? runRow.id : null;
  if (actorId) {
    try {
      await admin.from('admin_audit_log').insert({ actor: actorId, action: dryRun ? 'upload_check.preview' : 'upload_check.manual', subject: JOB, detail: { run_id: runId } });
    } catch (_e) { /* best effort; the run log row exists either way */ }
  }
  async function finishRun(fields) {
    if (!runId) return;
    try { await admin.from('job_runs').update({ finished_at: new Date(now()).toISOString(), ...fields }).eq('id', runId); } catch (_e) { /* the log never changes what the run did */ }
  }

  const deadline = now() + TIME_BUDGET_MS;
  const results = [];
  const counts = { ok: 0, stripped: 0, removed: 0, kept_unparsed: 0, not_stripped: 0, too_large: 0, error: 0 };
  let braked = false;
  const bucket = admin.storage.from(PHOTOS_BUCKET);

  for (const item of queue) {
    if (now() > deadline) break;
    const row = { name: item.name, declared: item.declared || null };
    try {
      let verdict;
      let bytes = null;
      if (Number(item.size) > MAX_FILE_BYTES) {
        verdict = { outcome: 'too_large', detected: null, note: `larger than ${MAX_FILE_BYTES} bytes; not read` };
      } else {
        const { data: blob, error: downloadErr } = await bucket.download(item.name);
        if (downloadErr || !blob) throw new Error(`could not read the file: ${downloadErr ? downloadErr.message : 'no data'}`);
        bytes = new Uint8Array(await blob.arrayBuffer());
        verdict = inspect(bytes, item.declared);
      }

      // The file may have been replaced while it was being read: change nothing unless it is still the version that was looked at.
      if (!dryRun && (verdict.outcome === 'removed' || verdict.outcome === 'stripped')) {
        const { data: current } = await admin.rpc('upload_check_current', { p_id: item.object_id, p_updated_at: item.updated_at });
        if (current !== true) { results.push({ ...row, outcome: 'skipped', note: 'the file changed while it was being checked; it will be looked at again' }); continue; }
      }

      if (verdict.outcome === 'removed') {
        if (counts.removed >= MAX_REMOVALS_PER_RUN) { braked = true; results.push({ ...row, outcome: 'held', note: 'removal brake' }); continue; }
        if (!dryRun) {
          const { data: gone, error: removeErr } = await bucket.remove([item.name]);
          if (removeErr || !Array.isArray(gone) || !gone.length) throw new Error(`Storage would not remove the file: ${removeErr ? removeErr.message : 'nothing removed'}`);
        }
      } else if (verdict.outcome === 'stripped' && !dryRun) {
        const { error: writeErr } = await bucket.upload(item.name, verdict.bytes, {
          upsert: true,
          contentType: kindOfDeclared(item.declared) ? String(item.declared).split(';')[0].trim() : CANONICAL_MIME[verdict.detected],
          cacheControl: cacheSecondsOf(item.cache_control),
        });
        if (writeErr) throw new Error(`could not write the cleaned file: ${writeErr.message}`);
      }

      if (!dryRun) {
        const { error: recordErr } = await admin.rpc('record_upload_check', {
          p_object_id: item.object_id, p_name: item.name, p_declared: item.declared || null, p_detected: verdict.detected,
          p_outcome: verdict.outcome, p_note: verdict.note || null, p_updated_at: item.updated_at,
        });
        if (recordErr) throw new Error(`could not record the check: ${recordErr.message}`);
      }
      counts[verdict.outcome] += 1;
      results.push({ ...row, outcome: verdict.outcome, detected: verdict.detected, note: verdict.note || null });
    } catch (e) {
      counts.error += 1;
      results.push({ ...row, outcome: 'error', note: messageOf(e) });
    }
  }

  if (!dryRun) { try { await admin.rpc('prune_upload_checks'); } catch (_e) { /* tidy-up only */ } }

  const errors = [];
  if (counts.error) errors.push(`${counts.error} file(s) could not be checked; they will be tried again.`);
  if (braked) errors.push(`More than ${MAX_REMOVALS_PER_RUN} files would have been removed in one run, so the rest were held. Look at the run detail before anything else.`);
  await finishRun({
    ok: errors.length === 0, due: queue.length, processed: results.length - counts.error, failed: counts.error,
    error: errors.length ? errors.join(' ') : null,
    detail: { counts, braked, files: results.slice(0, 40).map((r) => ({ file: r.name, outcome: r.outcome, note: r.note })) },
  });
  return reply({ ok: errors.length === 0, dryRun, checked: queue.length, counts, braked, results });
}
