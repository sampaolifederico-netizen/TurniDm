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
      const righe = [];
      for (let r = 0; r + 1 < rl.length; r++) {
        const y0 = rl[r], y1 = rl[r + 1], celle = []; let bianche = 0;
        for (let c = 0; c < 16; c++) {
          const m = cella(x => x, xs[c], xs[c + 1], y0, y1);
          celle.push(m.massa); if (m.bianca) bianche++;
        }
        righe.push(celle);
        if (bianche >= 12) break; // riga TOT.
      }
      giorni.push({ righe: righe.slice(0, -1), xs, ys: rl });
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
      return { massa: D.reduce((a, t) => a + t, 0) / 255, bianca: med(rgbMin) > 200 };
    }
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
        const m = gr.giorni[i].righe[r], s = g.slots || [];
        const vuote = [], extra = [], dubbie = [];
        const testo = String(g.nota || '').trim() !== '';
        for (let c = 0; c < 16; c++) {
          const ai = +s[c] > 0;
          if (m[c] > VUOTA && m[c] < PIENA) { if (ai || !testo) dubbie.push(c + H0); continue; }
          if (ai && m[c] <= VUOTA) vuote.push(c + H0);
          if (!ai && m[c] >= PIENA) extra.push(c + H0);
        }
        const fasce = a => a.map(h => h + '-' + (h + 1)).join(', ');
        if (vuote.length) why(g, 'nella foto la colonna ' + fasce(vuote) + (vuote.length > 1 ? ' sono vuote' : ' è vuota'));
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

  const API = { analizza, controlla, daImmagine, LARGH };
  root.GRIGLIA = API;
  if (typeof module !== 'undefined') module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
