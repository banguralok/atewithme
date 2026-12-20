// Seed data for local development. NEVER loaded by the deployed site.
//
// Three features need shapes that a three-week-old beta cannot possibly have:
// multi-year history, trips across several cities and countries, wishlist
// items recommended by different people, and enough households logging the
// same restaurants for an aggregate recommendation to mean anything. So this
// invents them.
//
// It is deliberately NOT random. A fixed pseudo-random sequence means the
// same dataset every run, so a test that passes today passes tomorrow and a
// screenshot can be compared against yesterday's. Random fixtures produce
// tests that fail once a fortnight for no reason anybody can reproduce.
(function () {
  const ME = '11111111-1111-1111-1111-111111111111';

  // Deterministic: same seed, same sequence, forever.
  let s = 20260911;
  function rnd() {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  }
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const chance = (p) => rnd() < p;

  const HOUSEHOLDS = [
    { id: ME, name: 'Alok' },
    { id: '22222222-2222-2222-2222-222222222222', name: 'Priya' },
    { id: '33333333-3333-3333-3333-333333333333', name: 'Ayaan' },
    { id: '44444444-4444-4444-4444-444444444444', name: 'The Mehtas' },
    { id: '55555555-5555-5555-5555-555555555555', name: 'The Rays' },
  ];

  // Places, with the city and country they sit in. Several are shared across
  // households on purpose — that is what makes the aggregate tier testable.
  const PLACES = [
    { name: 'Saffron', city: 'Edison', country: 'United States', cuisine: 'indian-restaurant', type: 'restaurant' },
    { name: 'Dosa Corner', city: 'Iselin', country: 'United States', cuisine: 'indian-restaurant', type: 'restaurant' },
    { name: 'Ippudo', city: 'New York', country: 'United States', cuisine: 'japanese', type: 'restaurant' },
    { name: 'Via Carota', city: 'New York', country: 'United States', cuisine: 'italian', type: 'restaurant' },
    { name: 'Thai Basil', city: 'Edison', country: 'United States', cuisine: 'thai', type: 'restaurant' },
    { name: 'Home', city: 'Edison', country: 'United States', cuisine: 'indian-home', type: 'home' },
    { name: "Mum's kitchen", city: 'Kolkata', country: 'India', cuisine: 'indian-home', type: 'someone-else' },
    { name: 'Peter Cat', city: 'Kolkata', country: 'India', cuisine: 'indian-restaurant', type: 'restaurant' },
    { name: 'Flurys', city: 'Kolkata', country: 'India', cuisine: 'continental', type: 'restaurant' },
    { name: 'Bukhara', city: 'Delhi', country: 'India', cuisine: 'indian-restaurant', type: 'restaurant' },
    { name: 'Trattoria da Enzo', city: 'Rome', country: 'Italy', cuisine: 'italian', type: 'restaurant' },
    { name: 'Pizzarium', city: 'Rome', country: 'Italy', cuisine: 'italian', type: 'restaurant' },
    { name: 'Sushi Saito', city: 'Tokyo', country: 'Japan', cuisine: 'japanese', type: 'restaurant' },
    { name: 'Afuri', city: 'Tokyo', country: 'Japan', cuisine: 'japanese', type: 'restaurant' },
  ];

  const DISHES = {
    'indian-restaurant': ['Butter Chicken', 'Rogan Josh', 'Chicken Chettinad', 'Dal Makhani', 'Biryani', 'Tandoori Platter'],
    'indian-home': ["Mum's mutton curry", 'Khichdi', 'Aloo Paratha', 'Rajma Chawal', 'Fish Curry'],
    japanese: ['Tonkotsu Ramen', 'Chirashi Don', 'Tsukemen', 'Omakase'],
    italian: ['Cacio e Pepe', 'Carbonara', 'Margherita', 'Amatriciana', 'Tiramisu'],
    thai: ['Green Curry', 'Pad See Ew', 'Crab Curry', 'Som Tam'],
    continental: ['English Breakfast', 'Club Sandwich', 'Rum Ball'],
    mediterranean: ['Lamb Souvlaki', 'Mezze Platter', 'Moussaka', 'Falafel Wrap'],
  };

  const DRINKS = ['mango lassi', 'filter coffee', 'green tea', 'nimbu pani', 'house red', 'masala chai', 'sparkling water', 'espresso'];
  const TIMES = ['morning', 'midday', 'afternoon', 'evening', 'night'];
  const MEALS = { morning: 'breakfast', midday: 'lunch', afternoon: 'high-tea', evening: 'dinner', night: 'supper' };

  // Trips: each one is a real span in a real city, so the year view has
  // something to show and the place breakdown isn't all one town.
  const TRIPS = [
    { id: 't-rome-2024', owner: ME, name: 'Rome, October 2024', city: 'Rome', from: '2024-10-05', to: '2024-10-11' },
    { id: 't-kol-2024', owner: ME, name: 'Kolkata, December 2024', city: 'Kolkata', from: '2024-12-20', to: '2024-12-30' },
    { id: 't-tokyo-2025', owner: ME, name: 'Tokyo, April 2025', city: 'Tokyo', from: '2025-04-12', to: '2025-04-19' },
    { id: 't-kol-2025', owner: ME, name: 'Kolkata, December 2025', city: 'Kolkata', from: '2025-12-22', to: '2025-12-31' },
    { id: 't-delhi-2026', owner: ME, name: 'Delhi, March 2026', city: 'Delhi', from: '2026-03-08', to: '2026-03-12' },
  ];

  function iso(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function addDays(dateStr, n) {
    const [y, m, dd] = dateStr.split('-').map(Number);
    const d = new Date(y, m - 1, dd);
    d.setDate(d.getDate() + n);
    return iso(d);
  }

  // Special days, so "everyday vs occasion" has both halves across years.
  const OCCASION_DAYS = [];
  [2024, 2025, 2026].forEach((y) => {
    OCCASION_DAYS.push({ date: `${y}-09-12`, reason: 'birthday' });
    OCCASION_DAYS.push({ date: `${y}-09-19`, reason: 'birthday' });
    OCCASION_DAYS.push({ date: `${y}-02-14`, reason: 'anniversary' });
    OCCASION_DAYS.push({ date: `${y}-12-25`, reason: 'celebration' });
    OCCASION_DAYS.push({ date: `${y}-11-01`, reason: 'festival' });
  });
  const occasionFor = (date) => (OCCASION_DAYS.find((o) => o.date === date) || {}).reason || null;

  // What people say they liked, spread across the real option list. Derived from the
  // entry number rather than rnd(), so adding it doesn't shift any other seeded value.
  const QUALS = ['delicious', 'spice-level', 'comforting', 'texture', 'refreshing', 'indulgent', 'new', 'sweet', 'healthy', 'love'];
  function qualitiesFor(num, place) {
    const out = [QUALS[num % QUALS.length]];
    if (num % 3 === 0) out.push(QUALS[(num * 5 + 3) % QUALS.length]);
    if (place.type === 'home' || place.type === 'someone-else') out.push('nostalgic');
    return Array.from(new Set(out));
  }

  const entries = [];
  let n = 0;
  // Meals that were with "Ayaan" in the demo. They used to carry a saved family member's id; the app no longer keeps
  // family members, so the demo remembers them here (and the random sequence stays the same).
  const AYAAN_MEALS = new Set();

  function makeEntry(owner, date, place, opts) {
    opts = opts || {};
    const cuisine = opts.cuisine || place.cuisine;
    const time = opts.time || pick(TIMES);
    const reason = occasionFor(date);
    n += 1;
    const row = {
      id: `seed-${n}`,
      owner_id: owner,
      food: opts.food || pick(DISHES[cuisine] || DISHES['indian-home']),
      meal_type: MEALS[time],
      meal_type_auto_picked: false,
      cuisine,
      ate_on: date,
      time_mode: 'fuzzy',
      time_of_day: time,
      exact_time: null,
      place_name: place.name,
      place_address: `${place.name}, ${place.city}`,
      place_type: place.type,
      place_source: 'geolocation',
      coords: null,
      city: place.city,
      country: place.country,
      companion_types: reason ? ['family'] : [pick(['family', 'solo', 'friends'])],
      with_ayaan: chance(0.5),
      companion_names: chance(0.4) ? pick(['Priya', 'Ayaan', 'Dev', 'The Mehtas']) : null,
      made_by: place.type === 'home' ? 'me' : 'restaurant',
      made_by_name: place.type === 'someone-else' ? 'Mum' : null,
      reason,
      occasion_date: reason ? date : null,
      ingredients_text: null,
      ingredients_link: null,
      ingredients_file: null,
      drinks: chance(0.55) ? pick(DRINKS) : null,
      liked_qualities: qualitiesFor(n, place),
      liked_other: null,
      rating: reason ? 5 : (3 + Math.floor(rnd() * 3)),
      would_eat_again: 'yes',
      eat_again_frequency: null,
      personal_rank: null,
      reflection: reason ? 'One of those meals you remember the room for, not just the food.' : null,
      // About a third of meals carry a photo; the demo storage stub turns the path into a picture.
      photos: chance(0.34) ? [{ path: `demo/seed-${n}.jpg`, width: 800, height: 600, caption: null }] : [],
      videos: [],
      status: 'complete',
      ai_parsed: false,
      trip_id: opts.tripId || null,
      food_source: null,
      menu_url: null,
      menu_dish_description: null,
      created_at: new Date(`${date}T19:00:00Z`).toISOString(),
      updated_at: new Date(`${date}T19:00:00Z`).toISOString(),
    };
    if (row.with_ayaan) AYAAN_MEALS.add(row.id);
    delete row.with_ayaan;
    return row;
  }

  // ---- three years of ordinary eating, for the owner ----
  const homePlaces = PLACES.filter((p) => p.country === 'United States');
  ['2024', '2025', '2026'].forEach((year) => {
    const lastDay = year === '2026' ? '2026-09-11' : `${year}-12-31`;
    let cursor = `${year}-01-01`;
    while (cursor <= lastDay) {
      // Roughly every other day, with weekends busier — a believable rhythm
      // rather than a flat line, so the heat map has texture.
      const dow = new Date(cursor + 'T00:00:00').getDay();
      const p = (dow === 0 || dow === 6) ? 0.75 : 0.42;
      if (chance(p)) {
        entries.push(makeEntry(ME, cursor, pick(homePlaces)));
        if (chance(0.18)) entries.push(makeEntry(ME, cursor, pick(homePlaces), { time: 'midday' }));
      }
      cursor = addDays(cursor, 1);
    }
  });

  // ---- the special days themselves ----
  // Placed, not rolled: a fixture whose whole job is to exercise the
  // "everyday vs occasion" comparison cannot leave a year with no occasions
  // in it because a random number came up short.
  OCCASION_DAYS.forEach((o) => {
    if (o.date > '2026-09-11') return;
    const place = pick(homePlaces.concat(PLACES.filter((p2) => p2.name === 'Saffron')));
    entries.push(makeEntry(ME, o.date, place, { time: 'evening' }));
  });

  // ---- trips: dense clusters away from home ----
  TRIPS.forEach((trip) => {
    const tripPlaces = PLACES.filter((p) => p.city === trip.city);
    let cursor = trip.from;
    while (cursor <= trip.to) {
      entries.push(makeEntry(trip.owner, cursor, pick(tripPlaces), { tripId: trip.id, time: 'evening' }));
      if (chance(0.7)) {
        entries.push(makeEntry(trip.owner, cursor, pick(tripPlaces), { tripId: trip.id, time: 'midday' }));
      }
      cursor = addDays(cursor, 1);
    }
  });

  // ---- the other households ----
  // Their job is to make the aggregate recommendation tier real: several of
  // them eat at the same places, so those places clear the "three different
  // households" bar while the ones only Alok visits deliberately do not.
  const SHARED = PLACES.filter((p) => ['Saffron', 'Ippudo', 'Thai Basil', 'Dosa Corner', 'Via Carota'].includes(p.name));
  const SOLO = PLACES.filter((p) => ['Flurys', 'Bukhara'].includes(p.name));
  HOUSEHOLDS.slice(1).forEach((house, i) => {
    ['2025', '2026'].forEach((year) => {
      const lastDay = year === '2026' ? '2026-09-11' : '2025-12-31';
      let cursor = `${year}-0${1 + (i % 3)}-01`;
      while (cursor <= lastDay) {
        if (chance(0.22)) entries.push(makeEntry(house.id, cursor, pick(SHARED)));
        cursor = addDays(cursor, 1);
      }
    });
  });
  // One place only Alok has ever been, to prove the k-anonymity cut works.
  SOLO.forEach((p) => entries.push(makeEntry(ME, '2025-12-26', p, { tripId: 't-kol-2025' })));

  // ---- the circle: who shares with whom ----
  // The food graph is built from "your own entries plus the ones shared with you",
  // so the demo needs real shares. Priya, Ayaan and the Mehtas share most of what
  // they log with Alok; the Rays are on 8w/me but not connected to him, so their
  // meals must never show up for him. Alok shares his occasions and family meals back.
  // Two places only the circle goes to (never Alok) are what "someone you know
  // loved this and you haven't been" is made from.
  const CIRCLE_ONLY = [
    { name: 'Taverna Greca', city: 'Edison', country: 'United States', cuisine: 'mediterranean', type: 'restaurant' },
    { name: 'Hyderabad House', city: 'Iselin', country: 'United States', cuisine: 'indian-restaurant', type: 'restaurant' },
  ];
  const connected = HOUSEHOLDS.filter((h) => ['Priya', 'Ayaan', 'The Mehtas'].includes(h.name));
  connected.forEach((house, i) => {
    CIRCLE_ONLY.forEach((place, j) => {
      for (let k = 0; k < 2 + ((i + j) % 3); k++) {
        const e = makeEntry(house.id, addDays('2026-05-03', (k * 17) + (i * 5) + (j * 3)), place);
        e.rating = (house.name === 'The Mehtas' && j === 1) ? 3 : 5;
        entries.push(e);
      }
    });
  });

  const shares = [];
  let shareN = 0;
  const addShare = (entryId, by, to, day) => {
    shareN += 1;
    shares.push({ id: `share-${shareN}`, entry_id: entryId, trip_id: null, shared_by: by, shared_with: to, created_at: `${day}T20:00:00Z` });
  };
  const idOf = (name) => HOUSEHOLDS.find((h) => h.name === name).id;
  entries.forEach((e) => {
    if (connected.some((h) => h.id === e.owner_id) && chance(0.72)) addShare(e.id, e.owner_id, ME, e.ate_on);
    if (e.owner_id === ME) {
      if (e.reason || e.companion_names === 'Priya') addShare(e.id, ME, idOf('Priya'), e.ate_on);
      if (AYAAN_MEALS.has(e.id) && chance(0.45)) addShare(e.id, ME, idOf('Ayaan'), e.ate_on);
    }
  });

  // ---- the wishlist: recommended by real people, near and far ----
  const WISHES = [
    { id: 'w-1', kind: 'place', title: 'Thai Basil', place_name: null, city: 'Edison',
      recommended_by: 'Priya', note: 'said the crab curry is the best she has had', created: '2026-03-02' },
    { id: 'w-2', kind: 'dish', title: "Mum's mutton curry", place_name: "Mum's kitchen", city: 'Kolkata',
      recommended_by: 'Ayaan', note: 'he still talks about the one from last Christmas', created: '2026-01-18' },
    { id: 'w-3', kind: 'place', title: 'Pizzarium', place_name: null, city: 'Rome',
      recommended_by: 'The Mehtas', note: 'the potato one, apparently', created: '2025-09-30' },
    { id: 'w-4', kind: 'place', title: 'Bukhara', place_name: null, city: 'Delhi',
      recommended_by: 'Dev', note: 'dal that takes 18 hours', created: '2026-02-11' },
    { id: 'w-5', kind: 'dish', title: 'Omakase at Sushi Saito', place_name: 'Sushi Saito', city: 'Tokyo',
      recommended_by: 'Priya', note: 'book months ahead', created: '2026-05-04' },
  ];

  // ?demo_entries=N (dev only): grow the signed-in person's journal to about N entries by repeating their own with new ids and
  // dates, to see how a page copes with a heavy journal (audit item 2.10). Not random: the same N gives the same journal.
  try {
    const want = Number(new URLSearchParams(window.location.search).get('demo_entries'));
    const mine = entries.filter((e) => e.owner_id === ME);
    if (want > mine.length) {
      for (let i = 0; i < want - mine.length; i += 1) {
        const src = mine[i % mine.length];
        const day = new Date(Date.parse(src.ate_on) - (1 + Math.floor(i / mine.length)) * 86400000 * 7);
        entries.push({ ...src, id: `big-${i}`, ate_on: day.toISOString().slice(0, 10), photos: [], videos: [], trip_id: null,
          created_at: day.toISOString(), updated_at: new Date(Date.now() - i * 60000).toISOString() });
      }
    }
  } catch (err) { /* no address bar to read: just the normal seed */ }

  window.__ATEWITHME_SEED__ = {
    me: ME,
    households: HOUSEHOLDS,
    places: PLACES,
    entries,
    shares,
    trips: TRIPS.map((t) => ({ id: t.id, owner_id: t.owner, name: t.name, created_at: `${t.from}T00:00:00Z` })),
    wishes: WISHES.map((w) => ({
      id: w.id, owner_id: ME, kind: w.kind, title: w.title, place_name: w.place_name,
      city: w.city, recommended_by: w.recommended_by, note: w.note,
      status: 'open', entry_id: null, created_at: `${w.created}T00:00:00Z`,
    })),
  };
})();
