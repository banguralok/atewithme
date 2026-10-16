function escapeHtmlTrips(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  // innerHTML alone leaves a literal quote mark untouched, which can break
  // out of an HTML attribute (title=/value=/data-*) wherever this text is
  // placed there rather than as plain content — so both quote styles are
  // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
  return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

document.addEventListener('atewithme:ready', async () => {
  const listEl = document.getElementById('trips-list');
  const emptyEl = document.getElementById('trips-empty');
  const newTripToggle = document.getElementById('new-trip-toggle');
  const newTripWrap = document.getElementById('new-trip-wrap');
  const newTripName = document.getElementById('new-trip-name');
  const createBtn = document.getElementById('new-trip-create-btn');
  const futureToggle = document.getElementById('new-trip-future-toggle');
  const futureWrap = document.getElementById('new-trip-future-wrap');
  const startsInput = document.getElementById('new-trip-starts');
  const endsInput = document.getElementById('new-trip-ends');
  const cityInput = document.getElementById('new-trip-city');

  newTripToggle.addEventListener('click', () => {
    const isOpen = newTripWrap.style.display !== 'none';
    newTripWrap.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) newTripName.focus();
  });

  futureToggle.addEventListener('click', () => {
    const isOpen = futureWrap.style.display !== 'none';
    futureWrap.style.display = isOpen ? 'none' : 'block';
  });

  createBtn.addEventListener('click', async () => {
    const name = newTripName.value.trim();
    if (!name) return;
    createBtn.disabled = true;
    createBtn.textContent = 'Creating...';
    const trip = await AteWithMeStorage.createTrip(name, {
      startsOn: startsInput.value || null,
      endsOn: endsInput.value || null,
      city: cityInput.value.trim() || null,
    });
    if (trip) {
      window.location.href = `trip-view.html?id=${encodeURIComponent(trip.id)}`;
    } else {
      createBtn.disabled = false;
      createBtn.textContent = 'Create Trip';
    }
  });

  const [trips, entries, myId] = await Promise.all([
    AteWithMeStorage.listTrips(),
    AteWithMeStorage.listEntries({ photos: 'none' }),
    AteWithMeStorage.getCurrentUserId(),
  ]);
  const myEntries = entries.filter((e) => e.ownerId === myId);

  if (trips.length === 0) {
    listEl.style.display = 'none';
    emptyEl.style.display = 'block';
    return;
  }

  // Each trip shows up to three covers. Only those get a viewing link, and they get it
  // before the list is drawn, so every picture is there when the page appears.
  const entriesOfTrip = (trip) => myEntries.filter((e) => e.tripId === trip.id);
  const coverEntriesOfTrip = (trip) => entriesOfTrip(trip).filter((e) => e.photos && e.photos[0]).slice(0, 3);
  await AteWithMeStorage.attachCovers(trips.flatMap(coverEntriesOfTrip));

  listEl.style.display = 'flex';
  emptyEl.style.display = 'none';
  listEl.innerHTML = trips.map((trip) => {
    const tripEntries = entriesOfTrip(trip);
    const photos = coverEntriesOfTrip(trip).map((e) => e.photos[0]);
    const thumbsHtml = photos.length
      ? `<div class="trip-thumb-stack">${photos.map((p) => `<img src="${p.thumbUrl || p.url}" alt="">`).join('')}</div>`
      : `<div class="ranking-thumb-placeholder">✈️</div>`;
    return `
      <a href="trip-view.html?id=${encodeURIComponent(trip.id)}" class="ranking-row">
        ${thumbsHtml}
        <div class="ranking-info">
          <span style="font-weight: 700; display: block;">${escapeHtmlTrips(trip.name)}</span>
          <span class="stars">${tripEntries.length} ${tripEntries.length === 1 ? 'entry' : 'entries'}</span>
        </div>
      </a>
    `;
  }).join('');
});
