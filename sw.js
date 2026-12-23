// Keeps Base Camp working offline and opens it from the copy saved on the phone, so a weak signal can't hold it up.
// Bump VERSION whenever a file below changes: phones only pick up new files when VERSION changes.
// Each version is saved whole or not at all, and the app only ever runs from one version's files.
const VERSION = 'bc-v21';
const FILES = [
  'index.html',
  'manifest.webmanifest',
  'app/theme.css',
  'app/theme.js',
  'app/runtime.js',
  'app/data-panel.js',
  'app/config.js',
  'app/sync.js',
  'app/update.js',
  'app/gym.js',
  'app/tiles.js',
  'app/effort.js',
  'app/routes.js',
  'app/reps.js',
  'app/exercise.js',
  'app/fitness.js',
  'app/trail.js',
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
  'app/effort.css',
  'app/routes.css',
  'app/reps.css',
  'app/exercise.css',
  'app/fitness.css',
  'app/trail.css',
  'app/earth.css',
  'vendor/zxing.min.js',
  'vendor/supabase.js',
  'vendor/d3.min.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

const INSTALL_MS = 120000; // give up on a stuck download after this; the next check tries again

// Fetches every file before saving any. If one fails the install fails, and the old version carries on.
const install = async () => {
  const had = await caches.has(VERSION);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), INSTALL_MS);
  // 'reload' and the ?v= skip copies held by the browser and by GitHub Pages (kept for 10 minutes).
  const load = async (f) => {
    const res = await fetch(f + '?v=' + VERSION, { cache: 'reload', signal: stop.signal });
    if (!res.ok) throw new Error(f + ' ' + res.status);
    return new Response(await res.blob(), { status: 200, headers: { 'Content-Type': res.headers.get('Content-Type') || '' } });
  };
  try {
    const got = await Promise.all(FILES.map(load));
    // If another release went live during the download the files could be a mix, so start again at the next check.
    const now = await fetch('sw.js?t=' + Date.now(), { cache: 'no-store', signal: stop.signal });
    if (!now.ok || !(await now.text()).includes("'" + VERSION + "'")) throw new Error('Release changed while installing');
    const c = await caches.open(VERSION);
    await Promise.all(FILES.map((f, i) => c.put(f, got[i])));
  } catch (e) {
    stop.abort();
    if (!had) await caches.delete(VERSION);
    throw e;
  } finally { clearTimeout(timer); }
};
self.addEventListener('install', (e) => { e.waitUntil(install()); });

// A new version waits until the app is closed, or until "Tap to refresh" is pressed (app/update.js).
self.addEventListener('message', (e) => { if (e.data === 'use-new-version') self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bc-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Saved copy first. Only this version's cache is looked in, and nothing is added to it later.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const saved = (u) => caches.match(u, { cacheName: VERSION, ignoreSearch: true, ignoreVary: true }).catch(() => undefined);
  const home = new URL('index.html', self.location).href;
  const isHome = url.pathname === new URL('./', self.location).pathname;
  e.respondWith(saved(isHome ? home : url.href).then((hit) => hit || fetch(req).catch(async (err) => {
    const page = req.mode === 'navigate' && await saved(home);
    if (page) return page;
    throw err;
  })));
});
