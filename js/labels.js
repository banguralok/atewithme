function setChipSelected(chip, isSelected) {
  chip.classList.toggle('selected', isSelected);
  chip.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
}

function monthDayOf(dateStr) {
  return dateStr && dateStr.length >= 10 ? dateStr.slice(5, 10) : null;
}

// Checks whether a given YYYY-MM-DD date matches the person's saved birthday or anniversary,
// ignoring the year. Returns null if nothing matches. (Only their own: the app does not keep
// family members' names or dates.)
function findMatchingOccasion(dateStr) {
  const profile = (typeof AteWithMeProfile !== 'undefined') ? AteWithMeProfile.get() : null;
  const target = monthDayOf(dateStr);
  if (!profile || !target) return null;

  if (monthDayOf(profile.birthday) === target) {
    return { reason: 'birthday', label: 'your birthday' };
  }
  if (monthDayOf(profile.anniversary) === target) {
    return { reason: 'anniversary', label: 'your anniversary' };
  }

  return null;
}

function guessMealTypeFromTime() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 15) return 'lunch';
  if (hour >= 15 && hour < 18) return 'high-tea';
  if (hour >= 18 && hour < 22) return 'dinner';
  return 'supper';
}

function guessTimeOfDayFromTime() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 7) return 'early-morning';
  if (hour >= 7 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'midday';
  if (hour >= 14 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 20) return 'evening';
  if (hour >= 20 && hour < 23) return 'night';
  return 'late-night';
}

// Free, instant, client-side duplicate-place detection — no API call, so it
// doesn't burn the user's rate-limited Gemini key and doesn't depend on the
// AI proxy landing first. The AI-powered check in js/ai.js stays available
// as an opt-in deeper pass for trickier name variants this can't catch.
const PLACE_NAME_NOISE_WORDS = ['restaurant', 'cafe', 'café', 'diner', 'grill', 'kitchen', 'eatery', 'bar', 'bistro', 'the'];

function normalizePlaceName(name) {
  let n = (name || '').toLowerCase().trim();
  n = n.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = n.split(' ').filter((w) => w && !PLACE_NAME_NOISE_WORDS.includes(w));
  return words.join(' ');
}

function findLikelyDuplicatePlaceNames(placeNames) {
  const unique = Array.from(new Set((placeNames || []).filter(Boolean)));
  const normalized = unique
    .map((name) => ({ name, norm: normalizePlaceName(name) }))
    .filter((p) => p.norm);

  const groups = [];
  const used = new Set();

  for (let i = 0; i < normalized.length; i++) {
    if (used.has(normalized[i].name)) continue;
    const group = [normalized[i].name];
    used.add(normalized[i].name);
    for (let j = i + 1; j < normalized.length; j++) {
      if (used.has(normalized[j].name)) continue;
      const a = normalized[i].norm;
      const b = normalized[j].norm;
      const isMatch = a === b || (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b));
      if (isMatch) {
        group.push(normalized[j].name);
        used.add(normalized[j].name);
      }
    }
    if (group.length > 1) {
      const suggestedName = [...group].sort((x, y) => y.length - x.length)[0];
      groups.push({ names: group, suggestedName });
    }
  }

  return groups;
}

// Same free, instant heuristic as findLikelyDuplicatePlaceNames, applied to
// the free-text names in entry.companionNames ("Mom, Dave" typed differently
// over time as "Mom, David"). No noise-word list here — people's names don't
// carry a "restaurant"/"cafe" suffix to strip.
function normalizeCompanionName(name) {
  return (name || '').toLowerCase().trim().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// entry.companionNames is one free-text field ("Mom, Dad, and Priya") —
// split it into individual names for comparison and for the merge step,
// which must replace one name inside that list without touching the rest.
function splitCompanionNames(namesStr) {
  return (namesStr || '')
    .split(/,|\band\b|&/i)
    .map((n) => n.trim())
    .filter(Boolean);
}

function findLikelyDuplicateCompanionNames(names) {
  const unique = Array.from(new Set((names || []).filter(Boolean)));
  const normalized = unique
    .map((name) => ({ name, norm: normalizeCompanionName(name) }))
    .filter((p) => p.norm);

  const groups = [];
  const used = new Set();

  for (let i = 0; i < normalized.length; i++) {
    if (used.has(normalized[i].name)) continue;
    const group = [normalized[i].name];
    used.add(normalized[i].name);
    for (let j = i + 1; j < normalized.length; j++) {
      if (used.has(normalized[j].name)) continue;
      const a = normalized[i].norm;
      const b = normalized[j].norm;
      const isMatch = a === b || (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b));
      if (isMatch) {
        group.push(normalized[j].name);
        used.add(normalized[j].name);
      }
    }
    if (group.length > 1) {
      const suggestedName = [...group].sort((x, y) => y.length - x.length)[0];
      groups.push({ names: group, suggestedName });
    }
  }

  return groups;
}

// Replaces whichever of `oldNames` appears as its own token inside a
// companionNames string with `newName`, leaving every other name in the
// list untouched — unlike a place name, this field is a list, not a single
// value, so a merge can't just overwrite the whole thing.
function replaceCompanionNameToken(namesStr, oldNames, newName) {
  const oldLower = new Set(oldNames.map((n) => n.toLowerCase()));
  const tokens = splitCompanionNames(namesStr).map((n) => (oldLower.has(n.toLowerCase()) ? newName : n));
  return Array.from(new Set(tokens)).join(', ');
}

// Shared with js/ask.js — turning a described meal into a draft entry is the
// same job whether the description came from Smart Entry's text box or a
// typed chat message, so the pure mapping helpers (no page-specific
// capturedPlace/photo state) live here once instead of twice.
function resolveOrOther(value, otherValue) {
  if (!value) return null;
  if (value === 'other') return otherValue ? otherValue.trim() : null;
  return value;
}

function clampRating(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(5, Math.max(1, Math.round(n)));
}

function isValidDateStr(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isSafeUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function normalizeLinkInput(value) {
  const trimmed = (value || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  return `https://${trimmed}`;
}

// Every wizard step's Continue/Finish-later button funnels through here on a
// failed save: a save that silently fails must never be presented as a save
// that succeeded, or the wizard just keeps advancing and the loss only turns
// up later, when a resumed draft is missing whatever didn't actually save
// (this is what was behind entries looking "saved" but staying draft, and
// resuming a draft partway through instead of at the last completed step).
function warnSaveFailed(button) {
  if (button) button.disabled = false;
  window.alert("⚠️ Couldn't save — check your connection and try again.");
}

function flashAutosaveBadge(el, success) {
  if (!el) return;
  clearTimeout(el._flashTimer);
  if (success) {
    el.textContent = '💾 Saved';
    el.classList.remove('error');
    el.classList.add('visible');
    el._flashTimer = setTimeout(() => el.classList.remove('visible'), 1600);
  } else {
    el.textContent = "⚠️ Not saved";
    el.classList.add('visible', 'error');
    el._flashTimer = setTimeout(() => {
      el.classList.remove('visible', 'error');
      el.textContent = '💾 Saved';
    }, 4000);
  }
}

const MEAL_TYPE_LABELS = {
  'breakfast': '🍳 Breakfast',
  'lunch': '🍲 Lunch',
  'high-tea': '☕ High Tea',
  'dinner': '🍽️ Dinner',
  'supper': '🌙 Supper',
  'snack': '🍪 Snack',
  'light-munching': '🍿 Just Munching',
};

const CUISINE_LABELS = {
  'indian-home': '🏠 Indian, Homemade',
  'indian-restaurant': '🍛 Indian, Restaurant',
  'street-food': '🍢 Street Food',
  'italian': '🍝 Italian',
  'chinese': '🥡 Chinese',
  'thai': '🌶️ Thai',
  'mexican': '🌮 Mexican',
  'japanese': '🍣 Japanese',
  'mediterranean': '🥙 Mediterranean',
  'american': '🍔 American',
  'continental': '🍞 Continental',
};

// ---------- the food knowledge graph (PARKED: beta stage only, see supabase/PARKED.txt) ----------
// ONE flag decides whether any knowledge-graph code runs anywhere in the app: AWM_KG_ON, true only when this page's configured
// Supabase project is exactly the beta stage. On the live project it is false, every knowledge-graph helper returns early and
// the app behaves as it always has. (This is the only place in js/ that names the beta project; tests/kg-app.test.mjs checks that.)
// The beta project's host is only COMPARED here, never called: this file makes no request to it (the page's own Supabase client does that,
// through js/supabase-config.js), which is why the "outside addresses" test has nothing to say about it.
const AWM_KG_ON = (() => {
  try { const u = new URL(SUPABASE_URL); return u.protocol === 'https:' && u.hostname === 'wsalcbjmbhfirczzwvpq.supabase.co'; } catch (e) { return false; }   // no SUPABASE_URL (a page without the config, a test) = off
})();

// A copy of public.kg_cuisines (slug, name, group, aliases) taken from the beta stage on 2026-12-01 (47 draft rows). It is the
// AI form's list, the fallback when the table cannot be read, and what names a stored slug on pages that never load the table.
// js/kg.js swaps in the live table when it can; adding a cuisine is a row in the table, not a code change.
const KG_CUISINES_STATIC = [
  ['indian', 'Indian', 'south-asian', 'north indian|south indian|punjabi|gujarati|rajasthani|bengali|maharashtrian|marathi|kerala|keralan|hyderabadi|goan|mughlai|tamil|andhra|kashmiri|udupi|konkani|odia|assamese'],
  ['italian', 'Italian', 'european', 'italy|sicilian|tuscan|neapolitan|roman'],
  ['chinese', 'Chinese', 'east-asian', 'cantonese|sichuan|szechuan|hunan|shanghainese|dim sum|hong kong'],
  ['thai', 'Thai', 'southeast-asian', 'thailand'],
  ['mexican', 'Mexican', 'latin-american', 'mexico|tex mex|oaxacan|yucatecan'],
  ['japanese', 'Japanese', 'east-asian', 'japan'],
  ['mediterranean', 'Mediterranean', 'european', ''],
  ['american', 'American', 'north-american', 'usa|us|southern|soul food|bbq|barbecue|cajun|creole|new england|californian'],
  ['continental', 'Continental', 'european', ''],
  ['korean', 'Korean', 'east-asian', 'korea|korean bbq'],
  ['vietnamese', 'Vietnamese', 'southeast-asian', 'vietnam'],
  ['filipino', 'Filipino', 'southeast-asian', 'philippine|philippines|pinoy'],
  ['indonesian', 'Indonesian', 'southeast-asian', 'indonesia|balinese|javanese'],
  ['malaysian', 'Malaysian', 'southeast-asian', 'malaysia|singaporean|nyonya|peranakan'],
  ['taiwanese', 'Taiwanese', 'east-asian', 'taiwan'],
  ['pakistani', 'Pakistani', 'south-asian', 'pakistan'],
  ['bangladeshi', 'Bangladeshi', 'south-asian', 'bangladesh'],
  ['sri-lankan', 'Sri Lankan', 'south-asian', 'sri lanka|ceylonese'],
  ['nepali', 'Nepali', 'south-asian', 'nepalese|nepal'],
  ['middle-eastern', 'Middle Eastern', 'middle-eastern', 'middle east|arab|arabic|levantine|syrian|jordanian|palestinian|israeli|egyptian|iraqi|yemeni|gulf'],
  ['lebanese', 'Lebanese', 'middle-eastern', 'lebanon'],
  ['turkish', 'Turkish', 'middle-eastern', 'turkey'],
  ['persian', 'Persian', 'middle-eastern', 'iranian|iran'],
  ['french', 'French', 'european', 'france|provencal'],
  ['spanish', 'Spanish', 'european', 'spain|catalan|basque|tapas'],
  ['portuguese', 'Portuguese', 'european', 'portugal'],
  ['greek', 'Greek', 'european', 'greece'],
  ['german', 'German', 'european', 'germany|bavarian'],
  ['british', 'British', 'european', 'english|scottish|welsh|irish|uk|pub food'],
  ['polish', 'Polish', 'european', 'poland'],
  ['russian', 'Russian', 'european', 'russia|ukrainian|eastern european'],
  ['norwegian', 'Norwegian', 'european', 'norway'],
  ['nordic', 'Nordic', 'european', 'scandinavian|swedish|danish|finnish|icelandic'],
  ['canadian', 'Canadian', 'north-american', 'canada'],
  ['argentine', 'Argentine', 'latin-american', 'argentina|argentinian|argentinean'],
  ['brazilian', 'Brazilian', 'latin-american', 'brazil'],
  ['peruvian', 'Peruvian', 'latin-american', 'peru'],
  ['colombian', 'Colombian', 'latin-american', 'colombia'],
  ['latin-american', 'Latin American', 'latin-american', 'south american|central american|latin|salvadoran|guatemalan|honduran|venezuelan|chilean|ecuadorian|bolivian|uruguayan|nicaraguan|costa rican|panamanian'],
  ['caribbean', 'Caribbean', 'caribbean', 'west indian|haitian|trinidadian|dominican|puerto rican|bahamian|barbadian'],
  ['cuban', 'Cuban', 'caribbean', 'cuba'],
  ['jamaican', 'Jamaican', 'caribbean', 'jamaica'],
  ['ethiopian', 'Ethiopian', 'african', 'ethiopia|eritrean'],
  ['nigerian', 'Nigerian', 'african', 'nigeria|west african|ghanaian|senegalese'],
  ['moroccan', 'Moroccan', 'african', 'morocco|north african|tunisian|algerian'],
  ['african', 'African', 'african', 'south african|east african|kenyan|somali|sudanese'],
  ['other', 'Other', 'other', 'fusion|mixed|international'],
];
const KG_GROUP_ICON = {
  'south-asian': '🍛', 'east-asian': '🥢', 'southeast-asian': '🍜', 'european': '🥖', 'latin-american': '🌮',
  'north-american': '🍔', 'middle-eastern': '🧆', 'caribbean': '🏝️', 'african': '🍲', 'other': '🍽️',
};
// Not offered as a new stored value: plain "indian" waits for the owner's decision on indian-home / indian-restaurant (the two
// chips keep their values), and "other" is what the "More cuisines" box is for. A stored "indian" still shows its name.
const KG_HELD_BACK = ['indian', 'other'];
const KG_CUISINE_CACHE_KEY = 'awm.kg.cuisines.v1';

let kgLiveCuisines = null;            // the table as last read (this tab, or the browser's saved copy); null = not read yet
let kgLiveCuisinesRead = false;
function kgCleanCuisineRows(rows) {
  if (!Array.isArray(rows)) return null;
  const out = [];
  rows.forEach((r) => {
    if (Array.isArray(r) && typeof r[0] === 'string' && /^[a-z0-9][a-z0-9-]{0,60}$/.test(r[0]) && typeof r[1] === 'string' && r[1].trim()) {
      out.push([r[0], r[1].trim().slice(0, 80), typeof r[2] === 'string' ? r[2].slice(0, 40) : 'other', typeof r[3] === 'string' ? r[3].slice(0, 600) : '']);
    }
  });
  return out.length ? out : null;
}
function kgCuisineList() {
  if (!AWM_KG_ON) return [];
  if (!kgLiveCuisinesRead) {
    kgLiveCuisinesRead = true;
    try { kgLiveCuisines = kgCleanCuisineRows(JSON.parse(localStorage.getItem(KG_CUISINE_CACHE_KEY) || 'null')); } catch (e) { kgLiveCuisines = null; }
  }
  return kgLiveCuisines || KG_CUISINES_STATIC;
}
function kgSetCuisineList(rows) {
  const clean = kgCleanCuisineRows(rows);
  if (!clean) return false;
  kgLiveCuisines = clean; kgLiveCuisinesRead = true;
  try { localStorage.setItem(KG_CUISINE_CACHE_KEY, JSON.stringify(clean)); } catch (e) { /* private mode: this tab still has it */ }
  return true;
}
// "Korean" for the stored value "korean" (null when the value is not a slug on the list: free text is left as typed)
function kgCuisineRow(value) {
  if (!AWM_KG_ON || typeof value !== 'string') return null;
  return kgCuisineList().find((r) => r[0] === value) || null;
}
function kgCuisineLabelOf(row) { return `${KG_GROUP_ICON[row[2]] || '🍽️'} ${row[1]}`; }

const TIME_OF_DAY_LABELS = {
  'early-morning': '🌅 Early Morning',
  'morning': '🌤️ Morning',
  'midday': '☀️ Midday',
  'afternoon': '🌇 Afternoon',
  'evening': '🌆 Evening',
  'night': '🌃 Night',
  'late-night': '🌙 Late Night',
};

const PLACE_TYPE_LABELS = {
  'home': '🏠 Home',
  'restaurant': '🍽️ Restaurant / Café',
  'someone-else': '🏡 Someone Else\'s Place',
  'work-school': '🏫 Work / School',
  'on-the-go': '🚗 On the Go',
  'travel': '✈️ Travelling',
};

const COMPANION_TYPE_LABELS = {
  'solo': '🧍 Just Me',
  'family': '👨‍👩‍👧‍👦 Family',
  'friends': '👫 Friends',
  'someone-special': '💑 Someone Special',
  'classmates-coworkers': '👥 Classmates / Coworkers',
  'big-group': '🎉 A Big Group',
  'other': '✏️ Someone Else',
};

function companionTypeLabel(value) {
  if (!value) return '';
  return COMPANION_TYPE_LABELS[value] || `✏️ ${value}`;
}

function companionSummaryLabel(entry) {
  const types = entry.companionTypes || (entry.companionType ? [entry.companionType] : []);
  if (types.length === 0) return '';
  const base = types.map((t) => companionTypeLabel(t)).join(' + ');
  const extras = [entry.companionDetail, entry.companionNames]
    .filter(Boolean)
    .join(', ');
  return extras ? `${base} (${extras})` : base;
}

const MAKER_TYPE_LABELS = {
  'me': '🙋 I Made It Myself',
  'mom': '👩‍🍳 Mom',
  'dad': '👨‍🍳 Dad',
  'grandparent': '👵 Grandma / Grandpa',
  'other-family': '👨‍👩‍👧 Another Family Member',
  'chef-restaurant': '🧑‍🍳 A Chef / Restaurant',
  'store-bought': '🏪 Store-Bought / Packaged',
};

function makerTypeLabel(value) {
  if (!value) return '';
  return MAKER_TYPE_LABELS[value] || `✏️ ${value}`;
}

function makerSummaryLabel(entry) {
  if (!entry.madeBy) return '';
  const base = makerTypeLabel(entry.madeBy);
  if (entry.madeByName) return `${base} (${entry.madeByName})`;
  return base;
}

const REASON_LABELS = {
  'birthday': '🎂 Birthday',
  'anniversary': '💍 Anniversary',
  'celebration': '🎉 Special Celebration',
  'comfort': '🥰 Comfort Food',
  'craving': '😋 Just Craved It',
  'requested': '🙏 Someone Asked For It',
  'everyday': '🍽️ Everyday Meal',
};

const DATE_RELEVANT_REASONS = ['birthday', 'anniversary', 'celebration', 'other'];

function reasonLabel(value) {
  if (!value) return '';
  return REASON_LABELS[value] || `✏️ ${value}`;
}

function reasonSummaryLabel(entry) {
  if (!entry.reason) return '';
  const base = reasonLabel(entry.reason);
  if (entry.occasionDate) return `${base} (${formatDateLabel(entry.occasionDate)})`;
  return base;
}

const LINK_PLATFORM_ICONS = [
  [/instagram\.com/i, '📸 Instagram'],
  [/(youtube\.com|youtu\.be)/i, '▶️ YouTube'],
  [/tiktok\.com/i, '🎵 TikTok'],
  [/pinterest\./i, '📌 Pinterest'],
  [/(facebook\.com|fb\.watch)/i, '📘 Facebook'],
  [/(twitter\.com|x\.com)/i, '🐦 X / Twitter'],
  [/reddit\.com/i, '👽 Reddit'],
];

function linkPlatformLabel(url) {
  if (!url) return '';
  const match = LINK_PLATFORM_ICONS.find(([pattern]) => pattern.test(url));
  return match ? match[1] : '🔗 Link';
}

function fileKindIcon(type) {
  if (!type) return '📎';
  if (type.startsWith('image/')) return '🖼️';
  if (type === 'application/pdf') return '📄';
  return '📎';
}

function ingredientsSummaryLabel(entry) {
  const parts = [];
  if (entry.ingredientsText) parts.push('📝 Notes');
  if (entry.ingredientsLink) parts.push(linkPlatformLabel(entry.ingredientsLink));
  if (entry.ingredientsFile) parts.push(`${fileKindIcon(entry.ingredientsFile.type)} Attached`);
  return parts.join(' + ');
}

function mediaSummaryLabel(entry) {
  const photos = entry.photos || [];
  const videos = entry.videos || [];
  const parts = [];
  if (photos.length) parts.push(`📸 ${photos.length} Photo${photos.length === 1 ? '' : 's'}`);
  if (videos.length) parts.push(`🎬 ${videos.length} Video${videos.length === 1 ? '' : 's'}`);
  return parts.join(' + ');
}

const LIKED_QUALITY_LABELS = {
  'delicious': '😋 Delicious Taste',
  'spice-level': '🌶️ Perfect Spice Level',
  'healthy': '🍃 Felt Healthy',
  'indulgent': '🧈 Rich & Indulgent',
  'comforting': '🥵 Warm & Comforting',
  'refreshing': '🧊 Refreshing',
  'texture': '💥 Great Texture',
  'sweet': '🧁 Perfectly Sweet',
  'nostalgic': '🏡 Tasted Like Home',
  'new': '🆕 Something New & Different',
  'love': '👨‍👩‍👧 Made With Love',
};

function likedQualityLabel(value) {
  if (!value) return '';
  return LIKED_QUALITY_LABELS[value] || `✏️ ${value}`;
}

function likedQualitiesSummaryLabel(entry) {
  const qualities = entry.likedQualities || [];
  if (qualities.length === 0) return '';
  const labels = qualities.map((q) => likedQualityLabel(q));
  if (labels.length <= 2) return labels.join(' + ');
  return `${labels.slice(0, 2).join(' + ')} +${labels.length - 2} more`;
}

function ratingStarsLabel(rating) {
  // A stray value (an old row, an import, a script) must never be able to crash a page: a rating
  // outside 1-5 once meant repeating a character a negative number of times, which throws.
  const n = Math.round(Number(rating));
  if (!Number.isFinite(n) || n < 1) return '';
  const stars = Math.min(n, 5);
  return '★'.repeat(stars) + '☆'.repeat(5 - stars);
}

const EAT_AGAIN_LABELS = {
  'yes': '😍 Absolutely',
  'maybe': '🤔 Maybe',
  'no': '🙅 Not Really',
};

function eatAgainLabel(value) {
  return EAT_AGAIN_LABELS[value] || '';
}

const FREQUENCY_LABELS = {
  'all-the-time': '🔁 All the Time',
  'every-week': '📅 Every Week',
  'every-month': '🗓️ Every Month',
  'special-occasions': '🎉 Special Occasions Only',
};

function frequencyLabel(value) {
  return FREQUENCY_LABELS[value] || '';
}

const RANK_LABELS = {
  'top': '🏆 Top of the List',
  'favorite': '⭐ One of My Favorites',
  'good': '👍 Pretty Good',
  'fine': '😐 It Was Fine',
  'not-for-me': '👎 Not For Me',
};

function rankLabel(value) {
  return RANK_LABELS[value] || '';
}

function placeTypeLabel(value) {
  if (!value) return '';
  return PLACE_TYPE_LABELS[value] || `✏️ ${value}`;
}

function mealTypeLabel(value) {
  return MEAL_TYPE_LABELS[value] || '';
}

function cuisineLabel(value) {
  if (!value) return '';
  if (CUISINE_LABELS[value]) return CUISINE_LABELS[value];
  const kg = kgCuisineRow(value);          // null unless the knowledge-graph flag is on and the value is a slug on the list
  if (kg) return kgCuisineLabelOf(kg);
  return `✏️ ${value}`;
}

function timeOfDayLabel(value) {
  return TIME_OF_DAY_LABELS[value] || '';
}

function toDateInputValue(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateInputValue(value) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatDateLabel(dateStr) {
  if (!dateStr) return '';
  const date = parseDateInputValue(dateStr);
  const today = new Date();
  const todayStr = toDateInputValue(today);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = toDateInputValue(yesterday);

  const weekdayMonthDay = date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  if (dateStr === todayStr) return `Today — ${weekdayMonthDay}`;
  if (dateStr === yesterdayStr) return `Yesterday — ${weekdayMonthDay}`;
  return weekdayMonthDay;
}

function placeSummaryLabel(entry) {
  return entry.placeName || '';
}

function dateTimeSummaryLabel(entry) {
  if (!entry.ateOn) return '';
  const dateLabel = formatDateLabel(entry.ateOn);
  if (entry.timeMode === 'exact' && entry.exactTime) {
    return `${dateLabel}, ${entry.exactTime}`;
  }
  if (entry.timeOfDay) {
    return `${dateLabel} · ${timeOfDayLabel(entry.timeOfDay)}`;
  }
  return dateLabel;
}

// Chrome/Firefox/Edge generally can't decode HEIC/HEIF natively (the format
// iPhones save photos in by default), so a plain <img>-based decode — what
// compressImageFile relies on — silently fails there. This converts to a
// JPEG blob first via heic2any (WASM libheif, no native codec needed), so
// the rest of the pipeline never has to know the original was HEIC.
function isHeicFile(file) {
  return /\.(heic|heif)$/i.test(file.name)
    || file.type === 'image/heic' || file.type === 'image/heif';
}

// The only kinds of file a person may add. Pictures: JPEG, PNG, HEIC/HEIF. The "attach a file"
// box also takes PDF, Word and plain text. This is the same list the storage bucket itself
// accepts (supabase/migrations/028), so the app turns a wrong file away politely here instead
// of the server refusing it in the middle of a save. A phone usually reports the type; some
// desktop browsers report none (or "octet-stream") for .heic or .docx, and then the file name
// decides. A type that IS reported always wins, so photo.jpg holding a WebP is turned away.
const PICTURE_TYPES_BY_EXTENSION = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif' };
const ATTACHMENT_TYPES_BY_EXTENSION = {
  ...PICTURE_TYPES_BY_EXTENSION,
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

// The canonical type of an accepted file, or null when the file is not one of the allowed kinds.
function acceptedFileType(file, typesByExtension) {
  const allowed = Object.values(typesByExtension);
  const declared = String((file && file.type) || '').toLowerCase().replace('image/jpg', 'image/jpeg');
  if (declared && declared !== 'application/octet-stream') return allowed.includes(declared) ? declared : null;
  const extension = (/\.([a-z0-9]+)$/i.exec((file && file.name) || '') || [])[1];
  return (extension && typesByExtension[extension.toLowerCase()]) || null;
}
const isAcceptedPhotoFile = (file) => acceptedFileType(file, PICTURE_TYPES_BY_EXTENSION) !== null;
const acceptedAttachmentType = (file) => acceptedFileType(file, ATTACHMENT_TYPES_BY_EXTENSION);

async function normalizeToDecodableImage(file) {
  if (!isHeicFile(file)) return file;
  if (typeof heic2any === 'undefined') {
    throw new Error('HEIC conversion library failed to load');
  }
  try {
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.85 });
    return Array.isArray(converted) ? converted[0] : converted;
  } catch (e) {
    const detail = (e && (e.message || e.code)) || 'unknown error';
    // libheif's WASM build only decodes standard 8-bit HEVC HEIC — newer
    // iPhones' HDR/10-bit capture mode produces a variant it can't read.
    // No in-browser library currently covers this; it's a real format gap,
    // not something fixable in app code.
    if (/not supported/i.test(detail)) {
      throw new Error(
        "This photo's format isn't supported by any in-browser HEIC converter — likely an HDR photo from a newer iPhone. " +
        "Convert it to JPEG on your phone first (share it out as JPEG), or in iPhone Settings go to Camera > Formats and " +
        "switch to \"Most Compatible\" so new photos save as JPEG directly."
      );
    }
    throw new Error(`HEIC conversion failed: ${detail}`);
  }
}

// Tries native <img> decode first (instant for normal formats, and some
// browsers have partial native HEIC support too), falling back to
// heic2any conversion only if that fails and the file is HEIC.
async function decodePhotoForUpload(file, compressOptions) {
  try {
    return await compressImageFile(file, compressOptions);
  } catch (nativeErr) {
    if (!isHeicFile(file)) throw nativeErr;
    const decodable = await normalizeToDecodableImage(file);
    return compressImageFile(decodable, compressOptions);
  }
}

// A small copy of the photo for lists and cards (js/storage.js saves it beside the original as
// `thumbPath`), so a page of cards downloads tens of kilobytes per picture instead of hundreds.
// Drawn from the full-size decode, not from the already shrunk canvas. A photo that is already
// small gets none (the original is just as cheap). Never throws: no thumbnail just means the
// original is used.
const THUMB_MAX_DIM = 480;
const THUMB_QUALITY = 0.7;
function makeThumbnail(img, width, height, thumbDim) {
  try {
    const longEdge = Math.max(width, height);
    if (longEdge <= thumbDim) return {};
    const scale = thumbDim / longEdge;
    const thumbWidth = Math.max(1, Math.round(width * scale));
    const thumbHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = thumbWidth;
    canvas.height = thumbHeight;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, thumbWidth, thumbHeight);
    const thumbDataUrl = canvas.toDataURL('image/jpeg', THUMB_QUALITY);
    return { thumbDataUrl, thumbWidth, thumbHeight, thumbSize: Math.round(thumbDataUrl.length * 0.75) };
  } catch (err) {
    return {};
  }
}

// The same small copy, made from a photo that was saved before thumbnails existed: its bytes are
// downloaded again and shrunk here (see backfillThumbnails in js/storage.js). Resolves {} when no
// small copy is needed or the image cannot be read; never rejects.
function makeThumbnailFromBlob(blob, thumbDim) {
  const dim = thumbDim || THUMB_MAX_DIM;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const made = makeThumbnail(img, img.width, img.height, dim);
      URL.revokeObjectURL(url);
      resolve(made);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({});
    };
    img.src = url;
  });
}

function compressImageFile(file, options) {
  const maxDim = (options && options.maxDim) || 1024;
  const maxBytes = (options && options.maxBytes) || 700 * 1024;
  const thumbDim = (options && options.thumbDim) || THUMB_MAX_DIM;
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      const thumb = makeThumbnail(img, width, height, thumbDim);
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round(height * (maxDim / width));
          width = maxDim;
        } else {
          width = Math.round(width * (maxDim / height));
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);

      let quality = 0.72;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      let estBytes = Math.round(dataUrl.length * 0.75);
      if (estBytes > maxBytes) {
        quality = 0.5;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
        estBytes = Math.round(dataUrl.length * 0.75);
      }
      resolve({ dataUrl, width, height, size: estBytes, ...thumb });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read that image.'));
    };
    img.src = url;
  });
}
