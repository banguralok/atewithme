// A stand-in for Supabase, for local development only. NEVER deployed.
//
// It replaces window.supabase before js/supabase-config.js runs, so the whole
// app talks to an in-memory copy of dev/seed.js instead of a real database.
// Nothing here reaches the network and nothing can reach the real project.
//
// Why not just point at a second Supabase project? Because the point of this
// harness is to test features that need three years of history across four
// countries and five households. Creating that for real would mean 1,200 rows
// of invented meals sitting in a live database forever, and they would end up
// in the Insights numbers that exist to measure whether REAL people come back.
//
// Filters are really applied (eq / in / order / limit), because a stub that
// ignores them makes every test pass whether the query is right or not.
(function () {
  const seed = window.__ATEWITHME_SEED__;
  if (!seed) {
    console.error('[demo] dev/seed.js must load before dev/fake-supabase.js');
    return;
  }

  const ME = seed.me;
  // The version of the Terms and Privacy Policy (js/auth.js AteWithMeLegal.VERSION; tests/legal-gate.test.mjs keeps them equal).
  const LEGAL_VERSION = '2026-12-06';
  // A few disposable-mail services, so the demo shows what a refused address looks like (migration 041 holds the real list).
  const DEMO_DISPOSABLE = /@([a-z0-9-]+\.)*(mailinator|guerrillamail|yopmail|10minutemail)\.com$/i;

  const TABLES = {
    profiles: [{
      id: ME, name: 'Alok', avatar: '😋',
      birthday: '2000-09-12', anniversary: '2000-02-14',   // a month and a day only; 2000 is the placeholder year
      home_address: null, home_coords: null, family_members: [],
      ranking_order: [], created_at: '2024-01-01T00:00:00Z', updated_at: new Date().toISOString(),
    }],
    admins: [{ user_id: ME }],
    profile_directory: seed.households.map((h) => ({ id: h.id, name: h.name, avatar: '🧑' })),
    entries: seed.entries.slice(),
    trips: seed.trips.slice(),
    wishlist: seed.wishes.slice(),
    shares: (seed.shares || []).slice(),
    notifications: [],
    blocks: [],
    reports: [],
    sender_trust: [],
    reactions: [],
    events: [],
    entry_signatures: [],
    // Migration 038. The demo person has already agreed; ?demo=agree starts as someone who has not (see below).
    legal_acceptances: [{ user_id: ME, version: LEGAL_VERSION, min_age: 18, source: 'agree_page', accepted_at: '2026-11-07T00:00:00Z' }],
  };

  // Writes survive a page load (per browser tab), so a flow that saves and then
  // navigates — capture → story, delete → list — can be exercised for real.
  // Close the tab, or call window.__demoReset(), to get the seed back.
  const PERSIST_KEY = '__atewithme_demo';
  try {
    const saved = sessionStorage.getItem(PERSIST_KEY);
    if (saved) Object.assign(TABLES, JSON.parse(saved));
  } catch (err) { /* private mode: just no persistence */ }
  function persist() {
    try { sessionStorage.setItem(PERSIST_KEY, JSON.stringify(TABLES)); } catch (err) { /* quota: fine */ }
  }

  // Photos that cannot be shown (audit item 1.5), so the entry page can be judged in the demo. The storage stub
  // below answers by the file's name: demo/missing-* does not exist, demo/flaky-* cannot be linked at first and
  // works from the fifth request on, demo/broken-* is linked but the picture will not load.
  [
    ['demo-photo-missing', 'Demo: every photo file is gone', ['demo/missing-1.jpg', 'demo/missing-2.jpg']],
    ['demo-photo-mixed', 'Demo: one photo file is gone, two are fine', ['demo/seed-1.jpg', 'demo/missing-3.jpg', 'demo/seed-2.jpg']],
    ['demo-photo-flaky', 'Demo: photo links fail at first', ['demo/flaky-1.jpg', 'demo/seed-3.jpg']],
    ['demo-photo-broken', 'Demo: the picture will not load', ['demo/broken-1.jpg', 'demo/broken-2.jpg']],
    ['demo-photo-fine', 'Demo: three good photos', ['demo/seed-4.jpg', 'demo/seed-5.jpg', 'demo/seed-6.jpg']],
  ].forEach(([id, food, paths], i) => {
    if (TABLES.entries.some((e) => e.id === id)) return;
    const template = TABLES.entries.find((e) => e.owner_id === ME);
    TABLES.entries.push({
      ...template, id, food, ate_on: `2026-09-${String(10 - i).padStart(2, '0')}`, status: 'complete',
      photos: paths.map((path, k) => ({ path, width: 800, height: 600, caption: k === 1 ? 'Second photo, with a caption' : null })),
      videos: [],
    });
  });
  // The real app signs you out after 15 idle minutes (js/idle-timeout.js, which reads a
  // timestamp in localStorage). In the demo that must never fire: the fake sign-out can't
  // really end a session (it lives in a variable that resets on every page load), so coming
  // back to the demo after a break used to bounce login.html <-> entries.html forever.
  // This harness loads before idle-timeout.js, so keeping the stamp fresh is enough.
  // (?demo=idle turns this off, so the real 15-minute behaviour can be tested.)
  const ACTIVITY_KEY = 'bb_last_activity';
  try { if (new URLSearchParams(window.location.search).get('demo') === 'idle') sessionStorage.setItem('__atewithme_demo_real_idle', '1'); if (new URLSearchParams(window.location.search).get('demo') === 'in') sessionStorage.removeItem('__atewithme_demo_real_idle'); } catch (err) { /* */ }
  let realIdle = false;
  try { realIdle = sessionStorage.getItem('__atewithme_demo_real_idle') === '1'; } catch (err) { /* */ }
  const stampActivity = () => { if (realIdle) return; try { localStorage.setItem(ACTIVITY_KEY, String(Date.now())); } catch (err) { /* */ } };
  stampActivity();
  setInterval(stampActivity, 20000);

  // The food graph remembers, per browser, when it was last looked at and when its feed
  // nudge was dismissed. A demo should open in the pitch state — the feed saying "3 new
  // connections in your graph" — so the first load seeds a "last looked" date from a while
  // back (once; real use afterwards moves it), and a reset puts it back.
  const GRAPH_KEYS = [`atewithme:graph-visit:${ME}`, `atewithme:graph-nudge-dismissed:${ME}`];
  function seedGraphMemory() {
    try { if (!localStorage.getItem(GRAPH_KEYS[0])) localStorage.setItem(GRAPH_KEYS[0], String(Date.parse('2026-05-01T00:00:00Z'))); } catch (err) { /* */ }
  }
  seedGraphMemory();
  window.__demoReset = () => {
    try { sessionStorage.removeItem(PERSIST_KEY); GRAPH_KEYS.forEach((k) => localStorage.removeItem(k)); } catch (err) { /* */ }
    window.location.reload();
  };

  // A few people have reacted to Alok's latest meals, so the owner's side of
  // reactions (the strip on an entry, the chips on the feed, the notification)
  // has something to show.
  (function seedReactions() {
    if (TABLES.reactions.some((r) => r.id === 'demo-reaction-0')) return;   // already seeded (state survives a reload)
    const latest = seed.entries
      .filter((e) => e.owner_id === ME && e.status === 'complete')
      .sort((a, b) => String(b.ate_on).localeCompare(String(a.ate_on)))
      .slice(0, 3);
    const [priya, ayaan, mehtas] = seed.households.slice(1);
    [[latest[0], priya, 'love'], [latest[0], ayaan, 'yum'], [latest[1], mehtas, 'want'], [latest[2], priya, 'yum']]
      .forEach(([entry, who, kind], i) => {
        if (!entry || !who) return;
        TABLES.reactions.push({ id: `demo-reaction-${i}`, entry_id: entry.id, user_id: who.id, kind, created_at: new Date().toISOString() });
      });
    const fromPriya = (TABLES.shares || []).find((s) => s.shared_by === (priya && priya.id) && s.shared_with === ME);
    const sharedEntry = fromPriya && seed.entries.find((e) => e.id === fromPriya.entry_id);
    if (sharedEntry) {
      TABLES.notifications.push({
        id: 'demo-share-note', user_id: ME, type: 'shared_with_you', entry_id: sharedEntry.id, other_user_id: priya.id,
        message: `👥 ${priya.name} shared ${sharedEntry.food} with you`, status: 'pending', created_at: new Date().toISOString(),
      });
    }
    // Already read but still in the list (last 30 days), and two from before that: one read,
    // one never opened — the archive, which must not light the bell.
    const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();
    if (latest[2] && priya) {
      TABLES.notifications.push({ id: 'demo-recent-read', user_id: ME, type: 'reaction', entry_id: latest[2].id, other_user_id: priya.id,
        message: `😋 ${priya.name} thinks your ${latest[2].food} looks delicious`, status: 'actioned', created_at: ago(3) });
    }
    if (latest[1] && ayaan) {
      TABLES.notifications.push({ id: 'demo-old-read', user_id: ME, type: 'reaction', entry_id: latest[1].id, other_user_id: ayaan.id,
        message: `🤤 ${ayaan.name} wants to try your ${latest[1].food}`, status: 'actioned', created_at: ago(45) });
      TABLES.notifications.push({ id: 'demo-old-unread', user_id: ME, type: 'shared_with_you', entry_id: latest[1].id, other_user_id: ayaan.id,
        message: `👥 ${ayaan.name} shared ${latest[1].food} with you`, status: 'pending', created_at: ago(40) });
    }
    if (latest[0] && priya) {
      TABLES.notifications.push({
        id: 'demo-reaction-note', user_id: ME, type: 'reaction', entry_id: latest[0].id, other_user_id: priya.id,
        message: `❤️ ${priya.name} loved your ${latest[0].food}`, status: 'pending', created_at: new Date().toISOString(),
      });
    }
  })();

  // Row Level Security, imitated: the app should only ever see its own rows
  // plus anything explicitly shared. Without this the demo would show one
  // household five families' meals and every "is this scoped right" test
  // would pass for the wrong reason.
  function visible(table, rows) {
    // The directory holds only me and my connections (migration 034): people I share with (accepted,
    // either direction), whoever has an offer waiting for me, people I blocked or muted, and people I
    // always accept. Everyone else is simply absent.
    if (table === 'profile_directory') {
      const known = new Set([ME]);
      (TABLES.shares || []).forEach((sh) => {
        const status = sh.status || 'accepted';
        if (status === 'accepted') {
          if (sh.shared_with === ME) known.add(sh.shared_by);
          if (sh.shared_by === ME) known.add(sh.shared_with);
        } else if (status === 'pending' && sh.shared_with === ME) known.add(sh.shared_by);
      });
      (TABLES.blocks || []).forEach((b) => known.add(b.blocked_id));
      (TABLES.sender_trust || []).forEach((t) => { if (t.recipient_id === ME) known.add(t.sender_id); });
      return rows.filter((r) => known.has(r.id));
    }
    if (table !== 'entries') return rows;
    const sharedIds = new Set(TABLES.shares.filter((s) => s.shared_with === ME && (s.status || 'accepted') === 'accepted').map((s) => s.entry_id));
    const refused = new Set((TABLES.blocks || []).map((b) => b.blocked_id));   // people I muted or blocked
    return rows.filter((r) => r.owner_id === ME || (sharedIds.has(r.id) && !refused.has(r.owner_id)));
  }

  // SQL LIKE as the database reads it (see tests/helpers/fake-client.mjs).
  function likeToRegExp(pattern) {
    let re = '^';
    for (let i = 0; i < pattern.length; i += 1) {
      const c = pattern[i];
      const lit = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (c === '\\' && i + 1 < pattern.length) { i += 1; re += lit(pattern[i]); }
      else if (c === '%') re += '.*';
      else if (c === '_') re += '.';
      else re += lit(c);
    }
    return new RegExp(`${re}$`, 'is');
  }

  function matches(row, filters) {
    return filters.every((f) => {
      const value = row[f.col];
      if (f.op === 'eq') return String(value) === String(f.val);
      if (f.op === 'neq') return String(value) !== String(f.val);
      if (f.op === 'ilike') return likeToRegExp(f.val).test(String(value === null || value === undefined ? '' : value));
      if (f.op === 'in') return (f.val || []).map(String).includes(String(value));
      if (f.op === 'is') return f.val === null ? (value === null || value === undefined) : value === f.val;
      if (f.op === 'gte') return value >= f.val;
      if (f.op === 'lte') return value <= f.val;
      if (f.op === 'gt') return value > f.val;
      if (f.op === 'lt') return value < f.val;
      return true;
    });
  }

  function query(table) {
    const filters = [];
    let order = null;
    let limit = null;
    let rangeFrom = null;
    let rangeTo = null;
    let pending = null;
    let mode = 'select';

    const api = {
      select() { return api; },
      eq(col, val) { filters.push({ col, val, op: 'eq' }); return api; },
      neq(col, val) { filters.push({ col, val, op: 'neq' }); return api; },
      ilike(col, val) { filters.push({ col, val, op: 'ilike' }); return api; },
      in(col, val) { filters.push({ col, val, op: 'in' }); return api; },
      is(col, val) { filters.push({ col, val, op: 'is' }); return api; },
      gte(col, val) { filters.push({ col, val, op: 'gte' }); return api; },
      lte(col, val) { filters.push({ col, val, op: 'lte' }); return api; },
      gt(col, val) { filters.push({ col, val, op: 'gt' }); return api; },
      lt(col, val) { filters.push({ col, val, op: 'lt' }); return api; },
      range(from, to) { rangeFrom = from; rangeTo = to; return api; },
      not() { return api; },
      filter() { return api; },
      order(col, opts) { order = { col, asc: !(opts && opts.ascending === false) }; return api; },
      limit(n) { limit = n; return api; },

      insert(payload) {
        mode = 'insert';
        const rows = Array.isArray(payload) ? payload : [payload];
        pending = rows.map((r) => Object.assign({
          id: crypto.randomUUID ? crypto.randomUUID() : `demo-${Math.random().toString(36).slice(2)}`,
          status: (table === 'wishlist' || table === 'reports') ? 'open' : r.status,
          created_at: new Date().toISOString(),
        }, r));
        if (table === 'shares') {
          // Migration 032: a share from someone the recipient has not said "always" to is an offer.
          pending.forEach((r) => {
            const known = (TABLES.shares || []).some((s) => s.shared_by === r.shared_by && s.shared_with === r.shared_with);
            r.status = r.shared_by === ME ? (known ? 'accepted' : 'pending') : (r.status || 'accepted');
          });
        }
        TABLES[table] = (TABLES[table] || []).concat(pending);
        persist();
        return api;
      },
      upsert(payload) {
        mode = 'upsert';
        const rows = Array.isArray(payload) ? payload : [payload];
        rows.forEach((r) => {
          const list = TABLES[table] || (TABLES[table] = []);
          const i = list.findIndex((x) => x.id === r.id);
          if (i >= 0) list[i] = Object.assign({}, list[i], r);
          else list.push(r);
        });
        pending = rows;
        persist();
        return api;
      },
      update(payload) { mode = 'update'; pending = payload; return api; },
      delete() { mode = 'delete'; return api; },

      single() {
        const rows = api._run();
        const row = rows[0] || null;
        return Promise.resolve({ data: row, error: row ? null : { message: 'no rows' } });
      },
      maybeSingle() {
        return Promise.resolve({ data: api._run()[0] || null, error: null });
      },
      then(res, rej) {
        const rows = api._run();
        const st = demoStats();
        st.requests += 1;
        if (table === 'entries') st.entryRows += rows.length;
        if (table === 'profile_directory') st.directoryRows += rows.length;
        return Promise.resolve({ data: rows, error: null, count: rows.length }).then(res, rej);
      },

      _run() {
        const list = TABLES[table] || [];
        if (mode === 'update') {
          const hit = list.filter((r) => matches(r, filters));
          hit.forEach((r) => Object.assign(r, pending));
          persist();
          return hit;
        }
        if (mode === 'delete') {
          const keep = list.filter((r) => !matches(r, filters));
          const removed = list.filter((r) => matches(r, filters));
          TABLES[table] = keep;
          persist();
          return removed;
        }
        if (mode === 'insert' || mode === 'upsert') return pending || [];

        let rows = visible(table, list).filter((r) => matches(r, filters));
        if (order) {
          rows = rows.slice().sort((a, b) => {
            const x = a[order.col];
            const y = b[order.col];
            if (x === y) return 0;
            return (x > y ? 1 : -1) * (order.asc ? 1 : -1);
          });
        }
        if (rangeFrom !== null) rows = rows.slice(rangeFrom, rangeTo + 1);
        if (limit) rows = rows.slice(0, limit);
        // The real API returns at most 1,000 rows per request (Supabase's default) and
        // says nothing when it cuts a list short. The demo behaves the same way, so a
        // page that forgets to ask for the rest shows the bug here too, instead of
        // working in the demo and failing for the first heavy user. Set
        // window.__demoMaxRows (e.g. 100000) to switch it off while experimenting.
        const cap = (typeof window.__demoMaxRows === 'number') ? window.__demoMaxRows : 1000;
        if (rows.length > cap) rows = rows.slice(0, cap);
        return rows;
      },
    };
    return api;
  }

  // ---- aggregate recommendations, the same rule the real view uses ----
  // A place only appears once at least three DIFFERENT households have
  // logged it, and only counts and averages come back — never who, never
  // when, never anyone's notes.
  function placeReputation(city) {
    const byPlace = new Map();
    TABLES.entries.forEach((e) => {
      if (e.status !== 'complete' || !e.place_name || !e.rating) return;
      if (city && String(e.city || '').toLowerCase() !== String(city).toLowerCase()) return;
      const key = e.place_name.trim().toLowerCase();
      if (!byPlace.has(key)) {
        byPlace.set(key, { place_name: e.place_name, city: e.city, country: e.country, cuisine: e.cuisine, owners: new Set(), ratings: [] });
      }
      const rec = byPlace.get(key);
      rec.owners.add(e.owner_id);
      rec.ratings.push(e.rating);
    });
    return Array.from(byPlace.values())
      .filter((r) => r.owners.size >= 3)
      .map((r) => ({
        place_name: r.place_name,
        city: r.city,
        country: r.country,
        cuisine: r.cuisine,
        households: r.owners.size,
        meals: r.ratings.length,
        avg_rating: Math.round((r.ratings.reduce((a, b) => a + b, 0) / r.ratings.length) * 10) / 10,
      }))
      .sort((a, b) => b.avg_rating - a.avg_rating || b.households - a.households);
  }

  // Migration 035: the admin's speed limits. Same keys, numbers and wording as the migration, so the page can be
  // judged in the demo; the stub applies the database's own rules to what the admin types.
  const LIMIT_DEFAULTS = [
    ['entries', 'Meals logged', 'New entries one person can create. Saving changes to an entry that already exists never counts, so editing and autosave are unaffected. Importing a journal creates many entries at once; if an import is stopped by this limit, importing the same file again later skips what is already in.', 'hour_day', 'refuse', true, 1000, 3000, null, 4, 12],
    ['reactions', 'Reactions', 'Reactions one person can leave on other people\'s entries. Each one sends the owner a notification.', 'hour_day', 'refuse', true, 60, 300, null, 3, 9],
    ['offers_per_person', 'Shares to the same person', 'Entries and trips one person can share with one other person. Stops a pile of requests landing on a single recipient.', 'hour_day', 'refuse', true, 30, 60, null, 2, 5],
    ['new_people_shares', 'New people shared with', 'Different people one person can start sharing with in a day. A brand-new account (under a day old) gets the lower number. More entries for someone already shared with today do not count.', 'day_newaccount', 'refuse', true, null, 20, 5, null, 3],
    ['new_people_invites', 'New people invited', 'Different phone numbers or emails one person can invite in a day. A brand-new account gets the lower number.', 'day_newaccount', 'refuse', true, null, 20, 5, null, 1],
    ['reports', 'Reports', 'Reports one person can file about other people in a day.', 'day', 'refuse', true, null, 20, null, null, 0],
    ['wishlist', 'Want-to-try items', 'Items one person can add to their Want to Try list.', 'hour_day', 'refuse', true, 100, 500, null, 2, 5],
    ['trips', 'Trips', 'Trips one person can create.', 'hour_day', 'refuse', true, 30, 100, null, 1, 2],
    ['place_notes', 'Place notes', 'Notes one person can start on places. Editing a note that exists never counts.', 'hour_day', 'refuse', true, 100, 500, null, 1, 3],
    ['invites_total', 'Invitations created', 'Invitation records one person can create (one for each time they invite someone to see an entry). The number of different new people is limited separately above.', 'hour_day', 'refuse', true, 100, 500, null, 2, 4],
    ['duplicate_reports', 'Duplicate reports', 'Possible-duplicate notices one person\'s app can raise about entries shared with them. Raised automatically when a page opens, so keep this generous.', 'hour_day', 'refuse', true, 200, 1000, null, 6, 21],
    ['events', 'Usage events', 'The anonymous usage counts the app sends about itself. Over the limit they are dropped silently, so the app never shows an error.', 'hour_day', 'drop', true, 300, 2000, null, 11, 40],
    ['ai_per_day', 'AI requests', 'AI requests one person can make in a day (the day resets at 00:00 UTC). This cannot be switched off: the AI key is shared and paid for.', 'day', 'refuse', false, null, 5, null, null, 4],
  ];
  // Migration 037: how long a waiting invitation or share can still be used. Same keys, days and wording as the migration.
  const EXPIRY_DEFAULTS = [
    ['invite_expiry', 'Invitations expire after', 'How long an invitation to join (the link, or the email or phone number someone was invited by) can still be opened. After that it stops working and the person has to be invited again. Switched off, invitations never expire. A change applies to invitations already waiting.', 30, 3, 12],
    ['offer_expiry', 'Waiting shares expire after', 'How long a shared entry that nobody has answered stays in the person\'s bell. After that it is removed quietly (the sender is not told) and can be shared again. Entries someone accepted never expire. Switched off, they never expire. A change applies to shares already waiting.', 60, 2, 41],
  ];
  function limitRows() {
    if (!TABLES.rate_limits) {
      const none = { days: null, default_days: null, waiting_count: null, oldest_days: null };
      TABLES.rate_limits = LIMIT_DEFAULTS.map(([key, label, description, windows, mode, can_disable, per_hour, per_day, na, busiest_hour, busiest_day], i) => ({
        key, label, description, windows, mode, can_disable, enabled: true, per_hour, per_day, new_account_per_day: na,
        default_per_hour: per_hour, default_per_day: per_day, default_new_account_per_day: na,
        busiest_hour, busiest_day, sort_order: i, updated_at: new Date().toISOString(), updated_by_name: null, ...none,
      })).concat(EXPIRY_DEFAULTS.map(([key, label, description, days, waiting, oldest], i) => ({
        key, label, description, windows: 'days', mode: 'refuse', can_disable: true, enabled: true,
        per_hour: null, per_day: null, new_account_per_day: null, default_per_hour: null, default_per_day: null, default_new_account_per_day: null,
        busiest_hour: null, busiest_day: null, days, default_days: days, waiting_count: waiting, oldest_days: oldest,
        sort_order: LIMIT_DEFAULTS.length + i, updated_at: new Date().toISOString(), updated_by_name: null,
      })));
      TABLES.rate_limit_changes = [];
    }
    return TABLES.rate_limits;
  }
  function logLimitChange(row, before, after) {
    TABLES.rate_limit_changes.unshift({ changed_at: new Date().toISOString(), key: row.key, label: row.label, changed_by_name: 'Alok', old_values: before, new_values: after });
  }
  const limitValues = (r) => (r.windows === 'days'
    ? { enabled: r.enabled, days: r.days }
    : { enabled: r.enabled, per_hour: r.per_hour, per_day: r.per_day, new_account_per_day: r.new_account_per_day });

  // Push notification choices (migration 054): kept for the session so the settings card can be seen working.
  const PUSH_PREFS = { activity: true, nudges: true, memories: true, places: false, quiet_start: 21, quiet_end: 8, tz: 'UTC' };
  const RPC = {
    // Migration 047: with the requirement on, a session that has not passed the code step is not an admin.
    // (migration 055: an admin account has no journal, so the demo person is an ordinary person unless the link says ?demo=admin)
    bb_my_access: () => [{ is_admin: demoIsAdmin() && !(MFA.required && MFA.level !== 'aal2') }],
    admin_second_factor_state: () => [{ required: MFA.required, enrolled: hasVerifiedFactor(), level: MFA.level }],
    admin_set_second_factor_required: (a) => {
      if (MFA.required && MFA.level !== 'aal2') throw new Error('admin_required');
      if (MFA.level !== 'aal2') throw new Error('second_step_required');
      if (a.p_on === true && !hasVerifiedFactor()) throw new Error('no_authenticator_set_up');
      MFA.required = a.p_on === true; saveMfa();
      return null;
    },
    admin_list_rate_limits: () => limitRows().map((r) => ({ ...r })),
    admin_rate_limit_changes: () => { limitRows(); return TABLES.rate_limit_changes.slice(0, 40); },
    admin_set_rate_limit: (a) => {
      const row = limitRows().find((r) => r.key === a.p_key);
      if (!row) throw new Error('no such limit');
      if (row.windows === 'days') throw new Error('this is an expiry setting: change it with admin_set_expiry');
      const enabled = a.p_enabled !== false;
      if (!enabled && !row.can_disable) throw new Error('this limit cannot be switched off');
      const inRange = (n) => n === null || n === undefined || (Number.isInteger(n) && n >= 1 && n <= 100000);
      if (row.windows === 'hour_day') {
        if (a.p_per_hour == null || a.p_per_day == null || a.p_new_account_per_day != null) throw new Error('this limit needs an hourly and a daily number');
        if (a.p_per_hour > a.p_per_day) throw new Error('the hourly number cannot be above the daily number');
      } else if (row.windows === 'day') {
        if (a.p_per_day == null || a.p_per_hour != null || a.p_new_account_per_day != null) throw new Error('this limit needs a daily number only');
      } else {
        if (a.p_per_day == null || a.p_new_account_per_day == null || a.p_per_hour != null) throw new Error('this limit needs a daily number and a number for new accounts');
        if (a.p_new_account_per_day > a.p_per_day) throw new Error('the number for new accounts cannot be above the daily number');
      }
      if (row.key === 'ai_per_day' && a.p_per_day > 1000) throw new Error('at most 1000 AI requests a day');
      if (![a.p_per_hour, a.p_per_day, a.p_new_account_per_day].every(inRange)) throw new Error('numbers must be between 1 and 100000');
      const before = limitValues(row);
      Object.assign(row, { enabled, per_hour: a.p_per_hour, per_day: a.p_per_day, new_account_per_day: a.p_new_account_per_day, updated_by_name: 'Alok', updated_at: new Date().toISOString() });
      if (JSON.stringify(before) !== JSON.stringify(limitValues(row))) logLimitChange(row, before, limitValues(row));
      persist();
      return null;
    },
    admin_set_expiry: (a) => {
      const row = limitRows().find((r) => r.key === a.p_key);
      if (!row || row.windows !== 'days') throw new Error('no such expiry setting');
      if (!Number.isInteger(a.p_days) || a.p_days < 7 || a.p_days > 3650) throw new Error('days must be a whole number from 7 to 3650');
      const before = limitValues(row);
      Object.assign(row, { enabled: a.p_enabled !== false, days: a.p_days, updated_by_name: 'Alok', updated_at: new Date().toISOString() });
      if (JSON.stringify(before) !== JSON.stringify(limitValues(row))) logLimitChange(row, before, limitValues(row));
      persist();
      return null;
    },
    admin_reset_rate_limit: (a) => {
      const row = limitRows().find((r) => r.key === a.p_key);
      if (!row) throw new Error('no such limit');
      const before = limitValues(row);
      Object.assign(row, { enabled: true, per_hour: row.default_per_hour, per_day: row.default_per_day, new_account_per_day: row.default_new_account_per_day, days: row.default_days, updated_by_name: 'Alok', updated_at: new Date().toISOString() });
      if (JSON.stringify(before) !== JSON.stringify(limitValues(row))) logLimitChange(row, before, limitValues(row));
      persist();
      return null;
    },
    // Migration 031: a mute hides their entries; a block also ends every share between us.
    block_user: (args) => {
      const kind = args && args.p_kind === 'mute' ? 'mute' : 'block';
      TABLES.sender_trust = (TABLES.sender_trust || []).filter((t) => t.sender_id !== args.p_user);   // a block or mute ends "always accept"
      TABLES.blocks = (TABLES.blocks || []).filter((b) => b.blocked_id !== args.p_user)
        .concat([{ blocker_id: ME, blocked_id: args.p_user, kind, created_at: new Date().toISOString() }]);
      if (kind === 'block') {
        TABLES.shares = TABLES.shares.filter((s) => !((s.shared_by === args.p_user && s.shared_with === ME) || (s.shared_by === ME && s.shared_with === args.p_user)));
      }
      persist();
      return null;
    },
    // Migration 032: accept or decline an offer.
    accept_share: (args) => {
      const row = TABLES.shares.find((s) => s.entry_id === args.p_entry && s.shared_with === ME && s.status === 'pending');
      if (!row) return null;
      row.status = 'accepted';
      if (args.p_always) {
        TABLES.sender_trust = (TABLES.sender_trust || []).concat([{ recipient_id: ME, sender_id: row.shared_by, created_at: new Date().toISOString() }]);
        TABLES.shares.filter((s) => s.shared_with === ME && s.shared_by === row.shared_by && s.status === 'pending').forEach((s) => { s.status = 'accepted'; });
      }
      TABLES.notifications = TABLES.notifications.filter((n) => !(n.type === 'share_request' && n.entry_id === args.p_entry));
      persist();
      return null;
    },
    decline_share: (args) => {
      const row = TABLES.shares.find((s) => s.entry_id === args.p_entry && s.shared_with === ME);
      if (!row) return null;
      if (args.p_block) return RPC.block_user({ p_user: row.shared_by, p_kind: 'block' });
      row.status = 'declined';
      TABLES.notifications = TABLES.notifications.filter((n) => !(n.type === 'share_request' && n.entry_id === args.p_entry));
      persist();
      return null;
    },
    admin_list_reports: () => (TABLES.reports || []).map((r) => {
      const name = (id) => ((TABLES.profile_directory || []).find((p) => p.id === id) || {}).name;
      return { ...r, reporter_name: name(r.reporter_id) || 'Someone', reported_name: name(r.reported_id) || 'A removed account' };
    }),
    admin_resolve_report: (args) => {
      const r = (TABLES.reports || []).find((x) => x.id === args.p_id);
      if (r) r.status = args.p_action === 'dismiss' ? 'dismissed' : 'actioned';
      persist();
      return null;
    },
    bb_recommend_places: (args) => placeReputation(args && args.target_city),
    claim_pending_invites: () => [],
    register_push_device: (a) => { window.__demoPushDevice = a; return null; },
    remove_push_device: () => { window.__demoPushDevice = null; return null; },
    get_notification_prefs: () => [PUSH_PREFS],
    set_notification_prefs: (a) => { Object.assign(PUSH_PREFS, { activity: a.p_activity, nudges: a.p_nudges, memories: a.p_memories, places: a.p_places, quiet_start: a.p_quiet_start, quiet_end: a.p_quiet_end, tz: a.p_tz }); return null; },
    // Migrations 041 and 042: the two cards at the bottom of the Insights page.
    admin_abuse_signals: () => [
      { kind: 'share_burst', subject: 'Sample Sender (1a2b3c4d)', detail: '34 shares in the last hour', n: 34, latest: new Date().toISOString() },
      { kind: 'new_account_burst', subject: 'wave-domain.test', detail: '6 new accounts in the last day from this email domain', n: 6, latest: new Date().toISOString() },
    ],
    admin_list_audit_log: () => [
      { at: new Date().toISOString(), actor: ME, actor_name: 'Alok', action: 'limit.changed', subject: 'reactions', detail: { was: { enabled: true, per_hour: 60, per_day: 300 }, now: { enabled: true, per_hour: 61, per_day: 301 } } },
      { at: new Date(Date.now() - 3600000).toISOString(), actor: ME, actor_name: 'Alok', action: 'role.insert', subject: '5e6f7a8b', detail: { role: 'power' } },
      { at: new Date(Date.now() - 86400000).toISOString(), actor: null, actor_name: null, action: 'admin.added', subject: ME, detail: {} },
    ],
    // Migration 045: how many meals the person can see and a fingerprint of all of them. The app downloads the journal only when this
    // changes (js/storage.js); window.__demoStats.entryRows shows how many rows a page load really downloaded.
    journal_digest: () => {
      const rows = visible('entries', TABLES.entries).slice().sort((a, b) => (a.id < b.id ? -1 : 1));
      const text = JSON.stringify(rows);
      let h = 5381;
      for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
      return [{ n: rows.length, digest: String(h) }];
    },
    // The run log: the daily deletion run (nothing was due), and the AI model's health lines (migration 048). ?demo=ai-model-gone shows the warning.
    admin_last_job_runs: (a) => {
      const midnight = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
      if (a && a.p_job === 'ai-model') {
        let gone = false;
        try { gone = sessionStorage.getItem('__atewithme_demo_aimodel') === 'gone'; } catch (err) { /* */ }
        return gone ? [{ triggered_by: 'app', dry_run: false, started_at: new Date(Date.now() - 3 * 3600000).toISOString(), finished_at: new Date(Date.now() - 3 * 3600000).toISOString(), ok: false, due: null, processed: null, failed: null,
          error: 'The model "gemini-3.6-flash" was not found, and no fallback model is set, so AI requests are failing.' }] : [];
      }
      return [{ triggered_by: 'cron', dry_run: false, started_at: midnight, finished_at: midnight, ok: true, due: 0, processed: 0, failed: 0, error: null }];
    },
    // Migration 038: what the agreement page calls.
    accept_legal_terms: (a) => {
      if (a.p_version !== LEGAL_VERSION) throw new Error('legal_version_stale');
      if (a.p_age_confirmed !== true || a.p_terms_agreed !== true) throw new Error('legal_confirmation_required');
      if (!TABLES.legal_acceptances.some((r) => r.user_id === ME && r.version === LEGAL_VERSION)) {
        TABLES.legal_acceptances.push({ user_id: ME, version: LEGAL_VERSION, min_age: 18, source: 'agree_page', accepted_at: new Date().toISOString() });
      }
      persist();
      return null;
    },
    admin_overview: () => [{
      people: seed.households.length,
      people_with_entries: seed.households.length,
      entries: TABLES.entries.length,
      entries_last_7: 6, active_last_7: 3, active_last_30: 5,
    }],
    admin_retention: () => [
      { window_days: 7, cohort: 5, returned: 4, pct: 80 },
      { window_days: 30, cohort: 5, returned: 3, pct: 60 },
    ],
    admin_funnel: () => [
      { step_order: 1, step: 'Opened 8w/me', people: 5 },
      { step_order: 2, step: 'Opened a new-entry page', people: 5 },
      { step_order: 3, step: 'Started an entry', people: 5 },
      { step_order: 4, step: 'Finished an entry', people: 5 },
      { step_order: 5, step: 'Shared something', people: 2 },
    ],
    admin_people: () => seed.households.map((h) => ({
      name: h.name,
      entries: TABLES.entries.filter((e) => e.owner_id === h.id).length,
      first_entry: '2024-01-03', last_entry: '2026-09-11',
      days_opened: 40, days_opened_without_logging: 17, pct_pure_remember: 43, last_seen: '2026-09-11',
    })),
    // A believable month, plus whatever is done during the demo itself: tap Share,
    // close the share menu, react to a meal — then open Insights and the numbers moved.
    admin_sharing: () => {
      const rows = new Map([
        ['share_tapped|entry', { what: 'share_tapped', kind: 'entry', times: 14, people: 4 }],
        ['share_tapped|trip', { what: 'share_tapped', kind: 'trip', times: 2, people: 1 }],
        ['share_dismissed|entry', { what: 'share_dismissed', kind: 'entry', times: 5, people: 3 }],
        ['entry_shared|entry', { what: 'entry_shared', kind: 'entry', times: 9, people: 3 }],
        ['trip_shared|trip', { what: 'trip_shared', kind: 'trip', times: 1, people: 1 }],
        ['reaction_love|entry', { what: 'reaction_love', kind: 'entry', times: 7, people: 3 }],
        ['reaction_yum|entry', { what: 'reaction_yum', kind: 'entry', times: 5, people: 2 }],
        ['reaction_want|entry', { what: 'reaction_want', kind: 'entry', times: 2, people: 2 }],
      ]);
      const bump = (what, kind) => {
        const key = `${what}|${kind}`;
        if (!rows.has(key)) rows.set(key, { what, kind, times: 0, people: 1 });
        rows.get(key).times += 1;
      };
      const SHARE = /^(share_tapped|share_dismissed|entry_shared|trip_shared|year_shared)$/;
      (TABLES.events || []).forEach((e) => {
        if (!SHARE.test(e.name)) return;
        bump(e.name, e.name === 'trip_shared' ? 'trip' : e.name === 'year_shared' ? 'year' : ((e.props && e.props.kind) || 'entry'));
      });
      (TABLES.reactions || []).forEach((r) => { if (!String(r.id).startsWith('demo-reaction-')) bump(`reaction_${r.kind}`, 'entry'); });
      return Array.from(rows.values()).sort((a, b) => (a.what + a.kind).localeCompare(b.what + b.kind));
    },
    admin_weekly: () => [{ week: '2026-09-07', people_opened: 4, sessions: 11, entries: 6 }],
    admin_pages: () => [{ page: 'entries.html', views: 210, people: 5 }],
    admin_list_roles: () => seed.households.map((h, i) => ({
      user_id: h.id, name: h.name, 
      is_admin: i === 0, entries: TABLES.entries.filter((e) => e.owner_id === h.id).length,
      joined: '2024-01-01',
    })),
    admin_set_role: () => 'power',
    // Migration 064: the Insights lists, a page at a time. The demo has 60 people, 40 audit rows and 30 reports so "Show more" can be tried; the cursor
    // rules are the database's (rows strictly after the last one shown, newest first, at most 100, "has_more" on every row).
    admin_people_page: (a) => demoPage(demoPeople(), (r) => [r.joined_at, r.user_id], a && [a.p_after_created, a.p_after_id], a && a.p_limit, (r) => {
      const q = String((a && a.p_q) || '').trim().toLowerCase();
      return !q || String(r.name || '').toLowerCase().startsWith(q);
    }),
    admin_audit_page: (a) => demoPage(demoAudit(), (r) => [r.at, String(r.id).padStart(8, '0')], a && [a.p_after_at, a.p_after_id == null ? null : String(a.p_after_id).padStart(8, '0')], a && a.p_limit),
    admin_reports_page: (a) => demoPage(demoReports(), (r) => [r.status === 'open' ? '1' : '0', r.created_at, r.id], a && [a.p_after_open == null ? null : (a.p_after_open ? '1' : '0'), a.p_after_at, a.p_after_id], a && a.p_limit),
    admin_weekly_recent: (a) => {
      const weeks = Math.max(1, Math.min(520, (a && a.p_weeks) || 12));
      const all = Array.from({ length: 30 }, (_, i) => ({ week: new Date(Date.UTC(2026, 11, 7) - i * 7 * 86400000).toISOString().slice(0, 10), people_opened: 10 - (i % 6), sessions: 40 - i, entries: 20 - (i % 9) }));
      return all.slice(0, weeks).map((w) => ({ ...w, has_older: weeks < all.length }));
    },
    // Migration 069: who logged the most between two dates. The demo makes the counts up from its 60 people, but ranks them the way the database does
    // (most entries first, then most days; the same two numbers share a rank; admins are left out; at most 100).
    admin_top_loggers: (a) => {
      const from = a && a.p_from;
      const to = a && a.p_to;
      if (from && to && from > to) return [];
      const n = Math.max(1, Math.min(100, a && a.p_limit != null ? a.p_limit : 10));
      const span = from && to ? Math.min(60, Math.max(1, (Date.parse(to) - Date.parse(from)) / 86400000 + 1)) : 60;
      const people = demoPeople().filter((p) => !p.is_admin).map((p, i) => {
        const entries = Math.round(((i * 7) % 23) * span / 60);
        return { ...p, entries, active_days: Math.min(entries, 1 + (i % 6)), different_dishes: Math.max(entries ? 1 : 0, entries - (i % 3)), with_photo: Math.floor(entries / 3) };
      }).filter((p) => p.entries > 0);
      people.sort((x, y) => y.entries - x.entries || y.active_days - x.active_days || String(x.user_id).localeCompare(String(y.user_id)));
      const rankOf = (p) => 1 + people.filter((q) => q.entries > p.entries || (q.entries === p.entries && q.active_days > p.active_days)).length;
      const total = people.reduce((sum, p) => sum + p.entries, 0);
      const cutRank = people[n - 1] ? rankOf(people[n - 1]) : null;
      const beyond = people.slice(n).some((p) => rankOf(p) === cutRank);
      return people.slice(0, n).map((p) => ({
        rank: rankOf(p), user_id: p.user_id, name: p.name, joined_at: p.joined_at, account_state: p.account_state, entries: p.entries, active_days: p.active_days,
        different_dishes: p.different_dishes, with_photo: p.with_photo, first_entry: from || '2026-10-01', last_entry: to || '2026-12-04',
        people_in_range: people.length, entries_in_range: total, tied_beyond_limit: beyond,
      }));
    },
    admin_attention_counts: () => [{ open_reports: (TABLES.reports || []).filter((r) => r.status === 'open').length + 4, abuse_signals: 2, deletions_due: 0, deletions_counting_down: 20 }],
  };

  // ---- demo data for the paged Insights lists (migration 064) ----
  function demoPeople() {
    const states = ['active', 'active', 'active', 'paused', 'deleting'];
    return Array.from({ length: 60 }, (_, i) => ({
      user_id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, name: i % 11 === 10 ? null : `${['Priya', 'Arun', 'Meera', 'Sam', 'Nidhi', 'Yash'][i % 6]} ${['Rao', 'Iyer', 'Shah', 'Khan'][i % 4]} ${i + 1}`,
      joined_at: new Date(Date.UTC(2026, 11, 5, 12, 0, 0) - i * 36 * 3600000 + i * 1234).toISOString().replace('Z', '+00:00'), is_admin: i === 59,
      account_state: states[i % 5], entries: (i * 7) % 23, first_entry: '2026-10-01', last_entry: '2026-12-01', days_opened: 3 + (i % 9), days_opened_without_logging: i % 4,
      pct_pure_remember: i % 5 === 0 ? null : (i % 4) * 10, last_seen: '2026-12-04',
    })).sort((a, b) => (a.joined_at < b.joined_at ? 1 : -1));
  }
  function demoAudit() {
    return Array.from({ length: 40 }, (_, i) => ({
      id: 40 - i, at: new Date(Date.UTC(2026, 11, 5, 9, 0, 0) - Math.floor(i / 2) * 3600000).toISOString().replace('Z', '+00:00'), actor: i % 3 ? ME : null, actor_name: i % 3 ? 'Alok' : null,
      action: ['limit.changed', 'role.insert', 'report.dismissed', 'admin.added'][i % 4], subject: `item-${i}`, detail: { role: 'power' },
    }));
  }
  function demoReports() {
    return Array.from({ length: 30 }, (_, i) => ({
      id: `00000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}`, created_at: new Date(Date.UTC(2026, 11, 4, 8, 0, 0) - Math.floor(i / 3) * 86400000).toISOString().replace('Z', '+00:00'),
      status: i < 4 ? 'open' : (i % 2 ? 'dismissed' : 'actioned'), reason: ['spam', 'harassment', 'inappropriate', 'other'][i % 4], note: i % 3 ? null : 'seen twice',
      reporter_id: ME, reporter_name: 'Sample Reporter', reported_id: ME, reported_name: `Sample Person ${i + 1}`, entry_id: null, handled_at: null, admin_note: null,
    }));
  }
  // Newest first by the sort key `keyOf(row)` (compared part by part as text); rows strictly after `cursor`; page size clamped to 1..100; every row carries has_more.
  function demoPage(rows, keyOf, cursor, limit, keep) {
    const n = Math.max(1, Math.min(100, Number.isFinite(Number(limit)) ? Number(limit) : 25));
    const cmp = (a, b) => { for (let i = 0; i < a.length; i += 1) { if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; } return 0; };
    const half = cursor && cursor.some((c) => c == null) && !cursor.every((c) => c == null);
    if (half) return [];
    let list = rows.filter((r) => !keep || keep(r)).sort((x, y) => cmp(keyOf(y), keyOf(x)));
    if (cursor && cursor.every((c) => c != null)) list = list.filter((r) => cmp(keyOf(r), cursor) < 0);
    const page = list.slice(0, n);
    return page.map((r) => ({ ...r, has_more: list.length > n }));
  }

  // A stand-in for a signed Storage URL: a tinted plate with a dish on it.
  // What this page load has asked of the "server" so far: window.__demoStats (for checking
  // how much a page costs; it starts again at zero on every page load).
  function demoStats() {
    return window.__demoStats || (window.__demoStats = { requests: 0, entryRows: 0, directoryRows: 0, signRequests: 0, links: 0 });
  }

  function demoPhoto(path) {
    let h = 0;
    for (const c of String(path)) h = (h * 31 + c.charCodeAt(0)) % 360;
    const dishes = ['🍛', '🍝', '🍜', '🥗', '🍣', '🌮', '🍕', '🥘', '🍰', '🥙'];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><radialGradient id="g" cx=".3" cy=".25" r=".95"><stop offset="0" stop-color="hsl(${h} 88% 66%)"/><stop offset="1" stop-color="hsl(${(h + 34) % 360} 70% 26%)"/></radialGradient></defs><rect width="800" height="600" fill="url(#g)"/><text x="400" y="370" font-size="250" text-anchor="middle">${dishes[h % dishes.length]}</text></svg>`;
    return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  }

  // ?demo=admin: as the admin account (migration 055): only the admin pages, no journal. ?demo=mfa-in and ?demo=ai-model-gone are the
  // admin's screens too. ?demo=in (the default) is an ordinary person again.
  const ADMIN_KEY = '__atewithme_demo_admin';
  const demoIsAdmin = () => { try { return sessionStorage.getItem(ADMIN_KEY) === '1'; } catch (err) { return false; } };
  try {
    const adminParam = new URLSearchParams(window.location.search).get('demo');
    if (adminParam === 'admin' || adminParam === 'mfa-in' || adminParam === 'ai-model-gone') sessionStorage.setItem(ADMIN_KEY, '1');
    if (adminParam === 'in') sessionStorage.removeItem(ADMIN_KEY);
  } catch (err) { /* */ }
  // ?demo=out starts signed out (for the login page and the logged-out nav); ?demo=in is the default.
  const demoParam = new URLSearchParams(window.location.search).get('demo');
  try { if (demoParam === 'out') sessionStorage.setItem('__atewithme_demo_out', '1'); if (demoParam === 'in') sessionStorage.removeItem('__atewithme_demo_out'); } catch (err) { /* */ }
  // ?demo=agree: as someone who has not agreed to the Terms yet (every page sends them to agree.html);
  // ?demo=agreed: as someone who has.
  if (demoParam === 'agree') { TABLES.legal_acceptances = []; persist(); try { sessionStorage.removeItem('atewithme:legal-ok:' + ME); } catch (err) { /* */ } }
  // ?demo=oauth-denied: the person closes Google's window (the sign-in page then says it was cancelled); ?demo=in clears it.
  try { if (demoParam === 'oauth-denied') sessionStorage.setItem('__atewithme_demo_oauth', 'denied'); if (demoParam === 'in') sessionStorage.removeItem('__atewithme_demo_oauth'); } catch (err) { /* */ }
  if (demoParam === 'agreed') { TABLES.legal_acceptances = [{ user_id: ME, version: LEGAL_VERSION, min_age: 18, source: 'agree_page', accepted_at: new Date().toISOString() }]; persist(); }
  // Two-step sign-in (audit item 12.2). The demo person starts with no authenticator app, at the first level. ?demo=mfa starts signed out
  // with one set up and the admin requirement on (the sign-in page then asks for a code); ?demo=mfa-in starts signed in at the first
  // level in that situation (the admin screens then ask for the code). The code the demo accepts is 123456.
  const MFA_KEY = '__atewithme_demo_mfa';
  let MFA = { factors: [], level: 'aal1', required: false };
  try { const saved = sessionStorage.getItem(MFA_KEY); if (saved) MFA = JSON.parse(saved); } catch (err) { /* */ }
  try { if (demoParam === 'ai-model-gone') sessionStorage.setItem('__atewithme_demo_aimodel', 'gone'); if (demoParam === 'in' || demoParam === 'admin') sessionStorage.removeItem('__atewithme_demo_aimodel'); } catch (err) { /* */ }
  // (a reload keeps what the person did on the page, such as passing the code step; arriving by the link starts over)
  const arrivedByReload = ((window.performance && performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {}).type === 'reload';
  if ((demoParam === 'mfa' || demoParam === 'mfa-in') && !arrivedByReload) {
    MFA = { factors: [{ id: 'demo-verified', status: 'verified' }], level: 'aal1', required: true };
    try { sessionStorage.setItem(MFA_KEY, JSON.stringify(MFA)); if (demoParam === 'mfa') sessionStorage.setItem('__atewithme_demo_out', '1'); else sessionStorage.removeItem('__atewithme_demo_out'); } catch (err) { /* */ }
  }
  const saveMfa = () => { try { sessionStorage.setItem(MFA_KEY, JSON.stringify(MFA)); } catch (err) { /* */ } };
  const hasVerifiedFactor = () => MFA.factors.some((f) => f.status === 'verified');
  const mfaApi = {
    getAuthenticatorAssuranceLevel: () => Promise.resolve({ data: { currentLevel: MFA.level, nextLevel: hasVerifiedFactor() ? 'aal2' : MFA.level }, error: null }),
    listFactors: () => Promise.resolve({ data: {
      all: MFA.factors.map((f) => ({ id: f.id, factor_type: 'totp', status: f.status })),
      totp: MFA.factors.filter((f) => f.status === 'verified').map((f) => ({ id: f.id, factor_type: 'totp', status: 'verified' })),
    }, error: null }),
    enroll: () => {
      const id = `demo-factor-${MFA.factors.length + 1}-${Date.now() % 100000}`;
      MFA.factors.push({ id, status: 'unverified' }); saveMfa();
      const qr = 'data:image/svg+xml;utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="219" height="219"><rect width="219" height="219" fill="#fff"/><rect x="20" y="20" width="60" height="60"/><rect x="139" y="20" width="60" height="60"/><rect x="20" y="139" width="60" height="60"/><rect x="100" y="100" width="30" height="30"/></svg>');
      return Promise.resolve({ data: { id, type: 'totp', totp: { qr_code: qr, secret: 'DEMOSECRET234567', uri: 'otpauth://totp/8w%2Fme:demo?secret=DEMOSECRET234567' } }, error: null });
    },
    challengeAndVerify: ({ factorId, code }) => {
      const f = MFA.factors.find((x) => x.id === factorId);
      if (!f) return Promise.resolve({ data: null, error: { message: 'Factor not found' } });
      if (String(code) !== '123456') return Promise.resolve({ data: null, error: { message: 'Invalid TOTP code entered' } });
      f.status = 'verified'; MFA.level = 'aal2'; saveMfa();
      return Promise.resolve({ data: {}, error: null });
    },
    unenroll: ({ factorId }) => {
      const f = MFA.factors.find((x) => x.id === factorId);
      if (f && f.status === 'verified' && MFA.level !== 'aal2') return Promise.resolve({ data: null, error: { message: 'AAL2 required to unenroll a verified factor' } });
      MFA.factors = MFA.factors.filter((x) => x.id !== factorId);
      if (!hasVerifiedFactor()) MFA.required = false;
      saveMfa();
      return Promise.resolve({ data: { id: factorId }, error: null });
    },
  };
  let signedOut = false;
  try { signedOut = sessionStorage.getItem('__atewithme_demo_out') === '1'; } catch (err) { /* */ }
  // Like the real thing, the session remembers when it was signed in (Supabase's
  // user.last_sign_in_at): the demo starts out "signed in two days ago".
  let signInAt = new Date(Date.now() - 2 * 86400000).toISOString();
  try { signInAt = sessionStorage.getItem('__atewithme_demo_signin') || signInAt; sessionStorage.setItem('__atewithme_demo_signin', signInAt); } catch (err) { /* */ }
  const makeSession = () => ({ user: { id: ME, email: 'alok@example.com', last_sign_in_at: signInAt }, access_token: 'demo' });
  let session = signedOut ? null : makeSession();

  // The sign-in page asks the project which providers are switched on (its public settings). The demo has no network: it answers that
  // Google is on, so the button can be seen and used here.
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = String(typeof input === 'string' ? input : (input && input.url) || '');
    if (/\/auth\/v1\/settings(\?|$)/.test(url)) return Promise.resolve(new Response(JSON.stringify({ external: { email: true, google: true } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    return realFetch(input, init);
  };

  window.supabase = {
    createClient() {
      return {
        auth: {
          getSession: () => Promise.resolve({ data: { session }, error: null }),
          getUser: () => Promise.resolve({ data: { user: session && session.user }, error: null }),
          // A no-op here (the old behavior) left getSession() still returning
          // the fake session after "signing out" — harmless for most manual
          // testing, but it turns idle-timeout's forced sign-out into an
          // infinite redirect loop (entries -> idle logout -> login sees a
          // still-valid session -> bounces straight back -> repeats), which
          // real Supabase's signOut (which actually clears the session)
          // never does.
          // Signing out sticks across page loads (like a real session cleared from storage),
          // and signing back in works with anything typed: it is a demo, nothing is checked.
          signOut: () => { session = null; MFA.level = 'aal1'; saveMfa(); try { sessionStorage.setItem('__atewithme_demo_out', '1'); } catch (err) { /* */ } return Promise.resolve({ error: null }); },
          mfa: mfaApi,
          // Migration 038: the database refuses an account that does not carry the confirmation. The demo does the
          // same, so an out-of-date sign-up page can be seen here; what was sent is kept in window.__demoSignUp.
          signUp: (args) => {
            window.__demoSignUp = args;
            if (DEMO_DISPOSABLE.test(String((args && args.email) || ''))) {
              return Promise.resolve({ data: { user: null, session: null }, error: { message: 'email_domain_not_allowed', status: 500 } });
            }
            const meta = (args && args.options && args.options.data) || {};
            if (meta.age_confirmed !== true || meta.legal_version !== LEGAL_VERSION) {
              return Promise.resolve({ data: { user: null, session: null }, error: { message: 'legal_confirmation_required', status: 500 } });
            }
            signInAt = new Date().toISOString();
            try { sessionStorage.removeItem('__atewithme_demo_out'); sessionStorage.setItem('__atewithme_demo_signin', signInAt); } catch (err) { /* */ }
            session = makeSession();
            TABLES.legal_acceptances = [{ user_id: ME, version: LEGAL_VERSION, min_age: 18, source: 'signup', accepted_at: new Date().toISOString() }];
            persist();
            return Promise.resolve({ data: { user: Object.assign({ identities: [{}] }, session.user), session }, error: null });
          },
          signInWithPassword: () => {
            MFA.level = 'aal1'; saveMfa();   // a new sign-in has passed the password only
            signInAt = new Date().toISOString();
            try { sessionStorage.removeItem('__atewithme_demo_out'); sessionStorage.setItem('__atewithme_demo_signin', signInAt); } catch (err) { /* */ }
            session = makeSession();
            return Promise.resolve({ data: { user: session.user, session }, error: null });
          },
          // Continue with Google (js/social-login.js, migration 052). The demo answers with a brand-new account that has not agreed
          // to the Terms yet, so the page that asks (agree.html) is what comes next. What was asked is kept in window.__demoOAuth.
          signInWithOAuth: (args) => {
            window.__demoOAuth = args;
            const opts = (args && args.options) || {};
            let denied = false;
            try { denied = sessionStorage.getItem('__atewithme_demo_oauth') === 'denied'; } catch (err) { /* */ }
            const back = `${opts.redirectTo}${denied ? '?error=access_denied&error_description=The+user+denied+access' : '?code=demo-code'}`;
            if (!opts.skipBrowserRedirect) window.location.assign(back);
            // In the apps the page is not navigated: the phone's browser is opened on an address that (like Supabase after Google)
            // redirects to the app's own link, which is served by scripts/dev-server.py --demo.
            const url = opts.skipBrowserRedirect ? `${window.location.origin}/__demo-oauth?to=${encodeURIComponent(back)}` : back;
            return Promise.resolve({ data: { provider: args && args.provider, url }, error: null });
          },
          exchangeCodeForSession: (code) => {
            if (code !== 'demo-code') return Promise.resolve({ data: { session: null, user: null }, error: { message: 'invalid flow state', status: 400 } });
            signInAt = new Date().toISOString();
            try { sessionStorage.removeItem('__atewithme_demo_out'); sessionStorage.setItem('__atewithme_demo_signin', signInAt); sessionStorage.removeItem('atewithme:legal-ok:' + ME); } catch (err) { /* */ }
            session = makeSession();
            TABLES.legal_acceptances = [];
            persist();
            return Promise.resolve({ data: { session: Object.assign({ refresh_token: 'demo' }, session), user: session.user }, error: null });
          },
          setSession: () => {
            try { sessionStorage.removeItem('__atewithme_demo_out'); } catch (err) { /* */ }
            return Promise.resolve({ data: { session, user: session && session.user }, error: null });
          },
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
          updateUser: () => Promise.resolve({ data: {}, error: null }),
        },
        from: (t) => query(t),
        rpc: (name, args) => {
          const fn = RPC[name];
          if (!fn) return Promise.resolve({ data: null, error: { message: `no demo stub for ${name}` } });
          try {
            return Promise.resolve({ data: fn(args), error: null });
          } catch (err) {
            // A stub that throws stands for the database refusing the call (a rule said no).
            return Promise.resolve({ data: null, error: { message: String((err && err.message) || err) } });
          }
        },
        storage: {
          from: () => ({
            createSignedUrl: (path) => {
              const st = demoStats(); st.signRequests += 1; st.links += 1;
              if (/^demo\/missing-/.test(path)) return Promise.resolve({ data: null, error: { message: 'Object not found', statusCode: '404' } });
              if (/^demo\/flaky-/.test(path)) {
                window.__demoFlakyCalls = (window.__demoFlakyCalls || 0) + 1;
                if (window.__demoFlakyCalls <= 4) return Promise.resolve({ data: null, error: { message: 'fetch failed' } });
              }
              return Promise.resolve({ data: { signedUrl: /^demo\/broken-/.test(path) ? 'dev/this-photo-does-not-exist.jpg' : demoPhoto(path) }, error: null });
            },
            createSignedUrls: (paths) => {
              const st = demoStats(); st.signRequests += 1; st.links += paths.length;
              return Promise.resolve({ data: paths.map((path) => {
                if (/^demo\/missing-/.test(path)) return { path, signedUrl: null, error: 'Either the object does not exist or you do not have access to it' };
                if (/^demo\/flaky-/.test(path)) return { path, signedUrl: null, error: 'Service temporarily unavailable, try again' };
                return { path, signedUrl: /^demo\/broken-/.test(path) ? 'dev/this-photo-does-not-exist.jpg' : demoPhoto(path), error: null };
              }), error: null });
            },
            upload: () => Promise.resolve({ data: {}, error: null }),
          }),
        },
        functions: {
          invoke: (name, opts) => {
            const body = (opts && opts.body) || {};
            // The place look-up (supabase/functions/place-lookup): a canned food place a few metres from the position, so the Here button
            // and a photo's place can be tried in the demo. A position at 0.000,0.000 plays "no food place here"; 1.000,1.000 plays "used up".
            if (name === 'place-lookup') {
              if (body.lat === 1 && body.lon === 1) return Promise.resolve({ data: { ok: false, reason: 'daily_cap' }, error: null });
              if (body.lat === 0 && body.lon === 0) return Promise.resolve({ data: { ok: true, provider: body.provider || 'google', place: null }, error: null });
              return Promise.resolve({ data: { ok: true, provider: body.provider || 'google', place: {
                name: 'Demo Biryani House', address: '12 Hill Road, Bandra, Mumbai, Maharashtra, India', street: '12 Hill Road', area: 'Bandra',
                city: 'Mumbai', region: 'Maharashtra', country: 'India', countryCode: 'IN', lat: body.lat, lon: body.lon, distance_m: 8,
                category: 'Restaurant', cuisine: 'indian',
              } }, error: null });
            }
            const grounded = Array.isArray(body.tools) && body.tools.some((t) => t && t.google_search);
            const prompt = (((body.contents || [])[0] || {}).parts || [])
              .map((p) => p.text || '').join(' ');

            // Two different grounded questions share one proxy: "what's on
            // this menu" and "where should we eat". Answering both with the
            // menu payload made the web tier silently return nothing.
            if (grounded && /deciding where to eat/i.test(prompt)) {
              return Promise.resolve({
                data: {
                  ok: true,
                  body: {
                    candidates: [{
                      content: { parts: [{ text: JSON.stringify({
                        note: 'Demo mode: canned results, not a real search.',
                        places: [
                          { name: 'Demo Thai House', why: 'Known for a crab curry people travel for.', cuisine: 'Thai' },
                          { name: 'The Demo Trattoria', why: 'Small room, short menu, very good pasta.', cuisine: 'Italian' },
                        ],
                      }) }] },
                      groundingMetadata: {
                        groundingChunks: [{ web: { uri: 'https://example-guide.test/best', title: 'example-guide.test' } }],
                      },
                    }],
                  },
                },
                error: null,
              });
            }

            if (grounded) {
              return Promise.resolve({
                data: {
                  ok: true,
                  body: {
                    candidates: [{
                      content: { parts: [{ text: JSON.stringify({
                        menuUrl: 'https://example-restaurant.test/menu',
                        note: 'Demo mode: this is canned, not a real search.',
                        dishes: [
                          { name: 'Murgh Makhani', description: 'Tandoori chicken in tomato and fenugreek', confidence: 'high' },
                          { name: 'Paneer Butter Masala', description: null, confidence: 'medium' },
                        ],
                      }) }] },
                      groundingMetadata: {
                        groundingChunks: [{ web: { uri: 'https://example-restaurant.test/menu', title: 'example-restaurant.test' } }],
                      },
                    }],
                  },
                },
                error: null,
              });
            }
            // Smart fill: a tiny rule-based stand-in for the real extraction, so the whole
            // type-a-sentence flow can be exercised offline. Demo only; it guesses from keywords.
            if (!grounded && /You extract structured data/i.test(prompt)) {
              const m = /Description: "([\s\S]*?)"\s*$/.exec(prompt);
              const text = (m ? m[1] : '').trim();
              const out = {};
              const atM = /\bat ([A-Z][\w' ]+?)(?= with\b|,| for\b| —| -|\.|$)/.exec(text);
              const withM = /\bwith ([A-Za-z' ]+?)(?= for\b|,| —| -|\.|$)/.exec(text);
              out.food = text.split(/ at | with |,| — | - /i)[0].trim() || null;
              if (atM) { out.placeName = atM[1].trim(); out.placeType = 'restaurant'; out.madeBy = 'chef-restaurant'; }
              if (withM) { out.companionTypes = /mom|dad|family|wife|husband|kids|son|daughter/i.test(withM[1]) ? ['family'] : ['friends']; out.companionNames = withM[1].trim(); }
              if (/birthday/i.test(text)) out.reason = 'birthday';
              if (/anniversary/i.test(text)) out.reason = 'anniversary';
              if (/five stars|5 stars|loved it/i.test(text)) { out.rating = 5; out.wouldEatAgain = 'yes'; }
              if (/dinner/i.test(text)) out.mealType = 'dinner'; else if (/lunch/i.test(text)) out.mealType = 'lunch'; else if (/breakfast/i.test(text)) out.mealType = 'breakfast';
              if (/biryani|curry|dosa|paneer/i.test(text)) out.cuisine = 'indian-restaurant';
              if (/yesterday/i.test(text)) { const d = new Date(); d.setDate(d.getDate() - 1); out.ateOn = d.toISOString().slice(0, 10); }
              return Promise.resolve({ data: { ok: true, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] } }, error: null });
            }
            return Promise.resolve({
              data: { ok: true, body: { candidates: [{ content: { parts: [{ text: '{}' }] } }] } },
              error: null,
            });
          },
        },
      };
    },
  };

  const badge = () => {
    const el = document.createElement('div');
    el.innerHTML = 'DEMO DATA — not your real journal · <a href="#" id="demo-reset" style="color:#ffd9a8;text-decoration:underline">reset the demo</a>';
    el.querySelector('#demo-reset').addEventListener('click', (e) => { e.preventDefault(); window.__demoReset(); });
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:999;background:#4a352a;color:#fff8ef;'
      + 'font:700 12px Nunito,sans-serif;text-align:center;padding:5px;letter-spacing:.05em;';
    document.body.appendChild(el);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', badge);
  else badge();

  console.log(`[demo] ${TABLES.entries.length} seeded entries across ${seed.households.length} households`);
})();
