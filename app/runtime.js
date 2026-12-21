// Base Camp runtime: a small stand-in for the dashboard runtime the page was first written for.
// It gives the page `dash` (data, calcs, drawings) and `claude.use` (db, user, downloads),
// and keeps everything in this browser's storage, so the app works offline on the phone.
(function () {
  'use strict';

  const LS_PREFIX = 'bc.';
  const FILE_SETS = {
    lifts: 'csv',
    lift_sessions: 'json',
    runs: 'csv',
    bw_history: 'csv',
  };
  const STORE_SETS = {
    workouts: 'workouts',
    run_log: 'runs',
    weighins: 'weighins',
    swaps: 'swaps',
    food_log: 'food_log',
    foods: 'foods',
    nutrition: 'nutrition',
    meals: 'meals',
    strava_meta: 'strava',
  };
  // food_log: what was eaten (one doc per entry); foods: saved and custom foods and recipes;
  // nutrition: settings such as the calorie target; meals: meal templates (named groups of foods);
  // strava: imported runs deleted here (ignore_<id>), so a later import of the same Strava export skips them.
  const COLLECTIONS = ['workouts', 'runs', 'weighins', 'swaps', 'food_log', 'foods', 'nutrition', 'meals', 'strava'];

  // ---------- Storage ----------
  const lsGet = (k, fallback) => {
    try { const v = localStorage.getItem(LS_PREFIX + k); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
  };
  const lsSet = (k, v) => { localStorage.setItem(LS_PREFIX + k, JSON.stringify(v)); };
  const lsDel = (k) => { try { localStorage.removeItem(LS_PREFIX + k); } catch (e) { /* ignore */ } };

  const store = {};
  COLLECTIONS.forEach((c) => { const v = lsGet('store.' + c, {}); store[c] = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; });
  const files = {};
  Object.keys(FILE_SETS).forEach((id) => { files[id] = lsGet('file.' + id, null); });

  // ---------- CSV ----------
  // Cells stay text, an empty cell is null, like the original runtime.
  const parseCsv = (text) => {
    const rows = [];
    let row = [];
    let cell = '';
    let q = false;
    let i = 0;
    text = String(text || '').replace(/^\uFEFF/, '');
    while (i < text.length) {
      const ch = text[i];
      if (q) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
          q = false; i += 1; continue;
        }
        cell += ch; i += 1; continue;
      }
      if (ch === '"') { q = true; i += 1; continue; }
      if (ch === ',') { row.push(cell); cell = ''; i += 1; continue; }
      if (ch === '\r') { i += 1; continue; }
      if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i += 1; continue; }
      cell += ch; i += 1;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    const head = rows.shift() || [];
    const out = rows.filter((r) => r.length > 1 || (r[0] || '') !== '').map((r) => {
      const o = {};
      head.forEach((h, j) => { const v = r[j]; o[h] = v == null || v === '' ? null : v; });
      return o;
    });
    out.columns = head;
    return out;
  };

  // ---------- Datasets ----------
  let version = 0;
  const parsedFiles = {};
  const fileRows = (id) => {
    const raw = files[id];
    if (raw == null) return [];
    if (parsedFiles[id] && parsedFiles[id].raw === raw) return parsedFiles[id].rows;
    let rows = [];
    try { rows = FILE_SETS[id] === 'csv' ? parseCsv(raw) : JSON.parse(raw); } catch (e) { rows = []; }
    if (!Array.isArray(rows)) rows = [];
    parsedFiles[id] = { raw, rows };
    return rows;
  };
  const storeCache = {};
  const storeRows = (coll) => {
    const c = storeCache[coll];
    if (c && c.version === version) return c.rows;
    const docs = store[coll] || {};
    const rows = Object.keys(docs).sort().map((id) => Object.assign({ id }, docs[id]));
    storeCache[coll] = { version, rows };
    return rows;
  };

  const calcs = {};
  const calcCache = {};
  let calcDepth = 0;
  const rawData = (id) => {
    if (id in FILE_SETS) return fileRows(id);
    if (id in STORE_SETS) return storeRows(STORE_SETS[id]);
    if (id in calcs) {
      const c = calcCache[id];
      if (c && c.version === version) return c.value;
      if (calcDepth > 20) throw new Error('calc loop at ' + id);
      calcDepth += 1;
      let value = null;
      try {
        const args = (calcs[id].inputs || []).map((i) => rawData(i));
        value = calcs[id].fn.apply(null, args);
      } catch (e) {
        console.error('Calc ' + id + ' failed', e);
        calcDepth -= 1;
        calcCache[id] = { version, value: null, error: e };
        throw e;
      }
      calcDepth -= 1;
      calcCache[id] = { version, value };
      return value;
    }
    return undefined;
  };

  const dash = {};
  dash.colors = ['#3B6EA8', '#C27C0E', '#2E8B6A', '#B5476B', '#7A5BB0', '#5E8A2E', '#C2552E', '#4A8FA8'];
  dash.data = (id) => {
    if (id in calcs) {
      const c = calcCache[id];
      if (c && c.version === version && c.error) return { status: 'error', data: null, message: String(c.error && c.error.message || c.error) };
      try { return { status: 'ok', data: rawData(id), refreshing: false, truncated: false }; }
      catch (e) { return { status: 'error', data: null, message: String(e && e.message || e) }; }
    }
    if (id in FILE_SETS || id in STORE_SETS) {
      const rows = rawData(id);
      return { status: 'ok', data: rows, columns: rows.columns || (rows[0] ? Object.keys(rows[0]) : []), refreshing: false, truncated: false };
    }
    return { status: 'missing', data: [], message: 'No dataset called ' + id };
  };
  dash.calc = (id, def) => { calcs[id] = def; };
  dash.loader = () => {};
  dash.params = () => ({});
  dash.setParams = () => {};
  dash.resetParams = () => {};
  dash.refresh = () => {};
  dash.setLink = (name) => {
    const h = '#' + encodeURIComponent(name);
    if (location.hash !== h) location.hash = h;
  };

  // ---------- Drawings ----------
  const draws = {};
  const order = [];
  const onDataFns = [];
  const mounted = new WeakMap();
  const widths = new WeakMap();
  let started = false;

  const isShown = (el) => !el.closest('[hidden]');
  const insideOther = (el) => { const p = el.parentElement && el.parentElement.closest('[data-draw]'); return !!p; };
  const runOne = (name, el) => {
    const d = draws[name];
    if (!d) return;
    try {
      if (typeof d === 'function') { d(el); }
      else {
        let m = mounted.get(el);
        if (!m) { el.replaceChildren(); m = { made: d.mount ? d.mount(el) : undefined }; mounted.set(el, m); }
        if (d.update) d.update(el, m.made);
      }
    } catch (e) {
      console.error('Drawing ' + name + ' failed', e);
      const m = mounted.get(el);
      if (m && typeof d === 'object' && d.unmount) { try { d.unmount(el, m.made); } catch (x) { /* ignore */ } }
      mounted.delete(el);
    }
    widths.set(el, el.clientWidth);
  };
  let lastShown = new WeakSet();
  const renderAll = (onlyNew) => {
    if (!started) return;
    onDataFns.forEach((fn) => { try { fn(); } catch (e) { console.error('onData failed', e); } });
    const nowShown = new WeakSet();
    order.forEach((name) => {
      document.querySelectorAll('[data-draw="' + CSS.escape(name) + '"]').forEach((el) => {
        if (insideOther(el) || !isShown(el)) return;
        nowShown.add(el);
        observe(el);
        if (onlyNew && lastShown.has(el)) return;
        runOne(name, el);
      });
    });
    lastShown = nowShown;
  };
  dash.draw = (name, fn) => {
    if (fn === undefined) {
      if (!started) return;
      document.querySelectorAll('[data-draw="' + CSS.escape(name) + '"]').forEach((el) => { if (!insideOther(el) && isShown(el)) runOne(name, el); });
      return;
    }
    if (!(name in draws)) order.push(name);
    draws[name] = fn;
  };
  dash.onData = (fn) => { onDataFns.push(fn); if (started) { try { fn(); } catch (e) { console.error(e); } } };

  let pending = 0;
  let pendingAll = false;
  const schedule = (all) => {
    pendingAll = pendingAll || all;
    if (pending) return;
    pending = requestAnimationFrame(() => { const a = pendingAll; pending = 0; pendingAll = false; renderAll(!a); });
  };
  const changed = () => { version += 1; schedule(true); };

  // Redraw a drawing when its own width changes (rotating the phone, opening a page).
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    entries.forEach((en) => {
      const el = en.target;
      const w = el.clientWidth;
      if (widths.get(el) === w || !isShown(el)) return;
      widths.set(el, w);
      const name = el.getAttribute('data-draw');
      requestAnimationFrame(() => runOne(name, el));
    });
  }) : null;
  const observed = new WeakSet();
  const observe = (el) => { if (ro && !observed.has(el)) { observed.add(el); ro.observe(el); } };

  // A page or section that comes out of `hidden` gets its drawings drawn.
  const mo = new MutationObserver((list) => {
    if (list.some((m) => m.attributeName === 'hidden')) schedule(false);
  });

  const start = () => {
    started = true;
    renderAll(false);
    mo.observe(document.body, { attributes: true, attributeFilter: ['hidden'], subtree: true });
    window.addEventListener('resize', () => schedule(true));
    // The day can change while the app sits open in the background.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) changed(); });
  };

  // ---------- claude.use ----------
  const parsePath = (path) => {
    const m = /^data\/users\/[^/]+\/fitness\/([^/]+)\/(.+)$/.exec(String(path));
    if (!m || !COLLECTIONS.includes(m[1])) throw new Error('Unknown path ' + path);
    return { coll: m[1], id: m[2] };
  };
  const saveColl = (coll) => {
    try { lsSet('store.' + coll, store[coll]); }
    catch (e) { throw new Error('Could not save on this phone: ' + (e && e.message || e)); }
  };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const deepMerge = (a, b) => {
    const out = Object.assign({}, a);
    Object.keys(b).forEach((k) => {
      const v = b[k];
      if (v && typeof v === 'object' && v.__delete__ === true) { delete out[k]; return; }
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]) ? deepMerge(out[k], v) : v;
    });
    return out;
  };
  const listeners = [];
  const notify = (coll, id) => { const d = store[coll][id]; listeners.forEach((fn) => { try { fn(coll, id, d === undefined ? null : clone(d)); } catch (e) { console.error(e); } }); };
  const db = {
    // Many writes at once (a run import): each collection is saved once and the page redraws once,
    // instead of once per doc. ops: [{ path, data }], data null = delete. All or nothing on this phone.
    async writeMany(ops) {
      const list = (Array.isArray(ops) ? ops : []).map((o) => Object.assign(parsePath(o.path), { data: o.data == null ? null : clone(o.data) }));
      if (!list.length) return 0;
      const before = {};
      list.forEach(({ coll }) => { if (!before[coll]) before[coll] = Object.assign({}, store[coll]); });
      list.forEach(({ coll, id, data }) => { if (data == null) delete store[coll][id]; else store[coll][id] = data; });
      try { Object.keys(before).forEach(saveColl); }
      catch (e) { Object.keys(before).forEach((c) => { store[c] = before[c]; try { saveColl(c); } catch (x) { /* as it was */ } }); throw e; }
      changed();
      list.forEach(({ coll, id }) => notify(coll, id));
      return list.length;
    },
    doc(path) {
      const { coll, id } = parsePath(path);
      return {
        id,
        async get() { const d = store[coll][id]; return d ? { exists: true, id, data: clone(d) } : null; },
        async set(data) { const prev = store[coll][id]; store[coll][id] = clone(data); try { saveColl(coll); } catch (e) { if (prev) store[coll][id] = prev; else delete store[coll][id]; throw e; } changed(); notify(coll, id); },
        async update(data) { const prev = store[coll][id]; store[coll][id] = deepMerge(prev || {}, clone(data)); try { saveColl(coll); } catch (e) { if (prev) store[coll][id] = prev; else delete store[coll][id]; throw e; } changed(); notify(coll, id); },
        async delete() { const prev = store[coll][id]; delete store[coll][id]; try { saveColl(coll); } catch (e) { if (prev) store[coll][id] = prev; throw e; } changed(); notify(coll, id); },
      };
    },
  };
  const user = { async id() { return 'me'; } };

  const saveFile = async (file) => {
    const name = String(file.filename || 'export.txt');
    const type = /\.json$/i.test(name) ? 'application/json' : /\.csv$/i.test(name) ? 'text/csv' : 'text/plain';
    const blob = new Blob([file.data], { type });
    // On a phone the share sheet is the reliable way to keep a file (Save to Files, AirDrop, mail).
    try {
      const f = new File([blob], name, { type });
      if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: name }); return; }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const downloads = { save: saveFile };

  window.claude = {
    async use(name) {
      if (name === 'db') return db;
      if (name === 'user') return user;
      if (name === 'downloads') return downloads;
      return null;
    },
  };
  window.dash = dash;

  // ---------- Backup and restore ----------
  const backup = () => {
    const out = { app: 'basecamp', version: 1, exportedAt: new Date().toISOString(), files: {}, store: {} };
    Object.keys(FILE_SETS).forEach((id) => { if (files[id] != null) out.files[id] = files[id]; });
    COLLECTIONS.forEach((c) => { out.store[c] = store[c]; });
    return out;
  };
  const restore = (obj) => {
    if (!obj || obj.app !== 'basecamp' || typeof obj !== 'object') throw new Error("That file isn't a Base Camp backup.");
    const nextFiles = {};
    // A history file the backup doesn't have at all is kept as it is, the same as collections below.
    Object.keys(FILE_SETS).forEach((id) => { const has = obj.files && Object.prototype.hasOwnProperty.call(obj.files, id); const v = has ? obj.files[id] : files[id]; nextFiles[id] = typeof v === 'string' ? v : null; });
    const nextStore = {};
    // A collection the file doesn't have at all (such as food in a backup made before the food page) is kept as it is.
    COLLECTIONS.forEach((c) => { const has = obj.store && Object.prototype.hasOwnProperty.call(obj.store, c); const v = has ? obj.store[c] : store[c]; nextStore[c] = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; });
    const old = backup();
    try {
      Object.keys(nextFiles).forEach((id) => { if (nextFiles[id] == null) lsDel('file.' + id); else lsSet('file.' + id, nextFiles[id]); });
      COLLECTIONS.forEach((c) => lsSet('store.' + c, nextStore[c]));
    } catch (e) {
      Object.keys(FILE_SETS).forEach((id) => { if (old.files[id] == null) lsDel('file.' + id); else lsSet('file.' + id, old.files[id]); });
      COLLECTIONS.forEach((c) => lsSet('store.' + c, old.store[c]));
      throw new Error('Not enough room on this phone to restore that backup.');
    }
    Object.assign(files, nextFiles);
    COLLECTIONS.forEach((c) => { store[c] = nextStore[c]; });
    changed();
    // Listeners get what was here before, so sync can send deletions for items the backup doesn't have.
    restoreListeners.forEach((fn) => { try { fn(old); } catch (e) { console.error(e); } });
  };
  const restoreListeners = [];

  // ---------- For sync ----------
  // Every saved item as {coll, id, data}; the history files use coll '_file' and data {text}.
  const allDocs = () => {
    const out = [];
    COLLECTIONS.forEach((c) => Object.keys(store[c]).forEach((id) => out.push({ coll: c, id, data: clone(store[c][id]) })));
    Object.keys(FILE_SETS).forEach((id) => { if (files[id] != null) out.push({ coll: '_file', id, data: { text: files[id] } }); });
    return out;
  };
  // Changes from the server: [{coll, id, data, deleted}]. Saved without being sent back.
  const applyRemote = (rows) => {
    const touched = new Set();
    rows.forEach((r) => {
      if (r.coll === '_file') {
        if (!(r.id in FILE_SETS)) return;
        files[r.id] = r.deleted || !r.data ? null : String(r.data.text == null ? '' : r.data.text);
        touched.add('file.' + r.id);
      } else if (COLLECTIONS.includes(r.coll)) {
        if (r.deleted || r.data == null) delete store[r.coll][r.id]; else store[r.coll][r.id] = r.data;
        touched.add('store.' + r.coll);
      }
    });
    if (!touched.size) return 0;
    touched.forEach((k) => {
      if (k.startsWith('file.')) { const id = k.slice(5); if (files[id] == null) lsDel(k); else lsSet(k, files[id]); }
      else lsSet(k, store[k.slice(6)]);
    });
    changed();
    return rows.length;
  };
  const counts = () => ({
    workouts: Object.keys(store.workouts).length,
    runs: Object.keys(store.runs).length,
    weighins: Object.keys(store.weighins).length,
    food: Object.keys(store.food_log).length,
    history: files.lifts != null,
  });
  window.baseCamp = {
    backup, restore, counts, saveFile, start, allDocs, applyRemote, collections: COLLECTIONS.slice(),
    onLocalChange: (fn) => listeners.push(fn),
    onRestore: (fn) => restoreListeners.push(fn),
  };
})();
