// Reps in a tempo or interval run: the distance and time of each one, and the rest between them.
// Kept on the saved run as `reps`: [{ km, s }], and `rest_s`. Both are null once cleared; a missing key means
// the run never had any, or an older version of the app dropped them (see app/runtime.js).
// The run's own distance_km and seconds stay the whole run, so weekly km don't change.
(function () {
  'use strict';

  const MAX = 30;
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text) => { const b = mk('button', cls, text); b.type = 'button'; return b; };
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (s) => { const r = Math.round(s); return r >= 3600 ? Math.floor(r / 3600) + ':' + pad(Math.floor((r % 3600) / 60)) + ':' + pad(r % 60) : Math.floor(r / 60) + ':' + pad(r % 60); };
  const kmTxt = (v) => String(Math.round(v * 100) / 100);

  // Totals and average pace for a run's reps, or null if it has none.
  const of = (r) => {
    const list = (r && Array.isArray(r.reps) ? r.reps : []).map((x) => ({ km: Number(x && x.km), s: Number(x && x.s) })).filter((x) => x.km > 0 && x.s > 0);
    if (!list.length) return null;
    const km = list.reduce((a, x) => a + x.km, 0);
    const s = list.reduce((a, x) => a + x.s, 0);
    return { list, n: list.length, km, s, pace: s / km, rest: Number(r.rest_s) > 0 ? Number(r.rest_s) : 0 };
  };
  const count = (R) => {
    const same = R.list.every((x) => Math.abs(x.km - R.list[0].km) < 0.005);
    return same ? R.n + ' × ' + kmTxt(R.list[0].km) + ' km' : R.n + ' reps';
  };
  const restTxt = (s) => (s % 60 ? clock(s) : s / 60) + ' min rest';
  // "5 × 1 km at 4:39 /km, 3 min rest"
  const text = (r) => { const R = of(r); return R ? count(R) + ' at ' + clock(R.pace) + ' /km' + (R.rest ? ', ' + restTxt(R.rest) : '') : ''; };
  // "4:35 · 4:41 · 4:40": the pace of each, in order.
  const each = (r) => { const R = of(r); return R && R.n > 1 ? R.list.map((x) => clock(x.s / x.km)).join(' · ') : ''; };

  // ---------- The boxes in Log a run ----------
  // tools: { num, time, colons } from the run form, so reps read distances and times the same way.
  const bind = (form, tools) => {
    const box = form.querySelector('.rp-field');
    const typeEl = form.querySelector('select[name="type"]');
    const kmEl = form.querySelector('input[name="km"]');
    const timeEl = form.querySelector('input[name="time"]');
    const kmHint = kmEl.placeholder;
    const timeHint = timeEl.placeholder;
    const open = btn('wl-ghost rp-open', '+ Add reps');
    const body = mk('div', 'rp-body');
    const list = mk('div', 'rp-list');
    const add = btn('wl-ghost rp-add', '+ Add rep');
    const sum = mk('p', 'rp-sum');
    sum.setAttribute('role', 'status');
    const restL = mk('label', 'ft-field rp-rest', 'Rest between (min)');
    const restEl = mk('input', 'ft-input');
    Object.assign(restEl, { type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '3:00' });
    restL.append(restEl);
    const foot = mk('div', 'rp-foot');
    foot.append(restL, add);
    body.append(mk('b', 'rp-title', 'Reps'), list, foot, sum);
    box.append(open, body);
    let rows = [];

    // A bare number is minutes, as in the time box, unless that would be slower than walking: then it's seconds.
    const repSecs = (txt, km) => { const s = tools.time(txt); return /^\d{1,2}$/.test(txt.trim()) && s / km > 1200 ? Number(txt) : s; };
    const restSecs = () => { const t = restEl.value.trim(); if (!t) return 0; const s = tools.time(t); return /^\d{1,2}$/.test(t) && Number(t) > 15 ? Number(t) : s; };
    const read = (r) => { const km = Math.round(tools.num(r.km.value) * 1000) / 1000; return { km, s: Math.round(repSecs(r.time.value, km)) }; };
    const good = (x) => x.km > 0 && x.km <= 50 && x.s > 0 && x.s / x.km >= 120 && x.s / x.km <= 1200;
    // A row with no time is skipped, so a spare one left at the end does no harm.
    const used = () => rows.filter((r) => r.time.value.trim());

    const update = () => {
      const on = rows.length > 0;
      const show = on || typeEl.value === 'Quality' || typeEl.value === 'Other';
      if (box.hidden !== !show) box.hidden = !show;
      open.hidden = on;
      body.hidden = !on;
      add.hidden = rows.length >= MAX;
      rows.forEach((r, i) => {
        const x = read(r);
        r.n.textContent = String(i + 1);
        r.pace.textContent = good(x) ? clock(x.s / x.km) + ' /km' : '';
        r.km.setAttribute('aria-label', 'Rep ' + (i + 1) + ' distance in km');
        r.time.setAttribute('aria-label', 'Rep ' + (i + 1) + ' time');
        r.del.setAttribute('aria-label', 'Remove rep ' + (i + 1));
      });
      const R = of({ reps: used().map(read).filter(good) });
      sum.textContent = R ? 'Rep pace ' + clock(R.pace) + ' /km' : '';
      // With reps in, the whole-run boxes can stay empty: the reps are then the whole run.
      kmEl.required = timeEl.required = !R;
      kmEl.placeholder = R ? kmTxt(R.km) : kmHint;
      timeEl.placeholder = R ? clock(R.s) : timeHint;
    };
    const addRow = (km, s) => {
      const el = mk('div', 'rp-row');
      const r = { el, n: mk('span', 'rp-n'), km: mk('input', 'ft-input'), time: mk('input', 'ft-input'), pace: mk('span', 'rp-pace'), del: btn('wl-ghost wl-x', '×') };
      Object.assign(r.km, { type: 'text', inputMode: 'decimal', autocomplete: 'off', placeholder: 'km', value: km == null ? '' : String(km) });
      Object.assign(r.time, { type: 'text', inputMode: 'numeric', autocomplete: 'off', placeholder: '4:50', value: s == null ? '' : clock(s) });
      tools.colons(r.time);
      r.km.addEventListener('input', update);
      r.time.addEventListener('input', update);
      r.del.addEventListener('click', () => { rows = rows.filter((x) => x !== r); el.remove(); if (!rows.length) restEl.value = ''; update(); (rows.length ? add : open).focus({ preventScroll: true }); });
      el.append(r.n, r.km, r.time, r.pace, r.del);
      rows.push(r);
      list.append(el);
      return r;
    };
    // The next rep starts with the last one's distance.
    const next = () => { const last = rows[rows.length - 1]; const r = addRow(last ? last.km.value : null); update(); (r.km.value ? r.time : r.km).focus(); };
    open.addEventListener('click', next);
    add.addEventListener('click', next);
    typeEl.addEventListener('change', update);
    const clear = () => { rows = []; list.replaceChildren(); restEl.value = ''; update(); };
    const set = (r) => {
      clear();
      const R = of(r);
      if (R) { R.list.forEach((x) => addRow(x.km, x.s)); restEl.value = R.rest ? clock(R.rest) : ''; }
      update();
    };
    // What's typed, as is, so an edit can be cancelled without losing it.
    const keep = () => ({ rows: rows.map((r) => [r.km.value, r.time.value]), rest: restEl.value });
    const back = (k) => { clear(); k.rows.forEach(([km, t]) => { addRow(km).time.value = t; }); restEl.value = k.rest; update(); };
    // { reps, rest_s, km, s } to save, { bad } if a row can't be read, or null with no reps.
    const value = () => {
      const u = used().map(read);
      if (!u.length) return null;
      const rest = restSecs();
      if (!u.every(good) || !(rest >= 0 && rest <= 3600)) return { bad: true };
      const R = of({ reps: u });
      return { reps: u, rest_s: rest ? Math.round(rest) : null, km: Math.round(R.km * 100) / 100, s: Math.round(R.s) };
    };
    update();
    return { set, clear, keep, back, value, update };
  };

  window.bcReps = { of, text, each, bind };
})();
