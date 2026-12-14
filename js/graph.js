// The food graph: the entries a person can see (their own, plus the ones other
// people have shared with them) turned into things and the links between them.
//
//   things  — people, places, dishes, cuisines, tastes ("delicious", "nostalgic" …) and occasions
//   a link  — two things that showed up in the same meal, heavier the more often
//   a meal  — the entry itself, kept as the node that joins its people, dish, place and occasion, the way a graph database would
//             (model.meals, mealsFor). It is what says "Dal Makhani at Mehfil was with Yash and Dal Makhani at EROS was with Pankaj";
//             pair links alone cannot. Meals are not drawn by default (hundreds of them would be a hairball): the view opens the
//             meals of the thing you tap.
//
// No DOM in here. The picture lives in graph-view.js; this file only answers
// "what is connected to what, and what does that say about you".
//
// Privacy: everything is computed from rows the signed-in person is already
// allowed to read (their own, or explicitly shared with them — see RLS on
// `entries`). Nothing is fetched on anyone's behalf and nothing is stored.
const AteWithMeGraph = (() => {
  const TYPES = ['person', 'place', 'dish', 'cuisine', 'taste', 'occasion'];
  const TYPE_LABEL = { person: 'Person', place: 'Place', dish: 'Dish', cuisine: 'Cuisine', taste: 'Taste', occasion: 'Occasion' };
  const TYPE_PLURAL = { person: 'People', place: 'Places', dish: 'Dishes', cuisine: 'Cuisines', taste: 'Tastes', occasion: 'Occasions' };
  // The order things are listed in inside a meal, and the name of each link ("Pankaj" with, "EROS" at, "Office party" for).
  const MEAL_ORDER = { person: 0, dish: 1, place: 2, occasion: 3, cuisine: 4, taste: 5 };

  // How many of each thing make the picture. More than this stops being a
  // picture and becomes a hairball; the list under the graph has everything.
  const CAPS = {
    full: { person: 10, place: 12, dish: 16, cuisine: 7, taste: 6, occasion: 6 },
    compact: { person: 6, place: 7, dish: 9, cuisine: 4, taste: 3, occasion: 3 },
  };
  // Seats kept back for people on 8w/me, so a heavy hitter like "Mom" can't
  // crowd out the whole cross-user side of the graph.
  const CONNECTION_SEATS = { full: 4, compact: 2 };

  const LEVELS = [
    { name: 'Spark', min: 0 },
    { name: 'Sprout', min: 10 },
    { name: 'Web', min: 25 },
    { name: 'Constellation', min: 50 },
    { name: 'Galaxy', min: 100 },
    // Past Galaxy there is still somewhere to go — a long-time journal keeps a goal
    // in front of it instead of a full bar and nothing left to earn.
    { name: 'Galaxy Cluster', min: 200 },
    { name: 'Supercluster', min: 400 },
    { name: 'Universe', min: 800 },
  ];

  const GROUP_LABEL = {
    family: 'Family', friends: 'Friends', 'someone-special': 'Someone special',
    'classmates-coworkers': 'Coworkers & classmates', 'big-group': 'A big group', other: 'Others',
  };
  const NOT_A_NAME = new Set(['me', 'myself', 'i', 'self', 'alone', 'just me', 'solo', 'nobody', 'no one']);

  // ---------- small helpers ----------

  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD')
    .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  // "🍛 Indian, Restaurant" → "Indian, Restaurant": the labels carry emoji for the
  // lists; a node has its own icon.
  const stripLead = (s) => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();

  function placeKey(name) {
    const n = (typeof normalizePlaceName === 'function') ? normalizePlaceName(name) : '';
    return n || norm(name);
  }
  function dateOf(e) {
    return e.ateOn || String(e.createdAt || '').slice(0, 10) || null;
  }
  function parseDay(s) {
    if (!s) return null;
    const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
    return y ? new Date(y, (m || 1) - 1, d || 1) : null;
  }
  function daysBetween(a, b) {
    return Math.round((b - a) / 86400000);
  }
  function avg(sum, n) { return n ? sum / n : null; }
  function round1(x) { return Math.round(x * 10) / 10; }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  function ago(day, now) {
    const d = parseDay(day);
    if (!d) return '';
    const days = Math.max(0, daysBetween(d, now));
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.round(days / 7)} weeks ago`;
    if (days < 700) return `${Math.round(days / 30)} months ago`;
    return `${Math.round(days / 365)} years ago`;
  }
  function shortDate(day) {
    const d = parseDay(day);
    return d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  }
  const listJoin = (arr) => (arr.length <= 1 ? (arr[0] || '')
    : `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`);

  function makeNode(id, type, label) {
    return {
      id, type, label, labels: {}, count: 0, mine: 0, theirs: 0,
      ratingSum: 0, ratingN: 0, dates: [], entryIds: [], roles: new Set(), bornMs: Infinity,
      sub: '', avatar: null, userId: null,
    };
  }

  // ---------- build ----------

  // ctx: { meId, meName, meAvatar, names: Map(userId → {name, avatar}),
  //        outShares: Map(entryId → [userId]), scope: 'all'|'mine'|'shared',
  //        compact: bool, now: Date }
  function build(allEntries, rawCtx) {
    const ctx = { ...rawCtx, names: rawCtx.names || new Map(), outShares: rawCtx.outShares || new Map(), sharedAt: rawCtx.sharedAt || new Map() };
    const now = ctx.now || new Date();
    const scope = ctx.scope || 'all';
    const caps = ctx.compact ? CAPS.compact : CAPS.full;
    const { names, outShares } = ctx;

    const isMine = (e) => !e.ownerId || e.ownerId === ctx.meId;
    const entries = (allEntries || []).filter((e) => {
      if (e.status !== 'complete') return false;
      if (!e.food && !e.placeName) return false;
      const mine = isMine(e);
      return scope === 'all' || (scope === 'mine' ? mine : !mine);
    });

    // Who on 8w/me is in play, and which typed names are really them. A typed
    // "Priya" only merges into the connection called Priya when exactly one
    // connection answers to that name; two Rajes stay two separate people.
    const connectionIds = new Set();
    entries.forEach((e) => {
      if (!isMine(e)) connectionIds.add(e.ownerId);
      else (outShares.get(e.id) || []).forEach((u) => connectionIds.add(u));
    });
    const byName = new Map();
    connectionIds.forEach((uid) => {
      const key = norm((names.get(uid) || {}).name);
      if (!key) return;
      byName.set(key, byName.has(key) ? null : uid);
    });
    const meKey = norm(ctx.meName);

    const reg = new Map();
    const meals = [];
    const mealsByNode = new Map();
    const entryRefs = {};
    const entryById = {};
    const pairs = new Map();

    function connectionItem(uid, role) {
      const info = names.get(uid) || {};
      return { id: `p:u:${uid}`, type: 'person', label: info.name || 'A friend', role, userId: uid, avatar: info.avatar || null };
    }
    function namedPersonItem(name, role, relation) {
      const key = norm(name);
      if (!key || NOT_A_NAME.has(key) || key === meKey) return null;
      const uid = byName.get(key);
      if (uid) return connectionItem(uid, role);
      return { id: `p:n:${key}`, type: 'person', label: name.trim(), role, sub: relation || '' };
    }

    entries.forEach((e) => {
      const mine = isMine(e);
      const items = new Map();
      const add = (it) => {
        if (!it) return;
        const prev = items.get(it.id);
        if (prev) { prev.roles.add(it.role || ''); return; }
        items.set(it.id, { ...it, roles: new Set([it.role || '']) });
      };

      const dish = String(e.food || '').trim();
      if (dish) add({ id: `d:${norm(dish)}`, type: 'dish', label: dish });
      if (e.placeName) add({ id: `pl:${placeKey(e.placeName)}`, type: 'place', label: String(e.placeName).trim() });
      if (e.cuisine) add({ id: `c:${e.cuisine}`, type: 'cuisine', label: stripLead(typeof cuisineLabel === 'function' ? cuisineLabel(e.cuisine) : e.cuisine) });
      // The occasion ("Birthday", or what the person typed). "Everyday meal" is the absence of one.
      if (e.reason && e.reason !== 'everyday') {
        const occ = stripLead(typeof reasonLabel === 'function' ? reasonLabel(e.reason) : String(e.reason));
        if (norm(occ)) add({ id: `o:${norm(occ)}`, type: 'occasion', label: occ });
      }
      (e.likedQualities || []).forEach((q) => {
        if (!q || q === 'other') return;
        add({ id: `t:${q}`, type: 'taste', label: stripLead(typeof likedQualityLabel === 'function' ? likedQualityLabel(q) : q) });
      });

      if (mine) {
        // Named company first; a group like "Friends" only stands in when nobody was named.
        let named = 0;
        splitNames(e.companionNames).forEach((nm) => {
          const it = namedPersonItem(nm, 'together');
          if (it) { add(it); named++; }
        });
        if (!named) {
          (e.companionTypes || []).forEach((t) => {
            if (t === 'solo' || !GROUP_LABEL[t]) return;
            add({ id: `p:g:${t}`, type: 'person', label: GROUP_LABEL[t], role: 'group' });
          });
        }
        if (e.madeByName) add(namedPersonItem(e.madeByName, 'cook'));
        (outShares.get(e.id) || []).forEach((uid) => add(connectionItem(uid, 'shared-to')));
      } else {
        add(connectionItem(e.ownerId, 'shared-by'));
      }

      // When this meal reached you: when it was logged, or later if it was shared with you later.
      const loggedMs = Date.parse(e.createdAt) || 0;
      const bornMs = mine ? loggedMs : Math.max(loggedMs, Date.parse((ctx.sharedAt && ctx.sharedAt.get(e.id)) || '') || 0);

      const ids = [];
      items.forEach((it, id) => {
        let n = reg.get(id);
        if (!n) { n = makeNode(id, it.type, it.label); reg.set(id, n); }
        n.labels[it.label] = (n.labels[it.label] || 0) + 1;
        n.count++;
        if (mine) n.mine++; else n.theirs++;
        const r = Number(e.rating);
        if (r >= 1 && r <= 5) { n.ratingSum += r; n.ratingN++; }
        n.dates.push(dateOf(e));
        n.entryIds.push(e.id);
        if (bornMs && bornMs < n.bornMs) n.bornMs = bornMs;
        it.roles.forEach((role) => role && n.roles.add(role));
        if (it.sub && !n.sub) n.sub = it.sub;
        if (it.userId) { n.userId = it.userId; n.avatar = it.avatar; }
        ids.push(id);
      });
      entryRefs[e.id] = ids;
      entryById[e.id] = e;

      // The meal itself: one record that keeps every link of this entry together.
      const meal = {
        id: e.id, title: dish || String(e.placeName || '').trim(), date: dateOf(e), mine,
        rating: Number(e.rating) >= 1 ? Number(e.rating) : null, ownerId: e.ownerId || null,
        items: [...items.values()].map((it) => ({ id: it.id, type: it.type, label: it.label, rel: relationOf(it) }))
          .sort((x, y) => MEAL_ORDER[x.type] - MEAL_ORDER[y.type]),
      };
      meals.push(meal);
      meal.items.forEach((it) => {
        if (!mealsByNode.has(it.id)) mealsByNode.set(it.id, []);
        mealsByNode.get(it.id).push(meal);
      });

      // Pair every two things in the meal — except two tastes: "delicious" and
      // "comforting" travelling together says nothing about either.
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const a = ids[i] < ids[j] ? ids[i] : ids[j];
          const b = ids[i] < ids[j] ? ids[j] : ids[i];
          if (reg.get(a).type === 'taste' && reg.get(b).type === 'taste') continue;
          const key = `${a}|${b}`;
          let p = pairs.get(key);
          if (!p) { p = { a, b, w: 0, ratingSum: 0, ratingN: 0, dates: [] }; pairs.set(key, p); }
          p.w++;
          if (e.rating) { p.ratingSum += Number(e.rating); p.ratingN++; }
          p.dates.push(dateOf(e));
        }
      }
    });

    mealsByNode.forEach((list) => list.sort((a, b) => String(b.date).localeCompare(String(a.date))));

    // finish nodes
    reg.forEach((n) => {
      n.label = Object.entries(n.labels).sort((x, y) => y[1] - x[1])[0][0];
      n.dates = n.dates.filter(Boolean).sort();
      n.first = n.dates[0] || null;
      n.last = n.dates[n.dates.length - 1] || null;
      n.avg = avg(n.ratingSum, n.ratingN);
      if (n.userId) {
        n.connection = true;
        n.sub = 'On 8w/me';
      } else if (n.roles.has('group')) {
        n.sub = 'Group';
      } else if (n.type === 'person' && !n.sub) {
        n.sub = n.roles.has('cook') && !n.roles.has('together') ? 'Cooks for you' : 'Eats with you';
      }
    });

    // ---- which things make the picture ----
    const rank = (a, b) => b.count - a.count || (b.avg || 0) - (a.avg || 0) || String(b.last).localeCompare(String(a.last));
    const keptNodes = [];
    TYPES.forEach((type) => {
      const pool = [...reg.values()].filter((n) => n.type === type).sort(rank);
      if (type !== 'person') { keptNodes.push(...pool.slice(0, caps[type])); return; }
      const seats = CONNECTION_SEATS[ctx.compact ? 'compact' : 'full'];
      const chosen = new Set(pool.filter((n) => n.connection).slice(0, seats));
      pool.forEach((n) => { if (chosen.size < caps.person) chosen.add(n); });
      keptNodes.push(...pool.filter((n) => chosen.has(n)));
    });
    // Whatever is new since the caller last looked gets a seat even past the caps
    // (up to six, four on a phone), so every "new connection" the feed or Stats
    // counts can actually be found, ringed, on the graph on that same screen. People first.
    const since = ctx.lastVisit || null;
    if (since) {
      const have = new Set(keptNodes.map((n) => n.id));
      const priority = { person: 0, place: 1, dish: 2, cuisine: 3, taste: 4, occasion: 5 };
      [...reg.values()].filter((n) => !have.has(n.id) && n.bornMs > since)
        .sort((a, b) => priority[a.type] - priority[b.type] || rank(a, b))
        .slice(0, ctx.compact ? 4 : 6)
        .forEach((n) => keptNodes.push(n));
    }
    const kept = new Set(keptNodes.map((n) => n.id));

    // ---- links among them ----
    // Every pair of things that ever shared a meal is a link, which in a real
    // journal is nearly everything with everything. Drawing all of it is a
    // hairball, so each thing keeps only its strongest few: its single best link
    // always, and its next ones only if they have happened at least twice.
    const perNode = ctx.compact ? 2 : 3;
    const candidate = [...pairs.values()].filter((p) => kept.has(p.a) && kept.has(p.b));
    const byNode = new Map();
    candidate.forEach((p) => [p.a, p.b].forEach((id) => {
      if (!byNode.has(id)) byNode.set(id, []);
      byNode.get(id).push(p);
    }));
    const keep = new Set();
    byNode.forEach((list) => {
      list.sort((x, y) => y.w - x.w);
      list.forEach((p, i) => { if (i === 0 || (i < perNode && p.w >= 2)) keep.add(p); });
    });
    const edges = [...keep].map((p) => {
      const dates = p.dates.slice().sort();
      return {
        id: `${p.a}>${p.b}`, a: p.a, b: p.b, w: p.w, hub: false, weak: false,
        avg: avg(p.ratingSum, p.ratingN), first: dates[0] || null, last: dates[dates.length - 1] || null,
      };
    });
    // "You" ties to every person and every cuisine; anything still alone hangs off You faintly.
    const degree = new Map();
    edges.forEach((ed) => { degree.set(ed.a, (degree.get(ed.a) || 0) + 1); degree.set(ed.b, (degree.get(ed.b) || 0) + 1); });
    keptNodes.forEach((n) => {
      const structural = n.type === 'person' || n.type === 'cuisine';
      if (structural || !degree.get(n.id)) {
        edges.push({
          id: `you>${n.id}`, a: 'you', b: n.id, w: n.count, hub: true, weak: !structural,
          avg: n.avg, first: n.first, last: n.last,
        });
      }
    });

    // ---- the whole picture in numbers ----
    const all = [...reg.values()];
    const count = (type) => all.filter((n) => n.type === type).length;
    const ratedAll = entries.filter((e) => Number(e.rating) >= 1);
    const model = {
      scope, now, ctx, reg, kept, entryRefs, entryById, entries, meals, mealsByNode,
      nodes: keptNodes,
      newIds: new Set(since ? keptNodes.filter((n) => n.bornMs > since).map((n) => n.id) : []),
      edges,
      you: { id: 'you', type: 'you', label: 'You', avatar: ctx.meAvatar || null },
      avgAll: ratedAll.length ? ratedAll.reduce((s, e) => s + Number(e.rating), 0) / ratedAll.length : null,
      totals: {
        entries: entries.length,
        mine: entries.filter(isMine).length,
        shared: entries.filter((e) => !isMine(e)).length,
        people: count('person'), places: count('place'), dishes: count('dish'),
        cuisines: count('cuisine'), tastes: count('taste'), occasions: count('occasion'),
        connections: all.filter((n) => n.connection).length,
        links: edges.filter((x) => !x.hub).length,
      },
    };
    model.level = levelFor(model.totals);
    const dates = entries.map(dateOf).filter(Boolean).sort();
    model.range = { from: dates[0] || null, to: dates[dates.length - 1] || null };
    model.insights = buildInsights(model);
    return model;
  }

  // The name of a link, like a typed relationship in a graph database.
  function relationOf(it) {
    switch (it.type) {
      case 'person':
        if (it.roles.has('shared-by')) return 'shared by';
        if (it.roles.has('shared-to')) return 'shared with';
        if (it.roles.has('cook') && !it.roles.has('together') && !it.roles.has('group')) return 'cooked by';
        return 'with';
      case 'dish': return 'of';
      case 'place': return 'at';
      case 'occasion': return 'for';
      case 'cuisine': return 'cuisine';
      default: return 'felt';
    }
  }

  // The meals that a thing is part of, newest first. "You" is in every meal, so it expands nothing.
  function mealsFor(M, id, limit) {
    if (!M || id === 'you' || !M.mealsByNode) return [];
    return (M.mealsByNode.get(id) || []).slice(0, limit || 6);
  }

  function splitNames(str) {
    const parts = (typeof splitCompanionNames === 'function')
      ? splitCompanionNames(str)
      : String(str || '').split(/,|\band\b|&/i).map((n) => n.trim()).filter(Boolean);
    return parts;
  }

  function levelFor(t) {
    const size = t.people + t.places + t.dishes + t.cuisines;
    let idx = 0;
    LEVELS.forEach((l, i) => { if (size >= l.min) idx = i; });
    const next = LEVELS[idx + 1] || null;
    return {
      name: LEVELS[idx].name, size, next: next && next.name,
      toNext: next ? next.min - size : 0,
      progress: next ? (size - LEVELS[idx].min) / (next.min - LEVELS[idx].min) : 1,
    };
  }

  // ---------- taste match between you and someone who shares with you ----------

  // Cosine over what each of you has eaten and where, nudged by how closely you
  // rate the things you have in common. Built only from entries that person has
  // shared with you — so it is honest about how little it may be going on.
  function tasteMatch(model, userNodeId) {
    const person = model.reg.get(userNodeId);
    if (!person || !person.userId) return null;
    const isMine = (e) => !e.ownerId || e.ownerId === model.ctx.meId;
    const theirs = model.entries.filter((e) => e.ownerId === person.userId);
    const mine = model.entries.filter(isMine);
    if (theirs.length < 3 || mine.length < 3) return { pct: null, basis: theirs.length, overlap: [] };

    const WEIGHT = { dish: 1.5, place: 1.5, cuisine: 1, taste: .5 };
    function profile(list) {
      const v = new Map();
      list.forEach((e) => {
        (model.entryRefs[e.id] || []).forEach((id) => {
          const n = model.reg.get(id);
          if (!n || !WEIGHT[n.type]) return;
          const cur = v.get(id) || { n: 0, r: 0, rn: 0 };
          cur.n++;
          if (e.rating) { cur.r += Number(e.rating); cur.rn++; }
          v.set(id, cur);
        });
      });
      return v;
    }
    const a = profile(mine);
    const b = profile(theirs);
    let dot = 0; let na = 0; let nb = 0;
    a.forEach((x, id) => { const w = WEIGHT[model.reg.get(id).type]; na += (w * x.n) ** 2; if (b.has(id)) dot += w * x.n * w * b.get(id).n; });
    b.forEach((x, id) => { const w = WEIGHT[model.reg.get(id).type]; nb += (w * x.n) ** 2; });
    const cosine = (na && nb) ? dot / Math.sqrt(na * nb) : 0;

    const overlap = [];
    a.forEach((x, id) => {
      const y = b.get(id);
      const n = model.reg.get(id);
      if (!y || (n.type !== 'dish' && n.type !== 'place')) return;
      overlap.push({ id, label: n.label, type: n.type, mine: x.rn ? x.r / x.rn : null, theirs: y.rn ? y.r / y.rn : null, n: x.n + y.n });
    });
    overlap.sort((p, q) => q.n - p.n);
    const rated = overlap.filter((o) => o.mine && o.theirs);
    const agreement = rated.length ? rated.reduce((s, o) => s + (1 - Math.abs(o.mine - o.theirs) / 4), 0) / rated.length : 0.5;
    const pct = Math.round(100 * Math.min(1, cosine * 0.7 + agreement * 0.3 * Math.min(1, overlap.length / 3)));
    return { pct, basis: theirs.length, overlap };
  }

  // ---------- insights ----------

  function buildInsights(M) {
    const out = [];
    const all = [...M.reg.values()];
    const ofType = (t) => all.filter((n) => n.type === t);
    const focus = (id) => (M.kept.has(id) ? id : null);
    const isMine = (e) => !e.ownerId || e.ownerId === M.ctx.meId;
    const nm = (n) => n.label;
    const stars = (x) => `${round1(x)}★`;

    // 1. the closest taste match among people who share with you
    let twin = null;
    ofType('person').filter((n) => n.connection && n.theirs >= 3).forEach((n) => {
      const m = tasteMatch(M, n.id);
      if (m && m.pct !== null && m.overlap.length >= 2 && (!twin || m.pct > twin.m.pct)) twin = { n, m };
    });
    if (twin && twin.m.pct >= 35) {
      const sample = twin.m.overlap.slice(0, 2).map((o) => o.label);
      out.push({
        kind: 'twin', icon: 'people', focus: focus(twin.n.id),
        title: `${nm(twin.n)} is your closest taste match`,
        body: `${twin.m.pct}% alike across the ${twin.m.overlap.length} ${twin.m.overlap.length === 1 ? 'place or dish' : 'places and dishes'} you've both had${sample.length ? ` — like ${listJoin(sample)}` : ''}.`,
      });
    }

    // 2. something a connection loved that you haven't tried
    const myPlaces = new Set(M.entries.filter(isMine).map((e) => e.placeName && placeKey(e.placeName)).filter(Boolean));
    const myDishes = new Set(M.entries.filter(isMine).map((e) => norm(e.food)).filter(Boolean));
    const picks = new Map();
    M.entries.filter((e) => !isMine(e) && Number(e.rating) >= 4).forEach((e) => {
      const who = M.ctx.names.get(e.ownerId) || {};
      const cands = [];
      if (e.placeName && !myPlaces.has(placeKey(e.placeName))) cands.push({ kind: 'place', key: `pl:${placeKey(e.placeName)}`, label: e.placeName });
      if (e.food && !myDishes.has(norm(e.food))) cands.push({ kind: 'dish', key: `d:${norm(e.food)}`, label: e.food });
      cands.forEach((c) => {
        const cur = picks.get(c.key) || { ...c, ratings: [], who: new Set(), ownerIds: new Set() };
        cur.ratings.push(Number(e.rating));
        cur.who.add(who.name || 'Someone you know');
        cur.ownerIds.add(e.ownerId);
        picks.set(c.key, cur);
      });
    });
    const tryNext = [...picks.values()].sort((a, b) =>
      (a.kind === b.kind ? 0 : (a.kind === 'place' ? -1 : 1))
      || b.who.size - a.who.size
      || (b.ratings.reduce((s, x) => s + x, 0) / b.ratings.length) - (a.ratings.reduce((s, x) => s + x, 0) / a.ratings.length)
      || b.ratings.length - a.ratings.length)[0];
    if (tryNext) {
      const rating = tryNext.ratings.reduce((s, x) => s + x, 0) / tryNext.ratings.length;
      const who = [...tryNext.who];
      out.push({
        kind: 'try', icon: 'compass', focus: focus(tryNext.key) || focus(`p:u:${[...tryNext.ownerIds][0]}`),
        title: `${listJoin(who.slice(0, 2))} loved ${tryNext.label}`,
        body: `Rated ${stars(rating)} by ${who.length > 1 ? 'people in your circle' : who[0]} — ${tryNext.kind === 'place' ? "you haven't been yet" : "it isn't in your journal yet"}.`,
        wish: { kind: tryNext.kind, title: tryNext.label, by: who[0] },
      });
    }

    // 3. a place where you always order the same thing
    let sig = null;
    ofType('place').filter((p) => p.mine >= 3 && M.kept.has(p.id)).forEach((p) => {
      const tally = new Map();
      p.entryIds.forEach((eid) => {
        (M.entryRefs[eid] || []).forEach((id) => { if (id.startsWith('d:')) tally.set(id, (tally.get(id) || 0) + 1); });
      });
      const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] >= 3 && top[1] / p.count >= 0.6 && (!sig || top[1] > sig.c)) sig = { p, d: M.reg.get(top[0]), c: top[1] };
    });
    if (sig) {
      out.push({
        kind: 'signature', icon: 'plate', focus: focus(sig.p.id),
        title: `Your order at ${nm(sig.p)} is ${nm(sig.d)}`,
        body: `You've had it ${sig.c} of your ${sig.p.count} visits. Some places just have one dish.`,
      });
    }

    // 4. the person you eat best with
    const people = ofType('person').filter((n) => n.count >= 3 && !n.roles.has('group'));
    const closest = people.slice().sort((a, b) => b.count - a.count)[0];
    const happiest = people.filter((n) => n.ratingN >= 3 && M.avgAll)
      .sort((a, b) => (b.avg - M.avgAll) - (a.avg - M.avgAll))[0];
    if (happiest && happiest.avg - M.avgAll >= 0.3) {
      out.push({
        kind: 'bond', icon: 'heart', focus: focus(happiest.id),
        title: `Meals with ${nm(happiest)} score higher`,
        body: `You rate them ${stars(happiest.avg)} on average, against ${stars(M.avgAll)} overall.`,
      });
    } else if (closest) {
      out.push({
        kind: 'bond', icon: 'heart', focus: focus(closest.id),
        title: `${nm(closest)} is at your table most`,
        body: `${plural(closest.count, 'meal')} together${closest.avg ? `, averaging ${stars(closest.avg)}` : ''}.`,
      });
    }

    // 5. a dish or place that brings different people together
    let hub = null;
    [...ofType('dish'), ...ofType('place')].filter((n) => M.kept.has(n.id)).forEach((n) => {
      const who = new Set();
      n.entryIds.forEach((eid) => (M.entryRefs[eid] || []).forEach((id) => {
        const p = M.reg.get(id);
        if (p && p.type === 'person' && !p.roles.has('group')) who.add(id);
      }));
      if (who.size >= 3 && (!hub || who.size > hub.k)) hub = { n, k: who.size };
    });
    if (hub) {
      out.push({
        kind: 'crossroads', icon: 'people', focus: focus(hub.n.id),
        title: `${nm(hub.n)} brings people together`,
        body: `You've had it with ${hub.k} different people. A real crossroads in your graph.`,
      });
    }

    // 6. a favourite you haven't had in a while
    const due = [...ofType('dish'), ...ofType('place')]
      .filter((n) => M.kept.has(n.id) && n.mine >= 3 && n.ratingN >= 2 && n.avg >= 4.3 && n.last)
      .map((n) => ({ n, days: daysBetween(parseDay(n.last), M.now) }))
      .filter((x) => x.days >= 45)
      .sort((a, b) => (b.n.avg * b.n.count) - (a.n.avg * a.n.count))[0];
    if (due) {
      out.push({
        kind: 'overdue', icon: 'clock', focus: focus(due.n.id),
        title: `Time for ${nm(due.n)} again?`,
        body: `${due.days} days since your last ${due.n.type === 'place' ? 'visit' : 'one'} — and you rate it ${stars(due.n.avg)}.`,
      });
    }

    // 7. what a great meal feels like for you
    const tastes = ofType('taste').sort((a, b) => b.count - a.count);
    const tasteEntries = M.entries.filter((e) => (e.likedQualities || []).length).length;
    if (tastes.length >= 2 && tasteEntries >= 5) {
      out.push({
        kind: 'flavour', icon: 'sparkle', focus: focus(tastes[0].id),
        title: 'What makes a meal land for you',
        body: `${nm(tastes[0])} and ${nm(tastes[1])} come up most when you love something.`,
      });
    }

    // 8. what is new
    const fresh = all
      .filter((n) => M.kept.has(n.id) && n.type !== 'taste' && n.type !== 'cuisine' && n.type !== 'occasion' && n.first && n.count >= 2 && daysBetween(parseDay(n.first), M.now) <= 30)
      .sort((a, b) => b.count - a.count)[0];
    if (fresh) {
      out.push({
        kind: 'new', icon: 'bolt', focus: focus(fresh.id),
        title: `${nm(fresh)} just joined your graph`,
        body: `${plural(fresh.count, 'meal')} in the last month and already a regular.`,
      });
    }
    return out.slice(0, 6);
  }

  // ---------- detail for one node ----------

  function describe(M, id) {
    const n = id === 'you' ? null : M.reg.get(id);
    if (id === 'you') {
      return {
        id, type: 'you', title: (M.ctx.meName || 'You'), sub: 'The centre of your graph',
        stats: [
          { k: 'Meals', v: String(M.totals.mine) },
          { k: 'Shared with you', v: String(M.totals.shared) },
          { k: 'People', v: String(M.totals.people) },
        ],
        sections: [], recent: [], meals: [], match: null, links: null, wish: null,
      };
    }
    if (!n) return null;
    const isMine = (e) => !e.ownerId || e.ownerId === M.ctx.meId;

    // what travelled with it: same-meal tallies by type, over every meal (not just the drawn ones)
    const tallies = { person: new Map(), place: new Map(), dish: new Map(), cuisine: new Map(), taste: new Map(), occasion: new Map() };
    n.entryIds.forEach((eid) => (M.entryRefs[eid] || []).forEach((rid) => {
      if (rid === n.id) return;
      const r = M.reg.get(rid);
      if (r) tallies[r.type].set(rid, (tallies[r.type].get(rid) || 0) + 1);
    }));
    const top = (type, k) => [...tallies[type].entries()].sort((a, b) => b[1] - a[1]).slice(0, k)
      .map(([rid, c]) => ({ id: M.kept.has(rid) ? rid : null, label: M.reg.get(rid).label, meta: `${c}×` }));

    const sections = [];
    const push = (title, items) => { if (items.length) sections.push({ title, items }); };
    if (n.type === 'person') {
      push('Eat together', top('dish', 3));
      push('Where', top('place', 3));
      push('Occasions', top('occasion', 3));
    } else if (n.type === 'place') {
      push('What you have here', top('dish', 4));
      push('Who comes along', top('person', 3));
      push('Occasions', top('occasion', 3));
    } else if (n.type === 'dish') {
      push('Where', top('place', 3));
      push('Who joins you', top('person', 3));
      push('Occasions', top('occasion', 3));
    } else if (n.type === 'occasion') {
      push('Dishes', top('dish', 4));
      push('Places', top('place', 3));
      push('Who was there', top('person', 3));
    } else if (n.type === 'cuisine') {
      push('Favourite dishes', top('dish', 4));
      push('Favourite places', top('place', 3));
      push('Who joins you', top('person', 3));
    } else {
      push('Dishes behind it', top('dish', 4));
      push('Places', top('place', 3));
    }

    // A dish carries its cuisine as a tag ("Dish · Indian") instead of needing the cuisine node to be looked for.
    const cuisineTag = n.type === 'dish' ? top('cuisine', 1)[0] : null;

    const stats = [{ k: n.type === 'person' ? 'Meals' : 'Times', v: String(n.count) }];
    if (n.avg) stats.push({ k: 'Avg rating', v: `${round1(n.avg)}★` });
    if (n.last) stats.push({ k: 'Last', v: ago(n.last, M.now) });

    let match = null;
    let wish = null;
    if (n.connection) {
      match = tasteMatch(M, n.id);
      if (match) {
        match.theirsOnly = [];
        const myPlaces = new Set(M.entries.filter(isMine).map((e) => e.placeName && placeKey(e.placeName)).filter(Boolean));
        const seen = new Set();
        M.entries.filter((e) => e.ownerId === n.userId && Number(e.rating) >= 4 && e.placeName).forEach((e) => {
          const k = placeKey(e.placeName);
          if (myPlaces.has(k) || seen.has(k)) return;
          seen.add(k);
          match.theirsOnly.push({ label: e.placeName, rating: Number(e.rating) });
        });
        match.theirsOnly = match.theirsOnly.sort((a, b) => b.rating - a.rating).slice(0, 3);
      }
    } else if (n.type === 'place' && n.theirs > 0 && n.mine === 0) {
      const owner = n.entryIds.map((eid) => M.entryById[eid]).find((e) => !isMine(e));
      const who = owner && (M.ctx.names.get(owner.ownerId) || {}).name;
      wish = { kind: 'place', title: n.label, by: who || null };
    }

    const recent = n.entryIds.map((eid) => M.entryById[eid]).filter(Boolean)
      .sort((a, b) => String(dateOf(b)).localeCompare(String(dateOf(a)))).slice(0, 3)
      .map((e) => ({
        id: e.id, title: e.food || e.placeName,
        meta: [!isMine(e) ? ((M.ctx.names.get(e.ownerId) || {}).name || 'Shared') : null, e.placeName && e.food ? e.placeName : null, shortDate(dateOf(e))]
          .filter(Boolean).join(' · '),
      }));

    // The Meals link only goes where the entries page can filter to it.
    let links = null;
    if (n.type === 'place') links = `entries.html?place=${encodeURIComponent(n.label)}`;
    else if (n.type === 'person' && !n.connection && !n.roles.has('group')) links = `entries.html?person=${encodeURIComponent(n.label)}`;
    else if (n.type === 'dish') links = `entries.html?q=${encodeURIComponent(n.label)}`;

    const roleBits = [];
    if (n.connection) roleBits.push('On 8w/me');
    else if (n.type === 'person') roleBits.push(n.sub);
    if (n.roles.has('cook')) roleBits.push('cooks');
    if (n.theirs && n.connection) roleBits.push(`${plural(n.theirs, 'meal')} shared with you`);
    if (n.mine && n.connection && n.roles.has('shared-to')) roleBits.push(`${plural(n.mine, 'meal')} you shared`);

    return {
      id, type: n.type, title: n.label,
      sub: n.type === 'person' ? roleBits.filter(Boolean).join(' · ') : (cuisineTag ? `${TYPE_LABEL[n.type]} · ${cuisineTag.label}` : TYPE_LABEL[n.type]),
      avatar: n.avatar, stats, sections, recent, match, links, wish,
      mealTotal: (M.mealsByNode.get(id) || []).length,
      meals: mealsFor(M, id, 6).map((m) => ({
        id: m.id, title: m.title, date: m.date, when: shortDate(m.date), mine: m.mine, rating: m.rating, items: m.items,
        owner: !m.mine ? ((M.ctx.names.get(m.ownerId) || {}).name || 'Shared') : null,
      })),
      first: n.first, last: n.last,
    };
  }

  return { TYPES, TYPE_LABEL, TYPE_PLURAL, LEVELS, build, describe, mealsFor, tasteMatch, ago, shortDate, parseDay, dateOf, plural, round1, stripLead };
})();
