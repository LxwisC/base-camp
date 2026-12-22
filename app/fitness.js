// Fitness and freshness: one load number per session (how hard it felt × minutes), and two running averages of it.
// Fitness is the slow average (about 6 weeks), fatigue the quick one (about 1 week). Freshness is the gap between them.
(function () {
  'use strict';

  const DAY = 864e5;
  const SLOW = Math.exp(-1 / 42);
  const FAST = Math.exp(-1 / 7);
  const WARM = 42; // days of history before the averages mean anything
  // How hard a session usually is, until there are enough taps to know.
  const TYPICAL = { lift: 7, Easy: 3, Quality: 8, Long: 6, Other: 5 };
  const LEARN = 3; // how many taps the typical score is worth, so his own scores take over gradually
  const FRESH = 5; // % that fatigue has to be below fitness to be called fresh

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const ms = (d) => Date.parse(d + 'T00:00:00Z');
  const str = (t) => new Date(t).toISOString().slice(0, 10);
  const mondayOf = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  const arr = (v) => (Array.isArray(v) ? v : []);
  const listOf = (v) => { if (typeof v === 'string') { try { return arr(JSON.parse(v)); } catch (e) { return []; } } return arr(v); };
  // A real calendar day that isn't in the future, or ''.
  const dayOf = (v, today) => { const d = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(ms(d)) && str(ms(d)) === d && d <= today ? d : ''; };
  const effortOf = (doc) => {
    if (window.bcEffort && window.bcEffort.of) return window.bcEffort.of(doc) || null;
    const n = doc && doc.effort;
    return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
  };

  // Every session as { date, kind, side: 'lift' | 'run', min, effort }. effort is null when it wasn't tapped.
  const sessions = (lifts, workouts, runs, runLog, today) => {
    const out = [];
    const lift = (date, sets, effort) => { if (sets > 0) out.push({ date, kind: 'lift', side: 'lift', min: Math.min(90, 10 + 4 * sets), effort }); };
    const groups = new Map();
    arr(lifts).forEach((r) => {
      const d = dayOf(r && r.date, today);
      if (!d || !(Number(r.reps) > 0)) return;
      const k = d + '|' + String(r.session || '');
      groups.set(k, (groups.get(k) || 0) + 1);
    });
    groups.forEach((n, k) => lift(k.slice(0, 10), n, null));
    arr(workouts).forEach((w) => {
      const d = dayOf(w && w.date, today);
      // Today's workout counts once it's finished.
      if (!d || (w.partial === true && d === today)) return;
      const n = listOf(w.exercises).reduce((s, e) => s + arr(e && e.sets).filter((q) => q && Number(q.reps) > 0).length, 0);
      lift(d, n, effortOf(w));
    });
    const run = (date, kind, min, effort) => { if (min > 0 && isFinite(min)) out.push({ date, kind, side: 'run', min, effort }); };
    arr(runs).forEach((r) => {
      const d = dayOf(r && r.date, today);
      const km = Number(r && r.distance_km);
      if (d) run(d, km >= 10 ? 'Long' : 'Other', km * Number(r.pace_s_per_km) / 60, null);
    });
    arr(runLog).forEach((r) => {
      const d = dayOf(r && r.date, today);
      if (d) run(d, ['Easy', 'Quality', 'Long'].includes(r.type) ? r.type : 'Other', Number(r.seconds) / 60, effortOf(r));
    });
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  };

  const typicals = (list) => {
    const out = Object.assign({}, TYPICAL);
    Object.keys(out).forEach((k) => {
      const s = list.filter((x) => x.kind === k && x.effort).map((x) => x.effort);
      if (!s.length) return;
      const v = s.slice(-20);
      out[k] = (TYPICAL[k] * LEARN + v.reduce((a, b) => a + b, 0)) / (LEARN + v.length);
    });
    return out;
  };
  const loadOf = (s, typical) => (s.effort || typical[s.kind]) * s.min / 10;

  // Every day from the first session to today, with the averages as they stood at the end of it.
  const model = (list, today) => {
    const typical = typicals(list);
    if (!list.length) return { days: [], typical, first: '' };
    const by = new Map();
    list.forEach((s) => by.set(s.date, (by.get(s.date) || 0) + loadOf(s, typical)));
    const t0 = ms(list[0].date);
    const days = [];
    let a = 0; let b = 0;
    for (let t = t0, n = 1; t <= ms(today); t += DAY, n += 1) {
      const date = str(t);
      const load = by.get(date) || 0;
      a = a * SLOW + load * (1 - SLOW);
      b = b * FAST + load * (1 - FAST);
      days.push({ date, load, fit: a / (1 - Math.pow(SLOW, n)), fat: b / (1 - Math.pow(FAST, n)), shown: n > WARM });
    }
    return { days, typical, first: list[0].date };
  };

  // Where things stand going into today. light: a planned lighter week.
  const verdict = (m, list, today, light) => {
    const D = m.days;
    if (!D.length) return { word: '', line: "Shows once you've logged training", trendPct: null };
    const y = D.length - 2; // yesterday: today's session doesn't change how fresh you are for it
    if (y < 0 || !D[y].shown) return { word: '', line: 'Shows after 6 weeks of training', trendPct: null };
    const { fit, fat } = D[y];
    const was = y >= 28 && D[y - 28].shown ? D[y - 28].fit : null;
    const trendPct = was >= 1 ? (fit / was - 1) * 100 : null;
    if (fit < 1) return { word: '', line: 'No recent training to go on', trendPct: null, fit, fat };
    const P = (i) => (i >= 0 && D[i].fit >= 1 ? 100 * (D[i].fit - D[i].fat) / D[i].fit : 0);
    const p = P(y);
    const sum = (end) => { let s = 0; for (let i = Math.max(0, end - 6); i <= end; i += 1) s += D[i].load; return s; };
    // Five or more days off that ended in the last three weeks.
    let gap = false; let idle = 0;
    for (let i = Math.max(0, y - 60); i <= y; i += 1) { if (D[i].load > 0) { if (idle >= 5 && y - i < 21) gap = true; idle = 0; } else idle += 1; }
    let best = 0;
    for (let e = y - 56; e <= y - 7; e += 1) if (e >= 0) best = Math.max(best, sum(e));
    const from = D[Math.max(0, y - 6)].date;
    const rated = list.filter((s) => s.effort && s.date >= from && s.date <= D[y].date);
    const ratedLoad = rated.reduce((s, x) => s + loadOf(x, m.typical), 0);
    const week = sum(y);
    const off = Math.round((ms(today) - ms(list[list.length - 1].date)) / DAY);
    const out = (word, line) => ({ word, line, trendPct, fit, fat, off });
    if ([0, 1, 2].every((k) => P(y - k) <= -50) && week >= 1.25 * best && rated.length >= 3 && ratedLoad >= week / 2 && !gap && !light) {
      return out('Back off', "Much more than you're used to. Take the next session or two easier.");
    }
    if (p >= FRESH) {
      return out('Fresh', off >= 5 ? "You're well rested after a break." : "You're rested. Good time for a hard session.");
    }
    if (p <= -40 && P(y - 1) <= -40) {
      return out('Tired', "You're carrying more tiredness than usual." + (light ? ' This week is already lighter.' : gap ? ' Normal when you start back after time off.' : ''));
    }
    return out('Steady', "Normal tiredness for the training you're doing.");
  };

  // Load per week, Monday to Sunday, split into lifts and runs. Weeks with nothing are there too.
  const weeks = (m, list, today) => {
    if (!list.length) return [];
    const out = [];
    const by = new Map();
    for (let t = mondayOf(ms(list[0].date)); t <= ms(today); t += 7 * DAY) { const w = { monday: str(t), lift: 0, run: 0, scored: 0, count: 0 }; out.push(w); by.set(w.monday, w); }
    list.forEach((s) => {
      const w = by.get(str(mondayOf(ms(s.date))));
      if (!w) return;
      w[s.side] += loadOf(s, m.typical);
      w.count += 1;
      if (s.effort) w.scored += 1;
    });
    return out;
  };

  window.bcFitness = { sessions, model, verdict, weeks };

  // ---------- On the page ----------
  // Worked out once for each change to the logs, and again when the day changes.
  let memo = null;
  const state = () => {
    const today = todayStr();
    const src = ['lifts', 'workouts', 'runs', 'run_log'].map((id) => { const x = dash.data(id); return x.status === 'ok' ? x.data : null; });
    if (memo && memo.today === today && src.every((x, i) => x === memo.src[i])) return memo;
    const list = sessions(src[0], src[1], src[2], src[3], today);
    const m = model(list, today);
    const light = !!(window.bcPlan && window.bcPlan.light && window.bcPlan.light(today));
    memo = { today, src, list, m, v: verdict(m, list, today, light), w: weeks(m, list, today) };
    return memo;
  };

  const trend = (pct) => (pct == null ? '' : pct >= 5 ? 'up ' + Math.round(pct) + '%' : pct <= -5 ? 'down ' + Math.round(-pct) + '%' : 'level');
  const setTxt = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const hide = (n, v) => { if (n && n.hidden !== v) n.hidden = v; };
  const short = d3.utcFormat('%-d %b');
  const long = d3.utcFormat('%-d %b %Y');
  const mon = d3.utcFormat("%b '%y");

  dash.draw('fitness-row', (el) => {
    const { v } = state();
    if (!el.firstChild) el.append(mk('span', 'fit-row-t', 'Fitness and freshness'), mk('span', 'fit-row-s'));
    const t = v.off >= 5 ? '' : trend(v.trendPct);
    setTxt(el.lastChild, v.word ? v.word + (t ? ' · fitness ' + t : '') : v.line);
  });

  dash.draw('fitness-now', (el) => {
    const { v, m, list } = state();
    const D = m.days;
    const ready = D.length > 1 && D[D.length - 2].shown;
    hide(document.getElementById('fit-lines'), !ready);
    hide(document.getElementById('fit-bars'), !list.length);
    hide(document.getElementById('fit-range-box'), !list.length);
    const t = trend(v.trendPct);
    el.replaceChildren();
    if (v.word) el.append(mk('p', 'fit-word', v.word));
    el.append(mk('p', 'fit-line', v.line + (v.word ? '' : '.')));
    if (v.word) el.append(mk('p', 'fit-nums', 'Fitness ' + Math.round(v.fit) + (t ? ', ' + t + (t === 'level' ? ' over' : ' in') + ' 4 weeks' : '') + ' · Fatigue ' + Math.round(v.fat)));
    const r = list.find((s) => s.side === 'run');
    const since = document.getElementById('fit-since');
    if (since) setTxt(since, (r ? 'Runs are counted from ' + long(new Date(ms(r.date))) + '. ' : '') + "Walks and anything you don't log aren't counted.");
  });

  let range = '91';
  const startOf = (firstT, endT) => (range === 'all' ? firstT : Math.max(firstT, endT - Number(range) * DAY));
  const fmtX = (a, b) => (b - a > 300 * DAY ? mon : short);

  dash.draw('fitness-chart', (el) => {
    const { m } = state();
    el.replaceChildren();
    const all = m.days.slice(0, -1).filter((d) => d.shown).map((d) => ({ t: ms(d.date), fit: d.fit, fat: d.fat }));
    if (!all.length || !window.bcChart) return;
    const endT = all[all.length - 1].t;
    const pts = all.filter((d) => d.t >= startOf(all[0].t, endT));
    const startT = pts[0].t;
    const last = pts[pts.length - 1];
    const f = window.bcChart.frame(el, {
      height: () => 230,
      top: 20,
      yDomain: [0, d3.max(pts, (d) => Math.max(d.fit, d.fat)) * 1.08],
      yFmt: String,
      xDomain: [startT, Math.max(endT, startT + DAY)],
      xFmt: fmtX(startT, endT),
      label: 'Fitness and fatigue from ' + long(new Date(startT)) + ' to ' + long(new Date(endT)) + '. Fitness ended at ' + Math.round(last.fit) + ', fatigue at ' + Math.round(last.fat) + '.',
    });
    const line = (k) => d3.line().x((d) => f.x(d.t)).y((d) => f.y(d[k]))(pts);
    f.plot.append('path').attr('d', line('fat')).attr('fill', 'none').style('stroke', 'var(--accent-2)').attr('stroke-width', endT - startT > 300 * DAY ? 1 : 1.5).attr('stroke-dasharray', endT - startT > 300 * DAY ? null : '4 3');
    f.plot.append('path').attr('d', line('fit')).attr('fill', 'none').style('stroke', 'var(--accent)').attr('stroke-width', 2.5).attr('stroke-linejoin', 'round');
    f.svg.append('circle').attr('cx', f.x(last.t)).attr('cy', f.y(last.fit)).attr('r', 3.5).style('fill', 'var(--accent)');
    // The label sits on the side of the fitness line the fatigue line isn't.
    window.bcChart.valueLabel(f, f.x(last.t), f.y(last.fit) + (last.fat > last.fit ? 20 : -10), String(Math.round(last.fit)));
    window.bcChart.attachTip(el, f, pts.map((d) => ({ px: f.x(d.t), py: f.y(d.fit), lines: [[long(new Date(d.t)), 'ft-tip-head'], ['Fitness ' + Math.round(d.fit), ''], ['Fatigue ' + Math.round(d.fat), '']] })));
  });

  dash.draw('fitness-weeks', (el) => {
    const { w, today } = state();
    el.replaceChildren();
    if (!w.length || !window.bcChart) return;
    const all = w.map((x) => Object.assign({ t: ms(x.monday), total: x.lift + x.run }, x));
    const nowT = all[all.length - 1].t;
    const pts = all.filter((x) => x.t + 7 * DAY > startOf(all[0].t, ms(today)));
    const x0 = pts[0].t;
    const f = window.bcChart.frame(el, {
      height: () => 200,
      top: 14,
      yDomain: [0, Math.max(10, d3.max(pts, (x) => x.total) * 1.05)],
      yTicks: 4,
      yFmt: String,
      xDomain: [x0, nowT + 7 * DAY],
      xFmt: fmtX(x0, nowT),
      label: 'Training load for each week from ' + long(new Date(x0)) + ', split into lifts and runs. This week so far: ' + Math.round(pts[pts.length - 1].total) + '.',
    });
    const full = f.x(x0 + 7 * DAY) - f.x(x0);
    const bw = Math.max(1.5, Math.min(26, full * 0.72));
    const left = (x) => f.x(x.t) + (full - bw) / 2;
    const g = f.plot.append('g').selectAll('g').data(pts).join('g').attr('opacity', (x) => (x.t === nowT ? 0.55 : 1));
    const rx = Math.min(2, bw / 3);
    g.append('rect').attr('x', left).attr('width', bw).attr('rx', rx).attr('y', (x) => f.y(x.lift)).attr('height', (x) => f.y(0) - f.y(x.lift)).style('fill', 'var(--c-lift)');
    g.filter((x) => x.run > 0).append('rect').attr('x', left).attr('width', bw).attr('rx', rx)
      .attr('y', (x) => f.y(x.total)).attr('height', (x) => Math.max(1, f.y(x.lift) - f.y(x.total) - (x.lift > 0 ? 1 : 0))).style('fill', 'var(--c-run)');
    window.bcChart.attachTip(el, f, pts.map((x) => ({
      px: left(x) + bw / 2, py: f.y(x.total),
      lines: [[x.t === nowT ? 'This week so far' : short(new Date(x.t)) + ' to ' + long(new Date(x.t + 6 * DAY)), 'ft-tip-head'], ['Load ' + Math.round(x.total), ''],
        ['Lifts ' + Math.round(x.lift) + ', runs ' + Math.round(x.run), '']].concat(x.count ? [[x.scored + ' of ' + x.count + ' scored', 'ft-tip-sub']] : []),
    })));
  });

  document.querySelectorAll('#fit-range').forEach((sel) => sel.addEventListener('change', () => { range = sel.value; dash.draw('fitness-chart'); dash.draw('fitness-weeks'); }));
})();
