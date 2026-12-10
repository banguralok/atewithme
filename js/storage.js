// Supabase-backed. See supabase/schema.sql for the entries table shape
// and supabase/migrations/002_ranking_and_photos.sql for the photos
// Storage bucket. RLS on `entries` already scopes every query to
// "your own rows, or rows explicitly shared with you" — no client-side
// filtering by owner needed here.
const AteWithMeStorage = (() => {
  const PHOTOS_BUCKET = 'photos';

  // camelCase (JS) <-> snake_case (Postgres) — id/createdAt/updatedAt and
  // the media fields (photos/videos/ingredientsFile) are handled separately
  // below since they need more than a name change.
  const FIELD_MAP = [
    ['food', 'food'],
    ['mealType', 'meal_type'],
    ['mealTypeAutoPicked', 'meal_type_auto_picked'],
    ['cuisine', 'cuisine'],
    ['ateOn', 'ate_on'],
    ['timeMode', 'time_mode'],
    ['timeOfDay', 'time_of_day'],
    ['timeAutoPicked', 'time_auto_picked'],
    ['exactTime', 'exact_time'],
    ['placeName', 'place_name'],
    ['placeAddress', 'place_address'],
    ['placeType', 'place_type'],
    ['placeSource', 'place_source'],
    ['coords', 'coords'],
    ['companionTypes', 'companion_types'],
    ['companionNames', 'companion_names'],
    ['companionDetail', 'companion_detail'],
    ['madeBy', 'made_by'],
    ['madeByName', 'made_by_name'],
    ['reason', 'reason'],
    ['occasionDate', 'occasion_date'],
    ['ingredientsText', 'ingredients_text'],
    ['ingredientsLink', 'ingredients_link'],
    ['likedQualities', 'liked_qualities'],
    ['likedOther', 'liked_other'],
    ['rating', 'rating'],
    ['wouldEatAgain', 'would_eat_again'],
    ['eatAgainFrequency', 'eat_again_frequency'],
    ['personalRank', 'personal_rank'],
    ['reflection', 'reflection'],
    ['drinks', 'drinks'],
    ['city', 'city'],
    ['country', 'country'],
    ['foodSource', 'food_source'],
    ['menuUrl', 'menu_url'],
    ['menuDishDescription', 'menu_dish_description'],
    ['status', 'status'],
    ['aiParsed', 'ai_parsed'],
    ['tripId', 'trip_id'],
    ['createdAt', 'created_at'],
    ['updatedAt', 'updated_at'],
  ];

  // ---------- what a saved entry may contain ----------
  // Mirrors supabase/migrations/030_value_checks.sql: the database refuses anything outside these
  // rules, so every save passes through cleanEntryRow() first. An odd value (from AI-fill, an old
  // backup, a script) becomes a valid one or empty instead of making the whole save fail. The
  // limits are generous (5-10x the longest real value), so an ordinary entry is never changed.
  // tests/value-checks.test.mjs fails if this list and the migration ever disagree.
  const ENTRY_CHOICES = {
    meal_type: ['breakfast', 'lunch', 'high-tea', 'dinner', 'supper', 'snack', 'light-munching'],
    time_of_day: ['early-morning', 'morning', 'midday', 'afternoon', 'evening', 'night', 'late-night'],
    time_mode: ['fuzzy', 'exact'],
    would_eat_again: ['yes', 'maybe', 'no'],
    eat_again_frequency: ['all-the-time', 'every-week', 'every-month', 'special-occasions'],
    personal_rank: ['top', 'favorite', 'good', 'fine', 'not-for-me'],
    place_source: ['manual', 'ai', 'geolocation'],
  };
  const ENTRY_TEXT_CAPS = {
    food: 500, place_name: 200, place_address: 300, companion_names: 500, companion_detail: 1000,
    drinks: 300, reason: 500, city: 100, country: 100,
    cuisine: 250, place_type: 250, made_by: 250, made_by_name: 250, liked_other: 250,
    reflection: 5000, ingredients_text: 10000, ingredients_link: 2000, menu_url: 2000, menu_dish_description: 2000,
  };
  const ENTRY_ARRAY_CAPS = { companion_types: [12, 250], liked_qualities: [12, 250] };
  const ENTRY_MAX_PHOTOS = 5;
  const ENTRY_MAX_VIDEOS = 4;
  const EARLIEST_DAY = '1900-01-01';
  const LATEST_OCCASION_DAY = '2100-12-31';

  // Cut to at most `max` characters without leaving half of an emoji behind.
  function clipText(text, max) {
    if (text.length <= max) return text;
    let cut = text.slice(0, max);
    if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
    return cut;
  }

  // 'YYYY-MM-DD' that is a real day between the two bounds (inclusive), else null.
  function validDay(value, earliest, latest) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const d = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null;
    return value >= earliest && value <= latest ? value : null;
  }

  function cleanCoords(c) {
    if (c === null || c === undefined) return c;
    const ok = typeof c === 'object' && !Array.isArray(c)
      && typeof c.lat === 'number' && typeof c.lon === 'number'
      && c.lat >= -90 && c.lat <= 90 && c.lon >= -180 && c.lon <= 180;
    return ok ? { lat: c.lat, lon: c.lon } : null;
  }

  function cleanEntryRow(row) {
    if ('rating' in row && row.rating !== null && row.rating !== undefined) {
      const n = Number(row.rating);
      row.rating = Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
    }
    if ('status' in row && row.status !== 'draft' && row.status !== 'complete') row.status = 'draft';
    Object.keys(ENTRY_CHOICES).forEach((field) => {
      if (field in row && row[field] !== null && row[field] !== undefined && !ENTRY_CHOICES[field].includes(row[field])) row[field] = null;
    });
    Object.keys(ENTRY_TEXT_CAPS).forEach((field) => {
      if (typeof row[field] === 'string') row[field] = clipText(row[field], ENTRY_TEXT_CAPS[field]);
    });
    Object.keys(ENTRY_ARRAY_CAPS).forEach((field) => {
      if (Array.isArray(row[field])) {
        const [maxItems, maxLen] = ENTRY_ARRAY_CAPS[field];
        row[field] = row[field].filter((x) => typeof x === 'string').slice(0, maxItems).map((x) => clipText(x, maxLen));
      }
    });
    if ('ate_on' in row && row.ate_on !== null && row.ate_on !== undefined) {
      row.ate_on = validDay(row.ate_on, EARLIEST_DAY, new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
    }
    if ('occasion_date' in row && row.occasion_date !== null && row.occasion_date !== undefined) {
      row.occasion_date = validDay(row.occasion_date, EARLIEST_DAY, LATEST_OCCASION_DAY);
    }
    if ('exact_time' in row && row.exact_time !== null && row.exact_time !== undefined && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(row.exact_time)) {
      row.exact_time = null;
    }
    if ('coords' in row) row.coords = cleanCoords(row.coords);
    return row;
  }

  function newId() {
    return crypto.randomUUID();
  }

  async function currentUserId() {
    const { data } = await supabaseClient.auth.getSession();
    return data.session ? data.session.user.id : null;
  }

  // ---------- paging: "all of them" means asking until there is nothing left ----------
  // The API returns at most 1,000 rows per request (Supabase's default) and says nothing
  // when it cuts a list short, so anything that must be COMPLETE is fetched in pages of
  // PAGE_SIZE, each resuming after the last id seen, until a page comes back short. Ids
  // never change, so an entry edited while we are loading can neither be skipped nor show
  // up twice (paging by page number or by updated_at could do both). Assumes the API's
  // row cap is at least PAGE_SIZE. Pass a function that builds a fresh query each time.
  const PAGE_SIZE = 500;
  const MAX_PAGES = 40;   // 20,000 rows: past that something is wrong, so stop and say so

  async function fetchPage(buildQuery, after) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {   // one retry for a flaky request
      let query = buildQuery().order('id', { ascending: true }).limit(PAGE_SIZE);
      if (after) query = query.gt('id', after);
      const { data, error } = await query;
      if (!error && Array.isArray(data)) return data;
      lastError = error || new Error('empty response');
    }
    throw lastError;
  }

  async function fetchAllRows(buildQuery) {
    const rows = [];
    let after = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const batch = await fetchPage(buildQuery, after);
      for (const row of batch) rows.push(row);
      if (batch.length < PAGE_SIZE) return rows;
      after = batch[batch.length - 1].id;
    }
    console.warn(`8w/me: stopped after ${rows.length} rows (the limit), so some were not loaded.`);
    return rows;
  }

  // Newest edit first, which is the order the database used to return them in.
  function newestUpdateFirst(a, b) {
    const x = Date.parse(a.updated_at) || 0;
    const y = Date.parse(b.updated_at) || 0;
    if (x !== y) return y - x;
    const sa = String(a.updated_at);
    const sb = String(b.updated_at);
    if (sa !== sb) return sa < sb ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  }

  // ---------- media: upload (save) and signed-url resolution (fetch) ----------

  // The type a file is stored under when the browser could not say what it is (some systems read
  // a .docx or .heic as "octet-stream"). The photos bucket only accepts a short list of types
  // (supabase/migrations/028), so an unlabelled file would be refused; a name outside the list stays
  // unlabelled and the server turns it away.
  const MEDIA_TYPE_BY_EXTENSION = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif',
    pdf: 'application/pdf', doc: 'application/msword', txt: 'text/plain',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  function mediaTypeForName(filename) {
    const extension = (/\.([a-z0-9]+)$/i.exec(filename || '') || [])[1];
    return (extension && MEDIA_TYPE_BY_EXTENSION[extension.toLowerCase()]) || '';
  }

  function dataUrlToBlob(dataUrl, fallbackType) {
    const [header, base64] = dataUrl.split(',');
    const mimeMatch = /data:(.*?);base64/.exec(header);
    const declared = mimeMatch ? mimeMatch[1] : '';
    const mimeType = declared && declared !== 'application/octet-stream' ? declared : (fallbackType || 'application/octet-stream');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeType });
  }

  // Photos never change once uploaded (every file gets its own unique name), so they can be
  // cached for a year.
  const PHOTO_CACHE_SECONDS = '31536000';

  async function uploadMedia(entryId, dataUrl, filename, opts) {
    const userId = await currentUserId();
    const blob = dataUrlToBlob(dataUrl, mediaTypeForName(filename));
    const path = (opts && opts.path) || `${userId}/${entryId}/${newId()}-${filename}`;
    const options = {
      contentType: blob.type,
      upsert: !!(opts && opts.upsert),
      ...(opts && opts.cacheControl ? { cacheControl: opts.cacheControl } : {}),
    };
    // The path is made once, so a repeat after a lost reply meets the file the first try stored and
    // gets "already exists", which counts as done (a new photo uses upsert: false, so it can never
    // replace another file; a thumbnail uses upsert: true on its own derived path, so a repeat just
    // writes the same bytes again).
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.storage.from(PHOTOS_BUCKET).upload(path, blob, options),
      { idempotent: true, duplicateIsSuccess: true }
    );
    if (error) throw error;
    return path;
  }

  // Storage opens a database connection for every signing request and refuses with HTTP 429
  // ("Too many connections issued to the database") when too many arrive together. That
  // happens in ordinary use: moving from one busy page to the next leaves the old page's
  // requests still in flight. Before, a refusal was swallowed and the picture stayed
  // missing until the next visit (a trip's cover drawn as <img src="null">). Now a refused
  // request is repeated after a short, slightly random wait, up to three more times. A
  // request that works the first time is unchanged, and a missing file still ends as "no link".
  const SIGN_RETRY_DELAYS_MS = [300, 800, 1800];
  const SIGN_FALLBACK_CONCURRENCY = 3;

  function signErrorRetryable(error) {
    if (!error) return false;
    const status = Number(error.statusCode || error.status);
    if (status) return status === 429 || status >= 500;
    return /fetch|network|timeout/i.test(String(error.message || ''));
  }

  const signPause = (ms) => new Promise((resolve) => setTimeout(resolve, ms + Math.random() * ms * 0.5));

  async function signWithRetry(call) {
    for (let attempt = 0; ; attempt += 1) {
      let result;
      try {
        result = await call();
      } catch (err) {
        result = { data: null, error: { message: String((err && err.message) || err) } };
      }
      if (!result.error || !signErrorRetryable(result.error) || attempt >= SIGN_RETRY_DELAYS_MS.length) return result;
      await signPause(SIGN_RETRY_DELAYS_MS[attempt]);
    }
  }

  async function resolveSignedUrl(path) {
    if (!path) return null;
    const { data, error } = await signWithRetry(() => supabaseClient.storage
      .from(PHOTOS_BUCKET)
      .createSignedUrl(path, 3600));
    return error || !data ? null : data.signedUrl;
  }

  // Asks again for one photo's link: the entry page's "Try again", and a link that stopped working. The answer
  // says why when there is none, so the page can tell "worth trying again" from "the file is not there":
  //   { url }                    it worked
  //   { reason: 'missing' }      the service says the file does not exist or is not ours to see; asking again
  //                              will not change that
  //   { reason: 'unavailable' }  it could not be reached (a dropped connection, Storage struggling)
  async function refreshPhotoLink(path) {
    if (!path) return { reason: 'missing' };
    const { data, error } = await signWithRetry(() => supabaseClient.storage
      .from(PHOTOS_BUCKET)
      .createSignedUrl(path, 3600));
    if (!error && data && data.signedUrl) { keepLinks(new Map([[path, data.signedUrl]])); return { url: data.signedUrl }; }
    forgetLinks([path]);   // whatever was kept for this file did not work
    const text = String((error && (error.message || error)) || '');
    const status = String((error && (error.statusCode || error.status)) || '');
    if (error && (status === '404' || /not.?found|does not exist|no such|do not have access/i.test(text))) return { reason: 'missing' };
    return { reason: 'unavailable' };
  }

  // At most `limit` of `fn(item)` running at once.
  async function runLimited(items, limit, fn) {
    const queue = items.slice();
    const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    });
    await Promise.all(workers);
  }

  const thumbPathFor = (path) => (/-photo\.jpg$/.test(path) ? path.replace(/-photo\.jpg$/, '-thumb.jpg') : `${path}-thumb.jpg`);

  // The small copy that goes with a new photo (see makeThumbnail in js/labels.js). It lives in the
  // same folder, named after the original, so whoever may see the photo may see it, and erasing
  // the entry's folder erases it. Best effort: if it cannot be saved the photo is saved without
  // one and the original is used everywhere, exactly as for photos from before thumbnails.
  async function ensureThumbnail(entryId, photo) {
    if (photo.thumbPath || !photo.thumbDataUrl || !photo.path) return photo.thumbPath || null;
    const thumbPath = thumbPathFor(photo.path);
    try {
      await uploadMedia(entryId, photo.thumbDataUrl, 'thumb.jpg', { path: thumbPath, upsert: true, cacheControl: PHOTO_CACHE_SECONDS });
      photo.thumbPath = thumbPath;
      delete photo.thumbDataUrl;   // uploaded: no need to keep it in memory
    } catch (err) {
      console.warn('8w/me: could not save a thumbnail; the full photo is used instead', err);
    }
    return photo.thumbPath || null;
  }

  async function preparePhotosForSave(entryId, photos) {
    const results = [];
    for (const photo of photos || []) {
      const caption = photo.caption || null;
      if (!photo.path && photo.dataUrl) {
        // Remember where it landed on the caller's object too, so the next save
        // of the same entry reuses the file instead of uploading it again.
        photo.path = await uploadMedia(entryId, photo.dataUrl, 'photo.jpg', { cacheControl: PHOTO_CACHE_SECONDS });
      }
      if (!photo.path) continue;
      const thumbPath = await ensureThumbnail(entryId, photo);
      results.push({
        path: photo.path, width: photo.width, height: photo.height, size: photo.size, caption,
        ...(thumbPath ? { thumbPath } : {}),
      });
    }
    return results;
  }

  async function prepareVideosForSave(entryId, videos) {
    const results = [];
    for (const video of videos || []) {
      if (video.kind === 'link') {
        results.push(video);
      } else if (video.path) {
        results.push({ kind: 'file', name: video.name, type: video.type, size: video.size, path: video.path });
      }
      // A video FILE that has not been uploaded yet (video.dataUrl and no path) is dropped on
      // purpose: videos are links only now and the storage bucket refuses video types. Nothing
      // in the app makes one any more; this only catches a draft started before that change.
      // Files already stored (video.path, above) are kept and still play.
    }
    return results;
  }

  async function prepareIngredientsFileForSave(entryId, file) {
    if (!file) return null;
    if (file.path) return { name: file.name, type: file.type, size: file.size, path: file.path };
    if (file.dataUrl) {
      const path = await uploadMedia(entryId, file.dataUrl, file.name || 'file');
      file.path = path;
      return { name: file.name, type: file.type, size: file.size, path };
    }
    return null;
  }

  // Signing one URL per round trip made a journal with photos crawl; one call
  // for the whole batch is the difference between instant and a spinner.
  async function signPaths(paths) {
    const allWanted = Array.from(new Set((paths || []).filter(Boolean)));
    const urls = new Map();
    if (!allWanted.length) return urls;
    // links already asked for in this tab and still good are reused (see "reused photo links" above)
    const kept = readKeptLinks();
    const nowMs = Date.now();
    const unique = allWanted.filter((path) => {
      const k = kept[path];
      if (Array.isArray(k) && typeof k[0] === 'string' && nowMs - Number(k[1]) < LINKS_REUSE_MS) { urls.set(path, k[0]); return false; }
      return true;
    });
    if (!unique.length) return urls;
    const asked = new Map();
    await signNewPaths(unique, asked);
    keepLinks(asked);
    asked.forEach((url, path) => urls.set(path, url));
    return urls;
  }

  async function signNewPaths(unique, urls) {
    const settled = new Set();
    let overloaded = false;
    const bucket = supabaseClient.storage.from(PHOTOS_BUCKET);
    if (typeof bucket.createSignedUrls === 'function') {
      const { data, error } = await signWithRetry(() => bucket.createSignedUrls(unique, 3600));
      if (!error && Array.isArray(data)) {
        data.forEach((d) => {
          if (!d || !d.path) return;
          if (d.signedUrl) urls.set(d.path, d.signedUrl);
          // An item that came back with a reason (the real service says "Either the object does not
          // exist or you do not have access to it") is an answer: asking again for it one by one only
          // adds a request. Only a reason that sounds temporary is asked for again.
          if (d.signedUrl || (d.error && !/connection|timeout|timed out|too many|try again|unavailable/i.test(String(d.error)))) settled.add(d.path);
        });
      } else if (error && signErrorRetryable(error)) {
        // Still refused after the retries: Storage is struggling. One request per path would be
        // hundreds more requests to a service that just said it is overloaded (seen on the beta:
        // 334 requests for one page), so give up on this batch; those photos show without a link.
        overloaded = true;
      }
    }
    // Anything the batch did not settle is asked for one at a time, a few at once (it used to be
    // all at once, which with hundreds of paths is itself what makes Storage refuse).
    if (!overloaded) {
      await runLimited(unique.filter((p) => !settled.has(p)), SIGN_FALLBACK_CONCURRENCY, async (p) => {
        const url = await resolveSignedUrl(p);
        if (url) urls.set(p, url);
      });
    }
    return urls;
  }

  function mediaPaths(row) {
    const paths = [];
    (row.photos || []).forEach((p) => p && p.path && paths.push(p.path));
    (row.videos || []).forEach((v) => v && v.kind !== 'link' && v.path && paths.push(v.path));
    if (row.ingredients_file && row.ingredients_file.path) paths.push(row.ingredients_file.path);
    return paths;
  }

  const withUrl = (item, urls) => ({ ...item, url: urls.get(item.path) || null });

  // `url` is the original; `thumbUrl` is the small copy, present only when it was asked for
  // (cover mode / attachCovers) and the photo has one.
  function resolvePhotosForDisplay(photos, urls) {
    return (photos || []).map((photo) => ({
      ...withUrl(photo, urls),
      thumbUrl: photo.thumbPath ? (urls.get(photo.thumbPath) || null) : null,
    }));
  }

  function resolveVideosForDisplay(videos, urls) {
    return (videos || []).map((video) => (video.kind === 'link' ? video : withUrl(video, urls)));
  }

  function resolveIngredientsFileForDisplay(file, urls) {
    return file ? withUrl(file, urls) : null;
  }

  // ---------- row <-> entry mapping ----------

  // `urls` is optional: list views sign every row's media in one batch and pass
  // it in; a single-entry fetch just signs its own.
  async function mapRowToEntry(row, urls) {
    const signed = urls || await signPaths(mediaPaths(row));
    const entry = { id: row.id, ownerId: row.owner_id };
    FIELD_MAP.forEach(([camel, snake]) => {
      entry[camel] = row[snake] !== undefined ? row[snake] : null;
    });
    entry.photos = resolvePhotosForDisplay(row.photos, signed);
    entry.videos = resolveVideosForDisplay(row.videos, signed);
    entry.ingredientsFile = resolveIngredientsFileForDisplay(row.ingredients_file, signed);
    return entry;
  }

  async function mapEntryToRow(entry, ownerId) {
    const row = { id: entry.id, owner_id: ownerId };
    FIELD_MAP.forEach(([camel, snake]) => {
      if (entry[camel] !== undefined) row[snake] = entry[camel];
    });
    cleanEntryRow(row);
    row.photos = await preparePhotosForSave(entry.id, (entry.photos || []).slice(0, ENTRY_MAX_PHOTOS));
    row.videos = await prepareVideosForSave(entry.id, (entry.videos || []).slice(0, ENTRY_MAX_VIDEOS));
    row.ingredients_file = await prepareIngredientsFileForSave(entry.id, entry.ingredientsFile);
    return row;
  }

  // ---------- CRUD ----------

  async function getEntry(id) {
    const { data, error } = await supabaseClient.from('entries').select('*').eq('id', id).single();
    if (error || !data) return null;
    return mapRowToEntry(data);
  }

  // Saves of one entry run one at a time, in the order asked, so a repeat of an older save can never
  // land after a newer one.
  const entrySaveTails = new Map();

  async function saveEntry(entry) {
    journalChangedHere();
    const ownerId = await currentUserId();
    if (!ownerId) return false;
    const id = entry && entry.id;
    const run = (entrySaveTails.get(id) || Promise.resolve()).catch(() => {}).then(() => saveEntryNow(entry, ownerId));
    entrySaveTails.set(id, run);
    try {
      return await run;
    } finally {
      if (entrySaveTails.get(id) === run) entrySaveTails.delete(id);
    }
  }

  async function saveEntryNow(entry, ownerId) {
    const row = await mapEntryToRow(entry, ownerId);
    const { error } = await upsertEntryRow(row);
    return !error;
  }

  // Compares values the way the database returns them: timestamps by moment, objects by content
  // (jsonb does not keep key order).
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((out, key) => { out[key] = canonical(value[key]); return out; }, {});
    }
    return value === undefined ? null : value;
  }

  function sameStoredValue(key, ours, stored) {
    if (/_at$/.test(key)) return Date.parse(ours) === Date.parse(stored);
    return JSON.stringify(canonical(ours)) === JSON.stringify(canonical(stored));
  }

  // After a save whose outcome is unknown (the reply was lost): what is stored for this entry?
  //   newer   : the stored copy was saved later than ours, so repeating would overwrite newer data
  //   landed  : the stored copy is ours, so the first try worked
  //   absent  : neither, so it is safe to save again
  //   unknown : could not look
  async function verifyEntrySaved(row) {
    const { data, error } = await supabaseClient.from('entries').select('*').eq('id', row.id).maybeSingle();
    if (error) return 'unknown';
    if (!data) return 'absent';
    if (row.updated_at && data.updated_at && Date.parse(data.updated_at) > Date.parse(row.updated_at)) return 'newer';
    return Object.keys(row).every((key) => sameStoredValue(key, row[key], data[key])) ? 'landed' : 'absent';
  }

  function upsertEntryRow(row) {
    return AteWithMeWrites.write(
      () => supabaseClient.from('entries').upsert(row),
      { idempotent: true, verify: () => verifyEntrySaved(row) }
    );
  }

  async function deleteEntry(id) {
    journalChangedHere();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('entries').delete().eq('id', id),
      { idempotent: true }
    );
    return !error;
  }

  // How much media gets a viewing link when a list is loaded. Links are the costly part
  // (one signed link per file, signed before the page can draw), and most pages show none:
  //   'none'  - no links. Photos and videos keep their paths and counts; `url` is null. (default)
  //   'cover' - a link for each entry's first photo only: its thumbnail (`thumbUrl`) when it has
  //             one, else the original (`url`). Small card views show `thumbUrl || url`.
  //   'all'   - every photo, video and attached file
  // A page picks the least it needs. One that shows photos for a small, known set of
  // entries (a trip's thumbnails) loads 'none' and calls attachCovers() on exactly those
  // entries BEFORE it draws, so the picture is there when the page appears.
  function mediaMode(opts) {
    const o = opts || {};
    if (o.photos === 'none' || o.photos === 'cover' || o.photos === 'all') return o.photos;
    return o.media === true ? 'all' : 'none';
  }

  function pathsForMode(row, mode) {
    if (mode === 'all') return mediaPaths(row);
    if (mode === 'cover') {
      const first = (row.photos || [])[0];
      const wanted = first && (first.thumbPath || first.path);
      return wanted ? [wanted] : [];
    }
    return [];
  }

  // ---------- the journal cache (audit items 2.10, 8.8 and 5.6) ----------
  // Every page needs the whole journal, and it used to be downloaded again on every page: about 170 KB for 500 meals, 1.7 MB for
  // 5,000, and the largest use of the monthly download allowance. Now a copy is kept in this browser while the person is signed in,
  // and a page first asks the database one tiny question (public.journal_digest, migration 045: how many meals the person can see,
  // and a fingerprint of every column of them). The same answer as the copy's: the copy is used. A different answer, no copy, or a
  // question that could not be asked (an older database, a dropped connection): the journal is downloaded as before and the copy
  // replaced. So a page shows exactly what a fresh download would show, with one difference: it is quicker.
  //
  // Two details that keep it honest. The question is asked BEFORE the download, so a change made in between can only make the copy
  // look old (one extra download next time), never make an old copy look current. And the copy is dropped when the person signs
  // out, when it has not been used for half an hour (the idle sign-out is 15 minutes), when it belongs to someone else, and when
  // anything about it does not add up. It is one person's copy at a time and never leaves this browser.
  const JOURNAL_DB = 'atewithme-journal';
  const JOURNAL_STORE = 'copies';
  const JOURNAL_COPY_VERSION = 1;
  const JOURNAL_COPY_MAX_AGE_MS = 30 * 60 * 1000;
  let journalDbOpening = null;
  let journalLoad = null;                 // a load in progress, shared by pages' simultaneous calls
  let journalLoadClaimed = false;

  function openJournalDb() {
    return new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined' || !indexedDB) { resolve(null); return; }
        const req = indexedDB.open(JOURNAL_DB, 1);
        req.onupgradeneeded = () => { try { req.result.createObjectStore(JOURNAL_STORE); } catch (e) { /* it exists */ } };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }

  // Runs `work(store, set)` in one transaction and answers whatever `set` was given; null when the browser cannot keep a copy.
  async function journalDbRun(mode, work) {
    journalDbOpening = journalDbOpening || openJournalDb();
    const db = await journalDbOpening;
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(JOURNAL_STORE, mode);
        let result = null;
        work(tx.objectStore(JOURNAL_STORE), (value) => { result = value; });
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }

  const journalCopyGet = (key) => journalDbRun('readonly', (store, set) => {
    const req = store.get(key);
    req.onsuccess = () => set(req.result === undefined ? null : req.result);
  });
  const journalCopyForget = () => journalDbRun('readwrite', (store) => { store.clear(); });

  // Asks the question. Returns "count/fingerprint", or null when it cannot be answered.
  async function readJournalDigest() {
    try {
      if (!supabaseClient || typeof supabaseClient.rpc !== 'function') return null;
      const { data, error } = await supabaseClient.rpc('journal_digest');
      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row || row.digest === undefined || row.digest === null || row.n === undefined || row.n === null) return null;
      return `${row.n}/${row.digest}`;
    } catch (e) { return null; }
  }

  async function usableJournalCopy(uid, digest) {
    const meta = await journalCopyGet('meta');
    if (!meta || meta.v !== JOURNAL_COPY_VERSION || meta.uid !== uid || meta.digest !== digest) return null;
    if (!(Date.now() - Number(meta.usedAt) < JOURNAL_COPY_MAX_AGE_MS)) return null;
    const rows = await journalCopyGet('rows');
    if (!Array.isArray(rows) || rows.length !== meta.count) return null;
    journalDbRun('readwrite', (store) => { store.put({ ...meta, usedAt: Date.now() }, 'meta'); });   // in use: keep it a while longer
    return rows;
  }

  async function keepJournalCopy(uid, digest, rows) {
    await journalDbRun('readwrite', (store) => {
      store.put(rows, 'rows');   // fixed names: one person's copy at a time, the newest replaces the last
      store.put({ v: JOURNAL_COPY_VERSION, uid, digest, count: rows.length, usedAt: Date.now() }, 'meta');
    });
  }

  async function loadJournalRowsOnce() {
    const uid = await currentUserId();
    const digest = uid ? await readJournalDigest() : null;
    if (uid && digest) {
      const copy = await usableJournalCopy(uid, digest);
      if (copy) return copy;
    }
    const rows = await fetchAllRows(() => supabaseClient.from('entries').select('*'));
    if (uid && digest) await keepJournalCopy(uid, digest, rows);
    return rows;
  }

  // Pages that ask at the same moment (two lists on one page) share one load. The first caller gets the rows themselves and the
  // others get their own copies, so no page can change what another is holding.
  async function loadJournalRows() {
    if (!journalLoad) {
      const mine = loadJournalRowsOnce();
      journalLoad = mine;
      journalLoadClaimed = false;
      const done = () => { if (journalLoad === mine) journalLoad = null; };
      mine.then(done, done);
    }
    const rows = await journalLoad;
    if (!journalLoadClaimed) { journalLoadClaimed = true; return rows; }
    return typeof structuredClone === 'function' ? structuredClone(rows) : JSON.parse(JSON.stringify(rows));
  }

  // A change made on this page: a load already under way may have missed it, so the next ask starts a new one.
  const journalChangedHere = () => { journalLoad = null; };

  // ---------- reused photo links (audit item 5.6) ----------
  // A photo's viewing link is signed anew on every page, and a new link is a new address, so the browser could never reuse a picture it
  // already had. The links asked for in this tab are kept (in the tab's own session storage) for 40 of the 60 minutes they work, so
  // moving between pages asks for no new links and the pictures come from the browser's own copy. Gone with the tab, and on sign-out.
  const LINKS_KEY = 'awm:photo-links';
  const LINKS_REUSE_MS = 40 * 60 * 1000;
  const LINKS_KEEP_MAX = 3000;

  function readKeptLinks() {
    try {
      const raw = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(LINKS_KEY);
      const map = raw ? JSON.parse(raw) : {};
      return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    } catch (e) { return {}; }
  }

  function keepLinks(fresh) {
    try {
      if (typeof sessionStorage === 'undefined') return;
      const map = readKeptLinks();
      const now = Date.now();
      fresh.forEach((url, path) => { map[path] = [url, now]; });
      let paths = Object.keys(map);
      paths = paths.filter((k) => Array.isArray(map[k]) && now - Number(map[k][1]) < LINKS_REUSE_MS);
      if (paths.length > LINKS_KEEP_MAX) paths = paths.sort((a, b) => map[b][1] - map[a][1]).slice(0, LINKS_KEEP_MAX);
      const out = {};
      paths.forEach((k) => { out[k] = map[k]; });
      sessionStorage.setItem(LINKS_KEY, JSON.stringify(out));
    } catch (e) { /* no room or no storage: just no reuse */ }
  }

  function forgetLinks(paths) {
    try {
      if (typeof sessionStorage === 'undefined') return;
      const map = readKeptLinks();
      (paths || []).forEach((p) => { delete map[p]; });
      sessionStorage.setItem(LINKS_KEY, JSON.stringify(map));
    } catch (e) { /* nothing kept to forget */ }
  }

  // Everything this browser keeps for the signed-in person: the journal copy and the photo links. Called on sign-out.
  async function clearLocalCopies() {
    journalLoad = null;
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(LINKS_KEY); } catch (e) { /* nothing */ }
    await journalCopyForget();
  }
  try {
    if (supabaseClient && supabaseClient.auth && typeof supabaseClient.auth.onAuthStateChange === 'function') {
      supabaseClient.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') clearLocalCopies(); });
    }
  } catch (e) { /* the copies also expire by themselves */ }

  async function listEntries(opts) {
    const mode = mediaMode(opts);
    let rows;
    try {
      rows = await loadJournalRows();
    } catch (err) {
      console.error('8w/me: could not load entries', err);
      return [];   // as before: a failed load shows as an empty list rather than a half-drawn page
    }
    rows.sort(newestUpdateFirst);
    const urls = mode === 'none' ? new Map() : await signPaths(rows.flatMap((row) => pathsForMode(row, mode)));
    if (mode === 'cover') {
      // A thumbnail that could not be linked (say its file is gone) falls back to the original.
      const fallback = rows
        .map((row) => (row.photos || [])[0])
        .filter((first) => first && first.thumbPath && first.path && !urls.get(first.thumbPath))
        .map((first) => first.path);
      if (fallback.length) (await signPaths(fallback)).forEach((url, path) => urls.set(path, url));
    }
    return Promise.all(rows.map((row) => mapRowToEntry(row, urls)));
  }

  // Gives the first photo of each of these entries its viewing link (one batch), for entries
  // loaded with 'none'. By default that is the thumbnail when the photo has one (`thumbUrl`),
  // else the original (`url`); `{ original: true }` links the original (`url`) regardless, for
  // the share cards, which draw the full photo. Entries that already have the link, or have no
  // photo, are left alone. Changes the entries in place and returns them.
  async function attachCovers(entries, opts) {
    const original = !!(opts && opts.original);
    const list = (entries || []).filter(Boolean);
    const lacks = (p) => (original ? !p.url : !(p.thumbUrl || p.url));
    const need = list.filter((e) => e.photos && e.photos[0] && e.photos[0].path && lacks(e.photos[0]));
    if (!need.length) return list;
    const wantedPath = (p) => ((!original && p.thumbPath) ? p.thumbPath : p.path);
    const urls = await signPaths(need.map((e) => wantedPath(e.photos[0])));
    const fallback = need.map((e) => e.photos[0]).filter((p) => wantedPath(p) !== p.path && !urls.get(wantedPath(p))).map((p) => p.path);
    if (fallback.length) (await signPaths(fallback)).forEach((url, path) => urls.set(path, url));
    need.forEach((e) => {
      const p = e.photos[0];
      const thumb = wantedPath(p) !== p.path ? urls.get(wantedPath(p)) : null;
      if (thumb) p.thumbUrl = thumb;
      else p.url = urls.get(p.path) || null;
    });
    return list;
  }

  // ---------- export / import ----------

  async function exportAllAsJson() {
    const entries = await listEntries({ photos: 'all' });
    const entriesById = {};
    entries.forEach((e) => { entriesById[e.id] = e; });
    const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
    return JSON.stringify(
      { exportedAt: new Date().toISOString(), entries: entriesById, profile },
      null,
      2
    );
  }

  function isSafeImportUrl(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
  }

  function sanitizeIncomingEntry(entry) {
    if (entry && entry.ingredientsLink && !isSafeImportUrl(entry.ingredientsLink)) {
      entry.ingredientsLink = null;
    }
    if (entry && Array.isArray(entry.videos)) {
      entry.videos = entry.videos.filter(
        (v) => v && (v.kind !== 'link' || isSafeImportUrl(v.url))
      );
    }
    return entry;
  }

  // A backup file is read as a whole in the browser, then saved entry by entry. These limits keep a wrong or hostile
  // file from freezing the page or flooding the account: a file over IMPORT_MAX_BYTES, or with more than
  // IMPORT_MAX_ENTRIES entries, is refused before anything is saved.
  const IMPORT_MAX_BYTES = 25 * 1024 * 1024;
  const IMPORT_MAX_ENTRIES = 5000;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // Import only ever ADDS and UPDATES (matching ids are updated, nothing is deleted). It used to have a "replace
  // everything" mode that deleted the journal first and then loaded the file, which loses the journal if the load
  // fails halfway; nothing in the app used it, so it is gone, and the second argument is ignored (audit 5.11).
  async function importFromJson(jsonString, _ignored) {
    journalChangedHere();
    if (typeof jsonString !== 'string' || jsonString.length > IMPORT_MAX_BYTES) {
      return { ok: false, error: 'That file is too big to import (the limit is 25 MB).' };
    }
    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (e) {
      return { ok: false, error: 'That file isn\'t valid — it doesn\'t look like an 8w/me export.' };
    }
    const incoming = parsed && parsed.entries;
    if (!incoming || typeof incoming !== 'object') {
      return { ok: false, error: 'That file isn\'t valid — it doesn\'t look like an 8w/me export.' };
    }
    if (Object.keys(incoming).length > IMPORT_MAX_ENTRIES) {
      return { ok: false, error: `That file has more than ${IMPORT_MAX_ENTRIES} entries, which is more than can be imported at once.` };
    }

    const ownerId = await currentUserId();
    if (!ownerId) return { ok: false, error: 'You need to be signed in to import.' };

    // Only real entries: an object with an id of the kind the app makes. Anything else is skipped, and counted.
    const usable = Object.values(incoming).filter((e) => e && typeof e === 'object' && !Array.isArray(e) && typeof e.id === 'string' && UUID_RE.test(e.id));
    const skipped = Object.keys(incoming).length - usable.length;
    const entries = usable.map(sanitizeIncomingEntry);
    let successCount = 0;
    let stoppedByLimit = false;
    for (const entry of entries) {
      const row = await mapEntryToRow(entry, ownerId);
      const result = await upsertEntryRow(row);
      if (!result.error) successCount += 1;
      // The admin's speed limit (migration 035) was reached. Going on would only be refused again, so stop and
      // say so: importing the same file later skips what is already in (an entry that exists never counts).
      if (result.rateLimited) { stoppedByLimit = true; break; }
    }

    if (parsed.profile && typeof parsed.profile === 'object' && typeof AteWithMeProfile !== 'undefined') {
      try {
        await AteWithMeProfile.save(parsed.profile);
      } catch (e) {
        // profile import is best-effort; entries already saved successfully
      }
    }

    return { ok: true, count: successCount, total: entries.length, skipped, stoppedByLimit };
  }

  async function duplicateForLogAgain(source) {
    const carriedFields = [
      'food', 'mealType', 'mealTypeAutoPicked', 'cuisine',
      'placeName', 'placeAddress', 'placeType', 'placeSource', 'coords',
      'madeBy', 'madeByName',
      'ingredientsText', 'ingredientsLink', 'ingredientsFile',
    ];
    const now = new Date().toISOString();
    const fresh = { id: newId(), status: 'draft', createdAt: now, updatedAt: now };
    carriedFields.forEach((key) => {
      if (source[key] !== undefined) fresh[key] = source[key];
    });
    await saveEntry(fresh);
    return fresh.id;
  }

  // ---------- ranking order ----------

  async function getRankingOrder() {
    const userId = await currentUserId();
    if (!userId) return [];
    const { data, error } = await supabaseClient
      .from('profiles')
      .select('ranking_order')
      .eq('id', userId)
      .single();
    return (error || !data) ? [] : (data.ranking_order || []);
  }

  async function setRankingOrder(orderedIds) {
    const userId = await currentUserId();
    if (!userId) return false;
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('profiles').update({ ranking_order: orderedIds }).eq('id', userId),
      { idempotent: true }
    );
    return !error;
  }

  // ---------- sharing ----------

  // Finding people to share with. Since migration 034 the directory only ever contains the signed-in
  // person and their CONNECTIONS (people they share with, or who are waiting on them, or whom they blocked,
  // muted or always accept), so this is simply "the directory": there is nothing to search and no way to
  // browse strangers, even by asking the database directly. Someone new is reached by an invitation (see
  // createInvite and js/invite.js) and joins this list once they accept.
  async function listConnections() {
    const userId = await currentUserId();
    let rows;
    try {
      rows = await fetchAllRows(() => supabaseClient
        .from('profile_directory')
        .select('id, name, avatar')
        .order('name', { ascending: true }));
    } catch (err) {
      console.error('8w/me: could not load your connections', err);
      return [];
    }
    return rows.filter((p) => p.id !== userId);
  }

  const DIRECTORY_BATCH = 100;

  // Names (and avatars) for specific people, so a page that needs three of them
  // doesn't download the whole directory.
  async function getDirectoryEntries(ids) {
    const wanted = Array.from(new Set((ids || []).filter(Boolean)));
    if (!wanted.length) return [];
    // The ids travel in the request's web address, so ask for them in batches.
    const batches = [];
    for (let i = 0; i < wanted.length; i += DIRECTORY_BATCH) batches.push(wanted.slice(i, i + DIRECTORY_BATCH));
    const results = await Promise.all(batches.map(async (batch) => {
      const { data, error } = await supabaseClient
        .from('profile_directory')
        .select('id, name, avatar')
        .in('id', batch);
      return (error || !data) ? [] : data;
    }));
    return results.flat();
  }

  // Everything the signed-in person has shared out, as { entryId | tripId, userId }.
  async function listMyShares() {
    const userId = await currentUserId();
    if (!userId) return [];
    let data;
    try {
      data = await fetchAllRows(() => supabaseClient
        .from('shares')
        .select('id, entry_id, trip_id, shared_with, status')
        .eq('shared_by', userId));
    } catch (err) {
      console.error('8w/me: could not load your shares', err);
      return [];
    }
    // Only shares that have been accepted are connections; an offer still waiting is not (a row from before
    // migration 032 has no status and is accepted).
    return data
      .filter((r) => (r.status || 'accepted') === 'accepted')
      .map((r) => ({ entryId: r.entry_id || null, tripId: r.trip_id || null, userId: r.shared_with }));
  }

  // When each entry shared WITH the signed-in person reached them — so "new since
  // your last visit" can tell a meal someone shared today from one they logged last year.
  async function listSharesToMe() {
    const userId = await currentUserId();
    if (!userId) return [];
    let data;
    try {
      data = await fetchAllRows(() => supabaseClient
        .from('shares')
        .select('id, entry_id, created_at, status')
        .eq('shared_with', userId));
    } catch (err) {
      console.error('8w/me: could not load shares to you', err);
      return [];
    }
    return data
      .filter((r) => r.entry_id && (r.status || 'accepted') === 'accepted')
      .map((r) => ({ entryId: r.entry_id, createdAt: r.created_at }));
  }

  async function getShareUserIds(entryId) {
    const { data, error } = await supabaseClient
      .from('shares')
      .select('shared_with')
      .eq('entry_id', entryId);
    if (error || !data) return new Set();
    return new Set(data.map((row) => row.shared_with));
  }

  // For the owner's share panel: each person an entry is shared with, and whether they have accepted yet
  // ('accepted'), or the offer is still waiting. A person who declined shows as waiting too: the sender is
  // never shown a refusal as such.
  async function getShareStatuses(entryId) {
    const { data, error } = await supabaseClient
      .from('shares')
      .select('shared_with, status')
      .eq('entry_id', entryId);
    if (error || !data) return new Map();
    return new Map(data.map((row) => [row.shared_with, row.status === 'accepted' ? 'accepted' : 'waiting']));
  }

  // Why the last share was refused, for a friendly message. Only the daily limit is told apart: a
  // refusal because someone blocked you looks like any other refusal on purpose (a block is silent).
  let lastShareRefusal = null;
  const shareRefusalReason = () => lastShareRefusal;

  async function shareEntry(entryId, userId) {
    lastShareRefusal = null;
    const ownerId = await currentUserId();
    if (!ownerId) return false;
    // One id for every attempt: a repeat after a lost reply meets the stored row (same id, or the
    // unique entry+person rule from migration 025) and gets "duplicate", which means already shared.
    const shareId = newId();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('shares').insert({ id: shareId, entry_id: entryId, shared_with: userId, shared_by: ownerId }),
      { idempotent: true, duplicateIsSuccess: true }
    );
    if (error && /rate_limit_reached/.test(String(error.message || ''))) lastShareRefusal = 'fast';
    else if (error && (error.code === '54000' || /share_limit_reached/.test(String(error.message || '')))) lastShareRefusal = 'limit';
    return !error;
  }

  async function unshareEntry(entryId, userId) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('shares').delete().eq('entry_id', entryId).eq('shared_with', userId),
      { idempotent: true }
    );
    return !error;
  }

  // ---------- hiding, muting, blocking and reporting (migration 031) ----------
  // What a receiver can do about something they were sent. A mute hides a person's shared entries and
  // silences their new shares, without telling them; a block does that and also ends every share between
  // the two and stops them sharing with you again. Neither is ever shown to the other person.

  async function blockUser(userId, kind) {
    if (!userId) return false;
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.rpc('block_user', { p_user: userId, p_kind: kind === 'mute' ? 'mute' : 'block' }),
      { idempotent: true }
    );
    return !error;
  }

  async function unblockUser(userId) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('blocks').delete().eq('blocked_id', userId),
      { idempotent: true }
    );
    return !error;
  }

  // The people the signed-in person has blocked or muted, newest first.
  async function listBlocks() {
    const { data, error } = await supabaseClient
      .from('blocks')
      .select('blocked_id, kind, created_at')
      .order('created_at', { ascending: false });
    if (error || !data) return [];
    return data.map((r) => ({ userId: r.blocked_id, kind: r.kind, createdAt: r.created_at }));
  }

  // Accept-first sharing (migration 032). A share from someone you have not said yes to arrives as an
  // offer that gives you no access until you accept it. Accepting once can also mean "always": that
  // person's later shares then arrive without asking, and any other offers waiting from them come in too.
  //
  // A request that can no longer be answered (it expired, or the sender withdrew it) comes back as "no pending
  // offer" (migration 037 added the expiry). acceptRefusalReason() tells that apart from a failure worth retrying.
  let lastAcceptRefusal = null;
  const acceptRefusalReason = () => lastAcceptRefusal;
  async function acceptShare(entryId, always) {
    lastAcceptRefusal = null;
    if (!entryId) return false;
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.rpc('accept_share', { p_entry: entryId, p_always: !!always }),
      { idempotent: true }
    );
    if (error && (error.code === 'P0002' || /no pending offer/.test(String(error.message || '')))) lastAcceptRefusal = 'gone';
    return !error;
  }

  // Decline an offer (or hide a share you had accepted), optionally blocking the sender too. Silent: the
  // sender sees nothing change, and a declined share cannot be pushed back.
  async function declineShare(entryId, block) {
    if (!entryId) return false;
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.rpc('decline_share', { p_entry: entryId, p_block: !!block }),
      { idempotent: true }
    );
    return !error;
  }

  // Take a shared entry out of the signed-in person's own view (the sender is not told).
  const hideSharedEntry = (entryId) => declineShare(entryId, false);

  // The people the signed-in person has said "always accept" to, newest first.
  async function listTrusted() {
    const { data, error } = await supabaseClient
      .from('sender_trust')
      .select('sender_id, created_at')
      .order('created_at', { ascending: false });
    if (error || !data) return [];
    return data.map((r) => ({ userId: r.sender_id, createdAt: r.created_at }));
  }

  // Back to "ask me each time" for one person.
  async function stopTrusting(userId) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('sender_trust').delete().eq('sender_id', userId),
      { idempotent: true }
    );
    return !error;
  }

  const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'other'];

  // File a report about a person (and optionally one entry they shared). Never repeated automatically:
  // a repeat would file it twice. Resolves { ok, limited } (limited: today's 20 reports are used up).
  async function reportUser({ userId, entryId, reason, note }) {
    const me = await currentUserId();
    if (!me || !userId || !REPORT_REASONS.includes(reason)) return { ok: false, limited: false };
    const text = String(note || '').trim().slice(0, 500);
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('reports').insert({ reporter_id: me, reported_id: userId, entry_id: entryId || null, reason, note: text || null })
    );
    const limited = !!error && (error.code === '54000' || /report_limit_reached/.test(String(error.message || '')));
    return { ok: !error, limited };
  }

  // Admin only (the database refuses anyone else): the report queue and what to do about one.
  async function listReports() {
    const { data, error } = await supabaseClient.rpc('admin_list_reports');
    return (error || !data) ? [] : data;
  }

  async function resolveReport(reportId, action, note) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.rpc('admin_resolve_report', { p_id: reportId, p_action: action, p_note: note || null })
    );
    return !error;
  }

  // ---------- inviting someone not yet on 8w/me ----------

  async function createInvite({ entryId, phone, email }) {
    lastShareRefusal = null;
    const ownerId = await currentUserId();
    if (!ownerId) return null;
    const inviteId = newId();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient
        .from('invites')
        .insert({
          id: inviteId,
          entry_id: entryId,
          invited_by: ownerId,
          invited_phone: phone || null,
          invited_email: email || null,
          channel: phone ? 'sms' : 'email',
        })
        .select('id')
        .single(),
      { idempotent: true, duplicateOnRepeatIsSuccess: true }
    );
    if (error && (error.code === '54000' || /invite_limit_reached/.test(String(error.message || '')))) lastShareRefusal = 'limit';
    return error ? null : inviteId;
  }

  // Invitations addressed to this person's confirmed email become offers in their bell (migration 034).
  // Run once per browser session, when the app opens, so an existing member finds out without having
  // to open a link. Nothing is returned that could say whether anyone was waiting.
  async function sweepInvitations() {
    try {
      if (sessionStorage.getItem('bb_invite_sweep')) return false;
      sessionStorage.setItem('bb_invite_sweep', '1');
    } catch (e) { /* no session storage: just try */ }
    const { error } = await supabaseClient.rpc('claim_pending_invites');
    return !error;
  }

  async function listInvitesForEntry(entryId) {
    const { data, error } = await supabaseClient
      .from('invites')
      .select('id, invited_phone, invited_email, channel, status, claimed_by')
      .eq('entry_id', entryId);
    return (error || !data) ? [] : data;
  }

  // ---------- cross-user duplicate detection ----------

  async function getOtherEntrySignatures() {
    const userId = await currentUserId();
    try {
      return await fetchAllRows(() => supabaseClient
        .from('entry_signatures')
        .select('id, owner_id, place_name, ate_on, coords, created_at')
        .neq('owner_id', userId));
    } catch (err) {
      console.error('8w/me: could not load entry signatures', err);
      return [];
    }
  }

  async function getEntrySignature(entryId) {
    const { data, error } = await supabaseClient
      .from('entry_signatures')
      .select('id, owner_id, place_name, ate_on, coords, created_at')
      .eq('id', entryId)
      .maybeSingle();
    return (error || !data) ? null : data;
  }

  async function resolveDuplicateByRemovingMine(myEntryId, keepEntryId, grantShare) {
    const { error } = await supabaseClient.rpc('resolve_duplicate_by_removing_mine', {
      p_my_entry_id: myEntryId,
      p_keep_entry_id: keepEntryId,
      p_grant_share: grantShare,
    });
    return !error;
  }

  async function isConnectedByShare(entryIdA, entryIdB, otherOwnerId) {
    const userId = await currentUserId();
    const { data, error } = await supabaseClient
      .from('shares')
      .select('id')
      .in('entry_id', [entryIdA, entryIdB])
      .in('shared_with', [userId, otherOwnerId])
      .limit(1);
    return !error && data && data.length > 0;
  }

  async function reportPossibleDuplicate(myEntryId, otherOwnerId, otherEntryId, type, message) {
    // Safe to repeat since migration 026: while a notification for the pair is still pending, the
    // database skips the insert, so a repeat after a lost reply creates nothing new.
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.rpc('report_possible_duplicate', {
        p_my_entry_id: myEntryId,
        p_other_owner_id: otherOwnerId,
        p_other_entry_id: otherEntryId,
        p_type: type,
        p_message: message,
      }),
      { idempotent: true }
    );
    return !error;
  }

  // Notifications are kept — read or not — for this long; after that the
  // notifications page moves them to an archive. Nothing is deleted: the age is
  // judged on the way out, so there is no job to run and nothing to migrate.
  const NOTIFICATION_WINDOW_DAYS = 30;

  async function getNotifications() {
    const { data, error } = await supabaseClient
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(300);
    if (error || !data) return [];
    return data.map((row) => ({
      id: row.id,
      type: row.type,
      entryId: row.entry_id,
      otherUserId: row.other_user_id,
      otherEntryId: row.other_entry_id,
      message: row.message,
      status: row.status,
      createdAt: row.created_at,
    }));
  }

  async function countPendingNotifications() {
    const userId = await currentUserId();
    if (!userId) return 0;
    const { count, error } = await supabaseClient
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'pending')
      .gte('created_at', new Date(Date.now() - NOTIFICATION_WINDOW_DAYS * 86400000).toISOString());
    return error ? 0 : (count || 0);
  }

  async function updateNotificationStatus(id, status) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('notifications').update({ status }).eq('id', id),
      { idempotent: true }
    );
    return !error;
  }

  // ---------- reactions ----------
  // One per person per entry (supabase/migrations/021_reactions.sql). Row-level
  // security decides what comes back: your own reactions on entries shared with
  // you, and everyone's on entries you wrote — never the other recipients'.

  async function listReactions(entryIds) {
    const ids = (entryIds || []).filter(Boolean);
    if (!ids.length) return [];
    const { data, error } = await supabaseClient
      .from('reactions')
      .select('id, entry_id, user_id, kind, created_at')
      .in('entry_id', ids);
    if (error || !data) return [];
    return data.map((r) => ({ id: r.id, entryId: r.entry_id, userId: r.user_id, kind: r.kind, createdAt: r.created_at }));
  }

  // Sets, switches, or — if it is the same kind again — takes back the signed-in
  // person's reaction. `current` is their existing row ({ id, kind }) or null.
  // Resolves to { id, kind } for what is now in force, null if it was taken back,
  // and undefined if it didn't go through.
  async function toggleReaction(entryId, kind, current) {
    const userId = await currentUserId();
    if (!userId) return undefined;
    if (current && current.kind === kind) {
      const { error } = await AteWithMeWrites.write(
        () => supabaseClient.from('reactions').delete().eq('id', current.id),
        { idempotent: true }
      );
      return error ? undefined : null;
    }
    if (current) {
      const { error } = await AteWithMeWrites.write(
        () => supabaseClient.from('reactions').update({ kind }).eq('id', current.id),
        { idempotent: true }
      );
      return error ? undefined : { id: current.id, kind };
    }
    // One reaction per person per entry is a database rule, so "duplicate" means one is already
    // there (our own earlier try, or another device): use it, and set the kind asked for.
    const reactionId = newId();
    const made = await AteWithMeWrites.write(
      () => supabaseClient.from('reactions').insert({ id: reactionId, entry_id: entryId, user_id: userId, kind }).select('id').single(),
      { idempotent: true, duplicateIsSuccess: true }
    );
    if (made.error) return undefined;
    if (made.outcome !== 'duplicate') return { id: reactionId, kind };
    const { data: existing, error: lookupError } = await supabaseClient
      .from('reactions').select('id, kind').eq('entry_id', entryId).eq('user_id', userId).maybeSingle();
    if (lookupError || !existing) return undefined;
    if (existing.kind !== kind) {
      const { error } = await AteWithMeWrites.write(
        () => supabaseClient.from('reactions').update({ kind }).eq('id', existing.id),
        { idempotent: true }
      );
      if (error) return undefined;
    }
    return { id: existing.id, kind };
  }

  // Looking at an entry is how the notifications about it get answered — a
  // reaction to your own meal, someone sharing one with you, or an entry
  // that became fully yours when its old owner's account was erased — so
  // they stop lighting the bell once you have been to see it.
  async function markEntryNotificationsSeen(entryId) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient
        .from('notifications')
        .update({ status: 'actioned' })
        .eq('entry_id', entryId)
        .in('type', ['reaction', 'shared_with_you', 'entry_transferred'])
        .eq('status', 'pending'),
      { idempotent: true }
    );
    return !error;
  }

  // ---------- trips ----------

  function mapTripRow(row) {
    return {
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      startsOn: row.starts_on || null,
      endsOn: row.ends_on || null,
      city: row.city || null,
    };
  }

  async function listTrips() {
    const userId = await currentUserId();
    if (!userId) return [];
    const { data, error } = await supabaseClient
      .from('trips')
      .select('id, name, created_at, starts_on, ends_on, city')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false });
    return (error || !data) ? [] : data.map(mapTripRow);
  }

  async function getTrip(id) {
    const { data, error } = await supabaseClient
      .from('trips')
      .select('id, name, created_at, starts_on, ends_on, city')
      .eq('id', id)
      .maybeSingle();
    return (error || !data) ? null : mapTripRow(data);
  }

  async function createTrip(name, opts) {
    const userId = await currentUserId();
    if (!userId) return null;
    const tripId = newId();
    const TRIP_COLUMNS = 'id, name, created_at, starts_on, ends_on, city';
    // Same rules the database enforces (migration 030): real days between 1900 and 2100, and an end
    // that is not before the start; anything else is left empty rather than failing the whole trip.
    const tripStart = validDay((opts && opts.startsOn) || null, EARLIEST_DAY, LATEST_OCCASION_DAY);
    let tripEnd = validDay((opts && opts.endsOn) || null, EARLIEST_DAY, LATEST_OCCASION_DAY);
    if (tripStart && tripEnd && tripEnd < tripStart) tripEnd = null;
    const made = await AteWithMeWrites.write(
      () => supabaseClient
        .from('trips')
        .insert({
          id: tripId,
          owner_id: userId,
          name: clipText(String(name || ''), 200),
          starts_on: tripStart,
          ends_on: tripEnd,
          city: (opts && opts.city) ? clipText(String(opts.city), 100) : null,
        })
        .select(TRIP_COLUMNS)
        .single(),
      { idempotent: true, duplicateOnRepeatIsSuccess: true }
    );
    if (made.error) return null;
    let row = made.data;
    if (!row) {   // our earlier try stored it and its reply was lost: read it back
      const found = await supabaseClient.from('trips').select(TRIP_COLUMNS).eq('id', tripId).single();
      row = found.error ? null : found.data;
    }
    return row ? mapTripRow(row) : null;
  }

  async function deleteTrip(id) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('trips').delete().eq('id', id),
      { idempotent: true }
    );
    return !error;
  }

  async function assignEntryToTrip(entryId, tripId) {
    journalChangedHere();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('entries').update({ trip_id: tripId }).eq('id', entryId),
      { idempotent: true }
    );
    return !error;
  }

  // ---------- place notes ----------
  // A running note about a place ("always get the garlic naan"), not tied
  // to any one meal — see supabase/migrations/014_place_notes_and_trip_dates.sql.

  async function getPlaceNote(placeName) {
    const userId = await currentUserId();
    if (!userId || !placeName) return null;
    const { data, error } = await supabaseClient
      .from('place_notes')
      .select('note, updated_at')
      .eq('owner_id', userId)
      .eq('place_name', placeName)
      .maybeSingle();
    return (error || !data) ? null : { note: data.note, updatedAt: data.updated_at };
  }

  async function savePlaceNote(placeName, note) {
    const userId = await currentUserId();
    if (!userId || !placeName) return false;
    const trimmed = clipText((note || '').trim(), 5000);
    if (!trimmed) {
      const { error } = await AteWithMeWrites.write(
        () => supabaseClient.from('place_notes').delete().eq('owner_id', userId).eq('place_name', placeName),
        { idempotent: true }
      );
      return !error;
    }
    const savedAt = new Date().toISOString();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient
        .from('place_notes')
        .upsert(
          { owner_id: userId, place_name: clipText(String(placeName), 200), note: trimmed, updated_at: savedAt },
          { onConflict: 'owner_id,place_name' }
        ),
      { idempotent: true }
    );
    return !error;
  }

  // ---------- recommendations ----------

  // The middle tier: what other households think, with nobody identifiable.
  // The three-household floor lives in the database (migration 011), not
  // here — a privacy rule enforced in the browser is a suggestion.
  async function recommendedPlaces(city) {
    const { data, error } = await supabaseClient.rpc('bb_recommend_places', {
      target_city: city || null,
    });
    if (error || !data) return [];
    return data.map((r) => ({
      placeName: r.place_name,
      city: r.city,
      country: r.country,
      cuisine: r.cuisine,
      households: Number(r.households),
      meals: Number(r.meals),
      avgRating: Number(r.avg_rating),
    }));
  }

  // ---------- want to try (wishlist) ----------

  function mapWishRow(row) {
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      placeName: row.place_name,
      city: row.city || null,
      recommendedBy: row.recommended_by,
      note: row.note,
      status: row.status,
      entryId: row.entry_id,
      remindOn: row.remind_on || null,   // 'YYYY-MM-DD': the day 8w/me reminds the person (migration 067)
      createdAt: row.created_at,
    };
  }

  // A real calendar day as 'YYYY-MM-DD', or null. The database also refuses days outside 2000-2100.
  function cleanDay(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    if (!m) return null;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return (d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) && Number(m[1]) >= 2000 && Number(m[1]) <= 2100) ? String(text) : null;
  }

  async function listWishes() {
    const userId = await currentUserId();
    if (!userId) return [];
    const { data, error } = await supabaseClient
      .from('wishlist')
      .select('*')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false });
    return (error || !data) ? [] : data.map(mapWishRow);
  }

  async function createWish(wish) {
    const userId = await currentUserId();
    if (!userId) return null;
    const wishId = newId();
    const made = await AteWithMeWrites.write(
      () => supabaseClient
        .from('wishlist')
        .insert({
          id: wishId,
          owner_id: userId,
          kind: wish.kind || 'place',
          title: clipText(String(wish.title || ''), 200),
          place_name: wish.placeName ? clipText(String(wish.placeName), 200) : null,
          city: wish.city ? clipText(String(wish.city), 100) : null,
          recommended_by: wish.recommendedBy ? clipText(String(wish.recommendedBy), 200) : null,
          note: wish.note ? clipText(String(wish.note), 2000) : null,
          remind_on: cleanDay(wish.remindOn),
        })
        .select('*')
        .single(),
      { idempotent: true, duplicateOnRepeatIsSuccess: true }
    );
    if (made.error) return null;
    let row = made.data;
    if (!row) {   // our earlier try stored it and its reply was lost: read it back
      const found = await supabaseClient.from('wishlist').select('*').eq('id', wishId).single();
      row = found.error ? null : found.data;
    }
    return row ? mapWishRow(row) : null;
  }

  // Set, change or clear (null) the day an open item reminds the person. A new day makes it due again (the database does that).
  async function setWishReminder(id, day) {
    const clean = day === null ? null : cleanDay(day);
    if (day !== null && !clean) return false;
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('wishlist').update({ remind_on: clean, updated_at: new Date().toISOString() }).eq('id', id),
      { idempotent: true }
    );
    return !error;
  }

  async function deleteWish(id) {
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('wishlist').delete().eq('id', id),
      { idempotent: true }
    );
    return !error;
  }

  // Turns a wish into a real draft entry and links the two, so the list can
  // later show that a recommendation actually paid off rather than just
  // losing the row. A dish fills in the food; a place fills in where.
  async function logWish(wish) {
    const now = new Date().toISOString();
    const entry = {
      id: newId(),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      ateOn: toDateInputValue(new Date()),
    };
    if (wish.kind === 'dish') {
      entry.food = wish.title;
      if (wish.placeName) entry.placeName = wish.placeName;
    } else {
      entry.placeName = wish.title;
    }
    const saved = await saveEntry(entry);
    if (!saved) return null;

    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('wishlist').update({ status: 'done', entry_id: entry.id, updated_at: now }).eq('id', wish.id),
      { idempotent: true }
    );
    // The entry itself is already saved at this point — returning null here
    // would hide a real draft entry from the caller (and risk a duplicate
    // orphan draft if they retry, thinking nothing happened). The wishlist
    // link is secondary bookkeeping; a failure there shouldn't discard the
    // entry that was actually created.
    if (error) console.error('logWish: entry saved but linking it back to the wish failed', error);
    return entry.id;
  }

  async function reopenWish(id) {
    const reopenedAt = new Date().toISOString();
    const { error } = await AteWithMeWrites.write(
      () => supabaseClient.from('wishlist').update({ status: 'open', entry_id: null, updated_at: reopenedAt }).eq('id', id),
      { idempotent: true }
    );
    return !error;
  }


  // ---------- small copies for photos saved before thumbnails existed ----------
  // Run from the My Entries page, in the background, for the signed-in person's OWN entries only. For
  // each entry's first photo (the only one a card ever shows) that has no small copy yet: download
  // the original, shrink it in the browser, save the copy beside it (same private folder), and record
  // it as `thumbPath` on the entry. Nothing a person sees changes except that cards get lighter.
  //
  // Safety:
  //  - it touches ONLY the `photos` column, and never `updated_at`, so the order of the journal is
  //    unchanged;
  //  - it re-reads the entry first and writes only if the entry has not changed since that read
  //    (`updated_at` must still match), merging into the fresh photo list, so an edit made at the
  //    same moment is never overwritten; if the entry moved on, it is simply tried again next time;
  //  - the small copy is uploaded before it is recorded, so an entry never points at a missing file;
  //  - a few photos per visit, one at a time, and a photo that cannot be shrunk is remembered and
  //    not tried again on this device.
  const BACKFILL_MAX_PER_RUN = 3;
  const BACKFILL_SKIP_KEY = 'atewithme:thumb-skip';
  const BACKFILL_FAIL_KEY = 'atewithme:thumb-fail';
  const BACKFILL_GIVE_UP_AFTER = 3;   // failed visits (missing file, no link, download error) before a photo is left alone
  const backfillTried = new Set();   // photos already attempted during this page view

  function backfillSkipList() {
    try { return JSON.parse(localStorage.getItem(BACKFILL_SKIP_KEY) || '[]'); } catch (e) { return []; }
  }

  function backfillRememberSkip(path) {
    try {
      const list = backfillSkipList().filter((p) => p !== path);
      list.push(path);
      localStorage.setItem(BACKFILL_SKIP_KEY, JSON.stringify(list.slice(-500)));
    } catch (e) { /* storage blocked: it just tries again next visit */ }
  }

  function backfillFailures() {
    try { return JSON.parse(localStorage.getItem(BACKFILL_FAIL_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  // Counted per photo, so one entry whose file is gone cannot hold up the entries behind it.
  function backfillNoteFailure(path) {
    try {
      const failures = backfillFailures();
      failures[path] = (failures[path] || 0) + 1;
      const kept = Object.keys(failures).slice(-500).reduce((out, key) => { out[key] = failures[key]; return out; }, {});
      localStorage.setItem(BACKFILL_FAIL_KEY, JSON.stringify(kept));
    } catch (e) { /* storage blocked: it just tries again next visit */ }
  }

  function backfillIsSmall(photo) {
    const edge = Math.max(Number(photo.width) || 0, Number(photo.height) || 0);
    const limit = typeof THUMB_MAX_DIM === 'number' ? THUMB_MAX_DIM : 480;
    return edge > 0 && edge <= limit;   // as cheap to show as its own small copy
  }

  async function attachThumbPath(entryId, path, thumbPath) {
    const { data: fresh, error } = await supabaseClient.from('entries').select('photos, updated_at').eq('id', entryId).maybeSingle();
    if (error || !fresh) return false;
    const photos = Array.isArray(fresh.photos) ? fresh.photos : [];
    if (!photos.some((p) => p && p.path === path && !p.thumbPath)) return false;   // already done, or the photo is gone
    const next = photos.map((p) => (p && p.path === path && !p.thumbPath ? { ...p, thumbPath } : p));
    const result = await AteWithMeWrites.write(
      () => supabaseClient.from('entries').update({ photos: next }).eq('id', entryId).eq('updated_at', fresh.updated_at).select('id'),
      { idempotent: true }
    );
    if (result.error) return false;
    return Array.isArray(result.data) ? result.data.length === 1 : true;
  }

  async function backfillOne(entry) {
    const first = entry.photos[0];
    backfillTried.add(first.path);
    const url = (await signPaths([first.path])).get(first.path);
    if (!url) { backfillNoteFailure(first.path); return false; }
    const response = await fetch(url);
    if (!response.ok) { backfillNoteFailure(first.path); return false; }
    const made = await makeThumbnailFromBlob(await response.blob());
    if (!made || !made.thumbDataUrl) { backfillRememberSkip(first.path); return false; }
    const photo = { path: first.path, thumbDataUrl: made.thumbDataUrl };
    const thumbPath = await ensureThumbnail(entry.id, photo);
    if (!thumbPath) return false;
    return attachThumbPath(entry.id, first.path, thumbPath);
  }

  // Returns how many photos got a small copy. Never throws.
  async function backfillThumbnails(entries, opts) {
    try {
      if (typeof makeThumbnailFromBlob !== 'function' || typeof fetch !== 'function') return 0;
      const me = await currentUserId();
      if (!me) return 0;
      const skip = new Set(backfillSkipList());
      const failures = backfillFailures();
      const todo = (entries || []).filter((e) => {
        const first = e && e.ownerId === me && Array.isArray(e.photos) ? e.photos[0] : null;
        return first && first.path && !first.thumbPath && !backfillTried.has(first.path) && !skip.has(first.path)
          && (failures[first.path] || 0) < BACKFILL_GIVE_UP_AFTER && !backfillIsSmall(first);
      }).slice(0, (opts && opts.max) || BACKFILL_MAX_PER_RUN);
      let done = 0;
      for (const entry of todo) {
        try {
          if (await backfillOne(entry)) done += 1;
        } catch (err) {
          backfillNoteFailure(entry.photos[0].path);
          console.warn('8w/me: could not make a small copy of a photo, will try again later', err);
        }
      }
      return done;
    } catch (err) {
      return 0;
    }
  }

  // ---------- photos that fail to load once ----------
  // A signed photo link stays valid for an hour, yet a picture sometimes fails on its first
  // request (a connection dropped while moving between pages) and loads fine a moment later;
  // before this, it stayed a broken box until the person left the page and came back. A
  // failed photo is now asked for again, three times at most. Pictures that load first time are
  // unaffected, and a dead link (an expired or missing file) just fails the same way as before.
  const PHOTO_RETRY_DELAYS_MS = [600, 2000, 5000];

  function installPhotoRetry() {
    if (typeof document === 'undefined' || !document.addEventListener) return;
    document.addEventListener('error', (event) => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG') return;
      const src = img.getAttribute('src') || '';
      if (src.indexOf('/storage/v1/object/sign/') === -1) return;
      const tried = Number(img.dataset.photoRetry || 0);
      if (tried >= PHOTO_RETRY_DELAYS_MS.length) return;
      img.dataset.photoRetry = String(tried + 1);
      setTimeout(() => {
        if (!img.isConnected || img.getAttribute('src') !== src) return;
        img.removeAttribute('src');
        img.src = src;
      }, PHOTO_RETRY_DELAYS_MS[tried]);
    }, true);
  }
  installPhotoRetry();

  return {
    newId,
    getCurrentUserId: currentUserId,
    clearLocalCopies,
    recommendedPlaces,
    listWishes,
    createWish,
    setWishReminder,
    deleteWish,
    logWish,
    reopenWish,
    getEntry,
    saveEntry,
    deleteEntry,
    listEntries,
    attachCovers,
    backfillThumbnails,
    exportAllAsJson,
    importFromJson,
    duplicateForLogAgain,
    getRankingOrder,
    setRankingOrder,
    blockUser,
    unblockUser,
    listBlocks,
    hideSharedEntry,
    acceptShare,
    acceptRefusalReason,
    refreshPhotoLink,
    declineShare,
    listTrusted,
    stopTrusting,
    getShareStatuses,
    reportUser,
    REPORT_REASONS,
    listReports,
    resolveReport,
    shareRefusalReason,
    getDirectoryEntries,
    listConnections,
    sweepInvitations,
    listMyShares,
    listSharesToMe,
    getShareUserIds,
    shareEntry,
    unshareEntry,
    createInvite,
    listInvitesForEntry,
    getOtherEntrySignatures,
    getEntrySignature,
    isConnectedByShare,
    reportPossibleDuplicate,
    resolveDuplicateByRemovingMine,
    NOTIFICATION_WINDOW_DAYS,
    getNotifications,
    countPendingNotifications,
    updateNotificationStatus,
    listReactions,
    toggleReaction,
    markEntryNotificationsSeen,
    listTrips,
    getTrip,
    createTrip,
    deleteTrip,
    assignEntryToTrip,
    getPlaceNote,
    savePlaceNote,
  };
})();
