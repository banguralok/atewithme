// "Where should we eat?" — three tiers, each clearly labelled as what it is.
//
// The labelling is the feature, not decoration. A recommendation from your
// sister, a statistic from strangers, and a guess off the open web are three
// completely different kinds of claim, and an app that blends them into one
// ranked list is quietly lying about how much any of them is worth.
//
// Tier 2 never names anyone. The three-household floor is enforced in the
// database (migration 011), not here — a privacy rule written in JavaScript
// is a suggestion, since anyone can open the console and ignore it.

// Which kind of claim a card is, said on the card itself: the section heading
// is not enough once cards are read one at a time.
const REC_SOURCES = {
  circle: { cls: 'rec-badge-circle', label: 'Your circle' },
  you: { cls: 'rec-badge-you', label: 'You' },
  told: { cls: 'rec-badge-circle', label: 'Told to you' },
  others: { cls: 'rec-badge-others', label: 'Other 8w/me households' },
};

function recBadge(source) {
  const s = REC_SOURCES[source];
  return s ? `<span class="rec-badge ${escapeHtml(s.cls)}">${escapeHtml(s.label)}</span>` : '';
}

function recClip(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

// One meal inside an expanded place: what was ordered, how it was rated, why,
// and (for the circle) who. Everything here comes from an entry the viewer can
// already open in full, so showing it inline gives away nothing new.
function recMealRow(meal) {
  const dish = recClip(meal.food, 90) || 'A meal here';
  const qualities = (meal.likedQualities || []).filter((q) => q && q !== 'other').map(likedQualityLabel);
  if (meal.likedOther) qualities.push(recClip(meal.likedOther, 40));
  const note = recClip(meal.reflection, 200);
  const why = [qualities.join(' · '), note ? `“${note}”` : ''].filter(Boolean).join(' ');
  const stars = ratingStarsLabel(meal.rating);
  return `
    <div class="rec-meal">
      <div class="rec-meal-head">
        <strong class="rec-dish">${escapeHtml(dish)}</strong>
        ${stars ? `<span class="rec-stars" role="img" aria-label="${escapeHtml(String(Math.round(meal.rating)))} out of 5">${stars}</span>` : ''}
      </div>
      ${meal.byName ? `<span class="rec-meta">${escapeHtml(meal.byName)}</span>` : ''}
      ${why ? `<p class="rec-why">${escapeHtml(why)}</p>` : ''}
      ${meal.href ? `<a class="rec-source" href="${escapeHtml(meal.href)}">${escapeHtml(meal.linkLabel || 'See the meal')}</a>` : ''}
    </div>
  `;
}

// A place you can tap to see what was ordered there. The two best dishes are
// also written on the closed card, because "somewhere good" with no dish on it
// is not a recommendation.
function recPlaceCard(opts) {
  const meals = opts.meals.slice(0, 5);
  // Two different dishes, not the same one twice from two people.
  const seenDish = new Set();
  const peek = meals
    .filter((m) => { const k = recClip(m.food, 40).toLowerCase(); if (seenDish.has(k)) return false; seenDish.add(k); return true; })
    .slice(0, 2)
    .map((m) => `${recClip(m.food, 40) || 'A meal'} ${ratingStarsLabel(m.rating)}`.trim())
    .join(' · ');
  return `
    <details class="rec-card rec-expand">
      <summary>
        <span class="rec-card-main">
          ${recBadge(opts.source)}
          <strong class="rec-name">${escapeHtml(opts.name)}</strong>
          ${opts.meta ? `<span class="rec-meta">${escapeHtml(opts.meta)}</span>` : ''}
          ${peek ? `<span class="rec-peek">${escapeHtml(peek)}</span>` : ''}
        </span>
      </summary>
      <div class="rec-detail">${meals.map(recMealRow).join('')}</div>
    </details>
  `;
}

function recCard(opts) {
  return `
    <div class="rec-card">
      <div class="rec-card-main">
        ${recBadge(opts.source)}
        <strong class="rec-name">${escapeHtml(opts.name)}</strong>
        ${opts.meta ? `<span class="rec-meta">${escapeHtml(opts.meta)}</span>` : ''}
        ${opts.why ? `<p class="rec-why">${escapeHtml(opts.why)}</p>` : ''}
        ${opts.link ? `<a class="rec-source" href="${escapeHtml(opts.link.href)}" ${opts.link.external ? 'target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(opts.link.label)}</a>` : ''}
      </div>
    </div>
  `;
}

function emptyRec(hostId, message) {
  const host = document.getElementById(hostId);
  if (host) host.innerHTML = `<p class="chart-empty">${escapeHtml(message)}</p>`;
}

document.addEventListener('atewithme:ready', async () => {
  const cityInput = document.getElementById('rec-city');
  const wantInput = document.getElementById('rec-want');
  const goBtn = document.getElementById('rec-go');
  const status = document.getElementById('rec-status');
  const webHost = document.getElementById('rec-web');

  const myId = await AteWithMeStorage.getCurrentUserId();
  const allVisible = await AteWithMeStorage.listEntries({ photos: 'none' });
  const wishes = await AteWithMeStorage.listWishes();

  // Default the town to wherever they have been eating most recently, so the
  // page is useful before anyone types anything.
  const recent = (typeof AteWithMeNudges !== 'undefined')
    ? AteWithMeNudges.recentCities(allVisible.filter((e) => e.ownerId === myId), 45)
    : [];
  if (recent.length) cityInput.value = recent[0].city;

  function cityOf(entry) {
    if (entry.city) return entry.city;
    if (typeof cityFromSavedAddress === 'function') return cityFromSavedAddress(entry.placeAddress);
    return null;
  }

  // ---------- tier 1: your circle ----------
  // Two sources, both of which are somebody you know actually vouching:
  // a meal they shared with you and rated well, and a wish they put on your
  // list. Your own repeat visits count too — past you is in the circle.
  // Each place opens to show what was ordered there, how it was rated and why.
  const nameById = new Map();
  async function loadNames() {
    const ids = Array.from(new Set(allVisible.map((e) => e.ownerId).filter((id) => id && id !== myId && !nameById.has(id))));
    if (!ids.length) return;
    try {
      const people = await AteWithMeStorage.getDirectoryEntries(ids);
      people.forEach((p) => nameById.set(p.id, p.name || 'Someone in your circle'));
    } catch (err) { /* the cards still work without names */ }
  }

  const byBestThenRecent = (a, b) => (b.rating || 0) - (a.rating || 0)
    || String(b.ateOn || '').localeCompare(String(a.ateOn || ''));

  async function renderCircle(city) {
    const host = document.getElementById('rec-circle');
    const wanted = (city || '').trim().toLowerCase();
    await loadNames();

    const cards = [];

    const shared = allVisible.filter((e) => (
      e.ownerId !== myId && e.status === 'complete' && e.placeName && (e.rating || 0) >= 4
      && (!wanted || String(cityOf(e) || '').toLowerCase() === wanted)
    ));
    const bySharedPlace = new Map();
    shared.forEach((e) => {
      const key = e.placeName.toLowerCase();
      if (!bySharedPlace.has(key)) bySharedPlace.set(key, { place: e.placeName, city: cityOf(e), meals: [] });
      bySharedPlace.get(key).meals.push(e);
    });
    Array.from(bySharedPlace.values())
      .map((rec) => ({ ...rec, meals: rec.meals.sort(byBestThenRecent) }))
      .sort((a, b) => b.meals[0].rating - a.meals[0].rating || b.meals.length - a.meals.length)
      .slice(0, 6)
      .forEach((rec) => {
        const people = new Set(rec.meals.map((m) => m.ownerId)).size;
        cards.push(recPlaceCard({
          source: 'circle',
          name: rec.place,
          meta: [rec.city, `${rec.meals.length} ${rec.meals.length === 1 ? 'meal' : 'meals'} from ${people} ${people === 1 ? 'person' : 'people'} in your circle`].filter(Boolean).join(' · '),
          meals: rec.meals.map((m) => ({
            ...m,
            byName: nameById.get(m.ownerId) || 'Someone in your circle',
            href: `entry-view.html?id=${encodeURIComponent(m.id)}`,
            linkLabel: 'See their meal',
          })),
        }));
      });

    wishes.filter((w) => w.status === 'open' && w.recommendedBy
      && (!wanted || String(w.city || '').toLowerCase() === wanted))
      .forEach((w) => {
        cards.push(recCard({
          source: 'told',
          name: w.title,
          meta: [w.city, 'on your list'].filter(Boolean).join(' · '),
          why: `${w.recommendedBy} recommended it${w.note ? ` — ${w.note}` : ''}.`,
          link: { href: 'wishlist.html', label: 'Open your list' },
        }));
      });

    const mineByPlace = new Map();
    allVisible.filter((e) => (
      e.ownerId === myId && e.status === 'complete' && e.placeName && (e.rating || 0) >= 4
      // "Where should we eat?" never means your own kitchen. Home is the
      // most-visited place in almost any journal, so without this it wins
      // the list every time and makes the whole page look broken.
      && e.placeType !== 'home'
      && (!wanted || String(cityOf(e) || '').toLowerCase() === wanted)
    )).forEach((e) => {
      const key = e.placeName.toLowerCase();
      if (!mineByPlace.has(key)) mineByPlace.set(key, { place: e.placeName, city: cityOf(e), visits: 0, total: 0, meals: [] });
      const rec = mineByPlace.get(key);
      rec.visits += 1;
      rec.total += e.rating;
      rec.meals.push(e);
    });
    Array.from(mineByPlace.values())
      .filter((r) => r.visits >= 2)
      .sort((a, b) => (b.total / b.visits) - (a.total / a.visits) || b.visits - a.visits)
      .slice(0, 4)
      .forEach((r) => {
        cards.push(recPlaceCard({
          source: 'you',
          name: r.place,
          meta: [r.city, `${r.visits} visits`, ratingStarsLabel(Math.round(r.total / r.visits))].filter(Boolean).join(' · '),
          meals: r.meals.sort(byBestThenRecent).map((m) => ({
            ...m,
            byName: '',
            href: `entry-view.html?id=${encodeURIComponent(m.id)}`,
            linkLabel: 'Open this entry',
          })),
        }));
      });

    if (!cards.length) {
      emptyRec('rec-circle', wanted
        ? `Nobody in your circle has logged anywhere in ${city} yet.`
        : 'Nothing from your circle yet — this fills up as people share meals and add to your list.');
      return false;
    }
    host.innerHTML = `<div class="rec-list">${cards.slice(0, 10).join('')}</div>`;
    return true;
  }

  // ---------- tier 2: other households, in aggregate ----------
  async function renderAggregate(city) {
    const host = document.getElementById('rec-aggregate');
    host.innerHTML = '<p class="chart-empty">Looking…</p>';

    let rows;
    try {
      rows = await AteWithMeStorage.recommendedPlaces(city);
    } catch (err) {
      emptyRec('rec-aggregate', "Couldn't reach the shared ratings. If this is the first time, run supabase/migrations/011_recommendations.sql.");
      return false;
    }

    if (!rows.length) {
      emptyRec('rec-aggregate', city
        ? `No place in ${city} has been logged by three different households yet. Below three it would say more about one family than about the restaurant, so nothing is shown.`
        : 'No place has been logged by three different households yet.');
      return false;
    }

    host.innerHTML = `<div class="rec-list">${rows.map((r) => recCard({
      source: 'others',
      name: r.placeName,
      meta: [r.city, r.cuisine ? cuisineLabel(r.cuisine).replace(/^[^ ]+ /, '') : null,
        `${r.avgRating} average`].filter(Boolean).join(' · '),
      why: `Logged by ${r.households} different 8w/me households, ${r.meals} meals between them.`,
    })).join('')}</div>`;
    return true;
  }

  // ---------- tier 3: the open web ----------
  async function renderWeb(city, want) {
    webHost.innerHTML = '<p class="chart-empty">Searching the web…</p>';
    let result;
    try {
      result = await AteWithMeAI.findPlacesOnTheWeb(city, want);
    } catch (err) {
      webHost.innerHTML = `<p class="chart-empty">${escapeHtml(AteWithMeAI.friendlyErrorMessage(err))}</p>`;
      return;
    }

    if (!result.places.length) {
      webHost.innerHTML = `<p class="chart-empty">${escapeHtml(result.note || 'Nothing useful came back.')}</p>`;
      return;
    }

    const sources = (result.sources || []).slice(0, 4)
      .map((s) => `<a href="${escapeHtml(s.uri)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)} ↗</a>`)
      .join(' · ');

    webHost.innerHTML = `
      <div class="rec-list">${result.places.map((p) => recCard({
        name: p.name,
        meta: p.cuisine,
        why: p.why,
      })).join('')}</div>
      ${sources ? `<p class="menu-sources">Found on: ${sources}</p>` : ''}
      <p class="menu-caution">From a web search, not from anyone you know. Worth checking it still exists before you set off.</p>
    `;
  }

  async function run() {
    const city = cityInput.value.trim();
    const want = wantInput.value.trim();
    status.textContent = '';
    status.classList.remove('error');
    const circleHasResults = await renderCircle(city);
    const aggregateHasResults = await renderAggregate(city);

    // The web tier stays behind a button most of the time — it is the only
    // tier that costs an AI call, and the two free ones usually answer the
    // question. But "usually" isn't "always": a new city, or a craving
    // nobody in this account's circle has logged, means both free tiers
    // come back honestly empty — and staying quiet on the one tier that
    // COULD answer, right when it's the only one that can, is exactly what
    // made this look like the app had no answer at all, instead of just two
    // tiers correctly saying "not from us." Worth the AI call specifically
    // in this branch, because the alternative already proved it has nothing.
    if (!circleHasResults && !aggregateHasResults) {
      await renderWeb(city, want);
      return;
    }

    webHost.innerHTML = `<button type="button" class="toggle-link" id="rec-web-btn"><span data-icon="search"></span> Search the web too</button>`;
    AteWithMeIcons.hydrate(webHost);
    document.getElementById('rec-web-btn').addEventListener('click', () => renderWeb(city, want));
  }

  goBtn.addEventListener('click', run);
  cityInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  wantInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });

  run();
});
