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
    let oreCP = 0; for (let i = 0; i < NS; i++) if ((g.tag || {})[H0 + i] === 'CP') oreCP += +sl[i] || 0;
    const out = { ore, oreCP, nota, stato: 'turno', inizio: null, fine: null, tags: [], warn: null };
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
    if (g.oreFile !== null && g.oreFile !== undefined && !oreOk(g.oreFile, out)) out.warn = 'Nel file il totale è ' + g.oreFile + ' ore, dalle colonne ne risultano ' + ore;
    return out;
  }
  // il totale ORE del file può contare o no le caselle CP
  function oreOk(f, c) { return Math.abs(f - c.ore) < 0.01 || (c.oreCP > 0 && Math.abs(f - (c.ore - c.oreCP)) < 0.01); }
  function orario(c) { return c.inizio === null ? null : fmtMin(c.inizio) + ' – ' + fmtMin(c.fine); }
  function statoLabel(c) { return { riposo: 'Riposo', ferie: 'Ferie', malattia: 'Malattia', altro: c.nota || 'Altro', vuoto: '—', illeggibile: 'Non leggibile' }[c.stato] || ''; }

  function emptyDay() { return { slots: new Array(NS).fill(0), tag: {}, nota: '', oreFile: null }; }
  function normName(s) { return String(s || '').toUpperCase().replace(/[^A-ZÀ-Ü' ]/g, ' ').replace(/\s+/g, ' ').trim(); }
  // chiave del nome che ignora spazi e punteggiatura: "Paola L." = "PAOLA L" = "PaolaL"
  function nameKey(s) { return normName(s).replace(/[^A-ZÀ-Ü]/g, ''); }
  function makeDays(da, giorni) { const out = []; for (let i = 0; i < 7; i++) out.push(Object.assign(emptyDay(), (giorni && giorni[i]) || {}, { data: addDays(da, i) })); return out; }
  // Settimana: { kw, da, a, fonte, ordine: [nomi nell'ordine del planning], persone: { NOME: [7 giorni] } }
  // persone e ordine usano la chiave del nome; nomi[chiave] = nome come scritto nel planning
  function makeWeek(da, kw, persone, fonte, ordine, nomi) {
    const w = { kw: kw || isoWeek(da), da, a: addDays(da, 6), fonte: fonte || '', ordine: [], persone: {}, nomi: {} };
    (ordine || Object.keys(persone)).forEach(n => { if (persone[n]) { w.ordine.push(n); w.persone[n] = makeDays(da, persone[n]); w.nomi[n] = (nomi && nomi[n]) || n; } });
    return w;
  }
  function weekWarnings(w) {
    const out = [];
    w.ordine.forEach(n => w.persone[n].map(calcDay).forEach((c, i) => { if (c.warn) out.push(n + ' ' + GIORNI[i] + ': ' + c.warn); }));
    return out;
  }

  // ---------- Risposta dell'AI (foto/PDF) -> settimana ----------
  function coloreLabel(col, legenda) {
    if (!col || col === 'nessuno') return null;
    if (col === 'cp') return 'CP';
    const l = (legenda || []).find(x => x.colore === col && x.testo);
    if (l) return /form/i.test(l.testo) ? 'Formazione' : l.testo.trim().toUpperCase() === 'GMN' ? 'GMN' : l.testo.trim();
    return col === 'blu' || col === 'azzurro' ? 'GMN' : col === 'verde' ? 'Formazione' : null;
  }
  const COL = { b: 'blu', v: 'verde', g: 'verde', a: 'azzurro', x: 'altro' };
  // celle in forma compatta: "13=1 14=1 15=0.5 16=1b" (b blu, v verde, a azzurro, x altro)
  function parseCelle(str) {
    const out = [], bad = [];
    String(str || '').trim().split(/[\s;]+|,(?=\s*\d{1,2}[=:])/).filter(Boolean).forEach(t => {
      const cp = t.match(/^(\d{1,2})[=:]CP$/i); // casella con scritto CP: conta come 1.0 (deciso da Federico)
      if (cp) { out.push({ ora: +cp[1], valore: 1, colore: 'cp' }); return; }
      const m = t.match(/^(\d{1,2})[=:](1(?:[.,]0)?|0?[.,]5)[\[(]?([bvgax]?)[\])]?$/i);
      if (!m) { bad.push(t); return; }
      out.push({ ora: +m[1], valore: parseFloat(m[2].replace(',', '.').replace(/^\./, '0.')), colore: COL[(m[3] || '').toLowerCase()] || 'nessuno' });
    });
    return { celle: out, bad };
  }
  function dayIndexOf(g, k) { const i = GIORNI.indexOf(String(g.giorno || '').slice(0, 3).toUpperCase()); return i >= 0 ? i : k; }
  function weekFromAI(j, fonte) {
    if (!j || !Array.isArray(j.persone)) throw new Error('Risposta non valida');
    const kw = parseInt(j.kw, 10) || null;
    const da = /^\d{4}-\d{2}-\d{2}$/.test(j.da || '') ? j.da : lunedi(j.dal, kw);
    if (!da) throw new Error('Non trovo le date della settimana' + (j.avvisi && j.avvisi.length ? ': ' + j.avvisi.join('; ') : ''));
    const persone = {}, ordine = [], nomi = {};
    j.persone.forEach(p => {
      const nome = nameKey(p.nome); if (!nome || /^TOT/.test(nome) || nome === 'NOME') return;
      if (persone[nome]) { persone[nome].dup = true; return; }
      const giorni = []; persone[nome] = giorni; ordine.push(nome); nomi[nome] = normName(p.nome);
      (p.giorni || []).forEach((g, k) => {
        const i = dayIndexOf(g, k); if (i > 6) return;
        const d = emptyDay(), pc = parseCelle(g.celle), seen = {};
        pc.celle.forEach(c => {
          const h = c.ora;
          if (!(h >= H0 && h < H0 + NS)) { pc.bad.push(h + ''); return; }
          if (seen[h]) pc.bad.push('ora ' + h + ' ripetuta'); seen[h] = 1;
          d.slots[h - H0] = c.valore >= 0.75 ? 1 : 0.5;
          const L = coloreLabel(c.colore, j.legenda); if (L) d.tag[h] = L;
        });
        d.nota = (g.nota || '').trim();
        d.oreFile = num(g.ore_totali);
        if (g.verifica === 'colonne' && !g.incerto) d.oreDaColonne = true; // lettore locale: ORE illeggibile ma somma confermata dalla riga TOT.
        if (g.incerto) d.illeggibile = 'una o più caselle non si leggono con certezza';
        (g.gmn || []).forEach(h => { if (h >= H0 && h < H0 + NS && d.slots[h - H0]) d.tag[h] = 'GMN'; });
        (g.form || []).forEach(h => { if (h >= H0 && h < H0 + NS && d.slots[h - H0]) d.tag[h] = 'Formazione'; });
        if (g.motivo && (g.incerto || /non leggibile/i.test(g.stato || ''))) d.illeggibile = g.motivo;
        else if (/non leggibile/i.test(g.stato || '')) d.illeggibile = 'giorno non leggibile';
        if (pc.bad.length) d.illeggibile = (d.illeggibile ? d.illeggibile + '; ' : '') + 'caselle non interpretabili (' + pc.bad.join(', ') + ')';
        if (giorni[i]) d.illeggibile = 'giorno letto due volte';
        giorni[i] = d;
      });
    });
    const w = makeWeek(da, kw, persone, fonte, ordine, nomi);
    ordine.forEach(n => { if (persone[n].dup) w.persone[n].forEach(d => { d.illeggibile = 'nome presente due volte nel planning'; }); });
    return w;
  }

  // ---------- Excel (SheetJS) -> settimane ----------
  function cellText(v) { return v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v).trim(); }
  function sheetWeeks(ws, XLSX) {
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
    heads.forEach(h => {
      h.day = -1;
      for (let r = h.r; r <= Math.min(h.r + 2, R.e.r) && h.day < 0; r++) for (let c = h.c + NS; c <= h.c + NS + 2; c++) {
        const t = cellText(get(r, c)).toUpperCase(), m = t.match(/\b(LUN|MAR|MER|GIO|VEN|SAB|DOM)/);
        if (m) { h.day = GIORNI.indexOf(m[1]); break; }
      }
    });
    // righe delle persone: nomi completi nel blocco con la colonna NOME più a sinistra di ogni banda
    const bands = {};
    heads.forEach(h => { const b = bands[h.r]; if (!b || h.c < b.c) bands[h.r] = h; });
    const rowsOf = {}; // header row -> [{r, nome}]
    Object.values(bands).forEach(h => {
      const L = [];
      for (let r = h.r + 1; r <= Math.min(h.r + 40, R.e.r); r++) {
        const t = cellText(get(r, h.c - 1)) || cellText(get(r, h.c - 2));
        if (/^TOT/i.test(t)) break;
        const n = nameKey(t);
        if (n && /[A-Z]{2}/.test(n) && n !== 'NOME') L.push({ r, nome: n, disp: normName(t) });
      }
      rowsOf[h.r] = L;
    });
    let kw = null, da = null;
    for (let r = R.s.r; r <= Math.min(R.s.r + 8, R.e.r); r++) for (let c = R.s.c; c <= R.e.c; c++) {
      const t = cellText(get(r, c));
      const mk = t.match(/\bkw\s*(\d{1,2})\b/i); if (mk && !kw) kw = +mk[1];
      if (/^DA\s*:?$/i.test(t) && !da) for (let k = 1; k <= 6; k++) { const v = get(r, c + k); if (v !== null && v !== '') { da = v; break; } }
    }
    const persone = {}, ordine = [], nomi = {};
    heads.forEach(h => {
      const key = Object.keys(rowsOf).map(Number).find(k => Math.abs(k - h.r) <= 1);
      if (key === undefined || h.day < 0) return;
      rowsOf[key].forEach(({ r, nome, disp }) => {
        if (!persone[nome]) { persone[nome] = []; ordine.push(nome); nomi[nome] = disp; }
        const d = emptyDay(), testi = [];
        const base = fill(r, h.c - 1);
        for (let k = 0; k < NS; k++) {
          const v = get(r, h.c + k), n = num(v);
          if (n !== null && n > 0) {
            d.slots[k] = n >= 0.75 ? 1 : 0.5;
            const f = fill(r, h.c + k);
            if (f && f !== base && f !== 'FFFF00' && f !== 'FFFFFF') d.tag[7 + k] = (parseInt(f.slice(4), 16) > parseInt(f.slice(2, 4), 16) + 40) ? 'GMN' : 'Formazione';
          } else if (typeof v === 'string' && /^CP$/i.test(v.trim())) { d.slots[k] = 1; d.tag[7 + k] = 'CP'; testi.push('CP');
          } else if (v !== null && typeof v === 'string' && v.trim() && !/^x$/i.test(v.trim())) testi.push(v.trim());
        }
        d.nota = testi.join(' ');
        d.oreFile = num(get(r, h.c + NS));
        persone[nome][h.day] = d;
      });
    });
    if (!ordine.length) return [];
    const mon = lunedi(da, kw);
    if (!mon) return [];
    return [makeWeek(mon, kw, persone, 'Excel', ordine, nomi)];
  }
  function parseWorkbook(wb, XLSX) {
    const out = [];
    wb.SheetNames.forEach(n => { try { out.push(...sheetWeeks(wb.Sheets[n], XLSX)); } catch (e) { } });
    return out;
  }

  // ---------- Verifica ----------
  // A = lettura cella per cella (settimana), B = lettura diretta di entrata/uscita (null per Excel).
  // Un giorno è accettato solo se il totale ORE torna con le caselle e, con due letture, se coincidono
  // entrata, uscita (o riposo/ferie) e totale ORE. Altrimenti "Non leggibile", con il motivo.
  function hm(s) { const m = String(s || '').match(/(\d{1,2})[:.,h](\d{2})/) || String(s || '').match(/^\s*(\d{1,2})\s*$/); return m ? (+m[1]) * 60 + (+(m[2] || 0)) : null; }
  function addWhy(g, why) { if (why) g.illeggibile = (g.illeggibile ? g.illeggibile + '; ' : '') + why; }
  function verify(week, B) {
    const pb = {};
    if (B) {
      (B.persone || []).forEach(p => { const n = nameKey(p.nome); if (!n) return; const m = {}; (p.giorni || []).forEach((g, k) => { m[dayIndexOf(g, k)] = g; }); pb[n] = m; });
      const kwB = parseInt(B.kw, 10) || null, daB = lunedi(B.dal, kwB);
      if (daB !== week.da) week.ordine.forEach(n => week.persone[n].forEach(g => addWhy(g, 'le due letture non concordano sulle date della settimana')));
    }
    week.ordine.forEach(n => {
      week.persone[n].forEach((g, i) => {
        const c = calcFile(Object.assign({}, g, { illeggibile: null })), why = [];
        if (c.stato === 'vuoto' && !(g.oreFile === 0 && (!B || (pb[n] && pb[n][i] && num(pb[n][i].ore_totali) === 0)))) why.push('riga vuota o non letta');
        if (c.stato === 'turno') {
          if (g.oreFile === null || g.oreFile === undefined) { if (!g.oreDaColonne) why.push('totale ORE non letto'); }
          else if (!oreOk(g.oreFile, c)) why.push('il totale ORE (' + g.oreFile + ') non torna con le caselle (' + c.ore + ')');
        }
        if (c.stato !== 'turno' && c.stato !== 'vuoto' && g.oreFile) why.push('giorno senza orari ma con ' + g.oreFile + ' ore');
        if (B) {
          const b = pb[n] && pb[n][i];
          if (!b) why.push('la seconda lettura non trova questa riga');
          else {
            const bo = num(b.ore_totali);
            if (bo === null || g.oreFile === null || Math.abs(bo - g.oreFile) > 0.01) why.push('le due letture danno totali diversi (' + g.oreFile + ' / ' + bo + ')');
            const sb = String(b.stato || '').toLowerCase();
            if (sb === 'illeggibile') why.push('la seconda lettura non riesce a leggere il giorno');
            else if (c.stato === 'turno') {
              const e = hm(b.entrata), u = hm(b.uscita);
              if (e !== c.inizio || u !== c.fine) why.push('le due letture danno orari diversi (' + orario(c) + ' / ' + (b.entrata || '?') + ' – ' + (b.uscita || '?') + ')');
            } else {
              if (hm(b.entrata) !== null) why.push('la seconda lettura trova un turno');
              else if ((c.stato === 'riposo' || c.stato === 'ferie') && sb && sb !== c.stato) why.push('le due letture non concordano (' + c.stato + ' / ' + sb + ')');
            }
          }
        }
        if (why.length) addWhy(g, why.join('; '));
      });
    });
    if (B) Object.keys(pb).forEach(n => { if (!week.persone[n]) week.mancanti = (week.mancanti || []).concat(n); });
    week.ordine.forEach(n => { if (B && !pb[n]) week.persone[n].forEach(g => { if (!/seconda lettura non trova/.test(g.illeggibile || '')) addWhy(g, 'la seconda lettura non trova questa riga'); }); });
    return week;
  }

  // Controllo con la riga TOT. di ogni giorno: per ogni colonna oraria la somma delle caselle di tutte le
  // persone deve dare il totale scritto nel planning. Se una colonna non torna (tipicamente una riga letta
  // spostata di un'ora), tutte le persone con caselle in quella colonna risultano "Non leggibile".
  function verifyTot(week, totali) {
    const bd = {};
    (totali || []).forEach((t, k) => { bd[dayIndexOf(t, k)] = t; });
    for (let i = 0; i < 7; i++) {
      const t = bd[i], tot = {};
      let ok = !!t;
      if (t) String(t.celle || '').trim().split(/[\s;]+|,(?=\s*\d{1,2}[=:])/).filter(Boolean).forEach(x => { const m = x.match(/^(\d{1,2})[=:](\d+(?:[.,]\d+)?)/); if (m) tot[+m[1]] = parseFloat(m[2].replace(',', '.')); else ok = false; });
      const bad = [];
      for (let h = H0; h < H0 + NS && ok; h++) {
        const sum = week.ordine.reduce((a, n) => a + (+week.persone[n][i].slots[h - H0] || 0), 0);
        if (tot[h] === undefined ? sum > 0 : Math.abs(tot[h] - sum) > 0.01) bad.push(h);
      }
      week.ordine.forEach(n => {
        const g = week.persone[n][i];
        if (!ok) { if (g.slots.some(v => v)) addWhy(g, 'riga TOT. del giorno non letta'); return; }
        const hit = bad.filter(h => +g.slots[h - H0] > 0 || +g.slots[h - H0 - 1] > 0 || +g.slots[h - H0 + 1] > 0);
        if (hit.length) addWhy(g, 'le colonne ' + hit.map(h => h + '-' + (h + 1)).join(', ') + ' non tornano con la riga TOT.');
      });
    }
    return week;
  }

  const API = { verifyTot, verify, hm, calcFile, normName, nameKey, parseCelle, makeDays, H0, NS, GIORNI, fmtMin, addDays, isoMonday, isoWeek, lunedi, calcDay, orario, statoLabel, emptyDay, makeWeek, weekWarnings, weekFromAI, parseWorkbook, num };
  root.TURNI = API;
  if (typeof module !== 'undefined') module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
