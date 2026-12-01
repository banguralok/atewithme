// A small list of suggestions under a text field (used for the cuisine search, the dish name and the ingredients: see js/kg.js).
// What it promises, and why it exists as its own file:
//   - What the person typed is never replaced, blocked or lost. A suggestion is applied only when it is tapped, or chosen with the
//     arrow keys and Enter. Enter with nothing chosen does exactly what it did before (this file never swallows it).
//   - A slow or failed lookup shows nothing; typing carries on.
//   - Replies that arrive late (the person kept typing) are dropped.
// It writes text with textContent only, so a name from a reference list can never carry markup.
const AteWithMeSuggest = (() => {
  let counter = 0;

  // options: { input, getItems(ctx) -> Promise<[{label, sub?, value}]>, onPick(item, ctx), minChars = 2, delay = 160,
  //            token = false (suggest for the word being typed after the last comma / new line instead of the whole field),
  //            listLabel, container = null (where the list goes; default: right after the input) }
  function attach(options) {
    const input = options.input;
    if (!input) return null;
    const minChars = options.minChars == null ? 2 : options.minChars;
    const delay = options.delay == null ? 160 : options.delay;
    const id = `sg-${++counter}`;

    const list = document.createElement('ul');
    list.id = `${id}-list`; list.className = 'sg-list'; list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', options.listLabel || 'Suggestions'); list.hidden = true;
    const host = options.container || input.parentNode;
    if (options.container) host.appendChild(list); else input.parentNode.insertBefore(list, input.nextSibling);
    input.setAttribute('aria-controls', list.id);
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');

    let items = []; let active = -1; let seq = 0; let timer = null; let lastCtx = null;

    function context() {
      const value = input.value;
      if (!options.token) return { text: value.trim(), start: 0, end: value.length };
      const caret = typeof input.selectionStart === 'number' ? input.selectionStart : value.length;
      const before = value.slice(0, caret);
      const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf('\n'));
      const start = cut + 1;
      const lead = before.slice(start).length - before.slice(start).trimStart().length;
      return { text: before.slice(start).trim(), start: start + lead, end: caret };
    }

    function close() {
      items = []; active = -1; list.hidden = true; list.textContent = '';
      input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
    }
    function paint() {
      list.textContent = '';
      items.forEach((item, i) => {
        const li = document.createElement('li');
        li.id = `${id}-o${i}`; li.setAttribute('role', 'option'); li.className = 'sg-item';
        li.setAttribute('aria-selected', i === active ? 'true' : 'false');
        const main = document.createElement('span'); main.className = 'sg-main'; main.textContent = item.label;
        li.appendChild(main);
        if (item.sub) { const sub = document.createElement('span'); sub.className = 'sg-sub'; sub.textContent = item.sub; li.appendChild(sub); }
        li.addEventListener('mousedown', (e) => e.preventDefault());       // keep the cursor in the field
        li.addEventListener('click', () => pick(i));
        list.appendChild(li);
      });
      list.hidden = !items.length;
      input.setAttribute('aria-expanded', items.length ? 'true' : 'false');
      if (active >= 0) input.setAttribute('aria-activedescendant', `${id}-o${active}`); else input.removeAttribute('aria-activedescendant');
    }
    function pick(i) {
      const item = items[i]; if (!item) return;
      const ctx = context();                                  // where the cursor is now, not where it was when the list was drawn
      close();
      if (typeof options.onPick === 'function') options.onPick(item, ctx);
    }
    async function run() {
      const ctx = context(); lastCtx = ctx;
      if (ctx.text.length < minChars) { seq += 1; close(); return; }
      const mine = ++seq;
      let found = [];
      try { found = await options.getItems(ctx); } catch (e) { found = []; }
      if (mine !== seq) return;                                  // the person kept typing: this answer is out of date
      if (context().text !== ctx.text) return;
      items = (Array.isArray(found) ? found : []).filter((x) => x && typeof x.label === 'string' && x.label).slice(0, 8);
      active = -1; paint();
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, delay); });
    input.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== input) { seq += 1; close(); } }, 180); });
    // Capture phase, so this runs before the page's own Enter handling; it only acts when a suggestion has been chosen with the
    // arrow keys, or to close the list with Escape. Anything else passes straight through.
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || list.hidden || !items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = active <= 0 ? items.length - 1 : active - 1; paint(); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); e.stopImmediatePropagation(); pick(active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); seq += 1; close(); }
    }, true);

    return { close, refresh: run };
  }

  return { attach };
})();
