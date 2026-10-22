// A minimal in-memory IndexedDB, enough for js/storage.js's journal copy: open, one object store, transactions with get / put / clear
// that finish after their requests have run. Values are copied on the way in and out (structured-clone semantics), as in a browser.
export function fakeIndexedDB({ failOpen = false, failTransactions = false } = {}) {
  const dbs = new Map();           // name -> Map(store -> Map(key -> value))
  const copy = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const later = (fn) => setTimeout(fn, 0);
  const idb = {
    stats: { opens: 0, reads: 0, writes: 0, clears: 0 },
    open(name) {
      idb.stats.opens += 1;
      const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      later(() => {
        if (failOpen) { req.onerror && req.onerror(); return; }
        const fresh = !dbs.has(name);
        if (fresh) dbs.set(name, new Map());
        const stores = dbs.get(name);
        const db = {
          createObjectStore(storeName) { stores.set(storeName, new Map()); return {}; },
          transaction(storeName) {
            if (failTransactions) throw new Error('transaction failed');
            const data = stores.get(storeName);
            const tx = { oncomplete: null, onerror: null, onabort: null };
            let pending = 0;
            const done = () => { pending -= 1; if (pending <= 0) later(() => tx.oncomplete && tx.oncomplete()); };
            const request = (fn) => {
              pending += 1;
              const r = { result: undefined, onsuccess: null };
              later(() => { r.result = fn(); r.onsuccess && r.onsuccess(); done(); });
              return r;
            };
            tx.objectStore = () => ({
              get: (key) => { idb.stats.reads += 1; return request(() => copy(data.get(key))); },
              put: (value, key) => { idb.stats.writes += 1; return request(() => { data.set(key, copy(value)); }); },
              clear: () => { idb.stats.clears += 1; return request(() => { data.clear(); }); },
            });
            later(() => { if (pending === 0) tx.oncomplete && tx.oncomplete(); });
            return tx;
          },
        };
        req.result = db;
        if (fresh) req.onupgradeneeded && req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      });
      return req;
    },
    dump(name = 'atewithme-journal') { const d = dbs.get(name); return d ? [...d.get('copies').entries()] : []; },
  };
  return idb;
}
