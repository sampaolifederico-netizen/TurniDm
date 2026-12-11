'use strict';
/* Turni: lettura del planning settimanale e calcolo di entrata/uscita.
   Il planning ha, per ogni giorno, una riga per persona con 16 colonne orarie (7-8, 8-9, … 22-23).
   In ogni colonna c'è 1.0 (ora piena), 0.5 (mezz'ora) o niente; oppure un testo (RIPOSO, FERIE…). */
(function (root) {
  const H0 = 7, NS = 16; // prima colonna 7-8, ultima 22-23
  const GIORNI = ['LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB', 'DOM'];

  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtMin(m) { return Math.floor(m / 60) + ':' + pad(m % 60); }
  function iso(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function addDays(s, n) { const [y, m, d] = s.split('-').map(Number); return iso(new Date(Date.UTC(y, m - 1, d + n))); }
  function isMonday(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1; }
  // Lunedì della settimana ISO n. kw dell'anno y
  function isoMonday(kw, y) {
    const j4 = new Date(Date.UTC(y, 0, 4)), wd = j4.getUTCDay() || 7;
    return iso(new Date(Date.UTC(y, 0, 4 - (wd - 1) + (kw - 1) * 7)));
  }
  function isoWeek(s) {
    const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
    const wd = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - wd);
    const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - y0) / 864e5 + 1) / 7);
  }
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const s = String(v).trim().replace(',', '.');
    return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : null;
  }

  // Data dal file: "9/21/2026" (mese/giorno) o "21/09/2026", oppure Date. Usa la KW per scegliere/correggere.
  function lunedi(da, kw, annoHint) {
    let cands = [], y = annoHint || null;
    if (da instanceof Date && !isNaN(da)) { cands.push(iso(new Date(Date.UTC(da.getFullYear(), da.getMonth(), da.getDate())))); y = da.getFullYear(); }
    else if (typeof da === 'number' && da > 30000) { const t = new Date(Date.UTC(1899, 11, 30) + Math.round(da) * 864e5); cands.push(iso(t)); y = t.getUTCFullYear(); }
    else if (da) {
      const m = String(da).match(/(\d{1,4})\D(\d{1,2})\D(\d{1,4})/);
      if (m) {
        let a = +m[1], b = +m[2], c = +m[3];
        if (a > 999) { y = a; cands.push(y + '-' + pad(b) + '-' + pad(c)); }
        else { if (c < 100) c += 2000; y = c; if (a <= 12 && b <= 31) cands.push(c + '-' + pad(a) + '-' + pad(b)); if (b <= 12 && a <= 31) cands.push(c + '-' + pad(b) + '-' + pad(a)); }
      }
    }
    cands = cands.filter(s => !isNaN(new Date(s)));
    if (kw) {
      const yy = y || new Date().getFullYear();
      for (const yr of [yy, yy + 1, yy - 1]) { const mon = isoMonday(kw, yr); if (cands.includes(mon)) return mon; }
      const mon = cands.find(isMonday);
      if (mon) return mon;
      return isoMonday(kw, yy);
    }
    return cands.find(isMonday) || cands[0] || null;
  }

  // Giorno come risulta dal file, oppure dalla correzione fatta a mano (g.corr), che ha la precedenza.
  function calcDay(g) {
    const f = calcFile(g);
    const c = g.corr;
    if (!c) return f;
    const out = { ore: null, nota: c.nota || '', stato: c.stato || 'turno', inizio: null, fine: null, tags: c.stato === 'turno' ? f.tags : [], warn: null, corretto: true, file: f };
    if (out.stato === 'turno') { out.inizio = hm(c.entrata); out.fine = hm(c.uscita); if (out.inizio === null || out.fine === null) out.stato = 'illeggibile', out.motivo = 'orario corretto incompleto'; else out.ore = null; }
    return out;
  }
  // Calcola entrata, uscita e ore di un giorno dalle colonne del file.
  function calcFile(g) {
    const sl = g.slots || [];
    const idx = []; let ore = 0;
    for (let i = 0; i < NS; i++) { const v = +sl[i] || 0; if (v > 0) { idx.push(i); ore += v; } }
    const nota = (g.nota || '').trim(), N = nota.toUpperCase();
    const out = { ore, nota, stato: 'turno', inizio: null, fine: null, tags: [], warn: null };
    if (g.illeggibile) { out.stato = 'illeggibile'; out.motivo = g.illeggibile; return out; }
    if (!idx.length) {
      out.stato = /RIPOSO/.test(N) ? 'riposo' : /FERIE/.test(N) ? 'ferie' : /MALATT/.test(N) ? 'malattia' : nota ? 'altro' : 'vuoto';
    } else {
      const f = idx[0], l = idx[idx.length - 1], vf = +sl[f], vl = +sl[l];
      if (f === l && vf < 1) { out.inizio = (H0 + f) * 60; out.fine = out.inizio + 30; }
      else { out.inizio = (H0 + f) * 60 + (vf < 1 ? 30 : 0); out.fine = (H0 + l + 1) * 60 - (vl < 1 ? 30 : 0); }
    }
    // fasce evidenziate (GMN, formazione…) come intervalli di ore
    const tg = g.tag || {}, byL = {};
    Object.keys(tg).map(Number).sort((a, b) => a - b).forEach(h => { const L = tg[h]; (byL[L] = byL[L] || []).push(h); });
    Object.keys(byL).forEach(L => {
      const hs = byL[L]; let s = hs[0], p = hs[0];
      const first = idx.length ? H0 + idx[0] : -1, half = h => (+sl[h - H0] || 0) < 1;
      const push = () => out.tags.push({ label: L, da: s * 60 + (s === first && half(s) ? 30 : 0), a: (p + 1) * 60 - (p !== first && half(p) ? 30 : 0) });
      for (let k = 1; k < hs.length; k++) { if (hs[k] === p + 1) p = hs[k]; else { push(); s = p = hs[k]; } }
      push();
    });
    if (g.oreFile !== null && g.oreFile !== undefined && Math.abs(g.oreFile - ore) > 0.01) out.warn = 'Nel file il totale è ' + g.oreFile + ' ore, dalle colonne ne risultano ' + ore;
    return out;
  }
  function orario(c) { return c.inizio === null ? null : fmtMin(c.inizio) + ' – ' + fmtMin(c.fine); }
  function statoLabel(c) { return { riposo: 'Riposo', ferie: 'Ferie', malattia: 'Malattia', altro: c.nota || 'Altro', vuoto: '—', illeggibile: 'Non leggibile' }[c.stato] || ''; }

  function emptyDay() { return { slots: new Array(NS).fill(0), tag: {}, nota: '', oreFile: null }; }
  function makeWeek(da, kw, giorni, fonte) {
    const w = { kw: kw || isoWeek(da), da, a: addDays(da, 6), fonte: fonte || '', giorni: [] };
    for (let i = 0; i < 7; i++) w.giorni.push(Object.assign(emptyDay(), giorni[i] || {}, { data: addDays(da, i) }));
    return w;
  }
  function weekWarnings(w) { return w.giorni.map(calcDay).map((c, i) => c.warn ? GIORNI[i] + ': ' + c.warn : null).filter(Boolean); }

  // ---------- Risposta dell'AI (foto/PDF) -> settimana ----------
  function coloreLabel(col, legenda) {
    if (!col || col === 'nessuno') return null;
    const l = (legenda || []).find(x => x.colore === col && x.testo);
    if (l) return /form/i.test(l.testo) ? 'Formazione' : l.testo.trim().toUpperCase() === 'GMN' ? 'GMN' : l.testo.trim();
    return col === 'blu' ? 'GMN' : col === 'verde' || col === 'azzurro' ? 'Formazione' : null;
  }
  function weekFromAI(j, fonte) {
    if (!j || !Array.isArray(j.giorni)) throw new Error('Risposta non valida');
    const kw = parseInt(j.kw, 10) || null;
    const da = lunedi(j.dal, kw);
    if (!da) throw new Error('Non trovo le date della settimana');
    const giorni = [];
    j.giorni.forEach((g, k) => {
      let i = GIORNI.indexOf(String(g.giorno || '').slice(0, 3).toUpperCase());
      if (i < 0) i = k;
      if (i > 6) return;
      const d = emptyDay();
      (g.celle || []).forEach(c => {
        const h = parseInt(c.ora, 10), v = num(c.valore);
        if (!(h >= H0 && h < H0 + NS) || !v) return;
        d.slots[h - H0] = v >= 0.75 ? 1 : 0.5;
        const L = coloreLabel(c.colore, j.legenda); if (L) d.tag[h] = L;
      });
      d.nota = (g.nota || '').trim();
      d.oreFile = num(g.ore_totali);
      giorni[i] = d;
    });
    return makeWeek(da, kw, giorni, fonte);
  }

  // ---------- Excel (SheetJS) -> settimane ----------
  function cellText(v) { return v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v).trim(); }
  function nameMatch(t, nome) {
    const T = t.toUpperCase().replace(/\s+/g, ' ').trim();
    return T === nome || T.startsWith(nome + ' ');
  }
  function sheetWeeks(ws, nome, XLSX) {
    const ref = ws['!ref']; if (!ref) return [];
    const R = XLSX.utils.decode_range(ref);
    const get = (r, c) => { const x = ws[XLSX.utils.encode_cell({ r, c })]; return x ? (x.v !== undefined ? x.v : null) : null; };
    const fill = (r, c) => { const x = ws[XLSX.utils.encode_cell({ r, c })]; const s = x && x.s; const fg = s && (s.fgColor || (s.fill && s.fill.fgColor)); return fg && fg.rgb ? String(fg.rgb).slice(-6).toUpperCase() : null; };
    // intestazioni orarie: 7, 8, … 22 in colonne consecutive
    const heads = [];
    for (let r = R.s.r; r <= R.e.r; r++) for (let c = R.s.c; c <= R.e.c - 15; c++) {
      if (num(get(r, c)) !== 7) continue;
      let ok = true; for (let k = 1; k < NS; k++) if (num(get(r, c + k)) !== 7 + k) { ok = false; break; }
      if (ok) heads.push({ r, c });
    }
    if (!heads.length) return [];
    // giorno di ogni blocco: "LUN", "MAR"… nelle celle a destra delle ore (es. "ORE LUN")
    heads.forEach(h => {
      h.day = -1;
      for (let r = h.r; r <= Math.min(h.r + 2, R.e.r) && h.day < 0; r++) for (let c = h.c + NS; c <= h.c + NS + 2; c++) {
        const t = cellText(get(r, c)).toUpperCase(), m = t.match(/\b(LUN|MAR|MER|GIO|VEN|SAB|DOM)/);
        if (m) { h.day = GIORNI.indexOf(m[1]); break; }
      }
    });
    // riga della persona: il nome completo è nei blocchi di sinistra; quelli di destra (sigle) stanno sulle stesse righe
    const rowOf = {};
    heads.forEach(h => {
      for (let r = h.r + 1; r <= Math.min(h.r + 40, R.e.r); r++) {
        const t = cellText(get(r, h.c - 1)) || cellText(get(r, h.c - 2));
        if (/^TOT/i.test(t)) break;
        if (t && nameMatch(t, nome)) { rowOf[h.r] = r; break; }
      }
    });
    // date e KW
    let kw = null, da = null, annoHint = null;
    for (let r = R.s.r; r <= Math.min(R.s.r + 8, R.e.r); r++) for (let c = R.s.c; c <= R.e.c; c++) {
      const t = cellText(get(r, c));
      const mk = t.match(/\bkw\s*(\d{1,2})\b/i); if (mk && !kw) kw = +mk[1];
      if (/^DA\s*:?$/i.test(t) && !da) for (let k = 1; k <= 6; k++) { const v = get(r, c + k); if (v !== null && v !== '') { da = v; break; } }
    }
    const giorni = [];
    heads.forEach(h => {
      const r = rowOf[h.r] !== undefined ? rowOf[h.r] : rowOf[Object.keys(rowOf).map(Number).find(k => Math.abs(k - h.r) <= 1)];
      if (r === undefined || h.day < 0) return;
      const d = emptyDay(), testi = [];
      const base = fill(r, h.c - 1);
      for (let k = 0; k < NS; k++) {
        const v = get(r, h.c + k), n = num(v);
        if (n !== null && n > 0) {
          d.slots[k] = n >= 0.75 ? 1 : 0.5;
          const f = fill(r, h.c + k);
          if (f && f !== base && f !== 'FFFF00' && f !== 'FFFFFF') { const L = /^(00|1|2|3|4|5)[0-9A-F]{1}[0-9A-F]{2}F[0-9A-F]$/.test(f) || f.slice(4) > 'C0' && f.slice(0, 2) < '80' ? 'GMN' : 'Formazione'; d.tag[7 + k] = L; }
        } else if (v !== null && typeof v === 'string' && v.trim() && !/^x$/i.test(v.trim())) testi.push(v.trim());
      }
      d.nota = testi.join(' ');
      d.oreFile = num(get(r, h.c + NS));
      giorni[h.day] = d;
    });
    if (!giorni.some(Boolean)) return [];
    const mon = lunedi(da, kw, annoHint);
    if (!mon) return [];
    return [makeWeek(mon, kw, giorni, 'Excel')];
  }
  function parseWorkbook(wb, nome, XLSX) {
    const out = [];
    wb.SheetNames.forEach(n => { try { out.push(...sheetWeeks(wb.Sheets[n], nome, XLSX)); } catch (e) { } });
    return out;
  }

  // ---------- Verifica incrociata di due letture indipendenti ----------
  // A = lettura cella per cella (settimana), B = lettura diretta di entrata/uscita.
  // Un giorno è accettato solo se: il totale ORE del file torna con le colonne, le due letture danno
  // lo stesso totale e la stessa entrata/uscita (o lo stesso riposo/ferie). Altrimenti "Non leggibile".
  function hm(s) { const m = String(s || '').match(/(\d{1,2})[:.,h](\d{2})/) || String(s || '').match(/^\s*(\d{1,2})\s*$/); return m ? (+m[1]) * 60 + (+(m[2] || 0)) : null; }
  function verify(week, B) {
    const out = [];
    const bd = {};
    ((B && B.giorni) || []).forEach((g, k) => { let i = GIORNI.indexOf(String(g.giorno || '').slice(0, 3).toUpperCase()); if (i < 0) i = k; bd[i] = g; });
    if (B) {
      const kwB = parseInt(B.kw, 10) || null, daB = lunedi(B.dal, kwB);
      if (daB && daB !== week.da) out.push('Le due letture non concordano sulle date della settimana (' + week.da + ' / ' + daB + ')');
    }
    week.giorni.forEach((g, i) => {
      const c = calcDay(g), b = bd[i], why = [];
      if (c.stato === 'vuoto') why.push('riga vuota o non trovata');
      if (c.stato === 'turno') {
        if (g.oreFile === null || g.oreFile === undefined) why.push('totale ORE non letto');
        else if (Math.abs(g.oreFile - c.ore) > 0.01) why.push('il totale ORE (' + g.oreFile + ') non torna con le colonne (' + c.ore + ')');
      }
      if (c.stato !== 'turno' && g.oreFile) why.push('giorno senza orari ma con ' + g.oreFile + ' ore');
      if (!b) why.push('seconda lettura mancante');
      else {
        const bo = num(b.ore_totali);
        if (bo !== null && g.oreFile !== null && Math.abs(bo - g.oreFile) > 0.01) why.push('le due letture danno totali diversi (' + g.oreFile + ' / ' + bo + ')');
        if (c.stato === 'turno') {
          const e = hm(b.entrata), u = hm(b.uscita);
          if (e !== c.inizio || u !== c.fine) why.push('le due letture danno orari diversi (' + orario(c) + ' / ' + (b.entrata || '?') + ' – ' + (b.uscita || '?') + ')');
        } else {
          const sb = String(b.stato || '').toLowerCase();
          if (b.entrata && hm(b.entrata) !== null) why.push('la seconda lettura trova un turno');
          else if ((c.stato === 'riposo' || c.stato === 'ferie') && sb && sb !== c.stato) why.push('le due letture non concordano (' + c.stato + ' / ' + sb + ')');
        }
      }
      if (why.length) g.illeggibile = why.join('; ');
    });
    return out;
  }

  const API = { verify, hm, calcFile, H0, NS, GIORNI, fmtMin, addDays, isoMonday, isoWeek, lunedi, calcDay, orario, statoLabel, emptyDay, makeWeek, weekWarnings, weekFromAI, parseWorkbook, num };
  root.TURNI = API;
  if (typeof module !== 'undefined') module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
