// Run import: saves runs read from a Strava data export (zip) or loose watch files (.fit/.gpx/.tcx) into the
// 'runs' collection, one doc per run, id strava_<activity id> (or gps_<local start> for a file with no Strava id).
// Every page that reads runs (week plan, calendar, food, check-in, export, Runs page) reads that collection
// through all_runs, so imported runs count the same as logged ones.
//
// - Re-importing a newer export only adds what's new: ids already here (with their GPS detail) are skipped.
// - His type and notes are never overwritten (typeSource 'user' wins; notes are kept).
// - A run he logged by hand that matches an imported run (same day, about the same distance) is folded into it:
//   the imported distance, time and detail, his type and notes. The hand-logged doc is deleted through the
//   store so the deletion syncs; a copy stays in mergedFrom.
// - An imported run he deletes is remembered in the 'strava' collection (ignore_<id>), so it never comes back.
//
// Needs window.bcRunFiles (app/runfiles.js), and window.bcRunMatch / window.bcPlan / window.bcOpenRun from index.html.
(function () {
  'use strict';
  const bc = window.baseCamp;
  if (!bc || !window.dash) return;
  const dash = window.dash;

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const setHid = (e, v) => { v = !!v; if (e.hidden !== v) e.hidden = v; };
  const CHUNK = 100;
  const later = () => new Promise((res) => setTimeout(res, 0));

  // ---------- Store access ----------
  let dbP = null;
  const getDb = () => {
    dbP = dbP || Promise.all([claude.use('db'), claude.use('user')]).then(async ([db, user]) => ({ db, uid: await user.id() }));
    return dbP;
  };
  const pathOf = (uid, coll, id) => 'data/users/' + uid + '/fitness/' + coll + '/' + id;
  // ops: [{ coll, id, data }] (data null = delete). Written in chunks so a big import is a few redraws, not hundreds.
  const writeAll = async (ops, onChunk) => {
    const { db, uid } = await getDb();
    for (let i = 0; i < ops.length; i += CHUNK) {
      const chunk = ops.slice(i, i + CHUNK);
      if (db.writeMany) await db.writeMany(chunk.map((o) => ({ path: pathOf(uid, o.coll, o.id), data: o.data })));
      else for (const o of chunk) { const ref = db.doc(pathOf(uid, o.coll, o.id)); if (o.data == null) await ref.delete(); else await ref.set(o.data); }
      if (onChunk) onChunk(Math.min(ops.length, i + CHUNK), ops.length);
      await later();
    }
  };
  const strip = (row) => { const o = Object.assign({}, row); delete o.id; return o; };
  const rowsOf = (id) => { const x = dash.data(id); return x && x.status === 'ok' && Array.isArray(x.data) ? x.data : []; };
  const isImported = (r) => !!(r && r.strava && typeof r.strava === 'object');
  const isManual = (r) => !!r && !isImported(r) && !/^(strava|gps)_/.test(String(r.id || ''));
  const ignoreKey = (docId) => 'ignore_' + (String(docId).startsWith('strava_') ? String(docId).slice(7) : String(docId));
  const ignoredSet = () => {
    const s = new Set();
    rowsOf('strava_meta').forEach((m) => { if (/^ignore_/.test(String(m.id))) { const k = String(m.id).slice(7); s.add(/^gps_/.test(k) ? k : 'strava_' + k); } });
    return s;
  };
  const match = (a, b) => (window.bcRunMatch ? window.bcRunMatch(a, b) : []);
  const asM = (r) => ({ date: String(r.date || '').slice(0, 10), km: Number(r.distance_km), s: Number(r.seconds) });
  const same = (a, b) => { const x = Object.assign({}, a); const y = Object.assign({}, b); delete x.savedAt; delete y.savedAt; return JSON.stringify(x) === JSON.stringify(y); };

  // ---------- Run type ----------
  // What Strava was told (long run, workout, race), else the session planned that day if he ran at least half
  // of it, else Easy (Long from 16 km, as nothing shorter is a long run in the plan).
  const classify = (km, date, wt) => {
    const w = Number(wt);
    if (w === 2) return ['Long', 'strava'];
    if (w === 3) return ['Quality', 'strava'];
    if (w === 1) return [km >= 15 ? 'Long' : 'Quality', 'strava'];
    let p = null;
    try { p = window.bcPlan && window.bcPlan.plan ? window.bcPlan.plan(date) : null; } catch (e) { p = null; }
    if (p && p.run && (!(p.runKm > 0) || km >= 0.5 * p.runKm)) return [p.run, 'plan'];
    return [km >= 16 ? 'Long' : 'Easy', 'default'];
  };

  // ---------- Building docs ----------
  const STRAVA_KEYS = ['id', 'src', 'name', 'sport', 'start', 'ela', 'elev', 'hr', 'hrMax', 'spm', 'cal', 'dev', 'be', 'sp', 'laps', 'nb'];
  const cleanStrava = (st) => {
    const o = {};
    STRAVA_KEYS.forEach((k) => {
      const v = st ? st[k] : null;
      if (v == null || v === '' || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'number' && !isFinite(v))) return;
      o[k] = k === 'id' ? String(v) : v;
    });
    return o;
  };
  const foldIn = (doc, m) => {
    const out = Object.assign({}, doc);
    if (m.type && out.typeSource !== 'user') { out.type = String(m.type); out.typeSource = 'user'; }
    const n = String(m.notes || '').trim();
    if (n && !String(out.notes || '').includes(n)) out.notes = out.notes ? n + ' · ' + out.notes : n;
    const keep = { id: String(m.id), date: m.date, type: m.type || '', distance_km: m.distance_km, seconds: m.seconds, notes: m.notes || '', savedAt: m.savedAt || '' };
    out.mergedFrom = (Array.isArray(out.mergedFrom) ? out.mergedFrom : []).filter((x) => x && x.id !== keep.id).concat([keep]).slice(-3);
    return out;
  };
  // One ImportedRun -> the stored doc, keeping what he set on an earlier copy. null when it can't be a run.
  const buildDoc = (imp, prev) => {
    const id = String(imp && imp.id || '');
    const date = String(imp && imp.date || '').slice(0, 10);
    const km = Math.round(Number(imp && imp.distance_km) * 100) / 100;
    const secs = Math.round(Number(imp && imp.seconds));
    if (!/^(strava|gps)_[A-Za-z0-9]+$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !(km > 0) || !(secs > 0)) return null;
    const p = prev ? strip(prev) : null;
    const doc = Object.assign({ notes: '', savedAt: new Date().toISOString() }, p || {}, {
      date, distance_km: km, seconds: secs,
      source: id.startsWith('strava_') ? 'strava' : 'file',
      strava: cleanStrava(imp.strava),
    });
    if (!p || p.typeSource !== 'user') { const [t, src] = classify(km, date, imp.wt); doc.type = t; doc.typeSource = src; }
    if (!String(doc.notes || '').trim() && imp.desc) doc.notes = String(imp.desc).slice(0, 200);
    return doc;
  };

  // Folds hand-logged runs (and watch-file copies of runs that are also in a Strava export) into the matching
  // imported run. docs: Map id -> doc as it will be after this import (writes are collected in `put`).
  // Returns the number folded.
  const foldAll = (docs, put, del) => {
    let n = 0;
    const list = () => [...docs.entries()].map(([id, d]) => Object.assign({ id }, d));
    // 1. Hand-logged runs into imported runs.
    const all = list();
    const man = all.filter(isManual);
    const imp = all.filter(isImported);
    const days = new Set(imp.map((r) => String(r.date).slice(0, 10)));
    const manD = man.filter((r) => days.has(String(r.date).slice(0, 10)));
    if (manD.length) {
      match(manD.map(asM), imp.map(asM)).forEach(([i, j]) => {
        const m = manD[i]; const s = imp[j];
        const next = foldIn(docs.get(s.id), m);
        docs.set(s.id, next); put(s.id, next);
        docs.delete(m.id); del(m.id);
        n += 1;
      });
    }
    // 2. A watch file (gps_) and the Strava export copy (strava_) of the same run: keep the Strava one.
    const all2 = list();
    const gps = all2.filter((r) => isImported(r) && String(r.id).startsWith('gps_'));
    const str = all2.filter((r) => isImported(r) && String(r.id).startsWith('strava_'));
    if (gps.length && str.length) {
      const sd = new Set(str.map((r) => r.date));
      const g2 = gps.filter((r) => sd.has(r.date));
      match(g2.map(asM), str.map(asM)).forEach(([i, j]) => {
        const g = g2[i]; const s = str[j];
        let next = docs.get(s.id);
        if (g.typeSource === 'user' || String(g.notes || '').trim()) next = foldIn(next, Object.assign({}, g, { type: g.typeSource === 'user' ? g.type : '' }));
        docs.set(s.id, next); put(s.id, next);
        docs.delete(g.id); del(g.id);
        n += 1;
      });
    }
    return n;
  };

  // Saves imported runs. Returns { added, updated, same, ignored, merged, bad }.
  let folding = false; // one merge or import at a time
  const save = async (runs, onProgress) => {
    while (folding) await new Promise((res) => setTimeout(res, 50));
    folding = true;
    try { return await saveNow(runs, onProgress); } finally { folding = false; }
  };
  const saveNow = async (runs, onProgress) => {
    const docs = new Map(rowsOf('run_log').map((r) => [String(r.id), strip(r)]));
    const ignored = ignoredSet();
    const res = { added: 0, updated: 0, same: 0, ignored: 0, merged: 0, bad: 0 };
    const writes = new Map(); // id -> doc | null
    const put = (id, d) => writes.set(id, d);
    const del = (id) => writes.set(id, null);
    (Array.isArray(runs) ? runs : []).forEach((imp) => {
      const id = String(imp && imp.id || '');
      if (ignored.has(id)) { res.ignored += 1; return; }
      const prev = docs.get(id) || null;
      const doc = buildDoc(imp, prev ? Object.assign({ id }, prev) : null);
      if (!doc) { res.bad += 1; return; }
      if (prev && same(prev, doc)) { res.same += 1; return; }
      if (prev) res.updated += 1; else res.added += 1;
      docs.set(id, doc); put(id, doc);
    });
    res.merged = foldAll(docs, put, del);
    const ops = [...writes.entries()].map(([id, data]) => ({ coll: 'runs', id, data }));
    await writeAll(ops, onProgress);
    return res;
  };

  // Hand-logged runs that arrive later (typed in after an import, or synced from the other device) are folded in.
  const reconcile = async () => {
    if (folding) return 0;
    const rows = rowsOf('run_log');
    const imp = rows.filter(isImported);
    if (!imp.length) return 0;
    const days = new Set(imp.map((r) => String(r.date).slice(0, 10)));
    const strDays = new Set(imp.filter((r) => String(r.id).startsWith('strava_')).map((r) => String(r.date).slice(0, 10)));
    const candidates = rows.filter((r) => (isManual(r) && days.has(String(r.date).slice(0, 10))) || (String(r.id).startsWith('gps_') && strDays.has(String(r.date).slice(0, 10))));
    if (!candidates.length) return 0;
    folding = true;
    try {
      const docs = new Map(rows.map((r) => [String(r.id), strip(r)]));
      const writes = new Map();
      const n = foldAll(docs, (id, d) => writes.set(id, d), (id) => writes.set(id, null));
      if (n) await writeAll([...writes.entries()].map(([id, data]) => ({ coll: 'runs', id, data })));
      return n;
    } catch (e) { console.error('Run merge failed', e); return 0; }
    finally { folding = false; }
  };
  let foldTimer = 0;
  dash.onData(() => { clearTimeout(foldTimer); foldTimer = setTimeout(reconcile, 800); });

  // Delete an imported run for good: remember it first, so importing again doesn't bring it back.
  const deleteRun = async (id) => {
    const row = rowsOf('run_log').find((r) => String(r.id) === String(id));
    const ops = [];
    if (row && isImported(row)) ops.push({ coll: 'strava', id: ignoreKey(id), data: { runId: String(id), date: String(row.date || ''), at: new Date().toISOString() } });
    ops.push({ coll: 'runs', id: String(id), data: null });
    await writeAll(ops);
  };
  const unignoreAll = async () => {
    const ops = rowsOf('strava_meta').filter((m) => /^ignore_/.test(String(m.id))).map((m) => ({ coll: 'strava', id: String(m.id), data: null }));
    await writeAll(ops);
    return ops.length;
  };

  // Ids to skip when reading an export: runs already here with their GPS detail, and runs he deleted.
  // A run here with no detail (no strava part, or nb) is read again in case the new export has its file.
  const skipIds = () => {
    const s = ignoredSet();
    rowsOf('run_log').forEach((r) => { if (isImported(r) && !r.strava.nb) s.add(String(r.id)); });
    return s;
  };

  window.bcRunImport = { save, reconcile, deleteRun, unignoreAll, skipIds, _: { buildDoc, classify, foldIn, foldAll } };

  // ---------- Import page ----------
  const root = document.getElementById('run-import-app');
  if (!root) return;
  let busy = false;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const how = mk('div', 'ri-how');
  how.append(mk('h3', 'ft-sub', 'Get your Strava export'));
  const ol = mk('ol', 'ri-steps');
  [
    'On the laptop, open strava.com and sign in.',
    'Settings › My Account › "Download or delete your account" › Get started.',
    'Under "Download request", tap "Request your archive".',
    'Strava emails you a link (it can take a few hours). Download the zip.',
    'Pick the zip below. No need to unzip it.',
  ].forEach((t) => ol.append(mk('li', '', t)));
  how.append(ol);
  how.append(mk('p', 'ft-note', "Best done on the laptop: the zip can be big. Your runs then sync to your phone."));

  const pickBox = mk('div', 'ri-pick');
  const input = mk('input', 'ri-file');
  input.type = 'file';
  input.multiple = true;
  input.id = 'ri-file';
  // iPhone greys out file types it doesn't know (.fit), so it gets no filter there.
  if (!isIOS) input.accept = '.zip,.fit,.gpx,.tcx,.gz';
  const pickBtn = mk('label', 'ft-btn ri-btn', 'Choose the zip or files');
  pickBtn.htmlFor = 'ri-file';
  pickBox.append(input, pickBtn);

  const prog = mk('div', 'ri-prog');
  const progText = mk('p', 'ri-prog-t');
  progText.setAttribute('aria-live', 'polite');
  const bar = mk('div', 'ri-bar');
  const fill = mk('i');
  bar.append(fill);
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  prog.append(progText, bar);
  setHid(prog, true);

  const result = mk('div', 'ri-result');
  result.setAttribute('aria-live', 'polite');

  const watch = mk('div', 'ri-watch');
  watch.append(mk('h3', 'ft-sub', 'Watch files'));
  watch.append(mk('p', 'ft-note', 'Loose .fit, .gpx or .tcx files (from a watch or another app) work too: pick one or several. If the same run is later in a Strava export, it\'s kept once.'));

  const here = mk('div', 'ri-here');

  root.append(how, pickBox, prog, result, here, watch);

  const setProg = (pct, text) => {
    setHid(prog, false);
    progText.textContent = text;
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    fill.style.width = v + '%';
    bar.setAttribute('aria-valuenow', String(v));
  };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  // What's here already, and the deleted-runs list.
  let unArmed = false;
  const drawHere = () => {
    here.replaceChildren();
    const rows = rowsOf('run_log').filter(isImported);
    const ign = rowsOf('strava_meta').filter((m) => /^ignore_/.test(String(m.id)));
    if (!rows.length && !ign.length) return;
    const fmt = (d) => { try { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); } catch (e) { return d; } };
    if (rows.length) {
      const dates = rows.map((r) => String(r.date)).sort();
      here.append(mk('p', 'ft-note', 'Imported so far: ' + plural(rows.length, 'run', 'runs') + ', ' + fmt(dates[0]) + ' to ' + fmt(dates[dates.length - 1]) + '.'));
    }
    if (ign.length) {
      const p = mk('p', 'ft-note ri-ign', plural(ign.length, 'imported run you deleted is', 'imported runs you deleted are') + ' left out of imports. ');
      const b = mk('button', 'wl-ghost', unArmed ? 'Tap again to let them back' : 'Let them back');
      b.type = 'button';
      b.addEventListener('click', async () => {
        if (!unArmed) { unArmed = true; b.textContent = 'Tap again to let them back'; setTimeout(() => { if (unArmed) { unArmed = false; drawHere(); } }, 4000); return; }
        unArmed = false; b.disabled = true;
        try { const n = await unignoreAll(); result.replaceChildren(mk('p', 'ft-msg ft-good', plural(n, 'deleted run', 'deleted runs') + ' will come back next time you import.')); }
        catch (e) { result.replaceChildren(mk('p', 'ft-msg ft-warn', "That didn't work: " + (e && e.message || e))); }
      });
      p.append(b);
      here.append(p);
    }
  };
  dash.onData(() => { if (!busy && !root.closest('[hidden]')) drawHere(); });

  input.addEventListener('change', async () => {
    const files = [...(input.files || [])];
    input.value = '';
    if (!files.length || busy) return;
    const RF = window.bcRunFiles;
    result.replaceChildren();
    if (!RF || typeof RF.readExport !== 'function' || typeof RF.readFiles !== 'function') {
      result.append(mk('p', 'ft-msg ft-warn', "The file reader didn't load. Close Base Camp and open it again while online, then try once more."));
      return;
    }
    busy = true;
    pickBtn.classList.add('ri-busy');
    input.disabled = true;
    const zips = files.filter((f) => /\.zip$/i.test(f.name));
    const loose = files.filter((f) => !/\.zip$/i.test(f.name));
    const got = { runs: [], other: 0, noFile: 0, known: 0, failed: [] };
    const take = (r) => {
      if (!r) return;
      if (Array.isArray(r.runs)) got.runs.push(...r.runs);
      const s = r.skipped || {};
      got.other += Number(s.other) || 0; got.noFile += Number(s.noFile) || 0; got.known += Number(s.known) || 0;
      if (Array.isArray(s.failed)) got.failed.push(...s.failed);
    };
    try {
      const parts = zips.length + (loose.length ? 1 : 0);
      let k = 0;
      const onProgress = (done, total, text) => {
        const frac = total > 0 ? done / total : 0;
        setProg(((k + frac) / parts) * 90, text || ('Reading ' + done + ' of ' + total + '…'));
      };
      setProg(0, 'Opening ' + (zips.length ? zips[0].name : plural(loose.length, 'file', 'files')) + '…');
      for (const z of zips) {
        take(await RF.readExport(z, { onProgress, skip: skipIds() }));
        k += 1;
      }
      if (loose.length) take(await RF.readFiles(loose, { onProgress }));
      // The same run can be in two picked files: keep the first.
      const seen = new Set();
      const runs = got.runs.filter((r) => { const id = String(r && r.id || ''); if (seen.has(id)) return false; seen.add(id); return true; });
      setProg(92, runs.length ? 'Saving ' + plural(runs.length, 'run', 'runs') + '…' : 'Checking…');
      const res = await save(runs, (done, total) => setProg(92 + 8 * done / Math.max(1, total), 'Saving… ' + done + ' of ' + total));
      setProg(100, 'Done.');
      setHid(prog, true);
      const head = [];
      head.push(res.added ? 'Imported ' + plural(res.added, 'run', 'runs') : 'No new runs');
      if (res.updated) head.push(res.updated + ' updated');
      const already = res.same + got.known;
      if (already) head.push(already + ' already here');
      const out = [mk('p', 'ri-sum', head.join(', ') + (got.failed.length ? ', ' + got.failed.length + " couldn't be read." : '.'))];
      const extra = [];
      if (res.merged) extra.push(plural(res.merged, 'run you logged by hand was', 'runs you logged by hand were') + ' added to the matching imported ' + (res.merged === 1 ? 'run' : 'runs') + ', keeping your type and notes.');
      if (res.ignored) extra.push(plural(res.ignored, 'run you deleted was', 'runs you deleted were') + ' left out.');
      if (got.other) extra.push(plural(got.other, 'activity that isn\'t a run (rides, walks, gym…) was', 'activities that aren\'t runs (rides, walks, gym…) were') + ' left out.');
      if (got.noFile) extra.push(plural(got.noFile, 'run has', 'runs have') + ' no GPS file, so ' + (got.noFile === 1 ? 'it has' : 'they have') + ' no splits or best efforts.');
      if (res.bad) extra.push(plural(res.bad, 'run had', 'runs had') + ' no distance or time, so ' + (res.bad === 1 ? 'it was' : 'they were') + ' left out.');
      extra.forEach((t) => out.push(mk('p', 'ft-note', t)));
      if (got.failed.length) {
        const ul = mk('ul', 'ri-fail');
        got.failed.slice(0, 8).forEach((f) => ul.append(mk('li', '', String(f.name || f.id || 'A file') + (f.why ? ': ' + f.why : ''))));
        if (got.failed.length > 8) ul.append(mk('li', '', 'and ' + (got.failed.length - 8) + ' more.'));
        out.push(ul);
      }
      if (res.added || res.updated || res.merged) {
        const go = mk('button', 'ft-pill', 'See your runs');
        go.type = 'button';
        go.addEventListener('click', () => { location.hash = '#runs'; });
        out.push(go);
      }
      result.replaceChildren(...out);
    } catch (e) {
      console.error('Run import failed', e);
      setHid(prog, true);
      result.replaceChildren(mk('p', 'ft-msg ft-warn', "That didn't import: " + String((e && e.message) || e) + '. Try again: runs that were saved are skipped next time.'));
    } finally {
      busy = false;
      input.disabled = false;
      pickBtn.classList.remove('ri-busy');
      drawHere();
    }
  });
  drawHere();
})();
