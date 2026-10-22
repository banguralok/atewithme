const CACHE_NAME = 'atewithme-v6';

const APP_SHELL = [
  'index.html',
  'entry.html',
  'entry-view.html',
  'entries.html',
  'stats.html',
  'ranking.html',
  'css/style.css',
  'css/fonts.css',
  'fonts/geist-latin.woff2',
  'fonts/sora-latin.woff2',
  'fonts/geist-mono-latin.woff2',
  'js/vendor/supabase-js-2.118.0.js',
  'js/partials.js',
  'js/storage.js',
  'js/labels.js',
  'js/main.js',
  'js/capture.js',
  'js/entry-view.js',
  'js/entries-list.js',
  'js/stats.js',
  'js/graph.js',
  'js/graph-data.js',
  'js/graph-nudge.js',
  'js/graph-view.js',
  'js/ranking.js',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // Only our own files (the Supabase client is one of them, js/vendor/). Anything on another host, such as the HEIC
  // converter, goes straight to its host.
  if (new URL(req.url).origin !== self.location.origin) return;

  // Pages, scripts, styles, images: network first, remembered for offline.
  event.respondWith(
    fetch(req)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        return response;
      })
      .catch(() => caches.match(req))
  );
});
