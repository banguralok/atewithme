document.addEventListener('atewithme:ready', async () => {
  const placeNameInput = document.getElementById('place-name');
  const placeNameSuggestions = document.getElementById('place-name-suggestions');
  const useGeoBtn = document.getElementById('use-geo-btn');
  const geoStatus = document.getElementById('geo-status');
  const addAddressLink = document.getElementById('add-address-link');
  const addressWrap = document.getElementById('address-wrap');
  const placeAddressInput = document.getElementById('place-address');
  const placeTypeSection = document.getElementById('section-place-type');
  const placeTypeChips = document.querySelectorAll('#place-type-chips .chip');
  const placeTypeOtherWrap = document.getElementById('place-type-other-wrap');
  const placeTypeOtherInput = document.getElementById('place-type-other');
  const backBtn = document.getElementById('back-btn');
  const continueBtn = document.getElementById('continue-btn');
  const savedToast = document.getElementById('saved-toast');
  const autosaveHint = document.getElementById('autosave-hint');
  const placeHistoryWrap = document.getElementById('place-history-wrap');
  const placeVisitNote = document.getElementById('place-visit-note');
  const placeNotesSection = document.getElementById('place-notes-section');
  const placeNoteDisplay = document.getElementById('place-note-display');
  const placeNoteInput = document.getElementById('place-note-input');
  const placeNoteEditLink = document.getElementById('place-note-edit-link');
  const placeNoteSaveBtn = document.getElementById('place-note-save-btn');

  let entryId = null;
  let createdAt = null;
  let cachedEntry = null;
  let selectedPlaceType = null;
  let placeSource = 'manual';
  let coords = null;
  let geoCity = null;
  let geoCountry = null;
  let inferredCuisine = null;

  function debounce(fn, delay) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  function buildEntry() {
    const existing = cachedEntry || {};
    const placeType = selectedPlaceType === 'other'
      ? placeTypeOtherInput.value.trim()
      : selectedPlaceType;
    const now = new Date().toISOString();
    const cuisineUpdate = (inferredCuisine && !existing.cuisine) ? { cuisine: inferredCuisine } : {};
    return {
      ...existing,
      ...cuisineUpdate,
      id: entryId,
      placeName: placeNameInput.value.trim(),
      placeAddress: placeAddressInput.value.trim() || null,
      placeType: placeType || null,
      placeSource,
      coords,
      city: geoCity || existing.city || null,
      country: geoCountry || existing.country || null,
      createdAt: createdAt || existing.createdAt || now,
      updatedAt: now,
    };
  }

  async function saveNow() {
    if (!placeNameInput.value.trim()) return true;
    const entry = buildEntry();
    if (!createdAt) createdAt = entry.createdAt;
    cachedEntry = entry;
    const ok = await AteWithMeStorage.saveEntry(entry);
    flashAutosaveBadge(autosaveHint, ok);
    return ok;
  }

  const scheduleSave = debounce(saveNow, 500);

  function showPlaceTypeSection() {
    placeTypeSection.classList.add('visible');
  }

  function selectPlaceTypeChip(value) {
    selectedPlaceType = value;
    placeTypeChips.forEach((c) => setChipSelected(c, c.dataset.value === value));
    if (value === 'other') {
      placeTypeOtherWrap.style.display = 'block';
    } else {
      placeTypeOtherWrap.style.display = 'none';
      placeTypeOtherInput.value = '';
    }
    updateContinueState();
  }

  function showAddressField() {
    addressWrap.style.display = 'block';
  }

  function updateContinueState() {
    continueBtn.disabled = !(placeNameInput.value.trim() && selectedPlaceType);
  }

  // "You've been here before" + place notes: both keyed off the same place
  // name, so one lookup drives both — surfaced the moment a place name
  // settles rather than requiring a separate step, since this is exactly
  // the moment a past visit or a saved reminder is most useful.
  let currentPlaceNote = null;

  function resetNoteUi() {
    placeNoteDisplay.style.display = 'none';
    placeNoteInput.style.display = 'none';
    placeNoteSaveBtn.style.display = 'none';
    placeNoteEditLink.style.display = 'inline';
  }

  async function lookupPlaceHistory(placeName) {
    if (!placeName) {
      placeHistoryWrap.style.display = 'none';
      return;
    }

    const [allEntries, note] = await Promise.all([
      AteWithMeStorage.listEntries(),
      AteWithMeStorage.getPlaceNote(placeName),
    ]);

    const pastVisits = allEntries
      .filter((e) => e.id !== entryId && e.status === 'complete' && e.placeName === placeName)
      .sort((a, b) => String(b.ateOn || b.updatedAt || '').localeCompare(String(a.ateOn || a.updatedAt || '')));

    currentPlaceNote = note;
    resetNoteUi();

    if (pastVisits.length === 0 && !note) {
      placeHistoryWrap.style.display = 'none';
      return;
    }

    placeHistoryWrap.style.display = 'block';

    if (pastVisits.length > 0) {
      const last = pastVisits[0];
      const bits = [];
      if (last.rating) bits.push(ratingStarsLabel(last.rating));
      if (last.ateOn) bits.push(formatDateLabel(last.ateOn));
      const quote = last.reflection ? ` — "${last.reflection}"` : '';
      placeVisitNote.style.display = 'block';
      placeVisitNote.innerHTML = `<p class="field-sublabel">📍 You've been here before${bits.length ? ` (${bits.join(', ')})` : ''}${quote ? `<em>${quote}</em>` : ''} — <a href="entry-view.html?id=${encodeURIComponent(last.id)}">see that entry</a></p>`;
    } else {
      placeVisitNote.style.display = 'none';
    }

    placeNotesSection.style.display = 'block';
    if (note) {
      placeNoteDisplay.style.display = 'block';
      placeNoteDisplay.textContent = `📌 ${note.note}`;
      placeNoteEditLink.textContent = '✏️ Edit note';
    } else {
      placeNoteEditLink.textContent = '✏️ Add a note';
    }
  }

  placeNoteEditLink.addEventListener('click', () => {
    placeNoteInput.value = (currentPlaceNote && currentPlaceNote.note) || '';
    placeNoteInput.style.display = 'block';
    placeNoteSaveBtn.style.display = 'inline-block';
    placeNoteEditLink.style.display = 'none';
    placeNoteDisplay.style.display = 'none';
    placeNoteInput.focus();
  });

  placeNoteSaveBtn.addEventListener('click', async () => {
    const placeName = placeNameInput.value.trim();
    if (!placeName) return;
    placeNoteSaveBtn.disabled = true;
    const ok = await AteWithMeStorage.savePlaceNote(placeName, placeNoteInput.value);
    placeNoteSaveBtn.disabled = false;
    if (ok) await lookupPlaceHistory(placeName);
  });

  const schedulePlaceHistoryLookup = debounce(() => lookupPlaceHistory(placeNameInput.value.trim()), 600);

  placeNameInput.addEventListener('input', () => {
    placeSource = 'manual';
    if (placeNameInput.value.trim().length > 0) {
      showPlaceTypeSection();
    } else {
      placeTypeSection.classList.remove('visible');
    }
    updateContinueState();
    scheduleSave();
    schedulePlaceHistoryLookup();
  });

  addAddressLink.addEventListener('click', () => {
    showAddressField();
    placeAddressInput.focus();
  });

  placeAddressInput.addEventListener('input', () => {
    placeSource = 'manual';
    scheduleSave();
  });

  placeTypeChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      selectPlaceTypeChip(chip.dataset.value);
      scheduleSave();
    });
  });

  placeTypeOtherInput.addEventListener('input', () => {
    scheduleSave();
  });

  function resetGeoButton() {
    useGeoBtn.disabled = false;
    useGeoBtn.textContent = '📍 Use My Current Location';
  }

  function geoErrorMessage(err) {
    if (err && err.code === 1) return "No worries — permission wasn't given, just type it in below.";
    if (err && err.code === 2) return "Couldn't pin your location — just type it in below.";
    if (err && err.code === 3) return "That took too long — just type it in below.";
    return "Couldn't get your location — just type it in below.";
  }

  useGeoBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      geoStatus.textContent = "Geolocation isn't available here — just type it in below.";
      return;
    }
    useGeoBtn.disabled = true;
    useGeoBtn.textContent = '📍 Locating...';
    geoStatus.textContent = '';

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        coords = { lat, lon };
        placeSource = 'geolocation';
        try {
          const data = await reverseGeocodeLookup(lat, lon);
          const context = inferPlaceContext(data, coords);
          geoCity = cityFromGeocode(data);
          geoCountry = countryFromGeocode(data);

          if (context.isHome) {
            const profile = AteWithMeProfile.get();
            placeNameInput.value = (profile && profile.homeAddress) ? 'Home' : (placeNameFromGeocode(data) || 'Home');
            placeAddressInput.value = (profile && profile.homeAddress) || shortAddressFromGeocode(data);
            showAddressField();
            selectPlaceTypeChip('home');
            geoStatus.textContent = "📍 Looks like home — tagged accordingly.";
          } else {
            const name = placeNameFromGeocode(data);
            if (name) placeNameInput.value = name;
            placeAddressInput.value = shortAddressFromGeocode(data);
            showAddressField();

            if (context.placeType === 'restaurant') {
              selectPlaceTypeChip('restaurant');
              if (context.cuisine) inferredCuisine = context.cuisine;
              geoStatus.textContent = context.cuisine
                ? `📍 Looks like a restaurant — cuisine and place type filled in for you.`
                : '📍 Looks like a restaurant — place type filled in for you.';
            } else {
              geoStatus.textContent = '📍 Location added — feel free to edit it.';
            }
          }
        } catch (e) {
          placeAddressInput.value = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
          showAddressField();
          geoStatus.textContent = "📍 Got your coordinates, but couldn't look up the address — tweak it below.";
        }
        if (placeNameInput.value.trim()) showPlaceTypeSection();
        updateContinueState();
        scheduleSave();
        schedulePlaceHistoryLookup();
        resetGeoButton();
        await populatePlaceSuggestions();
      },
      (err) => {
        geoStatus.textContent = geoErrorMessage(err);
        resetGeoButton();
      },
      { timeout: 10000, maximumAge: 60000 }
    );
  });

  async function restoreFromStorage() {
    const existing = await AteWithMeStorage.getEntry(entryId);
    if (!existing) return;
    cachedEntry = existing;
    createdAt = existing.createdAt;

    if (existing.placeName) {
      placeNameInput.value = existing.placeName;
      showPlaceTypeSection();
      await lookupPlaceHistory(existing.placeName);
    }
    if (existing.placeAddress) {
      placeAddressInput.value = existing.placeAddress;
      showAddressField();
    }
    if (existing.placeSource) placeSource = existing.placeSource;
    if (existing.coords) coords = existing.coords;

    if (existing.placeType) {
      const known = Array.from(placeTypeChips).some((c) => c.dataset.value === existing.placeType);
      if (known) {
        selectPlaceTypeChip(existing.placeType);
      } else {
        selectPlaceTypeChip('other');
        placeTypeOtherInput.value = existing.placeType;
      }
    }

    updateContinueState();
  }

  function resolveEntryId() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    if (!id) {
      window.location.href = 'entry.html';
      return null;
    }
    return id;
  }

  const NEARBY_RADIUS_METERS = 250 * 1000; // ~250km — roughly "this state and its neighbors"

  function suggestionReferencePoint() {
    if (coords) return coords; // freshest signal: geolocation fetched earlier this visit
    const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
    return (profile && profile.homeCoords) || null;
  }

  // Only entries saved via "Use My Current Location" carry coords, so this
  // is necessarily partial — placeNames typed by hand have no known location.
  async function mostRecentCoordsByPlace() {
    const map = {};
    const entries = await AteWithMeStorage.listEntries();
    entries.forEach((e) => {
      if (e.placeName && e.coords && (!map[e.placeName] || e.updatedAt > map[e.placeName].updatedAt)) {
        map[e.placeName] = { lat: e.coords.lat, lon: e.coords.lon, updatedAt: e.updatedAt };
      }
    });
    return map;
  }

  async function populatePlaceSuggestions() {
    const counts = {};
    const lastSeen = {};
    const allEntries = await AteWithMeStorage.listEntries();
    allEntries.forEach((e) => {
      if (!e.placeName) return;
      counts[e.placeName] = (counts[e.placeName] || 0) + 1;
      if (!lastSeen[e.placeName] || e.updatedAt > lastSeen[e.placeName]) {
        lastSeen[e.placeName] = e.updatedAt;
      }
    });

    const byFrequency = (a, b) => (counts[b] - counts[a]) || (lastSeen[b] || '').localeCompare(lastSeen[a] || '');
    const ref = suggestionReferencePoint();
    let names;

    if (ref) {
      const coordsByPlace = await mostRecentCoordsByPlace();
      const nearby = [];
      const unknownDistance = [];
      Object.keys(counts).forEach((name) => {
        const placeCoords = coordsByPlace[name];
        if (placeCoords) {
          const dist = distanceMeters(ref.lat, ref.lon, placeCoords.lat, placeCoords.lon);
          if (dist <= NEARBY_RADIUS_METERS) nearby.push({ name, dist });
          // farther than that isn't useful for quick typing here, so it's left out
        } else {
          unknownDistance.push(name);
        }
      });
      nearby.sort((a, b) => a.dist - b.dist);
      unknownDistance.sort(byFrequency);
      names = [...nearby.map((n) => n.name), ...unknownDistance];
    } else {
      // No home address saved and no location fetched yet this visit — can't
      // judge geography, so fall back to plain frequency/recency.
      names = Object.keys(counts).sort(byFrequency);
    }

    names = names.slice(0, 30);

    placeNameSuggestions.innerHTML = '';
    names.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      placeNameSuggestions.appendChild(opt);
    });
  }

  await populatePlaceSuggestions();

  entryId = resolveEntryId();
  if (entryId) {
    backBtn.href = `entry-when.html?id=${encodeURIComponent(entryId)}`;
    await restoreFromStorage();
  }

  continueBtn.addEventListener('click', async () => {
    continueBtn.disabled = true;
    const ok = await saveNow();
    if (!ok) { warnSaveFailed(continueBtn); return; }
    savedToast.classList.add('visible');
    setTimeout(() => {
      window.location.href = `entry-who.html?id=${encodeURIComponent(entryId)}`;
    }, 400);
  });

  document.getElementById('finish-later-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const ok = await saveNow();
    if (!ok) { warnSaveFailed(btn); return; }
    window.location.href = 'entries.html';
  });

});
