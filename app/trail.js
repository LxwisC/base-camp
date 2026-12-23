// The climbing trail at the top of Goals: twelve stretches, one for each week of the block, lit as the weeks are done.
// The trail is weeks and the camps are goals, so neither moves the other. A camp only lights when the logs show the goal was met.
(function () {
  'use strict';

  const DAY = 864e5;
  const NS = 'http://www.w3.org/2000/svg';
  const VIEW = { x: 0, y: -12, w: 360, h: 272 };
  const WEEKS = 12;
  const END = 0.676; // how far up the path week 12 ends; the rest leads on to the summit
  const SEEN = 'bc.trail.seen';
  const PATH = 'M79 248.3 C86 249.5 100 249 110 247.5 C120 246 128 244 128 240 C128 236 116 236 116 232 C116 228 124 228.5 122 226 C120 224 115.5 225 114 224 C117.7 221.3 114.7 216.0 120 214 C125.3 212.0 138.3 213.3 146 212 C153.7 210.7 165.3 208.2 166 206 C166.7 203.8 148.0 201.0 150 199 C152.0 197.0 169.7 195.5 178 194 C186.3 192.5 198.7 192.0 200 190 C201.3 188.0 183.7 184.3 186 182 C188.3 179.7 206.7 178.0 214 176 C221.3 174.0 226.0 172.7 230 170 C234.0 167.3 239.3 162.8 238 160 C236.7 157.2 227.3 155.0 222 153 C216.7 151.0 206.3 150.2 206 148 C205.7 145.8 221.7 142.7 220 140 C218.3 137.3 201.7 134.5 196 132 C190.3 129.5 185.3 127.5 186 125 C186.7 122.5 201.7 119.5 200 117 C198.3 114.5 182.7 112.8 176 110 C169.3 107.2 161.0 102.8 160 100 C159.0 97.2 167.0 95.3 170 93 C173.0 90.7 178.7 88.3 178 86 C177.3 83.7 166.3 81.5 166 79 C165.7 76.5 173.0 73.5 176 71 C179.0 68.5 184.7 66.5 184 64 C183.3 61.5 173.0 58.8 172 56 C171.0 53.2 175.7 49.7 178 47 C180.3 44.3 186.0 42.5 186 40 C186.0 37.5 179.0 35.0 178 32 C177.0 29.0 179.7 23.7 180 22';

  // The opening screen's mountain, cropped. Its ids start with tr- because the opening screen has its own.
  const SCENE = `<defs><linearGradient id="tr-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d221b"/><stop offset="0.45" stop-color="#454a39"/><stop offset="0.78" stop-color="#96805c"/><stop offset="1" stop-color="#d9a869"/></linearGradient><radialGradient id="tr-sun" cx="0.651" cy="0.78" r="0.2"><stop offset="0" stop-color="#ffdca8" stop-opacity="0.85"/><stop offset="1" stop-color="#ffdca8" stop-opacity="0"/></radialGradient><linearGradient id="tr-lit" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#c3b99f"/><stop offset="0.55" stop-color="#857d66"/><stop offset="1" stop-color="#514e3e"/></linearGradient><linearGradient id="tr-shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a4a3a"/><stop offset="1" stop-color="#292b22"/></linearGradient><linearGradient id="tr-haze" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d6c29b" stop-opacity="0"/><stop offset="1" stop-color="#d6c29b" stop-opacity="0.35"/></linearGradient><radialGradient id="tr-glow"><stop offset="0" stop-color="#ffc56b" stop-opacity="0.55"/><stop offset="1" stop-color="#ffc56b" stop-opacity="0"/></radialGradient></defs>
<rect x="0" y="-14" width="360" height="290" fill="url(#tr-sky)"/><rect x="-200" y="-14" width="760" height="276" fill="url(#tr-sun)"/>
<g fill="#ffffff"><circle cx="163" cy="67" r="0.8" opacity="0.6"/><circle cx="221" cy="14" r="0.8" opacity="0.52"/><circle cx="58" cy="-10" r="0.9" opacity="0.38"/><circle cx="187" cy="79" r="0.8" opacity="0.35"/><circle cx="303" cy="43" r="0.5" opacity="0.82"/><circle cx="351" cy="44" r="0.5" opacity="0.66"/><circle cx="44" cy="23" r="0.5" opacity="0.36"/><circle cx="161" cy="15" r="1.0" opacity="0.77"/><circle cx="78" cy="26" r="0.9" opacity="0.52"/><circle cx="216" cy="70" r="0.5" opacity="0.89"/><circle cx="133" cy="76" r="0.6" opacity="0.88"/><circle cx="58" cy="77" r="0.9" opacity="0.46"/><circle cx="253" cy="24" r="0.9" opacity="0.62"/><circle cx="133" cy="69" r="0.6" opacity="0.4"/><circle cx="248" cy="71" r="0.6" opacity="0.67"/><circle cx="345" cy="-9" r="1.0" opacity="0.39"/><circle cx="29" cy="66" r="1.0" opacity="0.37"/><circle cx="224" cy="42" r="0.9" opacity="0.36"/><circle cx="264" cy="70" r="0.8" opacity="0.6"/><circle cx="216" cy="56" r="0.6" opacity="0.88"/><circle cx="333" cy="59" r="0.6" opacity="0.53"/><circle cx="271" cy="16" r="0.6" opacity="0.56"/><circle cx="100" cy="18" r="0.8" opacity="0.56"/><circle cx="29" cy="-8" r="0.9" opacity="0.37"/><circle cx="203" cy="79" r="0.8" opacity="0.6"/><circle class="tw tw2" cx="96" cy="40" r="1.4"/><circle class="tw tw2" cx="262" cy="24" r="1.4"/><circle class="tw tw3" cx="350" cy="58" r="1.4"/><circle class="tw" cx="212" cy="48" r="1.4"/></g>
<path d="M-22 166 L0 190 L28 168 L44 174 L70 150 L92 162 L110 146 L128 160 L150 150 L240 150 L262 138 L284 152 L306 134 L330 150 L360 140 L388 158 L388 262 L-22 262 Z" fill="#8d8a70" opacity="0.55"/>
<path d="M-36 204 L-14 194 L0 214 L22 196 L40 202 L58 186 L84 200 L120 206 L250 204 L276 184 L298 196 L318 178 L340 192 L360 186 L384 200 L384 262 L-36 262 Z" fill="#5f6350" opacity="0.8"/>
<path d="M20 262 L70 200 L95 185 L120 140 L140 120 L152 92 L162 72 L172 45 L180 20 L192 42 L205 60 L222 95 L238 110 L250 136 L262 160 L290 195 L340 262 Z" fill="url(#tr-shade)"/>
<path d="M20 262 L70 200 L95 185 L120 140 L140 120 L152 92 L162 72 L172 45 L180 20 L186 58 L179 98 L191 138 L176 190 L196 262 Z" fill="url(#tr-lit)"/>
<g stroke="#15160f" stroke-width="0.8" opacity="0.35" fill="none" stroke-linecap="round"><path d="M198 80 L214 120"/><path d="M206 110 L228 150"/><path d="M196 150 L222 200"/><path d="M230 170 L256 214"/><path d="M188 200 L206 240"/><path d="M150 120 L142 150"/><path d="M118 170 L108 196"/></g>
<path d="M180 20 L172 45 L162 72 L170 68 L175 80 L180 66 L184 76 L186 58 Z" fill="#f6f1e6"/>
<path d="M180 20 L186 58 L184 76 L192 70 L198 80 L205 60 L192 42 Z" fill="#cfc7b2"/>
<rect x="0" y="120" width="360" height="142" fill="url(#tr-haze)"/>
<path d="M139 262 L144.9 243 L151 262Z M144 262 L150.3 249 L156 262Z M152 262 L157.9 247 L164 262Z M159 262 L163.7 242 L168 262Z M164 262 L168.0 247 L172 262Z M168 262 L173.0 240 L178 262Z M173 262 L176.9 251 L181 262Z M178 262 L182.8 248 L187 262Z M183 262 L187.4 240 L192 262Z M187 262 L191.5 251 L196 262Z M191 262 L195.7 244 L200 262Z M195 262 L199.9 246 L204 262Z M202 262 L206.7 251 L212 262Z M208 262 L214.2 247 L220 262Z M215 262 L219.8 249 L225 262Z M219 262 L223.9 247 L228 262Z M225 262 L230.5 242 L235 262Z M230 262 L234.5 249 L239 262Z M235 262 L240.3 249 L246 262Z M240 262 L246.0 251 L252 262Z M247 262 L251.9 240 L257 262Z M254 262 L259.1 244 L265 262Z M261 262 L264.8 246 L269 262Z M265 262 L270.7 242 L276 262Z M273 262 L278.1 248 L283 262Z M280 262 L285.3 244 L291 262Z M286 262 L291.6 244 L297 262Z M292 262 L297.7 241 L304 262Z M297 262 L303.2 240 L309 262Z M305 262 L310.4 251 L316 262Z M310 262 L315.5 240 L321 262Z M315 262 L320.4 250 L326 262Z M321 262 L327.3 243 L333 262Z M327 262 L333.2 252 L339 262Z M333 262 L336.9 241 L341 262Z M338 262 L343.9 243 L350 262Z M345 262 L349.3 241 L354 262Z M350 262 L356.1 248 L362 262Z M358 262 L362.9 246 L368 262Z" fill="#1b1f15"/>
<path d="M255 264 L262.8 238 L271 264Z M264 264 L271.2 239 L278 264Z M272 264 L278.0 235 L284 264Z M280 264 L287.7 245 L295 264Z M290 264 L296.3 240 L303 264Z M296 264 L302.2 238 L308 264Z M304 264 L309.1 248 L314 264Z M309 264 L314.6 237 L320 264Z M317 264 L323.3 244 L330 264Z M324 264 L329.2 240 L335 264Z M330 264 L335.4 235 L341 264Z M337 264 L342.7 245 L349 264Z M342 264 L349.8 250 L358 264Z M352 264 L359.5 237 L367 264Z" fill="#14170f"/>
<path d="M-4 262 L1.3 249 L6 262Z" fill="#1b1f15"/>
<path d="" fill="#14170f"/>
<rect x="0" y="258" width="360" height="10" fill="#14170f"/>
<path d="M-2 278 L-2 247 L0 246.5 C30 245.5 70 245 110 246 C130 246.5 145 249 156 256 L164 262 L560 262 L560 278 Z" fill="#23261c"/>`;
  const CABIN = '<g class="cabin" transform="translate(79 247.5) scale(1.3) translate(-79 -247.5)"><circle cx="79" cy="242" r="22" fill="url(#tr-glow)"/><path d="M86.5 228 C85 222 89 219 87 213 C85 207 90 203 88 196 C86.5 190 91 186 89 180" fill="none" stroke="#e2dbca" stroke-width="2.2" stroke-linecap="round" opacity="0.22"/><path d="M86.5 228 C85.5 224 88.5 221 87.5 216" fill="none" stroke="#efe9db" stroke-width="1.6" stroke-linecap="round" opacity="0.35"/><rect x="84.8" y="225" width="3.6" height="9" fill="#66604f"/><rect x="84.3" y="224.2" width="4.6" height="1.4" fill="#7a7360"/><rect x="64" y="236.5" width="30" height="11" fill="#6b4626"/><g stroke="#3f2713" stroke-width="0.55"><path d="M64 239.2 H94"/><path d="M64 241.9 H94"/><path d="M64 244.6 H94"/></g><g fill="#4e3119"><circle cx="64" cy="237.8" r="0.9"/><circle cx="64" cy="240.5" r="0.9"/><circle cx="64" cy="243.2" r="0.9"/><circle cx="64" cy="245.9" r="0.9"/><circle cx="94" cy="237.8" r="0.9"/><circle cx="94" cy="240.5" r="0.9"/><circle cx="94" cy="243.2" r="0.9"/><circle cx="94" cy="245.9" r="0.9"/></g><path d="M60.5 237.5 L79 226 L97.5 237.5 Z" fill="#2f2b24"/><path d="M60.5 237.5 L79 226 L97.5 237.5 L95.5 237.5 L79 228 L62.5 237.5 Z" fill="#efe8d8" opacity="0.85"/><path d="M70 237.5 L79 232 L88 237.5 Z" fill="#5a3b20"/><rect x="66.6" y="239.6" width="3.4" height="3.6" fill="#ffc56b"/><rect x="85.4" y="239.6" width="3.4" height="3.6" fill="#ffc56b"/><g stroke="#6b3d12" stroke-width="0.4"><path d="M68.3 239.6 V243.2 M66.6 241.4 H70"/><path d="M87.1 239.6 V243.2 M85.4 241.4 H88.8"/></g><rect x="76.6" y="240.2" width="4.8" height="7.3" fill="#3a2414"/><rect x="77.2" y="240.8" width="3.6" height="2.2" fill="#ffc56b" opacity="0.8"/><circle cx="80.4" cy="244.3" r="0.35" fill="#d9b36a"/><rect x="75.8" y="247.3" width="6.4" height="1" fill="#8a6a3f"/><g fill="#7a5530" stroke="#3f2713" stroke-width="0.3"><circle cx="96.8" cy="246.6" r="0.9"/><circle cx="98.6" cy="246.6" r="0.9"/><circle cx="100.4" cy="246.6" r="0.9"/><circle cx="97.7" cy="245" r="0.9"/><circle cx="99.5" cy="245" r="0.9"/></g><path d="M103 247.4 V242.5" stroke="#3b2a1a" stroke-width="0.6"/><circle cx="103" cy="242" r="0.9" fill="#ffd27a"/>';
  const ROCKS = '<g fill="#99927f" opacity="0.8"><ellipse cx="145.6" cy="214.7" rx="1.4" ry="1.0"/><ellipse cx="165.6" cy="205.2" rx="1.3" ry="0.8"/><ellipse cx="146.6" cy="198.4" rx="1.7" ry="0.9"/><ellipse cx="181.6" cy="192.7" rx="1.4" ry="0.6"/><ellipse cx="204.5" cy="189.0" rx="1.0" ry="1.0"/><ellipse cx="219.5" cy="176.7" rx="1.5" ry="0.6"/><ellipse cx="218.3" cy="138.8" rx="0.9" ry="0.5"/><ellipse cx="197.2" cy="130.0" rx="1.5" ry="0.7"/><ellipse cx="189.8" cy="125.4" rx="1.1" ry="0.7"/><ellipse cx="181.7" cy="108.1" rx="1.5" ry="0.9"/><ellipse cx="163.5" cy="99.8" rx="1.4" ry="0.5"/><ellipse cx="166.2" cy="95.8" rx="1.0" ry="0.9"/><ellipse cx="174.3" cy="71.6" rx="1.6" ry="0.6"/></g>';

  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const sv = (tag, at) => { const n = document.createElementNS(NS, tag); Object.keys(at || {}).forEach((k) => n.setAttribute(k, at[k])); return n; };
  const setAt = (n, k, v) => { if (n.getAttribute(k) !== String(v)) n.setAttribute(k, v); };
  const setTxt = (n, v) => { if (n.textContent !== v) n.textContent = v; };
  const pad = (n) => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const ms = (d) => Date.parse(String(d).slice(0, 10) + 'T00:00:00Z');
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const short = (d) => { const x = new Date(ms(d)); return x.getUTCDate() + ' ' + MON[x.getUTCMonth()]; };
  const kg = (v) => String(Math.round(Number(v) * 10) / 10);
  const still = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return true; } };
  const read = (id) => { const x = dash.data(id); return { ok: x.status === 'ok', loading: x.status === 'loading', rows: x.status === 'ok' && Array.isArray(x.data) ? x.data : [] }; };
  const getSeen = () => { try { const v = parseFloat(localStorage.getItem(SEEN)); return isFinite(v) ? v : 0; } catch (e) { return 0; } };
  const setSeen = (v) => { try { localStorage.setItem(SEEN, String(v)); } catch (e) { /* only the animation */ } };

  // ---------- What the logs say ----------
  const secsOf = (r) => {
    const s = Number(r.seconds);
    if (s > 0) return s;
    try { return window.bcPlan.parseTime(r.time); } catch (e) { return NaN; }
  };
  const clock = (s) => { const v = Math.round(s); return Math.floor(v / 3600) + ':' + pad(Math.floor((v % 3600) / 60)) + ':' + pad(v % 60); };

  // Each goal: the date it was first met in or after this block, or '' if it hasn't been.
  const camps = () => {
    const from = window.bcPlan.start;
    const since = (r) => String(r.date).slice(0, 10) >= from;
    const goal = Number((read('bench_summary').rows[0] || {}).goal_kg) || 140;
    const bench = read('lift_best').rows.filter((r) => r.exercise === 'Bench press' && since(r) && Number(r.top_kg) > 0);
    const lifted = bench.find((r) => Number(r.top_kg) >= goal);
    const now = read('bw_now').rows[0] || {};
    // The plan's 0.5% a week. A slower pace picked on Food moves the bar's target, but doesn't make the camp easier to reach.
    const end = now.target_end_kg == null ? NaN : Math.min(Number(now.target_end_kg), Number(now.target_start_kg) * Math.pow(0.995, 12));
    // Three weigh-ins in the week, so one low morning doesn't count.
    const cut = isFinite(end) ? read('bw_avg7').rows.find((r) => since(r) && Number(r.avg7) <= end && Number(r.weighins_in_window) >= 3) : null;
    const run = read('all_runs').rows.find((r) => since(r) && !r.reps && Number(r.distance_km) >= 42.1 && secsOf(r) < 14400);
    return {
      abs: { on: cut ? String(cut.date) : '', target: isFinite(end) ? end : null },
      bench: { on: lifted ? String(lifted.date) : '', goal, best: bench.reduce((m, r) => Math.max(m, Number(r.top_kg)), 0) || null },
      marathon: { on: run ? String(run.date) : '', time: run ? clock(secsOf(run)) : '' },
    };
  };

  // Where the climb is. pos counts weeks from the cabin: 2.5 is halfway through week 3.
  const state = (day) => {
    const P = window.bcPlan;
    const d = day || today();
    const start = ms(P.start);
    const phase = d < P.start ? 'before' : d > P.end ? 'after' : 'on';
    const cur = phase === 'on' ? Math.floor((ms(d) - start) / (7 * DAY)) + 1 : phase === 'after' ? WEEKS + 1 : 0;
    const dd = P.done();
    const weeks = Array.from({ length: WEEKS }, (x, i) => {
      const mon = iso(start + i * 7 * DAY);
      const c = P.weekCount(mon, dd);
      const n = i + 1;
      return { n, mon, sun: iso(start + (i * 7 + 6) * DAY), done: c.done, planned: c.planned, when: n < cur ? 'past' : n === cur ? 'now' : 'next' };
    });
    const now = weeks[cur - 1];
    const part = now && now.planned ? Math.min(1, now.done / now.planned) : 0;
    const loading = !!dd.loading;
    const segs = [];
    if (!loading) weeks.forEach((w) => {
      const to = w.when === 'past' && w.done > 0 ? w.n : w.when === 'now' && part > 0 ? w.n - 1 + part : 0;
      if (!to) return;
      const last = segs[segs.length - 1];
      if (last && last[1] === w.n - 1) last[1] = to; else segs.push([w.n - 1, to]);
    });
    return { day: d, phase, cur, weeks, part, loading, segs, pos: phase === 'after' ? WEEKS : cur ? cur - 1 + (loading ? 0 : part) : 0, camps: camps() };
  };

  // ---------- Words ----------
  const weekText = (S, n) => {
    const w = S.weeks[n - 1];
    const a = short(w.mon); const b = short(w.sun);
    const dates = a.split(' ')[1] === b.split(' ')[1] ? a.split(' ')[0] + ' to ' + b : a + ' to ' + b;
    const kind = [4, 8].includes(n) ? ', lighter week' : n === 12 ? ', test week' : '';
    return 'Week ' + n + ', ' + dates + kind + (w.when === 'now' || (w.when === 'past' && w.done > 0) ? ': ' + w.done + ' of ' + w.planned + ' done' : '');
  };
  const restText = (S) => {
    if (S.loading) return '';
    if (S.phase === 'before') return 'Starts ' + short(window.bcPlan.start);
    if (S.phase === 'after') return 'Block finished ' + short(window.bcPlan.end);
    const w = S.weeks[S.cur - 1];
    return w.done + ' of ' + w.planned + ' done this week';
  };
  const campText = (S, id) => {
    const c = S.camps[id];
    if (id === 'abs') return c.on ? 'Abs cut reached, ' + short(c.on) : 'Abs cut: ' + (c.target ? kg(c.target) + ' kg average by ' : 'by ') + short(window.bcPlan.end);
    if (id === 'bench') return 'Bench ' + kg(c.goal) + ' kg' + (c.on ? ' lifted, ' + short(c.on) : c.best ? ': best this block ' + kg(c.best) + ' kg' : ': not yet');
    return c.on ? 'Sub-4 marathon done, ' + c.time : 'Sub-4 marathon: ' + (S.phase === 'after' ? 'not yet' : 'after this block');
  };
  const pickText = (S, pick) => (!pick ? restText(S) : typeof pick === 'number' ? weekText(S, pick) : campText(S, pick));

  // ---------- The picture ----------
  // x, y: the tent's (or flag's) foot. tx, ty: its label. box: the tap area.
  const CAMPS = [
    { id: 'marathon', name: 'Sub-4 marathon', x: 180, y: 20, tx: 209, ty: 5, end: false, color: '#4c7390', box: [166, -12, 146, 40] },
    { id: 'bench', name: 'bench', x: 168, y: 80, tx: 154, ty: 79, end: true, color: '#a94f5b', box: [28, 49, 146, 40] },
    { id: 'abs', name: 'Abs cut', x: 165, y: 126, tx: 151, ty: 125, end: true, color: '#b4532f', box: [80, 104, 90, 40] },
  ];
  const tent = (c) => {
    const g = sv('g', { class: 'tr-tent', transform: 'translate(' + c.x + ' ' + c.y + ')' });
    g.append(sv('circle', { class: 'tr-glow', cx: 0, cy: -3, r: 17, fill: 'url(#tr-glow)' }),
      sv('path', { class: 'tr-body', d: 'M-9 0 L0 -12.5 L9 0 Z', fill: c.color }),
      sv('path', { class: 'tr-door', d: 'M-3.2 0 L0 -7.5 L3.2 0 Z' }),
      sv('path', { class: 'tr-pole', d: 'M0 -12.5 L-1.6 -15 M0 -12.5 L1.6 -15' }));
    return g;
  };
  const flag = (c) => {
    const g = sv('g', { class: 'tr-tent', transform: 'translate(' + c.x + ' ' + c.y + ')' });
    g.append(sv('circle', { class: 'tr-glow', cx: 6, cy: -20, r: 17, fill: 'url(#tr-glow)' }), sv('path', { class: 'tr-mast', d: 'M0 1 V-28' }), sv('path', { class: 'tr-body', d: 'M1 -28 L22 -22 L1 -16 Z', fill: c.color }));
    return g;
  };

  const mount = (el) => {
    const m = { sig: '', pick: null, at: null, raf: 0, S: null, seen: false };
    const box = mk('div', 'tr-scene');
    const svg = sv('svg', { class: 'tr-svg', viewBox: [VIEW.x, VIEW.y, VIEW.w, VIEW.h].join(' '), role: 'img' });
    svg.innerHTML = SCENE + '<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path class="tr-path" stroke="#2a2720" stroke-width="4" opacity="0.45"/><path class="tr-path" stroke="#9c8a70" stroke-width="2.6" opacity="0.8"/><path class="tr-path" stroke="#e6d8bd" stroke-width="1.1" opacity="0.75"/></g>' + ROCKS + CABIN;

    // The path as points, so any stretch of it can be drawn and the marker placed.
    const whole = sv('path', { d: PATH, class: 'tr-on', fill: 'none' });
    const under = sv('path', { class: 'tr-under', fill: 'none' });
    svg.append(under, whole);
    const L = whole.getTotalLength();
    const N = 480;
    const pts = Array.from({ length: N + 1 }, (x, i) => { const p = whole.getPointAtLength(L * i / N); return [p.x, p.y]; });
    const at = (week) => {
      const f = Math.max(0, Math.min(1, week * END / WEEKS)) * N;
      const i = Math.min(N - 1, Math.floor(f)); const t = f - i;
      return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
    };
    const r1 = (v) => Math.round(v * 10) / 10;
    const stretch = (a, b) => {
      if (!(b > a)) return '';
      const k = N * END / WEEKS;
      const mid = pts.slice(Math.floor(a * k) + 1, Math.ceil(b * k));
      return 'M' + [at(a), ...mid, at(b)].map((p) => r1(p[0]) + ' ' + r1(p[1])).join('L');
    };
    const block = stretch(0, WEEKS);
    svg.querySelectorAll('.tr-path').forEach((p) => p.setAttribute('d', block));
    const above = 'M' + pts.slice(Math.ceil(N * END)).map((p) => r1(p[0]) + ' ' + r1(p[1])).join('L');
    under.setAttribute('d', above);
    whole.setAttribute('d', above);

    m.lit = sv('path', { class: 'tr-lit' });
    m.dots = Array.from({ length: WEEKS }, (x, i) => { const p = at(i + 1); return sv('circle', { class: 'tr-dot', cx: r1(p[0]), cy: r1(p[1]), r: 2 }); });
    svg.append(m.lit, ...m.dots);
    m.camps = {};
    CAMPS.forEach((c) => {
      const g = sv('g', { class: 'tr-camp' });
      const t = sv('text', { class: 'tr-l', x: c.tx, y: c.ty });
      if (c.end) t.setAttribute('text-anchor', 'end');
      g.append(c.id === 'marathon' ? flag(c) : tent(c), t);
      svg.append(g);
      // The tap area is a real button over the picture.
      const b = mk('button', 'tr-b');
      b.type = 'button';
      b.style.left = (c.box[0] - VIEW.x) / VIEW.w * 100 + '%';
      b.style.top = (c.box[1] + c.box[3] / 2 - VIEW.y) / VIEW.h * 100 + '%';
      b.style.width = c.box[2] / VIEW.w * 100 + '%';
      b.addEventListener('click', (e) => { e.stopPropagation(); choose(c.id); });
      m.camps[c.id] = { g, t, b, c };
    });
    m.me = sv('g', { class: 'tr-me' });
    m.meT = sv('text', { class: 'tr-l tr-me-l', x: 10, y: 4.5 });
    m.me.append(sv('circle', { r: 5 }), m.meT);
    svg.append(m.me);

    box.append(svg, ...CAMPS.map((c) => m.camps[c.id].b));
    m.cap = mk('p', 'tr-cap');
    m.cap.setAttribute('role', 'status');
    m.list = mk('ul', 'ft-vh');
    el.append(box, m.cap, m.list);
    m.svg = svg;

    const choose = (v) => { m.pick = m.pick === v ? null : v; words(m); };
    // Anywhere else on the picture picks the nearest week. A swipe between screens isn't a tap.
    let down = null;
    box.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    box.addEventListener('click', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return;
      const b = svg.getBoundingClientRect();
      const k = b.width / VIEW.w;
      let best = 0; let near = 30;
      for (let n = 1; n <= WEEKS; n += 1) {
        const p = at(n);
        const d = Math.hypot(b.left + (p[0] - VIEW.x) * k - e.clientX, b.top + (p[1] - VIEW.y) * k - e.clientY);
        if (d < near) { near = d; best = n; }
      }
      if (best) choose(best); else if (m.pick) { m.pick = null; words(m); }
    });

    // Draws the climb as far as `pos`, which the animation moves.
    m.show = (pos) => {
      m.at = pos;
      const S = m.S;
      setAt(m.lit, 'd', S.segs.map((s) => stretch(s[0], Math.min(s[1], pos))).join('') || 'M0 0');
      const p = at(pos);
      // The label goes on whichever side the trail doesn't head next, once it's clear of the cabin.
      const goal = at(S.pos); const next = at(Math.min(WEEKS, S.pos + 0.7));
      const left = S.phase === 'on' && goal[0] > 135 && next[0] > goal[0] + 3;
      setAt(m.meT, 'x', left ? -10 : 10); setAt(m.meT, 'text-anchor', left ? 'end' : 'start');
      setAt(m.me, 'transform', 'translate(' + r1(p[0]) + ' ' + r1(p[1]) + ')');
      m.dots.forEach((d, i) => { const w = S.weeks[i]; const c = 'tr-dot' + (w.when === 'past' && w.done > 0 && pos >= i + 1 - 1e-6 ? ' tr-got' : '') + (m.pick === i + 1 ? ' tr-pick' : ''); setAt(d, 'class', c); });
    };
    const climb = () => {
      const from = m.at; const to = m.S.pos; const len = from < 0.01 ? 900 : 500;
      let t0 = 0;
      setSeen(to);
      const step = (t) => {
        if (!t0) t0 = t;
        const f = Math.min(1, (t - t0) / len);
        m.raf = f < 1 ? requestAnimationFrame(step) : 0;
        m.show(f < 1 ? from + (to - from) * (1 - Math.pow(1 - f, 3)) : m.S.pos);
      };
      m.raf = requestAnimationFrame(step);
    };
    // Goals starts off screen, so the climb waits until it can be seen.
    m.go = () => {
      if (document.documentElement.classList.contains('bc-splashing')) { setTimeout(m.go, 300); return; }
      if (m.seen && !m.raf && m.S && !m.S.loading && m.at < m.S.pos - 1e-6) climb();
    };
    if (typeof IntersectionObserver === 'function') new IntersectionObserver((es) => { m.seen = es[es.length - 1].isIntersecting; m.go(); }, { threshold: 0.5 }).observe(box);
    else m.seen = true;
    return m;
  };

  const words = (m) => {
    const S = m.S;
    setTxt(m.cap, pickText(S, m.pick));
    CAMPS.forEach((c) => setAt(m.camps[c.id].b, 'aria-pressed', String(m.pick === c.id)));
    m.show(m.at);
  };

  const update = (el, m) => {
    const S = state();
    const sig = JSON.stringify(S);
    if (sig === m.sig) return;
    m.sig = sig;
    m.S = S;
    setTxt(m.meT, S.phase === 'before' ? 'Base camp' : S.phase === 'after' ? 'Block done' : 'Week ' + S.cur);
    CAMPS.forEach((c) => {
      const o = m.camps[c.id];
      const on = !!S.camps[c.id].on;
      const name = c.id === 'bench' ? kg(S.camps.bench.goal) + ' kg bench' : c.name;
      setAt(o.g, 'class', 'tr-camp' + (on ? ' tr-reached' : ''));
      setTxt(o.t, name + (on ? ' ✓' : ''));
      setAt(o.b, 'aria-label', name + (on ? ', reached' : ', not yet'));
    });
    const got = S.weeks.filter((w) => w.when === 'past' && w.done > 0).length;
    const yes = CAMPS.slice().reverse().filter((c) => S.camps[c.id].on).map((c) => m.camps[c.id].t.textContent.replace(' ✓', ''));
    setAt(m.svg, 'aria-label', (S.phase === 'before' ? 'At base camp, before week 1.' : S.phase === 'after' ? 'The 12-week block is over.' : 'Week ' + S.cur + ' of 12.') + ' ' + got + (got === 1 ? ' week' : ' weeks') + ' climbed. ' + (yes.length ? 'Reached: ' + yes.join(', ') + '.' : 'No goals reached yet.'));
    m.list.replaceChildren(...(S.loading ? [] : S.weeks.filter((w) => w.when !== 'next').map((w) => mk('li', '', weekText(S, w.n)))));

    if (m.raf) { cancelAnimationFrame(m.raf); m.raf = 0; }
    const was = m.at == null ? getSeen() : m.at;
    if (S.loading) m.at = S.pos;
    else if (still() || was >= S.pos) { m.at = S.pos; setSeen(S.pos); } else m.at = was;
    words(m);
    m.go();
  };

  dash.draw('trail', { mount, update });
  window.bcTrail = { camps, state };
})();
