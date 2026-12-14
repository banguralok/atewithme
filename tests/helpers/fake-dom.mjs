// Just enough of a web page to run one of the app's page scripts in Node: elements that keep
// what a script writes to them, record the listeners it attaches, and (like a real browser)
// reset their scroll position when their contents are replaced. Not a browser: anything the
// script reads that is not stubbed here fails the test loudly, which is the point.

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export class TextEl {            // what document.createElement('div') is used for: escaping text
  constructor() { this.textContent = ''; }
  get innerHTML() { return escapeHtml(this.textContent); }
}

export class FakeEl {
  constructor(id) {
    this.id = id;
    this.style = {};
    this.dataset = {};
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.textContent = '';
    this.title = '';
    this._html = '';
    this._scrollTop = 0;
    this.listeners = {};
    this.children = {};
    this.found = {};
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); this._scrollTop = 0; }   // replacing contents puts the scroll back at the top
  get scrollTop() { return this._scrollTop; }
  set scrollTop(v) { this._scrollTop = v; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  async fire(type, event = {}) { for (const fn of this.listeners[type] || []) await fn({ target: this, ...event }); }
  click() { return this.fire('click'); }
  getBoundingClientRect() { const top = this.top || 0; return { top, bottom: top + 100, left: 0, right: 0 }; }
  scrollIntoView(opts) { this.scrolledIntoView = (this.scrolledIntoView || 0) + 1; this.lastScrollOpts = opts; }
  querySelector(sel) { return (this.children[sel] ||= new FakeEl(sel)); }
  // [data-add] / [data-remove]: one element per attribute in the markup the script wrote
  querySelectorAll(sel) {
    const m = /^\[data-([a-z-]+)\]$/.exec(sel);
    if (!m) return [];
    const attr = `data-${m[1]}`;
    const found = [...this._html.matchAll(new RegExp(`${attr}="([^"]*)"`, 'g'))].map((x) => {
      const chip = new FakeEl(sel);
      chip.dataset[m[1].replace(/-./g, (c) => c[1].toUpperCase())] = x[1];
      return chip;
    });
    this.found[sel] = found;
    return found;
  }
}

export function fakePage() {
  const els = {};
  const ready = [];
  return {
    els,
    el: (id) => (els[id] ||= new FakeEl(id)),
    document: {
      addEventListener: (type, fn) => { if (type === 'atewithme:ready') ready.push(fn); },
      getElementById: (id) => (els[id] ||= new FakeEl(id)),
      createElement: () => new TextEl(),
    },
    ready,
  };
}
