// Lettura della griglia dai pixel (senza AI): trova i 7 blocchi giorno, le righe e le 16 colonne orarie
// e dice quanto inchiostro c'è in ogni cella. Serve a controllare le letture dell'AI (spostamenti di colonna).
// Uso: GRIGLIA.analizza({data,width,height}) → {ok, motivo, giorni:[{righe:[[massa x16]]}]}
(function (root) {
  const LARGH = 1060; // le foto vengono riportate a questa larghezza prima dell'analisi

  function gruppi(idx) {
    const out = [];
    idx.forEach(i => { const g = out[out.length - 1]; if (g && i - g[g.length - 1] <= 2) g.push(i); else out.push([i]); });
    return out.map(g => (g[0] + g[g.length - 1]) / 2);
  }

  function analizza(img) {
    const W = img.width, H = img.height, px = img.data;
    const G = new Float32Array(W * H), mag = new Uint8Array(W * H);
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      const r = px[p], g = px[p + 1], b = px[p + 2];
      G[i] = (r + g + b) / 3;
      mag[i] = r > 170 && g < 130 && b > 170 ? 1 : 0;
    }
    // ancore: celle magenta "ORE LUN", "ORE MAR", ...
    const seen = new Uint8Array(W * H), blobs = [];
    for (let i = 0; i < W * H; i++) {
      if (!mag[i] || seen[i]) continue;
      let x0 = W, x1 = 0, y0 = H, y1 = 0, n = 0; const st = [i]; seen[i] = 1;
      while (st.length) {
        const j = st.pop(), x = j % W, y = (j - x) / W; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const k of [j - 1, j + 1, j - W, j + W]) if (k >= 0 && k < W * H && mag[k] && !seen[k] && Math.abs((k % W) - x) <= 1) { seen[k] = 1; st.push(k); }
      }
      if (n > 300 && y1 - y0 + 1 > 20 && x1 - x0 + 1 > 15) blobs.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    if (blobs.length !== 7) return { ok: false, motivo: 'trovati ' + blobs.length + ' blocchi giorno invece di 7' };
    blobs.sort((a, b) => Math.round(a.y / 50) - Math.round(b.y / 50) || a.x - b.x);

    const g = (x, y) => G[y * W + x];
    const hl = (x, y) => y >= 3 && y < H - 3 && g(x, y) < Math.min(g(x, y - 3), g(x, y + 3)) - 20;
    const vl = (x, y) => x >= 3 && x < W - 3 && g(x, y) < Math.min(g(x - 3, y), g(x + 3, y)) - 20;

    const giorni = [];
    for (const b of blobs) {
      const xa = Math.max(0, b.x - 380);
      const yr = [];
      for (let y = Math.max(0, b.y - 5); y < Math.min(H, b.y + 340); y++) {
        let c = 0; for (let x = xa; x < b.x; x++) if (hl(x, y)) c++;
        if (c / (b.x - xa) > 0.5) yr.push(y);
      }
      let ys = gruppi(yr); const cut = [ys[0]];
      for (const v of ys.slice(1)) { if (v - cut[cut.length - 1] > 40) break; cut.push(v); }
      ys = cut;
      if (ys.length < 5) return { ok: false, motivo: 'righe del blocco non trovate' };
      const xb = Math.max(0, b.x - 460), ya = Math.round(ys[2]) + 2, yb = Math.round(ys[ys.length - 1]) - 1;
      const xr = [];
      for (let x = xb; x <= Math.min(W - 1, b.x + 3); x++) {
        let c = 0; for (let y = ya; y < yb; y++) if (vl(x, y)) c++;
        if (c / Math.max(1, yb - ya) > 0.6) xr.push(x);
      }
      const xsAll = gruppi(xr).filter(v => v <= b.x + 3);
      if (xsAll.length < 17) return { ok: false, motivo: 'colonne orarie non trovate' };
      const xs = xsAll.slice(-17);
      const rl = ys.filter(v => v >= b.y + b.h - 4);
      const righe = [], fr = [];
      for (let r = 0; r + 1 < rl.length; r++) {
        const y0 = rl[r], y1 = rl[r + 1], celle = [], forme = []; let bianche = 0;
        for (let c = 0; c < 16; c++) {
          const m = cella(x => x, xs[c], xs[c + 1], y0, y1);
          celle.push(m.massa); forme.push(m.forma); if (m.bianca) bianche++;
        }
        righe.push(celle); fr.push(forme);
        if (bianche >= 12) break; // riga TOT.
      }
      giorni.push({ righe: righe.slice(0, -1), forme: fr.slice(0, -1), xs, ys: rl });
    }
    const n = giorni[0].righe.length;
    if (giorni.some(d => d.righe.length !== n)) return { ok: false, motivo: 'i blocchi giorno hanno un numero di righe diverso', giorni };
    return { ok: true, giorni, righe: n };

    function cella(_, xa, xb, ya, yb) {
      const X0 = Math.round(xa) + 2, X1 = Math.round(xb) - 1, Y0 = Math.round(ya) + 2, Y1 = Math.round(yb) - 1;
      const w = X1 - X0, h = Y1 - Y0; if (w < 4 || h < 4) return { massa: 0, bianca: false };
      const v = [], rgbMin = [];
      for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) { v.push(g(x, y)); const p = (y * W + x) * 4; rgbMin.push(Math.min(px[p], px[p + 1], px[p + 2])); }
      const med = a => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
      const bg = med(v);
      const D = v.map(t => Math.max(0, bg - t));
      const on = D.map(t => t > 30);
      for (let y = 0; y < h; y++) { let c = 0; for (let x = 0; x < w; x++) c += on[y * w + x]; if (c / w > 0.6) for (let x = 0; x < w; x++) D[y * w + x] = 0; }
      for (let x = 0; x < w; x++) { let c = 0; for (let y = 0; y < h; y++) c += on[y * w + x]; if (c / h > 0.6) for (let y = 0; y < h; y++) D[y * w + x] = 0; }
      return { massa: D.reduce((a, t) => a + t, 0) / 255, bianca: med(rgbMin) > 200, forma: forma(D, w, h) };
    }
  }

  // forma delle cifre: fascia di righe con più inchiostro, ritaglio, media su griglia 8x14, normalizzata
  const FH = 8, FW = 14;
  function forma(D, w, h) {
    const t = 30, rr = [];
    for (let y = 0; y < h; y++) { let c = 0; for (let x = 0; x < w; x++) if (D[y * w + x] > t) c++; rr.push(c); }
    const runs = []; let cur = -1;
    for (let y = 0; y <= h; y++) { const on = y < h && rr[y] > 0; if (on && cur < 0) cur = y; if (!on && cur >= 0) { runs.push([cur, y - 1]); cur = -1; } }
    if (!runs.length) return null;
    const m = [runs[0].slice()];
    for (const [a, b] of runs.slice(1)) { if (a - m[m.length - 1][1] <= 2) m[m.length - 1][1] = b; else m.push([a, b]); }
    const mass = ([a, b]) => { let s = 0; for (let y = a; y <= b; y++) for (let x = 0; x < w; x++) s += D[y * w + x]; return s; };
    const [y0, y1] = m.reduce((p, q) => mass(q) > mass(p) ? q : p);
    let x0 = w, x1 = -1;
    for (let y = y0; y <= y1; y++) for (let x = 0; x < w; x++) if (D[y * w + x] > t) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    const sw = x1 - x0 + 1, sh = y1 - y0 + 1, P = new Float32Array(FH * FW);
    for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) {
      const ya = j * sh / FH, yb = (j + 1) * sh / FH, xa = i * sw / FW, xb = (i + 1) * sw / FW; let s = 0, a = 0;
      for (let y = Math.floor(ya); y < Math.ceil(yb); y++) for (let x = Math.floor(xa); x < Math.ceil(xb); x++) {
        const k = (Math.min(yb, y + 1) - Math.max(ya, y)) * (Math.min(xb, x + 1) - Math.max(xa, x)); if (k <= 0) continue;
        s += k * D[(y0 + y) * w + x0 + x]; a += k;
      }
      P[j * FW + i] = a ? s / a : 0;
    }
    let mu = 0; P.forEach(v => mu += v); mu /= P.length; let n = 0;
    for (let k = 0; k < P.length; k++) { P[k] -= mu; n += P[k] * P[k]; }
    n = Math.sqrt(n); if (!n) return null;
    return Array.from(P, v => v / n);
  }
  // valore della cella dai pixel: 1 o 0.5 se sicuro, null se non si può dire
  // modelli medi di "1.0" e "0.5" calcolati sulle 310 caselle di Serena delle 7 foto di prova (KW39-48)
  let TPL = {"uno":[-0.0772,0.0311,0.0689,-0.0877,-0.097,-0.0965,-0.0964,-0.1023,-0.092,-0.0405,0.1099,0.1217,0.0699,-0.0123,0.0648,0.1567,0.1573,-0.0844,-0.0983,-0.0979,-0.0964,-0.0981,-0.0246,0.0392,0.0695,0.0126,0.0419,0.1148,0.0719,0.1789,0.1824,-0.0856,-0.0995,-0.0992,-0.0979,-0.0955,0.0194,0.0867,0.0145,-0.0572,0.0244,0.1838,-0.056,0.0983,0.1446,-0.091,-0.1003,-0.0999,-0.1001,-0.0955,0.0443,0.1064,-0.0599,-0.0935,0.017,0.2025,-0.1025,0.066,0.1279,-0.0893,-0.0995,-0.0994,-0.1005,-0.0952,0.0516,0.1132,-0.0766,-0.0977,0.0143,0.1951,-0.103,0.0661,0.1293,-0.0891,-0.1001,-0.0984,-0.0966,-0.0916,0.0277,0.0847,-0.0326,-0.0788,0.0213,0.1952,-0.1007,0.059,0.1207,-0.0872,-0.0931,-0.0794,-0.0621,-0.0565,0.0034,0.0488,0.0466,0.0052,0.0595,0.1612,-0.0961,0.044,0.0993,-0.0831,-0.0786,-0.0441,-0.0016,-0.0003,-0.0173,0.0158,0.1472,0.1342,0.117,0.0959],"mezzo":[-0.1,0.0527,0.1184,0.0944,-0.0308,-0.1074,-0.1091,-0.1116,-0.1124,-0.1009,0.1019,0.1622,0.153,0.1124,0.0143,0.0478,0.0179,0.003,0.0955,-0.093,-0.1119,-0.1118,-0.1056,-0.0514,0.0854,0.0514,-0.0195,-0.036,0.0933,0.0244,-0.0517,-0.0429,0.1618,-0.0866,-0.1141,-0.1125,-0.1015,-0.0056,0.1053,0.0477,-0.0404,-0.0652,0.1401,-0.0199,-0.0968,-0.0489,0.1753,-0.087,-0.1165,-0.1151,-0.1,0.042,0.1561,0.1461,0.0896,0.0296,0.1521,-0.0377,-0.1118,-0.0537,0.1641,-0.088,-0.1154,-0.1156,-0.1104,-0.0498,-0.0805,-0.1011,-0.0333,0.1889,0.1059,-0.0107,-0.0812,-0.0459,0.1697,-0.0871,-0.1146,-0.1134,-0.1031,-0.0187,-0.0746,-0.1009,-0.0344,0.1798,0.0361,0.0374,0.0078,0.0158,0.1388,-0.0834,-0.0878,-0.0735,-0.0662,-0.0043,-0.0022,-0.0155,0.0198,0.1509,-0.0376,0.0977,0.1347,0.1151,0.0807,-0.0782,-0.0417,-0.0059,-0.0092,0.0045,0.1146,0.1287,0.1152,0.1134]};
  function valore(f) {
    if (!f || !TPL) return null;
    let a = 0, b = 0; for (let k = 0; k < f.length; k++) { a += f[k] * TPL.uno[k]; b += f[k] * TPL.mezzo[k]; }
    if (Math.max(a, b) < 0.15 || Math.abs(a - b) < 0.15) return null;
    return a > b ? 1 : 0.5;
  }

  // Confronta una settimana letta dall'AI con le celle piene viste nei pixel.
  // Le persone sono abbinate alle righe in ordine (le righe senza inchiostro in tutti i giorni sono saltate).
  const VUOTA = 4.5, PIENA = 6; // inchiostro: sotto VUOTA cella vuota, sopra PIENA cella con valore, in mezzo dubbio
  function controlla(week, gr, H0) {
    const why = (g, t) => { g.illeggibile = g.illeggibile ? g.illeggibile + '; ' + t : t; };
    const tutti = () => week.ordine.forEach(n => week.persone[n].forEach(g => why(g, 'controllo sulla foto non riuscito (' + gr.motivo + ')')));
    if (!gr || !gr.ok) { if (gr) tutti(); return week; }
    const usate = [];
    for (let r = 0; r < gr.righe; r++) if (gr.giorni.some(d => d.righe[r].some(m => m >= PIENA))) usate.push(r);
    if (usate.length !== week.ordine.length) { gr = { motivo: 'nella foto ci sono ' + usate.length + ' righe con dati, l\'AI ha letto ' + week.ordine.length + ' persone' }; tutti(); return week; }
    week.ordine.forEach((n, k) => {
      const r = usate[k];
      week.persone[n].forEach((g, i) => {
        const m = gr.giorni[i].righe[r], f = gr.giorni[i].forme[r] || [], s = g.slots || [];
        const vuote = [], extra = [], dubbie = [], valori = [];
        const testo = String(g.nota || '').trim() !== '';
        for (let c = 0; c < 16; c++) {
          const ai = +s[c] > 0;
          if (m[c] > VUOTA && m[c] < PIENA) { if (ai || !testo) dubbie.push(c + H0); continue; }
          if (ai && m[c] <= VUOTA) vuote.push(c + H0);
          if (ai && m[c] >= PIENA) { const v = valore(f[c]); if (v === null) dubbie.push(c + H0); else if (Math.abs(v - +s[c]) > 0.01) valori.push((c + H0) + '-' + (c + H0 + 1) + ' c\'è ' + (v === 1 ? '1.0' : '0.5')); }
          if (!ai && m[c] >= PIENA) extra.push(c + H0);
        }
        const fasce = a => a.map(h => h + '-' + (h + 1)).join(', ');
        if (vuote.length) why(g, 'nella foto la colonna ' + fasce(vuote) + (vuote.length > 1 ? ' sono vuote' : ' è vuota'));
        else if (valori.length) why(g, 'nella foto in ' + valori.join(', '));
        else if (extra.length && !testo) why(g, 'nella foto c\'è un valore anche in ' + fasce(extra));
        else if (dubbie.length) why(g, 'nella foto la casella ' + fasce(dubbie) + ' non è chiara');
      });
    });
    return week;
  }

  async function daImmagine(b64, mime) {
    const blob = await (await fetch('data:' + mime + ';base64,' + b64)).blob();
    const bmp = await createImageBitmap(blob);
    const sc = bmp.width >= 900 && bmp.width <= 1300 ? 1 : LARGH / bmp.width, w = Math.round(bmp.width * sc), h = Math.round(bmp.height * sc);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0, w, h);
    return analizza(ctx.getImageData(0, 0, w, h));
  }

  const API = { analizza, controlla, daImmagine, LARGH, valore, setTpl: t => { TPL = t; } };
  root.GRIGLIA = API;
  if (typeof module !== 'undefined') module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
