// Base Camp food log: a Cronometer-style diary with barcode scanning and search (Open Food Facts),
// your own foods and recipes for anything not in the database, and a daily calorie and protein target
// that goes up on run days. Everything is saved like the rest of the app, so it syncs and backs up too.
(function () {
  'use strict';
  const root = document.getElementById('food-app');
  if (!root || !window.dash || !window.claude) return;

  // ---------- Constants ----------
  const OFF = 'https://world.openfoodfacts.org';
  const OFF_UK = 'https://uk.openfoodfacts.org';
  const SEARCH = 'https://search.openfoodfacts.org/search';
  const OFF_FIELDS = 'code,product_name,product_name_en,generic_name,brands,quantity,serving_size,serving_quantity,product_quantity,product_quantity_unit,nutrition_data_per,nutriments';
  const MEALS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snacks', 'Snacks']];
  const MEAL_NAME = Object.fromEntries(MEALS);
  // key, label, unit. Values are per 100 g (or 100 ml) on a food, and totals on a diary entry.
  const NUTS = [['kcal', 'Calories', 'kcal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbs', 'g'], ['fat', 'Fat', 'g'], ['fiber', 'Fibre', 'g'], ['sugar', 'Sugar', 'g'], ['salt', 'Salt', 'g']];
  const DEFAULTS = { kcal: 2500, protein: 170, fat: 75, runBonus: true, perKm: 70, smart: true, rate: 0.5 };

  // ---------- Small helpers ----------
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const btn = (text, cls, fn) => { const b = mk('button', cls || 'ft-btn', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; };
  const pad2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  const todayStr = () => ymd(new Date());
  const addDays = (ds, n) => { const [y, m, d] = ds.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };
  const dayLabel = (ds) => {
    const t = todayStr();
    if (ds === t) return 'Today';
    if (ds === addDays(t, -1)) return 'Yesterday';
    if (ds === addDays(t, 1)) return 'Tomorrow';
    const [y, m, d] = ds.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  };
  // Accepts "12,5" as well as "12.5". Empty gives null; anything else that isn't a number gives NaN.
  // "1,200" (thousands) is 1200; "1,5" (a decimal comma) is 1.5.
  const num = (v) => {
    let s = String(v == null ? '' : v).trim().replace(/\s+/g, '');
    if (s === '') return null;
    s = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    return /^\d*\.?\d+$|^\d+\.$/.test(s) ? Number(s) : NaN;
  };
  const fmtInt = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString('en-GB'));
  const fmtG = (v) => { if (v == null || !isFinite(v)) return '—'; const a = Math.abs(v); return a >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10); };
  const fmtAmt = (v) => { const r = Math.round(v * 100) / 100; return String(r); };
  // "170 g", "150 ml", or "2 × 1 slice" for servings.
  const amtLabel = (qty, unit) => (qty == null || !unit ? '' : unit === 'g' || unit === 'ml' ? fmtAmt(qty) + ' ' + unit : fmtAmt(qty) + ' × ' + unit);
  const nutVal = (n, k) => (n && n[k] != null && isFinite(n[k]) ? Number(n[k]) : null);
  const scale = (per100, grams) => { const o = {}; NUTS.forEach(([k]) => { const v = nutVal(per100, k); o[k] = v == null ? null : v * grams / 100; }); return o; };
  const addN = (a, b) => { const o = Object.assign({}, a); NUTS.forEach(([k]) => { const v = nutVal(b, k); if (v != null) o[k] = (o[k] || 0) + v; }); return o; };
  const uid36 = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const isOnline = () => navigator.onLine !== false;

  // ---------- Data ----------
  let dbp = null;
  const getDb = () => {
    if (!dbp) dbp = (async () => { const db = await window.claude.use('db'); const u = await window.claude.use('user'); return { db, uid: await u.id() }; })();
    return dbp;
  };
  const docPath = (uid, coll, id) => 'data/users/' + uid + '/fitness/' + coll + '/' + id;
  const put = async (coll, id, data) => { const { db, uid } = await getDb(); await db.doc(docPath(uid, coll, id)).set(data); };
  const drop = async (coll, id) => { const { db, uid } = await getDb(); await db.doc(docPath(uid, coll, id)).delete(); };
  const rows = (id) => { try { const r = window.dash.data(id); return r && r.status === 'ok' && Array.isArray(r.data) ? r.data : []; } catch (e) { return []; } };
  const settings = () => { const s = rows('nutrition').find((r) => r.id === 'settings') || {}; return Object.assign({}, DEFAULTS, s); };
  const entriesFor = (ds) => rows('food_log').filter((e) => e.date === ds);
  const foodsById = () => { const m = new Map(); rows('foods').forEach((f) => m.set(f.id, f)); return m; };
  const totalOf = (list) => list.reduce((acc, e) => addN(acc, e.n), {});

  // Target for a day: the base, plus calories for the run (the logged run if there is one, else the planned one).
  const targetFor = (ds) => {
    const s = settings();
    // The smart target (app/coach.js) sets the base each Monday; otherwise it's the fixed target.
    let smart = null;
    try { smart = s.smart !== false && window.bcCoach ? window.bcCoach.baseFor(ds) : null; } catch (e) { smart = null; }
    const base = smart || Number(s.kcal) || DEFAULTS.kcal;
    let km = 0;
    let src = '';
    const logged = rows('all_runs').filter((r) => String(r.date).slice(0, 10) === ds).reduce((a, r) => a + (Number(r.distance_km) || 0), 0);
    if (logged > 0) { km = logged; src = 'run'; } else if (window.bcPlan && ds >= todayStr()) { km = Number(window.bcPlan.runKm(ds)) || 0; src = km ? 'planned run' : ''; }
    const extra = s.runBonus && km > 0 ? Math.round(km * (Number(s.perKm) || 0) / 10) * 10 : 0;
    const kcal = base + extra;
    const protein = Number(s.protein) || DEFAULTS.protein;
    const fat = Number(s.fat) || DEFAULTS.fat;
    // Carbs fill whatever calories protein and fat leave, so they rise on run days and follow the smart target.
    const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4 / 5) * 5);
    return { base, extra, km, src, kcal, protein, fat, carbs, smart: !!smart };
  };

  // ---------- Open Food Facts ----------
  const fetchJson = async (url, ms) => {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ms || 12000) : 0;
    try {
      const res = await fetch(url, ctl ? { signal: ctl.signal } : undefined);
      if (res.status === 429) { const e = new Error('busy'); e.busy = true; throw e; }
      if (res.status >= 500) { const e = new Error('down'); e.down = true; throw e; }
      if (!res.ok && res.status !== 404) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { if (timer) clearTimeout(timer); }
  };
  const textOf = (v) => {
    if (v == null) return '';
    if (Array.isArray(v)) return v.filter(Boolean).join(', ');
    if (typeof v === 'object') return String(v.en || v.main || Object.values(v)[0] || '');
    return String(v);
  };
  // An Open Food Facts product as a Base Camp food (values per 100 g or 100 ml).
  const fromOff = (p) => {
    if (!p) return null;
    const n = p.nutriments || {};
    const g = (k) => { const v = n[k]; if (v === '' || v == null) return null; const x = typeof v === 'string' ? Number(v) : v; return x == null || !isFinite(x) ? null : Number(x); };
    let kcal = g('energy-kcal_100g');
    if (kcal == null) { const kj = g('energy-kj_100g') != null ? g('energy-kj_100g') : g('energy_100g'); if (kj != null) kcal = kj / 4.184; }
    const per = p.nutrition_data_per === '100ml' || /^(ml|cl|l)$/i.test(String(p.product_quantity_unit || '')) ? 'ml' : 'g';
    const servings = [];
    const sq = Number(p.serving_quantity);
    if (sq > 0 && sq < 5000) servings.push({ label: textOf(p.serving_size) || '1 serving', g: sq });
    const pq = Number(p.product_quantity);
    if (pq > 0 && pq <= 3000 && pq !== sq) servings.push({ label: 'Whole pack' + (p.quantity ? ', ' + textOf(p.quantity) : ''), g: pq });
    const name = textOf(p.product_name) || textOf(p.product_name_en) || textOf(p.generic_name) || 'Unnamed product';
    return {
      id: 'off_' + String(p.code || ''), source: 'off', barcode: String(p.code || ''), name, brand: textOf(p.brands).split(',')[0].trim(), per,
      n: { kcal, protein: g('proteins_100g'), carbs: g('carbohydrates_100g'), fat: g('fat_100g'), fiber: g('fiber_100g'), sugar: g('sugars_100g'), salt: g('salt_100g') },
      servings,
    };
  };
  const lookupBarcode = async (code) => {
    // 12-digit UPC codes are stored with a leading 0 too, so try both forms.
    const tries = [code];
    if (code.length === 12) tries.push('0' + code);
    if (code.length === 13 && code[0] === '0') tries.push(code.slice(1));
    for (const c of tries) {
      let j = null;
      try { j = await fetchJson(OFF + '/api/v2/product/' + encodeURIComponent(c) + '.json?fields=' + OFF_FIELDS); }
      catch (e) { if (e && e.busy) throw e; j = await fetchJson(OFF_UK + '/api/v2/product/' + encodeURIComponent(c) + '.json?fields=' + OFF_FIELDS); }
      if (j && j.status === 1 && j.product) return fromOff(Object.assign({ code: c }, j.product));
    }
    return null;
  };
  const searchOff = async (q) => {
    const fields = '&page_size=25&fields=' + OFF_FIELDS;
    const sal = async (query) => {
      const j = await fetchJson(SEARCH + '?q=' + encodeURIComponent(query) + '&langs=en' + fields, 7000);
      return Array.isArray(j && j.hits) ? j.hits : null;
    };
    let hits = null;
    try {
      hits = await sal(q + ' countries_tags:"en:united-kingdom"');
      if (hits && !hits.length) hits = await sal(q);
    } catch (e) { if (e && e.busy) throw e; hits = null; }
    if (hits == null) {
      const j = await fetchJson(OFF_UK + '/cgi/search.pl?search_terms=' + encodeURIComponent(q) + '&search_simple=1&action=process&json=1' + fields);
      hits = Array.isArray(j && j.products) ? j.products : [];
    }
    return hits.map(fromOff).filter((f) => f && f.barcode && f.n.kcal != null);
  };

  // ---------- Barcode scanner ----------
  let zxingP = null;
  const loadZxing = () => {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    if (!zxingP) {
      zxingP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'vendor/zxing.min.js';
        s.onload = () => (window.ZXing ? resolve(window.ZXing) : reject(new Error('Scanner did not load')));
        s.onerror = () => { zxingP = null; reject(new Error('Scanner did not load')); };
        document.head.append(s);
      });
    }
    return zxingP;
  };
  const validCode = (c) => /^\d{8,14}$/.test(c);
  // GS1 check digit, so a misread (or part of a barcode read as a shorter one) is thrown away.
  const checksumOk = (c) => {
    if (!/^\d{8}$|^\d{12,14}$/.test(c)) return false;
    const d = c.split('').map(Number);
    const check = d.pop();
    let sum = 0;
    d.reverse().forEach((x, i) => { sum += x * (i % 2 === 0 ? 3 : 1); });
    return (10 - (sum % 10)) % 10 === check;
  };
  const openScanner = (onCode) => {
    const ov = mk('div', 'fd-scan');
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', 'Scan a barcode');
    const video = mk('video', 'fd-scan-video');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('autoplay', '');
    video.setAttribute('muted', '');
    video.muted = true;
    video.playsInline = true;
    const frame = mk('div', 'fd-scan-frame');
    const top = mk('div', 'fd-scan-top');
    const msg = mk('p', 'fd-scan-msg', 'Starting the camera…');
    const close = btn('Close', 'fd-scan-close');
    top.append(msg, close);
    const manual = mk('form', 'fd-scan-manual');
    const inp = mk('input', 'ft-input');
    inp.inputMode = 'numeric'; inp.placeholder = 'Or type the barcode number'; inp.autocomplete = 'off';
    inp.setAttribute('aria-label', 'Barcode number');
    const go = btn('Look up', 'ft-btn'); go.type = 'submit';
    manual.append(inp, go);
    ov.append(video, frame, top, manual);
    document.body.append(ov);
    let stream = null;
    let done = false;
    let timer = 0;
    const stop = () => {
      done = true;
      clearTimeout(timer);
      try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ }
      try { video.pause(); video.srcObject = null; } catch (e) { /* ignore */ }
      ov.remove();
      document.removeEventListener('keydown', onKey);
    };
    const finish = (code) => { if (done) return; stop(); if (navigator.vibrate) { try { navigator.vibrate(40); } catch (e) { /* ignore */ } } onCode(code); };
    const onKey = (e) => { if (e.key === 'Escape') stop(); };
    document.addEventListener('keydown', onKey);
    close.addEventListener('click', stop);
    manual.addEventListener('submit', (e) => {
      e.preventDefault();
      const c = inp.value.replace(/\s+/g, '');
      if (validCode(c)) finish(c); else msg.textContent = 'A barcode is 8 to 14 digits. Check the number and try again.';
    });
    // A code counts once it's read the same way twice in a row (three times for short 8-digit codes,
    // which can be read off part of a longer barcode).
    let last = '';
    let hits = 0;
    const seen = (c) => {
      if (!checksumOk(c)) return;
      if (c === last) hits += 1; else { last = c; hits = 1; }
      if (hits >= (c.length === 8 ? 3 : 2)) finish(c);
    };
    const showErr = (e) => {
      if (done) return;
      const name = e && e.name;
      msg.textContent = name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Camera access is blocked. Allow the camera for this app (iPhone: Settings > Safari > Camera), or type the barcode number below.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'No camera found. Type the barcode number below.'
          : "The camera didn't start (" + (e && e.message || e) + '). Type the barcode number below.';
    };
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = "This browser can't use the camera here. Type the barcode number below."; return stop; }
    // Ask for the camera straight away (iPhone is happier when it follows the tap), and load the reader alongside.
    const camP = navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    const zxP = loadZxing().catch(() => null);
    (async () => {
      try {
        stream = await camP;
        if (done) { stream.getTracks().forEach((t) => t.stop()); return; }
        // Focus up close where the phone allows it.
        try { const tr = stream.getVideoTracks()[0]; const caps = tr.getCapabilities ? tr.getCapabilities() : {}; if (caps.focusMode && caps.focusMode.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) { /* optional */ }
        video.srcObject = stream;
        try { await video.play(); } catch (e) { /* autoplay muted should work; frames are still read below */ }
        const native = typeof window.BarcodeDetector === 'function' ? await (async () => { try { const f = await window.BarcodeDetector.getSupportedFormats(); return f.includes('ean_13') ? new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'].filter((x) => f.includes(x)) }) : null; } catch (e) { return null; } })() : null;
        const Z = native ? null : await zxP;
        if (done) return;
        if (!native && !Z) { msg.textContent = "The barcode reader didn't load. Check your connection, or type the barcode number below."; return; }
        if (msg.textContent === 'Starting the camera…') msg.textContent = 'Hold the barcode inside the box, about a hand\u2019s width away.';
        let reader = null;
        if (Z) {
          const hints = new Map();
          const F = Z.BarcodeFormat;
          hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.UPC_A, F.EAN_8, F.UPC_E]);
          hints.set(Z.DecodeHintType.TRY_HARDER, true);
          reader = new Z.MultiFormatReader();
          reader.setHints(hints);
        }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        let n = 0;
        const tick = async () => {
          if (done) return;
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          if (vw && vh && video.readyState >= 2) {
            n += 1;
            try {
              if (native) {
                const found = await native.detect(video);
                found.forEach((b) => seen(String(b.rawValue || '').trim()));
              } else {
                // Read the middle band of the picture (where the box is), alternating a tight and a wider crop.
                const wide = n % 2 === 0;
                const cw = Math.round(vw * (wide ? 0.95 : 0.8));
                const ch = Math.round(vh * (wide ? 0.5 : 0.3));
                const scale = Math.min(1, 1000 / cw);
                canvas.width = Math.round(cw * scale);
                canvas.height = Math.round(ch * scale);
                ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
                const lum = new Z.HTMLCanvasElementLuminanceSource(canvas);
                const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(lum));
                try { const r = reader.decodeWithState(bmp); seen(String(r.getText() || '').trim()); } catch (e) { /* nothing in this frame */ }
                reader.reset();
              }
            } catch (e) { /* skip the frame */ }
          }
          if (!done) timer = setTimeout(tick, native ? 120 : 80);
        };
        tick();
      } catch (e) { showErr(e); }
    })();
    return stop;
  };


  // ---------- State ----------
  // view: diary | add | food | create | recipe | settings
  const st = { view: 'diary', day: todayStr(), meal: 'breakfast', food: null, entry: null, pick: null, recipe: null, query: '', results: null, searchMsg: '', draft: null, armed: null };
  // Setting a message starts its 5 seconds on screen, even when it's the same text as the last one.
  let flashMsg = '';
  Object.defineProperty(st, 'flash', { enumerable: true, get: () => flashMsg, set: (v) => { flashMsg = v || ''; st.flashT = Date.now(); } });
  const visible = () => !root.closest('[hidden]');
  const go = (view, patch) => {
    Object.assign(st, patch || {}, { view, armed: null });
    render();
    // A quick second tap on a button shouldn't land on whatever the new view puts under the finger.
    root.style.pointerEvents = 'none';
    clearTimeout(go.t);
    go.t = setTimeout(() => { root.style.pointerEvents = ''; }, 450);
    try { const pg = document.getElementById('food'); if (pg) pg.scrollIntoView({ block: 'start' }); } catch (e) { /* scroll only */ }
  };
  const back = (msg) => { st.flash = msg || ''; if (st.pick) go('recipe', { pick: null }); else go('diary', { food: null, entry: null }); };
  const guessMeal = () => { const h = new Date().getHours(); return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 17 ? 'snacks' : h < 21 ? 'dinner' : 'snacks'; };

  // ---------- Diary ----------
  // Without a goal (goal null) the bar shows that macro's share of the day's calories instead of sitting empty.
  // A goal of 0 (protein and fat use up all the calories) still shows as "x / 0 g", full and over once you eat any.
  const bar = (label, val, goal, unit, note, share) => {
    const w = mk('div', 'fd-bar');
    const head = mk('div', 'fd-bar-h');
    const has = goal != null;
    head.append(mk('span', 'fd-bar-l', label), mk('span', 'fd-bar-v', fmtInt(val) + (has ? ' / ' + fmtInt(goal) : '') + ' ' + unit));
    const track = mk('div', 'fd-track');
    const fill = mk('div', 'fd-fill');
    const pct = !has ? Math.max(0, Math.min(1, share || 0)) : goal > 0 ? Math.max(0, Math.min(1, (val || 0) / goal)) : (val > 0 ? 1 : 0);
    if (!has) fill.classList.add('fd-share');
    fill.style.width = (pct * 100).toFixed(1) + '%';
    if (has && val > 0 && val > goal * 1.05) fill.classList.add('fd-over');
    track.append(fill);
    w.append(head, track);
    if (note) w.append(mk('div', 'fd-bar-n', note));
    return w;
  };
  const entryRow = (e) => {
    const r = mk('button', 'fd-row');
    r.type = 'button';
    const left = mk('span', 'fd-row-main');
    left.append(mk('span', 'fd-row-name', e.name || 'Food'));
    const sub = [amtLabel(e.qty, e.unit), e.brand || ''].filter(Boolean).join(' · ');
    if (sub) left.append(mk('span', 'fd-row-sub', sub));
    const right = mk('span', 'fd-row-num');
    right.append(mk('span', 'fd-row-kcal', fmtInt(nutVal(e.n, 'kcal')) + ' kcal'));
    if (nutVal(e.n, 'protein') != null) right.append(mk('span', 'fd-row-sub', fmtG(nutVal(e.n, 'protein')) + ' g protein'));
    r.append(left, right);
    r.addEventListener('click', () => openEntry(e));
    return r;
  };
  const renderDiary = () => {
    const ds = st.day;
    const list = entriesFor(ds);
    const tot = totalOf(list);
    const T = targetFor(ds);
    const box = mk('div', 'fd');

    const nav = mk('div', 'fd-daynav');
    const prev = btn('‹', 'fd-navbtn', () => { st.day = addDays(st.day, -1); render(); });
    prev.setAttribute('aria-label', 'Previous day');
    const next = btn('›', 'fd-navbtn', () => { st.day = addDays(st.day, 1); render(); });
    next.setAttribute('aria-label', 'Next day');
    const lab = mk('span', 'fd-day', dayLabel(ds));
    nav.append(prev, lab, next);
    if (ds !== todayStr()) nav.append(btn('Today', 'fd-chip', () => { st.day = todayStr(); render(); }));
    box.append(nav);

    // A message stays up for 5 seconds, so the redraw that follows a save doesn't wipe it straight away.
    if (st.flash && Date.now() - st.flashT < 5000) {
      box.append(mk('p', 'ft-msg ft-good fd-flash', st.flash));
      clearTimeout(st.flashTimer);
      st.flashTimer = setTimeout(() => { if (st.view === 'diary' && visible()) render(); }, 5100 - (Date.now() - st.flashT));
    } else if (st.flash) flashMsg = '';
    const ub = undoBar();
    if (ub) box.append(ub);

    const card = mk('div', 'ft-card fd-sum');
    const kcal = tot.kcal || 0;
    const left = T.kcal - kcal;
    const big = mk('div', 'fd-big');
    big.append(mk('span', 'fd-big-n', fmtInt(kcal)), mk('span', 'fd-big-u', ' / ' + fmtInt(T.kcal) + ' kcal'));
    card.append(big);
    card.append(mk('div', 'fd-left' + (left < 0 ? ' fd-neg' : ''), left >= 0 ? fmtInt(left) + ' kcal left' : fmtInt(-left) + ' kcal over'));
    const ktrack = mk('div', 'fd-track fd-track-big');
    const kfill = mk('div', 'fd-fill');
    kfill.style.width = (Math.max(0, Math.min(1, kcal / T.kcal)) * 100).toFixed(1) + '%';
    if (kcal > T.kcal * 1.05) kfill.classList.add('fd-over');
    ktrack.append(kfill);
    card.append(ktrack);
    card.append(mk('p', 'ft-note', (T.smart ? 'Smart t' : 'T') + (T.extra ? 'arget ' + fmtInt(T.base) + ' + ' + fmtInt(T.extra) + ' for the ' + fmtG(T.km) + ' km ' + T.src + '.' : 'arget ' + fmtInt(T.base) + ' kcal' + (T.km ? '' : ds === todayStr() ? ', no run today' : ds > todayStr() ? ', no run planned' : ', no run') + '.')));
    const macros = mk('div', 'fd-macros');
    const kc = Math.max((tot.protein || 0) * 4 + (tot.carbs || 0) * 4 + (tot.fat || 0) * 9, tot.kcal || 0);
    const pctOf = (v, f) => (kc > 0 && v > 0 ? Math.round(v * f / kc * 100) + '% of calories' : '');
    const shareOf = (v, f) => (kc > 0 && v > 0 ? v * f / kc : 0);
    macros.append(bar('Protein', tot.protein || 0, T.protein, 'g', pctOf(tot.protein || 0, 4)), bar('Carbs', tot.carbs || 0, T.carbs, 'g', pctOf(tot.carbs || 0, 4), shareOf(tot.carbs || 0, 4)), bar('Fat', tot.fat || 0, T.fat, 'g', pctOf(tot.fat || 0, 9), shareOf(tot.fat || 0, 9)));
    card.append(macros);
    const extra = mk('p', 'ft-note fd-extra', 'Fibre ' + fmtG(tot.fiber || 0) + ' g · Sugar ' + fmtG(tot.sugar || 0) + ' g · Salt ' + fmtG(tot.salt || 0) + ' g');
    card.append(extra);
    box.append(card);

    const actions = mk('div', 'fd-actions');
    actions.append(
      btn('Scan barcode', 'ft-btn', () => { st.meal = guessMealFor(ds); scanFlow(); }),
      btn('Search food', 'ft-btn fd-btn2', () => go('add', { meal: guessMealFor(ds), pick: null, results: null, searchMsg: '' })));
    box.append(actions);

    MEALS.forEach(([key, name]) => {
      const items = list.filter((e) => (e.meal || 'snacks') === key).sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
      const sec = mk('div', 'fd-meal');
      const h = mk('div', 'fd-meal-h');
      const mt = totalOf(items);
      h.append(mk('h3', 'fd-meal-t', name), mk('span', 'fd-meal-k', items.length ? fmtInt(mt.kcal || 0) + ' kcal · ' + fmtG(mt.protein || 0) + ' g protein' : ''));
      h.append(btn('+ Add', 'fd-chip', () => go('add', { meal: key, pick: null, results: null, searchMsg: '' })));
      sec.append(h);
      const tps = templates().filter((t) => (MEAL_NAME[t.meal] ? t.meal : 'breakfast') === key);
      if (tps.length) { const tr = mk('div', 'fd-tpl-row'); tps.forEach((t) => tr.append(tplChip(t, key, ds))); sec.append(tr); }
      items.forEach((e) => sec.append(entryRow(e)));
      if (items.length) sec.append(btn('Save ' + name.toLowerCase() + ' as a template', 'fd-link fd-tpl-save', () => newTemplate(items, key)));
      if (!items.length) {
        const y = entriesFor(addDays(ds, -1)).filter((e) => (e.meal || 'snacks') === key);
        if (y.length) {
          const armed = st.armed === 'copy-' + key;
          sec.append(btn(armed ? 'Tap again to copy ' + y.length + ' item' + (y.length > 1 ? 's' : '') : "Copy yesterday's " + name.toLowerCase(), 'fd-link', async (ev) => {
            if (!armed) { st.armed = 'copy-' + key; render(); return; }
            ev.target.disabled = true;
            try {
              for (const e of y) { const c = Object.assign({}, e); delete c.id; c.date = ds; c.at = new Date().toISOString(); await put('food_log', ds + '_' + uid36(), c); }
              st.armed = null; st.flash = 'Copied ' + y.length + ' item' + (y.length > 1 ? 's' : '') + ' from yesterday.'; render();
            } catch (err) { st.armed = null; st.flash = ''; render(); }
          }));
        }
      }
      box.append(sec);
    });

    // Last 7 days, for the "7-day average" the plan talks about.
    const days = [];
    for (let i = 0; i < 7; i += 1) days.push(addDays(ds, -i));
    const byDay = days.map((d) => ({ d, t: totalOf(entriesFor(d)), n: entriesFor(d).length })).filter((x) => x.n > 0);
    const wk = mk('div', 'ft-card fd-week');
    wk.append(mk('h3', 'fd-meal-t', 'Last 7 days'));
    if (byDay.length) {
      const avgK = byDay.reduce((a, x) => a + (x.t.kcal || 0), 0) / byDay.length;
      const avgP = byDay.reduce((a, x) => a + (x.t.protein || 0), 0) / byDay.length;
      wk.append(mk('p', 'fd-week-l', 'Average ' + fmtInt(avgK) + ' kcal and ' + fmtInt(avgP) + ' g protein a day, over the ' + byDay.length + ' day' + (byDay.length > 1 ? 's' : '') + ' you logged.'));
      const strip = mk('div', 'fd-strip');
      days.slice().reverse().forEach((d) => {
        const t = totalOf(entriesFor(d));
        const tg = targetFor(d).kcal;
        const col = mk('button', 'fd-strip-c' + (d === ds ? ' fd-cur' : ''));
        col.type = 'button';
        col.setAttribute('aria-label', dayLabel(d) + ': ' + fmtInt(t.kcal || 0) + ' of ' + fmtInt(tg) + ' kcal');
        const b = mk('span', 'fd-strip-b');
        const h2 = Math.max(0, Math.min(1.25, (t.kcal || 0) / tg));
        const fillEl = mk('span', 'fd-strip-f' + ((t.kcal || 0) > tg * 1.05 ? ' fd-over' : ''));
        fillEl.style.height = (h2 / 1.25 * 100).toFixed(1) + '%';
        const line = mk('span', 'fd-strip-t');
        line.style.bottom = (100 / 1.25).toFixed(1) + '%';
        b.append(fillEl, line);
        const [y, m, dd] = d.split('-').map(Number);
        col.append(b, mk('span', 'fd-strip-d', new Date(y, m - 1, dd).toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 2)));
        col.addEventListener('click', () => { st.day = d; render(); });
        strip.append(col);
      });
      wk.append(strip);
    } else wk.append(mk('p', 'ft-note', 'Nothing logged in the last 7 days yet.'));
    box.append(wk);

    const foot = mk('div', 'fd-foot');
    foot.append(btn('My foods and recipes', 'fd-link', () => go('add', { meal: guessMealFor(ds), pick: null, results: null, searchMsg: '', query: '' })));
    foot.append(btn('Targets', 'fd-link', () => go('settings')));
    box.append(foot);
    return box;
  };
  const guessMealFor = (ds) => (ds === todayStr() ? guessMeal() : 'dinner');

  // ---------- Add food: search, scan, recents, my foods ----------
  const foodRow = (f, sub, onClick) => {
    const r = mk('button', 'fd-row');
    r.type = 'button';
    const left = mk('span', 'fd-row-main');
    left.append(mk('span', 'fd-row-name', f.name));
    const s2 = [f.brand, sub].filter(Boolean).join(' · ');
    if (s2) left.append(mk('span', 'fd-row-sub', s2));
    const right = mk('span', 'fd-row-num');
    const k = nutVal(f.n, 'kcal');
    right.append(mk('span', 'fd-row-kcal', k == null ? '—' : fmtInt(k) + ' kcal'), mk('span', 'fd-row-sub', 'per 100 ' + (f.per === 'ml' ? 'ml' : 'g')));
    r.append(left, right);
    r.addEventListener('click', onClick || (() => openFood(f)));
    return r;
  };
  const recentFoods = () => {
    const fm = foodsById();
    const seen = new Set();
    const out = [];
    rows('food_log').slice().sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).forEach((e) => {
      if (!e.per100 || out.length >= 25) return;
      const key = e.foodId || ('n:' + (e.name || '') + '|' + (e.brand || ''));
      if (seen.has(key)) return;
      seen.add(key);
      const f = (e.foodId && fm.get(e.foodId)) || { id: e.foodId || null, name: e.name, brand: e.brand, per: e.per || 'g', n: e.per100, servings: e.servings || [], source: e.foodId ? 'off' : 'entry' };
      out.push({ f, last: e });
    });
    return out;
  };
  const myFoods = () => { const copied = new Set(rows('foods').map((f) => f.copiedFrom).filter(Boolean)); return rows('foods').filter((f) => f.saved && !f.deleted && !copied.has(f.id)).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))); };
  const matches = (f, q) => { const t = (String(f.name || '') + ' ' + String(f.brand || '')).toLowerCase(); return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w)); };

  // ---------- Meal templates ----------
  // A template is a named group of foods with amounts (collection "meals"). Using one logs each food as its own diary entry,
  // so any one of them can still be changed. "meal" is the slot it was saved from; its button shows under that meal.
  const TPL_KEEP = ['foodId', 'name', 'brand', 'qty', 'unit', 'grams', 'per', 'per100', 'servings', 'n'];
  const templates = () => rows('meals').filter((t) => t && !t.deleted && Array.isArray(t.items) && t.items.length).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const tplItem = (e) => { const o = {}; TPL_KEEP.forEach((k) => { if (e[k] !== undefined) o[k] = e[k]; }); return JSON.parse(JSON.stringify(o)); };
  const tplTotal = (t) => totalOf(t.items || []);
  const tplSub = (t) => (t.items.length + ' item' + (t.items.length > 1 ? 's' : '') + ' · ' + fmtInt(tplTotal(t).kcal || 0) + ' kcal · ' + fmtG(tplTotal(t).protein || 0) + ' g protein');
  let undoTimer = 0;
  let lastUse = { key: '', at: 0 };
  const useTemplate = async (t, meal, ds) => {
    // A double tap shouldn't log the meal twice.
    const key = (t.id || t.name) + '|' + meal + '|' + ds;
    if (st.busy || (lastUse.key === key && Date.now() - lastUse.at < 1500)) return;
    lastUse = { key, at: Date.now() };
    st.busy = true;
    const ids = [];
    const base = Date.now();
    try {
      for (let i = 0; i < t.items.length; i += 1) {
        const doc = Object.assign(tplItem(t.items[i]), { date: ds, meal, at: new Date(base + i).toISOString(), fromTemplate: t.id || null });
        if (doc.foodId === undefined) doc.foodId = null;
        const id = ds + '_' + uid36();
        await put('food_log', id, doc);
        ids.push(id);
      }
      st.undo = { ids, day: ds, text: 'Added ' + t.name + ' to ' + MEAL_NAME[meal].toLowerCase() + ' (' + fmtInt(tplTotal(t).kcal || 0) + ' kcal).', until: Date.now() + 8000 };
    } catch (x) {
      st.undo = null;
      st.flash = '';
      for (const id of ids) { try { await drop('food_log', id); } catch (y) { /* best effort */ } }
      st.err = "Couldn't add " + t.name + ': ' + (x && x.message || x);
    }
    st.busy = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => { if (st.undo && Date.now() >= st.undo.until) { st.undo = null; if (st.view === 'diary' && visible()) render(); } }, 8100);
    if (st.view !== 'diary') go('diary', { food: null, entry: null, day: ds }); else render();
  };
  const undoBar = () => {
    if (st.err) { const p = mk('p', 'ft-msg ft-warn fd-flash', st.err); st.err = ''; return p; }
    const u = st.undo;
    if (!u || Date.now() >= u.until) { st.undo = null; return null; }
    if (u.day !== st.day) return null;
    const bar = mk('div', 'fd-undo');
    bar.append(mk('span', 'fd-undo-t', u.text), btn('Undo', 'fd-chip', async (ev) => {
      ev.target.disabled = true;
      st.undo = null;
      let bad = 0;
      for (const id of u.ids) { try { await drop('food_log', id); } catch (x) { bad += 1; } }
      st.flash = bad ? "Some items weren't removed. Tap them to delete." : 'Removed.';
      render();
    }));
    return bar;
  };
  const tplChip = (t, meal, ds) => {
    const b = btn('+ ' + t.name, 'fd-chip fd-tpl-chip', () => useTemplate(t, meal, ds));
    b.setAttribute('aria-label', 'Add ' + t.name + ' to ' + MEAL_NAME[meal].toLowerCase() + ': ' + tplSub(t));
    return b;
  };
  const openTemplate = (t) => go('template', { tpl: JSON.parse(JSON.stringify(t)) });
  const newTemplate = (items, meal) => {
    const n = MEAL_NAME[meal] || 'Meal';
    const used = new Set(templates().map((t) => String(t.name).toLowerCase()));
    let name = 'Usual ' + n.toLowerCase();
    for (let k = 2; used.has(name.toLowerCase()); k += 1) name = 'Usual ' + n.toLowerCase() + ' ' + k;
    go('template', { tpl: { name, meal, items: items.map(tplItem), isNew: true } });
  };
  const renderTemplate = () => {
    const t = st.tpl;
    const box = mk('div', 'fd');
    const head = mk('div', 'fd-head');
    head.append(btn('← Diary', 'fd-link fd-backlink', () => go('diary', { tpl: null })));
    box.append(head);
    if (!t) return box;
    head.append(mk('span', 'fd-head-t', t.isNew ? 'New meal template' : 'Edit meal template'));
    const msg = mk('p', 'ft-msg ft-warn');
    msg.hidden = true;
    const nf = mk('label', 'ft-field', 'Name');
    const name = mk('input', 'ft-input');
    name.value = t.name || ''; name.maxLength = 60; name.autocomplete = 'off';
    name.addEventListener('input', () => { t.name = name.value; });
    nf.append(name);
    const mf = mk('label', 'ft-field', 'Shows under');
    const ms = mk('select', 'dash-select');
    MEALS.forEach(([k, n]) => { const o = mk('option', '', n); o.value = k; ms.append(o); });
    ms.value = MEAL_NAME[t.meal] ? t.meal : 'breakfast';
    ms.addEventListener('change', () => { t.meal = ms.value; });
    mf.append(ms);
    const card = mk('div', 'ft-card fd-tpl');
    card.append(nf, mf);
    const tot = mk('p', 'fd-tpl-tot');
    const showTot = () => { tot.textContent = t.items.length ? 'Total ' + tplSub(t) : 'No foods left in this template.'; };
    const list = mk('div', 'fd-tpl-items');
    const drawItems = () => {
      list.replaceChildren();
      t.items.forEach((it, i) => {
        const row = mk('div', 'fd-tpl-item');
        const main = mk('span', 'fd-row-main');
        main.append(mk('span', 'fd-row-name', it.name || 'Food'));
        const kc = mk('span', 'fd-row-sub', fmtInt(nutVal(it.n, 'kcal') || 0) + ' kcal · ' + fmtG(nutVal(it.n, 'protein') || 0) + ' g protein');
        main.append(kc);
        row.append(main);
        if (it.qty > 0 && it.unit) {
          if (!it._base) Object.defineProperty(it, '_base', { value: { qty: it.qty, n: Object.assign({}, it.n), grams: it.grams }, enumerable: false });
          const q = mk('input', 'ft-input fd-tpl-q');
          q.inputMode = 'decimal'; q.value = it._raw != null ? it._raw : fmtAmt(it.qty);
          if (it._raw != null && !(num(it._raw) > 0 && num(it._raw) <= 100000)) q.classList.add('fd-bad');
          q.setAttribute('aria-label', 'Amount of ' + (it.name || 'food') + ' in ' + it.unit);
          q.addEventListener('input', () => {
            const v = num(q.value);
            Object.defineProperty(it, '_raw', { value: q.value, enumerable: false, writable: true, configurable: true });
            if (!(v > 0) || v > 100000) { q.classList.add('fd-bad'); return; }
            q.classList.remove('fd-bad');
            const b = it._base;
            const r = v / b.qty;
            const nn = {};
            NUTS.forEach(([k]) => { const x = nutVal(b.n, k); nn[k] = x == null ? null : Math.round(x * r * 1000) / 1000; });
            it.n = nn; if (b.grams > 0) it.grams = Math.round(b.grams * r * 10) / 10; it.qty = v;
            kc.textContent = fmtInt(nutVal(it.n, 'kcal') || 0) + ' kcal · ' + fmtG(nutVal(it.n, 'protein') || 0) + ' g protein';
            showTot();
          });
          row.append(q, mk('span', 'fd-tpl-u', it.unit === 'g' || it.unit === 'ml' ? it.unit : '× ' + it.unit));
        }
        const rm = btn('×', 'wl-ghost wl-x fd-tpl-x', () => { t.items.splice(i, 1); drawItems(); });
        rm.setAttribute('aria-label', 'Remove ' + (it.name || 'food'));
        row.append(rm);
        list.append(row);
      });
      showTot();
    };
    drawItems();
    card.append(list, tot);
    box.append(card);
    const save = btn('Save template', 'ft-btn', async () => {
      const nm = name.value.trim();
      if (!nm) { msg.hidden = false; msg.textContent = 'Give the template a name.'; return; }
      if (!t.items.length) { msg.hidden = false; msg.textContent = 'A template needs at least one food. Delete it instead.'; return; }
      if (list.querySelector('.fd-bad') || t.items.some((it) => it._raw != null && !(num(it._raw) > 0 && num(it._raw) <= 100000))) { msg.hidden = false; msg.textContent = 'One of the amounts isn\u2019t a number.'; return; }
      if (templates().some((x) => x.id !== t.id && String(x.name).trim().toLowerCase() === nm.toLowerCase())) { msg.hidden = false; msg.textContent = 'You already have a template called ' + nm + '.'; return; }
      save.disabled = true;
      try {
        const id = t.id || 't_' + uid36();
        const now = new Date().toISOString();
        await put('meals', id, { name: nm, meal: ms.value, items: t.items.map(tplItem), createdAt: t.createdAt || now, updatedAt: now });
        st.tpl = null;
        st.flash = (t.isNew ? 'Saved ' : 'Updated ') + nm + '. Its button is under ' + MEAL_NAME[ms.value].toLowerCase() + '.';
        go('diary');
      } catch (x) { save.disabled = false; msg.hidden = false; msg.textContent = "Couldn't save: " + (x && x.message || x); }
    });
    const acts = mk('div', 'fd-actions');
    acts.append(save);
    if (t.id) {
      const del = btn(st.armed === 'tpl-del' ? 'Tap again to delete' : 'Delete template', 'fd-link fd-danger', async () => {
        if (st.armed !== 'tpl-del') { st.armed = 'tpl-del'; del.textContent = 'Tap again to delete'; return; }
        del.disabled = true;
        try { await drop('meals', t.id); st.tpl = null; st.flash = 'Deleted ' + (t.name || 'the template') + '.'; go('diary'); }
        catch (x) { del.disabled = false; msg.hidden = false; msg.textContent = "Couldn't delete: " + (x && x.message || x); }
      });
      acts.append(del);
    }
    box.append(msg, acts);
    box.append(mk('p', 'ft-note', 'Using a template adds each food as its own entry, so you can still change one on the day. Changing the template doesn\u2019t change days you\u2019ve already logged.'));
    return box;
  };

  const renderAdd = () => {
    const box = mk('div', 'fd');
    const head = mk('div', 'fd-head');
    head.append(btn('← ' + (st.pick ? 'Recipe' : 'Diary'), 'fd-link fd-backlink', () => back()));
    head.append(mk('span', 'fd-head-t', st.pick ? 'Add an ingredient' : 'Add to ' + MEAL_NAME[st.meal].toLowerCase() + ' · ' + dayLabel(st.day)));
    box.append(head);

    if (!st.pick) {
      const mrow = mk('div', 'fd-seg');
      MEALS.forEach(([k, n]) => { const b = btn(n, 'fd-seg-b' + (st.meal === k ? ' fd-on' : ''), () => { st.meal = k; render(); }); b.setAttribute('aria-pressed', st.meal === k ? 'true' : 'false'); mrow.append(b); });
      box.append(mrow);
    }

    const form = mk('form', 'fd-search');
    const inp = mk('input', 'ft-input');
    inp.type = 'search'; inp.placeholder = 'Search foods, e.g. Warburtons bread'; inp.value = st.query; inp.autocomplete = 'off';
    inp.setAttribute('aria-label', 'Search foods'); inp.enterKeyHint = 'search';
    const sb = btn('Search', 'ft-btn'); sb.type = 'submit';
    form.append(inp, sb);
    box.append(form);

    const tools = mk('div', 'fd-tools');
    tools.append(btn('Scan barcode', 'fd-chip fd-chip-strong', () => scanFlow()));
    if (!st.pick) tools.append(btn('Quick add', 'fd-chip', () => go('create', { draft: { quick: true } })));
    tools.append(btn('Create food', 'fd-chip', () => go('create', { draft: { name: st.query || '' } })));
    if (!st.pick) tools.append(btn('New recipe', 'fd-chip', () => { st.recipe = { name: '', items: [], servings: '', weight: '' }; go('recipe'); }));
    box.append(tools);

    const out = mk('div', 'fd-results');
    box.append(out);
    const drawLocal = () => {
      out.replaceChildren();
      const q = inp.value.trim();
      if (st.searchMsg) out.append(mk('p', 'ft-note fd-smsg', st.searchMsg));
      if (q) {
        const local = [];
        const seen = new Set();
        // Foods typed in without a saved food (no id) are told apart by name and brand, and a recent food with the same name as one of My foods shows once.
        const nameKey = (f) => 'n:' + String(f.name || '').trim().toLowerCase() + '|' + String(f.brand || '').trim().toLowerCase();
        const mark = (f) => { if (f.id) seen.add(f.id); seen.add(nameKey(f)); };
        myFoods().forEach((f) => { if (matches(f, q)) { local.push(f); mark(f); } });
        recentFoods().forEach(({ f }) => { if (!(f.id && seen.has(f.id)) && !seen.has(nameKey(f)) && matches(f, q)) { local.push(f); mark(f); } });
        if (local.length) { out.append(mk('h3', 'fd-sub', 'Your foods')); local.slice(0, 15).forEach((f) => out.append(foodRow(f, f.source === 'recipe' ? 'Recipe' : f.source === 'custom' ? 'Your food' : ''))); }
        if (st.results && st.results.q === q) {
          out.append(mk('h3', 'fd-sub', 'Open Food Facts'));
          if (st.results.list.length) st.results.list.forEach((f) => out.append(foodRow(f, '')));
          else out.append(mk('p', 'ft-note', 'No matches. Try fewer words, scan the barcode, or create the food yourself.'));
          const cf = btn("Can't find it? Create \u201C" + q + '\u201D', 'fd-link', () => go('create', { draft: { name: q } }));
          out.append(cf);
        } else if (!local.length && !st.searchMsg) out.append(mk('p', 'ft-note', 'Tap Search to look it up in Open Food Facts.'));
        return;
      }
      const rec = recentFoods();
      if (rec.length) {
        out.append(mk('h3', 'fd-sub', 'Recent'));
        rec.slice(0, 12).forEach(({ f, last }) => out.append(foodRow(f, 'last ' + amtLabel(last.qty, last.unit), () => openFood(f, { qty: last.qty, unit: last.unit }))));
      }
      const tps = st.pick ? [] : templates();
      if (tps.length) {
        out.append(mk('h3', 'fd-sub', 'Meal templates'));
        tps.forEach((t) => {
          const wrap = mk('div', 'fd-tpl-line');
          const r = mk('button', 'fd-row');
          r.type = 'button';
          const left = mk('span', 'fd-row-main');
          left.append(mk('span', 'fd-row-name', t.name), mk('span', 'fd-row-sub', tplSub(t)));
          r.append(left);
          r.addEventListener('click', () => useTemplate(t, st.meal, st.day));
          r.setAttribute('aria-label', 'Add ' + t.name + ' to ' + MEAL_NAME[st.meal].toLowerCase());
          const ed = btn('Edit', 'fd-chip', () => openTemplate(t));
          ed.setAttribute('aria-label', 'Edit ' + t.name);
          wrap.append(r, ed);
          out.append(wrap);
        });
      }
      const mine = myFoods();
      out.append(mk('h3', 'fd-sub', 'My foods and recipes'));
      if (mine.length) mine.forEach((f) => out.append(foodRow(f, f.source === 'recipe' ? 'Recipe' : f.source === 'custom' ? 'Your food' : 'Saved')));
      else out.append(mk('p', 'ft-note', "Foods you create, recipes, and anything you star show up here."));
    };
    inp.addEventListener('input', () => { st.query = inp.value; st.searchMsg = ''; drawLocal(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = inp.value.trim();
      st.query = q;
      if (!q) return;
      try { inp.blur(); } catch (x) { /* ignore */ }
      if (!isOnline()) { st.searchMsg = "You're offline, so only your own foods are searched."; drawLocal(); return; }
      sb.disabled = true; sb.textContent = 'Searching…';
      st.searchMsg = '';
      try {
        const list = await searchOff(q);
        st.results = { q, list };
      } catch (err) {
        st.searchMsg = err && err.busy ? 'Open Food Facts is busy (it allows about 10 searches a minute). Wait a moment and try again.' : err && err.down ? "Open Food Facts isn't responding right now. Try again in a few minutes, or create the food yourself." : "Couldn't reach Open Food Facts. Check your connection, or create the food yourself.";
      }
      sb.disabled = false; sb.textContent = 'Search';
      if (st.view === 'add' && st.query === q) render();
    });
    drawLocal();
    if (!st.query) setTimeout(() => { if (st.view === 'add' && document.activeElement !== inp && window.matchMedia && window.matchMedia('(pointer: fine)').matches) inp.focus(); }, 50);
    return box;
  };

  // Barcode: your own foods first, then anything looked up before, then Open Food Facts.
  const scanFlow = () => {
    openScanner(async (code) => {
      const mine = rows('foods').filter((f) => f.barcode === code && !f.deleted);
      const own = mine.find((f) => f.source === 'custom') || mine.find((f) => f.source !== 'off');
      if (own) { openFood(own); return; }
      const cached = mine.find((f) => f.source === 'off');
      if (!isOnline()) {
        if (cached) { openFood(cached); return; }
        st.searchMsg = "You're offline, so barcode " + code + " can't be looked up. Try again when you're online, or create the food.";
        go('add', { results: null });
        return;
      }
      st.searchMsg = 'Looking up ' + code + '…';
      if (st.view !== 'add') go('add', { results: null }); else render();
      try {
        const f = await lookupBarcode(code);
        if (st.view !== 'add') return;
        st.searchMsg = '';
        if (f && f.n.kcal != null) { openFood(cached ? Object.assign({}, cached, f, { saved: cached.saved }) : f); return; }
        go('create', { draft: Object.assign({ barcode: code, notFound: true }, f ? { name: f.name, brand: f.brand, per: f.per, n: f.n } : {}) });
      } catch (e) {
        if (st.view !== 'add') return;
        if (cached) { st.searchMsg = ''; openFood(cached); return; }
        st.searchMsg = e && e.busy ? 'Open Food Facts is busy. Wait a moment and scan again.' : "Couldn't reach Open Food Facts to look up " + code + '. Try again, or create the food.';
        render();
      }
    });
  };

  // ---------- Food detail: amount, unit, meal ----------
  const unitsFor = (f) => {
    const base = f.per === 'ml' ? 'ml' : 'g';
    const u = [{ label: base, g: 1 }];
    (f.servings || []).forEach((s) => { if (s && s.g > 0 && s.label) u.push({ label: s.label, g: Number(s.g) }); });
    return u;
  };
  const openFood = (f, preset) => go('food', { food: f, entry: null, amount: preset || null });
  const openEntry = (e) => {
    const fm = foodsById();
    const f = (e.foodId && fm.get(e.foodId)) || null;
    if (!e.per100) { go('create', { draft: { quick: true, entry: e } }); return; }
    const food = f || { id: null, name: e.name, brand: e.brand, per: e.per || 'g', n: e.per100, servings: e.servings || [], source: 'entry' };
    go('food', { food: e.foodId && f ? f : food, entry: e, meal: e.meal || 'snacks', amount: { qty: e.qty, unit: e.unit } });
  };
  const renderFood = () => {
    const f = st.food;
    const e = st.entry;
    const box = mk('div', 'fd');
    const head = mk('div', 'fd-head');
    head.append(btn('← Back', 'fd-link fd-backlink', () => (e ? back() : go('add'))));
    box.append(head);
    const title = mk('div', 'fd-ftitle');
    title.append(mk('h3', 'fd-fname', f.name));
    const meta = [f.brand, f.source === 'recipe' ? 'Your recipe' : f.source === 'custom' ? 'Your food' : f.source === 'off' ? 'Open Food Facts' : '', f.barcode ? 'Barcode ' + f.barcode : ''].filter(Boolean).join(' · ');
    if (meta) title.append(mk('span', 'fd-row-sub', meta));
    box.append(title);
    if (nutVal(f.n, 'kcal') == null) box.append(mk('p', 'ft-msg ft-warn', "This food has no calories listed. Tap Edit food to fill them in from the label."));

    const units = unitsFor(f);
    const preset = st.amount || {};
    // The entry's own unit, if the food's servings have changed since it was logged.
    if (e && e.unit && e.qty > 0 && e.grams > 0 && !units.some((u) => u.label === e.unit)) units.push({ label: e.unit, g: e.grams / e.qty });
    const form = mk('form', 'ft-form fd-amt');
    const qf = mk('label', 'ft-field', 'Amount');
    const qty = mk('input', 'ft-input ft-input-kg');
    qty.inputMode = 'decimal'; qty.autocomplete = 'off';
    const uf = mk('label', 'ft-field ft-grow', 'Unit');
    const sel = mk('select', 'dash-select');
    units.forEach((u, i) => { const gtxt = fmtAmt(Math.round(u.g * 10) / 10) + ' ' + units[0].label; const o = mk('option', '', i === 0 || u.label.replace(/\s+/g, '').includes(gtxt.replace(/\s+/g, '')) ? u.label : u.label + (/\)\s*$/.test(u.label) ? ', ' : ' (') + gtxt + (/\)\s*$/.test(u.label) ? '' : ')')); o.value = String(i); sel.append(o); });
    let ui = Math.max(0, units.findIndex((u) => u.label === preset.unit));
    if (preset.unit == null && units.length > 1 && !e) ui = 1;
    sel.value = String(ui);
    qty.value = preset.qty != null ? String(preset.qty) : (ui === 0 ? '100' : '1');
    qf.append(qty); uf.append(sel);
    form.append(qf, uf);
    let mealSel = null;
    if (!st.pick) {
      const mf = mk('label', 'ft-field', 'Meal');
      mealSel = mk('select', 'dash-select');
      MEALS.forEach(([k, n]) => { const o = mk('option', '', n); o.value = k; mealSel.append(o); });
      mealSel.value = st.meal;
      mf.append(mealSel);
      form.append(mf);
    }
    box.append(form);

    const table = mk('div', 'fd-nut');
    const totalLine = mk('p', 'fd-total');
    const draw = () => {
      const q = num(qty.value);
      const u = units[Number(sel.value)] || units[0];
      const grams = q != null && isFinite(q) && q > 0 ? q * u.g : 0;
      const t = scale(f.n, grams);
      totalLine.replaceChildren();
      totalLine.append(mk('span', 'fd-big-n', fmtInt(t.kcal)), mk('span', 'fd-big-u', ' kcal'), mk('span', 'fd-row-sub fd-gap', grams ? (t.protein != null ? fmtG(t.protein) + ' g protein · ' : '') + fmtAmt(Math.round(grams * 10) / 10) + ' ' + units[0].label : 'enter an amount'));
      table.replaceChildren();
      const hd = mk('div', 'fd-nut-r fd-nut-h');
      hd.append(mk('span', '', ''), mk('span', '', 'This amount'), mk('span', '', 'Per 100 ' + units[0].label));
      table.append(hd);
      NUTS.forEach(([k, label, unit]) => {
        const r = mk('div', 'fd-nut-r');
        const a = nutVal(t, k);
        const p = nutVal(f.n, k);
        r.append(mk('span', '', label), mk('span', '', a == null ? '—' : (k === 'kcal' ? fmtInt(a) : fmtG(a)) + ' ' + unit), mk('span', '', p == null ? '—' : (k === 'kcal' ? fmtInt(p) : fmtG(p)) + ' ' + unit));
        table.append(r);
      });
      return { q, u, grams, t };
    };
    qty.addEventListener('input', draw);
    // Switching unit resets the amount to a sensible start: 100 g (or ml), or 1 serving.
    let lastUnit = Number(sel.value);
    sel.addEventListener('change', () => {
      const q = num(qty.value);
      const from = units[lastUnit] || units[0];
      const to = units[Number(sel.value)] || units[0];
      lastUnit = Number(sel.value);
      if (q > 0 && isFinite(q)) { const nq = q * from.g / to.g; qty.value = String(to === units[0] ? Math.round(nq) : Math.round(nq * 100) / 100); }
      else qty.value = Number(sel.value) === 0 ? '100' : '1';
      draw();
    });
    box.append(totalLine);
    const msg = mk('p', 'ft-msg ft-warn');
    msg.hidden = true;
    const act = mk('div', 'fd-actions');
    const save = btn(st.pick ? 'Add to recipe' : e ? 'Save changes' : 'Add to ' + MEAL_NAME[st.meal].toLowerCase(), 'ft-btn');
    if (mealSel) mealSel.addEventListener('change', () => { if (!e) save.textContent = 'Add to ' + MEAL_NAME[mealSel.value].toLowerCase(); });
    act.append(save);
    box.append(act, msg, table);

    const more = mk('div', 'fd-foot');
    const fm = foodsById();
    const stored = f.id ? fm.get(f.id) : null;
    const starred = !!(stored && stored.saved);
    if (f.source !== 'entry') {
      more.append(btn(starred ? '★ In My foods' : '☆ Save to My foods', 'fd-link', async (ev) => {
        ev.target.disabled = true;
        try {
          const doc = Object.assign({}, stored || foodDoc(f), { saved: !starred, updatedAt: new Date().toISOString() });
          await put('foods', f.id, cleanFood(doc));
          st.food = Object.assign({}, f, { saved: !starred });
          st.armed = null;
          st.amount = { qty: num(qty.value), unit: (units[Number(sel.value)] || units[0]).label };
          render();
        } catch (x) { ev.target.disabled = false; }
      }));
    }
    if (f.source === 'recipe') more.append(btn('Edit recipe', 'fd-link', () => { st.recipe = { id: f.id, name: f.name, items: (f.recipe && f.recipe.items || []).map((i) => Object.assign({}, i)), servings: f.recipe && f.recipe.servings || '', weight: f.recipe && f.recipe.weight || '' }; go('recipe'); }));
    else more.append(btn(f.source === 'custom' ? 'Edit food' : 'Edit food (fix the label values)', 'fd-link', () => go('create', { draft: { editOf: f, fromEntry: e || null, name: f.name, brand: f.brand, barcode: f.barcode, per: f.per, n: f.n, servings: f.servings } })));
    if (e) {
      more.append(btn(st.armed === 'del' ? 'Tap again to delete' : 'Delete from diary', 'fd-link fd-danger', async (ev) => {
        if (st.armed !== 'del') { st.armed = 'del'; ev.target.textContent = 'Tap again to delete'; return; }
        ev.target.disabled = true;
        try { await drop('food_log', e.id); back('Deleted.'); } catch (x) { msg.hidden = false; msg.textContent = "Couldn't delete: " + (x && x.message || x); ev.target.disabled = false; }
      }));
    }
    box.append(more);
    draw();

    form.addEventListener('submit', (ev) => { ev.preventDefault(); save.click(); });
    save.addEventListener('click', async () => {
      const r = draw();
      msg.hidden = true;
      if (!(r.q > 0) || !isFinite(r.q)) { msg.hidden = false; msg.textContent = 'Enter how much you had, like 150 or 1.5.'; return; }
      if (r.grams > 5000) { msg.hidden = false; msg.textContent = "That's over 5 kg. Check the amount and unit."; return; }
      if (st.pick) {
        st.recipe.dirty = true;
        st.recipe.items.push({ foodId: f.id || null, name: f.name, brand: f.brand || '', qty: r.q, unit: r.u.label, g: r.grams, per: f.per, n: f.n });
        go('recipe', { pick: null, food: null });
        return;
      }
      save.disabled = true;
      try {
        // Keep a copy of foods from Open Food Facts, so they work offline and show in Recent.
        if (f.id && f.source === 'off' && !stored) await put('foods', f.id, cleanFood(foodDoc(f)));
        const meal = mealSel ? mealSel.value : st.meal;
        const doc = {
          date: e ? e.date : st.day, meal, foodId: f.id || null, name: f.name, brand: f.brand || '', qty: r.q, unit: r.u.label, grams: Math.round(r.grams * 10) / 10,
          per: f.per || 'g', per100: cleanN(f.n), servings: (f.servings || []).slice(0, 6), n: cleanN(r.t), at: e ? e.at : new Date().toISOString(),
        };
        const id = e ? e.id : doc.date + '_' + uid36();
        await put('food_log', id, doc);
        st.meal = meal;
        back((e ? 'Updated ' : 'Added ') + f.name + ' (' + fmtInt(r.t.kcal) + ' kcal).');
      } catch (x) { save.disabled = false; msg.hidden = false; msg.textContent = "Couldn't save: " + (x && x.message || x); }
    });
    return box;
  };
  const cleanN = (n) => { const o = {}; NUTS.forEach(([k]) => { const v = nutVal(n, k); o[k] = v == null ? null : Math.round(v * 100) / 100; }); return o; };
  const foodDoc = (f) => ({ source: f.source || 'custom', name: f.name, brand: f.brand || '', barcode: f.barcode || '', per: f.per === 'ml' ? 'ml' : 'g', n: cleanN(f.n), servings: (f.servings || []).filter((s) => s && s.g > 0).slice(0, 6), saved: !!f.saved, recipe: f.recipe || null, createdAt: f.createdAt || new Date().toISOString() });
  const cleanFood = (d) => { const o = Object.assign({}, d); delete o.id; Object.keys(o).forEach((k) => { if (o[k] === undefined) delete o[k]; }); return o; };

  // ---------- Create or edit a food (and quick add) ----------
  const renderCreate = () => {
    const d = st.draft || {};
    const quick = !!d.quick;
    const box = mk('div', 'fd');
    const head = mk('div', 'fd-head');
    head.append(btn('← Back', 'fd-link fd-backlink', () => (d.entry ? back() : d.fromEntry ? openEntry(d.fromEntry) : d.editOf ? openFood(d.editOf) : go('add'))));
    head.append(mk('span', 'fd-head-t', quick ? (d.entry ? 'Edit quick add' : 'Quick add to ' + MEAL_NAME[st.meal].toLowerCase()) : d.editOf ? (d.editOf.source === 'custom' ? 'Edit your food' : 'Fix this food') : 'Create a food'));
    box.append(head);
    if (d.notFound) box.append(mk('p', 'ft-msg ft-warn', 'Barcode ' + d.barcode + " isn't in Open Food Facts" + (d.name ? ' with calories' : '') + '. Copy the values from the label and it will be found next time you scan it.'));
    else if (d.editOf && d.editOf.source !== 'custom') box.append(mk('p', 'ft-note', 'This saves your own copy. Your copy is used from now on, including when you scan this barcode.'));
    else if (quick) box.append(mk('p', 'ft-note', "For a meal out or anything you only know the calories of. Fill in what you know."));
    else box.append(mk('p', 'ft-note', 'Copy the values from the label. You can enter them per 100 g, per 100 ml or per serving.'));

    const form = mk('form', 'fd-cform');
    const field = (label, name, val, opts) => {
      const l = mk('label', 'ft-field' + (opts && opts.grow ? ' ft-grow' : ''), label);
      const i = mk('input', 'ft-input' + (opts && opts.small ? ' ft-input-kg' : ''));
      i.name = name; i.autocomplete = 'off';
      if (opts && opts.num) i.inputMode = 'decimal';
      if (opts && opts.ph) i.placeholder = opts.ph;
      i.value = val == null ? '' : String(val);
      l.append(i);
      return l;
    };
    const r1 = mk('div', 'ft-form');
    const ed = d.entry || {};
    r1.append(field('Name', 'name', quick ? (ed.name || d.name || '') : d.name || '', { grow: true, ph: quick ? 'e.g. Nando\'s chicken wrap' : 'e.g. Mum\'s lasagne' }));
    if (!quick) { r1.append(field('Brand (optional)', 'brand', d.brand || '', { grow: true })); r1.append(field('Barcode (optional)', 'barcode', d.barcode || '', { ph: 'digits' })); }
    form.append(r1);

    let basisSel = null;
    let servRow = null;
    if (!quick) {
      const r2 = mk('div', 'ft-form');
      const bl = mk('label', 'ft-field', 'Values are per');
      basisSel = mk('select', 'dash-select');
      basisSel.name = 'basis';
      [['g', '100 g'], ['ml', '100 ml'], ['serving', '1 serving']].forEach(([v, t]) => { const o = mk('option', '', t); o.value = v; basisSel.append(o); });
      basisSel.value = d.per === 'ml' ? 'ml' : 'g';
      bl.append(basisSel);
      r2.append(bl);
      servRow = mk('div', 'ft-form fd-serv');
      const sv = (d.servings || [])[0] || {};
      servRow.append(field('Serving name', 'sname', sv.label || '', { ph: 'e.g. 1 slice' }), field('Serving size (g or ml)', 'sg', sv.g || '', { num: true, small: true }));
      form.append(r2, servRow);
    }
    const r3 = mk('div', 'fd-ngrid');
    const n = quick ? (ed.n || {}) : (d.n || {});
    const show = (k, v) => (v == null ? '' : k === 'kcal' ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100);
    r3.append(field('Calories (kcal)', 'kcal', show('kcal', nutVal(n, 'kcal')), { num: true, small: true }));
    if (!quick) r3.append(field('or Energy (kJ)', 'kj', '', { num: true, small: true }));
    NUTS.slice(1).forEach(([k, label]) => { if (!quick || ['protein', 'carbs', 'fat'].includes(k)) r3.append(field(label + ' (g)', k, show(k, nutVal(n, k)), { num: true, small: true })); });
    form.append(r3);
    let qMeal = null;
    if (quick) {
      const mf = mk('label', 'ft-field', 'Meal');
      qMeal = mk('select', 'dash-select');
      MEALS.forEach(([k, nme]) => { const o = mk('option', '', nme); o.value = k; qMeal.append(o); });
      qMeal.value = d.entry ? d.entry.meal || 'snacks' : st.meal;
      mf.append(qMeal);
      const r4 = mk('div', 'ft-form');
      r4.append(mf);
      form.append(r4);
    }
    const msg = mk('p', 'ft-msg ft-warn');
    msg.hidden = true;
    const save = btn(quick ? (d.entry ? 'Save changes' : 'Add to ' + MEAL_NAME[st.meal].toLowerCase()) : 'Save food', 'ft-btn');
    save.type = 'submit';
    const acts = mk('div', 'fd-actions');
    acts.append(save);
    if (quick && d.entry) {
      acts.append(btn(st.armed === 'del' ? 'Tap again to delete' : 'Delete from diary', 'fd-link fd-danger', async (ev) => {
        if (st.armed !== 'del') { st.armed = 'del'; ev.target.textContent = 'Tap again to delete'; return; }
        ev.target.disabled = true;
        try { await drop('food_log', d.entry.id); back('Deleted.'); } catch (x) { ev.target.disabled = false; }
      }));
    }
    form.append(acts, msg);
    box.append(form);
    const syncBasis = () => {
      if (!basisSel) return;
      const isServ = basisSel.value === 'serving';
      servRow.querySelector('[name="sname"]').closest('label').firstChild.textContent = isServ ? 'Serving name' : 'Serving name (optional)';
      servRow.querySelector('[name="sg"]').closest('label').firstChild.textContent = isServ ? 'Serving size (g or ml)' : 'Serving size, g or ml (optional)';
    };
    if (basisSel) { basisSel.addEventListener('change', syncBasis); syncBasis(); }

    let warned = '';
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      msg.hidden = true;
      const fd = (k) => { const el = form.querySelector('[name="' + k + '"]'); return el ? el.value : ''; };
      const fail = (t) => { msg.hidden = false; msg.textContent = t; };
      const name = fd('name').trim();
      if (!name && !quick) return fail('Give the food a name.');
      const vals = {};
      for (const [k, label] of NUTS) {
        const el = form.querySelector('[name="' + k + '"]');
        if (!el) continue;
        const v = num(el.value);
        if (Number.isNaN(v)) return fail(label + " doesn't look like a number.");
        if (v != null && v < 0) return fail(label + " can't be negative.");
        vals[k] = v;
      }
      if (vals.kcal == null && !quick) {
        const kj = num(fd('kj'));
        if (kj != null && !Number.isNaN(kj) && kj >= 0) vals.kcal = kj / 4.184;
      }
      if (vals.kcal == null) {
        const p = vals.protein || 0; const c = vals.carbs || 0; const f2 = vals.fat || 0;
        if (p + c + f2 > 0) vals.kcal = p * 4 + c * 4 + f2 * 9; else return fail('Enter the calories (or kJ) from the label.');
      }
      if (quick) {
        if (!(vals.kcal > 0)) return fail('Enter the calories (more than 0).');
        if (vals.kcal > 10000) return fail('That is over 10,000 kcal. Check the number.');
        const totals = cleanN(vals);
        const doc = Object.assign({}, d.entry || {}, { date: d.entry ? d.entry.date : st.day, meal: qMeal.value, foodId: null, name: name || 'Quick add', brand: '', qty: null, unit: '', per100: null, n: totals, at: d.entry ? d.entry.at : new Date().toISOString() });
        delete doc.id;
        save.disabled = true;
        try { const id = d.entry ? d.entry.id : doc.date + '_' + uid36(); await put('food_log', id, doc); back((d.entry ? 'Updated ' : 'Added ') + doc.name + ' (' + fmtInt(totals.kcal) + ' kcal).'); } catch (x) { save.disabled = false; fail("Couldn't save: " + (x && x.message || x)); }
        return;
      }
      const basis = basisSel.value;
      const sname = fd('sname').trim();
      const sg = num(fd('sg'));
      if (Number.isNaN(sg) || (sg != null && sg <= 0)) return fail('Serving size should be a number of grams or ml.');
      if (basis === 'serving' && !(sg > 0)) return fail('Enter how many grams (or ml) one serving is, from the label.');
      const per100 = {};
      const factor = basis === 'serving' ? 100 / sg : 1;
      NUTS.forEach(([k]) => { per100[k] = vals[k] == null ? null : vals[k] * factor; });
      const code = fd('barcode').replace(/\s+/g, '');
      if (code && !validCode(code)) return fail('A barcode is 8 to 14 digits.');
      // A gentle check: per 100 g nothing is over 900 kcal (pure fat), and macros shouldn't add up to more than 100 g.
      const sum = (per100.protein || 0) + (per100.carbs || 0) + (per100.fat || 0);
      const odd = per100.kcal > 905 ? 'That is over 900 kcal per 100 g, more than pure fat.' : sum > 101 ? 'Protein, carbs and fat add up to more than 100 g per 100 g.' : '';
      if (odd && warned !== odd) { warned = odd; return fail(odd + ' Check the values (per 100 g or per serving?), then tap Save again if they are right.'); }
      const servings = [];
      if (sg > 0) servings.push({ label: sname || (basis === 'serving' ? '1 serving' : 'serving'), g: sg });
      (d.servings || []).slice(1).forEach((s) => servings.push(s));
      const editingOwn = d.editOf && d.editOf.source === 'custom';
      const id = editingOwn ? d.editOf.id : 'c_' + uid36();
      const doc = { source: 'custom', name, brand: fd('brand').trim(), barcode: code, per: basis === 'ml' ? 'ml' : basis === 'serving' && d.per === 'ml' ? 'ml' : 'g', n: cleanN(per100), servings, saved: true, createdAt: editingOwn && d.editOf.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
      if (d.editOf && !editingOwn && d.editOf.id) doc.copiedFrom = d.editOf.id;
      save.disabled = true;
      try {
        await put('foods', id, doc);
        const f = Object.assign({ id }, doc);
        st.flash = '';
        go('food', { food: f, entry: null, draft: null, amount: servings.length ? { qty: 1, unit: servings[0].label } : { qty: 100, unit: doc.per } });
      } catch (x) { save.disabled = false; fail("Couldn't save: " + (x && x.message || x)); }
    });
    setTimeout(() => { const i = form.querySelector('[name="name"]'); if (i && !i.value && window.matchMedia && window.matchMedia('(pointer: fine)').matches) i.focus(); }, 50);
    return box;
  };

  // ---------- Recipes ----------
  const renderRecipe = () => {
    const R = st.recipe || (st.recipe = { name: '', items: [], servings: '', weight: '' });
    const box = mk('div', 'fd');
    const head = mk('div', 'fd-head');
    const armedLeave = st.armed === 'leave';
    head.append(btn(armedLeave ? 'Tap again to discard' : '← Back', 'fd-link fd-backlink', () => {
      if (R.dirty && R.items.length && !armedLeave) { st.armed = 'leave'; render(); return; }
      const rid = R.id;
      st.recipe = null;
      const saved = rid && foodsById().get(rid);
      if (saved) openFood(Object.assign({}, saved, { id: rid })); else go('add');
    }));
    head.append(mk('span', 'fd-head-t', R.id ? 'Edit recipe' : 'New recipe'));
    box.append(head);
    box.append(mk('p', 'ft-note', 'Add each ingredient with how much went in. Base Camp works out the calories per serving (or per 100 g if you weigh the cooked dish).'));
    const form = mk('div', 'ft-form');
    const nl = mk('label', 'ft-field ft-grow', 'Recipe name');
    const nm = mk('input', 'ft-input'); nm.value = R.name; nm.placeholder = 'e.g. Chicken pasta bake'; nm.addEventListener('input', () => { R.name = nm.value; R.dirty = true; });
    nl.append(nm);
    const sl = mk('label', 'ft-field', 'Servings');
    const sv = mk('input', 'ft-input ft-input-kg'); sv.inputMode = 'decimal'; sv.value = R.servings; sv.placeholder = '4';
    sl.append(sv);
    const wl = mk('label', 'ft-field', 'Cooked weight, g (optional)');
    const wt = mk('input', 'ft-input ft-input-kg'); wt.inputMode = 'decimal'; wt.value = R.weight; wt.placeholder = 'weigh it';
    wl.append(wt);
    form.append(nl, sl, wl);
    box.append(form);

    const list = mk('div', 'fd-meal');
    const lh = mk('div', 'fd-meal-h');
    lh.append(mk('h3', 'fd-meal-t', 'Ingredients'));
    lh.append(btn('+ Add ingredient', 'fd-chip', () => { R.name = nm.value; R.servings = sv.value; R.weight = wt.value; go('add', { pick: { kind: 'recipe' }, results: null, searchMsg: '', query: '' }); }));
    list.append(lh);
    R.items.forEach((it, i) => {
      const row = mk('div', 'fd-row fd-row-static');
      const left = mk('span', 'fd-row-main');
      left.append(mk('span', 'fd-row-name', it.name), mk('span', 'fd-row-sub', amtLabel(it.qty, it.unit) + (it.brand ? ' · ' + it.brand : '')));
      const right = mk('span', 'fd-row-num');
      right.append(mk('span', 'fd-row-kcal', fmtInt(scale(it.n, it.g).kcal) + ' kcal'));
      const rm = btn('Remove', 'fd-link fd-danger', () => { R.name = nm.value; R.servings = sv.value; R.weight = wt.value; R.items.splice(i, 1); R.dirty = true; render(); });
      row.append(left, right, rm);
      list.append(row);
    });
    if (!R.items.length) list.append(mk('p', 'ft-note', 'No ingredients yet.'));
    box.append(list);

    const sum = mk('p', 'fd-total');
    const msg = mk('p', 'ft-msg ft-warn'); msg.hidden = true;
    const calc = () => {
      const total = R.items.reduce((a, it) => addN(a, scale(it.n, it.g)), {});
      const rawW = R.items.reduce((a, it) => a + (Number(it.g) || 0), 0);
      const s = num(sv.value); const w = num(wt.value);
      const weight = w > 0 ? w : rawW;
      const servings = s > 0 ? s : null;
      sum.replaceChildren();
      if (!R.items.length) return { total, weight, servings };
      sum.append(mk('span', 'fd-big-n', fmtInt(total.kcal || 0)), mk('span', 'fd-big-u', ' kcal in total'), mk('span', 'fd-row-sub fd-gap', servings ? fmtInt((total.kcal || 0) / servings) + ' kcal and ' + fmtG((total.protein || 0) / servings) + ' g protein per serving' : fmtInt((total.kcal || 0) / weight * 100) + ' kcal per 100 g'));
      return { total, weight, servings };
    };
    sv.addEventListener('input', () => { R.servings = sv.value; R.dirty = true; calc(); });
    wt.addEventListener('input', () => { R.weight = wt.value; R.dirty = true; calc(); });
    box.append(sum);
    const save = btn('Save recipe', 'ft-btn', async () => {
      msg.hidden = true;
      R.name = nm.value.trim();
      const c = calc();
      const fail = (t) => { msg.hidden = false; msg.textContent = t; };
      if (!R.name) return fail('Give the recipe a name.');
      if (!R.items.length) return fail('Add at least one ingredient.');
      const sN = num(sv.value); const wN = num(wt.value);
      if (Number.isNaN(sN) || Number.isNaN(wN) || (sN != null && sN <= 0) || (wN != null && wN <= 0)) return fail('Servings and cooked weight should be numbers.');
      if (!(c.weight > 0)) return fail('Add amounts to the ingredients.');
      const per100 = {};
      NUTS.forEach(([k]) => { per100[k] = c.total[k] == null ? null : c.total[k] / c.weight * 100; });
      const servings = [];
      if (c.servings) servings.push({ label: '1 serving (1/' + fmtAmt(c.servings) + ')', g: Math.round(c.weight / c.servings * 10) / 10 });
      servings.push({ label: 'Whole recipe', g: Math.round(c.weight * 10) / 10 });
      const id = R.id || 'r_' + uid36();
      const prev = foodsById().get(id);
      const doc = { source: 'recipe', name: R.name, brand: '', barcode: '', per: 'g', n: cleanN(per100), servings, saved: true, recipe: { items: R.items.map((it) => ({ foodId: it.foodId || null, name: it.name, brand: it.brand || '', qty: it.qty, unit: it.unit, g: it.g, per: it.per || 'g', n: cleanN(it.n) })), servings: c.servings, weight: wN || null }, createdAt: prev && prev.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
      save.disabled = true;
      try {
        await put('foods', id, doc);
        st.recipe = null;
        go('food', { food: Object.assign({ id }, doc), entry: null, amount: c.servings ? { qty: 1, unit: servings[0].label } : { qty: 100, unit: 'g' } });
      } catch (x) { save.disabled = false; fail("Couldn't save: " + (x && x.message || x)); }
    });
    const acts = mk('div', 'fd-actions');
    acts.append(save);
    box.append(acts, msg);
    calc();
    return box;
  };

  // ---------- Targets ----------
  const renderSettings = () => {
    const s = settings();
    const box = mk('div', 'fd');
    const head = mk('div', 'fd-head');
    head.append(btn('← Diary', 'fd-link fd-backlink', () => back()));
    head.append(mk('span', 'fd-head-t', 'Targets'));
    box.append(head);
    const C = window.bcCoach;
    let cs = null;
    try { cs = C ? C.status() : null; } catch (e) { cs = null; }
    if (cs && cs.smart) {
      const sc = mk('div', 'ft-card fd-smart');
      sc.append(mk('span', 'ft-label', 'Smart target this week'), mk('span', 'fd-big-n fd-smart-n', fmtInt(cs.base) + ' kcal'));
      sc.append(mk('p', 'ft-note', cs.learned ? 'Your maintenance is about ' + fmtInt(Math.round(cs.maint / 10) * 10) + ' kcal (' + cs.conf.toLowerCase() + ' confidence). ' + (cs.why || '') : 'Still learning your maintenance' + (cs.need ? ': it needs ' + cs.need + ' in the last 3–4 weeks' : '') + '. Until then it uses your starting target below.'));
      box.append(sc);
    }
    box.append(mk('p', 'ft-note', 'With the smart target on, your calories start at the number below and then adjust each Monday from your weigh-ins and food log, by up to 150 kcal a week, to keep you at the pace you pick. Once it has learned your maintenance, a new pace takes effect from the next Monday. On run days the target goes up by the calories per km below, using your logged run or, until you log it, the planned one. Carbs get whatever calories protein and fat leave, so they go up on run days too.'));
    const form = mk('form', 'ft-form');
    const f = (label, name, val) => { const l = mk('label', 'ft-field', label); const i = mk('input', 'ft-input ft-input-kg'); i.name = name; i.inputMode = 'decimal'; i.value = String(val); l.append(i); return l; };
    const smartOn = s.smart !== false;
    const sl = mk('label', 'ft-field fd-check');
    const sb = mk('input'); sb.type = 'checkbox'; sb.name = 'smart'; sb.checked = smartOn;
    sl.append(sb, document.createTextNode(' Smart target (adjusts weekly)'));
    const kcalField = f(smartOn ? 'Starting calories a day' : 'Calories a day', 'kcal', s.kcal);
    sb.addEventListener('change', () => { kcalField.firstChild.textContent = sb.checked ? 'Starting calories a day' : 'Calories a day'; rl.hidden = !sb.checked; });
    const rl = mk('label', 'ft-field', 'Pace');
    const rs = mk('select', 'dash-select'); rs.name = 'rate';
    const rates = C ? C.RATES : [[0.5, 'Lose 0.5% a week']];
    // A saved pace that isn't one of the options snaps to the nearest one.
    const cur = rates.reduce((a, r) => (Math.abs(r[0] - Number(s.rate)) < Math.abs(a[0] - Number(s.rate)) ? r : a), rates[0])[0];
    rates.forEach(([v, t]) => { const o = mk('option', '', t); o.value = String(v); if (v === cur) o.selected = true; rs.append(o); });
    rl.append(rs);
    rl.hidden = !smartOn;
    form.append(sl, rl, kcalField, f('Protein a day (g)', 'protein', s.protein), f('Fat a day (g)', 'fat', s.fat), f('Extra kcal per run km', 'perKm', s.perKm));
    const cl = mk('label', 'ft-field fd-check');
    const cb = mk('input'); cb.type = 'checkbox'; cb.name = 'runBonus'; cb.checked = !!s.runBonus;
    cl.append(cb, document.createTextNode(' Eat more on run days'));
    form.append(cl);
    const save = btn('Save targets', 'ft-btn'); save.type = 'submit';
    form.append(save);
    const msg = mk('p', 'ft-msg ft-warn'); msg.hidden = true;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const k = num(form.kcal.value); const p = num(form.protein.value); const ft = num(form.fat.value); const pk = num(form.perKm.value);
      if (!(k >= 1000 && k <= 6000)) { msg.hidden = false; msg.textContent = 'Calories should be between 1,000 and 6,000.'; return; }
      if (!(p != null && p >= 1 && p <= 400)) { msg.hidden = false; msg.textContent = 'Protein should be between 1 and 400 g.'; return; }
      if (!(ft != null && ft >= 1 && ft <= 300)) { msg.hidden = false; msg.textContent = 'Fat should be between 1 and 300 g.'; return; }
      // With the smart target on, this week's calories can be below the starting number, so check against both.
      const room = sb.checked && cs && cs.smart && cs.base ? Math.min(k, cs.base) : k;
      if (p * 4 + ft * 9 > room) { msg.hidden = false; msg.textContent = 'Protein and fat come to ' + fmtInt(p * 4 + ft * 9) + ' kcal, more than your ' + fmtInt(room) + ' kcal' + (room < k ? ' smart target this week' : '') + ', so there is no room for carbs. Lower protein or fat.'; return; }
      if (!(pk != null && pk >= 0 && pk <= 200)) { msg.hidden = false; msg.textContent = 'Calories per km should be between 0 and 200.'; return; }
      save.disabled = true;
      // Keep a history of target changes, so a new pace or starting target only applies from today on.
      const vals = { kcal: Math.round(k), protein: Math.round(p), fat: Math.round(ft), perKm: Math.round(pk), runBonus: cb.checked, smart: sb.checked, rate: Number(rs.value) || 0 };
      const old = rows('nutrition').find((r) => r.id === 'settings') || {};
      let hist = Array.isArray(old.hist) ? old.hist.filter((x) => x && x.from) : [];
      if (!hist.length) hist.push({ from: '2000-01-01', kcal: Number(old.kcal) || DEFAULTS.kcal, rate: old.rate != null ? Number(old.rate) : DEFAULTS.rate, perKm: old.perKm != null ? Number(old.perKm) : DEFAULTS.perKm, runBonus: old.runBonus !== false });
      const t0 = todayStr();
      hist = hist.filter((x) => x.from !== t0).concat([{ from: t0, kcal: vals.kcal, rate: vals.rate, perKm: vals.perKm, runBonus: vals.runBonus }]).slice(-40);
      try { await put('nutrition', 'settings', Object.assign(vals, { hist, updatedAt: new Date().toISOString() })); back('Targets saved.'); } catch (x) { save.disabled = false; msg.hidden = false; msg.textContent = "Couldn't save: " + (x && x.message || x); }
    });
    box.append(form, msg);
    return box;
  };

  // ---------- Render ----------
  const VIEWS = { diary: renderDiary, add: renderAdd, food: renderFood, create: renderCreate, recipe: renderRecipe, settings: renderSettings, template: renderTemplate };
  let lastDay = todayStr();
  const render = () => {
    let node;
    try { node = (VIEWS[st.view] || renderDiary)(); } catch (e) { console.error('Food page failed', e); st.view = 'diary'; node = mk('p', 'ft-msg ft-warn', 'Something went wrong on the food page. Go Home and back to try again.'); }
    root.replaceChildren(node);
  };
  // The home button shows today's calories.
  const tileSub = () => {
    const el = document.getElementById('food-tile-sub');
    if (!el) return;
    const ds = todayStr();
    const list = entriesFor(ds);
    const k = totalOf(list).kcal || 0;
    const tg = targetFor(ds).kcal;
    const txt = list.length ? (k > tg ? fmtInt(k - tg) + ' kcal over today' : fmtInt(tg - k) + ' kcal left today') : 'Calories and macros, scan barcodes';
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.toggle('ft-live', list.length > 0);
  };
  window.dash.onData(() => {
    tileSub();
    // A new day while the app sat open: move the diary on to today.
    const t = todayStr();
    if (t !== lastDay) { if (st.day === lastDay) st.day = t; lastDay = t; }
    // Only the diary redraws on new data; the other views are forms being filled in.
    if (st.view === 'diary' && visible()) render();
  });
  // Opening the page from Home always lands on the diary.
  const page = document.getElementById('food');
  if (page && typeof MutationObserver === 'function') {
    let wasHidden = page.hidden;
    new MutationObserver(() => {
      if (wasHidden && !page.hidden) { if (st.view !== 'diary' && !st.recipe) { st.view = 'diary'; } if (st.view === 'diary') st.day = todayStr(); render(); }
      wasHidden = page.hidden;
    }).observe(page, { attributes: true, attributeFilter: ['hidden'] });
  }
  render();
  tileSub();
  window.bcFood = { state: st, render, fromOff, targetFor };
})();
