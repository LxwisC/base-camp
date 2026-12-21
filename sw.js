// Keeps Base Camp working offline. Bump VERSION whenever a file below changes,
// so phones pick up the new copy the next time they open the app online.
const VERSION = 'bc-v16';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'app/theme.css',
  'app/runtime.js',
  'app/data-panel.js',
  'app/config.js',
  'app/sync.js',
  'app/gym.js',
  'app/gym.css',
  'app/food.js',
  'app/food.css',
  'app/coach.js',
  'app/coach.css',
  'app/polish.css',
  'app/layout.css',
  'app/clean.css',
  'app/logger.css',
  'app/body-runs.css',
  'app/earth.css',
  'vendor/zxing.min.js',
  'vendor/supabase.js',
  'vendor/d3.min.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, so updates show up straight away when online; the saved copy when offline.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html')))
  );
});
