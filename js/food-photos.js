// Finding meals in the phone's photo library (the Android and iPhone apps only).
//
// How it works, in one paragraph: the Android app has a small native part (android/.../FoodPhotosPlugin.java) that looks
// through recent photos ON THE PHONE with an on-device model (Google ML Kit image labelling, bundled in the app) and
// hands back only the ones that look like food: a small preview, when it was taken and, if the person allowed it, where.
// Nothing is uploaded while it looks, and no AI service is used for it. This file is the page's side of that: the bridge to the
// native part, the rules that group photos into meals, and the small card on the journal page that offers the feature.
// Photos are uploaded only after the person picks them on js/photo-finds.js's page, through the same path as any photo.
//
// Outside the phone apps (a website visit, the installed web app) isSupported() is false and nothing in here does anything.
// The native part is FoodPhotosPlugin.java on Android (ML Kit) and ios/App/App/FoodPhotosPlugin.swift on iPhone (Apple's Vision).
const AteWithMeFoodPhotos = (() => {
  const CARD_HIDDEN_DAYS = 14;
  const CARD_KEY = 'atewithme:photo-finds-card-hidden-until';
  const STATE_KEY = 'atewithme:photo-finds:';          // + the person's id: which photos were dealt with, and when we last looked
  const GROUP_GAP_MS = 90 * 60 * 1000;                  // photos taken within an hour and a half belong to one meal...
  const GROUP_NEAR_M = 300;                             // ...if they were also taken near each other
  const MAX_PER_MEAL = 5;                               // an entry holds up to five photos
  const FIRST_LOOK_DAYS = 120;
  // How sure the phone's classifier must be that a photo shows food before it is offered. It was 0.6, which dropped photos with people in
  // them: the more of a picture is faces and a table, the lower the score for the food on it (reported 2026-12-12). 0.3 offers those too;
  // the person ticks what they want, and "Choose photos myself" on the same page covers anything still missed.
  const MIN_SCORE = 0.3;

  let plugin;   // undefined = not looked up yet, null = not available
  function native() {
    if (plugin !== undefined) return plugin;
    plugin = null;
    try {
      const cap = window.Capacitor;
      const phone = cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()
        && typeof cap.getPlatform === 'function' && (cap.getPlatform() === 'android' || cap.getPlatform() === 'ios');
      if (phone) {
        // Android's bridge defines capacitorExports (the same way js/vendor/capacitor-splash-screen.js reaches its plugin);
        // the iPhone's bridge has no such name and lists the app's plugins under Capacitor.Plugins instead.
        if (typeof capacitorExports !== 'undefined' && capacitorExports.registerPlugin) plugin = capacitorExports.registerPlugin('FoodPhotos');
        else if (typeof cap.registerPlugin === 'function') plugin = cap.registerPlugin('FoodPhotos');
        else if (cap.Plugins && cap.Plugins.FoodPhotos) plugin = cap.Plugins.FoodPhotos;
      }
    } catch (err) {
      plugin = null;
    }
    return plugin;
  }

  // PAUSED (2026-12-19): "Find meals in my photos" is switched off for everyone until the way it spots food is replaced
  // (it skipped photos with people in them and could not be corrected by hand). While it is true the journal card is not
  // shown and photo-finds.html says it is paused. Nothing else changes: photos are still added to entries by hand.
  // To bring it back, set this to false (a web deploy is enough; the phone apps load these files from the website).
  const PAUSED = true;

  function isPaused() { return PAUSED === true; }
  function isSupported() { return !PAUSED && !!native(); }

  // Where the person changes the photo access later, in the words of their phone.
  function settingsHint() {
    const cap = window.Capacitor;
    const ios = !!(cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'ios');
    return ios ? 'in the iPhone Settings app, under 8w/me, Photos' : 'in Android settings, under Apps, 8w/me, Permissions';
  }

  // ---------- the native side ----------
  async function getStatus() { return native().getStatus(); }
  async function requestAccess() { return native().requestAccess(); }
  async function cancel() { try { await native().cancel(); } catch (err) { /* nothing to stop */ } }

  async function scan(options, onProgress) {
    const p = native();
    let handle = null;
    if (onProgress && typeof p.addListener === 'function') handle = await p.addListener('progress', onProgress);
    try {
      return await p.scan(options || {});
    } finally {
      if (handle && typeof handle.remove === 'function') handle.remove();
    }
  }

  async function photoFile(id) {
    const { dataUrl } = await native().getPhoto({ id, maxSize: 1600 });
    return dataUrlToFile(dataUrl, `photo-${id}.jpg`);
  }

  // data: addresses are not fetched (the page's security policy only allows its own address), so decode by hand.
  function dataUrlToFile(dataUrl, name) {
    const m = /^data:([^;,]+);base64,(.*)$/.exec(String(dataUrl || ''));
    if (!m) throw new Error('unreadable photo');
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: m[1] });
  }

  // ---------- what was already dealt with (kept on this phone, per person) ----------
  function loadState(userId) {
    try {
      const raw = JSON.parse(localStorage.getItem(STATE_KEY + userId) || 'null');
      const keep = (list) => (Array.isArray(list) ? list.filter((x) => Number.isFinite(x) || (typeof x === 'string' && x)) : []);
      if (raw && Array.isArray(raw.ids)) return { ids: keep(raw.ids), made: keep(raw.made), scannedUpToMs: Number(raw.scannedUpToMs) || 0 };
    } catch (err) { /* private window or blocked storage: start fresh */ }
    return { ids: [], made: [], scannedUpToMs: 0 };
  }

  function saveState(userId, state) {
    try {
      // The oldest ids fall off first; a photo older than the look-back is not offered anyway.
      const ids = state.ids.slice(-2000);
      const made = (state.made || []).slice(-2000);   // the photos that became a draft (a photo only left unticked is not in here)
      localStorage.setItem(STATE_KEY + userId, JSON.stringify({ ids, made, scannedUpToMs: state.scannedUpToMs || 0 }));
    } catch (err) { /* it will simply be offered again */ }
  }

  // `everything`: look through the whole look-back again, offering the photos left unticked before too. Only photos that already became a
  // draft are skipped, so they are not added twice.
  function scanOptions(state, now, everything) {
    const lookBack = now - FIRST_LOOK_DAYS * 24 * 3600 * 1000;
    if (everything) return { sinceMs: lookBack, maxPhotos: 600, maxResults: 60, minScore: MIN_SCORE, skipIds: state.made || [] };
    const since = state.scannedUpToMs ? Math.max(lookBack, state.scannedUpToMs - 24 * 3600 * 1000) : lookBack;
    return { sinceMs: since, maxPhotos: 600, maxResults: 60, minScore: MIN_SCORE, skipIds: state.ids };
  }

  // ---------- turning photos into meals ----------
  function distanceMeters(a, b) {
    const R = 6371000;
    const rad = (d) => (d * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat);
    const dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  function hasPlace(p) { return Number.isFinite(p.lat) && Number.isFinite(p.lon); }

  // Photos of one meal: close in time and, when both know where they were taken, close in place. Newest meal first.
  function groupIntoMeals(photos) {
    const sorted = (photos || []).filter((p) => p && Number.isFinite(p.takenMs)).slice().sort((a, b) => a.takenMs - b.takenMs);
    const groups = [];
    let current = null;
    for (const p of sorted) {
      const last = current && current.photos[current.photos.length - 1];
      const sameMeal = last
        && p.takenMs - last.takenMs <= GROUP_GAP_MS
        && current.photos.length < MAX_PER_MEAL
        && !(hasPlace(p) && hasPlace(last) && distanceMeters(p, last) > GROUP_NEAR_M);
      if (sameMeal) {
        current.photos.push(p);
      } else {
        current = { startMs: p.takenMs, photos: [p] };
        groups.push(current);
      }
    }
    return groups.reverse();
  }

  // The same time-of-day words the entry page uses (js/labels.js), for a given moment instead of "now".
  function mealTypeFor(date) {
    const hour = date.getHours();
    if (hour >= 4 && hour < 11) return 'breakfast';
    if (hour >= 11 && hour < 15) return 'lunch';
    if (hour >= 15 && hour < 18) return 'high-tea';
    if (hour >= 18 && hour < 22) return 'dinner';
    return 'supper';
  }

  function timeOfDayFor(date) {
    const hour = date.getHours();
    if (hour >= 4 && hour < 7) return 'early-morning';
    if (hour >= 7 && hour < 11) return 'morning';
    if (hour >= 11 && hour < 14) return 'midday';
    if (hour >= 14 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 20) return 'evening';
    if (hour >= 20 && hour < 23) return 'night';
    return 'late-night';
  }

  // The first photo's place becomes the draft's place; the entry page can name it.
  function placeOf(group) {
    const p = group.photos.find(hasPlace);
    return p ? { lat: p.lat, lon: p.lon } : null;
  }

  // Photos the person picked by hand ({ file, ms, coords }) are grouped by the same rules as the scan, so a dinner picked as three photos is
  // one draft and photos from different days are different drafts. Oldest meal first, photos inside a meal in the order they were taken.
  function groupPicked(items) {
    const meals = groupIntoMeals((items || []).map((x) => ({
      file: x.file,
      takenMs: x.ms,
      lat: x.coords && Number.isFinite(x.coords.lat) ? x.coords.lat : undefined,
      lon: x.coords && Number.isFinite(x.coords.lon) ? x.coords.lon : undefined,
    }))).reverse();
    return meals.map((m) => ({ startMs: m.startMs, files: m.photos.map((p) => p.file), place: placeOf(m) }));
  }

  // ---------- the card on the journal page ----------
  function cardHidden() {
    try { return Number(localStorage.getItem(CARD_KEY) || 0) > Date.now(); } catch (err) { return false; }
  }

  function showEntryCard() {
    const host = document.getElementById('photo-finds-card');
    if (!host || !isSupported() || cardHidden()) return;
    const title = document.createElement('p');
    title.className = 'eyebrow';
    title.textContent = 'From your photos';
    const text = document.createElement('p');
    text.className = 'section-sub';
    text.textContent = 'Let 8w/me look through the photos on this phone for pictures of food, and start a draft for each meal. The looking happens on your phone only.';
    const open = document.createElement('a');
    open.className = 'btn btn-back';
    open.href = 'photo-finds.html';
    open.textContent = 'Find meals in my photos';
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'btn btn-ghost btn-sm';
    later.textContent = 'Not now';
    later.addEventListener('click', () => {
      try { localStorage.setItem(CARD_KEY, String(Date.now() + CARD_HIDDEN_DAYS * 24 * 3600 * 1000)); } catch (err) { /* it just shows again */ }
      host.style.display = 'none';
    });
    host.replaceChildren(title, text, open, later);
    host.style.display = '';
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', showEntryCard);
  }

  return {
    isSupported, isPaused, settingsHint, getStatus, requestAccess, cancel, scan, photoFile, scanOptions, loadState, saveState,
    groupIntoMeals, groupPicked, mealTypeFor, timeOfDayFor, placeOf, dataUrlToFile,
    limits: { MAX_PER_MEAL, MIN_SCORE },
  };
})();
