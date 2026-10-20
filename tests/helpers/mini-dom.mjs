// A very small stand-in for the parts of a page that js/photo-fallback.js touches, so its behaviour can be tested
// without a browser: elements with attributes and children, the few selectors it uses (tag, .class, [attr],
// [attr="value"], comma lists), closest(), replaceWith()/prepend()/append()/remove(), and events that travel to the
// listeners on a root element. It is deliberately not a general DOM: anything else throws, so a change that starts
// using more of the page fails here loudly instead of silently passing.
export function makeDom() {
  function parseSelector(text) {
    return text.split(',').map((part) => {
      const s = part.trim();
      const m = /^([a-z]*)((?:\.[\w-]+|\[[\w-]+(?:="[^"]*")?\])*)$/i.exec(s);
      if (!m) throw new Error(`mini-dom: unsupported selector ${s}`);
      const rules = { tag: m[1].toUpperCase(), classes: [], attrs: [] };
      for (const piece of m[2].match(/\.[\w-]+|\[[\w-]+(?:="[^"]*")?\]/g) || []) {
        if (piece[0] === '.') rules.classes.push(piece.slice(1));
        else { const a = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(piece); rules.attrs.push([a[1], a[2] === undefined ? null : a[2]]); }
      }
      return rules;
    });
  }

  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attrs = new Map();
      this.kids = [];
      this.parent = null;
      this.listeners = [];
      this.own = '';
      this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
      this.complete = false;
      this.naturalWidth = 0;
    }
    get className() { return this.attrs.get('class') || ''; }
    set className(v) { if (v) this.attrs.set('class', v); else this.attrs.delete('class'); }
    get textContent() { return this.own + this.kids.map((k) => k.textContent).join(''); }
    set textContent(v) { this.kids.forEach((k) => { k.parent = null; }); this.kids = []; this.own = String(v); }
    set type(v) { this.attrs.set('type', v); }
    get type() { return this.attrs.get('type'); }
    set alt(v) { this.attrs.set('alt', v); }
    set src(v) { this.attrs.set('src', v); }
    get src() { return this.attrs.get('src'); }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    matches(sel) {
      return parseSelector(sel).some((r) => (!r.tag || r.tag === this.tagName)
        && r.classes.every((c) => this.className.split(/\s+/).includes(c))
        && r.attrs.every(([k, v]) => this.attrs.has(k) && (v === null || this.attrs.get(k) === v)));
    }
    append(...nodes) { nodes.forEach((n) => { n.remove(); n.parent = this; this.kids.push(n); }); }
    prepend(...nodes) { nodes.slice().reverse().forEach((n) => { n.remove(); n.parent = this; this.kids.unshift(n); }); }
    remove() { if (this.parent) { this.parent.kids = this.parent.kids.filter((k) => k !== this); this.parent = null; } }
    replaceWith(node) {
      if (!this.parent) throw new Error('mini-dom: replaceWith on a detached element');
      const p = this.parent; const i = p.kids.indexOf(this);
      node.remove(); node.parent = p; p.kids[i] = node; this.parent = null;
    }
    all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
    querySelector(sel) { return this.all().find((n) => n.matches(sel)) || null; }
    querySelectorAll(sel) { return this.all().filter((n) => n.matches(sel)); }
    contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false; }
    focus() { if (this.doc) this.doc.activeElement = this; }
    closest(sel) { for (let n = this; n; n = n.parent) if (n.matches(sel)) return n; return null; }
    addEventListener(type, fn, capture) { this.listeners.push({ type, fn, capture: !!capture }); }
    get childElementCount() { return this.kids.length; }
  }

  const document = { activeElement: null, createElement(tag) { const e = new El(tag); e.doc = document; return e; } };

  // An event on `target` reaches the listeners of `root` (error events only while capturing, as in a page).
  async function fire(root, type, target) {
    const wantsCapture = type === 'error';
    for (const l of root.listeners.filter((x) => x.type === type && (!wantsCapture || x.capture))) await l.fn({ target });
  }
  return { El, document, fire, el: (tag, attrs = {}, kids = []) => { const e = document.createElement(tag); Object.entries(attrs).forEach(([k, v]) => (k === 'class' ? (e.className = v) : e.setAttribute(k, v))); e.append(...kids); return e; } };
}
