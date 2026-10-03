document.addEventListener('atewithme:ready', async () => {
  const foodInput = document.getElementById('food-name');
  const mealSection = document.getElementById('section-meal-type');
  const cuisineSection = document.getElementById('section-cuisine');
  const mealChips = document.querySelectorAll('#meal-type-chips .chip');
  const cuisineChips = document.querySelectorAll('#cuisine-chips .chip');
  const cuisineOtherWrap = document.getElementById('cuisine-other-wrap');
  const cuisineOtherInput = document.getElementById('cuisine-other');
  const mealTypeHint = document.getElementById('meal-type-hint');
  const continueBtn = document.getElementById('continue-btn');
  const savedToast = document.getElementById('saved-toast');
  const autosaveHint = document.getElementById('autosave-hint');

  let menuLookup = null;
  let selectedMealType = null;
  let selectedCuisine = null;
  let mealTypeAutoPicked = false;
  let entryId = null;
  let createdAt = null;
  let cachedEntry = null;

  function debounce(fn, delay) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  function resolveEntryId() {
    const params = new URLSearchParams(window.location.search);
    let id = params.get('id');
    if (!id) {
      id = AteWithMeStorage.newId();
      params.set('id', id);
      window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
    }
    return id;
  }

  function guessMealType() {
    const hour = new Date().getHours();
    if (hour >= 4 && hour < 11) return 'breakfast';
    if (hour >= 11 && hour < 15) return 'lunch';
    if (hour >= 15 && hour < 18) return 'high-tea';
    if (hour >= 18 && hour < 22) return 'dinner';
    return 'supper';
  }

  function selectMealChip(value, isAuto) {
    selectedMealType = value;
    mealChips.forEach((chip) => {
      setChipSelected(chip, chip.dataset.value === value);
    });
    mealTypeHint.textContent = isAuto
      ? "We're guessing based on the time — tap another if that's not right."
      : '';
    updateContinueState();
  }

  function selectCuisineChip(value) {
    selectedCuisine = value;
    cuisineChips.forEach((c) => setChipSelected(c, c.dataset.value === value));
    if (value === 'other') {
      cuisineOtherWrap.style.display = 'block';
    } else {
      cuisineOtherWrap.style.display = 'none';
      cuisineOtherInput.value = '';
    }
  }

  function showMealSection() {
    mealSection.classList.add('visible');
  }

  function showCuisineSection() {
    cuisineSection.classList.add('visible');
  }

  mealChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      mealTypeAutoPicked = false;
      selectMealChip(chip.dataset.value, false);
      showCuisineSection();
      scheduleSave();
    });
  });

  cuisineChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      selectCuisineChip(chip.dataset.value);
      if (chip.dataset.value === 'other') cuisineOtherInput.focus();
      scheduleSave();
    });
  });

  cuisineOtherInput.addEventListener('input', () => scheduleSave());

  foodInput.addEventListener('input', () => {
    // Typing over a menu name makes it theirs again, so the entry should
    // stop claiming the restaurant wrote it.
    if (cachedEntry && cachedEntry.foodSource === 'menu' && foodInput.value.trim() !== cachedEntry.food) {
      cachedEntry = { ...cachedEntry, foodSource: null, menuUrl: null, menuDishDescription: null };
    }
    if (foodInput.value.trim().length > 0) {
      showMealSection();
      if (!selectedMealType) {
        mealTypeAutoPicked = true;
        selectMealChip(guessMealType(), true);
      }
      showCuisineSection();
    } else {
      mealSection.classList.remove('visible');
      cuisineSection.classList.remove('visible');
    }
    updateContinueState();
    scheduleSave();
  });

  function updateContinueState() {
    const ready = foodInput.value.trim().length > 0 && !!selectedMealType;
    continueBtn.disabled = !ready;
  }

  function buildEntry() {
    const existing = cachedEntry || {};
    const cuisine = selectedCuisine === 'other'
      ? cuisineOtherInput.value.trim()
      : selectedCuisine;
    const now = new Date().toISOString();
    return {
      ...existing,
      id: entryId,
      food: foodInput.value.trim(),
      mealType: selectedMealType,
      mealTypeAutoPicked,
      cuisine: cuisine || null,
      foodSource: existing.foodSource || null,
      menuUrl: existing.menuUrl || null,
      menuDishDescription: existing.menuDishDescription || null,
      status: 'draft',
      createdAt: createdAt || existing.createdAt || now,
      updatedAt: now,
    };
  }

  async function saveNow() {
    const hasContent = foodInput.value.trim() || selectedMealType || selectedCuisine;
    if (!hasContent) return true;
    const entry = buildEntry();
    if (!createdAt) createdAt = entry.createdAt;
    cachedEntry = entry;
    const ok = await AteWithMeStorage.saveEntry(entry);
    flashAutosaveBadge(autosaveHint, ok);
    return ok;
  }

  const scheduleSave = debounce(saveNow, 500);

  async function restoreFromStorage() {
    const existing = await AteWithMeStorage.getEntry(entryId);
    if (!existing) return;
    cachedEntry = existing;
    createdAt = existing.createdAt;
    if (existing.food) foodInput.value = existing.food;
    if (existing.food) showMealSection();
    if (existing.mealType) {
      selectMealChip(existing.mealType, !!existing.mealTypeAutoPicked);
      showCuisineSection();
    }
    if (existing.cuisine) {
      const known = Array.from(cuisineChips).some((c) => c.dataset.value === existing.cuisine);
      if (known) {
        selectCuisineChip(existing.cuisine);
      } else {
        selectCuisineChip('other');
        cuisineOtherInput.value = existing.cuisine;
      }
    }
    updateContinueState();
  }

  entryId = resolveEntryId();
  await restoreFromStorage();

  // Only useful once the entry knows where it was eaten — a menu needs a
  // restaurant. On a brand-new entry that comes later in the wizard, so the
  // button stays hidden until there is somewhere to look up.
  //
  // Description only here, deliberately: by this point a photo lives in
  // Storage behind a signed URL rather than in memory, and fetching it back
  // just to send it on is a lot of work for a small gain. Smart Entry, where
  // the photo IS still in memory, does the picture-matching version.
  menuLookup = AteWithMeMenuLookup.mount('menu-lookup', {
    getPlace: () => ({
      name: cachedEntry && cachedEntry.placeName,
      address: cachedEntry && cachedEntry.placeAddress,
      city: cachedEntry && cachedEntry.city,
    }),
    getDescription: () => [
      foodInput.value.trim(),
      cachedEntry && cachedEntry.reflection,
    ].filter(Boolean).join('. '),
    onPick: (dish, result) => {
      foodInput.value = dish.name;
      cachedEntry = {
        ...(cachedEntry || {}),
        foodSource: 'menu',
        menuUrl: result.menuUrl || null,
        menuDishDescription: dish.description || null,
      };
      showMealSection();
      if (!selectedMealType) {
        mealTypeAutoPicked = true;
        selectMealChip(guessMealType(), true);
      }
      showCuisineSection();
      updateContinueState();
      scheduleSave();
    },
  });

  continueBtn.addEventListener('click', async () => {
    continueBtn.disabled = true;
    const ok = await saveNow();
    if (!ok) { warnSaveFailed(continueBtn); return; }
    savedToast.classList.add('visible');
    setTimeout(() => {
      window.location.href = `entry-when.html?id=${encodeURIComponent(entryId)}`;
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
