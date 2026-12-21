// Keeps the app itself up to date, and shows the small bar at the foot of the screen.
// sw.js opens the app from the saved copy; a new version downloads in the background and waits here until
// "Tap to refresh" is pressed or the app is closed. The page never reloads by itself, as a workout may be open.
(function () {
  'use strict';
  const mk = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text != null) n.textContent = text; return n; };
  const notes = {};
  const stack = mk('div', 'bc-notes');
  const note = (key, text, onTap) => {
    if (notes[key]) return;
    const n = mk('div', 'bc-note' + (key === 'full' ? ' bad' : ''));
    n.setAttribute('role', 'status');
    const close = () => { n.remove(); delete notes[key]; };
    const t = mk('button', 'bc-note-t', text); t.type = 'button';
    t.addEventListener('click', () => { if (onTap) { t.disabled = true; onTap(); } else close(); });
    const x = mk('button', 'bc-note-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Hide');
    x.addEventListener('click', close);
    n.append(t, x);
    notes[key] = n;
    stack.append(n);
    if (!stack.isConnected) document.body.append(stack);
  };

  // ---------- Storage ----------
  // Ask the browser not to clear what's saved when the phone runs low on space. Fine if it says no.
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* optional */ }
  let told = false;
  window.addEventListener('bc:full', (e) => {
    if (told && e.detail && e.detail.background) return;
    told = true;
    note('full', "Base Camp's storage on this phone is full, so new changes may not be saved. Make a backup now: tap ⋯ on Home.");
  });

  // ---------- New versions ----------
  if (!('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const EVERY = 5 * 60e3; // at most one check this often
  let reg = null;
  let checked = 0;
  let tapped = false;
  let gone = false;
  const reload = () => { if (gone) return; gone = true; location.reload(); };
  const refresh = () => {
    tapped = true;
    // Nothing waiting: another tab has already switched to it.
    if (!reg || !reg.waiting) { reload(); return; }
    reg.waiting.postMessage('use-new-version');
    setTimeout(reload, 4000);
  };
  const ready = () => note('new', 'New version ready. Tap to refresh', refresh);
  const watch = (w) => { if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && reg.active) ready(); }); };
  // The first time the app is opened there's no controller yet, and gaining one isn't an update.
  let had = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (tapped) reload(); else if (had) ready();
    had = true;
  });
  const check = () => {
    if (!reg || document.hidden || !navigator.onLine || Date.now() - checked < EVERY) return;
    checked = Date.now();
    reg.update().catch(() => { /* no signal: next time */ });
  };
  window.addEventListener('load', () => {
    checked = Date.now(); // registering checks for a new version too
    sw.register('sw.js', { updateViaCache: 'none' }).then((r) => {
      reg = r;
      if (r.waiting && r.active) ready();
      watch(r.installing);
      r.addEventListener('updatefound', () => watch(r.installing));
    }).catch(() => { /* works without it */ });
  });
  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
})();
