// The app's side of the food knowledge graph (PARKED: it runs on the beta stage only; see supabase/PARKED.txt and
// supabase/KG_SEEDING_PLAN.md section 4, "Standard input").
//
// Everything here sits behind ONE flag, AWM_KG_ON (js/labels.js): true only when the configured Supabase project is the beta
// stage. With it off, every function below returns nothing / false without touching the network, so on the live site this file
// does nothing at all. It also never writes to the knowledge graph's tables: it reads the reference lists and calls the two
// owner-scoped functions the database already has (kg_search_dishes to look, kg_set_entry_dish to confirm a dish on the
// person's own meal).
//
// Rule that runs through all of it: a value from a list is a SUGGESTION. Typed text is never replaced, blocked or lost; a
// failed lookup shows nothing and the person types as before.
const AteWithMeKG = (() => {
  const on = () => typeof AWM_KG_ON !== 'undefined' && AWM_KG_ON === true && typeof supabaseClient !== 'undefined';

  // "Pão de Queijo" -> "pao de queijo": lower case, no accents, letters and digits only, single spaces. Used to compare what a
  // person typed with a list; never stored.
  function norm(text) {
    return String(text == null ? '' : text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  }

  // ---------- cuisines ----------
  // list rows are [slug, name, group, 'alias|alias'] (js/labels.js). Returns up to `limit` suggestions for what was typed:
  // [{ value, label, hint }] where value is what would be stored. The held-back plain "indian" row answers with the two Indian
  // chips that already exist, so no new stored value is invented for it.
  function matchCuisines(list, query, limit = 8) {
    const q = norm(query);
    if (!q || !Array.isArray(list)) return [];
    const scored = [];
    list.forEach((row, order) => {
      const slug = row[0]; const nameN = norm(row[1]);
      const aliases = String(row[3] || '').split('|').map(norm).filter(Boolean);
      let score = 0; let hint = '';
      if (nameN === q || slug === q) score = 100;
      else if (nameN.startsWith(q)) score = 90;
      else if (nameN.split(' ').some((w) => w.startsWith(q))) score = 80;
      if (!score) {
        const exact = aliases.find((a) => a === q);
        const starts = aliases.find((a) => a.startsWith(q));
        const word = aliases.find((a) => a.split(' ').some((w) => w.startsWith(q)));
        if (exact) { score = 75; hint = exact; } else if (starts) { score = 65; hint = starts; } else if (word) { score = 60; hint = word; }
      }
      if (!score && q.length >= 3) {
        if (nameN.includes(q)) score = 40;
        else { const inside = aliases.find((a) => a.includes(q)); if (inside) { score = 30; hint = inside; } }
      }
      if (score) scored.push({ score, order, row, hint });
    });
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    const out = []; const seen = new Set();
    for (const hit of scored) {
      const slug = hit.row[0];
      if (slug === 'indian') {
        ['indian-home', 'indian-restaurant'].forEach((value) => {
          if (!seen.has(value) && typeof CUISINE_LABELS !== 'undefined' && CUISINE_LABELS[value]) { seen.add(value); out.push({ value, label: CUISINE_LABELS[value], hint: hit.hint }); }
        });
      } else if (!KG_HELD_BACK.includes(slug) && !seen.has(slug)) {
        seen.add(slug);
        out.push({ value: slug, label: kgCuisineLabelOf(hit.row), hint: hit.hint });
      }
      if (out.length >= limit) break;
    }
    return out.slice(0, limit);
  }

  // What was typed, as a standard value if (and only if) it is exactly a cuisine's name or slug, else null (= keep it as typed).
  // An alias such as "south indian" is NOT resolved on its own: the person's words stay unless they tap a suggestion.
  function resolveTypedCuisine(list, text) {
    const q = norm(text);
    if (!q || !Array.isArray(list)) return null;
    const row = list.find((r) => !KG_HELD_BACK.includes(r[0]) && (norm(r[1]) === q || r[0] === q.replace(/ /g, '-')));
    return row ? row[0] : null;
  }

  async function refreshCuisines() {
    if (!on()) return false;
    try {
      const { data, error } = await supabaseClient.from('kg_cuisines')
        .select('slug,name,group_name,aliases,sort_order').neq('review_status', 'rejected').order('sort_order', { ascending: true });
      if (error || !Array.isArray(data) || !data.length) return false;
      return kgSetCuisineList(data.map((r) => [r.slug, r.name, r.group_name, Array.isArray(r.aliases) ? r.aliases.join('|') : '']));
    } catch (e) { return false; }
  }

  // ---------- dishes and ingredients ----------
  const DISH_LIMIT = 6;

  // The person's own past dish names that start with (then contain) what is typed, most used first. `entries` are the person's
  // own entries, already loaded by the page.
  function ownDishes(entries, query, limit = DISH_LIMIT) {
    const q = norm(query);
    if (q.length < 2 || !Array.isArray(entries)) return [];
    const seen = new Map();
    entries.forEach((e) => {
      const name = String((e && e.food) || '').trim();
      if (!name || name.length > 90) return;
      const key = norm(name); if (!key) return;
      const cur = seen.get(key) || { name, count: 0, last: '' };
      cur.count += 1; if (String(e.ateOn || '') > cur.last) { cur.last = String(e.ateOn || ''); cur.name = name; }
      seen.set(key, cur);
    });
    const hits = [];
    seen.forEach((v, key) => {
      if (key === q) return;                                   // already what they typed
      const starts = key.startsWith(q) || key.split(' ').some((w) => w.startsWith(q));
      if (starts || (q.length >= 3 && key.includes(q))) hits.push({ ...v, starts });
    });
    hits.sort((a, b) => (b.starts - a.starts) || (b.count - a.count) || b.last.localeCompare(a.last));
    return hits.slice(0, limit).map((h) => ({ label: h.name, sub: h.count > 1 ? `you've logged this ${h.count} times` : 'from your journal', value: h.name }));
  }

  // The person's own past ingredients (the words between commas in what they wrote before).
  function ownIngredients(entries, query, limit = DISH_LIMIT) {
    const q = norm(query);
    if (q.length < 2 || !Array.isArray(entries)) return [];
    const seen = new Map();
    entries.forEach((e) => {
      String((e && e.ingredientsText) || '').split(/[,;\n]+/).forEach((part) => {
        const name = part.trim(); if (!name || name.length > 60) return;
        const key = norm(name); if (!key) return;
        const cur = seen.get(key) || { name, count: 0 }; cur.count += 1; seen.set(key, cur);
      });
    });
    const hits = [];
    seen.forEach((v, key) => { if (key !== q && (key.startsWith(q) || key.split(' ').some((w) => w.startsWith(q)))) hits.push(v); });
    hits.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return hits.slice(0, limit).map((h) => ({ label: h.name, sub: 'from your journal', value: h.name }));
  }

  // Dishes from the reference list: names that start with what was typed, then the matcher's best guesses (alias, similar spelling,
  // or the dish named inside a longer sentence). Returns [{ id, label, sub, value }]; any failure returns [].
  async function searchDishes(query) {
    const q = norm(query);
    if (!on() || q.length < 2) return [];
    const out = []; const seen = new Set();
    const add = (id, name, sub) => { if (id && name && !seen.has(id)) { seen.add(id); out.push({ id, label: name, sub: sub || '', value: name }); } };
    try {
      const [byName, byMatcher] = await Promise.all([
        supabaseClient.from('canonical_dishes').select('id,name,cuisine_region').neq('review_status', 'rejected')
          .ilike('name_norm', `${q}%`).order('name', { ascending: true }).limit(DISH_LIMIT),
        supabaseClient.rpc('kg_search_dishes', { p_text: String(query).slice(0, 200), p_limit: DISH_LIMIT }),
      ]);
      if (!byName.error && Array.isArray(byName.data)) byName.data.forEach((d) => add(d.id, d.name, d.cuisine_region || ''));
      if (!byMatcher.error && Array.isArray(byMatcher.data)) {
        byMatcher.data.forEach((d) => add(d.dish_id, d.name, d.matched_term && norm(d.matched_term) !== norm(d.name) ? `also called ${d.matched_term}` : ''));
      }
    } catch (e) { return out.slice(0, DISH_LIMIT); }
    return out.slice(0, DISH_LIMIT);
  }

  async function searchIngredients(query) {
    const q = norm(query);
    if (!on() || q.length < 2) return [];
    try {
      const { data, error } = await supabaseClient.from('canonical_ingredients').select('name').neq('review_status', 'rejected')
        .ilike('name_norm', `${q}%`).order('name', { ascending: true }).limit(DISH_LIMIT);
      if (error || !Array.isArray(data)) return [];
      return data.map((d) => ({ label: d.name, sub: '', value: d.name }));
    } catch (e) { return []; }
  }

  // Confirms the dish on the person's OWN saved meal (the database checks it is theirs). Returns true when it went through.
  async function setDish(entryId, dishId) {
    if (!on() || !entryId || !dishId) return false;
    try {
      const { error } = await supabaseClient.rpc('kg_set_entry_dish', { p_entry: entryId, p_dish: dishId });
      return !error;
    } catch (e) { return false; }
  }

  return { enabled: on(), norm, matchCuisines, resolveTypedCuisine, refreshCuisines, ownDishes, ownIngredients, searchDishes, searchIngredients, setDish };
})();
