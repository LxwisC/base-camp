// Run files: reads a Strava bulk export (the zip Strava emails you) or loose .fit / .gpx / .tcx files (also .gz),
// and turns each run into Base Camp's run shape with best efforts, km splits and laps worked out here.
// Everything runs in the browser, one file at a time, so a big export doesn't fill the phone's memory.
// No libraries: the zip, gzip, FIT, GPX and TCX readers are all below. Same engine will read Base Camp's own GPS later
// through bcRunFiles.fromStream.
(function (root) {
  'use strict';

  // ===================== Small helpers =====================
  const MAX_MPS = 7.5; // faster than 2:13 /km is a GPS glitch for this runner
  const BE_M = [400, 805, 1000, 1609, 3219, 5000, 10000, 15000, 16093, 20000, 21097, 30000, 42195];
  const FIT_EPOCH_MS = 631065600000; // 1989-12-31T00:00:00Z
  const fin = (x) => typeof x === 'number' && isFinite(x);
  const r0 = (x) => (fin(x) ? Math.round(x) : null);
  const r1 = (x) => (fin(x) ? Math.round(x * 10) / 10 : null);
  const r2 = (x) => (fin(x) ? Math.round(x * 100) / 100 : null);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const utf8 = (u8) => new TextDecoder('utf-8').decode(u8);
  const lower = (s) => String(s || '').toLowerCase();
  const baseName = (p) => String(p).split(/[\\/]/).pop();

  class UserError extends Error {}
  // A per-file problem: `why` is plain English for the import summary.
  const fail = (why) => { const e = new Error(why); e.why = why; return e; };

  // Europe/London wall time from a UTC instant.
  let ldnFmt = null;
  function london(ms) {
    if (!ldnFmt) ldnFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    const p = {};
    ldnFmt.formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
    const hh = p.hour === '24' ? '00' : p.hour;
    return { date: `${p.year}-${p.month}-${p.day}`, start: `${p.year}-${p.month}-${p.day}T${hh}:${p.minute}`, stamp: `${p.year}${p.month}${p.day}${hh}${p.minute}${p.second}` };
  }

  // ===================== Byte streams =====================
  // Reads a stream to one Uint8Array. If it breaks after giving some data (a gzip with junk on the end), keep what came.
  async function readAll(stream) {
    const reader = stream.getReader();
    const parts = []; let n = 0;
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; }
    } catch (e) {
      if (!n) throw e;
    }
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(n); let o = 0;
    parts.forEach((p) => { out.set(p, o); o += p.length; });
    return out;
  }
  function inflate(blob, format) {
    if (typeof DecompressionStream === 'undefined') throw fail('This browser can\'t unzip files (update Safari or Chrome).');
    return readAll(blob.stream().pipeThrough(new DecompressionStream(format)));
  }
  const gunzip = (u8) => inflate(new Blob([u8]), 'gzip');
  const isGzip = (u8) => u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b;
  const bytesOf = async (blob, start, len) => new Uint8Array(await blob.slice(start, start + len).arrayBuffer());

  // ===================== ZIP reader (central directory, ZIP64, data descriptors) =====================
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
  const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 0x100000000;

  async function zipEntries(blob) {
    const size = blob.size;
    if (size < 22) throw new UserError('This file isn\'t a zip file. Choose the zip Strava emailed you (export_… .zip).');
    const tailLen = Math.min(size, 65557);
    const tailAt = size - tailLen;
    const tail = await bytesOf(blob, tailAt, tailLen);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { e = i; break; }
    if (e < 0) throw new UserError('This file isn\'t a zip file, or it didn\'t finish downloading. Choose the zip Strava emailed you (export_… .zip).');
    let count = u16(tail, e + 10); let cdSize = u32(tail, e + 12); let cdOff = u32(tail, e + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
      // ZIP64: locator sits just before the EOCD.
      const locAbs = tailAt + e - 20;
      const loc = locAbs >= 0 ? await bytesOf(blob, locAbs, 20) : null;
      if (!loc || u32(loc, 0) !== 0x07064b50) throw new UserError('This zip file looks damaged. Try downloading it again.');
      const recAt = u64(loc, 8);
      const rec = await bytesOf(blob, recAt, 56);
      if (u32(rec, 0) !== 0x06064b50) throw new UserError('This zip file looks damaged. Try downloading it again.');
      count = u64(rec, 32); cdSize = u64(rec, 40); cdOff = u64(rec, 48);
    }
    if (cdOff + cdSize > size) throw new UserError('This zip file is incomplete. Try downloading it again.');
    const cd = await bytesOf(blob, cdOff, cdSize);
    const out = [];
    let p = 0;
    while (p + 46 <= cd.length && u32(cd, p) === 0x02014b50) {
      const flags = u16(cd, p + 8); const method = u16(cd, p + 10);
      let comp = u32(cd, p + 20); let raw = u32(cd, p + 24);
      const nl = u16(cd, p + 28); const xl = u16(cd, p + 30); const cl = u16(cd, p + 32);
      let off = u32(cd, p + 42);
      const name = utf8(cd.subarray(p + 46, p + 46 + nl));
      // ZIP64 extra field: only the values that were 0xFFFFFFFF are there, in this order.
      let x = p + 46 + nl; const xEnd = x + xl;
      while (x + 4 <= xEnd) {
        const id = u16(cd, x); const len = u16(cd, x + 2); let q = x + 4;
        if (id === 1) {
          if (raw === 0xffffffff && q + 8 <= x + 4 + len) { raw = u64(cd, q); q += 8; }
          if (comp === 0xffffffff && q + 8 <= x + 4 + len) { comp = u64(cd, q); q += 8; }
          if (off === 0xffffffff && q + 8 <= x + 4 + len) { off = u64(cd, q); q += 8; }
        }
        x += 4 + len;
      }
      if (!name.endsWith('/')) out.push({ name, flags, method, comp, raw, off });
      p += 46 + nl + xl + cl;
    }
    if (!out.length && count) throw new UserError('This zip file looks damaged. Try downloading it again.');
    return out;
  }
  // One entry's bytes. Sizes come from the central directory (right even with data descriptors, bit 3).
  async function zipRead(blob, en) {
    if (en.flags & 1) throw fail('This file is password-protected in the zip.');
    const lh = await bytesOf(blob, en.off, 30);
    if (u32(lh, 0) !== 0x04034b50) throw fail('This file is damaged in the zip.');
    const start = en.off + 30 + u16(lh, 26) + u16(lh, 28);
    const data = blob.slice(start, start + en.comp);
    if (en.method === 0) return new Uint8Array(await data.arrayBuffer());
    if (en.method === 8) {
      try { return await inflate(data, 'deflate-raw'); } catch (e) { throw fail('This file couldn\'t be unzipped (damaged).'); }
    }
    throw fail('This file is packed in a way Base Camp can\'t unzip.');
  }

  // ===================== CSV (RFC 4180) =====================
  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = []; let row = []; let f = ''; let i = 0; const n = text.length;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 34) { // quoted field
        i++;
        for (;;) {
          const j = text.indexOf('"', i);
          if (j < 0) { f += text.slice(i); i = n; break; }
          f += text.slice(i, j);
          if (text.charCodeAt(j + 1) === 34) { f += '"'; i = j + 2; } else { i = j + 1; break; }
        }
      } else if (c === 44) { row.push(f); f = ''; i++; }
      else if (c === 10 || c === 13) {
        row.push(f); f = ''; rows.push(row); row = [];
        i += c === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      } else {
        // Unquoted run up to the next comma or line end.
        let j = i;
        while (j < n) { const d = text.charCodeAt(j); if (d === 44 || d === 10 || d === 13) break; j++; }
        f += text.slice(i, j); i = j;
      }
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.length > 1 || r[0] !== '');
  }
  // "5012.3", "5,01" (decimal comma), "1,234.5", "1.234,5", " 42 " -> number; '' -> null.
  function num(s) {
    let t = String(s == null ? '' : s).trim().replace(/[\s\u00a0\u202f']/g, '');
    if (!t) return null;
    const c = t.lastIndexOf(','); const d = t.lastIndexOf('.');
    if (c >= 0 && d >= 0) t = c > d ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (c >= 0) t = /^-?\d{1,3}(,\d{3})+$/.test(t) && t.split(',').length > 2 ? t.replace(/,/g, '') : t.replace(',', '.');
    const v = Number(t);
    return isFinite(v) ? v : null;
  }
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  // Strava's CSV dates are UTC: "Dec 20, 2026, 8:14:00 AM" (also "20 Dec 2026, 08:14:00" and ISO). Returns ms or null.
  function csvDate(s) {
    s = String(s || '').trim();
    const ampm = (h, ap) => { if (!ap) return h; const pm = /p/i.test(ap); return (h % 12) + (pm ? 12 : 0); };
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    m = s.match(/^([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/);
    if (m && lower(m[1]) in MON) return Date.UTC(+m[3], MON[lower(m[1])], +m[2], ampm(+m[4], m[7]), +m[5], +(m[6] || 0));
    m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?,?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/);
    if (m && lower(m[2]) in MON) return Date.UTC(+m[3], MON[lower(m[2])], +m[1], ampm(+m[4], m[7]), +m[5], +(m[6] || 0));
    return null;
  }
  const RUN_TYPES = { run: 'Run', trailrun: 'TrailRun', virtualrun: 'VirtualRun' };
  const runType = (s) => RUN_TYPES[lower(s).replace(/[^a-z]/g, '')] || null;

  // Strava's activities.csv -> rows of plain values. Columns are found by name; some names appear twice
  // (the first "Distance" is km, the later one is metres; the later "Elapsed Time" is the detailed one).
  function readActivitiesCsv(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new UserError('activities.csv in this zip is empty.');
    const head = rows[0].map((h) => lower(h).replace(/\s+/g, ' ').trim());
    const all = (name) => head.reduce((a, h, i) => (h === name ? a.concat(i) : a), []);
    const first = (name) => all(name)[0];
    const last = (name) => { const a = all(name); return a.length ? a[a.length - 1] : undefined; };
    const col = {
      id: first('activity id'), date: first('activity date'), name: first('activity name'), type: first('activity type'),
      desc: first('activity description'), ela: last('elapsed time'), mov: last('moving time'), elev: last('elevation gain'),
      hr: last('average heart rate'), hrMax: last('max heart rate'), cal: last('calories'), file: first('filename'),
    };
    const dists = all('distance');
    if (col.id == null || col.date == null || col.type == null || !dists.length) {
      throw new UserError('This zip\'s activities.csv isn\'t in the layout Base Camp knows (it needs English column names like "Activity ID", "Activity Type" and "Distance"). Set Strava\'s language to English, request the export again, and try that zip.');
    }
    const dM = dists.length > 1 ? dists[dists.length - 1] : null; // metres
    const dK = dists[0]; // km in the summary part
    const cell = (r, i) => (i == null ? '' : String(r[i] == null ? '' : r[i]).trim());
    return rows.slice(1).map((r) => {
      let m = dM != null ? num(cell(r, dM)) : null;
      if (!(m > 0)) { const k = num(cell(r, dK)); m = k > 0 ? (k > 500 ? k : k * 1000) : null; } // a lone column over 500 is metres already
      return {
        id: cell(r, col.id), startMs: csvDate(cell(r, col.date)), name: cell(r, col.name), typeRaw: cell(r, col.type),
        sport: runType(cell(r, col.type)), desc: cell(r, col.desc), ela: num(cell(r, col.ela)), mov: num(cell(r, col.mov)),
        m, elev: num(cell(r, col.elev)), hr: num(cell(r, col.hr)), hrMax: num(cell(r, col.hrMax)), cal: num(cell(r, col.cal)),
        file: cell(r, col.file),
      };
    }).filter((r) => r.id);
  }

  // ===================== FIT decoder =====================
  const FIT_MAKERS = { 1: 'Garmin', 23: 'Suunto', 32: 'Wahoo', 123: 'Polar', 260: 'Zwift', 265: 'Strava', 294: 'COROS' };
  const WANT = { 0: 1, 12: 1, 18: 1, 19: 1, 20: 1, 23: 1 }; // file_id, sport, session, lap, record, device_info
  function fitVal(dv, u8, o, sz, bt, le) {
    switch (bt & 0x1f) {
      case 0: case 2: case 13: { const v = u8[o]; return v === 0xff ? null : v; }
      case 10: { const v = u8[o]; return v === 0 ? null : v; }
      case 1: { const v = dv.getInt8(o); return v === 0x7f ? null : v; }
      case 3: if (sz < 2) return null; { const v = dv.getInt16(o, le); return v === 0x7fff ? null : v; }
      case 4: if (sz < 2) return null; { const v = dv.getUint16(o, le); return v === 0xffff ? null : v; }
      case 11: if (sz < 2) return null; { const v = dv.getUint16(o, le); return v === 0 ? null : v; }
      case 5: if (sz < 4) return null; { const v = dv.getInt32(o, le); return v === 0x7fffffff ? null : v; }
      case 6: if (sz < 4) return null; { const v = dv.getUint32(o, le); return v === 0xffffffff ? null : v; }
      case 12: if (sz < 4) return null; { const v = dv.getUint32(o, le); return v === 0 ? null : v; }
      case 8: if (sz < 4) return null; { if (dv.getUint32(o, le) === 0xffffffff) return null; const v = dv.getFloat32(o, le); return isFinite(v) ? v : null; }
      case 9: if (sz < 8) return null; { const v = dv.getFloat64(o, le); return isFinite(v) ? v : null; }
      case 7: { let e = o; while (e < o + sz && u8[e]) e++; const s = utf8(u8.subarray(o, e)).trim(); return s || null; }
      default: return null; // 64-bit ints: not needed
    }
  }
  function decodeFit(u8) {
    if (u8.length < 14 || u8[8] !== 0x2e || u8[9] !== 0x46 || u8[10] !== 0x49 || u8[11] !== 0x54) throw fail('This isn\'t a FIT file, or it\'s damaged.');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const len = u8.length;
    const R = { ts: [], lat: [], lon: [], alt: [], hr: [], cad: [], dist: [] };
    const laps = []; const sessions = []; const sports = []; let fileId = null; let devName = null;
    let pos = 0; let lastTs = 0; let damaged = false;
    while (pos + 12 <= len) {
      const hs = u8[pos];
      if ((hs !== 12 && hs !== 14) || u8[pos + 8] !== 0x2e || u8[pos + 9] !== 0x46 || u8[pos + 10] !== 0x49 || u8[pos + 11] !== 0x54) break;
      const dataSize = dv.getUint32(pos + 4, true);
      let p = pos + hs;
      const end = dataSize > 0 && p + dataSize <= len ? p + dataSize : len;
      const defs = new Array(16);
      while (p < end) {
        const h = u8[p++];
        let local; let cts = null;
        if (h & 0x80) { // compressed timestamp header
          local = (h >> 5) & 3;
          const off = h & 0x1f;
          cts = lastTs + ((off - (lastTs & 0x1f)) & 0x1f);
          lastTs = cts;
        } else if (h & 0x40) { // definition
          if (p + 5 > end) { damaged = true; break; }
          const le = u8[p + 1] === 0;
          const g = dv.getUint16(p + 2, le);
          const nf = u8[p + 4]; p += 5;
          if (p + nf * 3 > end) { damaged = true; break; }
          const fields = []; let size = 0; let tsAt = -1;
          for (let k = 0; k < nf; k++) {
            const f = { num: u8[p], sz: u8[p + 1], bt: u8[p + 2], off: size };
            if (f.num === 253 && f.sz >= 4) tsAt = size;
            fields.push(f); size += f.sz; p += 3;
          }
          if (h & 0x20) { // developer fields: skip by size
            const nd = u8[p++] || 0;
            for (let k = 0; k < nd; k++) { size += u8[p + 1] || 0; p += 3; }
          }
          defs[h & 0x0f] = { g, le, fields, size, tsAt };
          continue;
        } else local = h & 0x0f;
        const def = defs[local];
        if (!def) { damaged = true; break; } // data before its definition: can't know its size
        if (p + def.size > end) { damaged = true; break; }
        if (def.tsAt >= 0) { const t = dv.getUint32(p + def.tsAt, def.le); if (t !== 0xffffffff) lastTs = t; }
        if (WANT[def.g]) {
          const v = {};
          for (let k = 0; k < def.fields.length; k++) {
            const f = def.fields[k];
            v[f.num] = fitVal(dv, u8, p + f.off, f.sz, f.bt, def.le);
          }
          const ts = v[253] != null ? v[253] : cts;
          if (def.g === 20) {
            if (ts != null) {
              const lat = v[0] != null && v[1] != null && !(v[0] === 0 && v[1] === 0) ? v[0] * (180 / 2147483648) : NaN;
              const lon = Number.isNaN(lat) ? NaN : v[1] * (180 / 2147483648);
              const alt = v[78] != null ? v[78] / 5 - 500 : v[2] != null ? v[2] / 5 - 500 : NaN;
              const hr = v[3] != null ? v[3] : NaN; const cad = v[4] != null ? v[4] : NaN;
              const dist = v[5] != null ? v[5] / 100 : NaN;
              const n = R.ts.length;
              if (n && R.ts[n - 1] === ts) { // same second: merge
                const fill = (a, x) => { if (Number.isNaN(a[n - 1]) && !Number.isNaN(x)) a[n - 1] = x; };
                fill(R.lat, lat); fill(R.lon, lon); fill(R.alt, alt); fill(R.hr, hr); fill(R.cad, cad); fill(R.dist, dist);
              } else if (!n || ts > R.ts[n - 1]) {
                R.ts.push(ts); R.lat.push(lat); R.lon.push(lon); R.alt.push(alt); R.hr.push(hr); R.cad.push(cad); R.dist.push(dist);
              }
            }
          } else if (def.g === 19) {
            laps.push({ start: v[2], ela: v[7] != null ? v[7] / 1000 : null, mov: v[8] != null ? v[8] / 1000 : null, m: v[9] != null ? v[9] / 100 : null, hr: v[15] });
          } else if (def.g === 18) {
            sessions.push({ sport: v[5], sub: v[6], start: v[2], ela: v[7] != null ? v[7] / 1000 : null, mov: v[8] != null ? v[8] / 1000 : null, m: v[9] != null ? v[9] / 100 : null, cal: v[11], asc: v[22], hr: v[16], hrMax: v[17], cad: v[18] });
          } else if (def.g === 12) {
            sports.push({ sport: v[0], sub: v[1] });
          } else if (def.g === 0) {
            if (!fileId) fileId = { maker: v[1], product: v[2], name: typeof v[8] === 'string' ? v[8] : null };
          } else if (def.g === 23) {
            if (!devName && typeof v[27] === 'string' && (v[0] === 0 || v[0] == null)) devName = v[27];
          }
        }
        p += def.size;
      }
      if (damaged) break;
      pos = end + 2; // CRC
    }
    if (!R.ts.length && !sessions.length) throw fail(damaged ? 'This FIT file is damaged.' : 'This FIT file has no recorded data.');
    const ses = sessions.find((s) => s.sport === 1) || sessions[0] || null;
    const sp = ses || sports[0] || {};
    const maker = fileId && FIT_MAKERS[fileId.maker];
    const dev = (fileId && fileId.name) || devName ? [maker, (fileId && fileId.name) || devName].filter(Boolean).join(' ') : maker || null;
    const startTs = ses && ses.start != null && (!R.ts.length || ses.start <= R.ts[0]) ? ses.start : R.ts.length ? R.ts[0] : ses.start;
    return {
      kind: 'fit',
      startMs: startTs != null ? FIT_EPOCH_MS + startTs * 1000 : null,
      t: R.ts.map((x) => FIT_EPOCH_MS + x * 1000), lat: R.lat, lon: R.lon, alt: R.alt, hr: R.hr, cad: R.cad,
      dist: R.dist.some((x) => !Number.isNaN(x)) ? R.dist : null,
      laps: laps.filter((l) => l.m != null && (l.mov || l.ela)).map((l) => [l.m, l.mov != null ? l.mov : l.ela, l.hr]),
      sport: sp.sport === 1 ? 'running' : sp.sport == null || sp.sport === 0 ? null : 'other',
      treadmill: sp.sport === 1 && (sp.sub === 1 || sp.sub === 58), // treadmill, virtual activity
      dev,
      ses: ses ? { mov: ses.mov, ela: ses.ela, m: ses.m, asc: ses.asc, hr: ses.hr, hrMax: ses.hrMax, cad: ses.cad, cal: ses.cal } : null,
    };
  }

  // ===================== GPX / TCX (regex scan, no DOM, works in workers and node) =====================
  const tagRe = new Map();
  const tag = (s, name) => {
    let re = tagRe.get(name);
    if (!re) { re = new RegExp('<(?:[\\w-]+:)?' + name + '\\b[^>]*>\\s*([^<]*?)\\s*</(?:[\\w-]+:)?' + name + '>', 'i'); tagRe.set(name, re); }
    const m = s.match(re); return m ? m[1] : null;
  };
  const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
  const nOr = (s) => { if (s == null || s === '') return NaN; const v = Number(s); return isFinite(v) ? v : NaN; };
  const isoMs = (s) => { if (!s) return NaN; const v = Date.parse(s.trim()); return isFinite(v) ? v : NaN; };

  function decodeGpx(text) {
    if (!/<gpx\b/i.test(text)) throw fail('This isn\'t a GPX file, or it\'s damaged.');
    const t = []; const lat = []; const lon = []; const alt = []; const hr = []; const cad = []; const segStart = [];
    const trk = text.match(/<trk\b[\s\S]*?(?=<trkseg\b)/i);
    const name = trk ? tag(trk[0], 'name') : tag(text.slice(0, 4000), 'name');
    const type = trk ? tag(trk[0], 'type') : null;
    const creator = (text.slice(0, 2000).match(/<gpx\b[^>]*\bcreator\s*=\s*["']([^"']*)["']/i) || [])[1] || null;
    const segs = text.split(/<trkseg\b/i).slice(1);
    const pt = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/gi;
    segs.forEach((seg) => {
      let first = true; let m;
      pt.lastIndex = 0;
      while ((m = pt.exec(seg))) {
        const a = m[1]; const body = m[2] || '';
        const la = nOr((a.match(/\blat\s*=\s*["']([^"']+)/i) || [])[1]);
        const lo = nOr((a.match(/\blon\s*=\s*["']([^"']+)/i) || [])[1]);
        const tm = isoMs(tag(body, 'time'));
        if (Number.isNaN(tm)) continue;
        t.push(tm); lat.push(la); lon.push(lo); alt.push(nOr(tag(body, 'ele')));
        hr.push(nOr(tag(body, 'hr') || tag(body, 'heartrate')));
        cad.push(nOr(tag(body, 'cad') || tag(body, 'cadence') || tag(body, 'runcadence')));
        segStart.push(first); first = false;
      }
    });
    if (t.length < 2) throw fail('This GPX file has no timed track points.');
    const ty = lower(type);
    return {
      kind: 'gpx', startMs: t[0], t, lat, lon, alt, hr, cad, dist: null, segStart, laps: [],
      sport: !ty ? null : /run|^9$/.test(ty) ? 'running' : 'other', treadmill: false,
      name: name ? unesc(name) : null, dev: creator && !/strava/i.test(creator) ? unesc(creator) : null, ses: null,
    };
  }

  function decodeTcx(text) {
    if (!/<TrainingCenterDatabase\b/i.test(text)) throw fail('This isn\'t a TCX file, or it\'s damaged.');
    const act = text.match(/<Activity\b[^>]*\bSport\s*=\s*["']([^"']*)["']/i);
    const t = []; const lat = []; const lon = []; const alt = []; const hr = []; const cad = []; const dist = []; const laps = [];
    let cal = 0; let anyCal = false;
    const lapBlocks = text.split(/<Lap\b/i).slice(1);
    const tp = /<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/gi;
    lapBlocks.forEach((lb) => {
      const end = lb.search(/<\/Lap>/i);
      const body = end >= 0 ? lb.slice(0, end) : lb;
      const trackAt = body.search(/<Track\b/i);
      const head = trackAt >= 0 ? body.slice(0, trackAt) : body;
      const lm = nOr(tag(head, 'DistanceMeters')); const ls = nOr(tag(head, 'TotalTimeSeconds'));
      const ahr = head.match(/<AverageHeartRateBpm\b[^>]*>([\s\S]*?)<\/AverageHeartRateBpm>/i);
      const c = nOr(tag(head, 'Calories'));
      if (!Number.isNaN(c)) { cal += c; anyCal = true; }
      if (!Number.isNaN(lm) && ls > 0) laps.push([lm, ls, ahr ? r0(nOr(tag(ahr[1], 'Value'))) : null]);
      let m; tp.lastIndex = 0;
      while ((m = tp.exec(body))) {
        const b = m[1];
        const tm = isoMs(tag(b, 'Time'));
        if (Number.isNaN(tm)) continue;
        const h = b.match(/<HeartRateBpm\b[^>]*>([\s\S]*?)<\/HeartRateBpm>/i);
        t.push(tm); lat.push(nOr(tag(b, 'LatitudeDegrees'))); lon.push(nOr(tag(b, 'LongitudeDegrees')));
        alt.push(nOr(tag(b, 'AltitudeMeters'))); dist.push(nOr(tag(b, 'DistanceMeters')));
        hr.push(h ? nOr(tag(h[1], 'Value')) : NaN); cad.push(nOr(tag(b, 'RunCadence') || tag(b, 'Cadence')));
      }
    });
    if (t.length < 2) throw fail('This TCX file has no timed track points.');
    const creator = text.match(/<Creator\b[\s\S]*?<Name>\s*([^<]*?)\s*<\/Name>/i);
    const sport = act ? lower(act[1]) : '';
    return {
      kind: 'tcx', startMs: t[0], t, lat, lon, alt, hr, cad, dist: dist.some((x) => !Number.isNaN(x)) ? dist : null, laps,
      sport: !sport || sport === 'other' ? null : sport === 'running' ? 'running' : 'other', treadmill: false,
      dev: creator ? unesc(creator[1]) : null, ses: anyCal ? { cal } : null,
    };
  }

  // ===================== Stream maths =====================
  function haversine(a1, o1, a2, o2) {
    const R = 6371008.8; const k = Math.PI / 180;
    const dA = (a2 - a1) * k; const dO = (o2 - o1) * k;
    const s = Math.sin(dA / 2) ** 2 + Math.cos(a1 * k) * Math.cos(a2 * k) * Math.sin(dO / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }
  // Cumulative metres from positions. Points without a fix carry the distance; a jump of 50 m+ to a new GPX segment isn't added.
  function distFromPositions(lat, lon, segStart) {
    const out = new Array(lat.length); let d = 0; let pa = NaN; let po = NaN;
    for (let k = 0; k < lat.length; k++) {
      const a = lat[k]; const o = lon[k];
      if (fin(a) && fin(o) && Math.abs(a) <= 90 && Math.abs(o) <= 180) {
        if (fin(pa)) { const h = haversine(pa, po, a, o); if (!(segStart && segStart[k]) || h < 50) d += h; }
        pa = a; po = o;
      }
      out[k] = d;
    }
    return out;
  }
  // From /tmp/design/run-stats.js (tested): glitch-free cumulative distance and non-decreasing time.
  function cleanStream(distance, time) {
    const n = Math.min(distance.length, time.length);
    const d = new Array(n); const t = new Array(n);
    let raw = 0;
    for (let k = 0; k < n; k++) {
      const dk = Number(distance[k]); const tk = Number(time[k]);
      if (k === 0) { d[0] = 0; raw = isFinite(dk) ? dk : 0; t[0] = isFinite(tk) ? tk : 0; continue; }
      t[k] = isFinite(tk) && tk >= t[k - 1] ? tk : t[k - 1];
      const step = isFinite(dk) ? dk - raw : 0;
      if (isFinite(dk)) raw = dk;
      d[k] = d[k - 1] + Math.max(0, Math.min(step, MAX_MPS * Math.max(1, t[k] - t[k - 1])));
    }
    return { d, t };
  }
  function bestEffortsFromStream(distance, time, targets = BE_M, cleaned) {
    const { d, t } = cleaned || cleanStream(distance, time);
    const n = d.length; const out = [];
    if (n < 2) return out;
    const total = d[n - 1] - d[0];
    targets.slice().sort((a, b) => a - b).forEach((D) => {
      if (total < D) return;
      let i = 0; let best = Infinity; let bi = -1; let bj = -1;
      for (let j = 1; j < n; j++) {
        if (d[j] - d[0] < D) continue;
        while (i + 1 < j && d[j] - d[i + 1] >= D) i += 1;
        const at = d[j] - D;
        const dd = d[i + 1] - d[i];
        const ts = dd > 0 ? t[i] + (t[i + 1] - t[i]) * (at - d[i]) / dd : t[i];
        const el = t[j] - ts;
        if (el > 0 && el < best) { best = el; bi = i; bj = j; }
      }
      if (bi >= 0 && D / best <= MAX_MPS) out.push([D, Math.round(best), bi, bj]);
    });
    return out;
  }
  function splitsFromStream(distance, time, alt, hr, every = 1000, cleaned) {
    const { d, t } = cleaned || cleanStream(distance, time);
    const n = d.length; const out = [];
    if (n < 2) return out;
    let s0 = 0; let mark = d[0] + every;
    const seg = (a, b) => {
      let hs = 0; let hw = 0;
      for (let k = a + 1; k <= b; k++) { const w = t[k] - t[k - 1]; if (hr && hr[k] > 0) { hs += hr[k] * w; hw += w; } }
      const el = alt && isFinite(alt[a]) && isFinite(alt[b]) ? Math.round((alt[b] - alt[a]) * 10) / 10 : null;
      return [Math.round(d[b] - d[a]), Math.round(t[b] - t[a]), el, hw ? Math.round(hs / hw) : null];
    };
    for (let k = 1; k < n; k++) if (d[k] >= mark) { out.push(seg(s0, k)); s0 = k; mark += every; }
    if (d[n - 1] - d[s0] > 20) out.push(seg(s0, n - 1));
    return out;
  }
  // Moving time: time spent above 0.6 m/s, speed measured over at least 5 s so GPS jitter while standing doesn't count.
  function movingTime(d, t) {
    let mov = 0; let j = 0;
    for (let k = 1; k < d.length; k++) {
      const dt = t[k] - t[k - 1];
      if (dt <= 0) continue;
      let v;
      if (dt >= 5) { v = (d[k] - d[k - 1]) / dt; j = k; } // a gap: don't let the next window reach back across it
      else {
        while (j + 1 < k && t[k] - t[j + 1] >= 5) j++;
        const w = t[k] - t[Math.min(j, k - 1)];
        const dj = d[Math.min(j, k - 1)];
        v = w > 0 ? (d[k] - dj) / w : 0;
      }
      if (v >= 0.6) mov += dt;
    }
    return mov;
  }
  // Elevation gain: light smoothing (5 samples) then 2 m hysteresis, so GPS/baro noise doesn't add up.
  function elevGain(alt) {
    const a = alt.filter(fin);
    if (a.length < 2) return null;
    const s = new Array(a.length);
    for (let k = 0; k < a.length; k++) { let sum = 0; let c = 0; for (let q = Math.max(0, k - 2); q <= Math.min(a.length - 1, k + 2); q++) { sum += a[q]; c++; } s[k] = sum / c; }
    let ref = s[0]; let gain = 0;
    for (let k = 1; k < s.length; k++) {
      if (s[k] - ref >= 2) { gain += s[k] - ref; ref = s[k]; } else if (ref - s[k] >= 2) ref = s[k];
    }
    return gain;
  }
  // Running cadence is usually one leg (strides/min); some devices give steps/min already.
  const toSpm = (c) => (fin(c) && c > 0 ? Math.round(c > 130 ? c : c * 2) : null);
  // Laps only when they aren't plain 1 km / 1 mile auto-laps (all but the last within 25 m).
  function keepLaps(laps) {
    const L = (laps || []).filter((l) => l && fin(l[0]) && fin(l[1]) && l[1] >= 1);
    if (L.length < 2) return null;
    const auto = L.slice(0, -1).every((l) => Math.abs(l[0] - 1000) <= 25 || Math.abs(l[0] - 1609) <= 25);
    return auto ? null : L.slice(0, 60).map((l) => [r0(l[0]), r0(l[1]), r0(l[2]) || null]);
  }
  const clean = (o) => { Object.keys(o).forEach((k) => { if (o[k] == null || o[k] === '' || (Array.isArray(o[k]) && !o[k].length) || (typeof o[k] === 'number' && !isFinite(o[k]))) delete o[k]; }); return o; };

  // ===================== Stream -> run =====================
  // s: { startMs, time[] (s since start), distance[] (m, optional), lat[], lon[] (optional, used when no distance),
  //      alt[], hr[], cad[], laps [[m, s, hr]], sport, noGps, segStart[] }
  // ov: values that win over the stream (from Strava's CSV or a FIT session): { m, mov, ela, elev, hr, hrMax, spm, cal, name, dev }
  function fromStream(s, ov) {
    ov = ov || {};
    const time = s.time || [];
    let dist = s.distance;
    if (!dist || !dist.some(fin)) dist = s.lat && s.lon ? distFromPositions(s.lat, s.lon, s.segStart) : [];
    const n = Math.min(time.length, dist.length);
    const cl = n >= 2 ? cleanStream(dist, time) : null;
    const total = cl ? cl.d[n - 1] : 0;
    const usable = cl && total >= 50;
    const nb = !usable || !!s.noGps;
    const m = fin(ov.m) && ov.m > 0 ? ov.m : total;
    const elaStream = cl ? cl.t[n - 1] - cl.t[0] : null;
    let mov = fin(ov.mov) && ov.mov > 0 ? ov.mov : usable ? movingTime(cl.d, cl.t) : null;
    if (!(mov > 0)) mov = fin(ov.ela) && ov.ela > 0 ? ov.ela : elaStream;
    // HR: time-weighted average, max with a sanity cap.
    let hs = 0; let hw = 0; let hmax = 0;
    const hr = s.hr || [];
    if (cl) for (let k = 1; k < n; k++) { const h = hr[k]; if (fin(h) && h > 25 && h < 240) { const w = Math.min(cl.t[k] - cl.t[k - 1], 30); hs += h * w; hw += w; if (h > hmax) hmax = h; } }
    let cs = 0; let cc = 0;
    (s.cad || []).forEach((c) => { if (fin(c) && c > 0) { cs += c; cc++; } });
    const startMs = fin(s.startMs) ? s.startMs : null;
    const loc = startMs != null ? london(startMs) : null;
    const strava = {
      name: ov.name ? String(ov.name).slice(0, 80) : null,
      sport: s.sport || 'Run',
      start: loc ? loc.start : null,
      ela: r0(fin(ov.ela) && ov.ela > 0 ? ov.ela : elaStream),
      elev: r1(fin(ov.elev) ? ov.elev : s.alt ? elevGain(s.alt) : null),
      hr: r0(fin(ov.hr) && ov.hr > 0 ? ov.hr : hw ? hs / hw : null),
      hrMax: r0(fin(ov.hrMax) && ov.hrMax > 0 ? ov.hrMax : hmax || null),
      spm: fin(ov.spm) && ov.spm > 0 ? r0(ov.spm) : toSpm(cc ? cs / cc : null),
      cal: r0(fin(ov.cal) && ov.cal > 0 ? ov.cal : null),
      dev: ov.dev ? String(ov.dev).slice(0, 40) : null,
      be: null, sp: null, laps: null, nb: nb || null,
    };
    if (usable) {
      strava.be = bestEffortsFromStream(null, null, BE_M, cl).filter(([bm, bs]) => bm <= m * 1.02 && bm / bs <= MAX_MPS).map(([bm, bs]) => [bm, bs]);
      strava.sp = splitsFromStream(null, null, s.alt, hr, 1000, cl);
      if (nb) strava.be = null; // treadmill / no GPS: distance stream isn't trustworthy for records
    }
    strava.laps = keepLaps(s.laps);
    return { date: loc ? loc.date : null, distance_km: r2(m / 1000), seconds: r0(mov), stamp: loc ? loc.stamp : null, strava: clean(strava) };
  }

  // A decoded file -> fromStream input + values from the file's own summary.
  function trackInput(tr) {
    const t0 = fin(tr.startMs) ? tr.startMs : tr.t[0];
    const hasGps = tr.lat.reduce((c, a, k) => c + (fin(a) && fin(tr.lon[k]) ? 1 : 0), 0) >= 2;
    return {
      s: { startMs: t0, time: tr.t.map((x) => (x - t0) / 1000), distance: tr.dist, lat: tr.lat, lon: tr.lon, segStart: tr.segStart, alt: tr.alt, hr: tr.hr, cad: tr.cad, laps: tr.laps, noGps: !hasGps || tr.treadmill },
      ses: tr.ses || {},
    };
  }

  function sniff(name, u8) {
    const n = lower(name).replace(/\.gz$/, '');
    if (n.endsWith('.fit')) return 'fit';
    if (n.endsWith('.gpx')) return 'gpx';
    if (n.endsWith('.tcx')) return 'tcx';
    if (u8 && u8.length > 12 && u8[8] === 0x2e && u8[9] === 0x46 && u8[10] === 0x49 && u8[11] === 0x54) return 'fit';
    return null;
  }
  // Bytes of one activity file (maybe gzipped) -> decoded track.
  async function decodeFile(name, u8) {
    if (lower(name).endsWith('.gz') || isGzip(u8)) {
      try { u8 = await gunzip(u8); } catch (e) { throw fail('This file couldn\'t be unpacked (damaged .gz).'); }
    }
    const kind = sniff(name, u8);
    if (kind === 'fit') return decodeFit(u8);
    if (!kind) throw fail('Base Camp can only read .fit, .gpx and .tcx files.');
    const text = utf8(u8).replace(/^\ufeff/, '');
    return kind === 'gpx' ? decodeGpx(text) : decodeTcx(text);
  }

  // ===================== Strava export =====================
  function csvRun(row, ins, tr) {
    const ses = (tr && tr.ses) || {};
    const ov = {
      m: row.m, mov: row.mov != null ? row.mov : ses.mov, ela: row.ela != null ? row.ela : ses.ela,
      elev: row.elev != null ? row.elev : ses.asc, hr: row.hr != null ? row.hr : ses.hr, hrMax: row.hrMax != null ? row.hrMax : ses.hrMax,
      spm: toSpm(ses.cad), cal: row.cal != null ? row.cal : ses.cal, name: row.name, dev: tr && tr.dev,
    };
    let s = ins ? ins.s : { startMs: row.startMs, time: [] };
    // Trust the file's clock unless it's more than a day off Strava's (a watch with an unset clock).
    if (ins && fin(row.startMs) && (!fin(s.startMs) || Math.abs(s.startMs - row.startMs) > 864e5)) {
      s = Object.assign({}, s, { startMs: row.startMs });
    }
    s.sport = row.sport;
    if (row.sport === 'VirtualRun') s.noGps = true;
    const out = fromStream(s, ov);
    if (!ins) out.strava.nb = true;
    out.strava = Object.assign({ id: row.id, src: 'export' }, out.strava);
    return out;
  }

  // entries: Map lowercased path -> { name, read() -> Promise<Uint8Array> }
  async function readExportEntries(entries, opts) {
    const onProgress = opts.onProgress || (() => {});
    const skip = opts.skip || new Set();
    const csvKey = [...entries.keys()].filter((k) => k === 'activities.csv' || k.endsWith('/activities.csv')).sort((a, b) => a.length - b.length)[0];
    if (!csvKey) throw new UserError('This zip doesn\'t have Strava\'s activities.csv in it. Choose the zip Strava emailed you (export_… .zip), not a single activity.');
    onProgress(0, 1, 'Reading your activity list');
    const csvText = utf8(await entries.get(csvKey).read());
    const rows = readActivitiesCsv(csvText);
    const dir = csvKey.slice(0, csvKey.length - 'activities.csv'.length);
    const byBase = new Map();
    entries.forEach((v, k) => { const b = baseName(k); if (!byBase.has(b)) byBase.set(b, v); });
    const findFile = (f) => {
      if (!f) return null;
      const k = lower(f).replace(/\\/g, '/').replace(/^\.?\//, '');
      return entries.get(dir + k) || entries.get(k) || byBase.get(baseName(k)) || null;
    };
    const res = { runs: [], skipped: { other: 0, noFile: 0, known: 0, failed: [] } };
    const runRows = rows.filter((r) => r.sport);
    res.skipped.other = rows.length - runRows.length;
    const total = runRows.length;
    const seen = new Set();
    for (let i = 0; i < total; i++) {
      const row = runRows[i];
      const id = 'strava_' + row.id;
      const label = row.name || 'Run ' + row.id;
      if (skip.has(id) || seen.has(id)) { res.skipped.known += 1; onProgress(i + 1, total, `Run ${i + 1} of ${total}`); continue; }
      seen.add(id);
      let out = null;
      const ent = findFile(row.file);
      if (ent) {
        try {
          const tr = await decodeFile(ent.name, await ent.read());
          out = csvRun(row, trackInput(tr), tr);
        } catch (e) {
          // Keep the run with Strava's own numbers, and say its file couldn't be read.
          if (row.m > 0 && (row.mov > 0 || row.ela > 0) && fin(row.startMs)) {
            out = csvRun(row, null, null);
            res.skipped.failed.push({ id, name: label, why: (e.why || 'Its file couldn\'t be read.') + ' Added with Strava\'s distance and time only.', kept: true });
          } else res.skipped.failed.push({ id, name: label, why: e.why || 'Its file couldn\'t be read.' });
        }
      } else {
        // Manual entry (no file) or a file missing from the zip: Strava's own numbers, no splits or best efforts.
        if (row.m > 0 && (row.mov > 0 || row.ela > 0) && fin(row.startMs)) { out = csvRun(row, null, null); res.skipped.noFile += 1; }
        else res.skipped.failed.push({ id, name: label, why: fin(row.startMs) ? 'No GPS file, and no distance or time in Strava\'s list.' : 'Its date in Strava\'s list couldn\'t be read.' });
      }
      if (out) {
        if (!out.date || !(out.distance_km > 0) || !(out.seconds > 0)) res.skipped.failed.push({ id, name: label, why: 'No usable distance or time.' });
        else {
          const run = { id, date: out.date, distance_km: out.distance_km, seconds: out.seconds, strava: out.strava };
          if (row.desc) run.desc = row.desc.slice(0, 200);
          res.runs.push(run);
        }
      }
      onProgress(i + 1, total, `Run ${i + 1} of ${total}`);
      await tick();
    }
    return res;
  }

  async function readExport(file, opts) {
    opts = opts || {};
    if (typeof DecompressionStream === 'undefined') throw new UserError('This browser can\'t open zip files. Update Safari (iOS 16.4 or later) or use Chrome or Edge.');
    const list = await zipEntries(file);
    const entries = new Map();
    list.forEach((en) => { entries.set(lower(en.name).replace(/\\/g, '/'), { name: en.name, read: () => zipRead(file, en) }); });
    return readExportEntries(entries, opts);
  }

  // ===================== Loose files =====================
  async function readFiles(fileList, opts) {
    opts = opts || {};
    const onProgress = opts.onProgress || (() => {});
    const skip = opts.skip || new Set();
    const files = Array.from(fileList || []);
    const res = { runs: [], skipped: { other: 0, noFile: 0, known: 0, failed: [] } };
    const merge = (r) => {
      r.runs.forEach((x) => { if (!res.runs.some((y) => y.id === x.id)) res.runs.push(x); });
      Object.keys(r.skipped).forEach((k) => { if (k === 'failed') res.skipped.failed.push(...r.skipped.failed); else res.skipped[k] += r.skipped[k]; });
    };
    // A picked (unzipped) export folder: activities.csv with its files.
    const csv = files.find((f) => lower(f.name) === 'activities.csv');
    if (csv) {
      const entries = new Map();
      files.forEach((f) => { const p = lower(f.webkitRelativePath || f.name).replace(/\\/g, '/'); entries.set(p, { name: f.name, read: async () => new Uint8Array(await f.arrayBuffer()) }); });
      merge(await readExportEntries(entries, { onProgress, skip }));
      return res;
    }
    const total = files.length;
    for (let i = 0; i < total; i++) {
      const f = files[i];
      const label = f.name || 'File ' + (i + 1);
      onProgress(i, total, `File ${i + 1} of ${total}`);
      try {
        if (/\.zip$/i.test(f.name)) {
          merge(await readExport(f, { skip, onProgress: (d, t, txt) => onProgress(i, total, `${label}: ${txt}`) }));
        } else {
          const tr = await decodeFile(f.name, new Uint8Array(await f.arrayBuffer()));
          const ins = trackInput(tr);
          const ses = tr.ses || {};
          const out = fromStream(ins.s, { m: ses.m, mov: ses.mov, ela: ses.ela, elev: ses.asc, hr: ses.hr, hrMax: ses.hrMax, spm: toSpm(ses.cad), cal: ses.cal, name: tr.name, dev: tr.dev });
          // Only runs: the file says running, or it doesn't say and the pace is a run's (1.5-6.5 m/s).
          const v = out.distance_km * 1000 / out.seconds;
          const isRun = tr.sport === 'running' || (tr.sport == null && v >= 1.5 && v <= 6.5);
          if (!isRun) res.skipped.other += 1;
          else if (!out.date || !(out.distance_km > 0) || !(out.seconds > 0)) res.skipped.failed.push({ id: null, name: label, why: 'No usable distance or time in this file.' });
          else {
            const id = 'gps_' + out.stamp;
            if (skip.has(id) || res.runs.some((x) => x.id === id)) res.skipped.known += 1;
            else res.runs.push({ id, date: out.date, distance_km: out.distance_km, seconds: out.seconds, strava: Object.assign({ src: 'file' }, out.strava) });
          }
        }
      } catch (e) {
        if (e instanceof UserError && total === 1) throw e;
        if (e instanceof UserError) res.skipped.failed.push({ id: null, name: label, why: e.message });
        else res.skipped.failed.push({ id: null, name: label, why: e.why || 'This file couldn\'t be read.' });
      }
      onProgress(i + 1, total, `File ${i + 1} of ${total}`);
      await tick();
    }
    return res;
  }

  // Public: fromStream for other code (own GPS later) takes the plain stream and gives the run part.
  function fromStreamPublic(s) {
    const out = fromStream(Object.assign({}, s, { sport: s.sport || 'Run' }), { mov: s.movingSeconds, m: s.totalMetres });
    delete out.stamp;
    return out;
  }

  const api = {
    readExport, readFiles, fromStream: fromStreamPublic,
    // for tests / reuse
    _: { parseCsv, readActivitiesCsv, csvDate, num, decodeFit, decodeGpx, decodeTcx, zipEntries, london, cleanStream, bestEffortsFromStream, splitsFromStream, movingTime, elevGain, keepLaps, UserError },
  };
  if (root) root.bcRunFiles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null);
