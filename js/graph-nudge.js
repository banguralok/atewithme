// The feed's one nudge toward the food graph: "3 new connections in your graph".
//
// Two cases, never both at once:
//   - You have never opened the graph, and you have enough logged for it to say
//     something: "Your food graph is ready".
//   - You have, and since then (or since you waved the nudge away) new things
//     have joined it — a dish you logged, a place a friend shared, a new person.
//
// It only speaks when it has something to say: at least two new things, or one
// new person. It uses the same "new" the Stats page badge uses (a thing whose
// first meal was logged, or first shared with you, after the last look), so the
// number on the feed matches the number you find when you click through (on the
// same screen: a phone's graph reserves fewer seats for new things than a desktop's).
//
// Runs after the feed has drawn; the extra reads (your shares, a few names) are
// fetched once per page load and nothing here blocks the list.
const AteWithMeGraphNudge = (() => {
  const DISCOVERY_MIN_THINGS = 8;
  const MIN_NEW = 2;
  let contextPromise = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const MARK = `<svg viewBox="0 0 48 48" width="34" height="34" aria-hidden="true" focusable="false">
    <g stroke="currentColor" stroke-opacity=".5" stroke-width="1.5" fill="none" stroke-linecap="round"><path d="M24 24 11 13M24 24 37 15M24 24 33 38M24 24 12 35"/></g>
    <circle cx="24" cy="24" r="5.6" style="fill:var(--accent)"/>
    <circle cx="11" cy="13" r="3.6" style="fill:var(--kg-person)"/><circle cx="37" cy="15" r="3.6" style="fill:var(--kg-place)"/>
    <circle cx="33" cy="38" r="3.6" style="fill:var(--kg-dish)"/><circle cx="12" cy="35" r="3.6" style="fill:var(--kg-cuisine)"/>
  </svg>`;

  const ORDER = { person: 0, place: 1, dish: 2, cuisine: 3, taste: 4 };

  function namesLine(fresh) {
    const labels = fresh.map((n) => n.label);
    if (labels.length <= 2) return labels.join(' and ');
    return `${labels.slice(0, 2).join(', ')} and ${labels.length - 2} more`;
  }

  async function render(containerId, entries, meId) {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.style.display = 'none';
    if (typeof AteWithMeGraph === 'undefined' || typeof AteWithMeGraphData === 'undefined') return;
    if (entries.filter((e) => e.status === 'complete').length < 3) return;

    if (!contextPromise) contextPromise = AteWithMeGraphData.loadContext(entries, meId);
    const ctx = await contextPromise;
    const profile = (typeof AteWithMeProfile !== 'undefined' && AteWithMeProfile.get()) || {};
    const lastVisit = AteWithMeGraphData.getLastVisit(meId);
    const dismissed = AteWithMeGraphData.getDismissed(meId);
    const since = Math.max(lastVisit || 0, dismissed || 0) || null;
    const M = AteWithMeGraph.build(entries, {
      meId, meName: profile.name, meAvatar: profile.avatar, family: profile.familyMembers || [],
      names: ctx.names, outShares: ctx.outShares, sharedAt: ctx.sharedAt,
      scope: 'all', compact: window.innerWidth < 592, now: new Date(), lastVisit: since,
    });

    let title = null;
    let sub = '';
    let cta = 'See your graph';
    if (since) {
      const fresh = M.nodes.filter((n) => M.newIds.has(n.id))
        .sort((a, b) => ORDER[a.type] - ORDER[b.type] || b.count - a.count);
      const people = fresh.filter((n) => n.type === 'person').length;
      if (fresh.length >= MIN_NEW || people >= 1) {
        title = `${fresh.length} new connection${fresh.length === 1 ? '' : 's'} in your graph`;
        sub = namesLine(fresh);
      }
    } else if (M.level.size >= DISCOVERY_MIN_THINGS) {
      title = 'Your food graph is ready';
      sub = `${M.level.size} people, places and dishes, and how they connect.`;
      cta = 'Take a look';
    }
    if (!title) return;

    el.innerHTML = `
      <div class="graph-nudge-card" role="region" aria-label="Food graph">
        <span class="gn-mark" aria-hidden="true">${MARK}</span>
        <div class="gn-copy"><p class="gn-title">${esc(title)}</p><p class="gn-sub">${esc(sub)}</p></div>
        <a class="btn btn-sm btn-primary gn-cta" href="stats.html">${esc(cta)}</a>
        <button type="button" class="icon-btn gn-x" aria-label="Dismiss this for now">${(typeof AteWithMeIcons !== 'undefined') ? AteWithMeIcons.svg('x') : '×'}</button>
      </div>`;
    el.style.display = '';
    el.querySelector('.gn-x').addEventListener('click', () => {
      AteWithMeGraphData.dismissNudge(meId);
      el.style.display = 'none';
    });
  }

  return { render };
})();
