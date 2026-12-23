// Runs by month, and runs matched by the route name typed in Log a run (kept as `route` on the run).
// Dates are compared as YYYY-MM-DD text, so time zones and clock changes can't move a run into another month.
(function () {
  'use strict';

  const MAX = 40;
  const NEAR = 0.05; // runs within 5% of the same distance are compared
  const BARS = 6;
  const SHOWN = 3;
  const CHIPS = 6;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const pad = (n) => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dayOf = (r) => String(r.date || '').slice(0, 10);
  const shortDay = (d) => Number(d.slice(8)) + '\u00a0' + MON[Number(d.slice(5, 7)) - 1] + (d.slice(0, 4) === today().slice(0, 4) ? '' : ' ' + d.slice(0, 4));
  const longDay = (d) => DOW[new Date(d + 'T00:00:00Z').getUTCDay()] + ' ' + shortDay(d);
  const pace = (s) => { const r = Math.round(s); return Math.floor(r / 60) + ':' + pad(r % 60); };
  const clock = (s) => { const r = Math.round(s); return r >= 3600 ? Math.floor(r / 3600) + ':' + pad(Math.floor((r % 3600) / 60)) + ':' + pad(r % 60) : pace(r); };
  const hours = (s) => { const m = Math.round(s / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm' : m + 'm'; };
  const n1 = (v) => String(Math.round(v * 10) / 10);
  const kmTxt = (v) => String(Math.round(v * 100) / 100);

  // ---------- Route names ----------
  const clean = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim().slice(0, MAX).trim();
  const key = (s) => clean(s).toLowerCase();
  const order = (a, b) => (dayOf(a) !== dayOf(b) ? (dayOf(a) < dayOf(b) ? -1 : 1) : String(a.savedAt || '') < String(b.savedAt || '') ? -1 : String(a.savedAt || '') > String(b.savedAt || '') ? 1 : 0);
  // Every route used, the latest first, spelt as it was on its newest run.
  const names = (rows) => {
    const m = new Map();
    rows.slice().sort(order).reverse().forEach((r) => { const k = key(r.route); if (k && !m.has(k)) m.set(k, clean(r.route)); });
    return [...m.values()];
  };
  const canonical = (rows, s) => { const k = key(s); return (k && names(rows).find((n) => key(n) === k)) || clean(s); };

  // ---------- Months ----------
  const total = (rows) => ({
    km: rows.reduce((s, r) => s + (Number(r.distance_km) || 0), 0),
    runs: rows.length,
    seconds: rows.reduce((s, r) => s + (Number(r.seconds) || 0), 0),
  });
  const monthBack = (ym, n) => { const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 - n; return Math.floor(i / 12) + '-' + pad((i % 12) + 1); };
  const monthName = (ym) => MON[Number(ym.slice(5, 7)) - 1];
  // This month so far, last month to the same day (or its last day if it's shorter), all of last month, and a km total per month.
  const months = (all, now) => {
    const rows = all.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(dayOf(r)) && dayOf(r) <= now);
    const cur = now.slice(0, 7);
    const prev = monthBack(cur, 1);
    const d = Number(now.slice(8));
    const end = new Date(Date.UTC(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)) - 1, 0)).getUTCDate();
    const cut = Math.min(d, end);
    const of = (ym, to) => total(rows.filter((r) => dayOf(r).slice(0, 7) === ym && Number(dayOf(r).slice(8)) <= to));
    const span = (ym, to) => (to === 1 ? '1 ' : '1–' + to + ' ') + monthName(ym);
    const cols = [Object.assign({ label: span(cur, d) }, of(cur, d)), Object.assign({ label: span(prev, cut) }, of(prev, cut))];
    if (cut < end) cols.push(Object.assign({ label: 'All ' + monthName(prev) }, of(prev, 31)));
    const first = rows.reduce((a, r) => (dayOf(r) < a ? dayOf(r) : a), now).slice(0, 7);
    const bars = [];
    for (let i = BARS - 1; i >= 0; i -= 1) { const ym = monthBack(cur, i); if (ym >= first) bars.push({ month: ym, label: monthName(ym), km: of(ym, 31).km }); }
    return { any: rows.length > 0, cols, bars };
  };

  // ---------- Matched runs ----------
  // Compared to the fraction of a second, so two seconds off a 5 km still counts. Shown to the whole second.
  const secs = (r) => { const p = Number(r.seconds) / Number(r.distance_km); return p > 0 && isFinite(p) ? p : Number(r.pace_s_per_km); };
  const near = (a, b) => Math.abs(Number(a) - Number(b)) <= Number(b) * NEAR + 1e-9;
  // Runs with the same route name and about the same distance, two or more, the latest set first.
  const sets = (rows) => {
    const by = new Map();
    rows.filter((r) => key(r.route) && !r.reps && Number(r.distance_km) > 0 && secs(r) > 0).sort(order).forEach((r) => { const k = key(r.route); if (!by.has(k)) by.set(k, []); by.get(k).push(r); });
    const out = [];
    by.forEach((list) => {
      const name = clean(list[list.length - 1].route);
      let left = list;
      while (left.length) {
        const last = left[left.length - 1];
        const runs = left.filter((r) => near(r.distance_km, last.distance_km));
        left = left.filter((r) => !runs.includes(r));
        if (runs.length < 2) continue;
        const best = runs.reduce((a, r) => (secs(r) < secs(a) ? r : a));
        const kms = runs.map((r) => Number(r.distance_km));
        out.push({ name, km: Number(last.distance_km), runs, latest: last, prev: runs[runs.length - 2], best, varied: Math.max(...kms) - Math.min(...kms) > 0.01, quickest: runs.every((r) => r === last || secs(r) > secs(last)) });
      }
    });
    return out.sort((a, b) => order(b.latest, a.latest));
  };
  const versus = (d) => (Math.abs(d) < 0.05 ? 'same pace as ' : Math.abs(d) < 0.5 ? 'just ' + (d < 0 ? 'quicker' : 'slower') + ' than ' : Math.round(Math.abs(d)) + ' s/km ' + (d < 0 ? 'quicker' : 'slower') + ' than ');
  // The line under "Saved" for a run on a known route. id and oldId are left out, so a run is never compared with itself.
  const line = (rows, run, id, oldId, plain) => {
    const k = key(run.route);
    // Runs done in reps have the clock paused, so they aren't compared.
    if (!k || run.reps) return '';
    const same = rows.filter((r) => key(r.route) === k && !r.reps && r.key !== id && r.key !== oldId);
    if (!same.length) return '';
    const name = clean(run.route);
    const like = same.filter((r) => near(r.distance_km, run.distance_km) && secs(r) > 0).sort(order);
    if (!like.length) return '';
    const before = like.filter((r) => order(r, run) < 0);
    if (!before.length) return 'First run on ' + name + ' by date.';
    const p = Number(run.seconds) / Number(run.distance_km);
    const prev = before[before.length - 1];
    return name + ': ' + pace(p) + ' /km, ' + versus(p - secs(prev)) + (dayOf(prev) === dayOf(run) ? 'your earlier run that day' : longDay(dayOf(prev))) + '.' + (!plain && like.every((r) => secs(r) > p) ? ' Quickest yet.' : '');
  };

  window.bcRoutes = { clean, key, names, canonical, months, sets, line: (run, id, oldId, plain) => line(allRuns().rows, run, id, oldId, plain), lineFrom: line, nameFor: (s) => canonical(allRuns().rows, s), bind, mark: () => mark() };

  // ---------- Drawings ----------
  function allRuns() { const R = dash.data('all_runs'); return { st: R.status, rows: R.status === 'ok' && Array.isArray(R.data) ? R.data : [] }; }

  dash.draw('run-months', (el) => {
    const { st, rows } = allRuns();
    el.replaceChildren();
    if (st === 'loading') { el.append(mk('p', 'ft-note', 'Loading…')); return; }
    if (st !== 'ok') { el.append(mk('p', 'ft-note', "Your runs didn't load.")); return; }
    const M = months(rows, today());
    if (!M.any) { el.append(mk('p', 'ft-note', 'No runs yet.')); return; }
    const table = mk('table', 'rt-months');
    const head = mk('tr');
    head.append(mk('td'));
    M.cols.forEach((c) => { const th = mk('th', '', c.label); th.scope = 'col'; head.append(th); });
    const thead = mk('thead'); thead.append(head);
    const body = mk('tbody');
    [['km', (c) => n1(c.km)], ['Runs', (c) => String(c.runs)], ['Time', (c) => hours(c.seconds)]].forEach(([name, f]) => {
      const tr = mk('tr');
      const th = mk('th', '', name); th.scope = 'row';
      tr.append(th);
      M.cols.forEach((c) => tr.append(mk('td', '', f(c))));
      body.append(tr);
    });
    table.append(thead, body);
    el.append(table);
    if (M.bars.length < 2) return;
    const top = Math.max(...M.bars.map((b) => b.km), 1);
    const bars = mk('div', 'rt-bars');
    bars.setAttribute('role', 'img');
    bars.setAttribute('aria-label', 'Kilometres per month: ' + M.bars.map((b) => b.label + ' ' + n1(b.km)).join(', ') + '.');
    M.bars.forEach((b, i) => {
      const col = mk('div', 'rt-bar' + (i === M.bars.length - 1 ? ' rt-now' : ''));
      const fill = mk('i');
      fill.style.height = Math.max(b.km > 0 ? 3 : 1, Math.round(b.km / top * 72)) + 'px';
      col.append(mk('span', 'rt-bar-v', n1(b.km)), fill, mk('span', 'rt-bar-l', b.label));
      bars.append(col);
    });
    el.append(bars);
  });

  const NS = 'http://www.w3.org/2000/svg';
  const spark = (runs) => {
    const v = runs.slice(-8).map(secs);
    const lo = Math.min(...v); const hi = Math.max(...v);
    const range = Math.max(20, hi - lo);
    const mid = (lo + hi) / 2;
    const P = v.map((s, i) => [5 + i * 78 / (v.length - 1), 18 + (s - mid) / range * 26]);
    const svg = document.createElementNS(NS, 'svg');
    const put = (tag, a) => { const n = document.createElementNS(NS, tag); Object.keys(a).forEach((k) => n.setAttribute(k, a[k])); svg.append(n); };
    svg.setAttribute('viewBox', '0 0 88 36');
    svg.setAttribute('class', 'rt-spark');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Pace of the last ' + v.length + ' runs, oldest first: ' + v.map(pace).join(', ') + ' per km.');
    put('polyline', { points: P.map((p) => p.map((x) => x.toFixed(1)).join()).join(' '), class: 'rt-line' });
    P.forEach((p, i) => put('circle', { cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: i === P.length - 1 ? 4 : 2.2, class: 'rt-dot' }));
    return svg;
  };

  let showAll = false;
  dash.draw('run-routes', (el) => {
    const { rows } = allRuns();
    const S = sets(rows);
    el.replaceChildren();
    const title = document.getElementById('run-routes-title');
    if (title && title.hidden !== !S.length) title.hidden = !S.length;
    if (!S.length) return;
    S.slice(0, showAll ? S.length : SHOWN).forEach((s) => {
      const box = mk('div', 'rt-set');
      const h = mk('div', 'rt-head');
      h.append(mk('h4', 'rt-title', s.name + ' · ' + kmTxt(s.km) + '\u00a0km'), mk('span', 'rt-n', s.runs.length + ' runs'));
      const grid = mk('div', 'be-grid');
      const card = (label, r) => {
        const c = mk('div', 'be-card');
        c.append(mk('span', 'ft-label', label), mk('span', 'be-big', clock(Number(r.seconds))), mk('span', 'be-sub', pace(secs(r)) + ' /km · ' + shortDay(dayOf(r)) + (s.varied ? ', ' + kmTxt(r.distance_km) + ' km' : '')));
        return c;
      };
      const t = mk('div', 'be-card');
      t.append(mk('span', 'ft-label', 'Trend'), spark(s.runs));
      grid.append(card('Latest', s.latest), card('Best', s.best), t);
      const d = secs(s.latest) - secs(s.prev);
      const v = versus(d) + shortDay(dayOf(s.prev));
      box.append(h, grid, mk('p', 'rt-vs' + (d <= -0.05 ? ' rt-up' : ''), v.charAt(0).toUpperCase() + v.slice(1) + '.' + (s.quickest ? ' Quickest yet.' : '')));
      el.append(box);
    });
    if (S.length > SHOWN && !showAll) {
      const more = mk('button', 'wl-ghost wl-more', 'Show all routes (' + S.length + ')');
      more.type = 'button';
      more.addEventListener('click', () => { showAll = true; dash.draw('run-routes'); });
      el.append(more);
    }
    const how = mk('details', 'ft-details ft-how');
    how.append(mk('summary', '', 'How this works'), mk('p', '', 'Runs with the same route name are matched when their distances are within 5%. Pace is compared, so a slightly longer run is still fair.'));
    el.append(how);
  });

  // ---------- The route box in Log a run ----------
  let input = null;
  const chipBox = () => document.querySelector('#run-form .rt-chips');
  function mark() {
    const box = chipBox();
    if (!box || !input) return;
    const k = key(input.value);
    box.querySelectorAll('button').forEach((b) => { const on = String(!!k && key(b.dataset.route) === k); if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on); });
  }
  function bind(form) {
    input = form.querySelector('input[name="route"]');
    if (input) input.addEventListener('input', mark);
  }
  dash.draw('route-chips', (box) => {
    const list = names(allRuns().rows).slice(0, CHIPS);
    const sig = JSON.stringify(list);
    if (box.bcSig !== sig) {
      box.bcSig = sig;
      box.replaceChildren(...list.map((n) => {
        const b = mk('button', 'rt-chip', n);
        b.type = 'button';
        b.dataset.route = n;
        b.addEventListener('click', () => { if (!input) return; input.value = key(input.value) === key(n) ? '' : n; input.dispatchEvent(new Event('input', { bubbles: true })); });
        return b;
      }));
    }
    mark();
  });
})();
