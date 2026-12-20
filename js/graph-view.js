// The food graph, drawn. Takes the model from graph.js and gives it a layout,
// a picture you can poke at, a side panel for whatever you poke, and a replay
// that grows the whole thing from your first meal to today.
//
// Plain SVG on purpose: every node is a real focusable element with a label, so
// the graph works from the keyboard and with a screen reader, and the theme
// follows the page for free. The layout is a small force simulation written
// here (a few hundred ticks over ~50 nodes — nothing a library is needed for);
// it is seeded from each node's id, so your graph looks the same every visit.
const AteWithMeGraphView = (() => {
  const G = AteWithMeGraph;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const TYPE_ICON = { person: 'person', place: 'pin', dish: 'plate', cuisine: 'compass', taste: 'sparkle', occasion: 'calendar' };
  // How many of a thing's meals open up around it when you tap it (the newest ones; the panel lists the same).
  const MEALS_SHOWN = 6;
  const SCOPES = [
    { id: 'all', label: 'Everyone' },
    { id: 'mine', label: 'Just me' },
    { id: 'shared', label: 'Shared with me' },
  ];
  const EMPTY_COPY = {
    all: 'Nothing here yet. Save a few meals and the connections start to appear.',
    mine: "You haven't saved any meals yet. Add one and it becomes the first node.",
    shared: 'Nobody has shared a meal with you yet. When they do, their places and dishes link up with yours here.',
  };

  const reduceMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const esc = escapeHtml;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  function el(name, attrs, parent) {
    const n = document.createElementNS(SVGNS, name);
    if (attrs) Object.keys(attrs).forEach((k) => n.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(n);
    return n;
  }

  function hash01(str, salt) {
    let h = 2166136261 ^ salt;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10000) / 10000;
  }
  // Size is relative to the busiest thing in this graph, so a journal where everything
  // has been eaten 200 times doesn't render as 40 identical giants.
  const radiusFor = (n, max) => 11 + 18 * Math.sqrt(n.count / Math.max(1, max));

  // ---------- layout ----------

  // Where each type of thing drifts to, as a fraction of half the stage from the
  // centre. Weak: the links decide the detail, this only keeps the kinds apart.
  const ANCHOR = { person: [-0.52, -0.16], place: [0.54, 0.04], dish: [-0.12, 0.6], cuisine: [0.24, -0.58], taste: [0.62, 0.6], occasion: [-0.5, -0.6] };

  // W x H is the whole picture; view is the box on screen. Node size follows the box, so a wider picture gives the nodes more room
  // instead of making them bigger.
  function makeSim(model, W, H, seed, view) {
    const k = clamp(Math.sqrt(((view ? view.w * view.h : W * H)) / (900 * 560)), 0.62, 1.15);
    const cx = W / 2;
    const cy = H / 2;
    const list = [];
    const by = new Map();
    const you = { id: 'you', type: 'you', r: 31 * k, x: cx, y: cy, vx: 0, vy: 0, fixed: true };
    list.push(you); by.set('you', you);
    const maxCount = Math.max(1, ...model.nodes.map((n) => n.count));
    model.nodes.forEach((n) => {
      const a = ANCHOR[n.type];
      const s = seed && seed.get(n.id);
      const ang = hash01(n.id, 7) * Math.PI * 2;
      const rad = (40 + hash01(n.id, 13) * 70) * k;
      const p = {
        id: n.id, type: n.type, r: radiusFor(n, maxCount) * k, count: n.count,
        x: s ? s.x : cx + a[0] * (W / 2) * 0.8 + Math.cos(ang) * rad,
        y: s ? s.y : cy + a[1] * (H / 2) * 0.8 + Math.sin(ang) * rad,
        vx: 0, vy: 0, fixed: false,
      };
      list.push(p); by.set(n.id, p);
    });
    const links = model.edges.map((e) => ({ e, a: by.get(e.a), b: by.get(e.b) })).filter((l) => l.a && l.b);

    function step(alpha) {
      links.forEach(({ e, a, b }) => {
        const dx = b.x - a.x; const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 1;
        const rest = (e.hub ? (b.type === 'person' ? 120 : 150) : 74 + 66 / Math.sqrt(e.w)) * k + (a.r + b.r) * 0.55;
        const str = e.weak ? 0.012 : (e.hub ? 0.1 : Math.min(0.3, 0.05 + 0.035 * e.w));
        const f = ((d - rest) / d) * str * alpha;
        const wa = a.fixed ? 0 : (b.fixed ? 1 : 0.5);
        const wb = b.fixed ? 0 : (a.fixed ? 1 : 0.5);
        a.vx += dx * f * wa; a.vy += dy * f * wa;
        b.vx -= dx * f * wb; b.vy -= dy * f * wb;
      });
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const A = list[i]; const B = list[j];
          let dx = B.x - A.x; let dy = B.y - A.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = (hash01(A.id + B.id, 3) - 0.5); dy = (hash01(B.id + A.id, 5) - 0.5); d2 = dx * dx + dy * dy + 0.01; }
          const d = Math.sqrt(d2);
          const minD = A.r + B.r + 20 * k;
          let push = (620 * k * k) / d * alpha;
          if (d < minD) push += (minD - d) * 0.55;
          const ux = dx / d; const uy = dy / d;
          if (!A.fixed) { A.vx -= ux * push; A.vy -= uy * push; }
          if (!B.fixed) { B.vx += ux * push; B.vy += uy * push; }
        }
      }
      list.forEach((n) => {
        if (n.fixed) return;
        const a = ANCHOR[n.type];
        n.vx += (cx + a[0] * (W / 2) * 0.8 - n.x) * 0.01 * alpha;
        n.vy += (cy + a[1] * (H / 2) * 0.8 - n.y) * 0.01 * alpha;
        if (n.type === 'person' || n.type === 'cuisine') {
          const dx = n.x - cx; const dy = n.y - cy;
          const d = Math.hypot(dx, dy) || 1;
          const ring = (n.type === 'person' ? 0.3 : 0.37) * Math.min(W, H);
          n.vx += (dx / d) * (ring - d) * 0.016 * alpha;
          n.vy += (dy / d) * (ring - d) * 0.016 * alpha;
        }
        n.vx += (cx - n.x) * 0.0025; n.vy += (cy - n.y) * 0.0025;
        n.vx *= 0.8; n.vy *= 0.8;
        n.x += n.vx; n.y += n.vy;
        const pad = n.r + 8;
        n.x = clamp(n.x, pad, W - pad);
        n.y = clamp(n.y, pad, H - pad - 16);
      });
    }
    function settle(ticks, from) {
      let alpha = from || 1;
      for (let t = 0; t < ticks; t++) { step(alpha); alpha = Math.max(0.03, alpha * 0.99); }
    }
    return { list, by, step, settle, k, cx, cy };
  }

  // ---------- label placement ----------
  // Greedy: the biggest things claim a label spot first (right of the node, then
  // left, below, above); a label that would land on another label or node simply
  // stays hidden until you hover or select. Nothing overlaps, nothing is lost.

  // The replay's stops. Monthly once the journal spans three months; before that
  // a month-by-month replay would have one or two stops, so it steps by week (or
  // by day for a journal under two weeks old) and a new journal can replay too.
  function buildSteps(first, now) {
    const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const monthly = [];
    let y = first.getFullYear(); let m = first.getMonth();
    while (y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth())) {
      const end = new Date(y, m + 1, 0);
      monthly.push({ label: end.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }), cutoff: iso(end) });
      m += 1; if (m > 11) { m = 0; y += 1; }
    }
    if (monthly.length >= 3) return monthly;

    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const spanDays = Math.max(0, Math.round((today - first) / 86400000));
    const unit = spanDays >= 14 ? 7 : 1;
    const steps = [];
    for (let t = unit - 1; ; t += unit) {
      const end = new Date(first.getFullYear(), first.getMonth(), first.getDate() + t);
      steps.push({ label: end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), cutoff: iso(end) });
      if (end >= today || steps.length > 40) break;
    }
    return steps;
  }

  // k is the current zoom. A label keeps the same size on screen however far in
  // you are, so in graph units it takes up 1/k of the space — zooming into a
  // crowded corner is what lets the labels hidden at k = 1 find room.
  function placeLabels(items, W, H, k = 1) {
    const boxes = items.map((i) => ({ id: i.id, x0: i.x - i.r, y0: i.y - i.r, x1: i.x + i.r, y1: i.y + i.r }));
    const hit = (b, own) => boxes.some((o) => o.id !== own && b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
    const out = new Map();
    items.slice().sort((a, b) => b.prio - a.prio).forEach((i) => {
      const w = (i.text.length * 6.5 + 6) / k;
      const h = 15 / k;
      const g1 = 4 / k; const g2 = 7 / k; const g3 = 2 / k; const g4 = 14 / k; const g5 = 6 / k;
      const opts = [
        { x0: i.x + i.r + g1, y0: i.y - h / 2, anchor: 'start', tx: i.x + i.r + g2, ty: i.y + g1 },
        { x0: i.x - i.r - g1 - w, y0: i.y - h / 2, anchor: 'end', tx: i.x - i.r - g2, ty: i.y + g1 },
        { x0: i.x - w / 2, y0: i.y + i.r + g3, anchor: 'middle', tx: i.x, ty: i.y + i.r + g4 },
        { x0: i.x - w / 2, y0: i.y - i.r - g3 - h, anchor: 'middle', tx: i.x, ty: i.y - i.r - g5 },
      ];
      for (const o of opts) {
        const b = { x0: o.x0, y0: o.y0, x1: o.x0 + w, y1: o.y0 + h };
        if (b.x0 < 2 || b.x1 > W - 2 || b.y0 < 2 || b.y1 > H - 2) continue;
        if (hit(b, i.id)) continue;
        boxes.push({ id: i.id + ':label', ...b });
        out.set(i.id, { anchor: o.anchor, dx: o.tx - i.x, dy: o.ty - i.y });
        return;
      }
      if (i.forced) {
        const o = opts[2];
        out.set(i.id, { anchor: o.anchor, dx: o.tx - i.x, dy: o.ty - i.y });
      }
    });
    return out;
  }

  // ---------- the component ----------

  function mount(root, opts) {
    const S = {
      scope: 'all',
      layers: { person: true, place: true, dish: true, cuisine: true, taste: true, occasion: true },
      selected: null, hover: null, model: null, sim: null, W: 0, H: 0, vw: 0, vh: 0, pad: 0, mealFocus: null, vis: new Map(),
      cutoff: null, step: 0, steps: [], playing: null, newIds: new Set(), drag: null, raf: 0,
      z: { k: 1, x: 0, y: 0 },
    };
    const E = { nodes: new Map(), edges: new Map(), meals: new Map() };

    root.innerHTML = `
      <header class="kg-head">
        <div class="kg-head-copy">
          <p class="eyebrow">food graph</p>
          <h2 id="kg-title">Your food universe</h2>
          <p class="kg-sub">Every dish, place and person from your entries and the ones shared with you, wired together by the meals they share.</p>
        </div>
        <div class="kg-level" id="kg-level" aria-live="polite"></div>
      </header>

      <div class="kg-controls">
        <div class="seg" role="group" aria-label="Whose meals">${SCOPES.map((s) => `<button type="button" data-scope="${s.id}" aria-pressed="${s.id === 'all'}">${s.label}</button>`).join('')}</div>
        <div class="kg-layers chip-grid" role="group" aria-label="What to show">${G.TYPES.map((t) => `<button type="button" class="chip small kg-layer kg-t-${t}" data-layer="${t}" aria-pressed="true"><i class="kg-dot" aria-hidden="true"></i>${G.TYPE_PLURAL[t]} <span class="chip-tag" data-count="${t}"></span></button>`).join('')}</div>
        <span class="kg-new" id="kg-new" hidden></span>
      </div>

      <div class="kg-body">
        <div class="kg-stage edge" id="kg-stage" data-sel="">
          <svg id="kg-svg" role="group" aria-labelledby="kg-title kg-desc" focusable="false">
            <defs>${['person', 'place', 'dish', 'cuisine', 'taste', 'occasion', 'you'].map((t) => `<radialGradient id="kg-g-${t}"><stop offset="0" style="stop-color:var(--kg-${t});stop-opacity:var(--kg-glow)"/><stop offset="1" style="stop-color:var(--kg-${t});stop-opacity:0"/></radialGradient>`).join('')}</defs>
            <g class="kg-world" id="kg-world">
              <g class="kg-zoom-g" id="kg-zoomg">
                <g id="kg-orbits" aria-hidden="true"></g>
                <g id="kg-edges" aria-hidden="true"></g>
                <g id="kg-meals" class="kg-meals"></g>
                <g id="kg-nodes"></g>
                <g id="kg-labels" aria-hidden="true"></g>
              </g>
            </g>
          </svg>
          <div class="kg-zoom" role="group" aria-label="Zoom the graph">
            <button type="button" class="kg-zoom-btn" data-zoom="in" aria-label="Zoom in" title="Zoom in (+)">+</button>
            <button type="button" class="kg-zoom-btn" data-zoom="out" aria-label="Zoom out" title="Zoom out (−)">−</button>
            <button type="button" class="kg-zoom-btn kg-zoom-fit" data-zoom="reset" aria-label="Back to the centre" title="Back to the centre (0)" hidden>Centre</button>
          </div>
          <p class="kg-empty" id="kg-empty" hidden></p>
          <p class="kg-hint" id="kg-hint">Tap a node to open its meals · slide sideways to see more · pinch to zoom</p>
          <p class="sr-only" id="kg-desc"></p>
          <p class="sr-only" id="kg-live" role="status" aria-live="polite"></p>
        </div>
        <aside class="kg-panel" id="kg-panel" aria-label="Details"></aside>
      </div>

      <div class="kg-time" id="kg-time">
        <button type="button" class="btn btn-ghost btn-sm" id="kg-play"><span data-icon="clock"></span> <span id="kg-play-label">Replay your growth</span></button>
        <input type="range" id="kg-range" min="0" max="0" value="0" step="1" aria-label="Moment in time" />
        <output class="kg-when" id="kg-when" for="kg-range"></output>
      </div>

      <p class="kg-privacy"><span data-icon="lock"></span> Built only from entries you can already see — yours, and the ones people chose to share with you. Nothing here is public.</p>

      <details class="kg-list" id="kg-list">
        <summary>See everything as a list</summary>
        <div class="kg-list-grid" id="kg-list-grid"></div>
      </details>
    `;
    const $ = (sel) => root.querySelector(sel);
    const stage = $('#kg-stage');
    const svg = $('#kg-svg');
    const world = $('#kg-world');
    const zoomG = $('#kg-zoomg');
    const gOrbits = $('#kg-orbits');
    const gEdges = $('#kg-edges');
    const gMeals = $('#kg-meals');
    const gNodes = $('#kg-nodes');
    const gLabels = $('#kg-labels');
    const panel = $('#kg-panel');
    const range = $('#kg-range');
    if ((typeof AteWithMeIcons !== 'undefined')) AteWithMeIcons.hydrate(root);

    const overlayMode = () => !(window.matchMedia && window.matchMedia('(min-width: 980px)').matches);

    // ---------- zoom ----------
    // The graph is laid out once at 1×. Zooming only moves the camera — a scale
    // and a shift on one inner group — so nothing is re-simulated and every node
    // keeps its place. Below 1× the picture simply sits smaller in the middle.
    // S.W / S.H are the size of the whole picture; S.vw / S.vh are what you can see of it (the box on screen). With many things the
    // picture is wider than the box and you slide sideways to see the rest, instead of everything being squeezed into one view.
    let MIN_K = 0.6;
    const MAX_K = 4;
    // S.pad is the strip at the bottom covered by the details sheet on a phone. While it is open the picture may be lifted by more than that
    // (lift), so even a node at the very bottom can be brought up into the clear part above the sheet.
    const lift = () => (S.pad ? Math.max(S.pad, Math.round(S.vh * 0.6)) : 0);
    function clampZoom() {
      const z = S.z;
      z.k = clamp(z.k, MIN_K, MAX_K);
      const cw = S.W * z.k; const ch = S.H * z.k + lift();
      z.x = cw <= S.vw ? (S.vw - cw) / 2 : clamp(z.x, S.vw - cw, 0);
      z.y = ch <= S.vh ? (S.vh - ch) / 2 : clamp(z.y, S.vh - ch, 0);
    }
    const homeX = () => (S.vw - S.W) / 2;
    const canPan = () => S.W * S.z.k > S.vw + 1 || S.H * S.z.k + lift() > S.vh + 1;
    // How much wider than the box the picture is: more things, more room, so labels and nodes are not on top of each other.
    function sizeWorld(M) {
      const per = S.vw >= 820 ? 8000 : 11000;
      const widen = clamp((M.nodes.length * per) / (S.vw * S.vh), 1, 2.4);
      S.W = Math.round(S.vw * (Math.round(widen * 20) / 20));
      S.H = S.vh;
      MIN_K = Math.min(0.6, S.vw / S.W);
    }
    function applyZoomStyle(animate) {
      const z = S.z;
      clampZoom();
      if (animate && !reduceMotion()) {
        stage.classList.add('is-zoom-anim');
        clearTimeout(applyZoomStyle.t);
        applyZoomStyle.t = setTimeout(() => stage.classList.remove('is-zoom-anim'), 280);
      }
      zoomG.style.transform = `translate(${z.x.toFixed(1)}px, ${z.y.toFixed(1)}px) scale(${z.k.toFixed(3)})`;
      svg.style.setProperty('--kg-z', z.k.toFixed(3));
      stage.classList.toggle('is-zoomed', z.k > 1.001);
      stage.classList.toggle('can-slide', S.W * z.k > S.vw + 1);
      const fit = root.querySelector('[data-zoom="reset"]');
      if (fit) fit.hidden = Math.abs(z.k - 1) < 0.001 && Math.abs(z.x - homeX()) < 6;
      const zin = root.querySelector('[data-zoom="in"]');
      if (zin) zin.disabled = z.k >= MAX_K - 0.001;
      const zout = root.querySelector('[data-zoom="out"]');
      if (zout) zout.disabled = z.k <= MIN_K + 0.001;
    }
    function applyZoom(animate) {
      applyZoomStyle(animate);
      layoutLabels();
    }
    // cx, cy are in graph-box pixels: the point that should stay under the cursor / fingers.
    function zoomAt(factor, cx, cy, animate) {
      const z = S.z;
      const k2 = clamp(z.k * factor, MIN_K, MAX_K);
      if (Math.abs(k2 - z.k) < 0.0005) return;
      const f = k2 / z.k;
      z.x = cx - (cx - z.x) * f;
      z.y = cy - (cy - z.y) * f;
      z.k = k2;
      applyZoom(animate);
    }
    function resetZoom(animate) {
      S.z.k = 1; S.z.x = homeX(); S.z.y = 0;
      applyZoom(animate);
    }
    // The bottom strip the details sheet covers (phones only), so the chosen node can be lifted into the clear part above it.
    const panelPad = () => (S.selected && overlayMode() && panel.classList.contains('is-open') ? panel.offsetHeight + 16 : 0);
    // Bring a node, and the people, dish, place and occasion of the meals opened around it, into the part of the box you can see. If they
    // do not all fit, the node itself wins. With force, always re-centre.
    function revealNode(id, force) {
      const rec = E.nodes.get(id);
      if (!rec || rec.x == null) return;
      S.pad = panelPad();
      const clearH = Math.max(120, S.vh - S.pad);
      const k = S.z.k;
      const m = 30;
      let x0 = rec.x - rec.sn.r; let x1 = rec.x + rec.sn.r; let y0 = rec.y - rec.sn.r; let y1 = rec.y + rec.sn.r;
      E.meals.forEach((ml) => ml.ends.forEach((eid) => {
        const r = E.nodes.get(eid);
        if (!r || r.x == null) return;
        x0 = Math.min(x0, r.x - r.sn.r); x1 = Math.max(x1, r.x + r.sn.r); y0 = Math.min(y0, r.y - r.sn.r); y1 = Math.max(y1, r.y + r.sn.r);
      }));
      if ((x1 - x0) * k > S.vw - 2 * m) { x0 = rec.x - rec.sn.r; x1 = rec.x + rec.sn.r; }
      if ((y1 - y0) * k > clearH - 2 * m) { y0 = rec.y - rec.sn.r; y1 = rec.y + rec.sn.r; }
      const inX = x0 * k + S.z.x >= m && x1 * k + S.z.x <= S.vw - m;
      const inY = y0 * k + S.z.y >= m && y1 * k + S.z.y <= clearH - m;
      if (force || !inX) S.z.x = S.vw / 2 - ((x0 + x1) / 2) * k;
      if (force || !inY) S.z.y = clearH / 2 - ((y0 + y1) / 2) * k;
      applyZoom(true);
    }
    const centerOn = (id) => revealNode(id, true);

    // ---------- build + draw ----------

    function ctxFor() {
      return {
        meId: opts.meId, meName: opts.meName, meAvatar: opts.meAvatar,
        names: opts.names, outShares: opts.outShares, sharedAt: opts.sharedAt,
        scope: S.scope, compact: S.vw < 560, now: new Date(), lastVisit: opts.lastVisit || null,
      };
    }

    function measure() {
      const r = stage.getBoundingClientRect();
      S.vw = Math.max(280, Math.round(r.width));
      S.vh = Math.max(320, Math.round(r.height));
      S.W = S.vw; S.H = S.vh;   // widened for the model in rebuild()
      svg.setAttribute('viewBox', `0 0 ${S.vw} ${S.vh}`);
      svg.setAttribute('width', String(S.vw));
      svg.setAttribute('height', String(S.vh));
    }

    function rebuild(seedPositions) {
      stopPlay();
      S.model = G.build(opts.entries, ctxFor());
      const M = S.model;
      sizeWorld(M);
      S.pad = 0; S.mealFocus = null;
      S.z = { k: 1, x: homeX(), y: 0 };
      applyZoomStyle();
      // "New since you last looked": things whose first meal was logged (or first shared with you) after the last visit.
      S.newIds = M.newIds;
      S.sim = makeSim(M, S.W, S.H, seedPositions, { w: S.vw, h: S.vh });
      S.sim.settle(seedPositions ? 150 : 340, seedPositions ? 0.45 : 1);

      // timeline: one stop per month from the first meal, ending on "today" —
      // or per week / per day while the journal is still young (see buildSteps)
      S.steps = [];
      const first = M.range.from && G.parseDay(M.range.from);
      if (first) S.steps = buildSteps(first, new Date());
      range.max = String(Math.max(0, S.steps.length - 1));
      range.value = range.max;
      S.cutoff = null;
      $('#kg-time').hidden = S.steps.length < 3 || !M.nodes.length;

      draw();
      renderChrome();
      if (S.selected && !S.sim.by.has(S.selected)) S.selected = null;
      applySelection();
      renderPanel();
      renderList();
      if (opts.onModel) opts.onModel(M);
    }

    function draw() {
      const M = S.model;
      gOrbits.replaceChildren(); gEdges.replaceChildren(); gNodes.replaceChildren(); gLabels.replaceChildren(); gMeals.replaceChildren();
      E.nodes = new Map(); E.edges = new Map(); E.meals = new Map();

      const sim = S.sim;
      [0.3, 0.52, 0.76].forEach((f) => {
        el('ellipse', { class: 'kg-orbit', cx: sim.cx, cy: sim.cy, rx: f * S.W * 0.5, ry: f * S.H * 0.5 }, gOrbits);
      });

      // Line weight is relative to this graph's own strongest link; a journal with
      // 300 visits to one place would otherwise paint every line at full strength.
      const maxW = Math.max(2, ...M.edges.filter((x) => !x.hub).map((x) => x.w));
      M.edges.forEach((ed) => {
        const p = el('path', { class: `kg-edge${ed.hub ? ' is-hub' : ''}${ed.weak ? ' is-weak' : ''}`, fill: 'none' }, gEdges);
        p.style.setProperty('--w', String(ed.hub ? 0.1 : Math.pow(ed.w / maxW, 0.7).toFixed(3)));
        E.edges.set(ed.id, { p, ed, bend: hash01(ed.id, 11) > 0.5 ? 1 : -1 });
      });
      // A line from You to every other thing, drawn only (never part of the layout, so nothing moves). It is shown when that thing would
      // otherwise float free, for example when only Places is switched on and their dishes are hidden, and for whatever is selected, so
      // every line can be followed back to You (feedback 2026-12-12: "all lines should start from me").
      M.nodes.forEach((n) => {
        const id = `you>${n.id}`;
        if (E.edges.has(id)) return;
        const ed = { id, a: 'you', b: n.id, w: n.count, hub: true, tie: true, weak: false, avg: n.avg, first: n.first, last: n.last };
        const p = el('path', { class: 'kg-edge is-hub is-tie', fill: 'none' }, gEdges);
        p.style.setProperty('--w', '0.1');
        E.edges.set(id, { p, ed, bend: hash01(id, 11) > 0.5 ? 1 : -1 });
      });

      const all = [M.you, ...M.nodes];
      all.forEach((n, i) => {
        const type = n.type;
        const sn = sim.by.get(n.id);
        if (!sn) return;
        const g = el('g', {
          class: `kg-node kg-t-${type}${n.id === 'you' ? ' is-you' : ''}`, tabindex: '0', role: 'button',
          'data-id': n.id, 'aria-pressed': 'false', 'aria-label': ariaFor(n),
        }, gNodes);
        g.style.setProperty('--i', String(i));
        g.setAttribute('data-enter', '');
        const inner = el('g', { class: 'kg-in' }, g);
        el('circle', { class: 'kg-halo', r: sn.r * 2.2, fill: `url(#kg-g-${type})` }, inner);
        if (n.id === 'you') el('circle', { class: 'kg-aura', r: sn.r + 6 }, inner);
        el('circle', { class: 'kg-disc', r: sn.r }, inner);
        el('circle', { class: 'kg-ring', r: sn.r + 5 }, inner);
        glyph(inner, n, sn.r);
        const label = el('text', { class: 'kg-label', 'text-anchor': 'middle' }, gLabels);
        label.textContent = shortLabel(n);
        label.setAttribute('data-id', n.id);
        E.nodes.set(n.id, { g, inner, label, n, sn });

        const peek = () => {
          const rec = E.nodes.get(n.id);
          if (!rec) return;
          if (!rec.off) {
            label.setAttribute('text-anchor', 'middle');
            label.setAttribute('x', rec.x.toFixed(1));
            label.setAttribute('y', (rec.y + rec.sn.r + 14 / S.z.k).toFixed(1));
          }
          label.classList.add('is-hover');
        };
        const unpeek = () => label.classList.remove('is-hover');
        g.addEventListener('pointerenter', () => { S.hover = n.id; peek(); });
        g.addEventListener('pointerleave', () => { S.hover = null; unpeek(); });
        g.addEventListener('focus', peek);
        g.addEventListener('blur', unpeek);
        g.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(n.id); }
        });
        g.addEventListener('click', () => select(n.id));
      });

      // start from the centre and fly out, unless motion is off
      const fromPos = new Map();
      all.forEach((n) => {
        const prev = S.prevPos && S.prevPos.get(n.id);
        fromPos.set(n.id, prev || { x: sim.cx, y: sim.cy });
      });
      S.fromPos = fromPos;
      S.cur = new Map(all.map((n) => [n.id, { x: sim.by.get(n.id).x, y: sim.by.get(n.id).y }]));
      if (reduceMotion()) {
        all.forEach((n) => E.nodes.get(n.id) && E.nodes.get(n.id).g.removeAttribute('data-enter'));
        paint(S.cur);
        applyVisibility();
        stage.classList.add('is-ready');
      } else {
        const t0 = performance.now();
        const total = 950;
        paint(fromPos);
        requestAnimationFrame(() => all.forEach((n) => E.nodes.get(n.id) && E.nodes.get(n.id).g.removeAttribute('data-enter')));
        const frame = (now) => {
          const t = clamp((now - t0) / total, 0, 1);
          const pos = new Map();
          all.forEach((n, i) => {
            const a = fromPos.get(n.id); const b = S.cur.get(n.id);
            const e = ease(clamp((t * total - i * 10) / (total - 260), 0, 1));
            pos.set(n.id, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e });
          });
          paint(pos);
          if (t < 1) S.raf = requestAnimationFrame(frame);
          else { paint(S.cur); applyVisibility(); stage.classList.add('is-ready'); }
        };
        stage.classList.remove('is-ready');
        cancelAnimationFrame(S.raf);
        S.raf = requestAnimationFrame(frame);
        applyVisibility();
      }
      $('#kg-desc').textContent = `Food graph with ${S.model.totals.people} people, ${S.model.totals.places} places, ${S.model.totals.dishes} dishes and ${S.model.totals.cuisines} cuisines. Use Tab to move between them and Enter to open details.`;
    }

    function glyph(parent, n, r) {
      if (n.id === 'you') {
        if (n.avatar) {
          const t = el('text', { class: 'kg-emoji', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': String(Math.round(r * 1.0)) }, parent);
          t.textContent = n.avatar;
        } else {
          el('image', { href: 'icons/mark.png', x: -r * 0.55, y: -r * 0.7, width: r * 1.1, height: r * 1.4, 'aria-hidden': 'true' }, parent);
        }
        return;
      }
      const node = S.model.reg.get(n.id);
      if (n.type === 'person' && !node.roles.has('group')) {
        const t = el('text', { class: node.avatar ? 'kg-emoji' : 'kg-initial', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': String(Math.round(r * (node.avatar ? 0.95 : 0.9))) }, parent);
        t.textContent = node.avatar || (n.label.trim()[0] || '?').toUpperCase();
        return;
      }
      const name = n.type === 'person' ? 'people' : TYPE_ICON[n.type];
      const size = r * 1.05;
      const s = el('svg', { class: 'kg-glyph', x: -size / 2, y: -size / 2, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' }, parent);
      s.innerHTML = (typeof AteWithMeIcons !== 'undefined' && AteWithMeIcons.inner) ? AteWithMeIcons.inner(name) : '';
    }

    function shortLabel(n) {
      const t = n.label || '';
      return t.length > 22 ? `${t.slice(0, 21)}…` : t;
    }
    function ariaFor(n) {
      if (n.id === 'you') return 'You, the centre of the graph';
      const node = S.model.reg.get(n.id);
      const bits = [`${n.label}, ${G.TYPE_LABEL[n.type].toLowerCase()}`, G.plural(node.count, 'meal')];
      if (node.avg) bits.push(`average ${G.round1(node.avg)} stars`);
      return bits.join(', ');
    }

    // ---------- painting ----------

    function curve(a, b, bend, len) {
      const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
      const nx = -(b.y - a.y) / (len || 1); const ny = (b.x - a.x) / (len || 1);
      const off = Math.min(26, len * 0.09) * bend;
      return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${(mx + nx * off).toFixed(1)} ${(my + ny * off).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
    }

    function paint(pos) {
      E.nodes.forEach((rec, id) => {
        const p = pos.get(id);
        if (!p) return;
        rec.g.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
        rec.x = p.x; rec.y = p.y;
        if (rec.off) {
          rec.label.setAttribute('x', (p.x + rec.off.dx).toFixed(1));
          rec.label.setAttribute('y', (p.y + rec.off.dy).toFixed(1));
        }
      });
      E.edges.forEach((rec) => {
        const a = pos.get(rec.ed.a); const b = pos.get(rec.ed.b);
        if (!a || !b) return;
        rec.p.setAttribute('d', curve(a, b, rec.bend, Math.hypot(b.x - a.x, b.y - a.y)));
      });
      paintMeals();
    }

    function livePositions() {
      const pos = new Map();
      S.sim.list.forEach((n) => pos.set(n.id, { x: n.x, y: n.y }));
      return pos;
    }

    function layoutLabels() {
      if (!S.vis.size) return;
      const rel = S.selected ? related(S.selected) : null;
      const items = [];
      E.nodes.forEach((rec, id) => {
        const visible = S.vis.get(id);
        if (!visible) return;
        const dim = rel && !rel.has(id);
        const count = rec.n.count || 0;
        const forced = id === 'you' || id === S.selected || (rel && rel.has(id));
        if (dim && id !== S.hover) return;
        items.push({
          id, x: rec.x, y: rec.y, r: rec.sn.r * (typeof visible === 'number' ? visible : 1), text: shortLabel(rec.n),
          prio: (id === 'you' ? 1e6 : 0) + (id === S.selected ? 5e5 : 0) + (rel && rel.has(id) ? 1e5 : 0) + count, forced,
        });
      });
      const out = placeLabels(items, S.W, S.H, S.z.k);
      E.nodes.forEach((rec, id) => {
        const o = out.get(id);
        rec.off = o || null;
        rec.label.classList.toggle('is-shown', !!o);
        if (o) {
          rec.label.setAttribute('text-anchor', o.anchor);
          rec.label.setAttribute('x', (rec.x + o.dx).toFixed(1));
          rec.label.setAttribute('y', (rec.y + o.dy).toFixed(1));
        }
      });
    }

    // Which links are on screen: both ends showing (and, in the replay, already born). A line from You to a thing that has other visible
    // links is extra, so it appears only for the thing that is selected; for a thing with none it always appears.
    function refreshEdges() {
      const cutoff = S.cutoff;
      const vis = S.vis;
      const born = (ed) => !cutoff || !ed.first || ed.first <= cutoff;
      const linked = new Set();
      S.model.edges.forEach((ed) => {
        if (!ed.hub && vis.get(ed.a) && vis.get(ed.b) && born(ed)) { linked.add(ed.a); linked.add(ed.b); }
      });
      E.edges.forEach((rec) => {
        const ed = rec.ed;
        let show = !!(vis.get(ed.a) && vis.get(ed.b) && born(ed));
        if (show && ed.tie) show = !linked.has(ed.b) || ed.b === S.selected;
        rec.p.toggleAttribute('data-hidden', !show);
      });
    }

    // Which nodes and links are on screen right now: the type switches and the
    // replay position both feed into this, and so does node size in the replay.
    function applyVisibility() {
      const M = S.model;
      const cutoff = S.cutoff;
      const vis = new Map([['you', 1]]);
      M.nodes.forEach((n) => {
        if (!S.layers[n.type]) { vis.set(n.id, 0); return; }
        if (!cutoff) { vis.set(n.id, 1); return; }
        let lo = 0; let hi = n.dates.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (n.dates[mid] <= cutoff) lo = mid + 1; else hi = mid; }
        vis.set(n.id, lo ? 0.55 + 0.45 * Math.sqrt(lo / n.count) : 0);
      });
      S.vis = vis;
      E.nodes.forEach((rec, id) => {
        const v = vis.get(id);
        const hidden = !v;
        rec.g.toggleAttribute('data-hidden', hidden);
        rec.g.setAttribute('tabindex', hidden ? '-1' : '0');
        rec.g.setAttribute('aria-hidden', hidden ? 'true' : 'false');
        rec.inner.style.setProperty('--s', hidden ? '0' : String(v));
      });
      refreshEdges();
      if (S.selected && !vis.get(S.selected)) { S.selected = null; S.mealFocus = null; S.pad = 0; applySelection(); renderPanel(); }
      else if (S.selected) { drawMeals(); highlight(); }
      layoutLabels();
      updateWhen();
      $('#kg-empty').hidden = M.nodes.length > 0;
      $('#kg-empty').textContent = EMPTY_COPY[S.scope];
    }

    // ---------- selection ----------

    // What lights up with a selected thing: the things it has been eaten with (the links), and the people, dish, place and occasion of
    // each meal that has opened around it. With one meal picked out, only that meal.
    function related(id) {
      const set = new Set([id]);
      const focus = S.mealFocus && E.meals.get(S.mealFocus);
      if (focus) { focus.ends.forEach((x) => set.add(x)); return set; }
      S.model.edges.forEach((ed) => { if (ed.a === id) set.add(ed.b); else if (ed.b === id) set.add(ed.a); });
      E.meals.forEach((rec) => rec.ends.forEach((x) => set.add(x)));
      return set;
    }

    // ---------- meals ----------
    // A meal is the joining point of its people, dish, place and occasion, like a node in a graph database. They are not all drawn (hundreds
    // would bury the picture); tapping a thing opens its newest few as small diamonds, each with a line to every part of that meal.
    function mealsShown() {
      const id = S.selected;
      if (!id || id === 'you') return [];
      return G.mealsFor(S.model, id, MEALS_SHOWN).filter((m) => !S.cutoff || String(m.date) <= S.cutoff);
    }
    function drawMeals() {
      gMeals.replaceChildren();
      E.meals = new Map();
      mealsShown().forEach((m) => {
        const ends = m.items.filter((it) => E.nodes.has(it.id) && S.vis.get(it.id));
        if (ends.length < 2) return;
        const g = el('g', { class: 'kg-meal', 'data-meal': m.id }, gMeals);
        const spokes = ends.map((it) => ({ it, p: el('path', { class: 'kg-mline' }, g) }));
        const rels = ends.map((it) => { const t = el('text', { class: 'kg-mrel', 'text-anchor': 'middle' }, g); t.textContent = it.rel; return t; });
        const hub = el('g', {
          class: 'kg-meal-hub', tabindex: '0', role: 'button', 'aria-pressed': 'false',
          'aria-label': `Meal: ${m.title}, ${G.shortDate(m.date)}. Show how it connects.`,
        }, g);
        el('circle', { class: 'kg-meal-hit', r: 17 }, hub);   // a thumb-sized target around the small diamond
        el('rect', { class: 'kg-meal-sq', x: -7.5, y: -7.5, width: 15, height: 15, rx: 3 }, hub);
        const dt = el('text', { class: 'kg-mdate', 'text-anchor': 'middle', y: 23 }, hub);
        dt.textContent = G.shortDate(m.date);
        const toggle = () => setMealFocus(S.mealFocus === m.id ? null : m.id);
        hub.addEventListener('click', (ev) => { ev.stopPropagation(); toggle(); });
        hub.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });
        E.meals.set(m.id, { g, hub, m, ends: ends.map((it) => it.id), spokes, rels });
      });
      if (S.mealFocus && !E.meals.has(S.mealFocus)) S.mealFocus = null;
      paintMeals();
    }
    // Each hub sits part of the way from the chosen thing towards the middle of its meal, nudged off any other hub.
    function paintMeals() {
      if (!E.meals.size) return;
      const sel = E.nodes.get(S.selected);
      if (!sel || sel.x == null) return;
      const placed = [];
      E.meals.forEach((rec) => {
        const pts = rec.ends.map((id) => E.nodes.get(id)).filter((r) => r && r.x != null);
        if (!pts.length) return;
        const mx = pts.reduce((a, r) => a + r.x, 0) / pts.length;
        const my = pts.reduce((a, r) => a + r.y, 0) / pts.length;
        let x = sel.x + (mx - sel.x) * 0.6; let y = sel.y + (my - sel.y) * 0.6;
        for (let pass = 0; pass < 8 && placed.some((q) => Math.hypot(q.x - x, q.y - y) < 30); pass++) {
          const ang = hash01(rec.m.id, 21) * Math.PI * 2 + pass * 0.9;
          x += Math.cos(ang) * 22; y += Math.sin(ang) * 22;
        }
        placed.push({ x, y });
        rec.hub.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
        rec.spokes.forEach(({ it, p }, i) => {
          const r = E.nodes.get(it.id);
          if (!r || r.x == null) return;
          p.setAttribute('d', `M${x.toFixed(1)} ${y.toFixed(1)}L${r.x.toFixed(1)} ${r.y.toFixed(1)}`);
          rec.rels[i].setAttribute('x', (x + (r.x - x) * 0.58).toFixed(1));
          rec.rels[i].setAttribute('y', (y + (r.y - y) * 0.58 - 4).toFixed(1));
        });
      });
    }
    function setMealFocus(id) {
      S.mealFocus = id && E.meals.has(id) ? id : null;
      highlight();
    }

    function applySelection() {
      const id = S.selected;
      stage.dataset.sel = id ? '1' : '';
      if (id) {
        const t = id === 'you' ? 'you' : S.model.reg.get(id).type;
        stage.style.setProperty('--kg-sel', `var(--kg-${t})`);
      }
      drawMeals();
      highlight();
    }

    function highlight() {
      const id = S.selected;
      const rel = id ? related(id) : null;
      stage.dataset.meals = E.meals.size ? '1' : '';
      gMeals.dataset.focus = S.mealFocus ? '1' : '';
      E.nodes.forEach((rec, nid) => {
        rec.g.classList.toggle('is-sel', nid === id);
        rec.g.classList.toggle('is-rel', !!rel && rel.has(nid));
        rec.g.setAttribute('aria-pressed', nid === id ? 'true' : 'false');
        rec.g.classList.toggle('is-new', S.newIds.has(nid));
      });
      E.edges.forEach((rec) => rec.p.classList.toggle('is-rel', !!id && (rec.ed.a === id || rec.ed.b === id)));
      E.meals.forEach((rec, mid) => {
        rec.g.classList.toggle('is-focus', mid === S.mealFocus);
        rec.hub.setAttribute('aria-pressed', String(mid === S.mealFocus));
      });
      panel.querySelectorAll('[data-meal]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.meal === S.mealFocus)));
      if (S.vis.size) refreshEdges();   // the selected thing's own line to You
      layoutLabels();
    }

    function select(id) {
      if (S.selected === id) return;
      S.selected = id;
      S.mealFocus = null;
      stage.classList.add('has-touched');
      applySelection();
      renderPanel();
      revealNode(id);   // after the sheet is open, so it knows how much of the picture the sheet covers
      announce(id);
      if (opts.onSelect) opts.onSelect(id);
    }
    function clearSelection() {
      if (!S.selected) return;
      S.selected = null;
      S.mealFocus = null;
      S.pad = 0;
      applySelection();
      renderPanel();
      applyZoom(true);
      $('#kg-live').textContent = '';
    }

    function announce(id) {
      const d = G.describe(S.model, id);
      if (!d) return;
      const bits = [d.title, d.sub].filter(Boolean);
      d.stats.forEach((s) => bits.push(`${s.k} ${s.v}`));
      $('#kg-live').textContent = bits.join('. ');
    }

    // Used by the insight cards: make sure the thing is actually on screen, then select it.
    function focusNode(id) {
      if (!id || !S.sim.by.has(id)) return;
      const rec = E.nodes.get(id);
      if (rec && id !== 'you') {
        const type = rec.n.type;
        if (!S.layers[type]) setLayer(type, true);
        if (S.cutoff) { S.cutoff = null; range.value = range.max; applyVisibility(); }
      }
      S.selected = null;
      select(id);
      centerOn(id);
      stage.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
    }

    // Nodes are locked in place on purpose (owner's decision, 2026-11-28): a tap selects, and a drag
    // anywhere — on a node or on empty space — moves the whole picture once it is zoomed in.

    // ---------- chrome around the stage ----------

    function renderChrome() {
      const M = S.model;
      G.TYPES.forEach((t) => {
        const total = { person: M.totals.people, place: M.totals.places, dish: M.totals.dishes, cuisine: M.totals.cuisines, taste: M.totals.tastes, occasion: M.totals.occasions }[t];
        const tag = root.querySelector(`[data-count="${t}"]`);
        if (tag) tag.textContent = String(total);
        // a kind of thing you have none of yet is just noise in the row
        const btn = root.querySelector(`[data-layer="${t}"]`);
        if (btn) btn.style.display = total ? '' : 'none';
      });
      const L = M.level;
      $('#kg-level').innerHTML = `
        <span class="kg-level-name"><span data-icon="sparkle"></span> ${esc(L.name)}</span>
        <span class="kg-level-bar" aria-hidden="true"><i style="inline-size:${Math.round(L.progress * 100)}%"></i></span>
        <span class="kg-level-note">${L.next ? `${L.toNext} more things to reach ${esc(L.next)}` : 'The whole universe, mapped'}</span>`;
      if ((typeof AteWithMeIcons !== 'undefined')) AteWithMeIcons.hydrate($('#kg-level'));

      const nu = $('#kg-new');
      const fresh = [...S.newIds].filter((id) => S.model.reg.has(id) && S.model.kept.has(id));
      if (fresh.length && S.scope === 'all') {
        nu.hidden = false;
        nu.textContent = `+${fresh.length} new since your last visit`;
      } else nu.hidden = true;
    }

    function renderPanel() {
      const M = S.model;
      const id = S.selected;
      panel.classList.toggle('is-open', !!id);
      if (!id) { panel.innerHTML = defaultPanel(M); return; }
      const d = G.describe(M, id);
      if (!d) { panel.innerHTML = defaultPanel(M); return; }

      const icon = d.type === 'you' ? 'sparkle' : (d.type === 'person' ? 'person' : TYPE_ICON[d.type]);
      const badge = (d.avatar && d.type === 'person')
        ? `<span class="kg-p-badge kg-t-${esc(d.type)}" aria-hidden="true">${esc(d.avatar)}</span>`
        : `<span class="kg-p-badge kg-t-${esc(d.type)}" aria-hidden="true">${AteWithMeIcons.svg(icon)}</span>`;

      const chip = (it) => (it.id
        ? `<button type="button" class="kg-chip kg-t-${esc(S.model.reg.get(it.id).type)}" data-focus="${esc(it.id)}"><i class="kg-dot" aria-hidden="true"></i>${esc(it.label)}<span>${esc(it.meta || '')}</span></button>`
        : `<span class="kg-chip is-plain">${esc(it.label)}<span>${esc(it.meta || '')}</span></span>`);

      let html = `
        <div class="kg-p-head">
          ${badge}
          <div class="kg-p-title"><h3 tabindex="-1">${esc(d.title)}</h3><p>${esc(d.sub)}</p></div>
          <button type="button" class="icon-btn kg-p-close" data-act="close" aria-label="Close details">${AteWithMeIcons.svg('x')}</button>
        </div>
        <dl class="kg-p-stats">${d.stats.map((s) => `<div><dt>${esc(s.k)}</dt><dd>${esc(s.v)}</dd></div>`).join('')}</dl>`;

      if (d.match) html += matchHtml(d);

      d.sections.forEach((sec) => {
        html += `<section class="kg-p-sec"><h4 aria-level="3">${esc(sec.title)}</h4><div class="kg-chips">${sec.items.map(chip).join('')}</div></section>`;
      });
      if (d.meals && d.meals.length) {
        const more = d.mealTotal > d.meals.length ? ` · newest ${d.meals.length} of ${d.mealTotal}` : '';
        html += `<section class="kg-p-sec"><h4 aria-level="3">Meals${esc(more)}</h4><ul class="kg-mrows">${d.meals.map((m) => {
          const bits = m.items.filter((it) => it.type !== 'dish').map((it) => `${it.rel} ${it.label}`);
          return `<li class="kg-mrow"><button type="button" class="kg-mbtn" data-meal="${esc(m.id)}" aria-pressed="false"><strong>${esc(m.title)}</strong><small>${esc([m.when, ...bits].filter(Boolean).join(' · '))}</small></button><a class="kg-mopen" href="entry-view.html?id=${encodeURIComponent(m.id)}" aria-label="Open ${esc(m.title)}">Open</a></li>`;
        }).join('')}</ul></section>`;
      } else if (d.recent && d.recent.length) {
        html += `<section class="kg-p-sec"><h4 aria-level="3">Recent meals</h4><ul class="kg-p-meals">${d.recent.map((r) => `<li><a href="entry-view.html?id=${encodeURIComponent(r.id)}"><strong>${esc(r.title)}</strong><small>${esc(r.meta)}</small></a></li>`).join('')}</ul></section>`;
      }
      const acts = [];
      if (d.links) acts.push(`<a class="btn btn-ghost btn-sm" href="${esc(d.links)}">All meals</a>`);
      if (d.wish) acts.push(`<button type="button" class="btn btn-sm" data-act="wish" data-kind="${esc(d.wish.kind)}" data-title="${esc(d.wish.title)}" data-by="${esc(d.wish.by || '')}"><span data-icon="bookmark"></span> Want to try</button>`);
      if (acts.length) html += `<div class="kg-p-actions">${acts.join('')}</div>`;

      panel.innerHTML = html;
      if ((typeof AteWithMeIcons !== 'undefined')) AteWithMeIcons.hydrate(panel);
    }

    function matchHtml(d) {
      const m = d.match;
      if (m.pct === null) {
        return `<div class="kg-match is-thin"><div class="kg-match-copy"><strong>Taste match</strong><p>Not enough shared meals to compare yet. After a few more, a match appears.</p></div></div>`;
      }
      const both = m.overlap.filter((o) => o.mine && o.theirs).slice(0, 3);
      return `
        <div class="kg-match">
          <div class="kg-match-ring" style="--p:${m.pct}" role="img" aria-label="${m.pct} percent taste match"><span>${m.pct}%</span></div>
          <div class="kg-match-copy"><strong>Taste match</strong><p>Worked out from the ${G.plural(m.basis, 'meal')} ${esc(d.title)} has shared with you.</p></div>
        </div>
        ${both.length ? `<section class="kg-p-sec"><h4 aria-level="3">You've both had</h4><ul class="kg-p-both">${both.map((o) => `<li><span>${esc(o.label)}</span><span class="kg-p-both-r">you ${G.round1(o.mine)}★ · them ${G.round1(o.theirs)}★</span></li>`).join('')}</ul></section>` : ''}
        ${m.theirsOnly && m.theirsOnly.length ? `<section class="kg-p-sec"><h4 aria-level="3">They loved, you haven't tried</h4><ul class="kg-p-both">${m.theirsOnly.map((o) => `<li><span>${esc(o.label)}</span><span class="kg-p-both-r">${G.round1(o.rating)}★</span></li>`).join('')}</ul></section>` : ''}`;
    }

    function defaultPanel(M) {
      const T = M.totals;
      const empty = !M.nodes.length;
      return `
        <div class="kg-p-head"><span class="kg-p-badge kg-t-you" aria-hidden="true">${AteWithMeIcons.svg('sparkle')}</span>
          <div class="kg-p-title"><h3>At a glance</h3><p>${esc(M.level.name)} · ${G.plural(M.level.size, 'thing')}</p></div></div>
        <dl class="kg-p-stats">
          <div><dt>Meals</dt><dd>${T.entries}</dd></div>
          <div><dt>Links</dt><dd>${T.links}</dd></div>
          <div><dt>Circle</dt><dd>${T.connections}</dd></div>
        </dl>
        ${empty ? '' : `<ul class="kg-p-tips">
          <li><strong>Lines</strong> join things that showed up in the same meal. Thicker means more often.</li>
          <li><strong>Tap a node</strong> and its meals open around it as small diamonds, each joining the people, dish, place and occasion of that meal. Slide sideways to see more.</li>
          <li><strong>Replay</strong> below grows the graph from your first meal.</li>
        </ul>`}
        ${strongestLinks(M)}
        ${T.shared ? `<p class="kg-p-note">${G.plural(T.shared, 'meal')} shared with you by ${G.plural(T.connections, 'person', 'people')} are woven in.</p>` : `<p class="kg-p-note">When people share meals with you, their places and dishes link up with yours here.</p>`}`;
    }

    function strongestLinks(M) {
      const top = M.edges.filter((x) => !x.hub).sort((a, b) => b.w - a.w).slice(0, 5);
      if (!top.length) return '';
      const lab = (id) => (M.reg.get(id) || {}).label || '';
      return `<section class="kg-p-sec"><h4 aria-level="3">Strongest links</h4><ul class="kg-p-links">${top.map((ed) => `
        <li><button type="button" data-focus="${esc(ed.a)}">${esc(lab(ed.a))}</button><span aria-hidden="true">·</span><button type="button" data-focus="${esc(ed.b)}">${esc(lab(ed.b))}</button><em>${ed.w}×</em></li>`).join('')}</ul></section>`;
    }

    // ---------- replay ----------

    function updateWhen() {
      const out = $('#kg-when');
      if (!S.steps.length) { out.textContent = ''; return; }
      const i = Number(range.value);
      const atEnd = i >= S.steps.length - 1;
      const things = [...S.vis.entries()].filter(([id, v]) => id !== 'you' && v).length;
      out.textContent = atEnd ? 'Today' : `${S.steps[i].label} · ${things} ${things === 1 ? 'thing' : 'things'}`;
      range.setAttribute('aria-valuetext', atEnd ? 'Today' : S.steps[i].label);
    }
    function setStep(i) {
      const last = S.steps.length - 1;
      const v = clamp(i, 0, last);
      range.value = String(v);
      S.cutoff = v >= last ? null : S.steps[v].cutoff;
      applyVisibility();
    }
    function stopPlay() {
      if (S.playing) { clearInterval(S.playing); S.playing = null; }
      const lbl = root.querySelector('#kg-play-label');
      if (lbl) lbl.textContent = 'Replay your growth';
    }
    function startPlay() {
      const last = S.steps.length - 1;
      if (last < 1) return;
      clearSelection();
      let i = Number(range.value) >= last ? 0 : Number(range.value);
      setStep(i);
      const every = clamp(7000 / last, 90, 420);
      $('#kg-play-label').textContent = 'Pause';
      S.playing = setInterval(() => {
        i += 1;
        setStep(i);
        if (i >= last) stopPlay();
      }, every);
    }

    // ---------- the list ----------

    function renderList() {
      const M = S.model;
      const groups = G.TYPES.map((t) => {
        const nodes = [...M.reg.values()].filter((n) => n.type === t).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
        if (!nodes.length) return '';
        const shown = nodes.slice(0, 25);
        return `<section class="kg-list-group"><h4 aria-level="3"><i class="kg-dot kg-t-${t}" aria-hidden="true"></i>${G.TYPE_PLURAL[t]} <span>${nodes.length}</span></h4>
          <ol>${shown.map((n) => `<li>${M.kept.has(n.id) ? `<button type="button" data-focus="${esc(n.id)}">${esc(n.label)}</button>` : `<span>${esc(n.label)}</span>`}<em>${n.count}</em></li>`).join('')}</ol>
          ${nodes.length > shown.length ? `<p class="kg-list-more">and ${nodes.length - shown.length} more</p>` : ''}</section>`;
      }).join('');
      $('#kg-list-grid').innerHTML = groups || '<p class="stat-empty-note">Nothing to list yet.</p>';
    }

    // ---------- wiring ----------

    function setLayer(type, on) {
      S.layers[type] = on;
      const b = root.querySelector(`[data-layer="${type}"]`);
      if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('selected', on); }
      applyVisibility();
    }

    root.addEventListener('click', (ev) => {
      const t = ev.target.closest('button, a');
      if (!t || !root.contains(t)) return;
      if (t.dataset.zoom) {
        if (t.dataset.zoom === 'in') zoomAt(1.5, S.vw / 2, S.vh / 2, true);
        else if (t.dataset.zoom === 'out') zoomAt(1 / 1.5, S.vw / 2, S.vh / 2, true);
        else resetZoom(true);
        return;
      }
      if (t.dataset.scope) {
        if (S.scope === t.dataset.scope) return;
        S.scope = t.dataset.scope;
        root.querySelectorAll('[data-scope]').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
        S.prevPos = livePositions();
        S.selected = null;
        rebuild(S.prevPos);
        return;
      }
      if (t.dataset.layer) { setLayer(t.dataset.layer, t.getAttribute('aria-pressed') !== 'true'); return; }
      if (t.dataset.meal) { setMealFocus(S.mealFocus === t.dataset.meal ? null : t.dataset.meal); return; }
      if (t.dataset.focus) {
        const fromPanel = panel.contains(t);
        focusNode(t.dataset.focus);
        // The panel just redrew, so the button that was focused is gone; put focus on the
        // new heading so keyboard and screen-reader users stay oriented (and Escape still works).
        if (fromPanel) { const h = panel.querySelector('.kg-p-title h3'); if (h) h.focus({ preventScroll: true }); }
        return;
      }
      if (t.dataset.act === 'close') { clearSelection(); return; }
      if (t.dataset.act === 'wish' && opts.wish) {
        t.disabled = true;
        const label = t.innerHTML;
        t.textContent = 'Saving…';
        opts.wish({ kind: t.dataset.kind, title: t.dataset.title, by: t.dataset.by || null }).then((r) => {
          t.textContent = r === 'saved' ? 'Saved to your list ✓' : (r === 'exists' ? 'Already on your list' : "Couldn't save — try again");
          if (r === 'error') { t.disabled = false; t.innerHTML = label; }
        });
        return;
      }
      if (t.id === 'kg-play') { if (S.playing) stopPlay(); else startPlay(); }
    });
    range.addEventListener('input', () => { stopPlay(); setStep(Number(range.value)); });
    root.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') clearSelection(); });
    // clicking empty space clears the selection
    // A tap on empty space clears the selection. It is judged when the finger lifts and has not moved, so starting to slide the picture (or
    // to scroll the page past it) does not close the meals that are open.
    let emptyTap = null;
    svg.addEventListener('pointerdown', (ev) => {
      emptyTap = (ev.target === svg || ev.target.closest('#kg-orbits')) ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY } : null;
    });
    svg.addEventListener('pointerup', (ev) => {
      const t = emptyTap;
      emptyTap = null;
      if (t && t.id === ev.pointerId && Math.hypot(ev.clientX - t.x, ev.clientY - t.y) < 6) clearSelection();
    });
    svg.addEventListener('pointercancel', () => { emptyTap = null; });

    // + / − / 0 while focus is in the graph
    stage.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === '+' || ev.key === '=') { ev.preventDefault(); zoomAt(1.5, S.vw / 2, S.vh / 2, true); }
      else if (ev.key === '-' || ev.key === '_') { ev.preventDefault(); zoomAt(1 / 1.5, S.vw / 2, S.vh / 2, true); }
      else if (ev.key === '0') { ev.preventDefault(); resetZoom(true); }
    });

    // Ctrl/⌘ + scroll (which is also how a trackpad pinch arrives) zooms toward the
    // cursor. A plain scroll is left alone so the page keeps scrolling past the graph.
    svg.addEventListener('wheel', (ev) => {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      ev.preventDefault();
      const r = svg.getBoundingClientRect();
      // A mouse-wheel notch reports ±100 and a trackpad pinch reports a few units a
      // frame; capping each event keeps a notch to roughly one step instead of a leap.
      zoomAt(Math.exp(-clamp(ev.deltaY, -60, 60) * 0.0065), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });

    // Two fingers pinch; one finger (or the mouse) on the empty background pans once
    // zoomed in. Nodes keep their own drag, so a gesture has to start on empty space.
    const touches = new Map();
    let gesture = null;
    const stagePoint = (ev) => { const r = svg.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    const gestureFrom = () => {
      const pts = [...touches.values()];
      if (pts.length >= 2) {
        const [a, b] = pts;
        return { mode: 'pinch', d0: Math.hypot(b.x - a.x, b.y - a.y) || 1, c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z0: { ...S.z } };
      }
      if (pts.length === 1 && canPan()) return { mode: 'pan', p0: pts[0], z0: { ...S.z }, moved: false };
      return null;
    };
    svg.addEventListener('pointerdown', (ev) => {
      touches.set(ev.pointerId, stagePoint(ev));
      gesture = gestureFrom();
      // Capture the pointer only once it really is a pinch or a drag (see pointermove), so a plain tap still lands on its node.
      if (gesture && gesture.mode === 'pinch') {
        try { svg.setPointerCapture(ev.pointerId); } catch (err) { /* synthetic pointer */ }
        stage.classList.add('is-panning');
      }
    });
    svg.addEventListener('pointermove', (ev) => {
      if (!touches.has(ev.pointerId)) return;
      touches.set(ev.pointerId, stagePoint(ev));
      if (!gesture) return;
      const pts = [...touches.values()];
      if (gesture.mode === 'pinch' && pts.length >= 2) {
        const [a, b] = pts;
        const k2 = clamp(gesture.z0.k * (Math.hypot(b.x - a.x, b.y - a.y) / gesture.d0), MIN_K, MAX_K);
        const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const wx = (gesture.c0.x - gesture.z0.x) / gesture.z0.k;
        const wy = (gesture.c0.y - gesture.z0.y) / gesture.z0.k;
        S.z.k = k2; S.z.x = c.x - wx * k2; S.z.y = c.y - wy * k2;
        applyZoom();
      } else if (gesture.mode === 'pan' && pts.length === 1) {
        const dx = pts[0].x - gesture.p0.x; const dy = pts[0].y - gesture.p0.y;
        if (!gesture.moved) {
          if (Math.hypot(dx, dy) < 6) return;
          gesture.moved = true;
          try { svg.setPointerCapture(ev.pointerId); } catch (err) { /* synthetic pointer */ }
          stage.classList.add('is-panning');
        }
        S.z.x = gesture.z0.x + dx;
        S.z.y = gesture.z0.y + dy;
        applyZoomStyle();
      }
    });
    const endTouch = (ev) => {
      if (!touches.delete(ev.pointerId)) return;
      gesture = gestureFrom();
      if (!gesture) stage.classList.remove('is-panning');
      if (S.z.k !== 1) layoutLabels();
    };
    svg.addEventListener('pointerup', endTouch);
    svg.addEventListener('pointercancel', endTouch);
    stage.addEventListener('pointerdown', () => stage.classList.add('has-touched'), { once: true });

    // keep the picture right when the box changes size (rotate a phone, resize a window)
    let resizeTimer = null;
    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const r = stage.getBoundingClientRect();
        if (Math.abs(r.width - S.vw) < 24 && Math.abs(r.height - S.vh) < 80) return;
        const sx = r.width / S.vw; const sy = r.height / S.vh;
        const seeds = new Map();
        if (S.sim) S.sim.list.forEach((n) => seeds.set(n.id, { x: n.x * sx, y: n.y * sy }));
        measure();
        S.prevPos = seeds;
        rebuild(seeds);
      }, 180);
    });

    measure();
    rebuild(null);
    ro.observe(stage);

    return {
      focus: focusNode,
      get model() { return S.model; },
    };
  }

  // ---------- "what your graph noticed" ----------

  function renderInsights(container, model, handlers) {
    const list = model.insights;
    if (!list.length) {
      container.innerHTML = `<p class="stat-empty-note">Patterns show up once your graph has a few repeat visits and a few people in it. Keep logging.</p>`;
      return;
    }
    container.innerHTML = `<ul class="kg-cards">${list.map((it, i) => `
      <li class="kg-card" data-kind="${esc(it.kind)}" style="--i:${i}">
        <span class="kg-card-icon" aria-hidden="true">${AteWithMeIcons.svg(it.icon)}</span>
        <div class="kg-card-copy"><h3>${esc(it.title)}</h3><p>${esc(it.body)}</p></div>
        <div class="kg-card-acts">
          ${it.focus ? `<button type="button" class="btn btn-ghost btn-sm" data-focus="${esc(it.focus)}">Show on graph</button>` : ''}
          ${it.wish ? `<button type="button" class="btn btn-sm" data-wish="${i}"><span data-icon="bookmark"></span> Want to try</button>` : ''}
        </div>
      </li>`).join('')}</ul>`;
    if ((typeof AteWithMeIcons !== 'undefined')) AteWithMeIcons.hydrate(container);
    container.onclick = (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.focus) handlers.focus(b.dataset.focus);
      if (b.dataset.wish !== undefined && handlers.wish) {
        const it = list[Number(b.dataset.wish)];
        b.disabled = true;
        b.textContent = 'Saving…';
        handlers.wish(it.wish).then((r) => {
          b.textContent = r === 'saved' ? 'Saved ✓' : (r === 'exists' ? 'Already on your list' : "Couldn't save");
          if (r === 'error') b.disabled = false;
        });
      }
    };
  }

  return { mount, renderInsights };
})();
