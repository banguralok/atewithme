// "Find meals in my photos" (photo-finds.html). The steps, in order:
//   1. say what will happen and why Android is about to ask for the photos (Google Play requires this before the permission prompt);
//   2. ask Android; look through recent photos on the phone, with nothing sent anywhere (js/food-photos.js, FoodPhotosPlugin.java);
//   3. show the food photos found, grouped into meals, and let the person tick what they want;
//   4. for the ticked meals only, add the photos through the usual photo path and start a draft entry.
// Photos the person leaves unticked are remembered on this phone and not offered again.
document.addEventListener('atewithme:ready', async () => {
  const FP = AteWithMeFoodPhotos;
  const $ = (id) => document.getElementById(id);
  const steps = ['pf-unsupported', 'pf-intro', 'pf-scan', 'pf-results', 'pf-done'];
  const MAX_MEALS_PER_RUN = 12;   // a few at a time keeps the saving gentle; "Look for more" continues

  function show(id) { steps.forEach((s) => { $(s).hidden = s !== id; }); }

  if (!FP.isSupported()) {
    if (FP.isPaused()) { $('pf-unsupported-text').hidden = true; $('pf-paused-text').hidden = false; }
    show('pf-unsupported');
    return;
  }

  const userId = await AteWithMeStorage.getCurrentUserId();
  if (!userId) { window.location.href = 'login.html'; return; }

  let state = FP.loadState(userId);
  let meals = [];          // { group, row, boxes: [{ photo, input }], skip }
  let scanning = false;

  show('pf-intro');
  let status = null;
  try {
    status = await FP.getStatus();
    if (status.access !== 'none') $('pf-start').textContent = 'Look for meals';
  } catch (err) { /* the button still works: it asks */ }

  // ---------- 1 + 2: ask, then look ----------
  $('pf-start').addEventListener('click', async () => {
    const note = $('pf-intro-note');
    note.textContent = '';
    try {
      status = await FP.requestAccess();
    } catch (err) {
      note.textContent = "Couldn't ask for access. You can still add photos to an entry yourself.";
      return;
    }
    if (status.access === 'none') {
      note.textContent = 'No problem. Nothing was read. You can allow it later ' + FP.settingsHint() + '.';
      return;
    }
    runScan();
  });

  $('pf-again').addEventListener('click', () => runScan());
  $('pf-everything').addEventListener('click', () => runScan(true));   // the whole look-back again, including photos left unticked before
  $('pf-stop').addEventListener('click', () => { FP.cancel(); });

  async function runScan(everything) {
    if (scanning) return;
    scanning = true;
    show('pf-scan');
    $('pf-bar-fill').style.inlineSize = '0%';
    $('pf-scan-text').textContent = 'Looking through your photos on this phone…';
    const options = FP.scanOptions(state, Date.now(), everything === true);
    const startedAt = Date.now();
    try {
      const result = await FP.scan(options, (p) => {
        const looked = Number(p && p.looked) || 0;
        $('pf-bar-fill').style.inlineSize = `${Math.min(100, Math.round((looked / options.maxPhotos) * 100))}%`;
        $('pf-scan-text').textContent = `Looked at ${looked} photos, found ${Number(p && p.found) || 0} that look like food…`;
      });
      if (result.complete && everything !== true) state = { ...state, scannedUpToMs: startedAt };
      FP.saveState(userId, state);
      showResults(result);
    } catch (err) {
      show('pf-intro');
      $('pf-intro-note').textContent = 'Something went wrong while looking through your photos. Nothing was added. You can try again.';
    } finally {
      scanning = false;
    }
  }

  // ---------- 3: what was found ----------
  function whenLabel(ms) {
    const d = new Date(ms);
    return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  function showResults(result) {
    meals = [];
    $('pf-meals').replaceChildren();
    const groups = FP.groupIntoMeals(result.photos || []).slice(0, MAX_MEALS_PER_RUN);
    const rest = FP.groupIntoMeals(result.photos || []).length - groups.length;
    if (!groups.length) {
      $('pf-done-text').textContent = result.access === 'partial'
        ? 'No new food photos among the photos you shared with 8w/me. To let it look at more, change the photo access ' + FP.settingsHint() + '.'
        : 'No new photos of food found. Photos you already dealt with are not offered again. You can pick photos yourself, or look again through everything.';
      $('pf-again').hidden = true;
      show('pf-done');
      return;
    }
    $('pf-results-text').textContent = `Found ${groups.length} ${groups.length === 1 ? 'meal' : 'meals'}. Tick the photos you want; each meal becomes a draft you can finish later.`;
    const notes = [];
    if (result.access === 'partial') notes.push('You shared only some photos with 8w/me, so this may not be everything. You can share more ' + FP.settingsHint() + '.');
    if (rest > 0) notes.push(`${rest} more ${rest === 1 ? 'meal was' : 'meals were'} found; start these first, then look for more.`);
    if (!result.complete) notes.push('There are more photos to look through; look again after this.');
    $('pf-results-note').textContent = notes.join(' ');
    groups.forEach((group) => {
      const card = document.createElement('div');
      card.className = 'pf-meal';
      const head = document.createElement('div');
      head.className = 'pf-meal-head';
      const when = document.createElement('span');
      when.className = 'pf-meal-when';
      when.textContent = whenLabel(group.startMs);
      head.append(when);
      const grid = document.createElement('div');
      grid.className = 'pf-grid';
      const boxes = group.photos.map((photo) => {
        const label = document.createElement('label');
        label.className = 'pf-pick';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = true;
        input.setAttribute('aria-label', `Include the photo from ${whenLabel(photo.takenMs)}`);
        const img = document.createElement('img');
        img.alt = '';
        img.src = photo.preview;
        label.append(input, img);
        grid.append(label);
        return { photo, input };
      });
      card.append(head, grid);
      $('pf-meals').append(card);
      meals.push({ group, card, boxes });
    });
    updateCreateButton();
    show('pf-results');
  }

  function updateCreateButton() {
    const n = meals.filter((m) => m.boxes.some((b) => b.input.checked)).length;
    $('pf-create').disabled = n === 0;
    $('pf-create').textContent = n === 1 ? 'Start 1 draft' : `Start ${n} drafts`;
  }
  $('pf-meals').addEventListener('change', updateCreateButton);

  // ---------- 4: make the drafts ----------
  $('pf-create').addEventListener('click', async () => {
    const button = $('pf-create');
    button.disabled = true;
    let made = 0;
    let failed = 0;
    const handled = [];
    const madeIds = [];
    for (const meal of meals) {
      const picked = meal.boxes.filter((b) => b.input.checked).map((b) => b.photo);
      // Left-out photos are not offered again; a meal that failed to save is offered again.
      const left = meal.boxes.filter((b) => !b.input.checked).map((b) => b.photo.id);
      if (!picked.length) { handled.push(...left); continue; }
      $('pf-results-note').textContent = `Adding meal ${made + failed + 1} of ${meals.length}…`;
      try {
        const ok = await makeDraft({ startMs: picked[0].takenMs, photos: picked });
        if (ok) { made += 1; handled.push(...picked.map((p) => p.id), ...left); madeIds.push(...picked.map((p) => p.id)); } else { failed += 1; }
      } catch (err) {
        failed += 1;
      }
    }
    state = { ...state, ids: state.ids.concat(handled), made: (state.made || []).concat(madeIds) };
    FP.saveState(userId, state);
    $('pf-done-text').textContent = failed
      ? `Started ${made} ${made === 1 ? 'draft' : 'drafts'}. ${failed} could not be saved; they will be offered again next time.`
      : `Started ${made} ${made === 1 ? 'draft' : 'drafts'}. Find ${made === 1 ? 'it' : 'them'} in your journal under Drafts, add what you ate and finish.`;
    $('pf-again').hidden = false;
    show('pf-done');
  });

  async function makeDraft(group) {
    const files = [];
    for (const p of group.photos) files.push(await FP.photoFile(p.id));
    return saveDraft(files, group.startMs, FP.placeOf(group));
  }

  // The photos are made small the same way any photo added to an entry is, then saved as one draft.
  async function saveDraft(files, startMs, place) {
    const photos = [];
    for (const file of files) photos.push(await decodePhotoForUpload(file, { maxBytes: 700 * 1024 }));
    const when = new Date(startMs);
    const now = new Date().toISOString();
    return AteWithMeStorage.saveEntry({
      id: AteWithMeStorage.newId(),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
      food: '',
      ateOn: toDateInputValue(when),
      timeMode: 'fuzzy',
      timeOfDay: FP.timeOfDayFor(when),
      timeAutoPicked: true,
      mealType: FP.mealTypeFor(when),
      mealTypeAutoPicked: true,
      coords: place,
      placeSource: place ? 'geolocation' : null,
      photos,
    });
  }
  // ---------- choose photos myself ----------
  // For the photos the phone's classifier did not offer (a table with people round it, a dish it could not name). The person picks them
  // in the phone's own photo picker (no library permission is needed for that), and they become drafts the same way as the scan: photos taken
  // within 90 minutes (and 300 m, when both know where) of each other make one draft, up to five photos; everything else makes more drafts.
  // The date and place come from each photo when it has them.
  async function takenOf(file) {
    let meta = {};
    try { if (typeof AteWithMePhotoMeta !== 'undefined' && AteWithMePhotoMeta.isOn()) meta = await AteWithMePhotoMeta.read(file, new Date()); } catch (err) { meta = {}; }
    let ms = file.lastModified || Date.now();
    if (meta.takenOn) {
      const t = new Date(`${meta.takenOn}T${meta.takenTime || '12:00'}`);
      if (Number.isFinite(t.getTime())) ms = t.getTime();
    }
    return { file, ms, coords: meta.coords || null };
  }

  function openManualPicker() { $('pf-manual-input').click(); }
  $('pf-manual').addEventListener('click', openManualPicker);
  $('pf-manual-results').addEventListener('click', openManualPicker);
  $('pf-manual-input').addEventListener('change', async () => {
    const input = $('pf-manual-input');
    const chosen = Array.from(input.files || []).filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name || ''));
    input.value = '';
    if (!chosen.length) return;
    show('pf-scan');
    $('pf-bar-fill').style.inlineSize = '0%';
    $('pf-scan-text').textContent = `Adding ${chosen.length} ${chosen.length === 1 ? 'photo' : 'photos'}…`;
    const items = (await Promise.all(chosen.map(takenOf))).sort((a, b) => a.ms - b.ms);
    let made = 0;
    let failed = 0;
    let done = 0;
    for (const meal of FP.groupPicked(items)) {
      try {
        if (await saveDraft(meal.files, meal.startMs, meal.place)) made += 1; else failed += 1;
      } catch (err) { failed += 1; }
      done += meal.files.length;
      $('pf-bar-fill').style.inlineSize = `${Math.min(100, Math.round((done / items.length) * 100))}%`;
    }
    $('pf-done-text').textContent = failed
      ? `Started ${made} ${made === 1 ? 'draft' : 'drafts'}. ${failed} could not be saved. You can pick those photos again.`
      : `Started ${made} ${made === 1 ? 'draft' : 'drafts'} from the photos you chose. Find ${made === 1 ? 'it' : 'them'} in your journal under Drafts, add what you ate and finish.`;
    $('pf-again').hidden = false;
    show('pf-done');
  });
});
