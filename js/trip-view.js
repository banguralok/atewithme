function escapeHtmlTripView(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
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
  const emptyEl = document.getElementById('trip-empty');
  const addToggle = document.getElementById('add-entries-toggle');
  const addWrap = document.getElementById('add-entries-wrap');
  const addListEl = document.getElementById('add-entries-list');
  const addEmptyEl = document.getElementById('add-entries-empty');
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

  // The picture at the left of each card: the entry's cover, or a plate tinted by what it was.
  // The same markup as the entries list (js/entries-list.js), whose card styles it shares.
  function entryMediaHtml(entry) {
    const photo = entry.photos && entry.photos[0] && entry.photos[0].url;
    const cuisLabel = cuisineLabel(entry.cuisine);
    const plateEmoji = ((cuisLabel || '').split(' ')[0] || '').match(/\p{Extended_Pictographic}/u) ? cuisLabel.split(' ')[0] : '🍽️';
    const HUES = [6, 16, 26, 36, 46, 58, 92, 128, 350];
    let hueIndex = 7;
    const hueSeed = String(entry.cuisine || entry.food || 'x');
    for (let i = 0; i < hueSeed.length; i += 1) hueIndex = (hueIndex * 31 + hueSeed.charCodeAt(i)) % 9973;
    const hue = HUES[hueIndex % HUES.length];
    const photoCount = (entry.photos || []).length;
    const inner = photo
      ? `<img src="${escapeHtmlTripView(photo)}" alt="" loading="lazy" decoding="async">${photoCount > 1 ? `<span class="entry-photo-count">${photoCount}</span>` : ''}`
      : `<div class="entry-plate" aria-hidden="true">${plateEmoji}</div>`;
    return `<div class="entry-media" style="--h: ${hue}">${inner}</div>`;
  }

  function renderTripEntries() {
    const entries = tripEntries();
    if (entries.length === 0) {
      listEl.style.display = 'none';
      emptyEl.style.display = 'block';
      return;
    }

    listEl.style.display = 'flex';
    emptyEl.style.display = 'none';
    listEl.innerHTML = entries.map((entry) => {
      const title = entry.food || 'Untitled entry';
      const isComplete = entry.status === 'complete';
      const linkPage = isComplete ? 'entry-view.html' : 'entry.html';
      return `
        <div class="entry-card">
          <a class="entry-card-link" href="${linkPage}?id=${encodeURIComponent(entry.id)}">
            ${entryMediaHtml(entry)}
            <div class="entry-card-main">
              <h3>${escapeHtmlTripView(title)}</h3>
              <div class="entry-card-tags">
                ${entry.placeName ? `<span class="entry-tag">📍 ${escapeHtmlTripView(entry.placeName)}</span>` : ''}
                ${entry.ateOn ? `<span class="entry-tag">🕰️ ${escapeHtmlTripView(formatDateLabel(entry.ateOn))}</span>` : ''}
                ${entry.rating ? `<span class="entry-tag">${ratingStarsLabel(entry.rating)}</span>` : ''}
              </div>
            </div>
          </a>
          <div class="entry-card-actions">
            <button type="button" class="entry-icon-btn" title="Remove from trip" aria-label="Remove &quot;${escapeHtmlTripView(title)}&quot; from this trip" data-remove="${escapeHtmlTripView(entry.id)}">✕</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await AteWithMeStorage.assignEntryToTrip(btn.dataset.remove, null);
        await refresh();
      });
    });
  }

  function renderAddList() {
    const candidates = allEntries.filter((e) => e.status === 'complete' && !e.tripId);
    if (candidates.length === 0) {
      addListEl.innerHTML = '';
      addEmptyEl.style.display = 'block';
      return;
    }
    addEmptyEl.style.display = 'none';
    addListEl.innerHTML = candidates.map((e) => `
      <button type="button" class="chip" data-add="${escapeHtmlTripView(e.id)}">${escapeHtmlTripView(e.food || 'Untitled entry')}</button>
    `).join('');
    addListEl.querySelectorAll('[data-add]').forEach((chip) => {
      chip.addEventListener('click', async () => {
        chip.disabled = true;
        await AteWithMeStorage.assignEntryToTrip(chip.dataset.add, tripId);
        await refresh();
        renderAddList();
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

  addToggle.addEventListener('click', () => {
    const isOpen = addWrap.style.display !== 'none';
    addWrap.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) renderAddList();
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
      // The card draws the first four covers; link just those (the button already says "Preparing...").
      await AteWithMeStorage.attachCovers(entries.filter((e) => e.photos && e.photos[0]).slice(0, 4));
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
