// The capture screen — one screen where the nine-step wizard, Smart Entry and
// Quick Log used to be three separate experiences.
//
//   • One box: type the dish, say it, or show it. A sentence can be "smart
//     filled" (the same extraction Smart Entry did); a single dish name is just
//     saved. Nothing is required except the dish.
//   • Eight tiles for everything else (when, where, who, who cooked, the
//     occasion, the dish, the verdict, photos). Each opens a small sheet; the
//     answers that are easy to guess (when, where from your recent places) are
//     already filled in, so most entries never need a sheet at all.
//   • Autosave: every change saves a draft; "Save entry" completes it.
//
// It writes exactly the same fields, through the same AteWithMeStorage, as the
// old pages did — old entries open in it, and entries made here open anywhere.
document.addEventListener('atewithme:ready', async () => {
  const $ = (id) => document.getElementById(id);
  const svg = (name, cls) => AteWithMeIcons.svg(name, cls);
  const esc = escapeHtml;
  const plain = (label) => String(label || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();   // "🍳 Breakfast" → "Breakfast"
  const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;

  const el = {
    text: $('cap-text'), feel: $('cap-feel'), box: $('cap-box'), photos: $('cap-photos'),
    photoBtn: $('cap-photo-btn'), photoInput: $('cap-photo-input'), photoHint: $('cap-photo-hint'),
    micBtn: $('cap-mic-btn'), micLabel: $('cap-mic-label'),
    fill: $('cap-fill-btn'), fillLabel: $('cap-fill-label'), hint: $('cap-hint'),
    status: $('cap-status'), tiles: $('cap-tiles'), count: $('cap-count'), preview: $('cap-preview'),
    kicker: $('cap-kicker'), title: $('cap-title'), saved: $('autosave-hint'),
    bar: $('cap-bar'), barMsg: $('cap-bar-msg'), draftBtn: $('cap-draft-btn'), saveBtn: $('cap-save-btn'),
  };

  const MAX_PHOTOS = 5;
  const MAX_PHOTO_BYTES = 700 * 1024;
  const MAX_VIDEOS = 4;
  const MAX_FILE_BYTES = 1.5 * 1024 * 1024;
  // Phone photos run 1.5-6 MB (12-24 MP), 10-20 MB at 48-50 MP; only 200 MP modes (25-40 MB) pass this
  // line. Those decode to roughly a gigabyte of pixels, which can run the tab out of memory, so ask
  // for a standard-resolution photo. (RAW/ProRAW is a DNG and is already refused by type.)
  const MAX_SOURCE_PHOTO_BYTES = 25 * 1024 * 1024;
  const DATE_RELEVANT = ['birthday', 'anniversary', 'celebration', 'other'];

  const profile = (typeof AteWithMeProfile !== 'undefined' && AteWithMeProfile.get()) || {};
  const myId = profile.id || (await AteWithMeStorage.getCurrentUserId());

  // ============================================================
  // state
  // ============================================================
  function blankEntry() {
    return {
      id: null, status: 'draft', createdAt: null,
      food: '', mealType: guessMealTypeFromTime(), mealTypeAutoPicked: true, cuisine: null,
      ateOn: toDateInputValue(new Date()), timeMode: 'fuzzy', timeOfDay: guessTimeOfDayFromTime(), timeAutoPicked: true, exactTime: null,
      placeName: '', placeAddress: null, placeType: null, placeSource: null, coords: null, city: null, country: null,
      companionTypes: [], companionNames: null, companionDetail: null,
      madeBy: null, madeByName: null, reason: null, occasionDate: null,
      ingredientsText: null, ingredientsLink: null, ingredientsFile: null, drinks: null,
      likedQualities: [], likedOther: null, rating: null, wouldEatAgain: null, eatAgainFrequency: null, personalRank: null, reflection: null,
      photos: [], videos: [], foodSource: null, menuUrl: null, menuDishDescription: null, aiParsed: false, tripId: null,
    };
  }

  let entry = blankEntry();
  let storedStatus = null;              // status of the entry we opened, if we opened one
  const touched = new Set();            // fields a person set by hand (smart fill never overwrites these)
  const auto = new Set();               // fields filled in for them (smart fill, suggestions) — shown with a sparkle
  const otherOpen = {};                 // "Something else" text boxes that are open
  let reasonHint = '';
  let datePickOpen = false;
  let usedSmartFill = false;
  let allEntries = null;                // fetched once, on demand (recent places, history)
  let lastTile = null;

  function normalize(e) {
    const base = blankEntry();
    const out = { ...base, ...e };
    out.companionTypes = e.companionTypes || (e.companionType ? [e.companionType] : []);
    out.likedQualities = e.likedQualities || [];
    out.photos = (e.photos || []).map((p) => ({ ...p }));
    out.videos = (e.videos || []).map((v) => ({ ...v }));
    out.food = e.food || '';
    out.placeName = e.placeName || '';
    if (!out.ateOn) out.ateOn = base.ateOn;
    if (!out.mealType) { out.mealType = base.mealType; out.mealTypeAutoPicked = true; }
    if (out.timeMode !== 'exact' && !out.timeOfDay) { out.timeOfDay = base.timeOfDay; out.timeAutoPicked = true; }
    if (!out.timeMode) out.timeMode = 'fuzzy';
    return out;
  }

  // ============================================================
  // saving
  // ============================================================
  let saveTimer = null;
  let saveChain = Promise.resolve(true);
  let editSeq = 0;                      // counts edits; savedSeq is the last edit a save has taken in
  let savedSeq = 0;
  let savedFadeTimer = null;

  function indicator(state) {
    const b = el.saved;
    clearTimeout(savedFadeTimer);
    b.classList.remove('error');
    if (state === 'idle') { b.classList.remove('visible'); b.textContent = ''; return; }
    b.classList.add('visible');
    if (state === 'saving') b.textContent = 'Saving…';
    else if (state === 'pending') b.textContent = 'Editing…';
    else if (state === 'saved') {
      b.textContent = '✓ Saved';
      savedFadeTimer = setTimeout(() => b.classList.remove('visible'), 1800);
    } else if (state === 'error') {
      b.textContent = 'Not saved — retrying when you edit';
      b.classList.add('error');
    }
  }

  function ensureId() {
    if (entry.id) return;
    entry.id = AteWithMeStorage.newId();
    entry.createdAt = new Date().toISOString();
    const p = new URLSearchParams(window.location.search);
    p.set('id', entry.id);
    window.history.replaceState({}, '', `${window.location.pathname}?${p.toString()}${window.location.hash}`);
  }

  function hasContent() {
    return !!(entry.food.trim() || entry.photos.length || touched.size);
  }

  function snapshot(final) {
    const now = new Date().toISOString();
    return {
      ...entry,
      food: entry.food.trim(),
      placeName: entry.placeName.trim(),
      status: final ? 'complete' : (storedStatus === 'complete' ? 'complete' : 'draft'),
      createdAt: entry.createdAt || now,
      updatedAt: now,
    };
  }

  function save({ final = false } = {}) {
    clearTimeout(saveTimer);
    saveChain = saveChain.then(async () => {
      if (!final && !hasContent()) { indicator('idle'); return true; }
      ensureId();
      indicator('saving');
      const seq = editSeq;
      let ok = false;
      try { ok = await AteWithMeStorage.saveEntry(snapshot(final)); } catch (err) { ok = false; }
      if (ok) savedSeq = Math.max(savedSeq, seq);
      indicator(ok ? 'saved' : 'error');
      if (ok && final) { storedStatus = 'complete'; }
      return ok;
    });
    return saveChain;
  }

  function scheduleSave(delay = 700) {
    editSeq += 1;
    indicator('pending');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(), delay);
  }

  // best effort when the tab is hidden or closed
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) save(); });
  window.addEventListener('pagehide', () => { if (saveTimer) save(); });

  // The idle sign-out (js/idle-timeout.js) asks every page to save what it holds just before signing
  // someone out, then sends them back to this same entry after they sign in. Anything not yet saved
  // goes in as a DRAFT (a new entry stays a draft; an entry that was already finished is simply updated
  // in place, as autosave already does). Reports false if the save did not go through, so the sign-in
  // page can say so. A finished entry nobody has changed is left alone.
  if (typeof AteWithMeIdleTimeout !== 'undefined') {
    AteWithMeIdleTimeout.beforeSignOut(async () => {
      await saveChain;
      if (storedStatus === 'complete' && editSeq <= savedSeq) return true;
      return save();
    });
  }

  // ============================================================
  // small helpers
  // ============================================================
  function say(message, kind) {
    el.status.textContent = message || '';
    el.status.classList.toggle('error', kind === 'error');
    el.status.classList.toggle('ok', kind === 'ok');
  }

  function dayWord(dateStr) {
    if (!dateStr) return '';
    const today = toDateInputValue(new Date());
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (dateStr === today) return 'Today';
    if (dateStr === toDateInputValue(y)) return 'Yesterday';
    return parseDateInputValue(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function clockWord(t) {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    if (!Number.isFinite(h)) return t;
    return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function offsetDate(daysAgo) { const d = new Date(); d.setDate(d.getDate() - daysAgo); return toDateInputValue(d); }

  function touch(field) { touched.add(field); auto.delete(field); }

  async function getAllEntries() {
    if (!allEntries) { try { allEntries = await AteWithMeStorage.listEntries({ photos: 'none' }); } catch (e) { allEntries = []; } }
    return allEntries;
  }

  function recentPlaces(limit = 4) {
    const counts = {}; const last = {};
    (allEntries || []).forEach((e) => {
      if (!e.placeName) return;
      counts[e.placeName] = (counts[e.placeName] || 0) + 1;
      if (!last[e.placeName] || e.updatedAt > last[e.placeName]) last[e.placeName] = e.updatedAt;
    });
    return Object.keys(counts)
      .sort((a, b) => (counts[b] - counts[a]) || String(last[b]).localeCompare(String(last[a])))
      .slice(0, limit);
  }

  function recentCompanions(limit = 3) {
    const counts = {};
    (allEntries || []).forEach((e) => {
      if (e.ownerId && e.ownerId !== myId) return;
      (typeof splitCompanionNames === 'function' ? splitCompanionNames(e.companionNames) : []).forEach((n) => {
        counts[n] = (counts[n] || 0) + 1;
      });
    });
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, limit);
  }

  // The "Something else" pattern used by single-choice groups: the stored value is
  // either a known key or the free text itself.
  function isKnown(map, value) { return !!value && Object.prototype.hasOwnProperty.call(map, value); }

  // ============================================================
  // photos (shared by the box and the Photos sheet)
  // ============================================================
  // JPEG, PNG and HEIC only (isAcceptedPhotoFile, js/labels.js) -- the storage bucket enforces the same list.
  const looksLikeImage = isAcceptedPhotoFile;

  async function addPhotos(files) {
    let turnedAway = 0;
    let tooBig = 0;
    let full = false;
    for (const file of Array.from(files || [])) {
      if (entry.photos.length >= MAX_PHOTOS) { say(`Up to ${MAX_PHOTOS} photos per entry.`, 'error'); full = true; break; }
      if (!looksLikeImage(file)) { turnedAway += 1; continue; }
      if (file.size > MAX_SOURCE_PHOTO_BYTES) { tooBig += 1; continue; }
      if (isHeicFile(file)) say('Converting HEIC photo…');
      await noteWhenAndWhere(file);   // the original still has its date and place; the saved copy will not
      try {
        const photo = await decodePhotoForUpload(file, { maxBytes: MAX_PHOTO_BYTES });
        entry.photos.push(photo);
        touch('photos');
        say('');
      } catch (err) {
        say(`Couldn't process that photo: ${err && err.message ? err.message : 'unknown error'}`, 'error');
      }
    }
    if (!full && turnedAway) say(turnedAway === 1 ? 'Only JPEG, PNG or HEIC photos can be added — that file was left out.' : `Only JPEG, PNG or HEIC photos can be added — ${turnedAway} files were left out.`, 'error');
    else if (!full && tooBig) say('That photo file is very large (over 25 MB), probably from a 200 MP or high-resolution camera mode — try a standard-resolution photo instead.', 'error');
    renderPhotos();
    renderTiles();
    renderPreview();
    syncFill();
    scheduleSave(300);
    await autoUsePhotoHint();   // after the thumbnails are up: the place look-up can take a few seconds
  }

  // ---------- the photo's own date and place (js/photo-meta.js) ----------
  // Read on this device from the ORIGINAL file and kept only in memory. When nothing would be overwritten it is used at once, with an
  // Undo (no extra taps to log a dish): a NEW entry whose day nobody has chosen takes the photo's day (and, while they are still
  // guesses, its time of day and meal), and an entry with no place takes the photo's place, looked up on OpenStreetMap (the same lookup
  // as "Here"; the coordinates are sent there only then). Anything that WOULD overwrite what the person set is only offered, with a tap.
  // Off unless AteWithMePhotoMeta.isOn().
  let photoHint = null;        // { takenOn, takenTime, coords }: what the photos said and has not been used yet
  let photoApplied = null;     // { date?: snapshot, place?: snapshot, dayText }: what was used automatically, for the note and Undo
  let photoAutoOff = false;    // the person undid it, or said "Not now": stop doing it for this entry
  let photoWorking = false;    // the place is being looked up

  const PHOTO_DATE_KEYS = ['ateOn', 'timeMode', 'timeOfDay', 'timeAutoPicked', 'mealType', 'mealTypeAutoPicked', 'reason', 'occasionDate'];
  const PHOTO_DATE_FLAGS = ['ateOn', 'timeOfDay', 'mealType', 'reason'];
  const PHOTO_PLACE_KEYS = ['placeName', 'placeAddress', 'placeType', 'placeSource', 'coords', 'city', 'country', 'cuisine', 'madeBy'];
  const PHOTO_PLACE_FLAGS = ['placeName', 'cuisine', 'madeBy'];

  function snapshotFields(keys, flags) {
    return { values: Object.fromEntries(keys.map((k) => [k, entry[k]])), touched: flags.filter((f) => touched.has(f)), auto: flags.filter((f) => auto.has(f)), flags, reasonHint };
  }
  function restoreFields(snap) {
    Object.assign(entry, snap.values);
    snap.flags.forEach((f) => { touched.delete(f); auto.delete(f); });
    snap.touched.forEach((f) => touched.add(f));
    snap.auto.forEach((f) => auto.add(f));
    reasonHint = snap.reasonHint;
  }

  async function noteWhenAndWhere(file) {
    if (typeof AteWithMePhotoMeta === 'undefined' || !AteWithMePhotoMeta.isOn() || photoAutoOff) return;   // undone or dismissed: not asked again for this entry
    const found = await AteWithMePhotoMeta.read(file);
    if (!found.takenOn && !found.coords) return;
    photoHint = photoHint || { takenOn: null, takenTime: null, coords: null };
    if (!photoHint.takenOn && found.takenOn) { photoHint.takenOn = found.takenOn; photoHint.takenTime = found.takenTime; }
    if (!photoHint.coords && found.coords) photoHint.coords = found.coords;
  }

  function takenAtDate() {
    if (!photoHint || !photoHint.takenOn) return null;
    const [h, m] = String(photoHint.takenTime || '12:00').split(':').map(Number);
    const d = parseDateInputValue(photoHint.takenOn);
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }

  // Sets the day (and the time of day and meal while those are still guesses) from the photo.
  function useDateFromPhoto() {
    entry.ateOn = photoHint.takenOn; touch('ateOn');
    const at = takenAtDate();
    if (at && photoHint.takenTime) {
      if (entry.timeMode !== 'exact' && !touched.has('timeOfDay')) { entry.timeOfDay = guessTimeOfDayFromTime(at); entry.timeAutoPicked = false; }
      if (entry.mealTypeAutoPicked) entry.mealType = guessMealTypeFromTime(at);
    }
    suggestOccasion();
  }

  // Called after photos are added: uses what the photo said where nothing would be overwritten.
  async function autoUsePhotoHint() {
    if (!photoHint || photoAutoOff) return;
    const dayText = photoHint.takenOn ? `${dayWord(photoHint.takenOn)}${photoHint.takenTime ? `, ${clockWord(photoHint.takenTime)}` : ''}` : '';
    if (photoHint.takenOn && photoHint.takenOn !== entry.ateOn && storedStatus === null && !touched.has('ateOn')) {
      photoApplied = photoApplied || {};
      photoApplied.date = snapshotFields(PHOTO_DATE_KEYS, PHOTO_DATE_FLAGS);
      photoApplied.dayText = dayText;
      useDateFromPhoto();
      photoHint.takenOn = null;
      changed();
    }
    if (photoHint.coords && !entry.coords && !entry.placeName.trim() && !touched.has('placeName')) {
      const coords = photoHint.coords;
      const snap = snapshotFields(PHOTO_PLACE_KEYS, PHOTO_PLACE_FLAGS);
      photoWorking = true; renderPhotoHint();
      let found = false;
      try { found = await applyPlaceFromCoords(coords, { quiet: true }); } catch (err) { found = false; }
      photoWorking = false;
      if (found && photoHint) {
        photoApplied = photoApplied || {};
        photoApplied.place = snap;
        photoHint.coords = null;
      } else {
        restoreFields(snap);   // the lookup failed: leave the entry as it was; the card below still offers the place, to try again
        changed();
      }
    }
    renderPhotoHint();
  }

  function renderPhotoHint() {
    if (!el.photoHint) return;
    if (!entry.photos.length) { photoHint = null; photoApplied = null; photoAutoOff = false; photoWorking = false; }   // the photos are gone, so is what they said
    const offerDate = !!(photoHint && photoHint.takenOn && photoHint.takenOn !== entry.ateOn);
    const offerPlace = !!(photoHint && photoHint.coords && !entry.coords);
    const used = [];
    if (photoApplied && photoApplied.date) used.push(`${svg('calendar')} ${esc(photoApplied.dayText)}`);
    if (photoApplied && photoApplied.place) used.push(`${svg('pin')} ${esc(entry.placeName.trim() || 'location')}`);
    if (!used.length && !photoWorking && !offerDate && !offerPlace) { el.photoHint.hidden = true; el.photoHint.innerHTML = ''; return; }
    const when = offerDate ? `${dayWord(photoHint.takenOn)}${photoHint.takenTime ? `, ${clockWord(photoHint.takenTime)}` : ''}` : '';
    el.photoHint.innerHTML = `
      ${used.length ? `<p class="cap-photo-hint-row"><span>✓ From your photo: ${used.join(' &nbsp;·&nbsp; ')}</span><button type="button" class="btn-ghost btn-sm" data-photo-hint="undo">Undo</button></p>` : ''}
      ${photoWorking ? `<p class="cap-photo-hint-foot">Finding the place from your photo…</p>` : ''}
      ${(offerDate || offerPlace) ? '<p class="cap-photo-hint-title">Your photo also says</p>' : ''}
      ${offerDate ? `<p class="cap-photo-hint-row"><span>${svg('calendar')} Taken ${esc(when)}</span><button type="button" class="chip small" data-photo-hint="date">Use this date</button></p>` : ''}
      ${offerPlace ? `<p class="cap-photo-hint-row"><span>${svg('pin')} It has a location</span><button type="button" class="chip small" data-photo-hint="place">Use this place</button></p>` : ''}
      ${(offerDate || offerPlace) ? '<p class="cap-photo-hint-foot">Read on your phone. The place is looked up only if you tap it. <button type="button" class="btn-ghost btn-sm" data-photo-hint="dismiss">Not now</button></p>' : ''}`;
    el.photoHint.hidden = false;
  }

  if (el.photoHint) {
    el.photoHint.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-photo-hint]');
      if (!btn) return;
      const what = btn.dataset.photoHint;
      if (what === 'undo') {
        if (photoApplied && photoApplied.place) restoreFields(photoApplied.place);
        if (photoApplied && photoApplied.date) restoreFields(photoApplied.date);
        photoApplied = null; photoHint = null; photoAutoOff = true;
        renderPhotoHint(); changed(); return;
      }
      if (!photoHint) return;
      if (what === 'dismiss') { photoHint = null; photoAutoOff = true; renderPhotoHint(); return; }
      if (what === 'date') {
        useDateFromPhoto();
        photoHint.takenOn = null;
        renderPhotoHint(); changed(); return;
      }
      if (what === 'place') {
        btn.disabled = true; btn.textContent = 'Looking up…';
        const coords = photoHint.coords;
        photoHint.coords = null;
        await applyPlaceFromCoords(coords, { keepTypedName: true });
        renderPhotoHint();
      }
    });
  }

  function renderPhotos() {
    const thumbs = entry.photos.map((p, i) => `
      <div class="cap-thumb">
        ${(p.url || p.dataUrl)
    ? `<img src="${esc(p.url || p.dataUrl)}" alt="Photo ${i + 1}">`
    : `<span class="photo-gone" title="This photo's file can't be found, so it can't be shown. You can remove it.">${svg('camera')}<span>Unavailable</span></span>`}
        <button type="button" class="cap-thumb-x" data-photo-rm="${i}" aria-label="Remove photo ${i + 1}">${svg('x')}</button>
      </div>`).join('');
    el.photos.innerHTML = thumbs ? `${thumbs}${entry.photos.length < MAX_PHOTOS ? `<button type="button" class="cap-thumb cap-thumb-add" data-photo-add aria-label="Add another photo">${svg('plus')}</button>` : ''}` : '';
    el.photos.hidden = !thumbs;
    renderPhotoHint();
    // the sheet's grid, if it exists yet
    if (typeof renderMediaSheet === 'function') renderMediaSheet();
  }

  el.photos.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-photo-rm]');
    if (rm) { entry.photos.splice(Number(rm.dataset.photoRm), 1); touch('photos'); renderPhotos(); renderTiles(); renderPreview(); syncFill(); scheduleSave(300); return; }
    if (e.target.closest('[data-photo-add]')) el.photoInput.click();
  });
  el.photoBtn.addEventListener('click', () => el.photoInput.click());
  // Copy the list BEFORE clearing the input: a FileList is live, and resetting the value empties it.
  el.photoInput.addEventListener('change', () => { const files = Array.from(el.photoInput.files || []); el.photoInput.value = ''; addPhotos(files); });

  // drag a photo onto the box
  ['dragenter', 'dragover'].forEach((t) => el.box.addEventListener(t, (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); el.box.classList.add('is-drop'); } }));
  ['dragleave', 'drop'].forEach((t) => el.box.addEventListener(t, () => el.box.classList.remove('is-drop')));
  el.box.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); addPhotos(e.dataTransfer.files); } });
  // paste a photo straight in
  el.text.addEventListener('paste', (e) => {
    const files = Array.from((e.clipboardData && e.clipboardData.files) || []).filter((f) => /^image\//i.test(f.type));
    if (files.length) { e.preventDefault(); addPhotos(files); }
  });

  // ============================================================
  // the box: dish name, smart fill, voice
  // ============================================================
  function autosizeFallback() {
    if (window.CSS && CSS.supports && CSS.supports('field-sizing', 'content')) return;
    [el.text, el.feel].forEach((box) => {
      if (!box) return;
      box.style.height = 'auto';
      box.style.height = `${box.scrollHeight}px`;
    });
  }

  function syncFill() {
    const n = words(el.text.value);
    const photoOnly = n === 0 && entry.photos.some((p) => p.dataUrl);
    const show = n >= 4 || photoOnly;
    el.fill.hidden = !show;
    el.fillLabel.textContent = photoOnly ? 'Identify the dish' : 'Smart fill';
    if (n >= 4) el.hint.textContent = '↵ smart fill  ·  ⇧↵ new line';
    else if (n >= 1) el.hint.textContent = '↵ to save  ·  or add details below';
    else el.hint.textContent = 'Just a dish name is enough.';
  }

  el.text.addEventListener('input', () => {
    entry.food = el.text.value;
    if (entry.foodSource === 'menu' && entry.food.trim() !== entry.menuDishName) {
      entry.foodSource = null; entry.menuUrl = null; entry.menuDishDescription = null;
    }
    touch('food');
    autosizeFallback();
    syncFill();
    renderPreview();
    updateSaveState();
    scheduleSave();
  });

  // The feeling lives in its own field so it never has to be squeezed into the
  // dish name. Same data as the "What made it great?" sheet (entry.reflection).
  el.feel.addEventListener('input', () => {
    autosizeFallback();
    entry.reflection = el.feel.value.trim() ? el.feel.value : null;
    touch('reflection');
    renderPreview();
    renderTiles();
    scheduleSave();
  });
  function syncFeel() {
    if (document.activeElement !== el.feel) el.feel.value = entry.reflection || '';
  }

  el.text.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); finish(); return; }
    e.preventDefault();
    if (words(el.text.value) >= 4 && !usedSmartFill) smartFill();
    else if (el.text.value.trim()) finish();
  });

  // ---------- smart fill (what Smart Entry did, merged into the box) ----------
  async function smartFill() {
    const raw = el.text.value.trim();
    const photo = entry.photos.find((p) => p.dataUrl) || null;
    if (!raw && !photo) return;
    el.fill.disabled = true;
    el.box.classList.add('is-thinking');
    el.fillLabel.textContent = 'Reading it…';
    say('');
    const now = new Date();
    try {
      const result = await AteWithMeAI.extractEntryFromText(raw, {
        today: toDateInputValue(now),
        weekday: now.toLocaleDateString(undefined, { weekday: 'long' }),
        time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        photo,
      });
      const filled = applySmartFill(result, raw);
      usedSmartFill = true;
      entry.aiParsed = true;
      renderAll();
      scheduleSave(200);
      say(filled ? `Filled in ${filled} detail${filled === 1 ? '' : 's'} — tap any tile to adjust.` : 'Nothing more to fill in from that — add details below.', filled ? 'ok' : undefined);
      if (navigator.vibrate) navigator.vibrate(12);
    } catch (err) {
      say(AteWithMeAI.friendlyErrorMessage(err), 'error');
    } finally {
      el.fill.disabled = false;
      el.box.classList.remove('is-thinking');
      syncFill();
    }
  }
  el.fill.addEventListener('click', smartFill);

  function applySmartFill(result, raw) {
    let n = 0;
    const put = (field, value, extra) => {
      if (touched.has(field) && field !== 'food') return false;
      const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);
      if (empty) return false;
      entry[field] = value;
      if (extra) Object.assign(entry, extra);
      if (field !== 'food') { auto.add(field); n += 1; }
      return true;
    };

    const food = (result.food && result.food.trim()) || raw;
    entry.food = food; el.text.value = food;

    put('mealType', result.mealType, { mealTypeAutoPicked: false });
    if (result.timeOfDay) put('timeOfDay', result.timeOfDay, { timeMode: 'fuzzy', timeAutoPicked: false });
    if (isValidDateStr(result.ateOn)) put('ateOn', result.ateOn);

    put('placeName', result.placeName, { placeSource: 'ai' });
    put('placeType', resolveOrOther(result.placeType, result.placeTypeOther));
    put('cuisine', resolveOrOther(result.cuisine, result.cuisineOther));
    put('drinks', result.drinks);

    const types = Array.isArray(result.companionTypes) ? [...result.companionTypes] : [];
    put('companionTypes', types);
    put('companionNames', result.companionNames);

    put('madeBy', resolveOrOther(result.madeBy, result.madeByOther));
    put('madeByName', result.madeByName);
    put('reason', resolveOrOther(result.reason, result.reasonOther));
    put('ingredientsText', result.ingredientsText);
    put('likedQualities', Array.isArray(result.likedQualities) ? result.likedQualities : []);
    put('likedOther', result.likedOther);
    put('rating', clampRating(result.rating));
    put('wouldEatAgain', result.wouldEatAgain);
    put('personalRank', result.personalRank);

    // Their own words survive: either the AI's reflection, or the sentence they typed.
    if (!touched.has('reflection')) {
      if (result.reflection) { entry.reflection = result.reflection; auto.add('reflection'); n += 1; }
      else if (raw && raw.length > food.length + 24 && !entry.reflection) { entry.reflection = raw; auto.add('reflection'); n += 1; }
    }

    if (entry.reason && DATE_RELEVANT.includes(entry.reason) && !entry.occasionDate) entry.occasionDate = entry.ateOn;
    if (entry.placeType === 'restaurant' && !entry.madeBy) { entry.madeBy = 'chef-restaurant'; auto.add('madeBy'); }
    return n;
  }

  // ---------- voice ----------
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    el.micBtn.hidden = false;
    let rec = null; let listening = false;
    const idle = (msg) => { listening = false; el.micLabel.textContent = 'Voice'; el.micBtn.classList.remove('is-live'); if (msg) say(msg); };
    el.micBtn.addEventListener('click', () => {
      if (listening && rec) { rec.stop(); return; }
      rec = new SpeechRec();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = true;
      rec.continuous = true;
      const base = el.text.value.trim();
      let finalText = '';
      rec.onstart = () => { listening = true; el.micLabel.textContent = 'Stop'; el.micBtn.classList.add('is-live'); say('Listening — say what you ate, who with, and why it mattered.'); };
      rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const chunk = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalText += chunk; else interim += chunk;
        }
        el.text.value = [base, (finalText + interim).trim()].filter(Boolean).join(' ');
        el.text.dispatchEvent(new Event('input', { bubbles: true }));
      };
      rec.onerror = (e) => idle(e && (e.error === 'not-allowed' || e.error === 'service-not-allowed') ? 'Microphone access was blocked — you can still type it.' : 'Did not catch that. Try again, or just type it.');
      rec.onend = () => idle(el.text.value.trim() ? 'Got it — edit anything, then smart fill or save.' : '');
      try { rec.start(); } catch (err) { idle('Could not start the microphone — you can still type it.'); }
    });
  }

  // ============================================================
  // tiles
  // ============================================================
  const TILES = [
    { key: 'when', icon: 'clock', label: 'When', primary: true },
    { key: 'where', icon: 'pin', label: 'Where', primary: true },
    { key: 'who', icon: 'people', label: 'Who was there', primary: true },
    { key: 'made', icon: 'chef', label: 'Who made it' },
    { key: 'why', icon: 'gift', label: 'Occasion' },
    { key: 'dish', icon: 'leaf', label: 'The dish' },
    { key: 'verdict', icon: 'heart', label: 'Verdict', wide: true },
    { key: 'media', icon: 'camera', label: 'Photos & video' },
  ];

  function tileInfo(key) {
    const e = entry;
    switch (key) {
      case 'when': {
        const meal = plain(mealTypeLabel(e.mealType));
        const clock = e.timeMode === 'exact' && e.exactTime ? clockWord(e.exactTime) : '';
        const part = clock || meal || plain(timeOfDayLabel(e.timeOfDay));
        return { value: [dayWord(e.ateOn), part].filter(Boolean).join(' · '), sub: e.timeMode === 'exact' ? '' : plain(timeOfDayLabel(e.timeOfDay)), filled: true, auto: e.mealTypeAutoPicked && !touched.has('ateOn') && !touched.has('mealType') };
      }
      case 'where':
        return { value: e.placeName.trim() || '', empty: 'Add a place', sub: plain(placeTypeLabel(e.placeType)) || e.city || '', filled: !!e.placeName.trim() };
      case 'who': {
        const s = plain(companionSummaryLabel(e));
        return { value: s, empty: 'Add who was there', sub: '', filled: !!(e.companionTypes.length || e.companionNames) };
      }
      case 'made':
        return { value: plain(makerSummaryLabel(e)), empty: 'Add who cooked', sub: '', filled: !!e.madeBy };
      case 'why':
        return { value: plain(reasonLabel(e.reason)), empty: 'Add the occasion', sub: e.occasionDate ? dayWord(e.occasionDate) : '', filled: !!e.reason };
      case 'dish': {
        const bits = [e.ingredientsText || e.ingredientsLink || e.ingredientsFile ? 'ingredients' : '', e.drinks ? 'drinks' : '', e.ingredientsLink ? 'recipe link' : ''].filter(Boolean);
        return { value: plain(cuisineLabel(e.cuisine)), empty: 'Cuisine, ingredients, recipe', sub: bits.join(' · '), filled: !!(e.cuisine || bits.length) };
      }
      case 'verdict': {
        const bits = [e.wouldEatAgain ? plain(eatAgainLabel(e.wouldEatAgain)) : '', e.likedQualities.length ? plain(likedQualitiesSummaryLabel(e)) : ''].filter(Boolean);
        return { value: bits.join(' · '), empty: 'What made it great?', sub: '', filled: !!(e.rating || e.likedQualities.length || e.wouldEatAgain || e.personalRank || e.reflection) };
      }
      case 'media': {
        const n = e.photos.length; const v = e.videos.length;
        const v1 = [n ? `${n} photo${n === 1 ? '' : 's'}` : '', v ? `${v} video${v === 1 ? '' : 's'}` : ''].filter(Boolean).join(' + ');
        return { value: v1, empty: 'Add photos or video', sub: '', filled: !!(n || v) };
      }
      default: return { value: '', filled: false };
    }
  }

  function extraHtml(key, info) {
    const e = entry;
    if (key === 'when') {
      const t = offsetDate(0); const y = offsetDate(1);
      return `<div class="chip-grid">
        <button type="button" class="chip small" data-day="today" aria-pressed="${e.ateOn === t}">Today</button>
        <button type="button" class="chip small" data-day="yesterday" aria-pressed="${e.ateOn === y}">Yesterday</button>
        <button type="button" class="chip small" data-open="when">Other…</button></div>`;
    }
    if (key === 'where' && !info.filled) {
      const recents = recentPlaces(3).map((p) => `<button type="button" class="chip small" data-place="${esc(p)}">${esc(p)}</button>`).join('');
      return `<div class="chip-grid">
        <button type="button" class="chip small chip-accent" data-geo>${svg('pin')} Here</button>${recents}</div>`;
    }
    if (key === 'who' && !info.filled) {
      const names = recentCompanions(2).map((n) => `<button type="button" class="chip small" data-name="${esc(n)}">${esc(n)}</button>`).join('');
      return `<div class="chip-grid"><button type="button" class="chip small" data-solo>Just me</button>${names}</div>`;
    }
    if (key === 'verdict') {
      const stars = [1, 2, 3, 4, 5].map((n) => `<button type="button" class="star${e.rating >= n ? ' filled' : ''}" data-star="${n}" aria-label="${n} star${n === 1 ? '' : 's'}" aria-pressed="${e.rating >= n}">★</button>`).join('');
      return `<div class="star-rating cap-stars" role="group" aria-label="Rating">${stars}</div>`;
    }
    return '';
  }

  function renderTiles() {
    let filledCount = 0;
    el.tiles.innerHTML = TILES.map((t) => {
      const info = tileInfo(t.key);
      if (info.filled && t.key !== 'when') filledCount += 1;
      const isAuto = (info.auto) || [...auto].some((f) => TILE_FIELDS[t.key] && TILE_FIELDS[t.key].includes(f));
      const state = info.filled
        ? (isAuto ? `<span class="cap-tile-state is-ai" title="Filled in for you">${svg('sparkle')}</span>` : `<span class="cap-tile-state is-ok">${svg('check')}</span>`)
        : `<span class="cap-tile-state">${svg('plus')}</span>`;
      const cls = ['cap-tile', info.filled ? 'is-filled' : '', t.primary ? 'is-primary' : '', t.wide ? 'is-wide' : '', isAuto && info.filled ? 'is-ai' : ''].filter(Boolean).join(' ');
      const extra = extraHtml(t.key, info);
      return `
        <div class="${cls}" data-tile="${t.key}">
          <button type="button" class="cap-tile-btn" data-open="${t.key}" aria-haspopup="dialog">
            <span class="tile-ico">${svg(t.icon)}</span>
            <span class="cap-tile-text">
              <small>${esc(t.label)}</small>
              <strong${info.value ? '' : ' class="is-empty"'}>${esc(info.value || info.empty || 'Add')}</strong>
              ${info.sub ? `<em>${esc(info.sub)}</em>` : ''}
            </span>
            ${state}
          </button>
          ${extra ? `<div class="cap-tile-extra">${extra}</div>` : ''}
        </div>`;
    }).join('');
    el.count.textContent = filledCount ? `${filledCount} of 7 added` : 'all optional';
    if (lastTile) { const b = el.tiles.querySelector(`[data-open="${lastTile}"]`); if (b && document.activeElement === document.body) b.focus({ preventScroll: true }); }
  }

  // which entry fields belong to which tile (for the "filled in for you" sparkle)
  const TILE_FIELDS = {
    when: ['ateOn', 'mealType', 'timeOfDay'], where: ['placeName', 'placeType'], who: ['companionTypes', 'companionNames'],
    made: ['madeBy', 'madeByName'], why: ['reason'], dish: ['cuisine', 'ingredientsText', 'drinks'],
    verdict: ['rating', 'likedQualities', 'likedOther', 'wouldEatAgain', 'personalRank', 'reflection'], media: [],
  };

  el.tiles.addEventListener('click', async (e) => {
    const open = e.target.closest('[data-open]');
    if (open) { openSheet(open.dataset.open); return; }

    const day = e.target.closest('[data-day]');
    if (day) { setDay(day.dataset.day === 'today' ? 0 : 1); return; }

    const star = e.target.closest('[data-star]');
    if (star) {
      const n = Number(star.dataset.star);
      entry.rating = entry.rating === n ? null : n;   // tap the same star again to clear
      touch('rating'); renderTiles(); renderPreview(); scheduleSave(300);
      if (navigator.vibrate) navigator.vibrate(8);
      return;
    }

    const place = e.target.closest('[data-place]');
    if (place) { setPlace(place.dataset.place); return; }

    if (e.target.closest('[data-geo]')) { await locate(e.target.closest('[data-geo]')); return; }

    if (e.target.closest('[data-solo]')) { entry.companionTypes = ['solo']; touch('companionTypes'); changed(); return; }

    const name = e.target.closest('[data-name]');
    if (name) {
      const names = splitCompanionNames(entry.companionNames);
      if (!names.includes(name.dataset.name)) names.push(name.dataset.name);
      entry.companionNames = names.join(', ');
      if (!entry.companionTypes.length) entry.companionTypes = ['friends'];
      touch('companionNames'); touch('companionTypes'); changed();
    }
  });

  function changed() { renderTiles(); renderPreview(); updateSaveState(); scheduleSave(); }

  function setDay(daysAgo) {
    entry.ateOn = offsetDate(daysAgo); touch('ateOn');
    suggestOccasion(); changed();
  }

  function setPlace(name) {
    entry.placeName = name; touch('placeName');
    // a place you've logged before brings its details with it
    const prev = (allEntries || []).filter((x) => x.placeName === name && x.placeType).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    if (prev && !touched.has('placeType')) { entry.placeType = prev.placeType; entry.city = entry.city || prev.city || null; entry.country = entry.country || prev.country || null; entry.placeAddress = entry.placeAddress || prev.placeAddress || null; auto.add('placeType'); }
    suggestMaker();
    changed();
  }

  function suggestMaker() {
    if (entry.placeType === 'restaurant' && !entry.madeBy && !touched.has('madeBy')) { entry.madeBy = 'chef-restaurant'; auto.add('madeBy'); }
  }

  function suggestOccasion() {
    if (touched.has('reason') || entry.reason) return;
    const m = findMatchingOccasion(entry.ateOn);
    if (m) { entry.reason = m.reason; entry.occasionDate = entry.ateOn; auto.add('reason'); reasonHint = `Looks like it's ${m.label} — tap another if that's not it.`; }
  }

  // A position (from "Here", or from a photo the person chose to use) becomes the entry's place: one look-up of the address,
  // then the city, country, name, type and cuisine it suggests. `keepTypedName` leaves a place name the person already typed alone.
  async function applyPlaceFromCoords(coords, options = {}) {
    const { lat, lon } = coords;
    try {
      const data = await reverseGeocodeLookup(lat, lon, { poi: true });   // the nearest named place first: the restaurant, not the building
      const context = inferPlaceContext(data, coords);
      entry.coords = coords; entry.placeSource = 'geolocation';
      entry.city = cityFromGeocode(data); entry.country = countryFromGeocode(data);
      const looked = placeNameFromGeocode(data);
      if (!(options.keepTypedName && entry.placeName.trim())) {
        entry.placeName = looked || entry.placeName;
        auto.add('placeName'); touched.delete('placeName');
      }
      entry.placeAddress = shortAddressFromGeocode(data);
      if (context.placeType) entry.placeType = context.placeType;
      if (context.cuisine && !entry.cuisine) { entry.cuisine = context.cuisine; auto.add('cuisine'); }
      suggestMaker();
      if (entry.placeName.trim()) geoSay(`📍 ${entry.placeName}`, 'ok');
      else geoSay("Found the spot, but the map has no name for it — type the place's name.", 'error');
    } catch (err) {
      if (options.quiet) return false;   // a photo's place used automatically: no look-up, no change, no message (the card below offers it again)
      entry.coords = coords; entry.placeAddress = `${lat.toFixed(5)}, ${lon.toFixed(5)}`; entry.placeSource = 'geolocation';
      if (err && err.code === 'PLACE_CAP') geoSay("You've used today's place look-ups, so the place can't be named now. Type it below, or try again tomorrow.", 'error');
      else geoSay(options.keepTypedName ? "Got the photo's position but couldn't look up the address." : "Got your coordinates but couldn't look up the address — name the place below.", 'error');
      changed();
      return false;
    }
    changed();
    return true;   // the address was looked up
  }

  // ---------- "Here": geolocation ----------
  // Why a tap on Here can come back empty, and what the person is told. The message used to go only to the line under the writing
  // box, which is out of sight when the Where sheet is open or the tiles are scrolled into view (2026-12-02: an entry saved with no
  // place and no position at all, i.e. the lookup never answered, and nothing was visible). It is now also written next to the
  // sheet's own button, and it says what to do.
  let lastGeoMessage = '';
  function geoSay(message, kind) {
    lastGeoMessage = message || '';
    say(message, kind);
    const status = document.getElementById('wh-geo-status');
    if (status) status.textContent = message || '';
  }
  function geoFailureMessage(err) {
    const onIphone = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
    const inApp = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
    if (err && err.code === 1 && inApp) {
      return onIphone
        ? "Location is off for 8w/me. On your iPhone: Settings → 8w/me → Location → While Using the App, then tap Here again. Or just type the place."
        : "Location is off for 8w/me. Allow it in the phone's settings for this app, then tap Here again. Or just type the place.";
    }
    if (err && err.code === 1) {
      return onIphone
        ? 'Location is turned off for this site. On your iPhone: Settings → Privacy & Security → Location Services → Safari Websites → While Using, then tap Here again. Or just type the place.'
        : "Location is turned off for this site. Allow it in your browser's site settings, then tap Here again. Or just type the place.";
    }
    if (err && err.code === 3) return "Couldn't get your position in time. Tap Here again (it helps to be near a window), or just type the place.";
    return "Couldn't find your position. Tap Here again, or just type the place.";
  }

  // The first iPhone app (version 1.0, build 1) shipped without the location permission text, so iOS never asks and the
  // page's location request cannot be answered. Say so at once instead of waiting 20 seconds. Build 2 and later have the text.
  async function locationUnavailableInThisApp() {
    try {
      const cap = window.Capacitor;
      if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform() || cap.getPlatform() !== 'ios') return false;
      let app = cap.Plugins && cap.Plugins.App;
      if (!app && typeof cap.registerPlugin === 'function') { try { app = cap.registerPlugin('App'); } catch (err) { app = null; } }
      if (!app || typeof app.getInfo !== 'function') return false;
      const info = await app.getInfo();
      return Number(info && info.build) < 2;
    } catch (err) { return false; }
  }

  async function locate(btn) {
    if (!navigator.geolocation) { geoSay("Location isn't available here — just type the place.", 'error'); return; }
    if (await locationUnavailableInThisApp()) {
      geoSay("This version of the app can't use your location yet; an update is coming. For now, just type the place.", 'error');
      return;
    }
    const original = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Locating…'; }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(async (pos) => {
        await applyPlaceFromCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        resolve();
      }, (err) => {
        geoSay(geoFailureMessage(err), 'error');
        if (btn) { btn.disabled = false; btn.innerHTML = original; }
        resolve();
      }, { timeout: 20000, maximumAge: 60000 });
    });
  }

  // ============================================================
  // preview (what this entry will look like in the feed)
  // ============================================================
  function renderPreview() {
    const e = entry;
    const title = e.food.trim() || 'Your dish';
    const photo = e.photos[0] && (e.photos[0].url || e.photos[0].dataUrl);
    const cuis = cuisineLabel(e.cuisine);
    const HUES = [6, 16, 26, 36, 46, 58, 92, 128, 350];
    let hi = 7; const seed = String(e.cuisine || e.food || 'x');
    for (let i = 0; i < seed.length; i++) hi = (hi * 31 + seed.charCodeAt(i)) % 9973;
    const hue = (e.cuisine || e.food.trim()) ? HUES[hi % HUES.length] : 28;
    const when = [dayWord(e.ateOn), e.timeMode === 'exact' ? clockWord(e.exactTime) : plain(mealTypeLabel(e.mealType))].filter(Boolean).join(' · ');
    const where = [e.placeName.trim(), plain(companionSummaryLabel(e))].filter(Boolean).join(' · ');
    const chips = [];
    if (e.rating) chips.push(`<span class="entry-rating">${esc(ratingStarsLabel(e.rating))}</span>`);
    if (e.cuisine) chips.push(`<span class="entry-tag">${esc(cuis)}</span>`);
    if (e.reason) chips.push(`<span class="entry-tag">${esc(reasonLabel(e.reason))}</span>`);
    if (e.madeBy) chips.push(`<span class="entry-tag">${esc(makerSummaryLabel(e))}</span>`);
    el.preview.innerHTML = `
      <article class="entry-card">
        <div class="entry-card-link">
          <div class="entry-media" style="--h: ${hue}">${photo ? `<img src="${esc(photo)}" alt="">` : `<div class="entry-plate">${svg('camera')}<span>Add Photo</span></div>`}</div>
          <div class="entry-card-main">
            <div class="entry-card-top"><span class="entry-when">${esc(when)}</span></div>
            <h3>${esc(title)}</h3>
            ${where ? `<p class="entry-where">${esc(where)}</p>` : ''}
            ${chips.length ? `<div class="entry-card-tags">${chips.join('')}</div>` : ''}
          </div>
        </div>
      </article>
      ${e.reflection ? `<blockquote class="cap-preview-quote">${esc(e.reflection)}</blockquote>` : ''}`;
  }

  // ============================================================
  // sheets
  // ============================================================
  const sheets = {};

  function makeSheet(key, kicker, title, body, opts = {}) {
    const d = document.createElement('dialog');
    d.className = 'sheet';
    d.id = `sheet-${key}`;
    d.setAttribute('aria-labelledby', `sheet-${key}-title`);
    d.innerHTML = `
      <div class="sheet-head">
        <div><p class="sheet-kicker">${esc(kicker)}</p><h2 id="sheet-${key}-title">${esc(title)}</h2></div>
        <button type="button" class="icon-btn" data-close aria-label="Close">${svg('x')}</button>
      </div>
      <div class="sheet-body">${body}</div>
      <div class="sheet-foot"><button type="button" class="btn btn-primary" data-close>Done</button></div>`;
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
    d.addEventListener('close', () => { renderTiles(); renderPreview(); updateSaveState(); if (opts.onClose) opts.onClose(); });
    document.body.appendChild(d);
    sheets[key] = { dialog: d, populate: opts.populate || (() => {}) };
    return d;
  }

  async function openSheet(key) {
    const s = sheets[key];
    if (!s) return;
    lastTile = key;
    await s.populate();
    s.dialog.showModal();
  }

  // a single-choice chip group with a "Something else" free-text option
  function single(containerId, map, field, { other = false, otherLabel = 'Something else', otherInputId, onPick, label = (v, l) => l } = {}) {
    const box = $(containerId);
    const otherWrap = otherInputId ? $(`${otherInputId}-wrap`) : null;
    const otherInput = otherInputId ? $(otherInputId) : null;
    function render() {
      const value = entry[field];
      const known = isKnown(map, value);
      const isOther = other && (otherOpen[field] || (!!value && !known));
      const items = Object.entries(map).map(([v, l]) => `<button type="button" class="chip" data-v="${esc(v)}" aria-pressed="${value === v}">${esc(label(v, l))}</button>`);
      if (other) items.push(`<button type="button" class="chip" data-v="__other" aria-pressed="${isOther}">✏️ ${esc(otherLabel)}</button>`);
      box.innerHTML = items.join('');
      if (otherWrap) {
        otherWrap.hidden = !isOther;
        if (isOther && otherInput && document.activeElement !== otherInput) otherInput.value = (value && !known) ? value : (otherInput.value || '');
      }
    }
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]'); if (!b) return;
      const v = b.dataset.v;
      if (v === '__other') {
        otherOpen[field] = true;
        entry[field] = otherInput && otherInput.value.trim() ? otherInput.value.trim() : null;
        touch(field); render(); if (otherInput) otherInput.focus();
      } else {
        otherOpen[field] = false;
        entry[field] = entry[field] === v ? null : v;   // tapping the selected one clears it
        touch(field);
        if (field === 'mealType') entry.mealTypeAutoPicked = false;
        if (field === 'timeOfDay') entry.timeAutoPicked = false;
        render();
      }
      if (onPick) onPick(v);
      afterSheetChange();
    });
    if (otherInput) otherInput.addEventListener('input', () => { entry[field] = otherInput.value.trim() || null; touch(field); afterSheetChange(false); });
    render();
    return { render };
  }

  function afterSheetChange(rerender = true) { renderPreview(); updateSaveState(); syncFeel(); scheduleSave(); if (rerender) renderTiles(); }

  // ---------- WHEN ----------
  makeSheet('when', 'When', 'When did you eat it?', `
    <div class="field-group"><span class="field-label">Which day?</span>
      <div class="chip-grid" id="w-days"></div>
      <div id="w-date-wrap" hidden style="margin-top:12px"><input type="date" id="w-date" class="text-input" aria-label="Pick a date" min="1900-01-01"></div>
      <span class="date-confirm" id="w-date-confirm"></span></div>
    <div class="field-group"><span class="field-label">Which meal?</span><div class="chip-grid" id="w-meals"></div></div>
    <div class="field-group"><span class="field-label">About what time?</span><span class="field-sublabel" id="w-time-hint"></span>
      <div id="w-fuzzy"><div class="chip-grid" id="w-times"></div><button type="button" class="toggle-link" id="w-exact-on">I know the exact time</button></div>
      <div id="w-exact" hidden><input type="time" id="w-time" class="text-input" aria-label="Exact time"><button type="button" class="toggle-link" id="w-exact-off">Roughly is fine</button></div></div>`,
    { populate: whenRender });

  function whenRender() {
    const t = [offsetDate(0), offsetDate(1), offsetDate(2)];
    const idx = t.indexOf(entry.ateOn);
    const pick = datePickOpen || idx === -1;
    $('w-days').innerHTML = [['0', '📆 Today'], ['1', '↩️ Yesterday'], ['2', '⏪ Two days ago'], ['pick', '📅 Pick a date']]
      .map(([v, l]) => `<button type="button" class="chip" data-d="${v}" aria-pressed="${v === 'pick' ? pick : (!pick && String(idx) === v)}">${l}</button>`).join('');
    $('w-date-wrap').hidden = !pick;
    $('w-date').max = offsetDate(-1);   // up to tomorrow, like the database rule (time zones)
    if (pick) $('w-date').value = entry.ateOn || offsetDate(0);
    $('w-date-confirm').textContent = entry.ateOn ? formatDateLabel(entry.ateOn) : '';
    $('w-meals').innerHTML = Object.entries(MEAL_TYPE_LABELS).map(([v, l]) => `<button type="button" class="chip" data-m="${v}" aria-pressed="${entry.mealType === v}">${l}</button>`).join('');
    const exact = entry.timeMode === 'exact';
    $('w-fuzzy').hidden = exact; $('w-exact').hidden = !exact;
    $('w-times').innerHTML = Object.entries(TIME_OF_DAY_LABELS).map(([v, l]) => `<button type="button" class="chip" data-t="${v}" aria-pressed="${entry.timeOfDay === v}">${l}</button>`).join('');
    $('w-time-hint').textContent = entry.timeAutoPicked && !exact ? "We're guessing from the clock — tap another if that's not right." : '';
    if (exact) $('w-time').value = entry.exactTime || '';
  }
  $('sheet-when').addEventListener('click', (e) => {
    const d = e.target.closest('[data-d]');
    if (d) {
      if (d.dataset.d === 'pick') datePickOpen = true;
      else { datePickOpen = false; entry.ateOn = offsetDate(Number(d.dataset.d)); touch('ateOn'); suggestOccasion(); }
      whenRender(); afterSheetChange(); return;
    }
    const m = e.target.closest('[data-m]');
    if (m) { entry.mealType = m.dataset.m; entry.mealTypeAutoPicked = false; touch('mealType'); whenRender(); afterSheetChange(); return; }
    const t = e.target.closest('[data-t]');
    if (t) { entry.timeOfDay = t.dataset.t; entry.timeAutoPicked = false; entry.timeMode = 'fuzzy'; touch('timeOfDay'); whenRender(); afterSheetChange(); return; }
    if (e.target.closest('#w-exact-on')) { entry.timeMode = 'exact'; if (!entry.exactTime) { const n = new Date(); entry.exactTime = `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`; } touch('exactTime'); whenRender(); afterSheetChange(); return; }
    if (e.target.closest('#w-exact-off')) { entry.timeMode = 'fuzzy'; whenRender(); afterSheetChange(); }
  });
  $('w-date').addEventListener('change', () => { entry.ateOn = $('w-date').value || entry.ateOn; touch('ateOn'); suggestOccasion(); $('w-date-confirm').textContent = formatDateLabel(entry.ateOn); afterSheetChange(); });
  $('w-time').addEventListener('input', () => { entry.exactTime = $('w-time').value || null; touch('exactTime'); afterSheetChange(false); });

  // ---------- WHERE ----------
  makeSheet('where', 'Where', 'Where did it happen?', `
    <div class="field-group"><label class="field-label" for="wh-name">The place</label>
      <input id="wh-name" class="text-input" type="text" maxlength="200" list="wh-list" placeholder="e.g. Dhaba, or Mom's kitchen" autocomplete="off"><datalist id="wh-list"></datalist>
      <p class="field-sublabel" style="margin-top:10px">Where the food came from — even if you're writing this later, somewhere else.</p>
      <div class="geo-row" style="margin-top:8px"><button type="button" class="btn-geo" id="wh-search" hidden>${svg('pin')} Search maps</button><span class="geo-status" id="wh-search-status" role="status"></span></div>
      <div id="wh-results" class="wh-results" hidden></div></div>
    <div class="geo-row"><button type="button" class="btn-geo" id="wh-geo">${svg('pin')} Use my current location</button><span class="geo-status" id="wh-geo-status"></span></div>
    <div id="wh-history" hidden>
      <p class="field-sublabel" id="wh-visit"></p>
      <div id="wh-notes">
        <span class="field-label" style="font-size:.9rem">📌 Notes about this place</span>
        <p class="field-sublabel" id="wh-note-display" hidden></p>
        <textarea aria-label="A note about this place" id="wh-note-input" class="text-area" rows="2" maxlength="5000" placeholder="e.g. always get the garlic naan, cash only…" hidden></textarea>
        <div style="margin-top:8px;display:flex;gap:8px;align-items:center">
          <button type="button" class="toggle-link" id="wh-note-edit" style="margin:0">Add a note</button>
          <button type="button" class="btn btn-ghost btn-sm" id="wh-note-save" hidden>Save note</button>
        </div>
      </div>
    </div>
    <div class="field-group"><span class="field-label">What kind of place?</span><div class="chip-grid" id="wh-types"></div>
      <div id="wh-type-other-wrap" hidden style="margin-top:12px"><input aria-label="Where was it?" id="wh-type-other" class="text-input" type="text" maxlength="250" placeholder="Tell us where…" autocomplete="off"></div></div>
    <div><button type="button" class="toggle-link" id="wh-addr-on" style="margin:0">Add a more exact address</button>
      <div id="wh-addr-wrap" hidden style="margin-top:12px"><input aria-label="Address" id="wh-addr" class="text-input" type="text" maxlength="300" placeholder="e.g. Rt 27, Edison, NJ" autocomplete="off"></div></div>`,
    { populate: whereRender });

  const placeTypes = single('wh-types', PLACE_TYPE_LABELS, 'placeType', { other: true, otherInputId: 'wh-type-other', onPick: () => suggestMaker() });
  let currentPlaceNote = null;

  async function whereRender() {
    await getAllEntries();
    $('wh-name').value = entry.placeName || '';
    clearSearchResults(); syncSearchButton();
    $('wh-list').innerHTML = recentPlaces(30).map((p) => `<option value="${esc(p)}"></option>`).join('');
    $('wh-addr').value = entry.placeAddress || '';
    $('wh-addr-wrap').hidden = !entry.placeAddress; $('wh-addr-on').hidden = !!entry.placeAddress;
    placeTypes.render();
    lookupHistory();
  }

  async function lookupHistory() {
    const name = entry.placeName.trim();
    const wrap = $('wh-history');
    if (!name) { wrap.hidden = true; return; }
    const note = await AteWithMeStorage.getPlaceNote(name);
    currentPlaceNote = note;
    const past = (allEntries || []).filter((x) => x.id !== entry.id && x.status === 'complete' && x.placeName === name)
      .sort((a, b) => String(b.ateOn || b.updatedAt || '').localeCompare(String(a.ateOn || a.updatedAt || '')));
    if (!past.length && !note) { wrap.hidden = true; return; }
    wrap.hidden = false;
    const visit = $('wh-visit');
    if (past.length) {
      const last = past[0];
      const bits = [last.rating ? ratingStarsLabel(last.rating) : '', last.ateOn ? formatDateLabel(last.ateOn) : ''].filter(Boolean).join(', ');
      visit.innerHTML = `📍 You've been here before${bits ? ` (${esc(bits)})` : ''}${last.reflection ? ` — <em>“${esc(last.reflection)}”</em>` : ''} — <a href="entry-view.html?id=${encodeURIComponent(last.id)}">see that entry</a>`;
      visit.hidden = false;
    } else visit.hidden = true;
    $('wh-note-display').hidden = !note; if (note) $('wh-note-display').textContent = `📌 ${note.note}`;
    $('wh-note-input').hidden = true; $('wh-note-save').hidden = true;
    $('wh-note-edit').hidden = false; $('wh-note-edit').textContent = note ? 'Edit note' : 'Add a note';
  }

  let lookupTimer = null;
  $('wh-name').addEventListener('input', () => {
    entry.placeName = $('wh-name').value; entry.placeSource = 'manual'; touch('placeName');
    // typing a place you know pulls in its type, like picking it from the quick chips
    const known = (allEntries || []).find((x) => x.placeName === entry.placeName.trim() && x.placeType);
    if (known && !touched.has('placeType') && !entry.placeType) { entry.placeType = known.placeType; auto.add('placeType'); placeTypes.render(); }
    suggestMaker();
    afterSheetChange(); clearTimeout(lookupTimer); lookupTimer = setTimeout(lookupHistory, 500);
  });
  // ---------- search maps ----------
  // Typing a place or an address and tapping "Search maps" lists up to five matches from Apple Maps or Google Maps (the same service, and
  // the same daily allowance, as the Here button). Tapping one fills in the name, address, city, country and position. Nothing is sent
  // until the button is tapped, so typing never costs a look-up; the typed words are sent only then, to name matches, and are not kept.
  function clearSearchResults() { $('wh-results').replaceChildren(); $('wh-results').hidden = true; $('wh-search-status').textContent = ''; }
  function syncSearchButton() { $('wh-search').hidden = $('wh-name').value.trim().length < 3; }
  $('wh-name').addEventListener('input', () => { syncSearchButton(); clearSearchResults(); });
  function pickSearchResult(place, provider) {
    const data = geocodeShapeFromPlace(place, provider);
    const coords = Number.isFinite(place.lat) && Number.isFinite(place.lon) ? { lat: place.lat, lon: place.lon } : null;
    const context = inferPlaceContext(data, coords);
    if (coords) entry.coords = coords;
    entry.placeSource = 'manual';
    entry.city = cityFromGeocode(data) || entry.city; entry.country = countryFromGeocode(data) || entry.country;
    entry.placeName = placeNameFromGeocode(data) || place.name;
    auto.add('placeName'); touched.delete('placeName');
    entry.placeAddress = shortAddressFromGeocode(data) || entry.placeAddress;
    if (context.placeType && !touched.has('placeType')) entry.placeType = context.placeType;
    if (context.cuisine && !entry.cuisine) { entry.cuisine = context.cuisine; auto.add('cuisine'); }
    suggestMaker();
    $('wh-name').value = entry.placeName;
    $('wh-addr').value = entry.placeAddress || '';
    $('wh-addr-wrap').hidden = !entry.placeAddress; $('wh-addr-on').hidden = !!entry.placeAddress;
    clearSearchResults();
    $('wh-search-status').textContent = `📍 ${entry.placeName}`;
    afterSheetChange();
    placeTypes.render();
    lookupHistory();
  }
  $('wh-search').addEventListener('click', async () => {
    const b = $('wh-search'); const status = $('wh-search-status');
    b.disabled = true; status.textContent = 'Searching…'; $('wh-results').replaceChildren(); $('wh-results').hidden = true;
    const found = await searchPlacesFromServer($('wh-name').value, entry.coords);
    b.disabled = false;
    if (found.status === 'cap') { status.textContent = "You've used today's place look-ups. Type the place yourself, or try again tomorrow."; return; }
    if (found.status !== 'ok') { status.textContent = "Couldn't search just now. Just type the place."; return; }
    if (!found.places.length) { status.textContent = 'No match. Try the street or the area too, or keep what you typed.'; return; }
    status.textContent = 'Tap the right one:';
    found.places.forEach((place) => {
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'wh-result';
      const name = document.createElement('strong'); name.textContent = place.name;
      const where = document.createElement('span'); where.textContent = place.address || [place.area, place.city].filter(Boolean).join(', ');
      row.append(name, where);
      row.addEventListener('click', () => pickSearchResult(place, found.provider));
      $('wh-results').append(row);
    });
    $('wh-results').hidden = false;
  });
  $('wh-addr').addEventListener('input', () => { entry.placeAddress = $('wh-addr').value.trim() || null; entry.placeSource = 'manual'; afterSheetChange(false); });
  $('wh-addr-on').addEventListener('click', () => { $('wh-addr-wrap').hidden = false; $('wh-addr-on').hidden = true; $('wh-addr').focus(); });
  $('wh-geo').addEventListener('click', async () => {
    const b = $('wh-geo'); b.disabled = true; $('wh-geo-status').textContent = 'Locating…';
    await locate(null);
    b.disabled = false; $('wh-geo-status').textContent = entry.placeName ? `📍 ${entry.placeName}` : lastGeoMessage;
    await whereRender();
  });
  $('wh-note-edit').addEventListener('click', () => {
    $('wh-note-input').value = (currentPlaceNote && currentPlaceNote.note) || '';
    $('wh-note-input').hidden = false; $('wh-note-save').hidden = false; $('wh-note-edit').hidden = true; $('wh-note-display').hidden = true; $('wh-note-input').focus();
  });
  $('wh-note-save').addEventListener('click', async () => {
    const name = entry.placeName.trim(); if (!name) return;
    $('wh-note-save').disabled = true;
    const ok = await AteWithMeStorage.savePlaceNote(name, $('wh-note-input').value);
    $('wh-note-save').disabled = false;
    if (ok) await lookupHistory();
  });

  // ---------- WHO ----------
  makeSheet('who', 'Good company', 'Who was with you?', `
    <div class="field-group"><span class="field-sublabel" style="margin-top:0">Even a solo snack deserves a mention. Pick as many as fit.</span>
      <div class="chip-grid" id="wo-types"></div>
      <div id="wo-other-wrap" hidden style="margin-top:12px"><input aria-label="Tell us a bit more" id="wo-other" class="text-input" type="text" maxlength="250" placeholder="Tell us a bit more…" autocomplete="off"></div></div>
    <div class="field-group" id="wo-names-section" hidden>
      <span class="field-label">Names</span>
      <input aria-label="Who was there" id="wo-names" class="text-input" type="text" maxlength="500" placeholder="e.g. Mom, Dad, and Priya" autocomplete="off">
      <div style="margin-top:10px"><button type="button" class="btn btn-ghost btn-sm" id="wo-contacts" hidden>${svg('people')} Pick from contacts</button></div>
      <div id="wo-invites" style="display:flex;flex-direction:column;gap:8px;margin-top:12px"></div>
    </div>`, { populate: whoRender });

  function whoRender() {
    const sel = new Set(entry.companionTypes);
    $('wo-types').innerHTML = Object.entries(COMPANION_TYPE_LABELS).map(([v, l]) => `<button type="button" class="chip" data-t="${v}" aria-pressed="${sel.has(v)}">${l}</button>`).join('');
    const wantsDetail = sel.has('other') || sel.has('big-group');
    $('wo-other-wrap').hidden = !wantsDetail;
    if (wantsDetail && document.activeElement !== $('wo-other')) $('wo-other').value = entry.companionDetail || '';
    const solo = sel.has('solo') && sel.size === 1;
    $('wo-names-section').hidden = solo || sel.size === 0;
    if (document.activeElement !== $('wo-names')) $('wo-names').value = entry.companionNames || '';
    $('wo-contacts').hidden = !(typeof AteWithMeContacts !== 'undefined' && AteWithMeContacts.isSupported());
  }
  $('sheet-who').addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]');
    if (t) {
      const v = t.dataset.t; const set = new Set(entry.companionTypes);
      if (v === 'solo') { if (set.has('solo')) set.delete('solo'); else { set.clear(); set.add('solo'); } }
      else { set.delete('solo'); if (set.has(v)) set.delete(v); else set.add(v); }
      entry.companionTypes = Array.from(set);
      if (solo(set)) { entry.companionNames = null; }
      touch('companionTypes'); whoRender(); afterSheetChange();
    }
  });
  const solo = (set) => set.has('solo') && set.size === 1;
  $('wo-other').addEventListener('input', () => { entry.companionDetail = $('wo-other').value.trim() || null; touch('companionDetail'); afterSheetChange(false); });
  $('wo-names').addEventListener('input', () => { entry.companionNames = $('wo-names').value.trim() || null; touch('companionNames'); afterSheetChange(false); });

  // Tagging from contacts is not consent to message anyone, so each person only
  // ever gets an offer row; nothing is sent without its own tap.
  const offered = new Set();
  function inviteOffer(contact) {
    const target = contact.tel || contact.email;
    if (!target || offered.has(target)) return;
    offered.add(target);
    const row = document.createElement('div');
    row.className = 'invite-row';
    row.innerHTML = `<span>${esc(contact.name || target)}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-send>Let them know</button>
      <button type="button" class="btn btn-ghost btn-sm" data-skip>Not now</button>`;
    $('wo-invites').appendChild(row);
    row.querySelector('[data-skip]').addEventListener('click', () => row.remove());
    row.querySelector('[data-send]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      await save();                                   // an invite points at an entry that must exist
      const inviteId = await AteWithMeStorage.createInvite({ entryId: entry.id, phone: contact.tel || null, email: contact.tel ? null : contact.email });
      if (!inviteId) { row.innerHTML = `<span>${esc(contact.name || target)}</span> <span class="field-sublabel">⚠️ Something went wrong — try again from the entry later.</span>`; return; }
      const url = `${window.location.origin}/login.html?invite=${encodeURIComponent(inviteId)}`;
      const message = AteWithMeInvite.buildMessage({ senderName: (AteWithMeProfile.get() || {}).name, food: entry.food, url });
      AteWithMeInvite.send({ phone: contact.tel || null, email: contact.tel ? null : contact.email, message });
      row.innerHTML = `<span>${esc(contact.name || target)}</span> <span class="field-sublabel">⏳ ${contact.tel ? 'texted' : 'emailed'} — waiting</span>`;
    });
  }
  $('wo-contacts').addEventListener('click', async () => {
    const btn = $('wo-contacts'); btn.disabled = true;
    const picked = await AteWithMeContacts.pick({ multiple: true });
    btn.disabled = false;
    const names = picked.map((c) => c.name).filter(Boolean);
    if (!names.length) return;
    const merged = Array.from(new Set([...splitCompanionNames(entry.companionNames), ...names]));
    entry.companionNames = merged.join(', '); touch('companionNames');
    if (!entry.companionTypes.length) { entry.companionTypes = ['friends']; touch('companionTypes'); }
    whoRender(); afterSheetChange();
    if (typeof AteWithMeInvite !== 'undefined') picked.forEach(inviteOffer);
  });

  // ---------- MADE BY ----------
  makeSheet('made', 'Credit where it\'s due', 'Who made it?', `
    <div class="field-group"><span class="field-sublabel" id="m-hint" style="margin-top:0"></span>
      <div class="chip-grid" id="m-chips"></div>
      <div id="m-other-wrap" hidden style="margin-top:12px"><input aria-label="Who made it" id="m-other" class="text-input" type="text" maxlength="250" placeholder="Who was it?" autocomplete="off"></div></div>
    <div class="field-group" id="m-name-section" hidden><label class="field-label" for="m-name">Their name <span class="muted" style="font-weight:400">(optional)</span></label>
      <input id="m-name" class="text-input" type="text" maxlength="250" placeholder="e.g. Aunt Priya, or Olive Garden" autocomplete="off"></div>`,
    { populate: () => { makerChips.render(); $('m-name').value = entry.madeByName || ''; madeSync(); } });
  const makerChips = single('m-chips', MAKER_TYPE_LABELS, 'madeBy', { other: true, otherLabel: 'Someone else', otherInputId: 'm-other', onPick: () => madeSync() });
  function madeSync() {
    $('m-name-section').hidden = !entry.madeBy;
    $('m-hint').textContent = auto.has('madeBy') && entry.madeBy === 'chef-restaurant' ? 'This place looked like a restaurant, so we guessed — tap another if that\'s not right.' : '';
  }
  $('m-name').addEventListener('input', () => { entry.madeByName = $('m-name').value.trim() || null; touch('madeByName'); afterSheetChange(false); });

  // ---------- OCCASION ----------
  makeSheet('why', 'The backstory', 'Why was it made?', `
    <div class="field-group"><span class="field-sublabel" id="y-hint" style="margin-top:0">Every dish has a reason — even if that reason is "just because."</span>
      <div class="chip-grid" id="y-chips"></div>
      <div id="y-other-wrap" hidden style="margin-top:12px"><input aria-label="What was the occasion?" id="y-other" class="text-input" type="text" maxlength="500" placeholder="What was the occasion?" autocomplete="off"></div></div>
    <div class="field-group" id="y-date-section" hidden><label class="field-label" for="y-date">A date worth remembering?</label>
      <span class="field-sublabel">Defaults to the day you ate it — change it if the occasion was another day.</span>
      <input type="date" id="y-date" class="text-input" min="1900-01-01" max="2100-12-31"></div>`,
    { populate: () => { reasonChips.render(); whySync(); } });
  const reasonChips = single('y-chips', REASON_LABELS, 'reason', { other: true, otherInputId: 'y-other', onPick: () => { reasonHint = ''; if (entry.reason && DATE_RELEVANT.includes(entry.reason) && !entry.occasionDate) entry.occasionDate = entry.ateOn; if (entry.reason && !DATE_RELEVANT.includes(entry.reason)) entry.occasionDate = null; whySync(); } });
  function whySync() {
    const relevant = entry.reason && (DATE_RELEVANT.includes(entry.reason) || !isKnown(REASON_LABELS, entry.reason));
    $('y-date-section').hidden = !relevant;
    if (relevant) $('y-date').value = entry.occasionDate || entry.ateOn || '';
    $('y-hint').textContent = reasonHint || 'Every dish has a reason — even if that reason is "just because."';
  }
  $('y-date').addEventListener('change', () => { entry.occasionDate = $('y-date').value || null; touch('occasionDate'); afterSheetChange(false); });

  // ---------- THE DISH ----------
  makeSheet('dish', 'What went in', 'The dish', `
    <div class="field-group"><span class="field-label">Cuisine</span><div class="chip-grid" id="d-cuisine"></div>
      <div id="d-cuisine-other-wrap" hidden style="margin-top:12px"><input aria-label="What kind of food" id="d-cuisine-other" class="text-input" type="text" maxlength="250" placeholder="Tell us what kind…" autocomplete="off"></div></div>
    <div id="dish-menu" style="display:none"></div>
    <div class="field-group"><label class="field-label" for="d-ingredients">What was it made of?</label>
      <textarea id="d-ingredients" class="text-area" rows="3" maxlength="10000" placeholder="e.g. Rice, lentils, mustard seeds, curry leaves, coconut…"></textarea></div>
    <div class="field-group"><label class="field-label" for="d-drinks">And to drink? <span class="muted" style="font-weight:400">(optional)</span></label>
      <input id="d-drinks" class="text-input" type="text" maxlength="300" placeholder="e.g. mango lassi, filter coffee" autocomplete="off"></div>
    <div class="field-group"><label class="field-label" for="d-link">Got a recipe link?</label>
      <div class="link-input-row"><input id="d-link" class="text-input" type="url" maxlength="2000" placeholder="Paste a link from Instagram, YouTube, a blog…" autocomplete="off"><span class="link-platform-badge" id="d-link-badge"></span></div></div>
    <div class="field-group"><span class="field-label">Or attach a photo / document</span>
      <button type="button" class="file-upload-btn" id="d-file-btn">${svg('paperclip')} Choose a file</button>
      <input type="file" id="d-file" accept="image/*,.pdf,.doc,.docx,.txt" hidden>
      <div class="file-preview" id="d-file-preview"><img class="file-preview-thumb" id="d-file-thumb" alt="" hidden><div class="file-preview-icon" id="d-file-icon" hidden></div><span class="file-preview-name" id="d-file-name"></span><button type="button" class="file-preview-remove" id="d-file-rm" aria-label="Remove attached file">✕</button></div>
      <p class="upload-status" id="d-file-status"></p></div>`,
    { populate: dishRender });
  const cuisineChips = single('d-cuisine', CUISINE_LABELS, 'cuisine', { other: true, otherInputId: 'd-cuisine-other' });
  let menu = null;
  function dishRender() {
    cuisineChips.render();
    $('d-ingredients').value = entry.ingredientsText || '';
    $('d-drinks').value = entry.drinks || '';
    $('d-link').value = entry.ingredientsLink || '';
    const badge = $('d-link-badge');
    badge.textContent = entry.ingredientsLink ? linkPlatformLabel(entry.ingredientsLink) : ''; badge.classList.toggle('visible', !!entry.ingredientsLink);
    renderFile();
    if (!menu && typeof AteWithMeMenuLookup !== 'undefined') {
      menu = AteWithMeMenuLookup.mount('dish-menu', {
        getPlace: () => ({ name: entry.placeName, address: entry.placeAddress, city: entry.city }),
        getDescription: () => [entry.food, entry.reflection].filter(Boolean).join('. '),
        getPhoto: () => (entry.photos.find((p) => p.dataUrl) || {}).dataUrl || null,
        onPick: (dish, result) => {
          entry.food = dish.name; el.text.value = dish.name; entry.menuDishName = dish.name;
          entry.foodSource = 'menu'; entry.menuUrl = result.menuUrl || null; entry.menuDishDescription = dish.description || null;
          touch('food'); syncFill(); afterSheetChange();
        },
      });
    }
    if (menu) menu.refresh();
  }
  $('d-ingredients').addEventListener('input', () => { entry.ingredientsText = $('d-ingredients').value.trim() || null; touch('ingredientsText'); afterSheetChange(false); });
  $('d-drinks').addEventListener('input', () => { entry.drinks = $('d-drinks').value.trim() || null; touch('drinks'); afterSheetChange(false); });
  $('d-link').addEventListener('input', () => {
    entry.ingredientsLink = normalizeLinkInput($('d-link').value); touch('ingredientsLink');
    const v = $('d-link').value.trim(); $('d-link-badge').textContent = v ? linkPlatformLabel(v) : ''; $('d-link-badge').classList.toggle('visible', !!v);
    afterSheetChange(false);
  });
  $('d-link').addEventListener('blur', () => { const v = $('d-link').value.trim(); if (v && !/^https?:\/\//i.test(v)) { $('d-link').value = `https://${v}`; entry.ingredientsLink = normalizeLinkInput(v); } });
  $('d-file-btn').addEventListener('click', () => $('d-file').click());
  $('d-file').addEventListener('change', () => {
    const file = $('d-file').files[0]; $('d-file').value = '';
    if (!file) return;
    // The same list the storage bucket accepts (acceptedAttachmentType, js/labels.js).
    const kind = acceptedAttachmentType(file);
    if (!kind) { $('d-file-status').textContent = '⚠️ That kind of file can\'t be attached — use a JPEG, PNG or HEIC picture, or a PDF, Word or text file.'; $('d-file-status').classList.add('error'); return; }
    if (file.size > MAX_FILE_BYTES) { $('d-file-status').textContent = '⚠️ That file is a bit too big (max 1.5MB) — try a smaller one, or use a link instead.'; $('d-file-status').classList.add('error'); return; }
    const reader = new FileReader();
    reader.onload = () => { entry.ingredientsFile = { name: file.name, type: kind, size: file.size, dataUrl: reader.result }; touch('ingredientsFile'); $('d-file-status').textContent = `✅ “${file.name}” attached.`; $('d-file-status').classList.remove('error'); renderFile(); afterSheetChange(); };
    reader.onerror = () => { $('d-file-status').textContent = '⚠️ Something went wrong reading that file — mind trying again?'; $('d-file-status').classList.add('error'); };
    reader.readAsDataURL(file);
  });
  $('d-file-rm').addEventListener('click', () => { entry.ingredientsFile = null; touch('ingredientsFile'); $('d-file-status').textContent = ''; renderFile(); afterSheetChange(); });
  function renderFile() {
    const f = entry.ingredientsFile; const box = $('d-file-preview');
    box.classList.toggle('visible', !!f);
    if (!f) return;
    $('d-file-name').textContent = f.name;
    const img = f.type && f.type.startsWith('image/');
    $('d-file-thumb').hidden = !img; $('d-file-icon').hidden = img;
    if (img) $('d-file-thumb').src = f.url || f.dataUrl; else $('d-file-icon').textContent = fileKindIcon(f.type);
  }

  // ---------- VERDICT ----------
  const RATING_HINTS = { 1: 'Not really for you — good to know!', 2: 'It was okay.', 3: 'Pretty good.', 4: 'Really great!', 5: 'Absolutely perfect!' };
  makeSheet('verdict', 'The good part', 'What made you love it?', `
    <div class="field-group"><div class="chip-grid" id="v-liked"></div>
      <div id="v-other-wrap" hidden style="margin-top:12px"><input aria-label="What else made it great?" id="v-other" class="text-input" type="text" maxlength="250" placeholder="What else made it great?" autocomplete="off"></div></div>
    <div class="field-group"><span class="field-label">How would you rate it?</span>
      <div class="star-rating" id="v-stars" role="group" aria-label="Rating"></div><p class="rating-hint" id="v-hint"></p></div>
    <div class="field-group"><span class="field-label">Would you eat it again?</span><div class="chip-grid" id="v-again"></div></div>
    <div class="field-group" id="v-freq-wrap" hidden><span class="field-label">How often would you want it?</span><div class="chip-grid" id="v-freq"></div></div>
    <div class="field-group"><span class="field-label">Where does it rank for you?</span><div class="chip-grid" id="v-rank"></div></div>
    <div class="field-group"><label class="field-label" for="v-text">Anything you want to remember about it?</label>
      <textarea id="v-text" class="text-area" rows="3" maxlength="5000" placeholder="What made this one stick with you…"></textarea></div>`,
    { populate: verdictRender });
  const eatAgain = single('v-again', EAT_AGAIN_LABELS, 'wouldEatAgain', { onPick: () => verdictSync() });
  const freq = single('v-freq', FREQUENCY_LABELS, 'eatAgainFrequency');
  const rank = single('v-rank', RANK_LABELS, 'personalRank');
  function verdictRender() {
    const sel = new Set(entry.likedQualities);
    $('v-liked').innerHTML = [...Object.entries(LIKED_QUALITY_LABELS), ['other', '✏️ Something else']].map(([v, l]) => `<button type="button" class="chip" data-q="${esc(v)}" aria-pressed="${sel.has(v)}">${esc(l)}</button>`).join('');
    $('v-other-wrap').hidden = !sel.has('other'); if (sel.has('other')) $('v-other').value = entry.likedOther || '';
    $('v-stars').innerHTML = [1, 2, 3, 4, 5].map((n) => `<button type="button" class="star${entry.rating >= n ? ' filled' : ''}" data-s="${n}" aria-label="Rate ${n} star${n === 1 ? '' : 's'}" aria-pressed="${entry.rating >= n}">★</button>`).join('');
    $('v-hint').textContent = RATING_HINTS[entry.rating] || '';
    eatAgain.render(); freq.render(); rank.render();
    $('v-text').value = entry.reflection || '';
    verdictSync();
  }
  function verdictSync() { $('v-freq-wrap').hidden = !entry.wouldEatAgain || entry.wouldEatAgain === 'no'; if (entry.wouldEatAgain === 'no') entry.eatAgainFrequency = null; }
  $('sheet-verdict').addEventListener('click', (e) => {
    const q = e.target.closest('[data-q]');
    if (q) { const set = new Set(entry.likedQualities); set.has(q.dataset.q) ? set.delete(q.dataset.q) : set.add(q.dataset.q); entry.likedQualities = Array.from(set); touch('likedQualities'); verdictRender(); afterSheetChange(); return; }
    const s = e.target.closest('[data-s]');
    if (s) { const n = Number(s.dataset.s); entry.rating = entry.rating === n ? null : n; touch('rating'); verdictRender(); afterSheetChange(); }
  });
  $('v-other').addEventListener('input', () => { entry.likedOther = $('v-other').value.trim() || null; touch('likedOther'); afterSheetChange(false); });
  $('v-text').addEventListener('input', () => { entry.reflection = $('v-text').value.trim() || null; touch('reflection'); afterSheetChange(false); });

  // ---------- PHOTOS & VIDEO ----------
  makeSheet('media', 'Keep the moment', 'Photos & video', `
    <div class="field-group"><span class="field-label">Photos</span><span class="field-sublabel">Up to ${MAX_PHOTOS}, JPEG, PNG or HEIC — we shrink them a little to save space.</span>
      <div class="photo-grid" id="mp-grid"></div><p class="upload-status" id="mp-status"></p></div>
    <div class="field-group"><span class="field-label">Video</span><span class="field-sublabel">Videos can't be uploaded — paste a link to one instead.</span>
      <div class="video-list" id="mv-list"></div>
      <div class="video-link-row"><input aria-label="Video link" id="mv-link" class="text-input" type="url" maxlength="2000" placeholder="Paste a video link" autocomplete="off"><button type="button" class="btn-add-link" id="mv-add">Add</button></div>
      <p class="upload-status" id="mv-status"></p></div>`,
    { populate: () => { renderMediaSheet(); } });

  function renderMediaSheet() {
    const grid = $('mp-grid'); if (!grid) return;
    grid.innerHTML = entry.photos.map((p, i) => `
      <div class="photo-tile-wrap"><div class="photo-tile">${(p.url || p.dataUrl)
    ? `<img src="${esc(p.url || p.dataUrl)}" alt="">`
    : `<span class="photo-gone">${svg('camera')}<span>This photo's file can't be found, so it can't be shown. You can remove it.</span></span>`}
        <button type="button" class="photo-tile-remove" data-rm="${i}" aria-label="Remove this photo">✕</button></div>
        ${entry.photos.length > 1 ? `<div class="photo-order">${i === 0
    ? '<span class="photo-cover-badge">Cover</span>'
    : `<button type="button" class="photo-order-btn" data-cover="${i}" aria-label="Make photo ${i + 1} the cover">Make cover</button>`}
          <span class="photo-order-move"><button type="button" class="photo-order-arrow" data-move="${i}" data-dir="-1" aria-label="Move photo ${i + 1} earlier"${i === 0 ? ' disabled' : ''}>←</button><button type="button" class="photo-order-arrow" data-move="${i}" data-dir="1" aria-label="Move photo ${i + 1} later"${i === entry.photos.length - 1 ? ' disabled' : ''}>→</button></span></div>` : ''}
        <input type="text" class="photo-caption-input" data-cap="${i}" maxlength="200" placeholder="Add a caption…" value="${esc(p.caption || '')}" aria-label="Caption for photo ${i + 1}"></div>`).join('')
      + (entry.photos.length < MAX_PHOTOS ? `<button type="button" class="photo-tile-add" data-add><span class="plus-icon" aria-hidden="true">＋</span><span>Add photo</span></button>` : '');
    const list = $('mv-list');
    list.innerHTML = entry.videos.map((v, i) => {
      const icon = v.kind === 'file' ? '🎬' : linkPlatformLabel(v.url).split(' ')[0];
      return `<div class="video-row"><div class="video-row-icon">${esc(icon)}</div><span class="video-row-name">${esc(v.kind === 'file' ? v.name : v.url)}</span><button type="button" class="video-row-remove" data-vrm="${i}" aria-label="Remove this video">✕</button></div>`;
    }).join('');
    const atMax = entry.videos.length >= MAX_VIDEOS;
    $('mv-add').disabled = atMax;
  }
  $('sheet-media').addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) { el.photoInput.click(); return; }
    const rm = e.target.closest('[data-rm]');
    if (rm) { entry.photos.splice(Number(rm.dataset.rm), 1); touch('photos'); renderPhotos(); afterSheetChange(); syncFill(); return; }
    // the cover and the order of the photos (audit item 1.9)
    const cover = e.target.closest('[data-cover]');
    const step = e.target.closest('[data-move]');
    if (cover || step) {
      const from = Number((cover || step).dataset[cover ? 'cover' : 'move']);
      const to = cover ? 0 : from + Number(step.dataset.dir);
      if (!Number.isInteger(to) || to < 0 || to >= entry.photos.length) return;
      entry.photos = AteWithMePhotoOrder.move(entry.photos, from, to);
      touch('photos'); renderPhotos(); renderTiles(); renderPreview(); afterSheetChange(); scheduleSave(300);
      const st = $('mp-status');
      if (st) { st.classList.remove('error'); st.textContent = to === 0 ? 'That photo is now the cover.' : `Photo moved to position ${to + 1} of ${entry.photos.length}.`; }
      // keep the keyboard where it was: on the same photo's button, which has just been drawn again
      const again = $('mp-grid').querySelector(cover ? `[data-move="0"][data-dir="1"]` : `[data-move="${to}"][data-dir="${step.dataset.dir}"]:not([disabled])`)
        || $('mp-grid').querySelector(`[data-move="${to}"]:not([disabled])`);
      if (again) again.focus();
      return;
    }
    const vr = e.target.closest('[data-vrm]');
    if (vr) { entry.videos.splice(Number(vr.dataset.vrm), 1); touch('videos'); renderMediaSheet(); afterSheetChange(); }
  });
  $('sheet-media').addEventListener('change', (e) => {
    const cap = e.target.closest('[data-cap]');
    if (cap) { entry.photos[Number(cap.dataset.cap)].caption = cap.value.trim() || null; touch('photos'); scheduleSave(300); }
  });
  function addVideoLink() {
    const st = $('mv-status'); const raw = $('mv-link').value.trim(); if (!raw) return;
    if (entry.videos.length >= MAX_VIDEOS) { st.textContent = `You've reached the ${MAX_VIDEOS}-video limit for this entry.`; st.classList.add('error'); return; }
    const safe = normalizeLinkInput(raw);
    if (!safe) { st.textContent = "⚠️ That doesn't look like a valid link — try pasting the full web address."; st.classList.add('error'); return; }
    entry.videos.push({ kind: 'link', url: safe }); touch('videos'); $('mv-link').value = ''; st.textContent = ''; st.classList.remove('error');
    renderMediaSheet(); afterSheetChange();
  }
  $('mv-add').addEventListener('click', addVideoLink);
  $('mv-link').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addVideoLink(); } });

  // ============================================================
  // finishing
  // ============================================================
  function updateSaveState() {
    const ready = !!entry.food.trim();
    // Stays clickable when "not ready" on purpose: pressing it explains what's missing.
    el.saveBtn.classList.toggle('is-idle', !ready);
    const editing = storedStatus === 'complete';
    el.saveBtn.textContent = editing ? 'Save changes' : 'Save entry';
    el.barMsg.textContent = ready ? (editing ? 'Changes autosave as you go.' : 'Autosaves as you go.') : 'Name the dish to save — a word is enough.';
  }

  // The dish name is what the app matches against earlier entries ("have I had
  // this before?"), counts, and prints as the headline of a shared card — so a
  // finished entry never keeps a whole sentence there. A story typed into the
  // dish box is split by smart fill; if that can't produce a short name, the
  // sentence is kept as the feeling and the person is asked for the dish.
  const STORY_WORDS = 8;
  async function ensureShortDishName() {
    if (words(entry.food) < STORY_WORDS) return true;
    const story = entry.food.trim();
    el.saveBtn.disabled = true; el.draftBtn.disabled = true;
    if (!usedSmartFill) {
      say('That reads like a story — pulling out the dish and what made it good…');
      await smartFill();
    }
    el.saveBtn.disabled = false; el.draftBtn.disabled = false;
    if (words(entry.food) < STORY_WORDS) return true;

    el.box.classList.remove('is-shake'); void el.box.offsetWidth; el.box.classList.add('is-shake');
    if (!entry.reflection) {
      entry.reflection = story; touch('reflection');
      entry.food = '';
      renderAll();
      scheduleSave();
      say('Your words are kept as the note below — now name the dish in a word or two, like "Shakarpara".', 'error');
    } else {
      say('That is long for a dish name — trim it to just the dish, like "Shakarpara". Your note below stays as it is.', 'error');
    }
    el.text.focus();
    return false;
  }

  async function finish() {
    if (!entry.food.trim()) {
      el.box.classList.remove('is-shake'); void el.box.offsetWidth; el.box.classList.add('is-shake');
      say('Name the dish first — even one word works.', 'error');
      el.text.focus();
      return;
    }
    if (!(await ensureShortDishName())) return;
    el.saveBtn.disabled = true; el.draftBtn.disabled = true;
    const wasNew = storedStatus !== 'complete';
    const ok = await save({ final: true });
    if (!ok) {
      el.saveBtn.disabled = false; el.draftBtn.disabled = false;
      say("⚠️ Couldn't save — check your connection and try again.", 'error');
      return;
    }
    if (wasNew && typeof AteWithMeTrack !== 'undefined') AteWithMeTrack.event('entry_created', { via: usedSmartFill ? 'smart_entry' : 'capture' });
    if (navigator.vibrate) navigator.vibrate([10, 40, 14]);
    document.body.classList.add('is-saved');
    const done = document.createElement('div');
    done.className = 'cap-done'; done.setAttribute('role', 'status');
    done.innerHTML = `<div class="cap-done-ring">${svg('check')}</div><p>Saved to your journal</p>`;
    document.body.appendChild(done);
    setTimeout(() => { window.location.href = `entry-view.html?id=${encodeURIComponent(entry.id)}`; }, 750);
  }

  el.saveBtn.addEventListener('click', finish);
  el.draftBtn.addEventListener('click', async () => {
    if (!hasContent()) { window.location.href = 'entries.html'; return; }
    el.draftBtn.disabled = true;
    const ok = await save();
    if (!ok) { el.draftBtn.disabled = false; say("⚠️ Couldn't save — check your connection and try again.", 'error'); return; }
    window.location.href = 'entries.html';
  });

  function renderAll() {
    el.text.value = entry.food;
    syncFeel();
    autosizeFallback();
    renderPhotos(); renderTiles(); renderPreview(); syncFill(); updateSaveState();
    // keep any open sheet in step
    Object.entries(sheets).forEach(([k, s]) => { if (s.dialog.open) s.populate(); });
  }

  function headline() {
    if (storedStatus === 'complete') { el.kicker.textContent = 'Editing'; el.title.textContent = entry.food || 'Edit this entry'; document.title = `Edit — ${entry.food || 'entry'} — 8w/me`; }
    else if (storedStatus === 'draft') { el.kicker.textContent = 'Draft'; el.title.textContent = 'Finish this entry'; document.title = 'Finish entry — 8w/me'; }
  }

  // ============================================================
  // start
  // ============================================================
  const params = new URLSearchParams(window.location.search);
  const openId = params.get('id');
  if (openId) {
    const stored = await AteWithMeStorage.getEntry(openId);
    if (stored) {
      if (stored.ownerId && myId && stored.ownerId !== myId) { window.location.replace(`entry-view.html?id=${encodeURIComponent(openId)}`); return; }
      entry = normalize(stored);
      storedStatus = stored.status;
      // fields that already hold a value are theirs, not guesses
      if (stored.mealType) entry.mealTypeAutoPicked = !!stored.mealTypeAutoPicked;
      entry.menuDishName = stored.foodSource === 'menu' ? stored.food : null;
      Object.keys(TILE_FIELDS).forEach((k) => TILE_FIELDS[k].forEach((f) => { if (stored[f] && !(Array.isArray(stored[f]) && !stored[f].length)) touched.add(f); }));
      touched.delete('ateOn');
    } else {
      entry.id = openId;   // an id we were handed but nothing stored yet (e.g. "log again")
    }
  }

  // a recent-places cache makes the quick chips useful straight away
  getAllEntries().then(() => { renderTiles(); });

  suggestOccasion();
  headline();
  renderAll();
  if (!entry.food) el.text.focus({ preventScroll: true });

  // deep link from an edit pencil: entry.html?id=…#where opens that sheet
  const hash = window.location.hash.replace('#', '');
  if (hash && sheets[hash]) openSheet(hash);
});
