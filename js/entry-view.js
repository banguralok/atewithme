
// The no-photo hero wears the dish's own colours, same as its feed card; the words are
// always "No Photo" here — this page is a read-only story, never where an entry is made
// or edited (see capture.js for that side of the same placeholder).
function storyHue(entry) {
  const HUES = [6, 16, 26, 36, 46, 58, 92, 128, 350];
  let i = 7;
  const seed = String(entry.cuisine || entry.food || 'x');
  for (let k = 0; k < seed.length; k++) i = (i * 31 + seed.charCodeAt(k)) % 9973;
  return HUES[i % HUES.length];
}

const SECTION_ICONS = { '📍': 'pin', '👥': 'people', '👩‍🍳': 'chef', '🎈': 'gift', '🥕': 'leaf', '🥤': 'cup', '💛': 'heart', '📝': 'pencil', '📸': 'camera', '🎬': 'camera', '📋': 'book' };

function section(icon, label, innerHtml, editHref) {
  const editLink = editHref
    ? `<a href="${editHref}" class="story-section-edit" aria-label="Edit ${label}">${AteWithMeIcons.svg('pencil')}</a>`
    : '';
  const glyph = SECTION_ICONS[icon] ? AteWithMeIcons.svg(SECTION_ICONS[icon]) : icon;
  return `
    <div class="story-section">
      <div class="story-section-label">${glyph} ${label}${editLink}</div>
      ${innerHtml}
    </div>
  `;
}

function buildInviteFormHtml(invites) {
  const pendingHtml = (invites || []).map((inv) => {
    const target = inv.invited_phone || inv.invited_email || '';
    const via = inv.channel === 'sms' ? 'texted' : 'emailed';
    const state = inv.status === 'claimed' ? '✅ opened the invitation'
      : inv.status === 'expired' ? '⌛ expired — send a new request'
      : `⏳ ${via} — waiting for them to open it`;
    return `<p class="field-sublabel invite-pending-row" data-claimed-by="${escapeHtml(inv.claimed_by || '')}">${escapeHtml(target)} — <span class="invite-state">${state}</span></p>`;
  }).join('');
  const canPick = typeof AteWithMeInvite !== 'undefined' && AteWithMeInvite.isContactPickerSupported();
  const pickBtn = canPick
    ? `<button type="button" class="btn btn-back" id="invite-pick-contact-btn">📇 Choose from your contacts</button>`
    : '';
  const noPickerNote = canPick ? '' : `<p class="field-sublabel">This device can't open your contact list from here, so type their phone number or email.</p>`;
  return `
    <div class="invite-someone-new" id="invite-new-wrap" style="margin-top: 16px;">
      <label class="field-label" for="invite-target">Share with someone new</label>
      <p class="field-sublabel">Not connected yet? Choose them from your contacts or type a phone number or email. They get a request to connect first: they see nothing of yours until they accept, and they can decline.</p>
      ${noPickerNote}
      <div class="invite-row" style="display:flex; gap:8px; flex-wrap:wrap;">
        <input type="text" id="invite-target" placeholder="Phone number or email" maxlength="254">
        ${pickBtn}
        <button type="button" class="btn btn-back" id="invite-send-btn">Send request</button>
      </div>
      <p class="upload-status" id="invite-status"></p>
      <div id="invite-pending-list">${pendingHtml}</div>
    </div>
  `;
}

function sharePersonChipHtml(p) {
  const label = p.name || 'Unnamed';
  return `<button type="button" class="chip" aria-pressed="false" data-user-id="${escapeHtml(p.id)}">${p.avatar ? escapeHtml(p.avatar) + ' ' : '👤 '}${escapeHtml(label)}</button>`;
}

// `sharedPeople` is the people this entry is already shared with (they show first, so they can be
// un-shared); `connections` is everyone the person is connected to, filtered as they type. There is no
// search of strangers: the directory only ever holds connections (migration 034). Anyone else is reached
// by a request through their phone number or email, below.
function buildSharePanelHtml(sharedPeople, connections, shareUserIds, invites) {
  const sharedIds = new Set(sharedPeople.map((p) => p.id));
  const others = (connections || []).filter((p) => !sharedIds.has(p.id));
  return `
    <div class="chip-grid" id="share-chip-grid">${sharedPeople.map(sharePersonChipHtml).join('')}</div>
    <p class="field-sublabel" id="share-empty-note"${sharedPeople.length ? ' hidden' : ''}>Not shared with anyone yet.</p>
    <p class="field-sublabel" id="share-waiting-note" hidden>⏳ means they haven't accepted yet. Until they do, they can't see anything of yours.</p>
    <label class="field-label" for="share-search" style="display:block; margin-top:14px;">Share with someone you're connected to</label>
    <input type="search" id="share-search" class="text-input" maxlength="100" autocomplete="off" placeholder="Filter your connections…" aria-describedby="share-search-note"${others.length ? '' : ' hidden'}>
    <p class="field-sublabel" id="share-search-note" role="status" aria-live="polite">${others.length ? '' : "People you share with, and who accept, appear here. To reach someone new, use the box below."}</p>
    <div class="chip-grid" id="share-results" role="group" aria-label="Your connections">${others.map(sharePersonChipHtml).join('')}</div>
    ${buildInviteFormHtml(invites)}`;
}

function buildStoryHtml(entry, ctx) {
  const { isOwner, directory, connections, shareUserIds, ownerName, invites } = ctx;
  const title = entry.food || 'Untitled entry';
  const mealLabel = mealTypeLabel(entry.mealType);
  const cuisLabel = cuisineLabel(entry.cuisine);
  const whenLabel = dateTimeSummaryLabel(entry);
  const photos = entry.photos || [];
  const heroPhoto = photos[0];
  // A photo can have no link (its file is gone, or Storage could not be reached): its place says so and offers
  // "Try again" instead of an empty box (js/photo-fallback.js). 'down' = worth another try, 'missing' = no file at all.
  const photoState = (p) => (p && p.url ? 'photo' : (p && p.path ? 'down' : 'missing'));

  // No photo: the hero still wears the dish's own colour, but the "No Photo" wording lives
  // inside story-hero-overlay as one more badge, not centered on the placeholder itself --
  // the overlay is an absolutely positioned band anchored to the bottom of a fairly short
  // hero, and on a phone it can cover most of the box, so anything centered behind it
  // collided with the title. Living inside the overlay's own badge row, it only ever adds
  // one more line to a box that already grows to fit its content; it cannot collide.
  const heroHtml = `
    <div class="story-hero"${heroPhoto ? ` data-photo-slot="hero" data-photo-path="${escapeHtml(heroPhoto.path || '')}" data-photo-hue="${escapeHtml(storyHue(entry))}" data-photo-state="${photoState(heroPhoto)}"` : ''}>
      ${heroPhoto && heroPhoto.url
        ? `<img class="story-hero-photo" src="${escapeHtml(heroPhoto.url)}" alt="" data-photo-img>`
        : `<div class="story-hero-placeholder" style="--h: ${storyHue(entry)}"></div>`}
      <div class="story-hero-overlay">
        <h1>${escapeHtml(title)}</h1>
        <div class="story-badges">
          ${!heroPhoto ? `<span class="story-badge">${AteWithMeIcons.svg('camera')} No Photo</span>` : ''}
          ${mealLabel ? `<span class="story-badge">${escapeHtml(mealLabel)}</span>` : ''}
          ${cuisLabel ? `<span class="story-badge">${escapeHtml(cuisLabel)}</span>` : ''}
          ${whenLabel ? `<span class="story-badge">🕰️ ${escapeHtml(whenLabel)}</span>` : ''}
        </div>
      </div>
    </div>
    ${heroPhoto && heroPhoto.caption ? `<p class="story-photo-caption">${escapeHtml(heroPhoto.caption)}</p>` : ''}
  `;

  const sharedByHtml = !isOwner
    ? `<p class="shared-by-note">👥 Shared by ${escapeHtml(ownerName || 'a family member')}</p>`
    : '';

  // What someone who was SENT this entry can do about it. Shown only to recipients, never to the owner.
  const safetyName = escapeHtml(ownerName || 'this person');
  const safetyHtml = !isOwner
    ? `
      <div class="safety-row" id="safety-row" style="margin-top: 14px;">
        <span class="field-sublabel">Not for you?</span>
        <button type="button" class="toggle-link" id="hide-share-btn">Hide this</button>
        <button type="button" class="toggle-link" id="mute-btn">Mute ${safetyName}</button>
        <button type="button" class="toggle-link" id="block-btn">Block ${safetyName}</button>
        <button type="button" class="toggle-link" id="report-btn">Report</button>
        <div class="field-group" id="report-form" hidden style="margin-top: 12px;">
          <label class="field-label" for="report-reason">What's wrong?</label>
          <select id="report-reason" class="text-input">
            <option value="spam">It's spam or unwanted</option>
            <option value="harassment">It's harassment or bullying</option>
            <option value="inappropriate">It's inappropriate or offensive</option>
            <option value="other">Something else</option>
          </select>
          <textarea aria-label="Anything else we should know? (optional)" id="report-note" class="text-area" rows="2" maxlength="500" placeholder="Anything else we should know? (optional)" style="margin-top: 8px;"></textarea>
          <label class="settings-toggle-row"><input type="checkbox" id="report-also-block" checked><span>Also block ${safetyName}</span></label>
          <div style="display: flex; gap: 8px; margin-top: 8px;">
            <button type="button" class="btn btn-primary" id="report-send">Send report</button>
            <button type="button" class="btn btn-back" id="report-cancel">Cancel</button>
          </div>
        </div>
        <p class="upload-status" id="safety-status" role="status" aria-live="polite"></p>
      </div>
    `
    : '';

  const sharePanelHtml = isOwner
    ? `
      <button type="button" class="toggle-link" id="share-toggle-link">👥 Share with...</button>
      <div class="field-group" id="share-wrap" style="display: none; margin-top: 14px;">
        ${buildSharePanelHtml(directory, connections, shareUserIds, invites)}
        <p class="upload-status" id="share-status"></p>
      </div>
    `
    : '';

  const actionsHtml = `
    <div class="story-actions">
      ${isOwner ? `<a href="entry.html?id=${encodeURIComponent(entry.id)}" class="btn btn-back">${AteWithMeIcons.svg('pencil')} Edit</a>` : ''}
      <button type="button" class="btn btn-back" id="log-again-btn">${AteWithMeIcons.svg('repeat')} Log This Again</button>
      <button type="button" class="btn btn-back" id="share-btn">${AteWithMeIcons.svg('share')} Share</button>
      <button type="button" class="btn btn-back" id="print-btn">🖨️ Print</button>
    </div>
    ${sharedByHtml}
    ${safetyHtml}
    ${sharePanelHtml}
  `;

  const sections = [];
  // Each pencil opens the capture screen with that section's editor already open.
  const SECTION_OF = { 'entry-where.html': 'where', 'entry-who.html': 'who', 'entry-made.html': 'made', 'entry-why.html': 'why', 'entry-ingredients.html': 'dish', 'entry-loved.html': 'verdict', 'entry-photos.html': 'media' };
  const stepHref = (page) => (isOwner ? `entry.html?id=${encodeURIComponent(entry.id)}#${SECTION_OF[page] || ''}` : null);

  // A name taken off a restaurant's menu says so, and links to where it came
  // from. Without this the archive would quietly contain web-sourced facts
  // indistinguishable from things the family wrote themselves.
  if (entry.foodSource === 'menu') {
    const link = entry.menuUrl && isSafeUrl(entry.menuUrl)
      ? ` <a href="${escapeHtml(entry.menuUrl)}" target="_blank" rel="noopener noreferrer">see the menu ↗</a>`
      : '';
    sections.push(section('📋', "The Restaurant's Own Words", `
      ${entry.menuDishDescription ? `<p>${escapeHtml(entry.menuDishDescription)}</p>` : ''}
      <p class="field-sublabel" style="margin-top:8px;">This dish name was taken from the restaurant's menu, not written by hand.${link}</p>
    `, null));
  }

  const placeBits = [entry.placeName, entry.placeAddress].filter(Boolean).join(' — ');
  if (placeBits || entry.placeType) {
    sections.push(section('📍', 'Where', `
      <p>${escapeHtml(placeBits || '')}</p>
      ${entry.placeType ? `<div class="story-chip-row"><span class="story-static-chip">${escapeHtml(placeTypeLabel(entry.placeType))}</span></div>` : ''}
    `, stepHref('entry-where.html')));
  }

  const companionText = companionSummaryLabel(entry);
  if (companionText) {
    sections.push(section('👥', 'Good Company', `<p>${escapeHtml(companionText)}</p>`, stepHref('entry-who.html')));
  }

  const makerText = makerSummaryLabel(entry);
  if (makerText) {
    sections.push(section('👩‍🍳', 'Made By', `<p>${escapeHtml(makerText)}</p>`, stepHref('entry-made.html')));
  }

  const reasonText = reasonSummaryLabel(entry);
  if (reasonText) {
    sections.push(section('🎈', 'The Occasion', `<p>${escapeHtml(reasonText)}</p>`, stepHref('entry-why.html')));
  }

  if (entry.ingredientsText || entry.ingredientsLink || entry.ingredientsFile) {
    let inner = '';
    if (entry.ingredientsText) inner += `<p>${escapeHtml(entry.ingredientsText)}</p>`;
    if (entry.ingredientsLink) {
      if (isSafeUrl(entry.ingredientsLink)) {
        inner += `<p><a href="${escapeHtml(entry.ingredientsLink)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkPlatformLabel(entry.ingredientsLink))} — open recipe ↗</a></p>`;
      } else {
        inner += `<p>🔗 ${escapeHtml(entry.ingredientsLink)} <em>(this link doesn't look safe, so it's not clickable)</em></p>`;
      }
    }
    if (entry.ingredientsFile) {
      const f = entry.ingredientsFile;
      inner += f.url
        ? `<p><a href="${escapeHtml(f.url)}" download="${escapeHtml(f.name)}">${fileKindIcon(f.type)} ${escapeHtml(f.name)} — download</a></p>`
        : `<p>${fileKindIcon(f.type)} ${escapeHtml(f.name)} <em>(this file can't be opened right now)</em></p>`;
    }
    sections.push(section('🥕', 'What Went Into It', inner, stepHref('entry-ingredients.html')));
  }

  if (entry.drinks) {
    sections.push(section('🥤', 'And To Drink', `<p>${escapeHtml(entry.drinks)}</p>`, stepHref('entry-ingredients.html')));
  }

  const likedTypes = entry.likedQualities || [];
  if (likedTypes.length || entry.rating || entry.wouldEatAgain || entry.personalRank) {
    let inner = '';
    if (likedTypes.length) {
      inner += `<div class="story-chip-row">${likedTypes.map((q) => `<span class="story-static-chip">${escapeHtml(likedQualityLabel(q))}</span>`).join('')}</div>`;
    }
    if (entry.rating) {
      inner += `<p style="margin-top:12px;" class="story-stars">${ratingStarsLabel(entry.rating)}</p>`;
    }
    if (entry.wouldEatAgain) {
      const freq = entry.eatAgainFrequency ? ` — ${frequencyLabel(entry.eatAgainFrequency)}` : '';
      inner += `<p style="margin-top:8px;">${eatAgainLabel(entry.wouldEatAgain)}${escapeHtml(freq)}</p>`;
    }
    if (entry.personalRank) {
      inner += `<div class="story-chip-row" style="margin-top:8px;"><span class="story-static-chip">${rankLabel(entry.personalRank)}</span></div>`;
    }
    sections.push(section('💛', 'Why They Loved It', inner, stepHref('entry-loved.html')));
  }

  if (entry.reflection) {
    sections.push(section('📝', 'In Their Own Words', `<p class="story-quote">${escapeHtml(entry.reflection)}</p>`, stepHref('entry-loved.html')));
  }

  if (photos.length > 1) {
    const gallery = photos.slice(1).map((p) => `
      <div class="story-gallery-item" data-photo-slot="gallery" data-photo-path="${escapeHtml(p.path || '')}" data-photo-state="${photoState(p)}">
        ${p.url ? `<img src="${escapeHtml(p.url)}" alt="" data-photo-img>` : ''}
        ${p.caption ? `<p class="story-photo-caption">${escapeHtml(p.caption)}</p>` : ''}
      </div>
    `).join('');
    sections.push(section('📸', 'More Photos', `<div class="story-gallery">${gallery}</div>`, stepHref('entry-photos.html')));
  }

  const videos = entry.videos || [];
  if (videos.length) {
    const rows = videos.map((v) => {
      if (v.kind === 'file') {
        // A video file with no link (the file is gone) is named, not offered as a download that goes nowhere.
        return v.url
          ? `<p>🎬 <a href="${escapeHtml(v.url)}" download="${escapeHtml(v.name)}">${escapeHtml(v.name)} — download</a></p>`
          : `<p>🎬 ${escapeHtml(v.name)} <em>(this file can't be opened right now)</em></p>`;
      }
      if (isSafeUrl(v.url)) {
        return `<p><a href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkPlatformLabel(v.url))} — watch ↗</a></p>`;
      }
      return `<p>🔗 ${escapeHtml(v.url)} <em>(this link doesn't look safe, so it's not clickable)</em></p>`;
    }).join('');
    sections.push(section('🎬', 'Videos', rows, stepHref('entry-photos.html')));
  }

  return heroHtml + '<div class="reactions-slot" id="reactions-slot"></div>' + actionsHtml + sections.join('');
}

document.addEventListener('atewithme:ready', async () => {
  const container = document.getElementById('story-content');
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');
  const entry = id ? await AteWithMeStorage.getEntry(id) : null;

  if (!entry) {
    container.innerHTML = `
      <div class="story-empty">
        <div class="empty-state-icon">🔍</div>
        <h3>Couldn't find that entry</h3>
        <p>It may have been deleted.</p>
        <a href="entries.html" class="btn btn-primary">Back to My Entries</a>
      </div>
    `;
    return;
  }

  const myId = AteWithMeProfile.get().id;
  const isOwner = entry.ownerId === myId;
  // The owner's share picker starts with the people it is already shared with, then their connections
  // (the directory holds nothing else, migration 034); someone the entry was shared WITH only needs the
  // owner's name. Anyone new is reached by a request, never found by searching.
  const shareUserIds = isOwner ? await AteWithMeStorage.getShareUserIds(entry.id) : new Set();
  const directory = isOwner
    ? await AteWithMeStorage.getDirectoryEntries([...shareUserIds])
    : await AteWithMeStorage.getDirectoryEntries([entry.ownerId]);
  const invites = isOwner ? await AteWithMeStorage.listInvitesForEntry(entry.id) : [];
  const connections = isOwner ? await AteWithMeStorage.listConnections() : [];
  const ownerName = isOwner ? null : (directory.find((p) => p.id === entry.ownerId) || {}).name;

  container.innerHTML = buildStoryHtml(entry, { isOwner, directory, connections, shareUserIds, ownerName, invites });

  // A photo that has no link, or whose picture will not load, says so and offers "Try again" (audit item 1.5).
  if (typeof AteWithMePhotoFallback !== 'undefined') {
    AteWithMePhotoFallback.attach(container, { refresh: (path) => AteWithMeStorage.refreshPhotoLink(path) });
  }

  if (typeof AteWithMeReactions !== 'undefined') {
    AteWithMeReactions.mountEntry(document.getElementById('reactions-slot'), entry, { isOwner, ownerName, directory });
  }

  document.getElementById('log-again-btn').addEventListener('click', async () => {
    const newId = await AteWithMeStorage.duplicateForLogAgain(entry);
    window.location.href = `entry.html?id=${encodeURIComponent(newId)}`;
  });

  document.getElementById('print-btn').addEventListener('click', () => window.print());

  const shareBtn = document.getElementById('share-btn');
  shareBtn.addEventListener('click', () => {
    // innerHTML, not textContent — the button holds a drawn icon, and a click
    // can land on the icon itself, so e.target isn't reliably the button.
    const label = shareBtn.innerHTML;
    shareBtn.textContent = 'Preparing...';
    AteWithMeShare.shareEntry(entry);
    setTimeout(() => { shareBtn.innerHTML = label; }, 1200);
  });

  // ---- what a recipient can do about a shared entry ----
  const safetyRow = document.getElementById('safety-row');
  if (safetyRow) {
    const safetyStatus = document.getElementById('safety-status');
    const who = ownerName || 'this person';
    const say = (text, isError) => { safetyStatus.textContent = text; safetyStatus.classList.toggle('error', !!isError); };
    // Once hidden, muted or blocked, this entry can no longer be opened, so go back to the list.
    const leaveSoon = () => { say('Done. Taking you back to your entries…'); setTimeout(() => { window.location.href = 'entries.html'; }, 1200); };

    document.getElementById('hide-share-btn').addEventListener('click', async () => {
      if (!window.confirm(`Hide this from your view? ${who} won't be told.`)) return;
      if (await AteWithMeStorage.hideSharedEntry(entry.id)) leaveSoon(); else say('⚠️ Something went wrong — try again.', true);
    });
    document.getElementById('mute-btn').addEventListener('click', async () => {
      if (!window.confirm(`Mute ${who}? Everything they have shared with you will disappear from your view, and you won't be told about new shares. They won't be told. You can undo this on your profile page.`)) return;
      if (await AteWithMeStorage.blockUser(entry.ownerId, 'mute')) leaveSoon(); else say('⚠️ Something went wrong — try again.', true);
    });
    document.getElementById('block-btn').addEventListener('click', async () => {
      if (!window.confirm(`Block ${who}? Everything shared between you will be removed, they won't be able to share with you again, and you won't show up when they search. They won't be told. You can undo this on your profile page.`)) return;
      if (await AteWithMeStorage.blockUser(entry.ownerId, 'block')) leaveSoon(); else say('⚠️ Something went wrong — try again.', true);
    });

    const reportForm = document.getElementById('report-form');
    document.getElementById('report-btn').addEventListener('click', () => { reportForm.hidden = !reportForm.hidden; });
    document.getElementById('report-cancel').addEventListener('click', () => { reportForm.hidden = true; });
    document.getElementById('report-send').addEventListener('click', async () => {
      const sendBtn = document.getElementById('report-send');
      sendBtn.disabled = true;
      const res = await AteWithMeStorage.reportUser({
        userId: entry.ownerId,
        entryId: entry.id,
        reason: document.getElementById('report-reason').value,
        note: document.getElementById('report-note').value,
      });
      sendBtn.disabled = false;
      if (!res.ok) {
        say(res.limited ? "You've sent a lot of reports today — please try again tomorrow." : '⚠️ Couldn\'t send that — try again.', true);
        return;
      }
      reportForm.hidden = true;
      if (document.getElementById('report-also-block').checked && await AteWithMeStorage.blockUser(entry.ownerId, 'block')) {
        say('Thanks — we have your report and will look into it. Taking you back to your entries…');
        setTimeout(() => { window.location.href = 'entries.html'; }, 1800);
      } else {
        say('Thanks — we have your report and will look into it.');
      }
    });
  }

  const shareToggleLink = document.getElementById('share-toggle-link');
  if (shareToggleLink) {
    const shareWrap = document.getElementById('share-wrap');
    shareToggleLink.addEventListener('click', () => {
      shareWrap.style.display = shareWrap.style.display === 'none' ? 'block' : 'none';
    });

    const shareStatus = document.getElementById('share-status');
    const shareGrid = document.getElementById('share-chip-grid');
    const shareEmptyNote = document.getElementById('share-empty-note');
    const searchInput = document.getElementById('share-search');
    const searchNote = document.getElementById('share-search-note');
    const searchResults = document.getElementById('share-results');

    // Every chip for one person (in the "already shared" row and in the connections list) shows the same state.
    function syncChips(userId, selected) {
      document.querySelectorAll('#share-wrap .chip[data-user-id]').forEach((c) => {
        if (c.dataset.userId === userId) setChipSelected(c, selected);
      });
    }

    // A person shared from the connections list joins the "already shared" row, so they stay visible (and
    // can be un-shared) after the filter is cleared.
    function ensureInSharedRow(person) {
      const there = Array.from(shareGrid.querySelectorAll('.chip[data-user-id]')).some((c) => c.dataset.userId === person.id);
      if (!there) {
        shareGrid.insertAdjacentHTML('beforeend', sharePersonChipHtml(person));
        wireShareChip(shareGrid.lastElementChild, person);
      }
      shareEmptyNote.hidden = true;
    }

    function wireShareChip(chip, person) {
      setChipSelected(chip, shareUserIds.has(chip.dataset.userId));
      chip.addEventListener('click', async () => {
        const userId = chip.dataset.userId;
        const nowSelected = !chip.classList.contains('selected');
        chip.disabled = true;
        const ok = nowSelected
          ? await AteWithMeStorage.shareEntry(entry.id, userId)
          : await AteWithMeStorage.unshareEntry(entry.id, userId);
        chip.disabled = false;
        if (ok) {
          if (nowSelected) shareUserIds.add(userId); else shareUserIds.delete(userId);
          syncChips(userId, nowSelected);
          if (nowSelected) ensureInSharedRow(person);
          shareStatus.textContent = '';
          refreshWaiting();
        } else {
          const refusal = AteWithMeStorage.shareRefusalReason();
          shareStatus.textContent = refusal === 'limit'
            ? "⚠️ You've reached today's limit for sharing with new people. More entries for people you've already shared with today still work."
            : refusal === 'fast'
              ? "⚠️ You're sending a lot to this person. Wait a little and try again."
              : '⚠️ Something went wrong — try again.';
        }
      });
    }

    // A share is an offer until the person accepts it (or has chosen to always accept you): mark those
    // chips, and say what the mark means. Refreshed after every new share, since whether the next one
    // waits depends on who you are sharing with.
    const waitingNote = document.getElementById('share-waiting-note');
    async function refreshWaiting() {
      const statuses = await AteWithMeStorage.getShareStatuses(entry.id);
      document.querySelectorAll('#share-wrap .chip[data-user-id]').forEach((c) => {
        const waiting = statuses.get(c.dataset.userId) === 'waiting';
        c.classList.toggle('is-waiting', waiting);
        c.title = waiting ? 'Waiting for them to accept' : '';
        const mark = c.querySelector('.chip-wait');
        if (waiting && !mark) c.insertAdjacentHTML('afterbegin', '<span class="chip-wait" aria-hidden="true">⏳ </span>');
        if (!waiting && mark) mark.remove();
      });
      waitingNote.hidden = !Array.from(statuses.values()).includes('waiting');
      // An invitation that was opened: say whether the person has accepted yet. (Only what the sender
      // already knows: they followed the link, and the share is waiting or accepted.)
      document.querySelectorAll('#invite-pending-list .invite-pending-row[data-claimed-by]').forEach((row) => {
        const who = row.dataset.claimedBy;
        const state = row.querySelector('.invite-state');
        if (!who || !state) return;
        const st = statuses.get(who);
        state.textContent = st === 'waiting' ? '⏳ opened it — waiting for them to accept'
          : st === 'accepted' ? '✅ connected'
          : '✅ opened the invitation';
      });
    }

    const peopleById = new Map([...directory, ...connections].map((p) => [p.id, p]));
    shareGrid.querySelectorAll('.chip[data-user-id]').forEach((chip) => wireShareChip(chip, peopleById.get(chip.dataset.userId) || { id: chip.dataset.userId }));
    const connectionChips = Array.from(searchResults.querySelectorAll('.chip[data-user-id]'));
    connectionChips.forEach((chip) => wireShareChip(chip, peopleById.get(chip.dataset.userId) || { id: chip.dataset.userId }));
    refreshWaiting();

    // Filter the connections as you type. This is all on the page: nothing is asked of the database, and
    // it holds nobody who is not already a connection.
    searchInput.addEventListener('input', () => {
      const text = searchInput.value.trim().toLowerCase();
      let shown = 0;
      connectionChips.forEach((chip) => {
        const match = !text || chip.textContent.toLowerCase().includes(text);
        chip.style.display = match ? '' : 'none';
        if (match) shown += 1;
      });
      searchNote.textContent = text && !shown
        ? 'No one in your connections matches. To reach someone new, use the box below.'
        : '';
    });

    const inviteTargetInput = document.getElementById('invite-target');
    const inviteSendBtn = document.getElementById('invite-send-btn');
    const invitePickBtn = document.getElementById('invite-pick-contact-btn');
    const inviteStatus = document.getElementById('invite-status');
    const invitePendingList = document.getElementById('invite-pending-list');

    if (invitePickBtn) {
      invitePickBtn.addEventListener('click', async () => {
        const contact = await AteWithMeInvite.pickContact();
        if (contact) {
          inviteTargetInput.value = contact.tel || contact.email || '';
        }
      });
    }

    if (inviteSendBtn) {
      inviteSendBtn.addEventListener('click', async () => {
        const target = inviteTargetInput.value.trim();
        if (!target) return;
        const isEmail = target.includes('@');
        const phone = isEmail ? null : target;
        const email = isEmail ? target : null;

        inviteSendBtn.disabled = true;
        inviteStatus.textContent = '';

        const inviteId = await AteWithMeStorage.createInvite({ entryId: entry.id, phone, email });
        if (!inviteId) {
          inviteStatus.textContent = AteWithMeStorage.shareRefusalReason() === 'limit'
            ? "⚠️ You've reached today's limit for reaching new people. People you are already connected to still work."
            : '⚠️ Something went wrong — try again.';
          inviteSendBtn.disabled = false;
          return;
        }

        const url = `${window.location.origin}/login.html?invite=${encodeURIComponent(inviteId)}`;
        const message = AteWithMeInvite.buildMessage({
          senderName: AteWithMeProfile.get().name,
          url,
        });
        AteWithMeInvite.send({ phone, email, message });

        inviteTargetInput.value = '';
        inviteSendBtn.disabled = false;
        const via = phone ? 'texted' : 'emailed';
        const row = document.createElement('p');
        row.className = 'field-sublabel invite-pending-row';
        row.textContent = `${target} — ⏳ ${via} — waiting for them to open it`;
        invitePendingList.appendChild(row);
      });
    }
  }
});
