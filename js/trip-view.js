function escapeHtmlTripView(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  // innerHTML alone leaves a literal quote mark untouched, which can break
  // out of an HTML attribute (title=/value=/data-*) wherever this text is
  // placed there rather than as plain content — so both quote styles are
  // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
  return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

document.addEventListener('atewithme:ready', async () => {
  const params = new URLSearchParams(window.location.search);
  const tripId = params.get('id');
  if (!tripId) {
    window.location.href = 'trips.html';
    return;
  }

  const tripNameEl = document.getElementById('trip-name');
  const statsEl = document.getElementById('trip-stats');
  const listEl = document.getElementById('trip-entries-list');
  const justEl = document.getElementById('trip-just-added');
  const justListEl = document.getElementById('trip-just-added-list');
  const emptyEl = document.getElementById('trip-empty');
  const addToggle = document.getElementById('add-entries-toggle');
  const addWrap = document.getElementById('add-entries-wrap');
  const addListEl = document.getElementById('add-entries-list');
  const addEmptyEl = document.getElementById('add-entries-empty');
  const addSearchEl = document.getElementById('add-entries-search');
  const addCountEl = document.getElementById('add-entries-count');
  const deleteBtn = document.getElementById('delete-trip-btn');
  const shareTripBtn = document.getElementById('share-trip-btn');

  const myId = await AteWithMeStorage.getCurrentUserId();
  const trip = await AteWithMeStorage.getTrip(tripId);
  if (!trip) {
    window.location.href = 'trips.html';
    return;
  }
  tripNameEl.textContent = trip.name;

  let allEntries = [];

  // Meals added during this visit, oldest first. They are shown in a "Just added" box right above
  // the picker, so the meal you just chose appears next to where you chose it, however long
  // the trip is. (Reload the page and they are part of the trip's list like the rest.)
  const justAdded = [];

  function tripEntries() {
    return allEntries.filter((e) => e.tripId === tripId);
  }

  function renderStats() {
    const entries = tripEntries();
    const places = new Set(entries.map((e) => e.placeName).filter(Boolean));
    const dates = entries.map((e) => e.ateOn).filter(Boolean).sort();
    const dateRange = dates.length
      ? (dates[0] === dates[dates.length - 1] ? formatDateLabel(dates[0]) : `${formatDateLabel(dates[0])} – ${formatDateLabel(dates[dates.length - 1])}`)
      : '—';
    const cuisineCounts = {};
    entries.forEach((e) => { if (e.cuisine) cuisineCounts[e.cuisine] = (cuisineCounts[e.cuisine] || 0) + 1; });
    const topCuisine = Object.entries(cuisineCounts).sort((a, b) => b[1] - a[1])[0];

    statsEl.innerHTML = `
      <div class="stat-tile"><div class="stat-tile-value">${entries.length}</div><div class="stat-tile-label">Meals</div></div>
      <div class="stat-tile"><div class="stat-tile-value">${places.size}</div><div class="stat-tile-label">Places</div></div>
      <div class="stat-tile"><div class="stat-tile-value" style="font-size: 1.1rem;">${escapeHtmlTripView(dateRange)}</div><div class="stat-tile-label">Dates</div></div>
      <div class="stat-tile"><div class="stat-tile-value" style="font-size: 1.3rem;">${topCuisine ? cuisineLabel(topCuisine[0]) : '—'}</div><div class="stat-tile-label">Top Cuisine</div></div>
    `;
  }

  // The picture slot at the left of each card. An entry with a photo shows its cover; one
  // without shows the same "No Photo" placeholder the entries list uses (js/entries-list.js)
  // -- this used to be its own "Add a photo" tile with a shortcut straight into editing,
  // which read as a different, inconsistent treatment from every other list in the app.
  // Viewing is viewing here, same as everywhere else; both branches open the entry the same
  // way and are equally decorative (the card's own title link carries the real destination).
  function entryMediaHtml(entry, viewHref) {
    const hasPhoto = !!(entry.photos && entry.photos.length);
    const cover = entry.photos && entry.photos[0] && (entry.photos[0].thumbUrl || entry.photos[0].url);
    if (hasPhoto) {
      const count = entry.photos.length;
      return `<a class="entry-media" href="${viewHref}" tabindex="-1" aria-hidden="true">${cover
        ? `<img src="${escapeHtmlTripView(cover)}" alt="" loading="lazy" decoding="async">`
        : ''}${count > 1 ? `<span class="entry-photo-count">${count}</span>` : ''}</a>`;
    }
    return `<a class="entry-media" href="${viewHref}" tabindex="-1" aria-hidden="true">
      <div class="entry-plate">${AteWithMeIcons.svg('camera')}<span>No Photo</span></div></a>`;
  }

  // A warm nudge above the list when some meals have no photo yet.
  function renderPhotoNudge(entries) {
    const el = document.getElementById('trip-photo-nudge');
    if (!el) return;
    const missing = entries.filter((e) => !(e.photos && e.photos.length)).length;
    if (!entries.length || !missing) { el.hidden = true; return; }
    el.querySelector('p').textContent = missing === entries.length
      ? 'No photos in this trip yet. One picture turns a list of meals into a story, and your Trip Story card is made from them. Start with the meal you loved most.'
      : `${missing} of your ${entries.length} meals here ${missing === 1 ? 'has' : 'have'} no photo yet. Add a few more and your trip story comes alive.`;
    el.hidden = false;
  }

  function entryCardHtml(entry) {
    const title = entry.food || 'Untitled entry';
    const isComplete = entry.status === 'complete';
    const linkPage = isComplete ? 'entry-view.html' : 'entry.html';
    const viewHref = `${linkPage}?id=${encodeURIComponent(entry.id)}`;
    return `
        <div class="entry-card">
          <div class="entry-card-link">
            ${entryMediaHtml(entry, viewHref)}
            <a class="entry-card-main" href="${viewHref}">
              <h3>${escapeHtmlTripView(title)}</h3>
              <div class="entry-card-tags">
                ${entry.placeName ? `<span class="entry-tag">📍 ${escapeHtmlTripView(entry.placeName)}</span>` : ''}
                ${entry.ateOn ? `<span class="entry-tag">🕰️ ${escapeHtmlTripView(formatDateLabel(entry.ateOn))}</span>` : ''}
                ${entry.rating ? `<span class="entry-tag">${ratingStarsLabel(entry.rating)}</span>` : ''}
              </div>
            </a>
          </div>
          <div class="entry-card-actions">
            <button type="button" class="entry-icon-btn" title="Remove from trip" aria-label="Remove &quot;${escapeHtmlTripView(title)}&quot; from this trip" data-remove="${escapeHtmlTripView(entry.id)}">✕</button>
          </div>
        </div>
      `;
  }

  function wireRemoveButtons(container) {
    container.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await AteWithMeStorage.assignEntryToTrip(btn.dataset.remove, null);
        const at = justAdded.indexOf(btn.dataset.remove);
        if (at >= 0) justAdded.splice(at, 1);
        await refresh();
        if (addWrap.style.display !== 'none') renderAddList();
      });
    });
  }

  function renderTripEntries() {
    const entries = tripEntries();
    renderPhotoNudge(entries);
    // The meals added this visit sit in their own box above the picker; the rest are the trip's list.
    const fresh = justAdded.map((id) => entries.find((e) => e.id === id)).filter(Boolean);
    const rest = entries.filter((e) => !justAdded.includes(e.id));

    emptyEl.style.display = entries.length === 0 ? 'block' : 'none';
    listEl.style.display = rest.length ? 'flex' : 'none';
    listEl.innerHTML = rest.map(entryCardHtml).join('');
    justEl.hidden = fresh.length === 0;
    justListEl.innerHTML = fresh.map(entryCardHtml).join('');
    wireRemoveButtons(listEl);
    wireRemoveButtons(justListEl);
  }

  // The picker lists meals not in any trip yet, newest edit first. With a long journal that is a
  // lot of meals, so it scrolls inside its own box, can be searched, and shows at most
  // ADD_LIST_LIMIT at a time (the search finds the rest).
  const ADD_LIST_LIMIT = 200;

  function renderAddList() {
    const candidates = allEntries.filter((e) => e.status === 'complete' && !e.tripId);
    if (candidates.length === 0) {
      addListEl.innerHTML = '';
      addCountEl.textContent = '';
      addSearchEl.hidden = true;
      addEmptyEl.style.display = 'block';
      return;
    }
    addEmptyEl.style.display = 'none';
    addSearchEl.hidden = false;

    const query = addSearchEl.value.trim().toLowerCase();
    const matches = query
      ? candidates.filter((e) => `${e.food || ''} ${e.placeName || ''}`.toLowerCase().includes(query))
      : candidates;
    const shown = matches.slice(0, ADD_LIST_LIMIT);

    const noun = matches.length === 1 ? 'meal' : 'meals';
    if (query) addCountEl.textContent = `${matches.length} of ${candidates.length} meals match "${addSearchEl.value.trim()}".`;
    else if (matches.length > shown.length) addCountEl.textContent = `Showing the ${shown.length} most recent of ${matches.length} meals not in a trip yet. Search to find an older one.`;
    else addCountEl.textContent = `${matches.length} ${noun} not in a trip yet. Tap one to add it.`;

    const keepPlace = addListEl.scrollTop;   // adding a meal must not throw you back to the top of the list
    addListEl.innerHTML = shown.length ? shown.map((e) => `
      <button type="button" class="chip" data-add="${escapeHtmlTripView(e.id)}" title="${escapeHtmlTripView([e.placeName, e.ateOn].filter(Boolean).join(' · '))}">${escapeHtmlTripView(e.food || 'Untitled entry')}</button>
    `).join('') : '<p class="field-sublabel" style="margin: 6px;">No meals match that search.</p>';
    addListEl.scrollTop = keepPlace;

    addListEl.querySelectorAll('[data-add]').forEach((chip) => {
      chip.addEventListener('click', async () => {
        chip.disabled = true;
        const pickerTop = addWrap.getBoundingClientRect().top;
        await AteWithMeStorage.assignEntryToTrip(chip.dataset.add, tripId);
        justAdded.push(chip.dataset.add);
        await refresh();
        renderAddList();
        // The new card lands above the picker and pushes it down; scroll by the same amount so
        // the picker stays where it was, under your pointer, and the card is just above it.
        const moved = addWrap.getBoundingClientRect().top - pickerTop;
        if (moved && typeof window.scrollBy === 'function') window.scrollBy(0, moved);
      });
    });
  }

  async function refresh() {
    allEntries = (await AteWithMeStorage.listEntries({ photos: 'none' })).filter((e) => e.ownerId === myId);
    // Every entry of this trip is drawn with its cover, so link those before drawing.
    await AteWithMeStorage.attachCovers(tripEntries());
    renderStats();
    renderTripEntries();
    // An empty trip has no story to share yet, so the button says so by
    // being unavailable rather than by producing a card with nothing on it.
    shareTripBtn.disabled = tripEntries().length === 0;
    shareTripBtn.title = shareTripBtn.disabled
      ? 'Add a few entries first — then this trip has a story to share'
      : 'Share this whole trip as one card';
  }

  addSearchEl.addEventListener('input', () => {
    addListEl.scrollTop = 0;
    renderAddList();
  });

  addToggle.addEventListener('click', () => {
    const isOpen = addWrap.style.display !== 'none';
    addWrap.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) {
      renderAddList();
      // The picker sits below the trip's meals, which can be a long way down: bring it into view.
      const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      addWrap.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'nearest' });
    }
  });

  shareTripBtn.addEventListener('click', async () => {
    const entries = tripEntries();
    if (entries.length === 0) return;
    shareTripBtn.disabled = true;
    // innerHTML, not textContent — the button holds a drawn icon, and
    // textContent would quietly delete it.
    const label = shareTripBtn.innerHTML;
    shareTripBtn.textContent = 'Preparing...';
    try {
      // The card draws the first four covers at full size; link the originals of just those
      // (the button already says "Preparing...").
      await AteWithMeStorage.attachCovers(entries.filter((e) => e.photos && e.photos[0]).slice(0, 4), { original: true });
      await AteWithMeShare.shareTrip(trip, entries);
    } finally {
      setTimeout(() => {
        shareTripBtn.innerHTML = label;
        shareTripBtn.disabled = false;
      }, 1200);
    }
  });

  deleteBtn.addEventListener('click', async () => {
    const ok = window.confirm(`Delete "${trip.name}"? Entries themselves won't be deleted, just un-grouped from this trip.`);
    if (!ok) return;
    await AteWithMeStorage.deleteTrip(tripId);
    window.location.href = 'trips.html';
  });

  await refresh();
});
