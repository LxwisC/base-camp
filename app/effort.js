// How hard a workout or run felt, 1 to 10. One tap after saving, and changeable later from the saved lists.
// Kept on the saved entry as `effort`: a whole number, or null once cleared. A missing key means it was never
// asked, or an older version of the app dropped it, so app/runtime.js can tell the two apart when syncing.
(function () {
  'use strict';

  const WORDS = ['', 'very easy', 'very easy', 'easy', 'easy', 'moderate', 'moderate', 'hard', 'hard', 'very hard', 'all out'];
  // The word under the button, on the ones that mark a step.
  const UNDER = { 1: 'Very easy', 3: 'Easy', 5: 'Moderate', 7: 'Hard', 9: 'Very hard', 10: 'All out' };
  const LISTS = { workouts: { data: 'workouts', draw: 'wl-hist' }, runs: { data: 'run_log', draw: 'run-hist' } };

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (cls, text) => { const b = mk('button', cls, text); b.type = 'button'; return b; };
  const attr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };

  // 1 to 10, or 0 for no score.
  const of = (x) => { const n = x && x.effort; return Number.isInteger(n) && n >= 1 && n <= 10 ? n : 0; };
  const word = (n) => WORDS[n] || '';
  const label = (n) => 'Effort ' + n + ', ' + word(n);

  const find = (coll, id) => {
    const D = dash.data(LISTS[coll].data);
    return D.status === 'ok' && Array.isArray(D.data) ? D.data.find((r) => r && String(r.id) === id) || null : null;
  };

  // Saves a score, or null to clear it. False if the entry has gone.
  const set = (coll, id, n) => {
    const save = async () => {
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      const ref = db.doc('data/users/' + (await user.id()) + '/fitness/' + coll + '/' + id);
      if (!(await ref.get())) return false;
      await ref.update({ effort: n });
      return true;
    };
    // The workout logger saves whole entries in a queue, so a score waits its turn there.
    return coll === 'workouts' && window.bcWlRun ? window.bcWlRun(save) : save();
  };

  // The ten buttons. saved() runs after each score is kept.
  const picker = (coll, id, saved) => {
    const el = mk('div', 'ef');
    const head = mk('div', 'ef-head');
    const now = mk('span', 'ef-now');
    now.setAttribute('role', 'status');
    const clear = btn('wl-ghost ef-clear', 'Clear');
    clear.setAttribute('aria-label', 'Clear effort');
    head.append(mk('b', '', 'How hard was it?'), now, clear);
    const grid = mk('div', 'ef-grid');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'How hard was it, 1 to 10');
    let failed = false;
    const update = (doc) => {
      const n = of(doc);
      btns.forEach((b, i) => attr(b, 'aria-pressed', String(i + 1 === n)));
      const t = failed ? "That wasn't saved. Try again." : n ? n + ', ' + word(n) : '';
      if (now.textContent !== t) now.textContent = t;
      if (clear.hidden !== !n) clear.hidden = !n;
      now.classList.toggle('ef-bad', failed);
    };
    const pick = async (n) => {
      let ok = false;
      try { ok = await set(coll, id, n); } catch (e) { ok = false; }
      failed = !ok;
      update(find(coll, id));
      if (ok && n == null && document.activeElement === document.body) btns[0].focus({ preventScroll: true });
      if (ok && saved) saved();
    };
    const btns = Array.from({ length: 10 }, (x, i) => {
      const n = i + 1;
      const b = btn('ef-b');
      b.append(mk('span', 'ef-n', String(n)), mk('span', 'ef-w', UNDER[n] || ''));
      b.setAttribute('aria-label', n + ', ' + word(n));
      b.addEventListener('click', () => pick(n));
      grid.append(b);
      return b;
    });
    clear.addEventListener('click', () => pick(null));
    el.append(head, grid);
    update(find(coll, id));
    return { el, update };
  };

  // ---------- Straight after saving ----------
  // Slots under the "Saved" message: slot -> { coll, id, p }.
  const slots = new Map();
  const empty = (slot) => { if (slots.delete(slot)) slot.replaceChildren(); };
  const ask = (slot, coll, id) => {
    if (!slot) return;
    empty(slot);
    const doc = id ? find(coll, String(id)) : null;
    if (!doc || of(doc)) return;
    const p = picker(coll, String(id));
    slots.set(slot, { coll, id: String(id), p });
    slot.replaceChildren(p.el);
  };

  // ---------- In the saved lists ----------
  // The one entry whose buttons are open ('runs/<id>'). Kept here because every save rebuilds the lists.
  let open = '';
  // The button to give focus back to while the list is being rebuilt.
  let back = '';
  const row = (item, coll, doc) => {
    const id = String(doc.id);
    const key = coll + '/' + id;
    const n = of(doc);
    const b = btn('ef-open' + (n ? ' ef-has' : ''), n ? label(n) : 'Rate effort');
    b.setAttribute('aria-expanded', String(open === key));
    const redraw = () => {
      back = key;
      setTimeout(() => { if (back === key) back = ''; }, 400);
      dash.draw(LISTS[coll].draw);
    };
    b.addEventListener('click', () => { open = open === key ? '' : key; redraw(); });
    (item.querySelector('.wl-h-top') || item).append(b);
    if (back === key) setTimeout(() => { const a = document.activeElement; if (b.isConnected && (!a || a === document.body)) b.focus({ preventScroll: true }); }, 0);
    if (open !== key) return null;
    item.classList.add('ef-item');
    const p = picker(coll, id, () => { if (open === key) open = ''; redraw(); });
    p.el.classList.add('ef-inlist');
    return p.el;
  };

  const close = () => { open = ''; [...slots.keys()].forEach(empty); };

  dash.onData(() => {
    [...slots].forEach(([slot, s]) => {
      const doc = find(s.coll, s.id);
      if (doc) s.p.update(doc); else empty(slot);
    });
  });

  window.bcEffort = { of, word, label, set, ask, empty, close, row };
})();
