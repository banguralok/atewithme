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
  const remindInput = document.getElementById('wish-remind');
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

  // The people you might credit: the names of your connections (the directory holds nobody else, migration 034).
  // The browser's own suggestion list narrows them as you type, so there is nothing to search. Free text still
  // works — this is a convenience, not a restriction.
  function fillPeopleSuggestions() {
    const show = (extraNames) => {
      const names = new Set();
      extraNames.forEach((n) => { if (n) names.add(n); });
      peopleList.innerHTML = Array.from(names)
        .map((n) => `<option value="${escapeHtml(n)}"></option>`).join('');
    };
    show([]);
    AteWithMeStorage.listConnections()
      .then((people) => show(people.map((p) => p.name)))
      .catch(() => {});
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

  // The person's own calendar day, as 'YYYY-MM-DD' (not the UTC day).
  function dayText(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  const todayText = () => dayText(new Date());
  function dayLabel(text) {
    const [y, m, d] = text.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: y === new Date().getFullYear() ? undefined : 'numeric' });
  }
  // What an open item says about its reminder: nothing is shown for an item with no date.
  function reminderBits(wish) {
    if (wish.status !== 'open' || !wish.remindOn) return '';
    const today = todayText();
    const text = wish.remindOn === today ? 'Reminder today'
      : wish.remindOn > today ? `Reminder on ${dayLabel(wish.remindOn)}`
      : `Reminder was ${dayLabel(wish.remindOn)}`;
    return `<span class="entry-tag">${AteWithMeIcons.svg('bell')} ${escapeHtml(text)}</span>`;
  }

  function wishCard(wish) {
    const kindLabel = wish.kind === 'dish' ? 'Dish' : 'Place';
    const bits = [];
    if (wish.kind === 'dish' && wish.placeName) bits.push(`At ${wish.placeName}`);
    if (wish.recommendedBy) bits.push(`From ${wish.recommendedBy}`);

    const actions = wish.status === 'open'
      ? `<button type="button" class="entry-icon-btn" title="${wish.remindOn ? 'Change the reminder' : 'Remind me on a day'}" aria-label="${wish.remindOn ? 'Change the reminder for' : 'Set a reminder for'} &quot;${escapeHtml(wish.title)}&quot;" data-remind="${escapeHtml(wish.id)}">${AteWithMeIcons.svg('bell')}</button>
         <button type="button" class="entry-icon-btn" title="I went — start an entry" aria-label="Log &quot;${escapeHtml(wish.title)}&quot;" data-log="${escapeHtml(wish.id)}">${AteWithMeIcons.svg('check')}</button>
         <button type="button" class="entry-icon-btn" title="Remove from the list" aria-label="Remove &quot;${escapeHtml(wish.title)}&quot;" data-remove="${escapeHtml(wish.id)}">${AteWithMeIcons.svg('trash')}</button>`
      : `<button type="button" class="entry-icon-btn" title="Put it back on the list" aria-label="Reopen &quot;${escapeHtml(wish.title)}&quot;" data-reopen="${escapeHtml(wish.id)}">${AteWithMeIcons.svg('repeat')}</button>`;

    const link = (wish.status === 'done' && wish.entryId)
      ? `<a class="link-pill" href="entry-view.html?id=${encodeURIComponent(wish.entryId)}">See the meal</a>`
      : '';

    return `
      <div class="entry-card">
        <div class="entry-card-main" style="padding: 16px 18px;">
          <h3>${escapeHtml(wish.title)}</h3>
          <div class="entry-card-tags">
            <span class="entry-tag">${wish.kind === 'dish' ? AteWithMeIcons.svg('plate') : AteWithMeIcons.svg('pin')} ${kindLabel}</span>
            ${bits.map((b) => `<span class="entry-tag">${escapeHtml(b)}</span>`).join('')}
            ${reminderBits(wish)}
          </div>
          <div class="wish-remind-edit" data-remind-edit="${escapeHtml(wish.id)}" hidden></div>
          ${wish.note ? `<p class="story-quote" style="margin: 10px 0 0;">${escapeHtml(wish.note)}</p>` : ''}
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

    // A small inline editor under the item: pick a day, or clear it. A day in the past is refused.
    document.querySelectorAll('[data-remind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wish = wishes.find((w) => w.id === btn.dataset.remind);
        const box = document.querySelector(`[data-remind-edit="${CSS.escape(btn.dataset.remind)}"]`);
        if (!wish || !box) return;
        if (!box.hidden) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        box.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:10px;';
        box.innerHTML = `<input type="date" class="text-input" aria-label="Reminder day" min="${todayText()}" max="2100-12-31" value="${escapeHtml(wish.remindOn && wish.remindOn >= todayText() ? wish.remindOn : '')}" style="max-width:200px;">
          <button type="button" class="btn btn-primary" data-remind-save>Save</button>
          ${wish.remindOn ? '<button type="button" class="btn btn-back" data-remind-clear>No reminder</button>' : ''}
          <span class="upload-status" data-remind-status></span>`;
        const input = box.querySelector('input');
        const status = box.querySelector('[data-remind-status]');
        const finish = async (day) => {
          const ok = await AteWithMeStorage.setWishReminder(wish.id, day);
          if (!ok) { status.textContent = "⚠️ Couldn't save that — try again."; status.classList.add('error'); return; }
          wish.remindOn = day;
          render();
        };
        box.querySelector('[data-remind-save]').addEventListener('click', () => {
          if (!input.value) { status.textContent = 'Pick a day first.'; status.classList.add('error'); return; }
          if (input.value < todayText()) { status.textContent = 'Pick today or a later day.'; status.classList.add('error'); return; }
          finish(input.value);
        });
        const clear = box.querySelector('[data-remind-clear]');
        if (clear) clear.addEventListener('click', () => finish(null));
        input.focus();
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
    if (remindInput.value && remindInput.value < todayText()) {
      statusEl.textContent = 'Pick today or a later day for the reminder.';
      statusEl.classList.add('error');
      remindInput.focus();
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
      remindOn: remindInput.value || null,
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
    if (created.remindOn) {
      statusEl.textContent = `Added. 8w/me will remind you on ${dayLabel(created.remindOn)}: in the bell, and on your phone if you turned notifications on in your Profile.`;
    }
    remindInput.value = '';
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

  remindInput.min = todayText();

  // "Plan it" on a birthday or anniversary card opens this page with the item filled in: wishlist.html?plan=Anniversary%20dinner&on=2026-12-12.
  // Nothing is saved until the person taps Add to the List.
  (function prefillFromOccasion() {
    const params = new URLSearchParams(window.location.search);
    const plan = (params.get('plan') || '').trim().slice(0, 200);
    if (!plan) return;
    const on = params.get('on') || '';
    addWrap.style.display = 'block';
    titleInput.value = plan;
    if (/^\d{4}-\d{2}-\d{2}$/.test(on) && on >= todayText() && on <= '2100-12-31') remindInput.value = on;
    statusEl.textContent = remindInput.value
      ? `Check the details, then tap Add to the List. We'll remind you on ${dayLabel(remindInput.value)}.`
      : 'Check the details, then tap Add to the List.';
    statusEl.classList.remove('error');
    titleInput.focus();
  })();

  applyKind();
  fillPeopleSuggestions();
  wishes = await AteWithMeStorage.listWishes();
  render();
  renderIdeas();
});
