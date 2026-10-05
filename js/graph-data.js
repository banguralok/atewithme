// What the food graph needs besides the entries themselves — who each entry was
// shared with, when shared entries reached you, and the names of the people
// involved — plus the two bits of per-browser memory the graph keeps: when you
// last looked at it, and when you last waved away the feed nudge.
//
// Used by Stats (the graph) and by the feed (the "new in your graph" nudge), so
// both agree on what "new" means. All reads are rows the signed-in person may
// already read: their own shares in both directions, and directory names.
const AteWithMeGraphData = (() => {
  const visitKey = (meId) => `atewithme:graph-visit:${meId}`;
  const dismissKey = (meId) => `atewithme:graph-nudge-dismissed:${meId}`;

  function readMs(key) {
    try { return Number(localStorage.getItem(key)) || null; } catch (err) { return null; }
  }
  function writeMs(key, ms) {
    try { localStorage.setItem(key, String(ms)); } catch (err) { /* private mode: the memory just doesn't persist */ }
  }

  async function loadContext(entries, meId) {
    const isMine = (e) => !e.ownerId || e.ownerId === meId;
    const mine = entries.filter(isMine);

    const [outRows, inRows] = await Promise.all([AteWithMeStorage.listMyShares(), AteWithMeStorage.listSharesToMe()]);
    const outShares = new Map();
    const addOut = (entryId, userId) => {
      if (!outShares.has(entryId)) outShares.set(entryId, []);
      if (!outShares.get(entryId).includes(userId)) outShares.get(entryId).push(userId);
    };
    outRows.forEach((r) => {
      if (r.entryId) addOut(r.entryId, r.userId);
      else if (r.tripId) mine.filter((e) => e.tripId === r.tripId).forEach((e) => addOut(e.id, r.userId));
    });
    const sharedAt = new Map(inRows.map((r) => [r.entryId, r.createdAt]));

    const ids = new Set(entries.filter((e) => !isMine(e)).map((e) => e.ownerId));
    outShares.forEach((users) => users.forEach((u) => ids.add(u)));
    const directory = await AteWithMeStorage.getDirectoryEntries([...ids]);
    const names = new Map(directory.map((d) => [d.id, { name: d.name, avatar: d.avatar }]));
    return { outShares, sharedAt, names };
  }

  return {
    loadContext,
    getLastVisit: (meId) => readMs(visitKey(meId)),
    markVisit: (meId) => writeMs(visitKey(meId), Date.now()),
    getDismissed: (meId) => readMs(dismissKey(meId)),
    dismissNudge: (meId) => writeMs(dismissKey(meId), Date.now()),
    visitKey,
    dismissKey,
  };
})();
