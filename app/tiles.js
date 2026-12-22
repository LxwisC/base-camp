// The small charts on the Home buttons, drawn from what's logged. Each one stays empty until there's something to show.
(function () {
  'use strict';

  const DAY = 864e5;
  const rows = (id) => { const x = dash.data(id); return x.status === 'ok' && Array.isArray(x.data) ? x.data : []; };
  const day = (r) => String(r.date || '').slice(0, 10);
  const byDate = (a, b) => (day(a) < day(b) ? -1 : day(a) > day(b) ? 1 : 0);
  const n1 = (v) => Math.round(v * 10) / 10;

  // Puts a chart on a button, only touching the page when it changed. Nothing to draw takes it off.
  const put = (go, w, h, body) => {
    const tile = document.querySelector('.ft-nav .ft-tile[data-go="' + go + '"]');
    if (!tile) return;
    let box = tile.querySelector('.ft-tile-c');
    if (!body) { if (box) box.remove(); return; }
    const html = '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="xMaxYMin meet">' + body + '</svg>';
    if (!box) { box = document.createElement('span'); box.className = 'ft-tile-c'; box.setAttribute('aria-hidden', 'true'); tile.append(box); }
    if (box.bcHtml !== html) { box.bcHtml = html; box.innerHTML = html; }
  };
  const rect = (x, y, w, h, r, o) => '<rect x="' + n1(x) + '" y="' + n1(y) + '" width="' + w + '" height="' + n1(h) + '" rx="' + r + '" fill="#fff" opacity="' + o + '"/>';
  const OFF = 0.24;

  // A ring that fills up. f: 0 to 1.
  const ring = (go, f) => {
    if (f == null || !isFinite(f)) { put(go); return; }
    const v = Math.max(0, Math.min(1, f));
    const c = 2 * Math.PI * 21;
    put(go, 48, 48, '<circle cx="24" cy="24" r="21" fill="none" stroke="#fff" stroke-width="5.5" opacity="' + OFF + '"/>' +
      (v > 0 ? '<circle cx="24" cy="24" r="21" fill="none" stroke="#fff" stroke-width="5.5" stroke-linecap="' + (v < 1 ? 'round' : 'butt') + '" stroke-dasharray="' + n1(c * v) + ' ' + n1(c + 1) + '" transform="rotate(-90 24 24)"/>' : ''));
  };
  // One bar per planned session. list: true (done) or false.
  const pips = (go, list) => put(go, list.length * 13 - 4, 24, list.map((on, i) => rect(i * 13, 0, 9, 24, 3, on ? 0.95 : OFF)).join(''));
  // Weeks of the block: done, this one, still to come.
  const weeks = (go, now, of) => put(go, 74, 23, !(now >= 1) ? '' : Array.from({ length: of }, (x, i) => rect((i % 6) * 13, Math.floor(i / 6) * 13, 9, 9, 2.6, i + 1 < now ? 0.95 : i + 1 === now ? 0.6 : OFF)).join(''));
  // The last 7 weeks, Monday at the top. days: a Set of dates with a lift or run.
  const grid = (go, days, today) => {
    const t = Date.parse(today + 'T00:00:00Z');
    const mon = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
    let s = '';
    for (let c = 0; c < 7; c += 1) for (let r = 0; r < 7; r += 1) {
      const d = mon - (6 - c) * 7 * DAY + r * DAY;
      if (d <= t) s += rect(c * 9, r * 7, 7, 5.2, 1.4, days.has(new Date(d).toISOString().slice(0, 10)) ? 0.95 : OFF);
    }
    put(go, 61, 48, days.size ? s : '');
  };
  // Monday to Sunday, filled on days with a lift or run.
  const dots = (go, list) => put(go, 101, 11, list.map((on, i) => '<circle cx="' + (5.5 + i * 15) + '" cy="5.5" r="5" fill="#fff" opacity="' + (on ? 0.95 : OFF) + '"/>').join(''));
  // A line with its last point marked. pts: [x, y] in any units.
  const line = (go, pts) => {
    if (pts.length < 2) { put(go); return; }
    const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs); const y0 = Math.min(...ys);
    const kx = 80 / ((Math.max(...xs) - x0) || 1); const span = Math.max(...ys) - y0;
    const P = pts.map((p) => [n1(3 + (p[0] - x0) * kx), n1(span ? 38 - (p[1] - y0) / span * 33 : 22)]);
    const d = P.map((p) => p.join(' ')).join('L');
    const e = P[P.length - 1];
    put(go, 88, 44, '<path d="M' + d + 'L' + e[0] + ' 44L' + P[0][0] + ' 44Z" fill="#fff" opacity="0.13"/><path d="M' + d + '" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" opacity="0.85"/><circle cx="' + e[0] + '" cy="' + e[1] + '" r="3.6" fill="#fff"/>');
  };

  // The three that only need the logs. The others are set beside the line of text they go with.
  dash.onData(() => {
    // Last 9 runs, by distance, the latest brightest.
    const km = rows('all_runs').slice().sort(byDate).map((r) => Number(r.distance_km)).filter((k) => k > 0).slice(-9);
    const top = Math.max(...km, 1);
    put('runs', 88, 46, km.map((k, i) => { const h = Math.max(4, k / top * 46); return rect(88 - (km.length - i) * 10 + 3.5, 46 - h, 6.5, h, 2, i === km.length - 1 ? 1 : 0.5); }).join(''));
    // Bodyweight over the last 6 months of readings: monthly estimates, then the 7-day average once weigh-ins start.
    const avg = rows('bw_avg7').map((r) => [Date.parse(day(r)), Number(r.avg7)]);
    const est = rows('bw_history').map((r) => [Date.parse(day(r)), Number(r.bodyweight_kg)]).filter((p) => !avg.length || p[0] < avg[0][0]);
    const bw = est.concat(avg).filter((p) => isFinite(p[0]) && p[1] > 0).sort((a, b) => a[0] - b[0]);
    const last = bw.length ? bw[bw.length - 1][0] : 0;
    line('bodyweight', bw.filter((p) => p[0] >= last - 183 * DAY));
    // Bench, estimated 1-rep max, last 16 sessions.
    line('lifts', rows('lift_best').filter((r) => r.exercise === 'Bench press' && Number(r.e1rm_kg) > 0).sort(byDate).slice(-16).map((r, i) => [i, Number(r.e1rm_kg)]));
  });

  window.bcTiles = { ring, pips, weeks, grid, dots };
})();
