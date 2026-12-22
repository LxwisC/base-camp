// Light or dark. "Auto" follows the phone. Loaded in the head, before the styles, so the page never flashes the wrong colours.
// The styles read data-theme on <html>, which is always "light" or "dark". The choice is kept on this device and isn't synced.
(function () {
  'use strict';
  const KEY = 'bc.theme';
  const BAR = { light: '#f1ebdd', dark: '#1b1814' }; // same as --color-bg in theme.css
  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch (e) { return 'auto'; } };
  let choice = read();

  const apply = () => {
    const now = choice === 'auto' ? (system.matches ? 'dark' : 'light') : choice;
    root.setAttribute('data-theme', now);
    const bar = document.querySelector('meta[name="theme-color"]');
    if (bar) bar.setAttribute('content', BAR[now]);
    document.querySelectorAll('input[name="bc-theme"]').forEach((i) => { i.checked = i.value === choice; });
  };
  apply();
  system.addEventListener('change', apply);
  // Changed in another tab.
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { choice = read(); apply(); } });

  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.querySelectorAll('input[name="bc-theme"]').forEach((i) => i.addEventListener('change', () => {
      choice = i.value;
      try { if (choice === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, choice); } catch (e) { /* lasts until the app closes */ }
      apply();
    }));
  });
})();
