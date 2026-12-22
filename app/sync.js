// Automatic sync to Supabase: everything saved on this device is sent to your own account in the
// background, and anything saved on your other devices comes back. Works offline and catches up later.
(function () {
  'use strict';
  const bc = window.baseCamp;
  const cfg = window.BC_SUPABASE || {};
  const configured = !!(cfg.url && cfg.anonKey && window.supabase && window.supabase.createClient);

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const K = { outbox: 'bc.sync.outbox', user: 'bc.sync.user', last: 'bc.sync.lastPull', lastOk: 'bc.sync.lastOk', colls: 'bc.sync.colls' };
  const get = (k, f) => { try { const v = localStorage.getItem(k); return v == null ? f : JSON.parse(v); } catch (e) { return f; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; /* full: try again next time */ } };
  // Setting `hidden` again to the same value would still set off a redraw.
  const setHid = (e, v) => { if (e.hidden !== v) e.hidden = v; };

  // ---------- Outbox: local changes waiting to be sent ----------
  // Changes are only queued once this device has synced with an account. Before that the first sign-in
  // compares everything instead, so a phone that never signed in doesn't hold a second copy of all its data
  // or send old copies over newer ones.
  let outbox = get(K.user, null) ? get(K.outbox, {}) : {};
  if (!get(K.user, null)) { try { localStorage.removeItem(K.outbox); } catch (e) { /* nothing queued */ } }
  const keyOf = (coll, id) => coll + '/' + id;
  // The waiting list is kept in memory as well, so if there's no room to save it, it still goes while the app is open.
  const saveOutbox = () => { if (!put(K.outbox, outbox)) window.dispatchEvent(new CustomEvent('bc:full')); };
  // hold: when queueing many at once, leave saving the list to one saveOutbox() at the end.
  // heal: a saved copy sent back because an older version of the app dropped part of it. It only goes straight after a
  // pull, and a newer copy from the server replaces it, so it can't undo work done on another device.
  const queue = (coll, id, data, hold, heal) => {
    if (!get(K.user, null) && !session) return;
    outbox[keyOf(coll, id)] = { coll, id, data, deleted: data == null, changed_at: new Date().toISOString() };
    if (heal) outbox[keyOf(coll, id)].heal = true;
    if (!hold) saveOutbox();
  };

  let client = null;
  let session = null;
  let busy = false;
  let again = false;
  let lastError = '';

  // ---------- Time limits ----------
  // On a weak signal a request can sit unanswered for ever. After this long it's dropped, whatever was
  // waiting stays in the outbox, and the next sync tries again.
  const REQ_MS = 45000;
  const SLOW = 'the connection is too slow. It will try again by itself';
  const timedFetch = (input, init) => {
    const stop = new AbortController();
    const drop = () => stop.abort(new DOMException(SLOW, 'AbortError'));
    const outer = init && init.signal;
    if (outer) { if (outer.aborted) stop.abort(); else outer.addEventListener('abort', () => stop.abort(), { once: true }); }
    // Not cleared once the answer starts, so a reply that stalls half way is dropped too.
    setTimeout(drop, REQ_MS);
    return fetch(input, Object.assign({}, init, { signal: stop.signal }));
  };
  // Backstop in case something other than the request itself gets stuck.
  const within = (p) => { let t; return Promise.race([p, new Promise((_r, no) => { t = setTimeout(() => no(new Error(SLOW)), REQ_MS + 5000); })]).finally(() => clearTimeout(t)); };

  // ---------- The sync itself ----------
  const push = async (heal) => {
    const items = Object.values(outbox).filter((o) => !!o.heal === !!heal);
    for (let i = 0; i < items.length; i += 100) {
      const chunk = items.slice(i, i + 100);
      const rows = chunk.map((o) => ({ user_id: session.user.id, coll: o.coll, id: o.id, data: o.deleted ? null : o.data, deleted: o.deleted, changed_at: o.changed_at }));
      const { error } = await within(client.from('docs').upsert(rows, { onConflict: 'user_id,coll,id' }));
      if (error) throw error;
      // Only clear what didn't change again while it was being sent.
      chunk.forEach((o) => { const k = keyOf(o.coll, o.id); if (outbox[k] && outbox[k].changed_at === o.changed_at) delete outbox[k]; });
      put(K.outbox, outbox);
    }
  };
  const pull = async () => {
    // An older version of the app skipped collections it didn't know (such as meal templates) but still moved the
    // pull point on. When this version knows more collections than the last pull did, pull everything again once.
    const colls = (bc.collections || []).join(',');
    if (colls && get(K.colls, null) !== colls) localStorage.removeItem(K.last);
    const since = get(K.last, null);
    let newest = since;
    const got = [];
    for (let page = 0; page < 100; page += 1) {
      let q = client.from('docs').select('coll,id,data,deleted,synced_at').order('synced_at', { ascending: true }).range(page * 500, page * 500 + 499);
      // A small overlap, so a change saved at the same moment as the last pull isn't missed.
      if (since) q = q.gte('synced_at', new Date(Date.parse(since) - 5000).toISOString());
      const { data, error } = await within(q);
      if (error) throw error;
      (data || []).forEach((r) => { got.push(r); if (!newest || r.synced_at > newest) newest = r.synced_at; });
      if (!data || data.length < 500) break;
    }
    // A change still waiting to go out wins over what the server has.
    got.forEach((r) => { const k = keyOf(r.coll, r.id); if (outbox[k] && outbox[k].heal) delete outbox[k]; });
    const fresh = got.filter((r) => !outbox[keyOf(r.coll, r.id)]);
    bc.applyRemote(fresh);
    put(K.outbox, outbox);
    if (newest) put(K.last, newest);
    if (colls) put(K.colls, colls);
    return got;
  };
  const syncNow = async () => {
    if (!client || !session || !navigator.onLine) { render(); return; }
    if (busy) { again = true; return; }
    busy = true; render();
    try {
      const uid = session.user.id;
      if (get(K.user, null) !== uid) {
        // First sync for this account on this device: take what's on the server (it wins, deletes included),
        // then send up anything here that the server doesn't have yet.
        outbox = {}; put(K.outbox, outbox);
        localStorage.removeItem(K.last);
        const remote = await pull();
        const have = new Set(remote.map((r) => keyOf(r.coll, r.id)));
        bc.allDocs().forEach((d) => { if (!have.has(keyOf(d.coll, d.id)) && !outbox[keyOf(d.coll, d.id)]) queue(d.coll, d.id, d.data, true); });
        saveOutbox();
        put(K.user, uid);
      }
      await push();
      await pull();
      await push(true);
      lastError = '';
      put(K.lastOk, new Date().toISOString());
    } catch (e) {
      lastError = (e && (e.message || e.error_description)) || String(e);
      if (/abort/i.test(lastError)) lastError = SLOW;
      console.error('Sync failed', e);
    }
    busy = false;
    render();
    if (again) { again = false; syncNow(); }
  };
  let timer = 0;
  const soon = (ms) => { clearTimeout(timer); timer = setTimeout(syncNow, ms); };

  bc.onLocalChange((coll, id, data, heal) => { queue(coll, id, data, false, heal); if (session) soon(1500); render(); });
  bc.onRestore((old) => {
    bc.allDocs().forEach((d) => queue(d.coll, d.id, d.data, true));
    // Anything that was here before the restore but isn't in the backup was removed: tell the other devices.
    const now = new Set(bc.allDocs().map((d) => keyOf(d.coll, d.id)));
    if (old && old.store) Object.keys(old.store).forEach((c) => Object.keys(old.store[c] || {}).forEach((id) => { if (!now.has(keyOf(c, id))) queue(c, id, null, true); }));
    saveOutbox();
    if (session) soon(500);
    render();
  });

  // ---------- Panel ----------
  const box = mk('section', 'bc-data');
  box.id = 'sync';
  const h = mk('h2', '', 'Sync');
  const intro = mk('p');
  const status = mk('p', 'bc-msg'); status.setAttribute('aria-live', 'polite');
  const form = mk('form', 'bc-form');
  const email = mk('input', 'bc-field'); email.type = 'email'; email.autocomplete = 'email'; email.placeholder = 'Email'; email.required = true;
  const pass = mk('input', 'bc-field'); pass.type = 'password'; pass.autocomplete = 'current-password'; pass.placeholder = 'Password (at least 6 characters)'; pass.required = true; pass.minLength = 6;
  const bIn = mk('button', 'bc-btn bc-primary', 'Sign in'); bIn.type = 'submit';
  const bUp = mk('button', 'bc-btn', 'Create account'); bUp.type = 'button';
  const fRow = mk('div', 'bc-row'); fRow.append(bIn, bUp);
  form.append(email, pass, fRow);
  const signedRow = mk('div', 'bc-row');
  const bNow = mk('button', 'bc-btn', 'Sync now'); bNow.type = 'button';
  const bOut = mk('button', 'bc-btn', 'Sign out'); bOut.type = 'button';
  signedRow.append(bNow, bOut);
  box.append(h, intro, form, signedRow, status);
  let note = '';

  const fmtTime = (iso) => { try { const d = new Date(iso); const same = d.toDateString() === new Date().toDateString(); return (same ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ') + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  function render() {
    draw();
    setHid(intro, !intro.textContent);
  }
  function draw() {
    if (!configured) {
      intro.textContent = "Sync isn't set up yet. Until it is, use Back up data below.";
      setHid(form, true); setHid(signedRow, true); status.textContent = '';
      return;
    }
    const waiting = Object.keys(outbox).length;
    if (!session) {
      intro.textContent = '';
      setHid(form, false); setHid(signedRow, true);
      status.textContent = note;
      return;
    }
    setHid(form, true); setHid(signedRow, false);
    intro.textContent = 'Signed in as ' + (session.user.email || 'you') + '.';
    const lastOk = get(K.lastOk, null);
    if (busy) status.textContent = 'Syncing…';
    else if (lastError) status.textContent = "Couldn't sync: " + lastError + (waiting ? ' (' + waiting + ' change' + (waiting === 1 ? '' : 's') + ' waiting)' : '');
    else if (!navigator.onLine) status.textContent = 'Offline. ' + (waiting ? waiting + ' change' + (waiting === 1 ? '' : 's') + ' will sync when you are back online.' : 'Everything is synced.');
    else if (waiting) status.textContent = waiting + ' change' + (waiting === 1 ? '' : 's') + ' waiting to sync.';
    else status.textContent = lastOk ? 'All synced. Last synced ' + fmtTime(lastOk) + '.' : '';
    if (note) status.textContent = note + ' ' + status.textContent;
  }

  const anchor = document.getElementById('your-data');
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor); else { const home = document.getElementById('home'); if (home) home.append(box); }
  render();
  if (!configured) return;

  client = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'bc.sync.auth' }, global: { fetch: timedFetch } });

  const busyBtns = (on) => { [bIn, bUp].forEach((b) => { b.disabled = on; }); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    note = ''; busyBtns(true);
    const { error } = await client.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
    busyBtns(false);
    if (error) { note = /confirm/i.test(error.message) ? 'Confirm your email first: open the link Supabase sent you, then sign in here.' : "Couldn't sign in: " + error.message; render(); }
  });
  bUp.addEventListener('click', async () => {
    note = ''; render();
    if (!form.reportValidity()) return;
    busyBtns(true);
    const { data, error } = await client.auth.signUp({ email: email.value.trim(), password: pass.value, options: { emailRedirectTo: location.origin + location.pathname } });
    busyBtns(false);
    if (error) note = "Couldn't create the account: " + error.message;
    else if (!data.session) note = 'Account made. Open the email from Supabase to confirm it, then come back here and sign in.';
    render();
  });
  bNow.addEventListener('click', () => { note = ''; syncNow(); });
  bOut.addEventListener('click', async () => { await client.auth.signOut(); note = 'Signed out. Your data stays on this device.'; render(); });

  client.auth.onAuthStateChange((_ev, s) => {
    const was = session && session.user.id;
    session = s;
    if (s) pass.value = '';
    render();
    if (s && s.user.id !== was) soon(50);
  });
  client.auth.getSession().then(({ data }) => { session = data.session; render(); if (session) soon(50); });

  window.addEventListener('online', () => { render(); soon(200); });
  window.addEventListener('offline', render);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(300); });
  setInterval(() => { if (!document.hidden) syncNow(); }, 60000);
})();
