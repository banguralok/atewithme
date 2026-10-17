// One-tap reactions — ❤️ 😋 🤤 — on an entry someone shared with you, and the
// "who reacted" strip on your own. The point is a fast, visible reply: the
// person who wrote the entry is told ("Priya loved your Pasta"), and a reply
// is what brings someone back to the app. Data access is in js/storage.js,
// the rules (who can react, who can see it, the notification) are in
// supabase/migrations/021_reactions.sql.
const AteWithMeReactions = (() => {
  const KINDS = [
    { id: 'love', emoji: '❤️', label: 'Loved it' },
    { id: 'yum', emoji: '😋', label: 'Looks delicious' },
    { id: 'want', emoji: '🤤', label: 'Want to try' },
  ];
  const BY_ID = Object.fromEntries(KINDS.map((k) => [k.id, k]));

  // entryId -> [{ id, entryId, userId, kind }]. What this person is allowed to see,
  // fetched once per entry; their own taps keep it current.
  const cache = new Map();
  const busy = new Set();
  let myIdPromise = null;
  const myId = () => { myIdPromise = myIdPromise || AteWithMeStorage.getCurrentUserId(); return myIdPromise; };

  const esc = (s) => {
    const d = document.createElement('div');
    d.textContent = (s === null || s === undefined) ? '' : String(s);
    // innerHTML alone leaves a literal quote mark untouched, which can break
    // out of an HTML attribute (title=/value=/data-*) wherever this text is
    // placed there rather than as plain content — so both quote styles are
    // encoded too, same as js/graph-view.js's hand-rolled escaper already does.
    return d.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  const track = (name, props) => { if (typeof AteWithMeTrack !== 'undefined') AteWithMeTrack.event(name, props); };
  const calm = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const kindOf = (k) => BY_ID[k] || { emoji: '❤️', label: 'Reacted' };

  async function load(entryIds) {
    const missing = entryIds.filter((id) => !cache.has(id));
    if (!missing.length) return;
    const rows = await AteWithMeStorage.listReactions(missing);
    missing.forEach((id) => cache.set(id, []));
    rows.forEach((r) => cache.get(r.entryId).push(r));
  }

  function mineFor(entryId, me) {
    return (cache.get(entryId) || []).find((r) => r.userId === me) || null;
  }

  // Sets, switches or takes back this person's reaction, and keeps the cache honest.
  async function react(entryId, kind) {
    if (busy.has(entryId)) return { ok: false, busy: true };
    busy.add(entryId);
    try {
      const me = await myId();
      const rows = cache.get(entryId) || [];
      const res = await AteWithMeStorage.toggleReaction(entryId, kind, mineFor(entryId, me));
      if (res === undefined) {
        cache.delete(entryId);   // whatever we believed may be wrong — look again next time
        return { ok: false };
      }
      const next = rows.filter((r) => r.userId !== me);
      if (res) next.push({ id: res.id, entryId, userId: me, kind: res.kind });
      cache.set(entryId, next);
      if (res) track('reaction_given', { kind: res.kind });
      return { ok: true, kind: res ? res.kind : null };
    } finally {
      busy.delete(entryId);
    }
  }

  function pop(el) {
    if (!el) return;
    el.classList.add('is-popping');
    setTimeout(() => el.classList.remove('is-popping'), 480);
    if (!calm() && navigator.vibrate) navigator.vibrate(10);
  }

  // ---------- one entry's page ----------

  async function mountEntry(slot, entry, opts) {
    if (!slot || !entry || !entry.id || entry.status !== 'complete') return;
    let o = opts || {};
    const me = await myId();
    await load([entry.id]);
    if (o.isOwner) {
      // The page only knows the people it is shared with; look up names for just the people who
      // reacted and are not among them (the directory is never downloaded whole).
      const known = new Set((o.directory || []).map((p) => p.id));
      const unknown = (cache.get(entry.id) || []).map((r) => r.userId).filter((id) => !known.has(id));
      if (unknown.length) {
        const more = await AteWithMeStorage.getDirectoryEntries(unknown);
        o = { ...o, directory: [...(o.directory || []), ...more] };
      }
      mountOwner(slot, entry, o);
    } else {
      mountRecipient(slot, entry, o, me);
    }
    // Having looked is the answer to "X reacted" and to "X shared this with you",
    // so the bell can settle.
    AteWithMeStorage.markEntryNotificationsSeen(entry.id);
  }

  function mountRecipient(slot, entry, o, me) {
    const who = o.ownerName || 'them';
    slot.innerHTML = `
      <div class="react-bar" role="group" aria-label="React to this meal">
        <span class="react-prompt">React</span>
        ${KINDS.map((k) => `<button type="button" class="react-btn" data-kind="${k.id}" aria-pressed="false"><span class="react-emoji" aria-hidden="true">${k.emoji}</span> ${k.label}</button>`).join('')}
      </div>
      <p class="react-note" role="status" aria-live="polite"></p>`;
    const bar = slot.querySelector('.react-bar');
    const note = slot.querySelector('.react-note');
    const current = () => { const r = mineFor(entry.id, me); return r ? r.kind : null; };
    const paint = (kind) => bar.querySelectorAll('.react-btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
    paint(current());

    bar.addEventListener('click', async (e) => {
      const b = e.target.closest('.react-btn');
      if (!b) return;
      const before = current();
      const next = before === b.dataset.kind ? null : b.dataset.kind;
      paint(next);                                   // instant: the tap should feel like it landed
      if (next) pop(b);
      note.classList.remove('error');
      note.textContent = '';
      const res = await react(entry.id, b.dataset.kind);
      if (res.busy) { paint(current()); return; }
      if (!res.ok) {
        paint(before);
        note.classList.add('error');
        note.textContent = "Couldn't send that — check your connection and try again.";
        return;
      }
      note.textContent = next ? `${who} will see this.` : 'Taken back.';
    });
  }

  function mountOwner(slot, entry, o) {
    const rows = (cache.get(entry.id) || []).slice();
    if (!rows.length) { slot.innerHTML = ''; return; }
    const people = new Map((o.directory || []).map((p) => [p.id, p]));
    slot.innerHTML = `
      <div class="react-strip" role="group" aria-label="Reactions to this meal">
        <span class="react-strip-title">Reactions</span>
        ${rows.map((r) => {
          const k = kindOf(r.kind);
          const p = people.get(r.userId) || {};
          return `<span class="react-person"><span aria-hidden="true">${k.emoji}</span> ${esc(p.name || 'Someone')}<span class="sr-only"> — ${esc(k.label)}</span></span>`;
        }).join('')}
      </div>`;
  }

  // ---------- the feed ----------
  // Cards carry data-entry-id / data-owner / data-complete (see entries-list.js).

  // Sits under the card's text, always on screen — the corner actions only appear
  // on hover, and a reply that has to be hunted for is not a quick one.
  function rowFor(card, create) {
    let row = card.querySelector('.entry-card-reactrow');
    if (!row && create) {
      row = document.createElement('div');
      row.className = 'entry-card-reactrow';
      card.appendChild(row);
    }
    return row;
  }

  function paintCard(card, me) {
    const id = card.dataset.entryId;
    const rows = cache.get(id) || [];

    if (card.dataset.owner === '1') {
      if (!rows.length) { const old = rowFor(card, false); if (old) old.remove(); return; }
      rowFor(card, true).innerHTML = KINDS
        .map((k) => ({ k, n: rows.filter((r) => r.kind === k.id).length }))
        .filter((x) => x.n > 0)
        .map(({ k, n }) => `<span class="react-chip" aria-label="${n} ${esc(k.label)}"><span aria-hidden="true">${k.emoji}</span> ${n}</span>`)
        .join('');
      return;
    }

    const row = rowFor(card, true);
    if (!row.querySelector('.react-quick')) {
      row.innerHTML = `
        <span class="react-prompt">React</span>
        <div class="react-quick" role="group" aria-label="React to this meal">
          ${KINDS.map((k) => `<button type="button" class="react-qbtn" data-kind="${k.id}" aria-pressed="false" aria-label="${esc(k.label)}" title="${esc(k.label)}">${k.emoji}</button>`).join('')}
        </div>`;
    }
    const mine = mineFor(id, me);
    row.querySelectorAll('.react-qbtn').forEach((b) => b.setAttribute('aria-pressed', String(!!mine && mine.kind === b.dataset.kind)));
  }

  async function decorateFeed(listEl) {
    if (!listEl) return;
    const me = await myId();
    const cards = [...listEl.querySelectorAll('.entry-card[data-entry-id]')].filter((c) => c.dataset.complete === '1');
    if (!cards.length) return;
    await load(cards.map((c) => c.dataset.entryId));
    cards.forEach((c) => { if (c.isConnected) paintCard(c, me); });
  }

  function flash(card, text) {
    const note = document.createElement('span');
    note.className = 'react-flash';
    note.setAttribute('role', 'status');
    note.textContent = text;
    (rowFor(card, true)).appendChild(note);
    setTimeout(() => note.remove(), 3000);
  }

  // Once per list: one listener for every quick-react button, present and future.
  function attachFeed(listEl) {
    listEl.addEventListener('click', async (e) => {
      const b = e.target.closest('.react-qbtn');
      if (!b) return;
      const card = b.closest('.entry-card');
      if (!card) return;
      const id = card.dataset.entryId;
      const me = await myId();
      const before = (mineFor(id, me) || {}).kind || null;
      const next = before === b.dataset.kind ? null : b.dataset.kind;
      card.querySelectorAll('.react-qbtn').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.kind === next)));
      if (next) pop(b);
      const res = await react(id, b.dataset.kind);
      if (!res.ok && !res.busy) flash(card, "Couldn't send that");
      paintCard(card, me);     // settle on what is actually true
    });
  }

  return { KINDS, mountEntry, decorateFeed, attachFeed };
})();
