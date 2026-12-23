# Base Camp

Lewis's training hub as a phone web app: the 12-week plan, lift and run logging, a calendar, bodyweight, and progress towards visible abs, a 140 kg bench and a sub-4-hour marathon.

It's a static site (no build step) hosted on GitHub Pages. Open it in Safari on an iPhone, tap Share, then **Add to Home Screen**, and it runs full screen and works offline.

## Where the data lives

Nothing personal is in this repository. Everything logged in the app is kept in the phone's own browser storage. The home page has **Back up data** and **Restore from backup**, which save and load a `basecamp-backup-YYYY-MM-DD.json` file holding the lifting history and every logged workout, run and weigh-in.

## Sync

With `app/config.js` filled in (Supabase project URL and anon key), the home page gets a **Sync** panel: sign in with email and password, and every change is sent to Supabase in the background and pulled onto other devices. Changes made offline wait and go up when back online. `supabase/schema.sql` creates the one `docs` table, with row-level security so each account only sees its own rows.

## Files

- `index.html`: the page (moved over from the original Claude artifact).
- `app/runtime.js`: the small runtime the page runs on: datasets, calculations, drawings, and saving to browser storage.
- `app/data-panel.js`: backup and restore.
- `app/sync.js`, `app/config.js`: sync to Supabase.
- `supabase/schema.sql`: database setup for sync.
- `app/theme.css`: colours, fonts and spacing, light and dark. `app/theme.js` picks which one: the Auto / Light / Dark choice in Settings (the ⋯ menu), kept on each device. Dark rules use `[data-theme="dark"]`, not a media query. `app/polish.css`, `app/layout.css` and `app/clean.css` load after it, in that order, and hold the later visual passes.
- `app/effort.js`: how hard a workout or run felt, 1 to 10. `app/fitness.js`: the Fitness and freshness page, built from those scores.
- `app/routes.js`: monthly running totals and runs matched by route name.
- `app/reps.js`: reps in a tempo or interval run, and their pace. Runs with reps are left out of best efforts and matched routes, because the clock is paused between reps.
- `app/exercise.js`: a page for each exercise, with its pinned note.
- `app/trail.js`: the climbing trail on Goals.
- `sw.js`: opens the app from the copy saved on the phone, online or off. **Bump `VERSION` in it whenever a file changes**, or phones won't get the change. `app/update.js` checks for a new version and shows the "Tap to refresh" bar.
- `vendor/d3.min.js`: d3 v7 for the charts (ISC licence, see `vendor/d3-LICENSE`).
- `vendor/supabase.js`: supabase-js 2.120.1 (MIT licence, see `vendor/supabase-LICENSE`).
