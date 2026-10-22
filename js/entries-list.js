function relativeTime(isoString) {
  const diffMs = Date.now() - new Date(isoString).getTime();
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(isoString).toLocaleDateString();
}


// Drafts reopen in the one-screen capture editor, with everything already filled in.
function resumePageFor() {
  return 'entry.html';
}

const DEDUPE_DISMISSED_KEY = 'atewithme:dedupeDismissed';

function dedupeGroupKey(group) {
  return group.names.slice().sort().join('|');
}

function getDismissedDedupeKeys() {
  try {
    return new Set(JSON.parse(localStorage.getItem(DEDUPE_DISMISSED_KEY) || '[]'));
  } catch (e) {
    return new Set();
  }
}

function dismissDedupeGroup(key) {
  const dismissed = getDismissedDedupeKeys();
  dismissed.add(key);
  localStorage.setItem(DEDUPE_DISMISSED_KEY, JSON.stringify(Array.from(dismissed)));
}

function findOnThisDayEntries(entries) {
  const today = new Date();
  const matches = [];
  entries.forEach((e) => {
    if (e.status !== 'complete' || !e.ateOn) return;
    const d = parseDateInputValue(e.ateOn);
    if (d.getMonth() === today.getMonth() && d.getDate() === today.getDate() && d.getFullYear() < today.getFullYear()) {
      matches.push({ entry: e, yearsAgo: today.getFullYear() - d.getFullYear() });
    }
  });
  matches.sort((a, b) => b.yearsAgo - a.yearsAgo);
  return matches;
}

function renderOnThisDay(entries) {
  const container = document.getElementById('on-this-day');
  if (!container) return;

  const matches = findOnThisDayEntries(entries);
  if (matches.length === 0) {
    container.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  container.style.display = 'flex';
  container.innerHTML = matches.map(({ entry, yearsAgo }) => {
    const photo = entry.photos && entry.photos[0];
    const photoLink = photo && (photo.thumbUrl || photo.url);   // a photo with no link (its file is gone) is drawn like no photo, not as an empty box
    const thumbHtml = photoLink
      ? `<img class="on-this-day-photo" src="${escapeHtml(photoLink)}" alt="">`
      : `<div class="on-this-day-photo-placeholder" aria-hidden="true">${AteWithMeIcons.svg('camera')}</div>`;
    const metaBits = [entry.placeName, ratingStarsLabel(entry.rating)].filter(Boolean).join(' · ');
    return `
      <a href="entry-view.html?id=${encodeURIComponent(entry.id)}" class="on-this-day-card">
        ${thumbHtml}
        <div class="on-this-day-info">
          <span class="on-this-day-label">📅 ${yearsAgo} year${yearsAgo === 1 ? '' : 's'} ago today</span>
          <strong>${escapeHtml(entry.food || 'Untitled entry')}</strong>
          ${metaBits ? `<span class="on-this-day-meta">${escapeHtml(metaBits)}</span>` : ''}
        </div>
      </a>
    `;
  }).join('');
}

function renderDedupeBanner(entries) {
  const banner = document.getElementById('dedupe-banner');
  if (!banner) return;

  const placeNames = entries.map((e) => e.placeName).filter(Boolean);
  const groups = findLikelyDuplicatePlaceNames(placeNames);
  const dismissed = getDismissedDedupeKeys();
  const activeGroups = groups.filter((g) => !dismissed.has(dedupeGroupKey(g)));

  if (activeGroups.length === 0) {
    banner.style.display = 'none';
    return;
  }

  banner.style.display = 'flex';
  banner.innerHTML = `
    <span>We found ${activeGroups.length} place name${activeGroups.length === 1 ? '' : 's'} that might be the same restaurant.</span>
    <div class="dedupe-banner-actions">
      <a href="dedupe.html" class="link-pill">Review →</a>
      <button type="button" class="dedupe-banner-dismiss" id="dedupe-banner-dismiss" aria-label="Dismiss">✕</button>
    </div>
  `;

  document.getElementById('dedupe-banner-dismiss').addEventListener('click', () => {
    activeGroups.forEach((g) => dismissDedupeGroup(dedupeGroupKey(g)));
    banner.style.display = 'none';
  });
}

const PEOPLE_DEDUPE_DISMISSED_KEY = 'atewithme:peopleDedupeDismissed';

function getDismissedPeopleDedupeKeys() {
  try {
    return new Set(JSON.parse(localStorage.getItem(PEOPLE_DEDUPE_DISMISSED_KEY) || '[]'));
  } catch (e) {
    return new Set();
  }
}

function dismissPeopleDedupeGroup(key) {
  const dismissed = getDismissedPeopleDedupeKeys();
  dismissed.add(key);
  localStorage.setItem(PEOPLE_DEDUPE_DISMISSED_KEY, JSON.stringify(Array.from(dismissed)));
}

// Same free, instant pattern as renderDedupeBanner, run against the names
// typed into entry.companionNames instead of place names — "Dave" and
// "David" for the same person fragment search and stats just as quietly as
// two spellings of the same restaurant.
function renderPeopleDedupeBanner(entries) {
  const banner = document.getElementById('people-dedupe-banner');
  if (!banner) return;

  const names = entries.flatMap((e) => splitCompanionNames(e.companionNames));
  const groups = findLikelyDuplicateCompanionNames(names);
  const dismissed = getDismissedPeopleDedupeKeys();
  const activeGroups = groups.filter((g) => !dismissed.has(dedupeGroupKey(g)));

  if (activeGroups.length === 0) {
    banner.style.display = 'none';
    return;
  }

  banner.style.display = 'flex';
  banner.innerHTML = `
    <span>We found ${activeGroups.length} name${activeGroups.length === 1 ? '' : 's'} that might be the same person.</span>
    <div class="dedupe-banner-actions">
      <a href="dedupe.html#people" class="link-pill">Review →</a>
      <button type="button" class="dedupe-banner-dismiss" id="people-dedupe-banner-dismiss" aria-label="Dismiss">✕</button>
    </div>
  `;

  document.getElementById('people-dedupe-banner-dismiss').addEventListener('click', () => {
    activeGroups.forEach((g) => dismissPeopleDedupeGroup(dedupeGroupKey(g)));
    banner.style.display = 'none';
  });
}

document.addEventListener('atewithme:ready', async () => {
  const listEl = document.getElementById('entries-list');
  const emptyEl = document.getElementById('empty-state');
  const noResultsEl = document.getElementById('no-results-state');
  const searchInput = document.getElementById('search-input');
  const statusChips = document.querySelectorAll('#status-filter-chips .chip');
  const exportBtn = document.getElementById('export-btn');
  const importBtn = document.getElementById('import-btn');
  const importFileInput = document.getElementById('import-file-input');
  const importExportStatus = document.getElementById('import-export-status');
  const undoToast = document.getElementById('undo-toast');
  const undoToastText = document.getElementById('undo-toast-text');
  const undoToastBtn = document.getElementById('undo-toast-btn');
  const smartSearchBtn = document.getElementById('smart-search-btn');
  const smartSearchStatus = document.getElementById('smart-search-status');
  const surpriseMeBtn = document.getElementById('surprise-me-btn');

  // A different kind of "open it" than every other entry point on this page
  // — no search, no filter, no picking. Distinct from On This Day (a date
  // match): this is any past entry, any day, the point being to remember
  // something you weren't already looking for.
  if (surpriseMeBtn) {
    surpriseMeBtn.addEventListener('click', () => {
      const candidates = allEntriesCache.filter((e) => e.status === 'complete');
      if (candidates.length === 0) return;
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      window.location.href = `entry-view.html?id=${encodeURIComponent(pick.id)}`;
    });
  }
  const smartSearchActiveNote = document.getElementById('smart-search-active-note');

  let statusFilter = 'all';
  // Set from the URL when you arrive here by clicking a person or a place in
  // the header search. Kept separate from the text search so clearing one
  // doesn't silently clear the other.
  const urlParams = new URLSearchParams(window.location.search);
  const personFilter = urlParams.get('person');
  const placeFilter = urlParams.get('place');
  const dateFilter = urlParams.get('date');
  const cityFilter = urlParams.get('city');
  const countryFilter = urlParams.get('country');
  const occasionFilter = urlParams.get('occasion');
  const monthFilter = urlParams.get('month');
  if (urlParams.get('q')) searchInput.value = urlParams.get('q');
  // 20 to a page: the list is as long as your journal, and nobody should have to
  // scroll a year of meals to reach an old one. The page lives in the URL so a
  // refresh, or Back from an entry, lands where you were.
  const PAGE_SIZE = 20;
  const pagerEl = document.getElementById('entries-pager');
  let page = Math.max(1, parseInt(urlParams.get('page'), 10) || 1);
  let lastFilterSig = null;
  let hiddenIds = new Set();
  let pendingDelete = null;
  let smartSearchIds = null;
  let smartSearchForQuery = null;
  // Fetched once (and refreshed only after an actual data change) so
  // search/filter typing re-filters locally instead of hitting Supabase
  // on every keystroke.
  let allEntriesCache = [];
  let myId = null;
  let directoryById = new Map();

  async function refreshEntriesCache() {
    if (!myId) myId = await AteWithMeStorage.getCurrentUserId();
    // Any entry on this page can be shown with its cover (filters, paging, "on this day"),
    // so each gets its first photo's link up front; the rest of its media is not needed here.
    allEntriesCache = await AteWithMeStorage.listEntries({ photos: 'cover' });
    // "Shared by ..." needs a name only for the people whose entries are in the list.
    const ownerIds = allEntriesCache.map((e) => e.ownerId).filter((id) => id && id !== myId && !directoryById.has(id));
    if (ownerIds.length) {
      const people = await AteWithMeStorage.getDirectoryEntries(ownerIds);
      people.forEach((p) => directoryById.set(p.id, p.name || 'Unnamed'));
    }
    renderOnThisDay(allEntriesCache);
    renderDedupeBanner(allEntriesCache);
    renderPeopleDedupeBanner(allEntriesCache);

    // Streaks and occasion reminders are about YOUR own logging, so entries
    // someone else shared with you are deliberately left out of both.
    const myEntries = allEntriesCache.filter((e) => e.ownerId === myId);
    if (typeof AteWithMeStreak !== 'undefined') {
      AteWithMeStreak.render(
        'streak-strip',
        myEntries.filter((e) => e.status === 'complete').map((e) => e.ateOn)
      );
    }
    if (typeof AteWithMeOccasions !== 'undefined') {
      AteWithMeOccasions.render('occasions', AteWithMeProfile.get(), myEntries);
    }
    if (typeof AteWithMeYear !== 'undefined') {
      AteWithMeYear.renderBanner('year-banner', allEntriesCache, myId);
    }
    if (typeof checkForCrossUserDuplicates === 'function') {
      checkForCrossUserDuplicates(allEntriesCache).catch(() => {});
    }
    // "N new connections in your graph". Fire and forget: the list is already on screen.
    if (typeof AteWithMeGraphNudge !== 'undefined') {
      AteWithMeGraphNudge.render('graph-nudge', allEntriesCache, myId).catch(() => {});
    }
  }

  // A person can be attached to a meal three ways — as a saved family member,
  // as free text in "who were you with", or as whoever cooked it — so all
  // three have to be checked or the filter quietly loses meals.
  function entryInvolvesPerson(entry, name) {
    const needle = name.trim().toLowerCase();
    if (!needle) return true;
    const names = [];
    if (typeof resolveFamilyMemberNames === 'function') {
      resolveFamilyMemberNames(entry.companionFamilyIds).forEach((n) => names.push(n));
    }
    (entry.companionNames || '').split(/[,&]| and /i).forEach((n) => names.push(n));
    if (entry.madeByName) names.push(entry.madeByName);
    return names.some((n) => String(n).trim().toLowerCase() === needle);
  }

  // Older entries have no city column; fall back to the saved address the same
  // way the patterns page does, so a link from there finds the same meals.
  function entryCity(entry) {
    if (entry.city) return entry.city;
    if (typeof cityFromSavedAddress === 'function') return cityFromSavedAddress(entry.placeAddress);
    return null;
  }

  function renderActiveFilter() {
    const el = document.getElementById('active-filter');
    if (!el) return;
    let active = null;
    if (personFilter) active = { icon: 'person', label: `Meals with ${personFilter}` };
    else if (placeFilter) active = { icon: 'pin', label: `Meals at ${placeFilter}` };
    else if (dateFilter) active = { icon: 'calendar', label: formatDateLabel(dateFilter) };
    else if (monthFilter) {
      const d = parseDateInputValue(`${monthFilter}-01`);
      active = { icon: 'calendar', label: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) };
    }
    else if (cityFilter) active = { icon: 'pin', label: `Meals in ${cityFilter}` };
    else if (countryFilter) active = { icon: 'pin', label: `Meals in ${countryFilter}` };
    else if (occasionFilter) {
      const label = (typeof reasonLabel === 'function' ? reasonLabel(occasionFilter) : occasionFilter) || occasionFilter;
      active = { icon: 'star', label: `Meals for ${label.replace(/^[^ ]+ /, '')}` };
    }
    if (!active) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'flex';
    el.innerHTML = `
      <span class="active-filter-label">${AteWithMeIcons.svg(active.icon)} ${escapeHtml(active.label)}</span>
      <a class="link-pill" href="entries.html">Clear</a>
    `;
  }

  function searchableText(entry) {
    return [
      entry.food, entry.placeName, entry.ingredientsText,
      entry.reflection, entry.madeByName, entry.companionNames,
    ].filter(Boolean).join(' ').toLowerCase();
  }

  function matchesFilters(entry, query) {
    if (hiddenIds.has(entry.id)) return false;
    if (statusFilter === 'complete' && entry.status !== 'complete') return false;
    if (statusFilter === 'draft' && entry.status === 'complete') return false;
    if (personFilter && !entryInvolvesPerson(entry, personFilter)) return false;
    if (placeFilter && String(entry.placeName || '').trim().toLowerCase() !== placeFilter.trim().toLowerCase()) return false;
    if (dateFilter && entry.ateOn !== dateFilter) return false;
    if (monthFilter && String(entry.ateOn || '').slice(0, 7) !== monthFilter) return false;
    if (cityFilter && String(entryCity(entry) || '').trim().toLowerCase() !== cityFilter.trim().toLowerCase()) return false;
    if (countryFilter && String(entry.country || '').trim().toLowerCase() !== countryFilter.trim().toLowerCase()) return false;
    if (occasionFilter && entry.reason !== occasionFilter) return false;
    if (query) {
      const substringMatch = searchableText(entry).includes(query);
      const smartMatch = !!(smartSearchIds && smartSearchForQuery === query && smartSearchIds.has(entry.id));
      if (!substringMatch && !smartMatch) return false;
    }
    return true;
  }

  function render() {
    const allEntries = allEntriesCache;
    const query = searchInput.value.trim().toLowerCase();
    const entries = allEntries.filter((e) => matchesFilters(e, query));

    listEl.innerHTML = '';
    pagerEl.hidden = true;

    // A new search or filter starts over at page 1; deleting or undoing keeps your place.
    const sig = [query, statusFilter, smartSearchIds ? `smart:${smartSearchForQuery}` : ''].join('|');
    if (lastFilterSig !== null && sig !== lastFilterSig) page = 1;
    lastFilterSig = sig;
    const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    page = Math.min(Math.max(1, page), pages);
    const pageEntries = entries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    const smartActive = !!(smartSearchIds && smartSearchForQuery === query && query);
    smartSearchActiveNote.style.display = smartActive && entries.length > 0 ? 'block' : 'none';
    if (smartActive && entries.length > 0) {
      smartSearchActiveNote.textContent = `✨ Showing smart search results for "${searchInput.value.trim()}"`;
    }

    if (allEntries.length === 0) {
      listEl.style.display = 'none';
      emptyEl.style.display = 'block';
      noResultsEl.style.display = 'none';
      return;
    }

    emptyEl.style.display = 'none';

    if (entries.length === 0) {
      listEl.style.display = 'none';
      noResultsEl.style.display = 'block';
      return;
    }

    listEl.style.display = 'flex';
    noResultsEl.style.display = 'none';

    pageEntries.forEach((entry) => {
      const wrap = document.createElement('article');
      const title = entry.food || 'Untitled entry';
      const isComplete = entry.status === 'complete';
      const isOwner = entry.ownerId === myId;
      wrap.className = `entry-card${isComplete ? '' : ' is-draft'}`;
      wrap.dataset.entryId = entry.id;
      wrap.dataset.owner = isOwner ? '1' : '0';
      wrap.dataset.complete = isComplete ? '1' : '0';

      const whenLabel = dateTimeSummaryLabel(entry);
      const placeLabel = placeSummaryLabel(entry);
      const companionLabel = companionSummaryLabel(entry);
      const mealLabel = mealTypeLabel(entry.mealType);
      const cuisLabel = cuisineLabel(entry.cuisine);
      const reasonLabelText = reasonSummaryLabel(entry);
      const stars = ratingStarsLabel(entry.rating);
      const sharedBy = isOwner ? '' : `Shared by ${directoryById.get(entry.ownerId) || 'someone'}`;
      const linkPage = isComplete ? 'entry-view.html' : resumePageFor(entry);

      // The line under the title: where, and with whom — never a wall of chips.
      const whereBits = [placeLabel, companionLabel].filter(Boolean);

      // Chips: the few that say the most. Everything else is a quiet "+N".
      const chips = [];
      if (stars) chips.push(`<span class="entry-rating" aria-label="Rated ${escapeHtml(entry.rating)} out of 5">${escapeHtml(stars)}</span>`);
      if (mealLabel) chips.push(`<span class="entry-tag">${escapeHtml(mealLabel)}</span>`);
      if (cuisLabel) chips.push(`<span class="entry-tag">${escapeHtml(cuisLabel)}</span>`);
      if (reasonLabelText) chips.push(`<span class="entry-tag">${escapeHtml(reasonLabelText)}</span>`);
      if (sharedBy) chips.push(`<span class="entry-tag shared-by-badge">${AteWithMeIcons.svg('people')} ${escapeHtml(sharedBy)}</span>`);
      const extras = [
        makerSummaryLabel(entry), ingredientsSummaryLabel(entry), likedQualitiesSummaryLabel(entry),
        rankLabel(entry.personalRank), mediaSummaryLabel(entry),
      ].filter(Boolean).length;
      if (extras) chips.push(`<span class="entry-more">+${extras} more</span>`);
      if (!isComplete) chips.push(`<span class="entry-continue">Continue →</span>`);

      // Photo if there is one; otherwise a plain "No Photo" placeholder, tinted by what it
      // was. Always the same wording and icon here — a guessed cuisine emoji used to show
      // instead, which looked different from entry to entry and from the trip page's own
      // "Add a photo" tile; both now read the same way everywhere an entry has no photo.
      const photo = entry.photos && entry.photos[0] && (entry.photos[0].thumbUrl || entry.photos[0].url);
      // Appetising hues only: reds, oranges, golds, greens — picked by what it was.
      const HUES = [6, 16, 26, 36, 46, 58, 92, 128, 350];
      let hueIndex = 7;
      const hueSeed = String(entry.cuisine || entry.food || 'x');
      for (let i = 0; i < hueSeed.length; i++) hueIndex = (hueIndex * 31 + hueSeed.charCodeAt(i)) % 9973;
      const hue = HUES[hueIndex % HUES.length];
      const photoCount = (entry.photos || []).length;
      const media = photo
        ? `<img src="${escapeHtml(photo)}" alt="" loading="lazy" decoding="async">${photoCount > 1 ? `<span class="entry-photo-count">${photoCount}</span>` : ''}`
        : `<div class="entry-plate">${AteWithMeIcons.svg('camera')}<span>No Photo</span></div>`;

      wrap.innerHTML = `
        <a class="entry-card-link" href="${linkPage}?id=${encodeURIComponent(entry.id)}">
          <div class="entry-media" style="--h: ${hue}">${media}</div>
          <div class="entry-card-main">
            <div class="entry-card-top">
              <span class="entry-when">${escapeHtml(whenLabel || relativeTime(entry.updatedAt))}</span>
              ${isComplete ? '' : '<span class="entry-status">draft</span>'}
            </div>
            <h3>${escapeHtml(title)}</h3>
            ${whereBits.length ? `<p class="entry-where">${escapeHtml(whereBits.join(' · '))}</p>` : ''}
            ${chips.length ? `<div class="entry-card-tags">${chips.join('')}</div>` : ''}
          </div>
        </a>
        <div class="entry-card-actions">
          ${isComplete ? `<button type="button" class="entry-icon-btn" title="Log this again" aria-label="Log &quot;${escapeHtml(title)}&quot; again" data-again="${escapeHtml(entry.id)}">${AteWithMeIcons.svg('repeat')}</button>` : ''}
          ${isOwner ? `<button type="button" class="entry-icon-btn danger" title="Delete this entry" aria-label="Delete &quot;${escapeHtml(title)}&quot;" data-id="${escapeHtml(entry.id)}">${AteWithMeIcons.svg('trash')}</button>` : ''}
        </div>
      `;

      listEl.appendChild(wrap);
    });

    listEl.querySelectorAll('[data-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const title = btn.closest('.entry-card').querySelector('h3').textContent;
        const ok = window.confirm(`Delete "${title}"? You'll have a few seconds to undo.`);
        if (!ok) return;
        startPendingDelete(btn.dataset.id, title);
      });
    });

    listEl.querySelectorAll('[data-again]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const source = await AteWithMeStorage.getEntry(btn.dataset.again);
        if (!source) return;
        const newId = await AteWithMeStorage.duplicateForLogAgain(source);
        window.location.href = `entry.html?id=${encodeURIComponent(newId)}`;
      });
    });

    renderPager(entries.length, pages);
    syncPageUrl();
    if (typeof AteWithMeReactions !== 'undefined') AteWithMeReactions.decorateFeed(listEl);
  }

  // 1 … 4 5 6 … 12: always the first, the last, and the pages around this one.
  function pageWindow(current, total) {
    const keep = [...new Set([1, total, current - 1, current, current + 1])]
      .filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
    const out = [];
    keep.forEach((n, i) => { if (i && n - keep[i - 1] > 1) out.push('…'); out.push(n); });
    return out;
  }

  function renderPager(total, pages) {
    if (pages <= 1) { pagerEl.hidden = true; pagerEl.innerHTML = ''; return; }
    const from = (page - 1) * PAGE_SIZE + 1;
    const to = Math.min(total, page * PAGE_SIZE);
    const nums = pageWindow(page, pages).map((n) => (n === '…'
      ? '<span class="pager-gap" aria-hidden="true">…</span>'
      : `<button type="button" class="pager-num" data-page="${n}" aria-label="Page ${n}"${n === page ? ' aria-current="page"' : ''}>${n}</button>`)).join('');
    pagerEl.innerHTML = `
      <p class="pager-info" aria-live="polite">Showing ${from === to ? from : `${from}–${to}`} of ${total}</p>
      <div class="pager-controls">
        <button type="button" class="pager-btn" data-page="${page - 1}"${page === 1 ? ' disabled' : ''}>‹ Prev</button>
        ${nums}
        <button type="button" class="pager-btn" data-page="${page + 1}"${page === pages ? ' disabled' : ''}>Next ›</button>
      </div>`;
    pagerEl.hidden = false;
  }

  function syncPageUrl() {
    const u = new URL(window.location.href);
    if (page > 1) u.searchParams.set('page', String(page)); else u.searchParams.delete('page');
    if (u.toString() !== window.location.href) window.history.replaceState({}, '', u.toString());
  }

  if (typeof AteWithMeReactions !== 'undefined') AteWithMeReactions.attachFeed(listEl);

  pagerEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    page = Number(b.dataset.page);
    render();
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    listEl.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  });

  // A way back up once you have scrolled a while.
  const toTop = document.getElementById('to-top');
  if (toTop) {
    const sync = () => { toTop.hidden = window.scrollY < 900; };
    window.addEventListener('scroll', sync, { passive: true });
    sync();
    toTop.addEventListener('click', () => {
      const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
    });
  }

  function startPendingDelete(id, title) {
    if (pendingDelete) finalizePendingDelete();
    hiddenIds.add(id);
    render();
    undoToastText.textContent = `"${title}" deleted.`;
    undoToast.classList.add('visible');
    pendingDelete = {
      id,
      timer: setTimeout(async () => {
        await AteWithMeStorage.deleteEntry(id);
        allEntriesCache = allEntriesCache.filter((e) => e.id !== id);
        hiddenIds.delete(id);
        pendingDelete = null;
        undoToast.classList.remove('visible');
      }, 6000),
    };
  }

  function finalizePendingDelete() {
    if (!pendingDelete) return;
    clearTimeout(pendingDelete.timer);
    AteWithMeStorage.deleteEntry(pendingDelete.id);
    allEntriesCache = allEntriesCache.filter((e) => e.id !== pendingDelete.id);
    hiddenIds.delete(pendingDelete.id);
    pendingDelete = null;
  }

  undoToastBtn.addEventListener('click', () => {
    if (!pendingDelete) return;
    clearTimeout(pendingDelete.timer);
    hiddenIds.delete(pendingDelete.id);
    pendingDelete = null;
    undoToast.classList.remove('visible');
    render();
  });

  searchInput.addEventListener('input', () => {
    smartSearchIds = null;
    smartSearchForQuery = null;
    smartSearchStatus.textContent = '';
    smartSearchStatus.classList.remove('error');
    render();
  });

  smartSearchBtn.addEventListener('click', async () => {
    const query = searchInput.value.trim();
    if (!query) return;

    smartSearchBtn.disabled = true;
    smartSearchBtn.textContent = '✨ Thinking...';
    smartSearchStatus.textContent = '';
    smartSearchStatus.classList.remove('error');

    try {
      const compact = allEntriesCache.map((e) => ({
        id: e.id,
        food: e.food,
        cuisine: e.cuisine,
        mealType: e.mealType,
        placeName: e.placeName,
        placeType: e.placeType,
        madeBy: e.madeBy,
        reason: e.reason,
        ingredients: e.ingredientsText,
        likedQualities: e.likedQualities,
        reflection: e.reflection,
        companions: companionSummaryLabel(e) || null,
      }));
      const ids = await AteWithMeAI.semanticSearchEntries(query, compact);
      smartSearchIds = new Set(ids);
      smartSearchForQuery = query.toLowerCase();
      if (ids.length === 0) {
        smartSearchStatus.textContent = 'No smart matches either — try rephrasing your search.';
      } else {
        render();
      }
    } catch (err) {
      smartSearchStatus.textContent = AteWithMeAI.friendlyErrorMessage(err);
      smartSearchStatus.classList.add('error');
    } finally {
      smartSearchBtn.disabled = false;
      smartSearchBtn.textContent = '✨ Try Smart Search';
    }
  });

  statusChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      statusFilter = chip.dataset.value;
      statusChips.forEach((c) => setChipSelected(c, c === chip));
      render();
    });
  });

  exportBtn.addEventListener('click', async () => {
    const json = await AteWithMeStorage.exportAllAsJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `atewithme-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    importExportStatus.textContent = '✅ Your backup downloaded.';
    importExportStatus.classList.remove('error');
  });

  importBtn.addEventListener('click', () => importFileInput.click());

  importFileInput.addEventListener('change', () => {
    const file = importFileInput.files[0];
    importFileInput.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      importExportStatus.textContent = '⚠️ That file is too big to import (the limit is 25 MB).';
      importExportStatus.classList.add('error');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const ok = window.confirm(
        'Import entries from this file? New ones will be added, and any with matching IDs will be updated.'
      );
      if (!ok) return;
      importExportStatus.textContent = '⏳ Importing...';
      importExportStatus.classList.remove('error');
      const result = await AteWithMeStorage.importFromJson(reader.result, 'merge');
      if (result.ok) {
        if (result.stoppedByLimit) {
          importExportStatus.textContent = `⏸ Imported ${result.count} of ${result.total}. You've reached the speed limit for saving entries. Wait a while, then import the same file again: what is already in is skipped.`;
          importExportStatus.classList.add('error');
        } else {
          importExportStatus.textContent = `✅ Imported ${result.count} entr${result.count === 1 ? 'y' : 'ies'}.${result.skipped ? ` ${result.skipped} item${result.skipped === 1 ? '' : 's'} in the file could not be used and ${result.skipped === 1 ? 'was' : 'were'} skipped.` : ''}`;
          importExportStatus.classList.remove('error');
        }
        await refreshEntriesCache();
        render();
      } else {
        importExportStatus.textContent = `⚠️ ${result.error}`;
        importExportStatus.classList.add('error');
      }
    };
    reader.readAsText(file);
  });

  // A greeting that knows the time of day and whose journal this is.
  (function greet() {
    const h = new Date().getHours();
    const part = h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Late night';
    const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
    const name = profile && profile.name ? profile.name.split(' ')[0] : '';
    const g = document.getElementById('feed-greeting');
    if (g) g.textContent = name ? `${part}, ${name}` : part;
  })();

  // The "More" menu opens under its button.
  const morePop = document.getElementById('more-pop');
  const moreBtn = document.getElementById('more-btn');
  if (morePop && moreBtn) {
    morePop.addEventListener('beforetoggle', (e) => {
      if (e.newState !== 'open') return;
      const r = moreBtn.getBoundingClientRect();
      morePop.style.top = `${Math.round(r.bottom + 8)}px`;
      morePop.style.left = `${Math.round(Math.min(r.left, window.innerWidth - 240))}px`;
    });
    morePop.addEventListener('click', (e) => {
      if (e.target.closest('button')) { try { morePop.hidePopover(); } catch (err) { /* older browsers */ } }
    });
  }

  renderActiveFilter();
  await refreshEntriesCache();
  render();

  // After the cards exist: how many meals, in the subtitle.
  const sub = document.getElementById('feed-sub');
  if (sub && allEntriesCache.length) {
    const mine = allEntriesCache.filter((e) => e.ownerId === myId && e.status === 'complete').length;
    if (mine) sub.textContent = `${mine} meal${mine === 1 ? '' : 's'} remembered. Pick one up, or log something new.`;
  }

  // Quietly give your older photos their small copy (your own entries only, a few per visit, a few
  // seconds after the page is up, when the browser is idle). Nothing on screen changes.
  if (typeof AteWithMeStorage.backfillThumbnails === 'function') {
    const whenIdle = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 10000 }) : (fn) => setTimeout(fn, 0);
    setTimeout(() => whenIdle(() => { AteWithMeStorage.backfillThumbnails(allEntriesCache); }), 5000);
  }
});
