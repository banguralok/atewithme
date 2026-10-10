// Beta-stage probe. Injected by scripts/dev-server.py --beta, never part of the shipped app.
//
// Shows, on every page, what that page asked the server for: entry rows, people rows, signed
// photo links (and how many requests they took), and how long until the last of that data
// arrived. The table builds up as you click through the app, and "Copy" puts it on the
// clipboard. The "Code" switch serves the LIVE scripts (multiuser-edition) or this branch's,
// on the same origin, so you stay signed in and compare on the same data.
(() => {
  const KEY = '__awm_probe_v1';
  const mode = (document.cookie.match(/(?:^|; )awm_code=(\w+)/) || [])[1] === 'live' ? 'live' : 'new';
  const t0 = performance.now();
  const page = location.pathname.replace(/^\//, '') + (location.search.length > 40 ? location.search.slice(0, 40) + '…' : location.search);
  const m = { mode, page, requests: 0, entryRows: 0, entryKB: 0, peopleRows: 0, signReqs: 0, links: 0, linkKB: 0, readyMs: 0 };

  const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch (e) { return []; } };
  const save = (rows) => { try { sessionStorage.setItem(KEY, JSON.stringify(rows.slice(-40))); } catch (e) { /* full or blocked: the panel just shows less */ } };
  function record() {
    const rows = load().filter((r) => !(r.page === m.page && r.mode === m.mode && r.run === RUN));
    rows.push({ ...m, run: RUN });
    save(rows);
    draw();
  }
  const RUN = String(Date.now());

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const res = await realFetch(input, init);
    try {
      const sign = url.includes('/storage/v1/object/sign/');
      const rest = url.includes('/rest/v1/');
      if (sign || rest) {
        const copy = res.clone();
        copy.text().then((text) => {
          m.requests += 1;
          const kb = text.length / 1024;
          if (sign) {
            let paths = 1;
            const body = init && init.body;
            if (typeof body === 'string') { try { const j = JSON.parse(body); if (Array.isArray(j.paths)) paths = j.paths.length; } catch (e) { /* single link */ } }
            m.signReqs += 1; m.links += paths; m.linkKB += kb;
          } else if (method === 'GET') {
            let n = 0;
            if (res.ok) { try { const j = JSON.parse(text); n = Array.isArray(j) ? j.length : (j && typeof j === 'object' ? 1 : 0); } catch (e) { /* not JSON */ } }   // an error body is not a row
            if (/\/rest\/v1\/entries(\?|$)/.test(url)) { m.entryRows += n; m.entryKB += kb; }
            else if (/\/rest\/v1\/profile_directory(\?|$)/.test(url)) m.peopleRows += n;
          }
          m.readyMs = Math.round(performance.now() - t0);
          record();
        }).catch(() => {});
      }
    } catch (e) { /* the probe must never break a page */ }
    return res;
  };

  function el(tag, css, text) { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text !== undefined) e.textContent = text; return e; }
  let box = null; let open = false;
  function draw() {
    if (!document.body) return;
    if (!box) { box = el('div', 'position:fixed;right:8px;bottom:30px;z-index:2147483646;max-width:94vw;font:12px/1.35 system-ui,sans-serif;color:#111;background:#fffbeb;border:1px solid #b45309;border-radius:8px;padding:6px 8px;box-shadow:0 2px 8px rgba(0,0,0,.2)'); document.body.appendChild(box); }
    box.textContent = '';
    const head = el('div', 'display:flex;gap:8px;align-items:center;flex-wrap:wrap');
    head.appendChild(el('b', '', 'Code: ' + (mode === 'live' ? 'LIVE (now deployed)' : 'NEW (B-1)')));
    const sw = el('button', 'font:inherit;cursor:pointer', 'switch to ' + (mode === 'live' ? 'NEW' : 'LIVE'));
    sw.onclick = () => { document.cookie = 'awm_code=' + (mode === 'live' ? 'new' : 'live') + ';path=/;max-age=86400'; location.reload(); };
    const tog = el('button', 'font:inherit;cursor:pointer', open ? 'hide table' : 'show table');
    tog.onclick = () => { open = !open; draw(); };
    head.append(sw, tog);
    box.appendChild(head);
    box.appendChild(el('div', 'margin-top:3px', `this page: ${m.entryRows} entries · ${m.peopleRows} people · ${m.links} links in ${m.signReqs} request${m.signReqs === 1 ? '' : 's'} · data ready ${m.readyMs} ms`));
    if (!open) return;
    const rows = load();
    const t = el('table', 'border-collapse:collapse;margin-top:6px;font-size:11px');
    const th = el('tr'); ['code', 'page', 'entries', 'people', 'links', 'sign reqs', 'link KB', 'ready ms'].forEach((h) => th.appendChild(el('th', 'text-align:left;padding:1px 6px;border-bottom:1px solid #b45309', h))); t.appendChild(th);
    rows.forEach((r) => { const tr = el('tr', r.mode === 'live' ? 'background:#fee2e2' : 'background:#dcfce7'); [r.mode, r.page, r.entryRows, r.peopleRows, r.links, r.signReqs, Math.round(r.linkKB), r.readyMs].forEach((v) => tr.appendChild(el('td', 'padding:1px 6px', String(v)))); t.appendChild(tr); });
    box.appendChild(t);
    const row = el('div', 'margin-top:5px;display:flex;gap:8px');
    const copy = el('button', 'font:inherit;cursor:pointer', 'copy table');
    copy.onclick = () => { const text = ['code\tpage\tentries\tpeople\tlinks\tsign_reqs\tlink_KB\tready_ms'].concat(rows.map((r) => [r.mode, r.page, r.entryRows, r.peopleRows, r.links, r.signReqs, Math.round(r.linkKB), r.readyMs].join('\t'))).join('\n'); (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => { copy.textContent = 'copied'; }).catch(() => { prompt('Copy this:', text); }); };
    const clear = el('button', 'font:inherit;cursor:pointer', 'clear table');
    clear.onclick = () => { save([]); draw(); };
    row.append(copy, clear); box.appendChild(row);
  }
  document.addEventListener('DOMContentLoaded', () => { draw(); });
  window.addEventListener('load', () => { setTimeout(record, 1500); });
})();
