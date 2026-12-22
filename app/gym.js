// Which gym a workout was at, and which lifts can be compared between gyms.
// Machine and cable stacks read differently at each gym, so those lifts only compare with the same gym.
// Barbells, dumbbells and bodyweight weigh the same everywhere, so those share one history.
(function () {
  'use strict';

  const GYMS = { uni: 'Uni gym', home: 'PureGym' };
  // Gym by date for anything saved without one: each entry counts from its date until the next. Earlier than the first is uni.
  const GYM_FROM = [['2026-03-23', 'home'], ['2026-04-20', 'uni'], ['2026-06-01', 'home'], ['2026-09-21', 'uni'], ['2026-12-18', 'home']];
  // From this date the logger asks once if the switch still says home.
  const BACK_AT_UNI = '2027-01-03';

  // Anything not recognised counts as a machine, so an unsure lift is never compared across gyms.
  const MACHINE = /machine|smith|cable|assisted|\bhack\b|\bbelt\b|pulldown|pushdown/i;
  const FREE = /bench press|pin press|larsen press|dumbbell|\bdbs?\b|barbell|kettlebell|\bez\b|(pull|chin|push|press)[ -]?ups?\b|\bdips?\b|squat|deadlift|\brdls?\b|hanging (leg|knee)|^((seated|standing) )?(lateral|front)( delt)? raises?$|^((seated|standing) )?hammer curls?$/i;
  const isFree = (name) => !MACHINE.test(String(name)) && FREE.test(String(name));

  const pad = (n) => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const rows = (id) => { const x = dash.data(id); return x.status === 'ok' && Array.isArray(x.data) ? x.data : []; };

  // Each tap of the switch is kept with its date, so an older day still knows which gym it was: [{ from, gym }], one per day.
  let seen = null;
  let list = [];
  const choices = () => {
    const S = rows('settings');
    if (S === seen) return list;
    seen = S;
    const doc = S.find((r) => r && r.id === 'gym');
    list = (doc && Array.isArray(doc.log) ? doc.log : [])
      .filter((c) => c && GYMS[c.gym] && /^\d{4}-\d{2}-\d{2}$/.test(String(c.from)))
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
    return list;
  };
  const byDate = (date) => {
    let g = 'uni';
    GYM_FROM.forEach(([from, gym]) => { if (from <= date) g = gym; });
    choices().forEach((c) => { if (c.from <= date) g = c.gym; });
    return g;
  };
  // A workout or set with its own gym keeps it. Otherwise it goes by the date.
  const gymOf = (x) => {
    if (x && typeof x === 'object') return GYMS[x.gym] ? x.gym : byDate(String(x.date || '').slice(0, 10));
    return byDate(String(x || '').slice(0, 10));
  };
  const current = () => byDate(today());

  const ref = async (coll, id) => {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    return db.doc('data/users/' + (await user.id()) + '/fitness/' + coll + '/' + id);
  };
  // Changes the switch from today on.
  const set = async (gym) => {
    if (!GYMS[gym]) return;
    const day = today();
    const log = choices().filter((c) => c.from !== day).map((c) => ({ from: c.from, gym: c.gym }));
    log.push({ from: day, gym });
    await (await ref('settings', 'gym')).set({ log, updatedAt: new Date().toISOString() });
  };

  const comparable = (name, a, b) => isFree(name) || a === b;

  // The gym for the workout in the logger. An edited workout keeps its own; an older day goes by what was saved, then by date.
  const forForm = (st) => {
    if (!st) return current();
    if (GYMS[st.gym] && (st.editing || st.gymFor === st.date)) return st.gym;
    const id = st.editing ? String(st.origId || '') : st.date !== today() ? st.date + '_' + st.session : '';
    const doc = id ? rows('workouts').find((w) => String(w.id) === id) : null;
    return gymOf(doc || st.date);
  };

  // The switch at the top of the logger. o: { state(), changed(), say(text, bad) }
  const bar = (o) => {
    const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const hide = (n, v) => { if (n.hidden !== v) n.hidden = v; };
    const el = mk('div', 'gym');
    const seg = mk('div', 'gym-seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Gym');
    const only = mk('p', 'gym-only', 'For this workout only');
    const ask = mk('div', 'gym-ask');
    const yes = mk('button', 'wl-ghost', 'Switch to uni');
    const no = mk('button', 'wl-ghost', 'Still at PureGym');
    yes.type = 'button'; no.type = 'button';
    ask.append(mk('span', '', 'Back at uni?'), yes, no);

    const isNow = (st) => !st.editing && st.date === today();
    const update = () => {
      const st = o.state();
      if (!st) return;
      const g = forForm(st);
      btns.forEach((b) => { const v = String(b.dataset.g === g); if (b.getAttribute('aria-pressed') !== v) b.setAttribute('aria-pressed', v); });
      hide(only, isNow(st));
      hide(ask, !(isNow(st) && g === 'home' && today() >= BACK_AT_UNI && !choices().some((c) => c.from >= BACK_AT_UNI)));
    };
    const pick = async (g) => {
      const st = o.state();
      if (!st) return;
      try {
        if (isNow(st)) {
          await set(g);
          // Exercises already saved for a workout still in progress move with the switch.
          const doc = rows('workouts').find((w) => String(w.id) === st.date + '_' + st.session);
          if (doc && doc.partial === true && st.partialId === doc.id && gymOf(doc) !== g) await (await ref('workouts', doc.id)).update({ gym: g });
        } else { st.gym = g; st.gymFor = st.date; }
      } catch (e) { o.say("The gym wasn't saved. Try again.", true); return; }
      o.changed();
      o.say(isNow(st) ? GYMS[g] + ' from today. Machine and cable targets now use this gym only.' : GYMS[g] + ' for this workout. Save it to keep the change.');
    };
    const btns = Object.keys(GYMS).map((g) => {
      const b = mk('button', 'wl-tab', GYMS[g]);
      b.type = 'button'; b.dataset.g = g;
      b.addEventListener('click', () => { if (b.getAttribute('aria-pressed') !== 'true') pick(g); });
      seg.append(b);
      return b;
    });
    yes.addEventListener('click', () => pick('uni'));
    no.addEventListener('click', () => pick('home'));
    el.append(seg, only, ask);
    // The other device may have changed the switch.
    dash.onData(update);
    return { el, update };
  };

  window.bcGym = { GYMS, gymOf, current, set, isFree, comparable, forForm, bar };
})();
