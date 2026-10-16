// Command palette (⌘K / Ctrl+K, or the search button): search meals, people and
// places, or jump to anywhere in the app — from every page.
//
// Two things make this more than the box that already lives on My Entries.
// First it is present on every page, so a question that occurs to you while
// reading one meal doesn't cost a trip back to the list. Second, people and
// places are first-class results: clicking "Priya" shows every meal she was
// at, and clicking "Saffron" shows every meal eaten there — neither of which
// substring-matching a list of dish names can do.
//
// The index is built from entries, which are only fetched the first time
// someone actually types. A search box on every page must not mean a
// database round trip on every page.
const AteWithMeSearch = (() => {
  const MAX_PER_GROUP = 5;

  let entries = null;
  let loading = null;
  let panel = null;
  let input = null;
  let activeIndex = -1;
  let currentResults = [];

  function escapeHtmlSearch(str) {
    const div = document.createElement('div');
    div.textContent = (str === null || str === undefined) ? '' : String(str);
    // innerHTML alone leaves a literal quote mark untouched, which can break
    // out of an HTML attribute (title=/value=/data-*) wherever this text is
    // placed there rather than as plain content — so both quote styles are
    // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function ensureEntries() {
    if (entries) return Promise.resolve(entries);
    if (loading) return loading;
    loading = AteWithMeStorage.listEntries({ photos: 'none' })
      .then((rows) => { entries = rows; return entries; })
      .catch(() => { entries = []; return entries; });
    return loading;
  }

  // People come from three places, because a person can appear in an entry
  // three different ways: as a saved family member, as free text you typed
  // into "who were you with", or as whoever cooked it.
  function peopleIndex(rows) {
    const found = new Map();
    const add = (name) => {
      const clean = String(name || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      found.set(key, { label: found.has(key) ? found.get(key).label : clean, count: (found.get(key) || { count: 0 }).count + 1 });
    };
    rows.forEach((e) => {
      if (typeof resolveFamilyMemberNames === 'function') {
        resolveFamilyMemberNames(e.companionFamilyIds).forEach(add);
      }
      (e.companionNames || '').split(/[,&]| and /i).forEach(add);
      if (e.madeByName) add(e.madeByName);
    });
    const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
    ((profile && profile.familyMembers) || []).forEach((m) => {
      const name = familyMemberDisplayName(m);
      if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), { label: name, count: 0 });
    });
    return Array.from(found.values());
  }

  function placesIndex(rows) {
    const found = new Map();
    rows.forEach((e) => {
      const clean = String(e.placeName || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      const existing = found.get(key);
      found.set(key, { label: existing ? existing.label : clean, count: (existing ? existing.count : 0) + 1 });
    });
    return Array.from(found.values());
  }

  function mealText(entry) {
    return [entry.food, entry.placeName, entry.reflection, entry.ingredientsText,
      entry.madeByName, entry.companionNames].filter(Boolean).join(' ').toLowerCase();
  }

  function search(query) {
    const q = query.trim().toLowerCase();
    if (!q || !entries) return [];

    const meals = entries
      .filter((e) => mealText(e).includes(q))
      .slice(0, MAX_PER_GROUP)
      .map((e) => ({
        group: 'Meals',
        icon: 'plate',
        label: e.food || 'Untitled entry',
        sub: [e.placeName, e.ateOn ? formatDateLabel(e.ateOn) : null].filter(Boolean).join(' · '),
        href: e.status === 'complete'
          ? `entry-view.html?id=${encodeURIComponent(e.id)}`
          : `entry.html?id=${encodeURIComponent(e.id)}`,
      }));

    const people = peopleIndex(entries)
      .filter((p) => p.label.toLowerCase().includes(q))
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_PER_GROUP)
      .map((p) => ({
        group: 'People',
        icon: 'person',
        label: p.label,
        sub: p.count ? `${p.count} meal${p.count === 1 ? '' : 's'} together` : 'No meals logged together yet',
        href: `entries.html?person=${encodeURIComponent(p.label)}`,
      }));

    const places = placesIndex(entries)
      .filter((p) => p.label.toLowerCase().includes(q))
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_PER_GROUP)
      .map((p) => ({
        group: 'Places',
        icon: 'pin',
        label: p.label,
        sub: `${p.count} meal${p.count === 1 ? '' : 's'} here`,
        href: `entries.html?place=${encodeURIComponent(p.label)}`,
      }));

    return meals.concat(people, places);
  }

  // ---------- actions: things you can do, not things you've logged ----------
  const ACTIONS = [
    { label: 'New entry', sub: 'Log a meal', icon: 'plus', href: 'entry.html', words: 'add log create new meal' },
    { label: 'My entries', sub: 'Your journal', icon: 'book', href: 'entries.html', words: 'journal feed home' },
    { label: 'Stats', sub: 'Your food story in numbers', icon: 'chart', href: 'stats.html', words: 'statistics numbers story' },
    { label: 'Patterns', sub: 'When, what & where you eat', icon: 'grid', href: 'patterns.html', words: 'heat map charts' },
    { label: 'Rankings', sub: 'Hall of fame & favourites', icon: 'trophy', href: 'ranking.html', words: 'best top favourites' },
    { label: 'Trips', sub: 'Meals grouped by journey', icon: 'suitcase', href: 'trips.html', words: 'travel holiday' },
    { label: 'Want to try', sub: 'Places & dishes on your list', icon: 'bookmark', href: 'wishlist.html', words: 'wishlist saved' },
    { label: 'Where to eat', sub: 'Ideas from people you trust', icon: 'compass', href: 'recommend.html', words: 'recommend restaurants' },
    { label: 'Ask your journal', sub: 'Chat with everything you logged', icon: 'chat', href: 'ask.html', words: 'ai question chat' },
    { label: 'Your year', sub: 'A year in review', icon: 'calendar', href: 'year.html', words: 'wrapped review annual' },
    { label: 'Notifications', sub: 'Shares and nudges', icon: 'bell', href: 'notifications.html', words: 'alerts inbox' },
    { label: 'Profile & privacy', sub: 'Name, family, privacy switches', icon: 'person', href: 'profile.html', words: 'settings account delete pause' },
    { label: 'Switch theme', sub: 'Light or dark', icon: 'moon', run: () => { if (typeof AteWithMeTheme !== 'undefined') AteWithMeTheme.toggle(); }, words: 'dark light mode appearance' },
    { label: 'Sign out', sub: 'End this session', icon: 'exit', run: () => { const b = document.getElementById('nav-sign-out'); if (b) b.click(); }, words: 'logout log out' },
  ];

  // ---------- the dialog ----------
  let dialog = null;
  let list = null;
  let optionEls = [];

  function recentMeals() {
    return (entries || []).slice(0, 4).map((e) => ({
      group: 'Recent', icon: 'plate', label: e.food || 'Untitled entry',
      sub: [e.placeName, e.ateOn ? formatDateLabel(e.ateOn) : null].filter(Boolean).join(' · '),
      href: e.status === 'complete' ? `entry-view.html?id=${encodeURIComponent(e.id)}` : `entry.html?id=${encodeURIComponent(e.id)}`,
    }));
  }

  function actionResults(query) {
    const q = query.trim().toLowerCase();
    return ACTIONS
      .filter((a) => !q || `${a.label} ${a.sub} ${a.words || ''}`.toLowerCase().includes(q))
      .map((a) => ({ group: 'Go to', icon: a.icon, label: a.label, sub: a.sub, href: a.href, run: a.run }));
  }

  function resultsFor(query) {
    const q = query.trim();
    if (!q) return recentMeals().concat(actionResults('').slice(0, 9));
    return actionResults(q).slice(0, 5).concat(search(q));
  }

  function render(query) {
    currentResults = resultsFor(query);
    activeIndex = currentResults.length ? 0 : -1;

    if (!currentResults.length) {
      list.innerHTML = `<p class="palette-empty">Nothing matching “${escapeHtmlSearch(query)}”. Try a dish, a person or a place.</p>`;
      optionEls = [];
      return;
    }
    let html = '';
    let lastGroup = null;
    currentResults.forEach((r, i) => {
      if (r.group !== lastGroup) {
        html += `<div class="palette-group" role="presentation">${escapeHtmlSearch(r.group)}</div>`;
        lastGroup = r.group;
      }
      html += `
        <a class="palette-item" role="option" id="pal-opt-${i}" data-index="${i}" href="${r.href || '#'}" aria-selected="${i === 0}">
          <span class="tile-ico">${AteWithMeIcons.svg(r.icon)}</span>
          <span class="palette-text">
            <strong>${escapeHtmlSearch(r.label)}</strong>
            ${r.sub ? `<span>${escapeHtmlSearch(r.sub)}</span>` : ''}
          </span>
          <span class="palette-hint">${AteWithMeIcons.svg('chev-right')}</span>
        </a>`;
    });
    list.innerHTML = html;
    optionEls = Array.from(list.querySelectorAll('.palette-item'));
    input.setAttribute('aria-activedescendant', 'pal-opt-0');
  }

  function setActive(next) {
    if (!optionEls.length) return;
    activeIndex = (next + optionEls.length) % optionEls.length;
    optionEls.forEach((el, i) => el.setAttribute('aria-selected', String(i === activeIndex)));
    input.setAttribute('aria-activedescendant', optionEls[activeIndex].id);
    optionEls[activeIndex].scrollIntoView({ block: 'nearest' });
  }

  function choose(i) {
    const r = currentResults[i];
    if (!r) return;
    if (r.run) { dialog.close(); r.run(); return; }
    if (r.href) window.location.href = r.href;
  }

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'palette';
    dialog.id = 'palette';
    dialog.setAttribute('aria-label', 'Search and navigate');
    dialog.innerHTML = `
      <div class="palette-row">
        ${AteWithMeIcons.svg('search')}
        <input class="palette-input" id="palette-input" type="text" role="combobox" aria-expanded="true"
          aria-controls="palette-list" aria-autocomplete="list" autocomplete="off" spellcheck="false"
          placeholder="Search meals, people and places, or jump to…" aria-label="Search or jump to">
        <kbd>Esc</kbd>
      </div>
      <div class="palette-list" id="palette-list" role="listbox"></div>
      <div class="palette-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> to move</span>
        <span><kbd>↵</kbd> to open</span>
        <span><kbd>Esc</kbd> to close</span>
      </div>`;
    document.body.appendChild(dialog);
    input = dialog.querySelector('#palette-input');
    list = dialog.querySelector('#palette-list');

    let debounce = null;
    input.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => ensureEntries().then(() => render(input.value)), 90);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIndex + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIndex - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(activeIndex); }
    });
    list.addEventListener('click', (e) => {
      const el = e.target.closest('.palette-item');
      if (!el) return;
      const r = currentResults[Number(el.dataset.index)];
      if (r && r.run) { e.preventDefault(); dialog.close(); r.run(); }
    });
    list.addEventListener('pointermove', (e) => {
      const el = e.target.closest('.palette-item');
      if (el && Number(el.dataset.index) !== activeIndex) setActive(Number(el.dataset.index));
    });
    // click on the backdrop (outside the dialog box) dismisses it
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  }

  function open() {
    if (typeof AteWithMeStorage === 'undefined' || typeof formatDateLabel === 'undefined') return;
    if (!dialog) build();
    if (dialog.open) return;
    dialog.showModal();
    input.value = '';
    render('');                       // actions straight away
    ensureEntries().then(() => { if (dialog.open && !input.value) render(''); });   // then recents
    input.focus();
  }

  function toggle() { if (dialog && dialog.open) dialog.close(); else open(); }

  function attach() {
    // A page that doesn't load the storage layer can't search anything.
    if (typeof AteWithMeStorage === 'undefined' || typeof formatDateLabel === 'undefined') return;
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-palette]')) { e.preventDefault(); open(); }
    });
    document.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === 'k') { e.preventDefault(); toggle(); return; }
      const typing = /^(input|textarea|select)$/i.test((e.target.tagName || '')) || e.target.isContentEditable;
      if (k === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); open(); }
    });
  }

  document.addEventListener('atewithme:ready', attach);

  // stays available to other scripts (e.g. the Explore fallback)
  const api = { search, attach, open };
  window.AteWithMeSearch = api;
  return api;
})();
