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

  if (!FP.isSupported()) { show('pf-unsupported'); return; }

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
      note.textContent = 'No problem. Nothing was read. You can allow it later in Android settings, under Apps, 8w/me, Permissions, Photos and videos.';
      return;
    }
    runScan();
  });

  $('pf-again').addEventListener('click', () => runScan());
  $('pf-stop').addEventListener('click', () => { FP.cancel(); });

  async function runScan() {
    if (scanning) return;
    scanning = true;
    show('pf-scan');
    $('pf-bar-fill').style.inlineSize = '0%';
    $('pf-scan-text').textContent = 'Looking through your photos on this phone…';
    const options = FP.scanOptions(state, Date.now());
    const startedAt = Date.now();
    try {
      const result = await FP.scan(options, (p) => {
        const looked = Number(p && p.looked) || 0;
        $('pf-bar-fill').style.inlineSize = `${Math.min(100, Math.round((looked / options.maxPhotos) * 100))}%`;
        $('pf-scan-text').textContent = `Looked at ${looked} photos, found ${Number(p && p.found) || 0} that look like food…`;
      });
      if (result.complete) state = { ...state, scannedUpToMs: startedAt };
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
        ? 'No new food photos among the photos you shared with 8w/me. To let it look at more, change the photo access in Android settings, under Apps, 8w/me, Permissions.'
        : 'No new photos of food found. Photos you already dealt with are not offered again.';
      $('pf-again').hidden = true;
      show('pf-done');
      return;
    }
    $('pf-results-text').textContent = `Found ${groups.length} ${groups.length === 1 ? 'meal' : 'meals'}. Tick the photos you want; each meal becomes a draft you can finish later.`;
    const notes = [];
    if (result.access === 'partial') notes.push('You shared only some photos with 8w/me, so this may not be everything. You can share more in Android settings.');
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
    for (const meal of meals) {
      const picked = meal.boxes.filter((b) => b.input.checked).map((b) => b.photo);
      // Left-out photos are not offered again; a meal that failed to save is offered again.
      const left = meal.boxes.filter((b) => !b.input.checked).map((b) => b.photo.id);
      if (!picked.length) { handled.push(...left); continue; }
      $('pf-results-note').textContent = `Adding meal ${made + failed + 1} of ${meals.length}…`;
      try {
        const ok = await makeDraft({ startMs: picked[0].takenMs, photos: picked });
        if (ok) { made += 1; handled.push(...picked.map((p) => p.id), ...left); } else { failed += 1; }
      } catch (err) {
        failed += 1;
      }
    }
    state = { ...state, ids: state.ids.concat(handled) };
    FP.saveState(userId, state);
    $('pf-done-text').textContent = failed
      ? `Started ${made} ${made === 1 ? 'draft' : 'drafts'}. ${failed} could not be saved; they will be offered again next time.`
      : `Started ${made} ${made === 1 ? 'draft' : 'drafts'}. Find ${made === 1 ? 'it' : 'them'} in your journal under Drafts, add what you ate and finish.`;
    $('pf-again').hidden = false;
    show('pf-done');
  });

  async function makeDraft(group) {
    const photos = [];
    for (const p of group.photos) {
      const file = await FP.photoFile(p.id);
      photos.push(await decodePhotoForUpload(file, { maxBytes: 700 * 1024 }));
    }
    const when = new Date(group.startMs);
    const place = FP.placeOf(group);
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
});
