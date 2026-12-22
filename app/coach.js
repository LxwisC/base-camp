// Base Camp coach: the smart calorie target and the weekly check-in.
//
// Smart target: every Monday it compares what you ate (food log) with how your weight moved (weigh-ins)
// over the last 3 weeks to estimate your real maintenance, then sets the week's base target so the cut
// stays on pace. Run days still get the per-km bonus on top, so maintenance is worked out net of it.
// The estimate starts from your own target (the plan's 2,500 kcal) and only moves once there's enough
// data, at most 150 kcal a week. It's recalculated from your logs each time, so there's nothing extra
// to save or sync. Method: weight trend and slope from weigh-ins, intake from fully logged days, a
// simple Kalman update against the previous estimate (like MacroFactor / the Hacker's Diet trend).
//
// Weekly check-in: a Monday-to-Sunday summary of weight, food, lifting and running, with up to three
// suggestions from fixed rules. It opens on Sunday evening and stays browsable week by week.
(function () {
  'use strict';
  if (!window.dash) return;

  // ---------- Constants ----------
  const RHO = 7000; // kcal per kg of weight lost (lower than 7,700 because you're fairly lean; Hall 2008)
  const PRIOR_SD = 300; // how unsure the starting guess at maintenance is (kcal)
  const PROC_SD = 50; // how much real maintenance can drift in a week (kcal)
  const LOG_SD = 100; // food logging error (kcal a day)
  const STEP = 150; // most the target or maintenance can move in one week (kcal)
  const WIN = 21; // days looked at each Monday (28 if there are few weigh-ins)
  const WIN_LONG = 28;
  const MIN_DAYS = 12; // fully logged food days needed in the window
  const MIN_WEIGH = 8; // weigh-ins needed in the window...
  const MIN_SPAN = 14; // ...spread over at least this many days
  const FULL_DAY = 0.65; // a day counts as fully logged at 65% of its target or more
  const FLOOR = 2000; // never set the base below this
  const BENCH_GOAL = 140;
  // Lifts the strength trend looks at: the heavy compound ones, not accessories (too noisy).
  const MAIN_LIFTS = ['Bench press', 'Paused bench press', 'Incline dumbbell press', 'Machine shoulder press', 'Lat pulldown', 'Pull ups', 'High T-bar row', 'Machine row', 'Seated cable row', 'Leg press', 'Squat', 'Romanian deadlift'];
  const RATES = [[0, 'Maintain'], [0.25, 'Lose 0.25% a week'], [0.5, 'Lose 0.5% a week (the plan)'], [0.75, 'Lose 0.75% a week'], [1, 'Lose 1% a week']];

  // ---------- Small helpers ----------
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (text, cls, fn) => { const b = mk('button', cls || 'ft-btn', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; };
  const pad2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const parse = (ds) => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayStr = () => ymd(new Date());
  const addDays = (ds, n) => { const d = parse(ds); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
  const daysBetween = (a, b) => Math.round((Date.UTC(...b.split('-').map((v, i) => (i === 1 ? v - 1 : +v))) - Date.UTC(...a.split('-').map((v, i) => (i === 1 ? v - 1 : +v)))) / 864e5);
  const mondayOf = (ds) => addDays(ds, -((parse(ds).getDay() + 6) % 7));
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
  const short = (ds) => parse(ds).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const weekLabel = (m) => { const e = addDays(m, 6); const a = parse(m); const b = parse(e); return a.getMonth() === b.getMonth() ? a.getDate() + '–' + short(e) : short(m) + ' – ' + short(e); };
  const fmtInt = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString('en-GB'));
  const fmt1 = (v) => (v == null || !isFinite(v) ? '—' : (Math.round(v * 10) / 10).toFixed(1));
  const fmtKm = (v) => (v == null || !isFinite(v) ? '—' : String(Math.round(v * 10) / 10));
  const signed = (v, f) => { const t = f(Math.abs(v)); const zero = !Number(String(t).replace(/,/g, '')); return (zero ? '±' : v > 0 ? '+' : '−') + t; };
  const round10 = (v) => Math.round(v / 10) * 10;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rows = (id) => { try { const r = window.dash.data(id); return r && r.status === 'ok' && Array.isArray(r.data) ? r.data : []; } catch (e) { return []; } };
  const loading = (id) => { try { const r = window.dash.data(id); return !r || r.status === 'loading'; } catch (e) { return true; } };

  // Food settings live in nutrition/settings (written by the food page). smart and rate are new.
  const numOr = (v, d) => (v != null && v !== '' && isFinite(Number(v)) ? Number(v) : d);
  const clean = (s) => ({
    kcal: numOr(s.kcal, 2500) || 2500,
    protein: numOr(s.protein, 170) || 170,
    perKm: numOr(s.perKm, 70),
    runBonus: s.runBonus !== false,
    smart: s.smart !== false,
    rate: clamp(numOr(s.rate, 0.5), 0, 1),
  });
  const rawSettings = () => rows('nutrition').find((r) => r.id === 'settings') || {};
  const settings = () => clean(rawSettings());
  // The food page keeps a history of target changes (hist: [{from, kcal, rate, perKm, runBonus}]), so
  // changing the pace or starting calories only affects weeks from then on, not the past.
  const settingsAt = (ds) => {
    const raw = rawSettings();
    const h = Array.isArray(raw.hist) ? raw.hist.filter((x) => x && isDate(String(x.from))).sort((a, b) => (a.from < b.from ? -1 : 1)) : [];
    if (!h.length) return clean(raw);
    let pick = h[0];
    h.forEach((x) => { if (x.from <= ds) pick = x; });
    return clean(Object.assign({}, raw, pick));
  };

  // ---------- Data ----------
  const gather = () => {
    const weigh = new Map();
    rows('weighins').forEach((w) => { const d = String(w.date || w.id || '').slice(0, 10); const kg = Number(w.kg); if (isDate(d) && kg > 30 && kg < 300) weigh.set(d, kg); });
    const food = new Map();
    rows('food_log').forEach((e) => {
      const d = String(e.date || '').slice(0, 10);
      if (!isDate(d)) return;
      const n = e.n || {};
      const f = food.get(d) || { kcal: 0, protein: 0, count: 0 };
      f.kcal += Number(n.kcal) || 0; f.protein += Number(n.protein) || 0; f.count += 1;
      food.set(d, f);
    });
    const km = new Map();
    const runs = [];
    rows('all_runs').forEach((r) => { const d = String(r.date || '').slice(0, 10); const k = Number(r.distance_km); if (isDate(d) && k > 0) { km.set(d, (km.get(d) || 0) + k); runs.push({ date: d, km: k, type: String(r.type || '') }); } });
    return { weigh, food, km, runs };
  };

  // Hacker's Diet style trend: an exponentially smoothed average (10% a day), allowing for gaps.
  // A weigh-in more than 2 kg off the trend is capped, so one odd reading can't swing things.
  const trendOf = (weigh) => {
    const dates = [...weigh.keys()].sort();
    const pts = [];
    // Start from the median of the first few weigh-ins, so one odd first reading can't skew the trend.
    const first = dates.slice(0, 5).map((d) => weigh.get(d)).sort((a, b) => a - b);
    let t = first.length ? first[Math.floor((first.length - 1) / 2)] : null;
    let prev = null;
    dates.forEach((d) => {
      const raw = weigh.get(d);
      const gap = prev ? Math.max(1, daysBetween(prev, d)) : 1;
      const band = 2 + 0.15 * (prev ? gap : 0); // allow more change after a gap
      const kg = clamp(raw, t - band, t + band);
      t += (1 - Math.pow(0.9, gap)) * (kg - t);
      pts.push({ date: d, kg: raw, trend: t });
      prev = d;
    });
    const at = (ds) => { let v = null; for (const p of pts) { if (p.date > ds) break; v = p.trend; } return v; };
    return { pts, at };
  };

  // Least-squares slope of weight against time (kg a day) and its standard error.
  // Robust: fit, drop readings far off the line (3 × the median miss, at least 1.5 kg), fit again.
  const slopeOf = (all) => {
    const f = fitLine(all);
    if (!f) return null;
    const res = all.map((p) => Math.abs(p.kg - f.at(p.date)));
    const mad = res.slice().sort((a, b) => a - b)[Math.floor(res.length / 2)];
    const keep = all.filter((p, i) => res[i] <= Math.max(1.5, 3 * mad * 1.4826));
    return keep.length >= 3 && keep.length < all.length ? fitLine(keep) : f;
  };
  const fitLine = (pts) => {
    const n = pts.length;
    if (n < 3) return null;
    const x0 = pts[0].date;
    const xs = pts.map((p) => daysBetween(x0, p.date));
    const ys = pts.map((p) => p.kg);
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let sxx = 0; let sxy = 0;
    xs.forEach((x, i) => { sxx += (x - mx) * (x - mx); sxy += (x - mx) * (ys[i] - my); });
    if (!(sxx > 0)) return null;
    const b = sxy / sxx;
    let rss = 0;
    xs.forEach((x, i) => { const r = ys[i] - (my + b * (x - mx)); rss += r * r; });
    const se = Math.sqrt(rss / Math.max(1, n - 2) / sxx);
    return { b, se, at: (d) => my + b * (daysBetween(x0, d) - mx) };
  };

  const bonusFor = (s, km) => (s.runBonus && km > 0 ? round10(km * s.perKm) : 0);

  // What the window ending the day before `end` says about maintenance.
  const observe = (g, tr, s, end, base) => {
    let win = WIN;
    let w = tr.pts.filter((p) => p.date >= addDays(end, -win) && p.date < end);
    if (w.length < 12) { win = WIN_LONG; w = tr.pts.filter((p) => p.date >= addDays(end, -win) && p.date < end); }
    let valid = 0; let net = 0;
    for (let i = 1; i <= win; i += 1) {
      const d = addDays(end, -i);
      const f = g.food.get(d);
      const km = g.km.get(d) || 0;
      // Measured against the plan's starting calories (no run bonus), so eating under a learned target or a long-run day doesn't stop days counting.
      if (f && f.kcal >= FULL_DAY * Math.min(base || s.kcal, s.kcal)) { valid += 1; net += f.kcal - (s.runBonus ? km * s.perKm : 0); }
    }
    const span = w.length ? daysBetween(w[0].date, w[w.length - 1].date) : 0;
    const need = { days: Math.max(0, MIN_DAYS - valid), weigh: Math.max(0, MIN_WEIGH - w.length), span: Math.max(0, MIN_SPAN - span) };
    const ok = !need.days && !need.weigh && !need.span;
    const sl = ok ? slopeOf(w) : null;
    if (!sl) return { ok: false, valid, weighins: w.length, need, win };
    const intake = net / valid;
    const tdee = intake - sl.b * RHO;
    // Windows overlap (3 weeks looked at each week), so each one counts for less: variance × 3.
    const sd = Math.sqrt(3 * (Math.pow(RHO * sl.se, 2) + LOG_SD * LOG_SD));
    return { ok: true, valid, weighins: w.length, need, win, intake, slope: sl.b, tdee, sd };
  };

  // ---------- Smart target model ----------
  // One record per Monday from the first week with food logged: the maintenance estimate and the base
  // target for that week. Recomputed from the logs whenever they change.
  let cache = { key: '', model: null };
  // Working out the key reads every food entry, and the page asks for it many times per redraw. The runtime hands
  // back the same lists until something is saved, so the last key is reused while the lists and the day are the same.
  let sigOf = null;
  const signature = () => {
    const now = [todayStr(), rows('food_log'), rows('weighins'), rows('all_runs'), rows('nutrition')];
    if (!sigOf || now.some((v, i) => v !== sigOf.now[i])) sigOf = { now, key: signatureFull() };
    return sigOf.key;
  };
  const signatureFull = () => {
    let h = 7;
    const mix = (str) => { for (let i = 0; i < str.length; i += 1) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0; };
    rows('food_log').forEach((e) => mix(String(e.date) + ':' + (e.n && e.n.kcal) + ':' + (e.n && e.n.protein) + ';'));
    rows('weighins').forEach((x) => mix(String(x.date) + ':' + x.kg + ';'));
    rows('all_runs').forEach((x) => mix(String(x.date) + ':' + x.distance_km + ';'));
    return [todayStr(), JSON.stringify(rawSettings()), rows('food_log').length, rows('weighins').length, rows('all_runs').length, h].join('|');
  };
  const model = () => {
    const s = settings();
    const key = signature();
    if (cache.key === key && cache.model) return cache.model;
    const g = gather();
    const tr = trendOf(g.weigh);
    const foodDays = [...g.food.keys()].sort();
    const weeks = [];
    const today = todayStr();
    if (foodDays.length) {
      const startW = (tr.at(foodDays[0]) || (tr.pts[0] && tr.pts[0].trend)) || 86.5;
      const s0 = settingsAt(foodDays[0]);
      let maint = s0.kcal + s0.rate / 100 * startW * RHO / 7;
      let sd = PRIOR_SD;
      let base = s0.kcal;
      let learned = false;
      for (let m = addDays(mondayOf(foodDays[0]), 7); m <= mondayOf(today); m = addDays(m, 7)) {
        const sw = settingsAt(addDays(m, -1));
        if (!learned) { base = sw.kcal; maint = sw.kcal + sw.rate / 100 * (tr.at(addDays(m, -1)) || startW) * RHO / 7; }
        const o = observe(g, tr, sw, m, base);
        const prevMaint = maint;
        const prevBase = base;
        let why = '';
        if (o.ok) {
          const sdP = Math.sqrt(sd * sd + PROC_SD * PROC_SD);
          const K = sdP * sdP / (sdP * sdP + o.sd * o.sd);
          maint = clamp(maint + K * (o.tdee - maint), prevMaint - STEP, prevMaint + STEP);
          sd = Math.sqrt((1 - K) * sdP * sdP);
          learned = true;
        }
        const tw = tr.at(addDays(m, -1)) || startW;
        if (learned) {
          const deficit = sw.rate / 100 * tw * RHO / 7;
          const want = Math.max(maint - deficit, FLOOR, maint - 750, maint * 0.75);
          base = round10(clamp(want, prevBase - STEP, prevBase + STEP));
          const lossPct = o.ok ? -o.slope * 7 / tw * 100 : null;
          if (base !== prevBase) why = (o.ok ? (lossPct >= 0 ? 'Lost ' + fmt1(lossPct) + '% a week' : 'Gained ' + fmt1(-lossPct) + '% a week') + ' over ' + o.win + ' days on about ' + fmtInt(o.intake) + ' kcal, so ' : 'Not enough new data this week, so it eases ') + (base > prevBase ? 'up ' : 'down ') + Math.abs(base - prevBase) + ' kcal' + (o.ok ? '.' : ' towards its last estimate.');
        }
        weeks.push({ monday: m, maint, sd, base, prevBase, obs: o, learned, why, trend: tw });
      }
    }
    // How close the next check-in is to having enough data, counting up to today.
    const lastRec = weeks.length ? weeks[weeks.length - 1] : null;
    const nextObs = observe(g, tr, s, addDays(today, 1), lastRec && lastRec.learned ? lastRec.base : s.kcal);
    const mdl = { s, g, tr, weeks, nextObs };
    cache = { key, model: mdl };
    return mdl;
  };
  const weekRec = (ds) => { const m = model(); let r = null; for (const w of m.weeks) { if (w.monday > ds) break; r = w; } return r; };
  // Base target for a day (before the run bonus), or null when the smart target is off.
  const baseFor = (ds) => { const m = model(); if (!m.s.smart) return null; const r = weekRec(ds); return r && r.learned ? r.base : settingsAt(ds).kcal; };
  const confidence = (sd) => (sd < 100 ? 'High' : sd < 200 ? 'Medium' : 'Low');
  const needText = (o) => {
    const p = [];
    if (o.need.days) p.push(o.need.days + ' more fully logged food day' + (o.need.days === 1 ? '' : 's'));
    if (o.need.weigh) p.push(o.need.weigh + ' more weigh-in' + (o.need.weigh === 1 ? '' : 's'));
    if (!p.length && o.need.span) p.push('weigh-ins spread over ' + o.need.span + ' more day' + (o.need.span === 1 ? '' : 's'));
    return p.join(' and ');
  };
  // A short summary for the food page's Targets screen.
  const status = () => {
    const m = model();
    const t = todayStr();
    const r = weekRec(t);
    const learned = r && r.learned;
    return {
      smart: m.s.smart,
      base: baseFor(t),
      maint: r ? r.maint : null,
      sd: r ? r.sd : PRIOR_SD,
      learned: !!learned,
      conf: learned ? confidence(r.sd) : 'Learning',
      need: m.nextObs.ok ? '' : needText(m.nextObs),
      why: r ? r.why : '',
    };
  };

  // ---------- Week stats for the check-in ----------
  const plan = (d) => { try { return window.bcPlan && window.bcPlan.plan ? window.bcPlan.plan(d) : null; } catch (e) { return null; } };
  const light = (d) => { try { return !!window.bcPlan.light(d); } catch (e) { return false; } };
  const benchPlan = (d) => { try { return window.bcPlan.bench(d) || {}; } catch (e) { return {}; } };
  const targetOn = (d) => { try { return window.bcFood && window.bcFood.targetFor ? window.bcFood.targetFor(d) : null; } catch (e) { return null; } };
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

  const liftE1 = () => {
    const best = rows('lift_best').filter((r) => r.e1rm_kg != null && isDate(String(r.date)));
    // Best estimated 1-rep max per lift between two dates (inclusive).
    // skipLight leaves out planned lighter weeks. With a gym given, machine and cable lifts only count
    // sessions at that gym (free weights carry no gym).
    const bestIn = (ex, a, b, skipLight, gym) => best.filter((r) => r.exercise === ex && r.date >= a && r.date <= b && !(skipLight && light(r.date)) && (!gym || !r.gym || r.gym === gym)).reduce((m, r) => Math.max(m, Number(r.e1rm_kg)), 0) || null;
    const exercises = [...new Set(best.map((r) => r.exercise))];
    const lastGym = (ex, upTo) => best.reduce((g, r) => (r.exercise === ex && r.date <= upTo ? r.gym : g), '');
    return { bestIn, exercises, lastGym };
  };

  const weekStats = (m) => {
    const M = model();
    const { g, tr, s } = M;
    const e = addDays(m, 6);
    const days = [...Array(7)].map((_, i) => addDays(m, i));
    // Weight: this week's average weigh-in against last week's.
    const wIn = (a, b) => [...g.weigh.entries()].filter(([d]) => d >= a && d <= b).map(([, kg]) => kg);
    const thisW = wIn(m, e);
    const lastW = wIn(addDays(m, -7), addDays(m, -1));
    const twoW = wIn(addDays(m, -14), addDays(m, -8));
    const wkAvg = avg(thisW);
    const lastAvg = avg(lastW);
    const chg = (a, b, n1, n2) => (a != null && b != null && n1 >= 2 && n2 >= 2 ? (a - b) / b * 100 : null);
    // Fall back to the trend line when a week has fewer than 2 weigh-ins.
    const trA = tr.at(e); const trB = tr.at(addDays(m, -1)); const trC = tr.at(addDays(m, -8));
    let pct = chg(wkAvg, lastAvg, thisW.length, lastW.length);
    // Only when last week had a weigh-in too, so a gap isn't counted as one week's change.
    if (pct == null && trA != null && trB != null && thisW.length && lastW.length) pct = (trA - trB) / trB * 100;
    let prevPct = chg(lastAvg, avg(twoW), lastW.length, twoW.length);
    if (prevPct == null && trB != null && trC != null && lastW.length && twoW.length) prevPct = (trB - trC) / trC * 100;
    const firstWeigh = tr.pts.length ? tr.pts[0].date : null;
    const weightFirstWeek = !firstWeigh || firstWeigh >= addDays(m, -7);

    // Food.
    let logged = 0; let full = 0; const kc = []; const tg = []; const pr = []; let protHit = 0; let bigDays = 0; let overBy = [];
    days.forEach((d) => {
      const f = g.food.get(d);
      if (!f || !f.count) return;
      logged += 1;
      const T = targetOn(d) || { kcal: s.kcal, protein: s.protein };
      if (f.kcal < FULL_DAY * Math.min(T.kcal, s.kcal)) return;
      full += 1;
      kc.push(f.kcal); tg.push(T.kcal); pr.push(f.protein);
      if (f.protein >= 0.9 * T.protein) protHit += 1;
      if (f.kcal - T.kcal >= 300) bigDays += 1;
      overBy.push(f.kcal - T.kcal);
    });
    const avgKcal = avg(kc); const avgTarget = avg(tg); const avgProt = avg(pr);

    // Lifting.
    let planned = 0; let done = 0; const missed = [];
    // In a week that's still going, only count what was planned up to today.
    const upTo = todayStr();
    days.forEach((d) => { const p = plan(d); if (p && p.lift && d <= upTo) { planned += 1; if (p.liftDone) done += 1; else if (d < upTo) missed.push(p.lift); } });
    const sessions = rows('session_log').filter((r) => r.date >= m && r.date <= e).length;
    const L = liftE1();
    const benchEx = ['Bench press', 'Paused bench press'];
    // asPlanned: this week's best set matched what the bench plan asked for (it doesn't rise in a straight line).
    const want = benchPlan(m);
    const bench = benchEx.map((ex) => ({ ex, now: L.bestIn(ex, m, e), before: L.bestIn(ex, addDays(m, -14), addDays(m, -1), true) })).filter((b) => b.now);
    bench.forEach((b) => { b.asPlanned = !!want[b.ex] && b.now >= want[b.ex] - 0.5; });
    const flat4 = L.bestIn('Bench press', addDays(e, -27), e);
    // Strength trend: best of the last 2 weeks against the 2 weeks before, per lift.
    const drops = []; const ups = [];
    L.exercises.filter((ex) => MAIN_LIFTS.includes(ex)).forEach((ex) => {
      const g = L.lastGym(ex, e); const a = L.bestIn(ex, addDays(m, -7), e, true, g); const b = L.bestIn(ex, addDays(m, -21), addDays(m, -8), true, g);
      // A bench done as planned isn't a drop: after a lighter week it's a lighter-looking set than the one before.
      if (a && b) { const c = (a - b) / b * 100; if (c <= -3 && bench.some((x) => x.ex === ex && x.asPlanned)) return; if (c <= -3) drops.push({ ex, c }); else if (c >= 3) ups.push({ ex, c }); }
    });

    // Running.
    let plannedKm = 0; let plannedLong = 0;
    let weekKm = 0;
    days.forEach((d) => { const p = plan(d); if (p && p.runKm) { weekKm += p.runKm; if (d <= upTo) plannedKm += p.runKm; if (p.run === 'Long') plannedLong = Math.max(plannedLong, p.runKm); } });
    const wkRuns = g.runs.filter((r) => r.date >= m && r.date <= e);
    const km = wkRuns.reduce((a, r) => a + r.km, 0);
    const top = wkRuns.reduce((a, r) => (!a || r.km > a.km ? r : a), null);
    const longest = top ? top.km : 0;
    // The longest in the 30 days before this week's longest run.
    const longest30 = top ? g.runs.filter((r) => r.date >= addDays(top.date, -30) && r.date < top.date).reduce((a, r) => Math.max(a, r.km), 0) : 0;
    // The optional easy run after Pull is extra, so it doesn't count as running beyond the plan. Over 7 km is no longer that run, so it does.
    const optKm = days.reduce((a, d) => { const p = plan(d); if (!p || !p.opt) return a; const k = wkRuns.filter((r) => r.date === d && r.type !== 'Quality' && r.type !== 'Long').reduce((x, r) => x + r.km, 0); return a + (k <= 7 ? k : 0); }, 0);
    const pw = window.bcPlan && window.bcPlan.week ? window.bcPlan.week(m) : 0;

    return {
      m, e, weight: { avg: wkAvg, lastAvg, n: thisW.length, pct, prevPct, firstWeek: weightFirstWeek, trend: trA },
      food: { logged, full, avgKcal, avgTarget, avgProt, protHit, bigDays, avgOver: avg(overBy) },
      lift: { planned, done, missed, sessions, bench, flat4, drops, ups },
      run: { plannedKm, weekKm, plannedLong, km, optKm, longest, longest30, count: wkRuns.length },
      going: stillGoing(e),
      planWeek: pw >= 1 && pw <= 12 ? pw : 0,
      light: light(m),
    };
  };

  // ---------- Suggestions (fixed rules, most important first, top 3 shown) ----------
  // A week is still going until Sunday 6 pm, when its check-in opens.
  const stillGoing = (e) => { const t = todayStr(); return e > t || (e === t && new Date().getHours() < 18); };
  const suggestions = (W) => {
    const M = model();
    const s = M.s;
    const out = [];
    const add = (kind, text) => out.push({ kind, text });
    const next = M.weeks.find((w) => w.monday === addDays(W.m, 7));
    const tgtMove = next && next.learned && next.base !== next.prevBase ? next.base - next.prevBase : 0;
    const bw = W.weight.trend || W.weight.avg || 86.5;
    const loss = W.weight.pct == null ? null : -W.weight.pct;
    const prevLoss = W.weight.prevPct == null ? null : -W.weight.prevPct;
    const thin = W.food.full < 5 || W.weight.n < 3;
    // 1. Not enough data (only once the week is over).
    if (thin && !W.going) {
      if (!W.food.logged && !W.weight.n) add('info', 'Nothing logged for food or weight this week, so there\'s not much to go on. Weigh in each morning and log your food to get a proper read.');
      else if (!W.food.full) add('info', 'No full days of food logged this week' + (W.weight.n ? ', so the calorie read is rough.' : ' and no weigh-ins, so this read is rough.') + ' Aim for 5+ days of each.');
      else if (!W.weight.n) add('info', 'No weigh-ins this week, so the weight read is missing. Weigh in each morning: aim for 5+ a week.');
      else add('info', (W.food.full >= 5 ? W.weight.n + ' weigh-in' + (W.weight.n === 1 ? '' : 's') : 'Only ' + W.food.full + ' fully logged food day' + (W.food.full === 1 ? '' : 's') + ' and ' + W.weight.n + ' weigh-in' + (W.weight.n === 1 ? '' : 's')) + ' this week, so this read is rough. Aim for 5+ of each.');
    }
    // 2. Losing too fast.
    if (!thin && loss != null && !W.weight.firstWeek && ((loss > 1 && prevLoss != null && prevLoss > 1) || loss > 1.25)) {
      add('warn', 'Losing faster than planned: ' + fmt1(loss) + '% this week. That risks strength. ' + (s.smart ? (tgtMove > 0 ? 'Your smart target goes up ' + tgtMove + ' kcal from Monday, mostly carbs.' : 'Your smart target will add calories as the trend confirms it.') : 'Add 150 kcal a day, mostly carbs.'));
    }
    // 3. Strength dropping. Not in a planned lighter week, and not for a bench done as planned.
    const benchDrop = W.lift.bench.find((b) => b.before && !b.asPlanned && (b.now - b.before) / b.before * 100 < -5);
    const drops = W.lift.drops.filter((x) => !W.lift.bench.some((b) => b.ex === x.ex && b.asPlanned));
    if (!W.light && (benchDrop || drops.length >= 3)) {
      const what = benchDrop ? benchDrop.ex + ' is down ' + Math.round((benchDrop.before - benchDrop.now) / benchDrop.before * 100) + '%' : drops.map((x) => x.ex).join(', ') + ' are down 3% or more';
      if (loss != null && loss > 0.7) add('warn', what + ' while losing quickly. Add 100–150 kcal of carbs on lifting days.');
      else add('warn', what + '. Check sleep, and keep hard runs away from heavy bench days.');
    }
    // 4. Running jump, against the whole week's plan so a run done a day early isn't one.
    const beyond = W.run.km - W.run.optKm;
    let jumped = true;
    if (W.run.longest > 0 && W.run.longest30 > 0 && W.run.longest > W.run.longest30 * 1.1 && W.run.plannedLong && W.run.longest > W.run.plannedLong + 0.5) add('warn', 'Your long run (' + fmtKm(W.run.longest) + ' km) jumped more than planned. Stick to the plan\'s ' + fmtKm(W.run.plannedLong) + ' km next time.');
    else if (W.run.weekKm && beyond > W.run.weekKm * 1.15) add('warn', 'You ran ' + fmtKm(beyond) + ' km against ' + fmtKm(W.run.weekKm) + ' planned' + (W.run.optKm ? ', not counting the optional easy run' : '') + '. Big jumps raise injury risk, so hold to the plan next week.');
    else jumped = false;
    // 5. Protein short.
    if (W.food.full >= 3 && W.food.avgProt != null && (W.food.avgProt < 0.9 * s.protein || W.food.full - W.food.protHit >= 4)) add('tip', 'Protein averaged ' + fmtInt(W.food.avgProt) + ' g against ' + s.protein + ' g, and hit on ' + W.food.protHit + ' of ' + W.food.full + ' days. Add a high-protein snack, like Greek yoghurt or a shake.');
    // 6. Stalled.
    if (!thin && loss != null && prevLoss != null && loss < 0.25 && prevLoss < 0.25 && s.rate > 0) {
      const onTarget = W.food.avgOver != null && W.food.avgTarget && Math.abs(W.food.avgOver) <= 0.05 * W.food.avgTarget;
      if (W.food.full >= 6 && onTarget) add('tip', 'Weight has stalled for 2 weeks. ' + (s.smart ? (tgtMove < 0 ? 'Your smart target drops ' + (-tgtMove) + ' kcal from Monday.' : 'Your smart target will come down as the trend confirms it.') : 'Drop 150 kcal a day.'));
      else if (W.food.full >= 6 && W.food.avgOver < 0) add('tip', 'Weight has stalled for 2 weeks on about ' + fmtInt(-W.food.avgOver) + ' kcal under target. Real intake may be higher than logged: weigh oils, sauces and snacks for a week.');
      else if (W.food.full >= 6) add('tip', 'Weight has stalled for 2 weeks with calories ' + fmtInt(W.food.avgOver) + ' over target on average. Bring the average back to target first.');
      else add('tip', 'Weight has stalled for 2 weeks. Log every day for a week before changing anything, so the numbers are right.');
    }
    // 7. Runs under plan.
    if (!W.going && W.run.plannedKm && W.run.km < 0.8 * W.run.plannedKm) add('tip', 'Ran ' + fmtKm(W.run.km) + ' of ' + fmtKm(W.run.plannedKm) + ' km. Don\'t add the missed km on. Just protect next week\'s long run.');
    // 8. Lifting under plan.
    if (!W.going && W.lift.planned && W.lift.done < W.lift.planned - 1) add('tip', W.lift.done + ' of ' + W.lift.planned + ' planned sessions this week. If time is short, keep the bench and leg sessions first.');
    // 9. Big days.
    if (W.food.full >= 3 && W.food.avgTarget && (W.food.avgOver > 0.1 * W.food.avgTarget || W.food.bigDays >= 3)) add('tip', W.food.bigDays >= 3 ? W.food.bigDays + ' days were 300+ kcal over target. The average was ' + fmtInt(W.food.avgOver) + ' kcal over.' : 'Calories averaged ' + fmtInt(W.food.avgOver) + ' kcal over target this week.');
    // 10. All good.
    if (!out.length) add('good', W.going ? 'Week still going, and nothing to flag so far. Keep it up.' : 'Solid week: on pace and on plan. Keep it going.');
    // 11. A longer run than the last 30 days, even a planned one: a gentle note, not a warning.
    if (!jumped && W.run.longest30 > 0 && W.run.longest > W.run.longest30 * 1.1) add('info', 'Your ' + fmtKm(W.run.longest) + ' km run was a step up from ' + fmtKm(W.run.longest30) + ' km, your longest in the 30 days before. Keep the next couple of runs easy.');
    return out.slice(0, 3);
  };

  // ---------- Check-in page ----------
  const root = document.getElementById('checkin-app');
  const st = { week: null };
  // Sunday from 6 pm, this week is ready (marked as still going); otherwise the last full week.
  const defaultWeek = () => { const now = new Date(); const t = todayStr(); const m = mondayOf(t); return now.getDay() === 0 && now.getHours() >= 18 ? m : addDays(m, -7); };
  const FIRST_WEEK = '2026-12-07';
  const visible = () => root && !root.closest('[hidden]');

  const stat = (label, big, sub, cls) => {
    const c = mk('div', 'ck-stat' + (cls ? ' ' + cls : ''));
    c.append(mk('span', 'ft-label', label), mk('span', 'ck-big', big));
    if (sub) c.append(mk('span', 'ck-sub', sub));
    return c;
  };
  const card = (title) => { const c = mk('section', 'ft-card ck-card'); c.append(mk('h3', 'ck-h', title)); return c; };
  const bar = (pct, cls) => { const t = mk('div', 'ck-track'); const f = mk('div', 'ck-fill' + (cls ? ' ' + cls : '')); f.style.width = (clamp(pct || 0, 0, 1) * 100).toFixed(1) + '%'; t.append(f); return t; };

  const render = () => {
    if (!root) return;
    let node;
    try { node = draw(); } catch (e) { console.error('Check-in failed', e); node = mk('p', 'ft-msg ft-warn', 'Something went wrong on the check-in page. Go Home and back to try again.'); }
    root.replaceChildren(node);
  };

  const draw = () => {
    const box = mk('div', 'ck');
    if (['weighins', 'food_log', 'all_runs', 'session_log'].some(loading)) { box.append(mk('p', 'ft-note', 'Loading your week…')); return box; }
    const latest = mondayOf(todayStr());
    if (!st.week) st.week = defaultWeek();
    if (latest < FIRST_WEEK) { box.append(mk('p', 'ft-note', 'Your first check-in opens on Sunday 13 December, at the end of week 1.')); return box; }
    if (st.week < FIRST_WEEK) st.week = FIRST_WEEK;
    if (st.week > latest) st.week = latest;
    const m = st.week;
    const W = weekStats(m);
    const M = model();
    const s = M.s;
    const going = stillGoing(addDays(m, 6));

    // Week picker.
    const nav = mk('div', 'fd-daynav ck-nav');
    const prev = btn('‹', 'fd-navbtn', () => { st.week = addDays(st.week, -7); render(); });
    prev.setAttribute('aria-label', 'Previous week'); prev.disabled = m <= FIRST_WEEK;
    const next = btn('›', 'fd-navbtn', () => { st.week = addDays(st.week, 7); render(); });
    next.setAttribute('aria-label', 'Next week'); next.disabled = m >= latest;
    const lab = mk('div', 'ck-week');
    lab.append(mk('span', 'ck-week-t', weekLabel(m)), mk('span', 'ck-week-s', (W.planWeek ? 'Week ' + W.planWeek + ' of 12' : 'Outside the 12-week block') + (going ? ' · still going' : '')));
    nav.append(prev, lab, next);
    box.append(nav);

    // Suggestions.
    const sug = mk('div', 'ck-sugs');
    suggestions(W).forEach((x) => { const p = mk('p', 'ck-sug ck-' + x.kind, x.text); sug.append(p); });
    box.append(sug);

    // Weight.
    const cw = card('Weight');
    const row = mk('div', 'ck-row');
    const pct = W.weight.pct;
    row.append(
      stat('Average this week', W.weight.avg != null ? fmt1(W.weight.avg) + ' kg' : '—', W.weight.n + ' of 7 weigh-ins'),
      stat('Change', pct != null ? signed(pct, fmt1) + '%' : '—', W.weight.lastAvg != null && W.weight.avg != null ? signed(W.weight.avg - W.weight.lastAvg, (v) => fmt1(v)) + ' kg on last week' : (W.weight.n ? 'Needs weigh-ins last week too' : 'No weigh-ins this week'), pct == null ? '' : -pct > 1 ? 'ck-warn' : -pct >= s.rate * 0.5 && s.rate > 0 ? 'ck-ok' : ''),
      stat('Goal pace', s.rate ? '−' + s.rate + '%' : 'Maintain', s.rate ? 'a week, about ' + fmt1(s.rate / 100 * (W.weight.trend || 86.5)) + ' kg' : ''));
    cw.append(row);
    if (W.weight.firstWeek && W.weight.n) cw.append(mk('p', 'ft-note', 'First weeks of a cut drop extra water and glycogen, so early numbers run fast.'));
    box.append(cw);

    // Smart target.
    const ct = card('Calorie target');
    const rec = M.weeks.find((w) => w.monday === addDays(m, 7)) || null;
    const cur = M.weeks.find((w) => w.monday === m) || null;
    if (!s.smart) {
      ct.append(mk('p', 'ft-note', 'Smart target is off, so your target stays at ' + fmtInt(s.kcal) + ' kcal. Turn it on in Food → Targets.'));
    } else {
      const r2 = mk('div', 'ck-row');
      const nb = rec ? rec.base : baseFor(addDays(m, 7));
      const mt = rec || cur;
      r2.append(
        stat(going ? 'Target this week' : 'Target next week', fmtInt(going ? baseFor(m) : nb) + ' kcal', (s.runBonus ? '+ ' + s.perKm + ' kcal per run km' : 'Run bonus off')),
        stat('Maintenance', mt && mt.learned ? fmtInt(round10(mt.maint)) + ' kcal' : 'Learning', mt && mt.learned ? '± ' + fmtInt(round10(mt.sd)) + ' · ' + confidence(mt.sd) + ' confidence' : 'Starts from your ' + fmtInt(s.kcal) + ' kcal plan'));
      ct.append(r2);
      if (!going && rec && rec.why) ct.append(mk('p', 'ck-why', rec.why));
      else if (!going && rec && rec.learned) ct.append(mk('p', 'ck-why', 'No change to your target this week.'));
      // The note belongs to the week shown: what the target for the week after it was based on.
      const o = (rec && rec.obs) || M.nextObs;
      if (!o.ok) ct.append(mk('p', 'ft-note', 'Still learning. It needs ' + needText(o) + ' in the last 3–4 weeks before it adjusts. Until then your target stays where it is.'));
      else ct.append(mk('p', 'ft-note', 'Updated each Monday from the last ' + o.win + ' days: ' + o.valid + ' fully logged days and ' + o.weighins + ' weigh-ins. It moves at most ' + STEP + ' kcal a week.'));
    }
    // Food this week.
    const fr = mk('div', 'ck-row');
    fr.append(
      stat('Calories', W.food.avgKcal != null ? fmtInt(W.food.avgKcal) : '—', W.food.avgTarget ? 'avg vs ' + fmtInt(W.food.avgTarget) + ' target' : 'No full days logged', W.food.avgOver != null && W.food.avgTarget && W.food.avgOver > 0.1 * W.food.avgTarget ? 'ck-warn' : ''),
      stat('Protein', W.food.avgProt != null ? fmtInt(W.food.avgProt) + ' g' : '—', W.food.full ? 'Hit on ' + W.food.protHit + ' of ' + W.food.full + ' days' : ''),
      stat('Days logged', W.food.logged + ' of 7', W.food.full !== W.food.logged ? W.food.full + ' fully logged' : ''));
    ct.append(mk('h4', 'ck-h4', 'Food this week'), fr);
    box.append(ct);

    // Lifting.
    const cl = card('Lifting');
    const lr = mk('div', 'ck-row');
    lr.append(stat('Sessions', W.lift.planned ? W.lift.done + ' of ' + W.lift.planned : String(W.lift.sessions), W.lift.planned ? (W.going ? 'planned so far, done' : 'planned sessions done') : 'logged'));
    const b = W.lift.bench[0];
    if (b) lr.append(stat(b.ex === 'Bench press' ? 'Bench e1RM' : 'Paused bench e1RM', fmt1(b.now) + ' kg', W.light && b.before && b.now < b.before ? 'Lighter, as planned this week' : b.before ? signed(b.now - b.before, fmt1) + ' kg on the 2 weeks before' : 'Best set this week'));
    if (W.lift.flat4) lr.append(stat('To 140 kg', fmt1(Math.max(0, BENCH_GOAL - W.lift.flat4)) + ' kg', 'From your best flat bench in 4 weeks'));
    cl.append(lr);
    if (W.lift.planned) cl.append(bar(W.lift.done / W.lift.planned, 'ck-fill-lift'));
    if (W.lift.missed.length) cl.append(mk('p', 'ft-note', 'Missed: ' + W.lift.missed.join(', ') + '.'));
    const trendBits = [].concat(W.lift.ups.map((x) => x.ex + ' ↑'), W.lift.drops.map((x) => x.ex + ' ↓'));
    if (trendBits.length) cl.append(mk('p', 'ft-note', 'Main lifts, last 2 weeks vs the 2 before: ' + trendBits.join(', ') + '.'));
    box.append(cl);

    // Running.
    const cr = card('Running');
    const rr = mk('div', 'ck-row');
    rr.append(
      stat('Distance', fmtKm(W.run.km) + ' km', W.run.weekKm ? 'of ' + fmtKm(W.run.weekKm) + ' km planned' + (W.going && W.run.plannedKm !== W.run.weekKm ? ' (' + fmtKm(W.run.plannedKm) + ' so far)' : '') : W.run.count + ' run' + (W.run.count === 1 ? '' : 's')),
      stat('Longest run', W.run.longest ? fmtKm(W.run.longest) + ' km' : '—', W.run.plannedLong ? 'Plan: ' + fmtKm(W.run.plannedLong) + ' km' : ''));
    cr.append(rr);
    if (W.run.weekKm) cr.append(bar(W.run.km / W.run.weekKm, 'ck-fill-run'));
    box.append(cr);

    // Past weeks.
    const past = M.weeks.filter((w) => w.learned).slice(-8).reverse();
    if (s.smart && past.length) {
      const ch = card('Target history');
      const tb = mk('table', 'ft-table ck-table');
      const th = mk('tr'); ['From', 'Maintenance', 'Base target'].forEach((h, i) => th.append(mk('th', i ? 'ft-num' : '', h)));
      const thead = mk('thead'); thead.append(th);
      const tbody = mk('tbody');
      past.forEach((w) => { const tr = mk('tr'); tr.append(mk('td', '', short(w.monday)), mk('td', 'ft-num', fmtInt(round10(w.maint))), mk('td', 'ft-num', fmtInt(w.base))); tbody.append(tr); });
      tb.append(thead, tbody);
      ch.append(tb);
      box.append(ch);
    }
    const how = mk('details', 'ft-details ft-how');
    how.append(mk('summary', '', 'How this works'), mk('p', '', 'Weeks run Monday to Sunday, and each one opens on Sunday at 6 pm. The suggestions are fixed rules run over your own logs: losing over 1% a week, strength drops, run jumps, protein and gaps in logging.'));
    box.append(how);
    return box;
  };

  // Which week's check-in was last opened, on this phone.
  const READ_KEY = 'bc.checkin-read';
  const readWeek = () => { try { return localStorage.getItem(READ_KEY) || ''; } catch (e) { return ''; } };
  const markRead = () => { if (st.week !== defaultWeek() || readWeek() === st.week) return; try { localStorage.setItem(READ_KEY, st.week); } catch (e) { /* the button just stays on "ready" */ } tileSub(); };
  // Home tile: what's waiting.
  const tileSub = () => {
    const el = document.getElementById('checkin-tile-sub');
    if (!el) return;
    const m = defaultWeek();
    // Nothing logged on this phone yet: nothing to read either.
    if (!['weighins', 'food_log', 'all_runs', 'session_log'].some((id) => rows(id).length)) { el.textContent = 'Your week, read back'; el.classList.remove('ft-live'); window.bcTiles.dots('checkin', []); return; }
    const read = readWeek() === m;
    const txt = m < FIRST_WEEK ? 'First one opens Sun 13 Dec' : read ? 'Read ' + weekLabel(m) : weekLabel(m) + ' ready to read';
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.add('ft-live');
    const days = new Set(rows('session_log').concat(rows('all_runs')).map((r) => String(r.date).slice(0, 10)));
    window.bcTiles.dots('checkin', [0, 1, 2, 3, 4, 5, 6].map((i) => days.has(addDays(m, i))));
  };

  window.dash.onData(() => { tileSub(); if (visible()) render(); });
  const page = document.getElementById('checkin');
  if (page && typeof MutationObserver === 'function') {
    let wasHidden = page.hidden;
    new MutationObserver(() => {
      if (wasHidden && !page.hidden) { st.week = defaultWeek(); render(); markRead(); }
      wasHidden = page.hidden;
    }).observe(page, { attributes: true, attributeFilter: ['hidden'] });
  }
  if (visible()) { render(); markRead(); }
  tileSub();
  setInterval(tileSub, 60000);

  window.bcCoach = { model, baseFor, status, weekStats, suggestions, render, RATES, confidence, settingsAt };
})();
