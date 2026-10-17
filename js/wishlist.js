// "Want to Try" — the list of somedays.
//
// The point of this list is not the name of the restaurant. It is WHO told
// you and WHY, because that is the part that decays: six months later
// "Thai Basil" means nothing, but "Priya said the crab curry is the best
// she's had" is still a reason to go. Both fields are optional, but the
// form asks for them plainly rather than hiding them behind "add details".
//
// Marking something as tried does not delete it. It creates a draft entry,
// links the two, and moves the item to "already tried" — so the list keeps
// the record that a recommendation actually paid off.
function escapeHtmlWish(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  // innerHTML alone leaves a literal quote mark untouched, which can break
  // out of an HTML attribute (title=/value=/data-*) wherever this text is
  // placed there rather than as plain content — so both quote styles are
  // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
  return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

document.addEventListener('atewithme:ready', async () => {
  const addToggle = document.getElementById('add-wish-toggle');
  const addWrap = document.getElementById('add-wish-wrap');
  const kindChips = document.querySelectorAll('#wish-kind-chips .chip');
  const titleLabel = document.getElementById('wish-title-label');
  const titleInput = document.getElementById('wish-title');
  const placeWrap = document.getElementById('wish-place-wrap');
  const placeInput = document.getElementById('wish-place');
  const cityInput = document.getElementById('wish-city');
  const byInput = document.getElementById('wish-by');
  const peopleList = document.getElementById('wish-people');
  const noteInput = document.getElementById('wish-note');
  const saveBtn = document.getElementById('wish-save-btn');
  const statusEl = document.getElementById('wish-status');
  const openListEl = document.getElementById('wish-open-list');
  const emptyEl = document.getElementById('wish-empty');
  const doneSection = document.getElementById('wish-done-section');
  const doneToggle = document.getElementById('wish-done-toggle');
  const doneCount = document.getElementById('wish-done-count');
  const doneListEl = document.getElementById('wish-done-list');

  let kind = 'place';
  let wishes = [];

  // The people you might credit: your family roster always, plus anyone in 8w/me whose name matches
  // what you are typing. The directory is never downloaded whole (the API would silently cut it at
  // 1,000 people), so the 8w/me names come from a search that starts at two letters. Free text still
  // works — this is a convenience, not a restriction.
  function fillPeopleSuggestions() {
    const profile = AteWithMeProfile.get();
    const familyNames = [];
    ((profile && profile.familyMembers) || []).forEach((m) => {
      const name = familyMemberDisplayName(m);
      if (name && !familyNames.includes(name)) familyNames.push(name);
    });
    const show = (extraNames) => {
      const names = new Set(familyNames);
      extraNames.forEach((n) => { if (n) names.add(n); });
      peopleList.innerHTML = Array.from(names)
        .map((n) => `<option value="${escapeHtmlWish(n)}"></option>`).join('');
    };
    show([]);

    // Nothing is requested under two letters, a short pause lets typing finish, and an answer to an
    // older search is ignored once a newer one has started.
    let timer = null;
    let round = 0;
    byInput.addEventListener('input', () => {
      clearTimeout(timer);
      const text = byInput.value.trim();
      const mine = ++round;
      if (Array.from(text).length < AteWithMeStorage.DIRECTORY_SEARCH_MIN_CHARS) { show([]); return; }
      timer = setTimeout(async () => {
        let found = [];
        try { found = await AteWithMeStorage.searchDirectory(text); } catch (e) { found = []; }
        if (mine !== round) return;
        show(found.map((p) => p.name));
      }, 250);
    });
  }

  function applyKind() {
    titleLabel.textContent = kind === 'dish' ? 'Which dish?' : 'Which place?';
    titleInput.placeholder = kind === 'dish'
      ? "e.g. Mum's mutton curry"
      : 'e.g. Thai Basil on Main St';
    placeWrap.style.display = kind === 'dish' ? 'block' : 'none';
  }

  kindChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      kind = chip.dataset.value;
      kindChips.forEach((c) => setChipSelected(c, c === chip));
      applyKind();
    });
  });

  addToggle.addEventListener('click', () => {
    const isOpen = addWrap.style.display !== 'none';
    addWrap.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) titleInput.focus();
  });

  doneToggle.addEventListener('click', () => {
    const isOpen = doneListEl.style.display !== 'none';
    doneListEl.style.display = isOpen ? 'none' : 'flex';
  });

  function wishCard(wish) {
    const kindLabel = wish.kind === 'dish' ? 'Dish' : 'Place';
    const bits = [];
    if (wish.kind === 'dish' && wish.placeName) bits.push(`At ${wish.placeName}`);
    if (wish.recommendedBy) bits.push(`From ${wish.recommendedBy}`);

    const actions = wish.status === 'open'
      ? `<button type="button" class="entry-icon-btn" title="I went — start an entry" aria-label="Log &quot;${escapeHtmlWish(wish.title)}&quot;" data-log="${escapeHtmlWish(wish.id)}">${AteWithMeIcons.svg('check')}</button>
         <button type="button" class="entry-icon-btn" title="Remove from the list" aria-label="Remove &quot;${escapeHtmlWish(wish.title)}&quot;" data-remove="${escapeHtmlWish(wish.id)}">${AteWithMeIcons.svg('trash')}</button>`
      : `<button type="button" class="entry-icon-btn" title="Put it back on the list" aria-label="Reopen &quot;${escapeHtmlWish(wish.title)}&quot;" data-reopen="${escapeHtmlWish(wish.id)}">${AteWithMeIcons.svg('repeat')}</button>`;

    const link = (wish.status === 'done' && wish.entryId)
      ? `<a class="link-pill" href="entry-view.html?id=${encodeURIComponent(wish.entryId)}">See the meal</a>`
      : '';

    return `
      <div class="entry-card">
        <div class="entry-card-main" style="padding: 16px 18px;">
          <h3>${escapeHtmlWish(wish.title)}</h3>
          <div class="entry-card-tags">
            <span class="entry-tag">${wish.kind === 'dish' ? AteWithMeIcons.svg('plate') : AteWithMeIcons.svg('pin')} ${kindLabel}</span>
            ${bits.map((b) => `<span class="entry-tag">${escapeHtmlWish(b)}</span>`).join('')}
          </div>
          ${wish.note ? `<p class="story-quote" style="margin: 10px 0 0;">${escapeHtmlWish(wish.note)}</p>` : ''}
          ${link ? `<div style="margin-top: 10px;">${link}</div>` : ''}
        </div>
        <div class="entry-card-actions">${actions}</div>
      </div>
    `;
  }

  function render() {
    const open = wishes.filter((w) => w.status === 'open');
    const done = wishes.filter((w) => w.status === 'done');

    openListEl.innerHTML = open.map(wishCard).join('');
    openListEl.style.display = open.length ? 'flex' : 'none';
    emptyEl.style.display = open.length ? 'none' : 'block';

    doneSection.style.display = done.length ? 'block' : 'none';
    doneCount.textContent = done.length ? `(${done.length})` : '';
    doneListEl.innerHTML = done.map(wishCard).join('');

    document.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wish = wishes.find((w) => w.id === btn.dataset.remove);
        if (!wish) return;
        if (!window.confirm(`Remove "${wish.title}" from the list?`)) return;
        btn.disabled = true;
        await AteWithMeStorage.deleteWish(wish.id);
        wishes = wishes.filter((w) => w.id !== wish.id);
        render();
      });
    });

    document.querySelectorAll('[data-log]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const wish = wishes.find((w) => w.id === btn.dataset.log);
        if (!wish) return;
        btn.disabled = true;
        const entryId = await AteWithMeStorage.logWish(wish);
        if (!entryId) {
          btn.disabled = false;
          statusEl.textContent = "⚠️ Couldn't start that entry — try again.";
          statusEl.classList.add('error');
          return;
        }
        if (typeof AteWithMeTrack !== 'undefined') {
          AteWithMeTrack.event('wish_logged', { kind: wish.kind });
        }
        window.location.href = `entry.html?id=${encodeURIComponent(entryId)}`;
      });
    });

    document.querySelectorAll('[data-reopen]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const ok = await AteWithMeStorage.reopenWish(btn.dataset.reopen);
        if (!ok) { btn.disabled = false; return; }
        wishes = await AteWithMeStorage.listWishes();
        render();
      });
    });
  }

  saveBtn.addEventListener('click', async () => {
    const title = titleInput.value.trim();
    if (!title) {
      statusEl.textContent = kind === 'dish' ? 'Give the dish a name first.' : 'Give the place a name first.';
      statusEl.classList.add('error');
      titleInput.focus();
      return;
    }
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = 'Adding...';
    statusEl.textContent = '';
    statusEl.classList.remove('error');

    const created = await AteWithMeStorage.createWish({
      kind,
      title,
      placeName: kind === 'dish' ? (placeInput.value.trim() || null) : null,
      city: cityInput.value.trim() || null,
      recommendedBy: byInput.value.trim() || null,
      note: noteInput.value.trim() || null,
    });

    saveBtn.disabled = false;
    saveBtn.textContent = label;

    if (!created) {
      statusEl.textContent = "⚠️ Couldn't save that. If this is the first time, run supabase/migrations/008_wishlist.sql in the Supabase SQL editor.";
      statusEl.classList.add('error');
      return;
    }

    if (typeof AteWithMeTrack !== 'undefined') {
      AteWithMeTrack.event('wish_added', { kind: created.kind });
    }
    wishes.unshift(created);
    titleInput.value = '';
    placeInput.value = '';
    cityInput.value = '';
    byInput.value = '';
    noteInput.value = '';
    titleInput.focus();
    render();
  });

  // Ideas are built from your meals, your list and your calendar — no AI
  // call, so this costs nothing and works with no network.
  async function renderIdeas() {
    if (typeof AteWithMeNudges === 'undefined') return;
    const myId = await AteWithMeStorage.getCurrentUserId();
    const [allEntries, trips] = await Promise.all([AteWithMeStorage.listEntries({ photos: 'none' }), AteWithMeStorage.listTrips()]);
    const entries = allEntries.filter((e) => e.ownerId === myId);
    const ideas = AteWithMeNudges.build(entries, wishes, AteWithMeProfile.get(), trips);
    AteWithMeNudges.render('wish-ideas', ideas, async (wish, btn) => {
      btn.disabled = true;
      const entryId = await AteWithMeStorage.logWish(wish);
      if (!entryId) { btn.disabled = false; return; }
      if (typeof AteWithMeTrack !== 'undefined') {
        AteWithMeTrack.event('wish_logged', { kind: wish.kind, via: 'idea' });
      }
      window.location.href = `entry.html?id=${encodeURIComponent(entryId)}`;
    });
  }

  applyKind();
  fillPeopleSuggestions();
  wishes = await AteWithMeStorage.listWishes();
  render();
  renderIdeas();
});
