// A small drawn icon set for the places people look at constantly — the top
// nav, the main action buttons, the empty states.
//
// Deliberately NOT a wholesale emoji purge: emoji inside a meal card, a story
// section or a streak badge are part of 8w/me's voice and they stay. What
// gets replaced is the furniture, where an emoji sitting next to the real
// logo reads as a placeholder.
//
// Every icon is one 24x24 outline drawn in currentColor, so it inherits the
// colour and size of whatever text it sits beside and needs no extra CSS at
// the call site. Static markup asks for one with <span data-icon="book"></span>
// and hydrate() fills it in; code that builds HTML can call svg() directly.
const AteWithMeIcons = (() => {
  const PATHS = {
    book: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v14H6.5A1.5 1.5 0 0 0 5 18.5z"/><path d="M5 18.5A1.5 1.5 0 0 1 6.5 17H19v4H6.5A1.5 1.5 0 0 1 5 19.5z"/>',
    bolt: '<path d="M13 3 5 13.5h5.5L11 21l8-10.5h-5.5z"/>',
    form: '<rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    sparkle: '<path d="M11 3.5 12.6 9l5.4 1.6L12.6 12.2 11 17.8 9.4 12.2 4 10.6 9.4 9z"/><path d="M18.5 3v3.4M20.2 4.7h-3.4"/>',
    bell: '<path d="M18 9a6 6 0 1 0-12 0c0 5-2 6.5-2 6.5h16S18 14 18 9"/><path d="M10.3 19a2 2 0 0 0 3.4 0"/>',
    exit: '<path d="M14 3h3.5A2.5 2.5 0 0 1 20 5.5v13a2.5 2.5 0 0 1-2.5 2.5H14"/><path d="M10 16.5 5.5 12 10 7.5"/><path d="M5.5 12H16"/>',
    chart: '<path d="M4 20h16"/><path d="M7.5 20v-5.5M12 20V7M16.5 20v-8.5"/>',
    trophy: '<path d="M8 3.5h8V9a4 4 0 0 1-8 0z"/><path d="M8 5H5.6a2.4 2.4 0 0 0 .6 4.8"/><path d="M16 5h2.4a2.4 2.4 0 0 1-.6 4.8"/><path d="M12 13v4"/><path d="M9 20.5h6"/><path d="M10.5 17h3l.7 3.5h-4.4z"/>',
    suitcase: '<rect x="3" y="7" width="18" height="13.5" rx="2.5"/><path d="M9 7V5.2A2.2 2.2 0 0 1 11.2 3h1.6A2.2 2.2 0 0 1 15 5.2V7"/><path d="M3 13h18"/>',
    chat: '<path d="M21 11.5a7.5 7.5 0 0 1-7.5 7.5H9l-5 3 1.3-4.3A7.5 7.5 0 0 1 3 11.5 7.5 7.5 0 0 1 10.5 4h3A7.5 7.5 0 0 1 21 11.5z"/>',
    download: '<path d="M12 3.5v11.5"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4 20h16"/>',
    upload: '<path d="M12 20V8.5"/><path d="M7.5 13 12 8.5 16.5 13"/><path d="M4 4h16"/>',
    share: '<path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5.5 12.5V19a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-6.5"/>',
    pencil: '<path d="M4 20h4.2L20 8.2a2.9 2.9 0 0 0-4.2-4.2L4 15.8z"/><path d="M14.5 5.5 18.5 9.5"/>',
    repeat: '<path d="M17 2.5 20.5 6 17 9.5"/><path d="M20.5 6H8.5A4.5 4.5 0 0 0 4 10.5V12"/><path d="M7 21.5 3.5 18 7 14.5"/><path d="M3.5 18h12a4.5 4.5 0 0 0 4.5-4.5V12"/>',
    trash: '<path d="M4 6.5h16"/><path d="M9.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v1.5"/><path d="M6 6.5 7 20a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-13.5"/><path d="M10 10.5v6.5M14 10.5v6.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M15.8 15.8 20.5 20.5"/>',
    plate: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/>',
    lock: '<rect x="4.5" y="10" width="15" height="10.5" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/>',
    hourglass: '<path d="M7 3h10M7 21h10"/><path d="M7 3v3.6L12 12 7 17.4V21"/><path d="M17 3v3.6L12 12l5 5.4V21"/>',
    bookmark: '<path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2L5.5 20.5v-16a1 1 0 0 1 1-1z"/>',
    star: '<path d="m12 3.6 2.6 5.4 5.9.8-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.8l5.9-.8z"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17"/><path d="M8 3v4M16 3v4"/>',
    person: '<circle cx="12" cy="8" r="3.6"/><path d="M4.8 20.5a7.2 7.2 0 0 1 14.4 0"/>',
    pin: '<path d="M12 21.5s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10.5" r="2.6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
    moon: '<path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/>',
    people: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5a6 6 0 0 1 12 0"/><circle cx="17.2" cy="9.5" r="2.4"/><path d="M16.2 14.2a4.6 4.6 0 0 1 5.3 4.4"/>',
    chef: '<path d="M7 14.5V19a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-4.5"/><path d="M7.4 14.5A4 4 0 1 1 9.1 7a3.6 3.6 0 0 1 5.8 0 4 4 0 1 1 1.7 7.5"/><path d="M7 17.2h10"/>',
    gift: '<rect x="3.5" y="9" width="17" height="11" rx="2"/><path d="M12 9v11M3.5 13.5h17"/><path d="M12 9c-2.2 0-4.5-.7-4.5-2.6A2 2 0 0 1 9.5 4.4C11 4.4 12 6.5 12 9zm0 0c2.2 0 4.5-.7 4.5-2.6a2 2 0 0 0-2-2C13 4.4 12 6.5 12 9z"/>',
    leaf: '<path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14z"/><path d="M5 19c3-4.5 6-7 10-9"/>',
    heart: '<path d="M12 20s-7.5-4.5-7.5-10A4.3 4.3 0 0 1 12 7.2 4.3 4.3 0 0 1 19.5 10C19.5 15.5 12 20 12 20z"/>',
    camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.3l1.2-2h6l1.2 2h2.3A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.4"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    'chev-right': '<path d="m9 6 6 6-6 6"/>',
    'chev-down': '<path d="m6 9 6 6 6-6"/>',
    compass: '<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
    'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
    cup: '<path d="M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 9.5h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5v2M11 3.5v2"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    paperclip: '<path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L10 17.2a1.7 1.7 0 0 1-2.4-2.4l7.5-7.5"/>',
    flame: '<path d="M12 21c4 0 6.5-2.7 6.5-6 0-3.5-2.5-5-3.5-8-2 1-3 2.5-3 4.5-1-.6-1.7-1.8-1.7-3C8 10 5.5 12 5.5 15c0 3.3 2.5 6 6.5 6z"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    command: '<path d="M9 9V6.5A2.5 2.5 0 1 0 6.5 9H9zm0 0h6m-6 0v6m6-6V6.5A2.5 2.5 0 1 1 17.5 9H15zm0 0v6m0 0h2.5a2.5 2.5 0 1 1-2.5 2.5V15zm0 0H9m0 0v2.5A2.5 2.5 0 1 1 6.5 15H9z"/>',
    undo: '<path d="M9 7 4.5 11.5 9 16"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H11"/>',
    more: '<circle cx="5.5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor"/>',
    map: '<path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z"/><path d="M9 4v14M15 6v14"/>',
    check: '<path d="M4.5 12.5 9.5 17.5 19.5 6.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    'eye-off': '<path d="M3.5 3.5l17 17"/><path d="M10.7 5.6A11 11 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a15 15 0 0 1-2.9 3.8M7.4 7.4C4.4 9.1 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9.9 9.9 0 0 0 3.8-.8"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  };

  function svg(name, extraClass) {
    const inner = PATHS[name];
    if (!inner) return '';
    const cls = extraClass ? `icn ${extraClass}` : 'icn';
    return `<svg class="${escapeHtml(cls)}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${inner}</svg>`;
  }

  // Fills every <span data-icon="..."> under `root`. Safe to call repeatedly —
  // a span that already has its icon is left alone, so a page that re-renders
  // part of itself doesn't end up with icons nested inside icons.
  function hydrate(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-icon]').forEach((el) => {
      if (el.getAttribute('data-icon-done') === '1') return;
      const markup = svg(el.getAttribute('data-icon'), el.getAttribute('data-icon-class') || '');
      if (!markup) return;
      el.innerHTML = markup;
      el.setAttribute('data-icon-done', '1');
    });
  }

  document.addEventListener('atewithme:ready', () => hydrate());
  document.addEventListener('DOMContentLoaded', () => hydrate());

  // The bare shapes, for code that draws an icon inside another <svg> (the food graph's nodes).
  function inner(name) { return PATHS[name] || ''; }

  return { svg, inner, hydrate, names: Object.keys(PATHS) };
})();
