# Base Camp

Lewis's training hub as a phone web app: the 12-week plan, lift and run logging, a calendar, bodyweight, and progress towards visible abs, a 140 kg bench and a sub-4-hour marathon.

It's a static site (no build step) hosted on GitHub Pages. Open it in Safari on an iPhone, tap Share, then **Add to Home Screen**, and it runs full screen and works offline.

## Where the data lives

Nothing personal is in this repository. Everything logged in the app is kept in the phone's own browser storage. The home page has **Back up data** and **Restore from backup**, which save and load a `basecamp-backup-YYYY-MM-DD.json` file holding the lifting history and every logged workout, run and weigh-in.

## Files

- `index.html`: the page (moved over from the original Claude artifact).
- `app/runtime.js`: the small runtime the page runs on: datasets, calculations, drawings, and saving to browser storage.
- `app/data-panel.js`: backup and restore.
- `app/theme.css`: colours, fonts and spacing, light and dark.
- `sw.js`: offline support. Bump `VERSION` in it whenever a file changes.
- `vendor/d3.min.js`: d3 v7 for the charts (ISC licence, see `vendor/d3-LICENSE`).
