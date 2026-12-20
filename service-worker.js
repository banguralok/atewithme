const CACHE_NAME = 'atewithme-v13';

// Everything a signed-in person's pages need, so the app opens with no connection after the first visit. Kept complete by
// tests/service-worker.test.mjs: a page or script added without being listed here fails there. (Admin pages are left out:
// they are cached when an admin first opens them.)
const APP_SHELL = [
  'account-paused.html',
  'agree.html',
  'ask.html',
  'dedupe.html',
  'entries.html',
  'entry-view.html',
  'entry.html',
  'login.html',
  'notifications.html',
  'patterns.html',
  'photo-finds.html',
  'profile.html',
  'ranking.html',
  'recommend.html',
  'stats.html',
  'trip-view.html',
  'trips.html',
  'wishlist.html',
  'year.html',
  'css/fonts.css',
  'css/style.css',
  'js/account-paused.js',
  'js/agree.js',
  'js/ai.js',
  'js/ask.js',
  'js/auth.js',
  'js/capture.js',
  'js/contacts.js',
  'js/dedupe.js',
  'js/duplicates.js',
  'js/engagement.js',
  'js/entries-list.js',
  'js/entry-view.js',
  'js/error-report.js',
  'js/escape.js',
  'js/food-photos.js',
  'js/geo.js',
  'js/graph-data.js',
  'js/graph-nudge.js',
  'js/graph-view.js',
  'js/graph.js',
  'js/icons.js',
  'js/idle-timeout.js',
  'js/invite.js',
  'js/labels.js',
  'js/login.js',
  'js/notification-settings.js',
  'js/push-config.js',
  'js/push.js',
  'js/social-login.js',
  'js/menu-lookup.js',
  'js/notifications.js',
  'js/nudges.js',
  'js/occasions.js',
  'js/partials.js',
  'js/patterns.js',
  'js/photo-fallback.js',
  'js/photo-finds.js',
  'js/photo-order.js',
  'js/photo-meta.js',
  'js/platform.js',
  'js/profile-page.js',
  'js/profile.js',
  'js/pw-policy.js',
  'js/pw-toggle.js',
  'js/ranking.js',
  'js/reactions.js',
  'js/recommend.js',
  'js/search.js',
  'js/second-factor.js',
  'js/share-card.js',
  'js/splash.js',
  'js/stats.js',
  'js/storage.js',
  'js/streak.js',
  'js/supabase-config.js',
  'js/app-links.js',
  'js/track.js',
  'js/trip-view.js',
  'js/trips.js',
  'js/vendor/capacitor-splash-screen.js',
  'js/vendor/supabase-js-2.118.0.js',
  'js/wishlist.js',
  'js/write-retry.js',
  'js/year-review.js',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'fonts/geist-latin.woff2',
  'fonts/sora-latin.woff2',
  'fonts/geist-mono-latin.woff2',
  'index.html',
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
      .catch(() => fromCache(req))
  );
});

// Offline: the exact address if it was kept; else the same file whatever the query string (entry-view.html?id=...
// opens the saved page, which then says it has no connection instead of the browser's own error page); else the
// page behind a plain address ("/entries" is entries.html). Nothing kept: a network error, as before.
async function fromCache(req) {
  const exact = await caches.match(req);
  if (exact) return exact;
  const loose = await caches.match(req, { ignoreSearch: true });
  if (loose) return loose;
  if (req.mode === 'navigate') {
    const path = new URL(req.url).pathname;
    if (!/\.[a-z0-9]+$/i.test(path)) {
      const page = path === '/' ? 'index.html' : `${path.replace(/^\/|\/$/g, '')}.html`;
      const found = await caches.match(page);
      if (found) return found;
    }
  }
  return Response.error();
}

// ---------- push notifications (migration 054, js/push.js) ----------
// The server sends a small message: a title, a few words and one page of this app. It never carries a dish or a name. Only a plain page
// name is accepted as the place a tap goes to, so a message cannot send anyone to another site.
const PUSH_PAGE_OK = /^[a-z][a-z0-9-]*\.html(?:\?[A-Za-z0-9=&_-]*)?$/;
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (err) { data = {}; }
  const title = String(data.title || '8w/me').slice(0, 120);
  const body = String(data.body || '').slice(0, 300);
  const url = PUSH_PAGE_OK.test(String(data.url || '')) ? String(data.url) : 'notifications.html';
  event.waitUntil(self.registration.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: `awm-${url}`, data: { url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const wanted = event.notification.data && PUSH_PAGE_OK.test(String(event.notification.data.url || '')) ? event.notification.data.url : 'notifications.html';
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) { try { await client.navigate(wanted); } catch (err) { /* it stays where it was */ } }
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(wanted);
  })());
});
