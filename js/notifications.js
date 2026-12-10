// The notifications page.
//
// Everything from the last 30 days stays in the list whether it has been read or
// not — a notification is not consumed by looking at it, because the person
// reading it may not have the time, or the intention, to act on it just then and
// should be able to come back. "Read" only changes how it looks and whether it
// lights the bell; it can be marked unread again. After 30 days a notification
// moves to the archive at the bottom. Nothing is deleted.
//
// Status in the database: 'pending' = unread; 'actioned' (opened the entry it
// is about) and 'dismissed' (marked read) both = read.


// "3 h ago" — enough to tell this morning's from last week's.
function notifAgo(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

document.addEventListener('atewithme:ready', async () => {
  const $ = (id) => document.getElementById(id);
  const listEl = $('notifications-list');
  const emptyEl = $('notifications-empty');
  const toolbarEl = $('notif-toolbar');
  const unreadCountEl = $('notif-unread-count');
  const markAllBtn = $('notif-mark-all');
  const filterEmptyEl = $('notif-filter-empty');
  const archiveEl = $('notif-archive');
  const archiveSummaryEl = $('notif-archive-summary');
  const archiveListEl = $('notif-archive-list');

  const WINDOW_DAYS = AteWithMeStorage.NOTIFICATION_WINDOW_DAYS;
  const cutoff = Date.now() - WINDOW_DAYS * 86400000;

  const everything = await AteWithMeStorage.getNotifications();
  // An offer to share stays in the main list however old it is: it is waiting for an answer, and the
  // archive has no buttons.
  const isOfferType = (n) => n.type === 'share_request';
  const recent = everything.filter((n) => isOfferType(n) || new Date(n.createdAt).getTime() >= cutoff);
  const archived = everything.filter((n) => !isOfferType(n) && new Date(n.createdAt).getTime() < cutoff);

  const isUnread = (n) => n.status === 'pending';
  const isDuplicate = (n) => n.type === 'possible_duplicate' || n.type === 'possible_duplicate_unshared';
  const cards = new Map();   // notification id -> its element
  let filter = 'all';

  const INFO_ICON = { missing_details: 'ℹ️', nudge_new_user: '📖', nudge_week: '🍽️', nudge_month: '💭' };

  // The bell in the header was drawn before this page knew what it had changed.
  function syncBell() {
    const badge = $('nav-bell-badge');
    if (!badge) return;
    const n = recent.filter(isUnread).length;
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.style.display = n > 0 ? 'inline-flex' : 'none';
  }

  function syncChrome() {
    const unread = recent.filter((n) => isUnread(n) && cards.has(n.id)).length;
    const anything = cards.size > 0;
    toolbarEl.hidden = !anything;
    unreadCountEl.textContent = unread ? String(unread) : '';
    markAllBtn.hidden = !recent.some((n) => isUnread(n) && !isDuplicate(n) && cards.has(n.id));
    listEl.style.display = anything ? 'flex' : 'none';
    emptyEl.style.display = anything ? 'none' : 'block';

    let shown = 0;
    cards.forEach((el, id) => {
      const n = recent.find((x) => x.id === id);
      const hide = filter === 'unread' && n && !isUnread(n);
      el.style.display = hide ? 'none' : '';
      if (!hide) shown += 1;
    });
    filterEmptyEl.hidden = !(anything && shown === 0);
    syncBell();
  }

  async function setStatus(n, status) {
    const ok = await AteWithMeStorage.updateNotificationStatus(n.id, status);
    if (!ok) return false;
    n.status = status;
    return true;
  }

  async function redraw(n) {
    const old = cards.get(n.id);
    const fresh = await buildCard(n);
    if (!old) return;
    if (fresh) { old.replaceWith(fresh); cards.set(n.id, fresh); }
    else { old.remove(); cards.delete(n.id); }
    syncChrome();
    const focus = fresh && fresh.querySelector('[data-toggle], a, button');
    if (focus) focus.focus({ preventScroll: true });
  }

  // Someone who is not yet trusted wants to share a meal: nothing of theirs is visible until the answer.
  // The card names the sender only (a dish title could be the unwelcome part). Accept this one, accept and
  // always accept this person, decline (silent), or decline and block.
  async function buildOfferCard(n, card, meta) {
    const people = n.otherUserId ? await AteWithMeStorage.getDirectoryEntries([n.otherUserId]) : [];
    const who = (people[0] && people[0].name) || 'this person';
    card.innerHTML = `<div>${escapeHtml(n.message)}</div>
      <p class="stat-empty-note">Nothing of theirs is visible to you until you accept. They are not told if you decline.</p>
      <div class="notif-actions">
        <button type="button" class="btn btn-primary" data-accept>Accept</button>
        <button type="button" class="btn btn-back" data-accept-always>Always accept from ${escapeHtml(who)}</button>
        <button type="button" class="btn btn-back" data-decline>Decline</button>
        <button type="button" class="btn btn-back" data-decline-block>Block</button>
      </div>
      <p class="upload-status" data-status></p>${meta}`;
    const status = card.querySelector('[data-status]');
    // "Always accept" brings in every other offer waiting from this person, and a block removes them: the
    // other cards for the same sender must not stay on the page offering buttons that no longer apply.
    const othersFromSender = () => {
      const out = [];
      cards.forEach((el, id) => {
        const other = recent.find((x) => x.id === id);
        if (el !== card && other && other.type === 'share_request' && other.otherUserId === n.otherUserId) out.push({ el, other });
      });
      return out;
    };
    // A request that expired or was withdrawn cannot be answered any more: say so and stop offering the buttons.
    const fail = (why) => {
      status.classList.add('error');
      if (why === 'gone') {
        status.textContent = '⚠️ This request is no longer available. It expired or was withdrawn.';
        card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      } else {
        status.textContent = '⚠️ Something went wrong — try again.';
      }
    };
    const settled = (html) => {
      n.status = 'dismissed';
      card.classList.remove('is-unread');
      card.classList.add('is-read');
      card.innerHTML = html;
      syncChrome();
    };
    const dropCard = (el, item) => {
      el.remove();
      cards.delete(item.id);
      const i = recent.indexOf(item);
      if (i >= 0) recent.splice(i, 1);
    };
    const gone = (alsoOthers) => {
      if (alsoOthers) othersFromSender().forEach(({ el, other }) => dropCard(el, other));
      dropCard(card, n);
      syncChrome();
    };
    const seeIt = n.entryId ? ` <a class="link-pill" href="entry-view.html?id=${encodeURIComponent(n.entryId)}">See it</a>` : '';
    card.querySelector('[data-accept]').addEventListener('click', async () => {
      if (await AteWithMeStorage.acceptShare(n.entryId, false)) settled(`<div>✅ Accepted.${seeIt}</div>`); else fail(AteWithMeStorage.acceptRefusalReason());
    });
    card.querySelector('[data-accept-always]').addEventListener('click', async () => {
      if (await AteWithMeStorage.acceptShare(n.entryId, true)) {
        othersFromSender().forEach(({ el, other }) => {
          other.status = 'dismissed';
          el.classList.remove('is-unread');
          el.classList.add('is-read');
          const link = other.entryId ? ` <a class="link-pill" href="entry-view.html?id=${encodeURIComponent(other.entryId)}">See it</a>` : '';
          el.innerHTML = `<div>✅ Accepted too, since you chose to always accept ${escapeHtml(who)}.${link}</div>`;
        });
        settled(`<div>✅ Accepted. Future shares from ${escapeHtml(who)} will arrive without asking — you can change that any time on your profile page.${seeIt}</div>`);
      } else fail(AteWithMeStorage.acceptRefusalReason());
    });
    card.querySelector('[data-decline]').addEventListener('click', async () => {
      if (!window.confirm(`Decline this? ${who} won't be told.`)) return;
      if (await AteWithMeStorage.declineShare(n.entryId, false)) gone(); else fail();
    });
    card.querySelector('[data-decline-block]').addEventListener('click', async () => {
      if (!window.confirm(`Decline and block ${who}? Everything shared between you will be removed, they won't be able to share with you again, and you won't show up when they search. They won't be told. You can undo this on your profile page.`)) return;
      if (await AteWithMeStorage.declineShare(n.entryId, true)) gone(true); else fail();
    });
    return card;
  }

  async function buildCard(n) {
    const unread = isUnread(n);
    const card = document.createElement('div');
    card.className = `dedupe-group-card notif-card ${unread ? 'is-unread' : 'is-read'}`;
    card.dataset.id = n.id;

    const goClass = unread ? 'btn btn-primary' : 'btn btn-back';
    const meta = `<p class="notif-meta">${unread ? '<span class="notif-dot" aria-hidden="true"></span>New · ' : ''}${escapeHtml(notifAgo(n.createdAt))}</p>`;
    const toggle = `<button type="button" class="btn btn-back" data-toggle>${unread ? 'Mark as read' : 'Mark as unread'}</button>`;

    if (n.type === 'share_request') return buildOfferCard(n, card, meta);

    let body = '';
    let primary = '';
    let extra = '';

    if (n.type === 'reaction' || n.type === 'shared_with_you' || n.type === 'entry_transferred' || n.type === 'on_this_day') {
      body = `<div>${escapeHtml(n.message)}</div>`;
      if (n.entryId) primary = `<a href="entry-view.html?id=${encodeURIComponent(n.entryId)}" class="${goClass}">See it</a>`;
      // Someone sharing with you can be refused without opening what they sent (the entry's title can be
      // the unwelcome part). Mute: their shares disappear and stop notifying, silently. Block: that, plus
      // no more shares between you. Neither is shown to them.
      if (n.type === 'shared_with_you' && n.otherUserId) {
        extra = `<button type="button" class="btn btn-back" data-mute>Mute</button><button type="button" class="btn btn-back" data-block>Block</button>`;
      }
    } else if (n.type === 'wish_due') {
      body = `<div>🔔 ${escapeHtml(n.message)}</div>`;
      primary = `<a href="wishlist.html" class="${goClass}">Open Want to Try</a>`;
    } else if (INFO_ICON[n.type]) {
      body = `<div>${INFO_ICON[n.type]} ${escapeHtml(n.message)}</div>`;
      if (n.type.startsWith('nudge_')) primary = `<a href="entry.html" class="${goClass}">New entry</a>`;
    } else {
      // A possible duplicate: a decision to make while unread, a record once made.
      const mine = await AteWithMeStorage.getEntry(n.entryId);
      const theirSig = await AteWithMeStorage.getEntrySignature(n.otherEntryId);
      if (!mine || !theirSig) return null;   // resolved already elsewhere

      const iAmOlder = new Date(mine.createdAt) <= new Date(theirSig.created_at);
      const whenLabel = mine.ateOn ? formatDateLabel(mine.ateOn) : '';
      const heading = `<div><strong>${escapeHtml(mine.food || 'Untitled entry')}</strong> at ${escapeHtml(mine.placeName || '')}${whenLabel ? ` — ${escapeHtml(whenLabel)}` : ''}</div>
        <div>${escapeHtml(n.message)}</div>`;

      if (!unread) {
        card.innerHTML = `${heading}
          <p class="stat-empty-note">You marked this as not a duplicate.</p>
          <div class="notif-actions">
            <a href="entry-view.html?id=${encodeURIComponent(n.entryId)}" class="btn btn-back">See my entry</a>
            <button type="button" class="btn btn-back" data-toggle>Review again</button>
          </div>${meta}`;
        card.querySelector('[data-toggle]').addEventListener('click', async () => { if (await setStatus(n, 'pending')) redraw(n); });
        return card;
      }

      const notDup = `<button type="button" class="btn btn-back" data-not-dup>Not a duplicate</button>`;
      if (iAmOlder) {
        card.innerHTML = `${heading}
          <p class="stat-empty-note">Yours looks like the original — the other person has been notified about theirs.</p>
          <div class="notif-actions">${notDup}</div>${meta}`;
      } else {
        card.innerHTML = `${heading}
          <p class="stat-empty-note">The other entry was logged first — it'll stay as the record of this meal.</p>
          <div class="notif-actions">
            <button type="button" class="btn btn-primary" data-remove>🗑️ Remove My Entry</button>
            ${notDup}
          </div>
          <p class="upload-status" data-status></p>${meta}`;

        card.querySelector('[data-remove]').addEventListener('click', async () => {
          const ok = window.confirm(
            "Remove your entry? Your rating, reflection, and any photos on this entry are yours alone and will be gone — only the earlier entry will remain (and you'll keep access to it)."
          );
          if (!ok) return;
          const grantShare = n.type === 'possible_duplicate_unshared';
          const success = await AteWithMeStorage.resolveDuplicateByRemovingMine(n.entryId, n.otherEntryId, grantShare);
          if (success) {
            card.remove();
            cards.delete(n.id);
            const i = recent.indexOf(n);
            if (i >= 0) recent.splice(i, 1);
            syncChrome();
          } else {
            card.querySelector('[data-status]').textContent = '⚠️ Something went wrong — try again.';
          }
        });
      }
      card.querySelector('[data-not-dup]').addEventListener('click', async () => { if (await setStatus(n, 'dismissed')) redraw(n); });
      return card;
    }

    card.innerHTML = `${body}<div class="notif-actions">${primary}${toggle}${extra}</div>${meta}`;
    card.querySelector('[data-toggle]').addEventListener('click', async () => {
      if (await setStatus(n, unread ? 'dismissed' : 'pending')) redraw(n);
    });
    // Taking a sender off your list also removes what they shared, so the card goes with it.
    const refuseSender = async (kind) => {
      const verb = kind === 'mute' ? 'Mute' : 'Block';
      const warning = kind === 'mute'
        ? 'Everything they have shared with you will disappear from your view, and you will not be told about new shares. They will not be told. You can undo this on your profile page.'
        : 'Everything shared between you will be removed, they will not be able to share with you again, and you will not show up when they search. They will not be told. You can undo this on your profile page.';
      if (!window.confirm(`${verb} this person? ${warning}`)) return;
      if (await AteWithMeStorage.blockUser(n.otherUserId, kind)) {
        card.remove();
        cards.delete(n.id);
        const i = recent.indexOf(n);
        if (i >= 0) recent.splice(i, 1);
        syncChrome();
      }
    };
    const muteBtn = card.querySelector('[data-mute]');
    const blockBtn = card.querySelector('[data-block]');
    if (muteBtn) muteBtn.addEventListener('click', () => refuseSender('mute'));
    if (blockBtn) blockBtn.addEventListener('click', () => refuseSender('block'));
    return card;
  }

  // ---------- the last 30 days ----------
  for (const n of recent) {
    const card = await buildCard(n);
    if (!card) continue;
    cards.set(n.id, card);
    listEl.appendChild(card);
  }
  syncChrome();

  toolbarEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    filter = b.dataset.filter;
    toolbarEl.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    syncChrome();
  });

  // Duplicates are left alone: marking one "read" would quietly decide it is not a duplicate.
  markAllBtn.addEventListener('click', async () => {
    markAllBtn.disabled = true;
    const unread = recent.filter((n) => isUnread(n) && !isDuplicate(n) && cards.has(n.id));
    await Promise.all(unread.map((n) => setStatus(n, 'dismissed')));
    for (const n of unread) await redraw(n);
    markAllBtn.disabled = false;
    syncChrome();
  });

  // ---------- older than that ----------
  if (archived.length) {
    archiveEl.hidden = false;
    archiveSummaryEl.textContent = `Archive — ${archived.length} older than ${WINDOW_DAYS} days`;
    let built = false;
    archiveEl.addEventListener('toggle', () => {
      if (!archiveEl.open || built) return;
      built = true;
      archiveListEl.innerHTML = archived.map((n) => {
        const link = n.entryId && (n.type === 'reaction' || n.type === 'shared_with_you' || n.type === 'entry_transferred' || n.type === 'on_this_day')
          ? `<a class="link-pill" href="entry-view.html?id=${encodeURIComponent(n.entryId)}">See it</a>`
          : '';
        return `<div class="notif-archive-row">
          <span class="notif-archive-msg">${escapeHtml(n.message)}</span>
          <span class="notif-meta">${escapeHtml(notifAgo(n.createdAt))}</span>${link}
        </div>`;
      }).join('');
    });
  }
});
