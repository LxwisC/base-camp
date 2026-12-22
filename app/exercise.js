// A page for each exercise: its pinned note, bests, a chart and every past session.
// Opened by tapping a name in Log workout or Calendar, or by picking a lift on Lifts. The address is #exercise~pec-deck.
(function () {
  'use strict';

  // Helpers from index.html, handed over in init().
  let H = null;
  // What's on the page: { name, slug, gym }.
  let cur = null;
  let focusNote = false;
  let shown = 10;
  let metric = '';

  const rows = (id) => { const x = dash.data(id); return x.status === 'ok' && Array.isArray(x.data) ? x.data : []; };
  const day = (r) => String((r && r.date) || '').slice(0, 10);
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text, fn) => { const b = mk('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const setHid = (n, v) => { if (n && n.hidden !== v) n.hidden = v; };
  const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const free = (name) => window.bcGym.isFree(name);
  const isCur = () => { const pg = document.getElementById('exercise'); return !!pg && !pg.hidden; };

  // ---------- Names and addresses ----------
  const slug = (name) => {
    const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (s) return s;
    let h = 7;
    for (const c of String(name || '')) h = (h * 31 + c.codePointAt(0)) >>> 0;
    return 'ex-' + h.toString(36);
  };
  // Every lift with history, the most often done first.
  const logged = () => {
    const m = new Map();
    rows('lift_best').forEach((r) => m.set(r.exercise, (m.get(r.exercise) || 0) + 1));
    return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  };
  const nameOf = (s) => logged().map((x) => x[0]).concat(rows('exnotes').map((r) => String(r.name || '')), H.names()).find((n) => n && slug(n) === s) || '';

  // Machine lifts open on the gym that was asked for, else the current one if it has history, else the other.
  const startGym = (name, asked) => {
    if (free(name)) return '';
    if (window.bcGym.GYMS[asked]) return asked;
    const now = window.bcGym.current();
    const has = new Set(rows('lift_best').filter((r) => r.exercise === name).map((r) => r.gym));
    return has.has(now) || !has.size ? now : [...has][0];
  };
  const pick = (name, gym) => {
    flush();
    cur = { name, slug: slug(name), gym: startGym(name, gym) };
    shown = 10;
    metric = '';
    undo = null;
    adding = false;
    said = '';
  };
  const redraw = () => ['ex-head', 'ex-note', 'ex-prs', 'ex-chart', 'ex-list'].forEach((n) => dash.draw(n));

  // o: { gym, edit: open with the note ready to type in, el: what was tapped }
  const open = (name, o) => {
    name = String(name || '').trim();
    if (!name || !H) return;
    pick(name, o && o.gym);
    focusNote = !!(o && o.edit);
    H.openPage('exercise', false, o && o.el);
    redraw();
    if (focusNote) { focusNote = false; const b = document.querySelector('#ex-note textarea'); if (b) { b.focus({ preventScroll: true }); b.setSelectionRange(b.value.length, b.value.length); } }
  };
  // From the address. False when there's no such lift.
  const show = (s) => {
    if (!H) return false;
    if (cur && cur.slug === s) return true;
    const name = nameOf(s);
    if (!name) return false;
    pick(name);
    if (isCur()) { redraw(); window.scrollTo(0, 0); }
    return true;
  };
  const link = () => 'exercise~' + (cur ? cur.slug : '');

  // ---------- The pinned note ----------
  // Saved in exnotes under the lift's address: { name, note, noteUni, noteHome, updatedAt }.
  // A machine's settings differ between gyms, so machine lifts keep one note for each.
  const DRAFT = 'bc.exnote.draft';
  const field = (name, gym) => (free(name) ? 'note' : gym === 'home' ? 'noteHome' : 'noteUni');
  const docOf = (s) => rows('exnotes').find((r) => String(r.id) === s) || null;
  const noteFor = (name, gym) => { const d = docOf(slug(name)); return d ? String(d[field(name, gym)] || '').trim() : ''; };
  // Typed but not saved yet, one for each lift and gym: { 'slug|field': { slug, name, field, text, at } }. Kept on the phone until it's saved.
  let edits = {};
  const keyOf = (e) => e.slug + '|' + e.field;
  const keep = () => { try { if (Object.keys(edits).length) localStorage.setItem(DRAFT, JSON.stringify(edits)); else localStorage.removeItem(DRAFT); } catch (x) { /* draft only */ } };
  const hereKey = () => (cur ? cur.slug + '|' + field(cur.name, cur.gym) : '');
  let timer = 0;
  let saving = Promise.resolve();
  let adding = false;
  let undo = null;
  let said = '';

  const write = async (e) => {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    const ref = db.doc('data/users/' + (await user.id()) + '/fitness/exnotes/' + e.slug);
    const old = await ref.get();
    const doc = Object.assign({}, old ? old.data : {}, { name: e.name });
    const text = e.text.replace(/\s+/g, ' ').trim();
    if (String(doc[e.field] || '') === text) return;
    if (text) doc[e.field] = text; else delete doc[e.field];
    if (doc.note || doc.noteUni || doc.noteHome) await ref.set(Object.assign(doc, { updatedAt: new Date().toISOString() }));
    else if (old) await ref.delete();
  };
  const flush = () => {
    clearTimeout(timer);
    Object.values(edits).forEach((e) => {
      const k = keyOf(e);
      saving = saving.then(() => { if (edits[k] === e) return write(e); }).then(() => {
        if (edits[k] !== e) return;
        delete edits[k];
        keep();
        if (hereKey() === k) said = e.text.trim() ? 'Saved' : '';
      }, () => { if (hereKey() === k) said = "That note wasn't saved. It's still here, so try again."; }).then(tell);
    });
    return saving;
  };
  const typed = (text) => {
    edits[hereKey()] = { slug: cur.slug, name: cur.name, field: field(cur.name, cur.gym), text, at: Date.now() };
    keep();
    said = '';
    tell();
    clearTimeout(timer);
    timer = setTimeout(flush, 600);
  };
  // What the note box should hold: anything not saved yet comes first.
  const textNow = () => { const e = edits[hereKey()]; return e ? e.text : noteFor(cur.name, cur.gym); };
  const tell = () => { const p = document.querySelector('#ex-note .ex-said'); if (p) { setText(p, said); p.classList.toggle('ft-warn', said.length > 10); } };
  const grow = (b) => { b.style.height = 'auto'; b.style.height = b.scrollHeight + 2 + 'px'; };

  const drawNote = (el) => {
    if (!cur) { el.replaceChildren(); return; }
    const key = cur.slug + '|' + cur.gym;
    const was = el.querySelector('textarea');
    // Never touch the box while he's typing in it.
    if (was && was === document.activeElement && el.dataset.key === key) return;
    const text = textNow();
    const where = free(cur.name) ? '' : ' at ' + (cur.gym === 'uni' ? 'the uni gym' : window.bcGym.GYMS[cur.gym]);
    el.dataset.key = key;
    el.replaceChildren();
    if (undo && Date.now() < undo.until && !text) {
      const u = undo;
      const bar = mk('div', 'fd-undo');
      bar.setAttribute('role', 'status');
      bar.append(mk('span', 'fd-undo-t', 'Note cleared.'), btn('fd-chip', 'Undo', () => { undo = null; typed(u.text); flush(); dash.draw('ex-note'); }));
      el.append(bar);
      return;
    }
    if (!text && !adding && !focusNote) {
      const row = mk('div', 'ex-note-add');
      const start = () => { adding = true; dash.draw('ex-note'); const b = el.querySelector('textarea'); if (b) b.focus(); };
      row.append(btn('wl-ghost', 'Add a note', start));
      const other = free(cur.name) ? '' : cur.gym === 'uni' ? 'home' : 'uni';
      const theirs = other ? noteFor(cur.name, other) : '';
      if (theirs) row.append(btn('wl-ghost', 'Copy the ' + window.bcGym.GYMS[other] + ' note', () => { typed(theirs); flush(); dash.draw('ex-note'); }));
      el.append(row);
      return;
    }
    const box = mk('textarea', 'ft-input ex-note-in');
    box.rows = 1;
    box.maxLength = 120;
    box.placeholder = 'Seat 4, use straps';
    box.setAttribute('aria-label', 'Note for ' + cur.name + where);
    box.enterKeyHint = 'done';
    box.value = text;
    box.addEventListener('input', () => { grow(box); typed(box.value); setHid(clear, !box.value.trim()); });
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); box.blur(); } });
    box.addEventListener('blur', () => { adding = false; flush().then(() => { if (!box.value.trim() && box.isConnected && document.activeElement !== box) dash.draw('ex-note'); }); });
    const foot = mk('div', 'ex-note-foot');
    const msg = mk('span', 'ex-said', said);
    msg.setAttribute('role', 'status');
    const clear = btn('wl-ghost', 'Clear', () => {
      const old = box.value;
      undo = { text: old, until: Date.now() + 8000 };
      setTimeout(() => { if (undo && Date.now() >= undo.until) { undo = null; dash.draw('ex-note'); } }, 8050);
      adding = false;
      box.value = '';
      typed('');
      box.blur();
      flush();
      dash.draw('ex-note');
    });
    // Keeps focus in the box until the tap lands, so the button doesn't move from under it.
    clear.addEventListener('mousedown', (e) => e.preventDefault());
    clear.setAttribute('aria-label', 'Clear the note');
    clear.hidden = !text.trim();
    foot.append(msg, clear);
    el.append(box, foot);
    tell();
    grow(box);
  };

  window.addEventListener('pagehide', () => { flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  // A note typed just before the app was closed. Waits for load, so sync is listening.
  window.addEventListener('load', () => {
    let all = null;
    try { all = JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch (e) { /* not readable: dropped below */ }
    Object.values(all && typeof all === 'object' ? all : {}).forEach((d) => {
      if (!d || !d.slug || typeof d.text !== 'string' || !/^note(Uni|Home)?$/.test(d.field) || edits[keyOf(d)]) return;
      const doc = docOf(d.slug);
      if (!doc || !(Date.parse(doc.updatedAt) >= Number(d.at))) edits[keyOf(d)] = d;
    });
    keep();
    flush().then(() => { if (H && cur) dash.draw('ex-note'); });
  });
  window.baseCamp.onRestore(() => { clearTimeout(timer); edits = {}; undo = null; said = ''; keep(); });

  // ---------- History ----------
  // Every counted set of the lift on the page, at the gym on show.
  const setsNow = () => {
    const one = (src) => (r) => (r.exercise === cur.name && isDay(day(r)) && Number(r.reps) > 0 && String(r.failed) !== '1' && (free(cur.name) || window.bcGym.gymOf(r) === cur.gym) ? [Object.assign({ src }, r)] : []);
    return rows('lifts').flatMap(one('notes')).concat(rows('logged_sets').flatMap(one('here')));
  };
  // A lift that's never had a weight is measured in reps. Pull ups and the like also have added weight.
  // On assisted machines the weight is help, so more isn't better: those count reps.
  const kindOf = (S) => (H.bw(cur.name) ? 'bw' : /assisted/i.test(cur.name) ? 'reps' : S.some((r) => Number(r.weight_kg) > 0) ? 'kg' : 'reps');

  const drawHead = (el) => {
    const h = document.getElementById('exercise-name');
    if (h) setText(h, cur ? cur.name : 'Exercise');
    el.replaceChildren();
    if (!cur || free(cur.name)) return;
    const seg = mk('div', 'gym-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Gym');
    Object.keys(window.bcGym.GYMS).forEach((g) => {
      const b = btn('wl-tab', window.bcGym.GYMS[g], () => { if (cur.gym === g) return; flush(); cur.gym = g; shown = 10; undo = null; adding = false; said = ''; redraw(); const n = document.querySelector('#ex-head [aria-pressed="true"]'); if (n) n.focus({ preventScroll: true }); });
      b.setAttribute('aria-pressed', String(cur.gym === g));
      seg.append(b);
    });
    el.append(seg);
  };

  const drawPrs = (el) => {
    el.replaceChildren();
    if (!cur) return;
    const S = setsNow();
    // The chart needs two sessions. Its box is shown from here because a drawing inside a hidden box never runs.
    setHid(document.getElementById('ex-chart-box'), new Set(S.map(day)).size < 2);
    if (!S.length) {
      const other = !free(cur.name) && rows('lift_best').some((r) => r.exercise === cur.name);
      el.append(mk('p', 'ft-note', other ? 'Nothing logged at ' + (cur.gym === 'uni' ? 'the uni gym' : window.bcGym.GYMS[cur.gym]) + ' yet.' : 'No sessions yet.'));
      return;
    }
    const kind = kindOf(S);
    // The best set by a score; the earliest wins a tie, since that's when it was first done.
    const top = (score) => S.reduce((a, r) => { const v = score(r); return v > 0 && (!a || v > a.v || (v === a.v && day(r) < day(a.r))) ? { v, r } : a; }, null);
    const card = (label, big, unit, sub) => { const c = mk('div', 'ft-card'); const b = mk('span', 'ft-big', big + ' '); b.append(mk('span', 'ft-unit', unit)); c.append(mk('span', 'ft-label', label), b, mk('span', 'ft-label', sub)); el.append(c); };
    const on = (r) => H.fmtDay(new Date(H.tParse(day(r))));
    if (kind === 'kg') {
      const kg = (r) => Number(r.weight_kg) || 0;
      const t = top((r) => kg(r) * 1000 + Number(r.reps));
      if (t) card('Heaviest set', H.fmtKg(kg(t.r)), 'kg', t.r.reps + ' × ' + H.fmtKg(kg(t.r)) + ' kg, ' + on(t.r));
      const e = top((r) => (Number(r.reps) > 10 ? 0 : Number(r.reps) === 1 ? kg(r) : kg(r) * (1 + Number(r.reps) / 30)));
      if (e) card('Best estimated 1-rep max', H.fmtKg(e.v), 'kg', e.r.reps + ' × ' + H.fmtKg(kg(e.r)) + ' kg, ' + on(e.r));
      return;
    }
    const m = top((r) => Number(r.reps));
    card('Most reps', String(m.v), m.v === 1 ? 'rep' : 'reps', on(m.r));
    const a = kind === 'bw' ? top((r) => (Number(r.added_kg) > 0 ? Number(r.added_kg) * 1000 + Number(r.reps) : 0)) : null;
    if (a) card('Heaviest added', H.fmtKg(a.r.added_kg), 'kg', a.r.reps + ' × bodyweight + ' + H.fmtKg(a.r.added_kg) + ' kg, ' + on(a.r));
  };

  const CHOICES = { kg: [['top', 'Heaviest set'], ['e1rm', 'Estimated 1-rep max'], ['volume', 'Session volume']], bw: [['reps', 'Most reps'], ['added', 'Added weight']], reps: [['reps', 'Most reps']] };
  const drawChart = (el) => {
    const pickEl = document.getElementById('ex-metric');
    const S = cur ? setsNow() : [];
    const kind = cur ? kindOf(S) : 'kg';
    const list = CHOICES[kind].filter(([k]) => k !== 'added' || S.some((r) => Number(r.added_kg) > 0));
    if (new Set(S.map(day)).size < 2) { el.replaceChildren(); return; }
    if (!list.some(([k]) => k === metric)) metric = list[0][0];
    const key = list.map((x) => x[0]).join();
    if (pickEl.dataset.key !== key) { pickEl.dataset.key = key; pickEl.replaceChildren(...list.map(([k, t]) => new Option(t, k))); }
    if (pickEl.value !== metric) pickEl.value = metric;
    pickEl.onchange = () => { metric = pickEl.value; dash.draw('ex-chart'); };
    H.drawLift({ ex: cur.name, metric, gym: cur.gym, only: true })(el);
  };

  const drawList = (el) => {
    el.replaceChildren();
    if (!cur) return;
    const groups = new Map();
    setsNow().forEach((r) => {
      const k = r.src + '|' + day(r) + '|' + (r.wid || r.session || '');
      if (!groups.has(k)) groups.set(k, { src: r.src, date: day(r), wid: r.wid, session: String(r.session || ''), sets: [] });
      groups.get(k).sets.push(r);
    });
    if (!groups.size) return;
    const log = rows('session_log');
    const all = [...groups.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    el.append(mk('h3', 'ft-sub', all.length === 1 ? '1 session' : all.length + ' sessions'));
    all.slice(0, shown).forEach((g) => {
      const s = g.src === 'here' ? log.find((x) => x.source === 'Logged here' && x.key === g.wid)
        : log.find((x) => x.source !== 'Logged here' && x.date === g.date && x.session === g.session) || log.find((x) => x.source !== 'Logged here' && x.date === g.date);
      const item = mk('div', 'ex-s');
      const top = mk('div', 'ex-s-h');
      top.append(mk('b', '', H.fmtDay(new Date(H.tParse(g.date)))), mk('span', '', g.session + (s && s.partial && g.date === today() ? ' (in progress)' : '')));
      item.append(top, mk('div', 'ex-s-sets', g.sets.map(H.calFmtSet).join(', ')));
      const notes = [...new Set(g.sets.map((r) => String(r.note || '').trim()).filter(Boolean))];
      if (notes.length) item.append(mk('div', 'ex-s-n', notes.join('; ')));
      if (s && String(s.notes || '').trim()) item.append(mk('div', 'ex-s-n', String(s.notes).trim()));
      el.append(item);
    });
    const left = all.length - shown;
    if (left > 0) el.append(btn('wl-ghost wl-more', 'Show older (' + left + ' more)', () => { shown += 20; dash.draw('ex-list'); }));
  };

  // The list on Lifts that opens a page.
  const drawOpen = (sel) => {
    const list = logged();
    const key = list.map((x) => x.join(':')).join('|');
    if (sel.dataset.key === key) return;
    sel.dataset.key = key;
    sel.replaceChildren(new Option('Open a lift', ''), ...list.map(([n, c]) => new Option(n + ' (' + c + (c === 1 ? ' session)' : ' sessions)'), n)));
    sel.value = '';
    sel.onchange = () => { const v = sel.value; sel.value = ''; if (v) open(v, { el: sel }); };
  };

  const init = (h) => {
    H = h;
    dash.draw('ex-head', drawHead);
    dash.draw('ex-note', drawNote);
    dash.draw('ex-prs', drawPrs);
    dash.draw('ex-chart', drawChart);
    dash.draw('ex-list', drawList);
    dash.draw('ex-open', drawOpen);
  };

  window.bcExercise = { init, open, show, link, slug, noteFor, leave: flush };
})();
