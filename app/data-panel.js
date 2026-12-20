// Backup and restore for the phone app, plus a first-run prompt to bring in a backup.
(function () {
  'use strict';
  const bc = window.baseCamp;
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const stamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };

  const picker = mk('input');
  picker.type = 'file';
  picker.accept = '.json,application/json';
  picker.hidden = true;
  document.body.append(picker);

  const messages = [];
  const say = (text) => messages.forEach((m) => { m.textContent = text; });

  const doBackup = async () => {
    try {
      await bc.saveFile({ filename: 'basecamp-backup-' + stamp() + '.json', data: JSON.stringify(bc.backup()) });
      say('Backup made. Keep it somewhere safe, such as Files or iCloud Drive.');
    } catch (e) { say("Couldn't make the backup: " + (e && e.message || e)); }
  };
  const doRestore = () => { picker.value = ''; picker.click(); };
  picker.addEventListener('change', async () => {
    const f = picker.files && picker.files[0];
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      bc.restore(obj);
      const c = bc.counts();
      const n = (k, one, many) => k + ' ' + (k === 1 ? one : many);
      const parts = [n(c.workouts, 'logged workout', 'logged workouts'), n(c.runs, 'run', 'runs'), n(c.weighins, 'weigh-in', 'weigh-ins')].concat(c.food ? [n(c.food, 'food entry', 'food entries')] : []);
      say('Restored ' + parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] + (c.history ? ', plus your lifting history.' : '.'));
      refreshBanner();
    } catch (e) { say("Couldn't restore: " + (e && e.message || e)); }
  });

  // Panel in the Your data menu (the ⋯ button on Home).
  const home = document.getElementById('bc-menu-body') || document.getElementById('home');
  if (home) {
    const box = mk('section', 'bc-data');
    box.id = 'your-data';
    box.append(mk('h2', '', 'Backup and restore'));
    box.append(mk('p', '', 'Everything you log is saved on this phone, and in your account too once you sign in to Sync. A backup file is a spare copy: make one now and then, and keep it in Files or iCloud Drive.'));
    const row = mk('div', 'bc-row');
    const b1 = mk('button', 'bc-btn', 'Back up data'); b1.type = 'button'; b1.addEventListener('click', doBackup);
    const b2 = mk('button', 'bc-btn', 'Restore from backup'); b2.type = 'button'; b2.addEventListener('click', doRestore);
    row.append(b1, b2);
    const msg = mk('p', 'bc-msg'); msg.setAttribute('aria-live', 'polite');
    messages.push(msg);
    box.append(row, msg);
    home.append(box);
  }

  // First run: nothing on this phone yet.
  const banner = mk('div', 'bc-banner');
  banner.append(mk('div', '', 'Welcome to Base Camp. To bring in your lifting history and everything you have logged so far, restore the backup file you were sent.'));
  const bb = mk('button', 'bc-btn bc-primary', 'Restore from backup'); bb.type = 'button'; bb.addEventListener('click', doRestore);
  const bmsg = mk('p', 'bc-msg'); messages.push(bmsg);
  banner.append(bb, bmsg);
  const refreshBanner = () => {
    const c = bc.counts();
    const empty = !c.history && !c.workouts && !c.runs && !c.weighins && !c.food;
    if (empty && !banner.isConnected) { const root = document.getElementById('pane-home') || document.getElementById('dash-root'); if (root) root.prepend(banner); }
    if (!empty && banner.isConnected) setTimeout(() => banner.remove(), 2500);
  };
  refreshBanner();
  // A fresh phone that signs in gets its data from sync, so the banner goes once anything arrives.
  if (window.dash && window.dash.onData) window.dash.onData(() => { if (banner.isConnected) refreshBanner(); });
})();
