// Lettore diretto dei planning in PDF esportati da Excel.
// Nel PDF ci sono il testo vero delle celle (1.0, 0.5, CP, RIPOSO…) con la sua posizione e i rettangoli colorati
// delle caselle: qui niente pixel da interpretare, solo numeri e coordinate. Ogni dubbio → giorno "Non leggibile".
// Uscita nello stesso formato del lettore delle foto (LETTORE.leggi), da passare a TURNI.weekFromAI.
(function (root) {
  const GG = ['LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB', 'DOM'];
  const num = s => { const m = String(s).trim().match(/^(\d+)[.,](\d)$/) || String(s).trim().match(/^(\d+)$/); return m ? parseFloat(m[1] + '.' + (m[2] || '0')) : null; };
  const isoDate = (y, m, d) => y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  function addDays(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  // Raggruppa gli elementi di testo in righe (stessa altezza, ±1.5 pt)
  function righe(items) {
    const r = [];
    [...items].sort((a, b) => b.y - a.y || a.x - b.x).forEach(t => {
      const last = r[r.length - 1];
      if (last && Math.abs(last.y - t.y) <= 1.5) last.it.push(t); else r.push({ y: t.y, it: [t] });
    });
    r.forEach(x => x.it.sort((a, b) => a.x - b.x));
    return r;
  }
  function colore(rects, x, y) {
    let c = null;
    for (const q of rects) if (x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1) c = q.rgb; // l'ultimo disegnato vince
    if (!c) return null;
    const [r, g, b] = c;
    if (b > 180 && r < 100 && g > 100) return 'blu';            // GMN (azzurro Excel 0,176,240)
    if (g > 140 && r < 170 && b < 120 && g - r > 40) return 'verde'; // formazione
    return null;
  }
  function leggi(input) {
    const items = (input.items || []).map(t => ({ s: String(t.s).trim(), x: t.x, y: t.y, w: t.w || 0 })).filter(t => t.s);
    const rects = input.rects || [];
    const R = righe(items), avvisi = [];
    // Intestazione: KW e date (formato M/D/YYYY come nel file Excel)
    let kw = null, da = null, a = null;
    const kwIt = items.find(t => /^KW\s*\d{1,2}$/i.test(t.s)); if (kwIt) kw = parseInt(kwIt.s.replace(/\D/g, ''), 10);
    const date = items.filter(t => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(t.s)).sort((p, q) => Math.abs(p.y - q.y) > 2 ? q.y - p.y : p.x - q.x);
    if (date.length >= 2) {
      const iso = s => { const [m, d, y] = s.split('/').map(Number); return isoDate(y, m, d); };
      da = iso(date[0].s); a = iso(date[1].s);
      if (new Date(da + 'T12:00:00Z').getUTCDay() !== 1 || addDays(da, 6) !== a) { avvisi.push('date della settimana non coerenti (' + date[0].s + ' – ' + date[1].s + ')'); da = null; }
    }
    if (!da) return { errore: 'non trovo le date della settimana nel PDF' };
    // Righe di intestazione oraria: 7 8 9 … 22 (una o due metà per riga)
    const blocchi = [];
    R.forEach(r => {
      const nums = r.it.filter(t => /^\d{1,2}$/.test(t.s));
      for (let i = 0; i + 15 < nums.length; i++) {
        let ok = true; for (let k = 0; k < 16; k++) if (+nums[i + k].s !== 7 + k) { ok = false; break; }
        if (!ok) continue;
        const cols = nums.slice(i, i + 16).map(t => t.x + t.w / 2);
        blocchi.push({ y: r.y, cols, x0: cols[0] - (cols[1] - cols[0]) * 0.75, x1: cols[15] + (cols[15] - cols[14]) * 0.75 });
        i += 15;
      }
    });
    if (!blocchi.length) return { errore: 'non trovo la griglia oraria nel PDF' };
    // Etichetta del giorno (LUN, MAR…) nella colonna ORE di ogni metà: dà il giorno e la x della colonna ORE
    blocchi.forEach(b => {
      const lab = items.filter(t => GG.includes(t.s.toUpperCase()) && t.y < b.y + 3 && t.y > b.y - 14 && t.x > b.cols[15] && t.x < b.x1 + 30)
        .sort((p, q) => p.x - q.x)[0];
      b.giorno = lab ? GG.indexOf(lab.s.toUpperCase()) : -1; b.oreX = lab ? lab.x + lab.w / 2 : null;
    });
    // Nomi: colonna a sinistra della prima griglia, tra l'intestazione e "TOT."
    const xNome = Math.min(...blocchi.map(b => b.x0));
    const persone = new Map(); // nome → {nome, giorni:[]}
    const sinistri = blocchi.filter(b => b.x0 <= xNome + 1);
    sinistri.forEach(bs => {
      const tot = R.find(r => r.y < bs.y && r.it.some(t => /^TOT\.?$/i.test(t.s) && t.x < xNome));
      const yTot = tot ? tot.y : -Infinity;
      const altri = blocchi.filter(b => b !== bs && Math.abs(b.y - bs.y) < 2); // la metà destra della stessa fascia
      R.filter(r => r.y < bs.y - 12 && r.y > yTot + 1).forEach(r => {
        const nomeIt = r.it.filter(t => t.x + t.w < xNome + 2 && /[A-Za-zÀ-ü]/.test(t.s));
        const nome = nomeIt.map(t => t.s).join(' ').replace(/\s+/g, ' ').trim();
        const resto = r.it.filter(t => !nomeIt.includes(t));
        if (!nome) { if (resto.some(t => num(t.s) > 0)) avvisi.push('riga senza nome con ore (' + GG[bs.giorno] + ')'); return; }
        if (!persone.has(nome)) persone.set(nome, { nome, giorni: [] });
        const P = persone.get(nome);
        [bs, ...altri].forEach(b => {
          if (b.giorno < 0) { avvisi.push('giorno non riconosciuto in una fascia'); return; }
          const xMax = b.oreX !== null ? b.oreX - 6 : b.x1;
          const nell = resto.filter(t => t.x >= b.x0 - 4 && t.x < xMax);
          const oreIt = b.oreX === null ? null : resto.find(t => Math.abs(t.x + Math.min(t.w, 9) / 2 - b.oreX) < 6);
          const g = { giorno: GG[b.giorno], celle: '', nota: '', ore_totali: null, incerto: false, motivo: '', gmn: [], form: [] };
          const celle = {}, problemi = [], note = [];
          nell.forEach(t => {
            const v = t.s.toUpperCase();
            if (/^[A-Z]{1,3}$/.test(v) && t.x < b.x0 + 2 && !/^CP$/.test(v)) return; // sigla della metà destra (SE, PL…)
            const c = b.cols.reduce((best, cx, k) => Math.abs(t.x + t.w / 2 - cx) < Math.abs(t.x + t.w / 2 - b.cols[best]) ? k : best, 0);
            const dist = Math.abs(t.x + t.w / 2 - b.cols[c]);
            const n = num(v);
            if (v === 'CP' || n === 1 || n === 0.5) {
              if (dist > 4) { problemi.push('"' + t.s + '" fuori colonna'); return; }
              const h = 7 + c; if (celle[h]) problemi.push('due valori alle ' + h); celle[h] = v === 'CP' ? 'CP' : String(n);
              const col = colore(rects, b.cols[c], t.y + 2);
              if (col === 'blu') g.gmn.push(h); else if (col === 'verde') g.form.push(h);
            } else if (/^\d/.test(v)) problemi.push('valore "' + t.s + '"');
            else note.push(t.s);
          });
          g.celle = Object.keys(celle).sort((p, q) => p - q).map(h => h + '=' + celle[h]).join(' ');
          g.nota = note.join(' ');
          if (oreIt) g.ore_totali = num(oreIt.s.split(/\s+/)[0]);
          const somma = Object.values(celle).reduce((s, v) => s + (v === 'CP' ? 1 : +v), 0);
          const sommaNoCP = Object.values(celle).reduce((s, v) => s + (v === 'CP' ? 0 : +v), 0);
          if (problemi.length) { g.incerto = true; g.motivo = problemi.join('; '); }
          else if (g.ore_totali === null) { g.incerto = true; g.motivo = 'totale ORE non trovato nel PDF'; }
          else if (Math.abs(somma - g.ore_totali) > 0.01 && Math.abs(sommaNoCP - g.ore_totali) > 0.01) { g.incerto = true; g.motivo = 'le caselle fanno ' + somma + ' ore ma il totale ORE è ' + g.ore_totali; }
          if (P.giorni.some(x => x.giorno === g.giorno)) { g.incerto = true; g.motivo = 'giorno presente due volte'; }
          P.giorni.push(g);
        });
      });
    });
    const out = [...persone.values()];
    out.forEach(p => p.giorni.sort((x, y) => GG.indexOf(x.giorno) - GG.indexOf(y.giorno)));
    if (!out.length) return { errore: 'non trovo i nomi nel PDF' };
    return { kw, da, persone: out, avvisi, fonte: 'pdf-testo' };
  }
  // Estrae testo e rettangoli colorati da una pagina pdf.js
  async function daPagina(page, OPS) {
    const tc = await page.getTextContent();
    const items = tc.items.filter(t => t.str && t.str.trim()).map(t => ({ s: t.str, x: t.transform[4], y: t.transform[5], w: t.width }));
    const rects = [];
    try {
      const ol = await page.getOperatorList(); let rgb = null, trasf = false;
      ol.fnArray.forEach((f, i) => {
        const a = ol.argsArray[i];
        if (f === OPS.transform) trasf = true;
        else if (f === OPS.setFillRGBColor) rgb = typeof a === 'string' ? hex(a) : typeof a[0] === 'string' ? hex(a[0]) : [a[0], a[1], a[2]];
        else if (f === OPS.constructPath && rgb && !trasf) {
          const ops = a[0], co = a[1]; let k = 0;
          ops.forEach(o => { if (o === OPS.rectangle) { const [x, y, w, h] = co.slice(k, k + 4); rects.push({ x0: Math.min(x, x + w), x1: Math.max(x, x + w), y0: Math.min(y, y + h), y1: Math.max(y, y + h), rgb }); k += 4; } else k += ({ [OPS.moveTo]: 2, [OPS.lineTo]: 2, [OPS.curveTo]: 6, [OPS.curveTo2]: 4, [OPS.curveTo3]: 4 })[o] || 0; });
        }
      });
    } catch (e) { }
    return { items, rects };
  }
  function hex(s) { const m = String(s).match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i); return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null; }
  const API = { leggi, daPagina };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.PDFTURNI = API;
})(typeof self !== 'undefined' ? self : globalThis);
