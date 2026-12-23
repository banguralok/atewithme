// DEMO SITE ONLY. scripts/make-demo-branch.mjs copies this to dev/demo-site.js on the `demo` branch and loads it after
// dev/fake-supabase.js. It is never loaded on the live site or the local --demo dev server.
//
// Two small, honest additions to the invented-data harness:
//   1. "Ask your journal" used to answer with a bare "{}" in the demo (the harness has no stand-in for it). It now answers three kinds of
//      question from the invented meals and says plainly that it is a stand-in, not the AI the real app uses. Anything else gets an
//      honest "the demo can't do this" line.
//   2. The "DEMO DATA" bar also says the AI features here are simple stand-ins, and links to the real app.
(function () {
  'use strict';
  if (!window.supabase || typeof window.supabase.createClient !== 'function') return;

  const envelope = (text) => ({ data: { ok: true, body: { candidates: [{ content: { parts: [{ text }] } }] } }, error: null });

  function readEntries(systemText) {
    // The journal is one JSON array on its own line of the system prompt (js/ai.js buildJournalSystemPrompt).
    const line = String(systemText || '').split('\n').find((l) => l.startsWith('[') && l.endsWith(']'));
    if (!line) return [];
    try { const rows = JSON.parse(line); return Array.isArray(rows) ? rows : []; } catch (e) { return []; }
  }

  function answer(question, entries) {
    const mine = entries.filter((e) => e && e.owner === 'me');
    const q = String(question || '').trim();
    let m = /\b(?:best|favou?rite|top)\s+(.+?)[?.!\s]*$/i.exec(q);
    if (m) {
      const term = m[1].replace(/^(my|the|a)\s+/i, '').replace(/\s+(ever|so far|dish|meal)$/i, '').trim().toLowerCase();
      const stem = term.replace(/(ies|es|s)$/, '');
      const hits = mine.filter((e) => e.food && String(e.food).toLowerCase().includes(stem));
      if (!stem || !hits.length) return `Demo answer: I couldn't find any "${term}" in this invented journal. Try "What was my best biryani?".`;
      hits.sort((a, b) => (b.rating || 0) - (a.rating || 0) || String(b.ateOn || '').localeCompare(String(a.ateOn || '')));
      const e = hits[0];
      return `Demo answer: your best ${term} was ${e.food}${e.placeName ? ` at ${e.placeName}` : ''}${e.ateOn ? ` on ${e.ateOn}` : ''}${e.rating ? `, rated ${e.rating} of 5` : ''}. `
        + `(You have ${hits.length} ${term} entr${hits.length === 1 ? 'y' : 'ies'} in this demo.)`;
    }
    if (/\bhow many\b/i.test(q)) {
      return `Demo answer: this invented journal holds ${mine.length} meals logged by you, and ${entries.length - mine.length} shared with you by other invented people.`;
    }
    return 'Demo answer: this demo cannot run the AI model that answers free-form questions in the real app. '
      + 'Here it only understands questions like "What was my best biryani?", "my favourite ramen" or "How many meals did I log?".';
  }

  const original = window.supabase.createClient.bind(window.supabase);
  window.supabase.createClient = function () {
    const client = original.apply(null, arguments);
    const invoke = client.functions && client.functions.invoke;
    if (typeof invoke === 'function') {
      client.functions.invoke = function (name, opts) {
        const body = (opts && opts.body) || {};
        const grounded = Array.isArray(body.tools) && body.tools.some((t) => t && t.google_search);
        const system = ((body.systemInstruction || {}).parts || []).map((p) => p.text || '').join('\n');
        if (name === 'gemini-proxy' && !grounded && /answering questions about someone's personal food journal/i.test(system)) {
          const contents = body.contents || [];
          const last = contents[contents.length - 1] || {};
          const question = ((last.parts || [])[0] || {}).text || '';
          return Promise.resolve(envelope(answer(question, readEntries(system))));
        }
        return invoke.apply(this, arguments);
      };
    }
    return client;
  };

  document.addEventListener('DOMContentLoaded', () => {
    const bar = Array.from(document.body.children).find((el) => /^DEMO DATA/.test((el.textContent || '').trim()));
    if (!bar) return;
    const more = document.createElement('span');
    more.innerHTML = ' · the AI features here are simple stand-ins · <a href="https://atewithme.com" style="color:#ffd9a8;text-decoration:underline">the real app</a>';
    bar.appendChild(more);
  });
})();
