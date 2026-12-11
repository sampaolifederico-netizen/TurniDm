'use strict';
/* Turni: i turni di lavoro letti dal planning settimanale. Database condiviso su Firebase: un planning caricato vale per tutti;
   ognuno corregge solo i propri giorni (l'admin tutto). Copia locale per l'uso offline. */
const T = window.TURNI;
// Profilo dell'account (dal database): nome nel planning e se è admin. In locale (senza Firebase) il nome si sceglie a mano.
let PROF = null;
function isAdmin() { return !LOCAL && !!(PROF && PROF.admin); }
function COME_ADMIN() { return false; }
function ME() { if (LOCAL || isAdmin()) return DB && DB.profilo && DB.profilo.nome || (PROF && PROF.nome) || null; return PROF && PROF.nome || null; }
function canEdit(key) { return LOCAL || isAdmin() || (!!key && key === ME()); }
function myKey(w) { const n = ME(); return n && w.persone[n] ? n : null; }
function mineOf(w) { const k = myKey(w); return k ? w.persone[k] : null; }

// ---------- Copia locale ----------
const LS = window.localStorage;
let DB = null;
function emptyDB() { return { version: 3, profilo: { nome: null }, settimane: [] }; }
function loadDB() {
  const raw = LS.getItem('turni-data');
  try { DB = raw ? normalize(JSON.parse(raw)) : emptyDB(); } catch (e) { DB = emptyDB(); }
  try { PROF = JSON.parse(LS.getItem('turni-prof') || 'null'); } catch (e) { PROF = null; }
}
function normWeek(w) {
  w.id = w.id || w.da;
  w.persone = w.persone || {}; w.ordine = (w.ordine || Object.keys(w.persone)).filter(n => w.persone[n]);
  w.nomi = w.nomi || {};
  w.ordine.forEach(n => w.persone[n] = w.persone[n].slice(0, 7));
  w.ordine.forEach(n => w.persone[n].forEach((g, i) => { g.data = g.data || T.addDays(w.da, i); g.slots = Array.isArray(g.slots) ? g.slots : new Array(16).fill(0); g.tag = g.tag || {}; g.nota = g.nota || ''; g.appunti = g.appunti || ''; }));
  return w;
}
function normalize(d) {
  if (!d || !Array.isArray(d.settimane)) throw new Error('File non valido');
  d.profilo = d.profilo || { nome: null };
  d.version = 3;
  d.settimane.forEach(normWeek);
  d.settimane.sort((a, b) => a.da < b.da ? -1 : 1);
  return d;
}
function saveLocal() { try { LS.setItem('turni-data', JSON.stringify(DB)); } catch (e) { toast('Memoria del dispositivo piena'); } }
// In locale salva solo sul dispositivo; online le scritture passano da saveWeekCloud / saveCorrCloud.
function saveDB() { saveLocal(); }

// ---- Firebase: settimane/{lunedì}, correzioni/{lunedì}__{NOME}, allegati/{lunedì}, profili/{email} ----
const READONLY = false, VIEW = null;
let ACCESSO = 'attesa';
let fbApp = null, fbAuth = null, fbDb = null, USER = null, unsubs = [];
const SYNC = { state: 'off', at: null, msg: '' };
function cfg() { return window.FB_CONFIG || null; }
const LOCAL = !cfg();
function setSync(state, msg) { SYNC.state = state; SYNC.msg = msg || ''; if (state === 'ok') SYNC.at = new Date(); paintSync(); }
function paintSync() {
  const el = document.getElementById('syncDot'); if (!el) return;
  const m = { ok: ['✓', 'Sincronizzato'], busy: ['⟳', 'Sincronizzazione…'], err: ['!', 'Non sincronizzato: ' + SYNC.msg], off: ['', ''] }[SYNC.state];
  el.textContent = m[0]; el.title = m[1]; el.className = 'sync-' + SYNC.state;
}
function emailOf(u) { return String((u && u.email) || '').trim().toLowerCase(); }
function initFirebase() {
  if (!cfg() || typeof FB === 'undefined') return false;
  fbApp = FB.initializeApp(cfg());
  fbAuth = FB.getAuth(fbApp);
  fbDb = FB.getFirestore(fbApp);
  FB.onAuthStateChanged(fbAuth, u => {
    const prev = LS.getItem('turni-uid');
    USER = u;
    if (u) {
      if (prev && prev !== u.uid) { clearLocal(); loadDB(); }
      LS.setItem('turni-uid', u.uid);
      ACCESSO = PROF && LS.getItem('turni-ok') === u.uid ? 'ok' : 'attesa';
      if (u.emailVerified) checkAccess();
    } else stopListen();
    render();
  });
  return true;
}
function clearLocal() { ['turni-data', 'turni-prof', 'turni-uid', 'turni-ok', 'turni-raw'].forEach(k => LS.removeItem(k)); idbClear(); PROF = null; }
// Accesso: serve un profilo (profili/{email}) creato dall'admin. L'admin è riconosciuto perché solo lui può leggere l'elenco dei profili.
const VERSIONE = 'turni-v25';
let ACC_DBG = [];
async function checkAccess() {
  const em = emailOf(USER);
  try {
    let prof = null;
    ACC_DBG = [];
    try { const s = await FB.getDoc(FB.doc(fbDb, 'profili', em)); if (s.exists()) prof = { nome: s.data().nome || null, admin: false }; ACC_DBG.push('profilo ' + (s.exists() ? 'sì' : 'no')); } catch (e) { ACC_DBG.push('profilo ' + e.code); if (e.code !== 'permission-denied') throw e; }
    try { await FB.getDocs(FB.query(FB.collection(fbDb, 'profili'), FB.limit(1))); prof = { nome: prof && prof.nome || null, admin: true }; ACC_DBG.push('admin sì'); } catch (e) { ACC_DBG.push('admin ' + e.code); if (e.code !== 'permission-denied') throw e; }
    if (!prof) { ACCESSO = 'negato'; LS.removeItem('turni-ok'); stopListen(); render(); return; }
    PROF = prof; LS.setItem('turni-prof', JSON.stringify(PROF));
    ACCESSO = 'ok'; LS.setItem('turni-ok', USER.uid);
    startListen(); render();
    if (PROF.admin) fetchProfili().then(() => { if (!ME()) rerender(); });
  } catch (e) { setSync('err', navigator.onLine ? (e.code || e.message) : 'sei offline'); if (ACCESSO === 'ok') startListen(); render(); }
}
function stopListen() { unsubs.forEach(f => f()); unsubs = []; }
// Dati grezzi dal database: settimane e correzioni, uniti in DB.settimane
let RAW = { w: {}, c: {} };
try { RAW = JSON.parse(LS.getItem('turni-raw') || 'null') || RAW; } catch (e) { }
function startListen() {
  stopListen(); setSync('busy');
  const err = e => setSync('err', navigator.onLine ? (e.code || e.message) : 'sei offline');
  let gotW = false, gotC = false;
  unsubs.push(FB.onSnapshot(FB.collection(fbDb, 'settimane'), snap => {
    const w = {}; snap.forEach(d => { w[d.id] = d.data(); }); RAW.w = w; gotW = true; if (gotC) rebuild();
  }, err));
  unsubs.push(FB.onSnapshot(FB.collection(fbDb, 'correzioni'), snap => {
    const c = {}; snap.forEach(d => { c[d.id] = d.data(); }); RAW.c = c; gotC = true; if (gotW) rebuild();
  }, err));
}
function rebuild() {
  try { LS.setItem('turni-raw', JSON.stringify(RAW)); } catch (e) { }
  const ws = [];
  Object.values(RAW.w).forEach(r => {
    try {
      const w = normWeek({ id: r.da, kw: r.kw, da: r.da, a: r.a, fonte: r.fonte || '', ordine: r.ordine || [], nomi: r.nomi || {}, persone: JSON.parse(r.persone || '{}'), allegato: r.allegato || null, importataIl: r.importataIl || null, caricataDa: r.caricataDa || '' });
      ws.push(w);
    } catch (e) { console.warn('settimana non valida', r && r.da, e); }
  });
  Object.values(RAW.c).forEach(c => {
    const w = ws.find(x => x.da === c.settimana), days = w && w.persone[c.persona]; if (!days) return;
    Object.keys(c.giorni || {}).forEach(i => { const g = days[+i], x = c.giorni[i]; if (!g || !x) return; if (x.corr) g.corr = x.corr; g.appunti = x.appunti || ''; });
  });
  ws.sort((a, b) => a.da < b.da ? -1 : 1);
  DB.settimane = ws; saveLocal(); setSync('ok'); rerender();
}
function weekDoc(w) {
  const persone = {};
  w.ordine.forEach(n => { persone[n] = w.persone[n].map(g => { const x = Object.assign({}, g); delete x.corr; delete x.appunti; return x; }); });
  return { kw: w.kw || null, da: w.da, a: w.a, fonte: w.fonte || '', ordine: w.ordine, nomi: w.nomi || {}, persone: JSON.stringify(persone), allegato: w.allegato || null, importataIl: w.importataIl || new Date().toISOString(), caricataDa: emailOf(USER) };
}
async function saveWeekCloud(w) { await FB.setDoc(FB.doc(fbDb, 'settimane', w.da), weekDoc(w)); }
// Correzioni e appunti di una persona in una settimana (un documento per persona e settimana)
async function saveCorrCloud(w, key) {
  const giorni = {};
  w.persone[key].forEach((g, i) => { if (g.corr || g.appunti) giorni[i] = { corr: g.corr || null, appunti: g.appunti || '' }; });
  await FB.setDoc(FB.doc(fbDb, 'correzioni', w.da + '__' + key), { settimana: w.da, persona: key, giorni, da: emailOf(USER), il: new Date().toISOString() });
}
async function delWeekCloud(w) {
  const cs = await FB.getDocs(FB.query(FB.collection(fbDb, 'correzioni'), FB.where('settimana', '==', w.da)));
  const b = FB.writeBatch(fbDb);
  cs.forEach(d => b.delete(d.ref));
  b.delete(FB.doc(fbDb, 'settimane', w.da)); b.delete(FB.doc(fbDb, 'allegati', w.da));
  await b.commit();
}
function deviceName() { return /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'telefono' : 'PC'; }
async function loginGoogle() {
  try { await FB.signInWithPopup(fbAuth, new FB.GoogleAuthProvider()); }
  catch (e) { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') toast('Accesso non riuscito: ' + (e.code || e.message)); }
}
function logout() {
  openSheet(`<h3>Uscire?</h3><p>I turni restano salvati online. Su questo dispositivo vengono cancellati e tornano al prossimo accesso.</p>
    <div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn danger" id="loOk">Esci</button></div>`);
  document.getElementById('loOk').onclick = async () => {
    closeSheet();
    stopListen(); await FB.signOut(fbAuth);
    clearLocal(); PROFILI = null; RAW = { w: {}, c: {} }; loadDB(); render();
  };
}
// Accesso consentito solo agli account con un profilo creato dall'admin (vedi checkAccess).
function autorizzato() { return LOCAL || ACCESSO === 'ok'; }
function renderGate() {
  return `<div class="login"><img src="icona-dm-192.png" width="96" height="96" style="border-radius:20px;box-shadow:0 1px 4px rgba(0,0,0,.15)"><h2>Turni</h2><p class="muted">Accedi per vedere i tuoi turni.</p>
    <button class="btn block gbtn" onclick="loginGoogle()"><span class="g">G</span> Accedi con Google</button>
    <div class="muted" style="margin:16px 0 8px">oppure con la tua email</div>
    <label class="f"><input id="lEmail" type="email" autocomplete="email" placeholder="Email"></label>
    <label class="f"><input id="lPw" type="password" autocomplete="current-password" placeholder="Password"></label>
    <button class="btn block" onclick="loginEmail()">Accedi</button>
    <div class="row-btns" style="margin-top:8px"><button class="btn sec" onclick="signupEmail()">Prima volta? Crea la password</button></div>
    <button class="btn sec block" style="margin-top:8px;border:0;font-weight:400" onclick="resetPw()">Password dimenticata</button></div>`;
}
function lCreds() { return { em: document.getElementById('lEmail').value.trim(), pw: document.getElementById('lPw').value }; }
const AUTH_ERR = { 'auth/invalid-credential': 'Email o password sbagliate', 'auth/wrong-password': 'Password sbagliata', 'auth/user-not-found': 'Nessun account con questa email: usa "Prima volta? Crea la password"', 'auth/email-already-in-use': 'Esiste già un account con questa email: usa Accedi', 'auth/weak-password': 'Password troppo corta (almeno 6 caratteri)', 'auth/invalid-email': 'Email non valida', 'auth/too-many-requests': 'Troppi tentativi, riprova tra poco', 'auth/operation-not-allowed': "L'accesso con email non è ancora attivo" };
function authErr(e) { return AUTH_ERR[e.code] || ('Accesso non riuscito: ' + (e.code || e.message)); }
async function loginEmail() { const { em, pw } = lCreds(); if (!em || !pw) return toast('Inserisci email e password'); try { await FB.signInWithEmailAndPassword(fbAuth, em, pw); } catch (e) { toast(authErr(e)); } }
async function signupEmail() {
  const { em, pw } = lCreds(); if (!em || !pw) return toast('Scrivi la tua email e scegli una password');
  try { const c = await FB.createUserWithEmailAndPassword(fbAuth, em, pw); await FB.sendEmailVerification(c.user); toast('Ti ho mandato una email di conferma'); } catch (e) { toast(authErr(e)); }
}
async function resetPw() { const { em } = lCreds(); if (!em) return toast('Scrivi la tua email'); try { await FB.sendPasswordResetEmail(fbAuth, em); toast('Ti ho mandato una email per reimpostare la password'); } catch (e) { toast(authErr(e)); } }
async function checkVerified() { try { await FB.reload(USER); USER = fbAuth.currentUser; if (USER.emailVerified) { await USER.getIdToken(true); checkAccess(); } else toast('Email non ancora confermata'); } catch (e) { } render(); }
async function resendVerify() { try { await FB.sendEmailVerification(USER); toast('Email di conferma inviata di nuovo'); } catch (e) { toast(authErr(e)); } }
function renderVerify() {
  return `<div class="login"><h2>Conferma la tua email</h2><p class="muted">Ti abbiamo mandato un'email a <b>${esc(USER.email)}</b>. Apri il link che contiene (guarda anche nella posta indesiderata), poi torna qui.</p>
    <button class="btn block" onclick="checkVerified()">Ho confermato</button>
    <div class="row-btns" style="margin-top:8px"><button class="btn sec" onclick="resendVerify()">Rimanda l'email</button><button class="btn sec" onclick="FB.signOut(fbAuth)">Esci</button></div></div>`;
}

// ---------- Allegati (file originale di ogni settimana) ----------
// Copia sul dispositivo in IndexedDB. Online: un documento per allegato in allegati/{lunedì}, condiviso.
let idbP = null;
function idb() {
  if (!idbP) idbP = new Promise((ok, ko) => { const r = indexedDB.open('turni', 1); r.onupgradeneeded = () => r.result.createObjectStore('allegati'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
  return idbP;
}
async function idbPut(k, v) { const db = await idb(); return new Promise((ok, ko) => { const t = db.transaction('allegati', 'readwrite'); t.objectStore('allegati').put(v, k); t.oncomplete = ok; t.onerror = () => ko(t.error); }); }
async function idbGet(k) { const db = await idb(); return new Promise((ok, ko) => { const r = db.transaction('allegati').objectStore('allegati').get(k); r.onsuccess = () => ok(r.result || null); r.onerror = () => ko(r.error); }); }
async function idbDel(k) { const db = await idb(); return new Promise(ok => { const t = db.transaction('allegati', 'readwrite'); t.objectStore('allegati').delete(k); t.oncomplete = ok; t.onerror = ok; }); }
async function idbClear() { try { const db = await idb(); db.transaction('allegati', 'readwrite').objectStore('allegati').clear(); } catch (e) { } }
const MAX_CLOUD = 950000; // limite di un documento Firestore (1 MB)
async function saveAllegato(id, rec) {
  await idbPut(id, rec);
  if (USER && fbDb) {
    if (rec.data.length > MAX_CLOUD) return 'troppo grande per essere salvato online: resta su questo dispositivo';
    try { await FB.setDoc(FB.doc(fbDb, 'allegati', id), rec); } catch (e) { return 'non salvato online (' + (e.code || e.message) + ')'; }
  }
  return null;
}
async function getAllegato(id) {
  let r = await idbGet(id);
  const w = DB.settimane.find(x => x.id === id);
  // la copia locale vale solo se è dello stesso caricamento della settimana (qualcun altro può averla ricaricata)
  if (r && w && w.importataIl && r.savedAt && r.savedAt < w.importataIl) r = null;
  if (!r && USER && fbDb) { const s = await FB.getDoc(FB.doc(fbDb, 'allegati', id)); if (s.exists()) { r = s.data(); await idbPut(id, r); } }
  return r;
}
async function delAllegato(id) { await idbDel(id); }

// ---------- Utilità ----------
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const MESI3 = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const GG = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const GG3 = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
function uid() { return 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function pd(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
function wdOf(s) { const p = pd(s); return (new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() + 6) % 7; }
function dShort(s) { const p = pd(s); return p.d + ' ' + MESI3[p.m - 1]; }
function dLong(s) { const p = pd(s); return GG[wdOf(s)] + ' ' + p.d + ' ' + MESI3[p.m - 1] + ' ' + p.y; }
function today() { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); }
function mondayOf(s) { return T.addDays(s, -wdOf(s)); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function oreFmt(v) { return v === null || v === undefined ? '' : String(v).replace('.', ',') + ' h'; }
function fm(m) { return T.fmtMin(m); }
// tutti i giorni, indicizzati per data
function dayIndex() { const m = {}; DB.settimane.forEach(w => (mineOf(w) || []).forEach((g, i) => { m[g.data] = { w, g, i }; })); return m; }
function allNames() { const s = new Set(); DB.settimane.forEach(w => w.ordine.forEach(n => s.add(n))); return [...s]; }
function dispName(k) { for (const w of DB.settimane) if (w.nomi && w.nomi[k]) return w.nomi[k]; return k; }
function titolo(x) { return String(x || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()); }
// Come mostrare alcuni nomi del planning (chiave = nome come lo legge il lettore, senza spazi né punti)
const NOMI_VISTA = { PAOLAL: 'Paola L.' };
function conIniziale(x) { const t = String(x || '').trim(), u = t.toUpperCase().replace(/[\s.]/g, ''); return NOMI_VISTA[u] || titolo(t); }
function nomeBello(k) { return conIniziale(dispName(k)); }
function weekByDa(da) { return DB.settimane.find(w => w.da === da) || null; }

function dayBadges(c, g) {
  let h = '';
  c.tags.forEach(t => { h += `<span class="tag ${t.label === 'GMN' ? 'gmn' : /Form/.test(t.label) ? 'form' : ''}">${esc(t.label)} ${fm(t.da)}–${fm(t.a)}</span>`; });
  if (c.stato === 'turno' && c.nota) h += `<span class="tag">${esc(c.nota)}</span>`;
  if (c.corretto) h += `<span class="tag warn">corretto</span>`;
  if (g && g.appunti) h += `<span class="tag">✎ appunto</span>`;
  return h;
}
function orarioHtml(c) {
  if (c.stato === 'turno') return `<div class="orario">${fm(c.inizio)} – ${fm(c.fine)}</div>`;
  if (c.stato === 'illeggibile') return `<div class="orario bad">Non leggibile</div>`;
  return `<div class="orario off">${esc(T.statoLabel(c))}</div>`;
}

// ---------- Navigazione ----------
let TAB = 'home';
const STACK = [];
function go(tab) {
  if (tab !== 'home' && TAB === 'home') navPush();
  TAB = tab; STACK.length = 0;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  render();
}
function navPush() { try { history.pushState({ f: 1 }, ''); } catch (e) { } }
function push(page) { navPush(); STACK.push(page); render(); window.scrollTo(0, 0); }
function back() { if (!document.getElementById('sheet').classList.contains('hidden')) { closeSheet(); return true; } if (STACK.length) { STACK.pop(); render(); return true; } if (TAB !== 'home') { go('home'); return true; } return false; }
window.addEventListener('popstate', () => { if (!back()) { try { history.back(); } catch (e) { } } });
function render() {
  const view = document.getElementById('view');
  const gated = !LOCAL && !USER;
  document.body.classList.toggle('gated', gated);
  document.getElementById('logoutBtn').classList.toggle('hidden', LOCAL || !USER);
  if (gated) { document.getElementById('backBtn').classList.add('hidden'); setTitle('Turni'); view.innerHTML = renderGate(); return; }
  if (!LOCAL && !USER.emailVerified) { document.getElementById('backBtn').classList.add('hidden'); setTitle('Turni'); view.innerHTML = renderVerify(); return; }
  if (!LOCAL && ACCESSO !== 'ok') { document.getElementById('backBtn').classList.add('hidden'); setTitle('Turni'); view.innerHTML = ACCESSO === 'negato' ? `<div class="login"><h2>Accesso non abilitato</h2><p class="muted">L'account <b>${esc(USER.email || '')}</b> non è ancora abilitato a usare l'app. Chiedi all'amministratore di aggiungerlo, poi riprova.</p><p class="muted" style="font-size:12px">Dettaglio: ${esc(ACC_DBG.join(' · '))} · email verificata: ${USER.emailVerified ? 'sì' : 'no'} · versione ${esc(VERSIONE)}</p><button class="btn block" onclick="checkAccess()">Riprova</button><button class="btn sec block" style="margin-top:8px" onclick="FB.signOut(fbAuth)">Esci</button></div>` : '<div class="empty"><span class="spinner"></span>Verifico l\'accesso…</div>'; return; }
  const top = STACK[STACK.length - 1];
  document.getElementById('logoutBtn').classList.toggle('hidden', LOCAL || !USER);
  document.getElementById('backBtn').classList.toggle('hidden', !top);
  document.getElementById('topAction').innerHTML = '';
  const ban = READONLY ? `<div class="card viewing"><div>Stai consultando i turni di <b>${esc(VIEW.label)}</b> · sola lettura</div><button class="btn sec" onclick="exitView()">Torna ai miei</button></div>` : '';
  if (top) { setTitle(top.title()); view.innerHTML = ban + top.render(); top.after && top.after(); }
  else { const P = TABS[TAB]; setTitle('Turni'); view.innerHTML = ban + P.render(); P.after && P.after(); }
}
function setTitle(t) { const el = document.getElementById('title'), main = t === 'Turni'; el.textContent = main ? 'TURNI' : t; el.classList.toggle('long', !main); }
function rerender() { const y = window.scrollY; render(); window.scrollTo(0, y); }

// ---------- SETTIMANA ----------
const TABS = {};
let curMon = null;
TABS.home = {
  title: 'Turni',
  render() {
    if (!DB.settimane.length) return renderEmpty();
    if (!ME() && !COME_ADMIN()) return renderChiSei();
    const t = today(), idx = dayIndex();
    if (!curMon) curMon = mondayOf(t);
    let h = whoamiHtml();
    // oggi / prossimo turno
    if (ME() && curMon === mondayOf(t)) {
      const o = idx[t], dom = idx[T.addDays(t, 1)];
      const box = (lbl, x, d) => { if (!x) return `<div><div class="muted">${lbl} · ${dShort(d)}</div><div class="orario off none">Nessun turno caricato</div></div>`; const c = T.calcDay(x.g); return `<div onclick="openDay('${d}')"><div class="muted">${lbl} · ${dShort(d)}</div>${orarioHtml(c)}</div>`; };
      h += `<div class="card hero-day grid2">${box('Oggi', o, t)}${box('Domani', dom, T.addDays(t, 1))}</div>`;
    }
    const daVer = Object.values(idx).filter(x => x.g.data >= t && T.calcDay(x.g).stato === 'illeggibile').map(x => x.g.data).sort();
    if (daVer.length) h += `<div class="card alert"><b>⚠ ${daVer.length === 1 ? '1 giorno da verificare' : daVer.length + ' giorni da verificare'}</b><div>L'app non è riuscita a leggere con certezza: ${daVer.map(d => `<a onclick="openDay('${d}')">${GG3[wdOf(d)]} ${dShort(d)}</a>`).join(', ')}. Controlla il planning originale e inserisci l'orario a mano.</div></div>`;
    const w = weekByDa(curMon), kw = w ? w.kw : T.isoWeek(curMon);
    h += `<div class="wnav"><button onclick="moveWeek(-1)" aria-label="Settimana precedente">‹</button><div class="lbl">Settimana ${kw}<span class="muted">${dShort(curMon)} – ${dShort(T.addDays(curMon, 6))}</span></div><button onclick="moveWeek(1)" aria-label="Settimana successiva">›</button></div>`;
    if (!w) {
      h += `<div class="card muted">Nessun planning per questa settimana. ${mondayOf(t) <= curMon ? 'Quando arriva, caricalo da <b>Importa</b>.' : ''}</div>`;
      return h;
    }
    if (!ME()) vista = 'tutti';
    if (ME()) h += `<div class="chips"><button class="chip ${vista === 'mie' ? 'on' : ''}" onclick="vista='mie';rerender()">${READONLY ? 'Turni di ' + esc(VIEW.label) : 'Personale'}</button><button class="chip ${vista === 'tutti' ? 'on' : ''}" onclick="vista='tutti';rerender()">Colleghi</button></div>`;
    h += `<button class="btn orig block" onclick="openAllegato('${w.id}')">📄 Vedi la foto originale del planning</button>`;
    if (vista === 'tutti') return h + renderTutti(w, t);
    const mine = mineOf(w);
    if (!mine) return h + `<div class="card notebox">In questo planning non trovo <b>${esc(nomeBello(ME()))}</b>. Forse nella foto il nome è scritto in modo diverso: guarda il planning originale e avvisa l'admin.</div><button class="btn sec block" onclick="openAllegato('${w.id}')">Vedi il planning originale</button>`;
    let tot = 0, corr = false;
    h += `<div class="list">` + mine.map((g, i) => {
      const c = T.calcDay(g); if (c.corretto) corr = true; else if (c.stato === 'turno') tot += c.ore;
      return `<div class="day ${g.data === t ? 'today' : ''}" onclick="openDay('${g.data}')"><div class="dd"><div class="wd">${GG3[i]}</div><div class="n">${pd(g.data).d}</div></div>
        <div class="main">${orarioHtml(c)}<div class="s">${dayBadges(c, g)}</div></div>${c.stato === 'turno' && !c.corretto ? `<div class="h">${oreFmt(c.ore)}</div>` : ''}<div class="muted">›</div></div>`;
    }).join('') + `</div>`;
    const ill = mine.filter(g => T.calcDay(g).stato === 'illeggibile').length;
    if (ill) h += `<div class="card notebox">${ill === 1 ? 'Un giorno non è leggibile' : ill + ' giorni non sono leggibili'} con certezza. Controlla l'originale e correggi a mano toccando il giorno.</div>`;
    h += `<div class="card"><div class="grid2"><div><div class="l">Ore della settimana</div><div class="v">${oreFmt(tot)}${corr ? ' <span class="muted">+ giorni corretti</span>' : ''}</div></div><div><div class="l">Caricata il</div><div class="v" style="font-size:14px">${w.importataIl ? new Date(w.importataIl).toLocaleDateString('it-IT') : '–'}${w.fonte ? ' · ' + esc(w.fonte) : ''}</div></div></div>
      <button class="btn sec block" style="margin-top:12px" onclick="openAllegato('${w.id}')">Vedi il planning originale</button></div>`;
    return h;
  },
};
let vista = 'mie';
// Chi sei: nome nel planning e account, sempre visibili in cima alla settimana
function whoamiHtml() {
  if (READONLY) return '';
  const n = ME() ? nomeBello(ME()) : 'Admin', em = !LOCAL && USER ? USER.email || '' : '';
  return `<div class="whoami"><div class="av">${esc(n.charAt(0))}</div><div class="main"><div class="t">${!LOCAL && isAdmin() ? 'Vedi come' : 'Sei'} <b>${esc(n)}</b></div>${em ? `<div class="s">${esc(em)}${!LOCAL && isAdmin() ? ' · admin' : ''}</div>` : ''}</div></div>`;
}
// Tutte le colleghe: per ogni giorno una barra oraria (7–23) per persona, come nel planning (sola lettura)
const G0 = 7 * 60, G1 = 23 * 60;
function ganttAxis() {
  let x = '';
  for (let h = 7; h <= 23; h += 2) x += `<span style="left:${((h * 60 - G0) / (G1 - G0) * 100).toFixed(2)}%">${h}</span>`;
  return `<div class="g-row g-axis"><div class="g-name"></div><div class="g-track">${x}</div></div>`;
}
function renderTutti(w, t) {
  const me = myKey(w), pct = m => ((Math.min(Math.max(m, G0), G1) - G0) / (G1 - G0) * 100).toFixed(2);
  const ord = me ? [me].concat(w.ordine.filter(n => n !== me)) : w.ordine;
  return `<div class="muted" style="margin:0 2px 10px">Le barre mostrano l'orario di ognuna dalle 7 alle 23. Tocca una riga per i dettagli.</div>` + w.persone[w.ordine[0]].map((_, i) => {
    const data = T.addDays(w.da, i);
    const rows = ord.map(n => ({ n, c: T.calcDay(w.persone[n][i]) }));
    const rank = r => r.c.stato === 'turno' ? 0 : r.c.stato === 'illeggibile' ? 1 : 2;
    const sorted = rows.filter(r => r.n === me).concat(rows.filter(r => r.n !== me).sort((a, b) => rank(a) - rank(b) || (a.c.inizio || 0) - (b.c.inizio || 0)));
    const nLav = rows.filter(r => r.c.stato === 'turno').length;
    const line = r => {
      let tr;
      if (r.c.stato === 'turno') {
        const l = +pct(r.c.inizio), wd = +pct(r.c.fine) - l, txt = `${fm(r.c.inizio)}–${fm(r.c.fine)}`;
        // l'orario sta dentro la barra se c'è spazio, altrimenti accanto dal lato più libero
        const pos = r.c.fine - r.c.inizio >= 300 ? `class="g-lbl in" style="left:${l}%;width:${wd.toFixed(2)}%"` : l > 100 - l - wd ? `class="g-lbl" style="right:${(100 - l + 1).toFixed(2)}%"` : `class="g-lbl" style="left:${(l + wd + 1).toFixed(2)}%"`;
        tr = `<div class="g-bar" style="left:${l}%;width:${wd.toFixed(2)}%"></div><span ${pos}>${txt}</span>`;
      }
      else if (r.c.stato === 'illeggibile') tr = `<div class="g-ill">Non leggibile</div>`;
      else tr = `<div class="g-off">${esc(r.c.stato === 'vuoto' ? '–' : T.statoLabel(r.c))}</div>`;
      return `<div class="g-row ${r.n === me ? 'me' : ''}" onclick="openOther('${w.id}','${esc(r.n)}',${i})"><div class="g-name">${esc(nomeW(w, r.n))}</div><div class="g-track">${tr}</div></div>`;
    };
    return `<div class="list gantt ${data === t ? 'is-today' : ''}"><div class="yh">${GG[i]} ${dShort(data)}${data === t ? ' · oggi' : ''}<span class="cnt">${nLav} al lavoro</span></div>${ganttAxis()}${sorted.map(line).join('')}</div>`;
  }).join('') + `<button class="btn sec block" onclick="openAllegato('${w.id}')">Vedi il planning originale</button>`;
}
function nomeW(w, k) { return conIniziale((w.nomi && w.nomi[k]) || k); }
function openOther(wid, n, i) {
  const w = DB.settimane.find(x => x.id === wid), g = w.persone[n][i];
  if (canEdit(n)) return openDay(g.data, wid, n);
  const c = T.calcDay(g);
  openSheet(`<h3>${esc(nomeW(w, n))} · ${dLong(g.data)}</h3><div class="card" style="background:var(--bg)">${orarioHtml(c)}<div class="s">${dayBadges(c, null)}</div>${c.stato === 'illeggibile' ? `<div class="muted bad" style="margin-top:6px">${esc(c.motivo || '')}</div>` : ''}${slotsHtml(g)}</div>
    <p class="muted">${READONLY ? 'Consultazione in sola lettura.' : 'I turni dei colleghi si possono solo consultare.'}</p>${g.appunti ? `<div class="notebox">✎ ${esc(g.appunti)}</div>` : ''}${(g.corr && g.corr.il) ? `<p class="muted">Orario corretto a mano.</p>` : ''}<button class="btn block" onclick="closeSheet()">Chiudi</button>`);
}
function nomiScelta() {
  // In locale: tutti i nomi del planning. Online (admin): solo le persone abilitate in "Chi può accedere".
  if (LOCAL) return allNames();
  const s = new Set(); (PROFILI || []).forEach(p => p.nome && s.add(p.nome)); return [...s].sort();
}
function sceltaHtml() {
  const ns = nomiScelta(), cur = ME();
  const adm = '';
  return `<div class="list">${adm}${ns.map(n => `<div class="item" onclick="setMe('${esc(n)}')"><div class="main"><div class="t">${esc(nomeBello(n))}</div></div>${n === cur ? '<b>✓</b>' : '<div class="muted">›</div>'}</div>`).join('')}</div>`;
}
function renderChiSei() {
  if (!LOCAL && !isAdmin()) return `<div class="card"><h2>Ciao!</h2><p class="muted">Il tuo account non è ancora associato a un nome del planning. Chiedi all'admin di associarlo: poi qui vedrai i tuoi turni.</p></div>`;
  return `<div class="card"><h2>Chi sei?</h2><p class="muted">${LOCAL ? 'Scegli il nome da mettere in evidenza, come è scritto nel planning.' : 'Sei admin: scegli chi impersonare, vedrai l\'app come la vede lei. Qui compaiono solo le persone abilitate in Backup → Chi può accedere.'}</p>${nomiScelta().length ? sceltaHtml() : `<p class="muted">${LOCAL || PROFILI ? 'Nessuna persona abilitata.' : '<span class="spinner"></span>Carico le persone abilitate…'}</p>${LOCAL ? '' : '<button class="btn block" onclick="go(\'altro\')">Vai a Chi può accedere</button>'}`}</div>`;
}
function setMe(n) { if (!n) return; DB.profilo.nome = n; delete DB.profilo.comeAdmin; saveLocal(); closeSheet(); toast(isAdmin() && !LOCAL ? 'Ora vedi l\'app come ' + nomeBello(n) : 'Ciao ' + nomeBello(n) + '!'); go('home'); }
async function chooseMe() {
  if (!LOCAL && !isAdmin()) return;
  if (!LOCAL) await fetchProfili();
  if (LOCAL && !nomiScelta().length) return toast('Prima importa un planning');
  openSheet(`<h3>${LOCAL ? 'Chi sei?' : 'Chi vuoi impersonare?'}</h3><p class="muted">${LOCAL ? 'Il nome come è scritto nel planning.' : 'Vedrai l\'app come la vede lei. Solo le persone abilitate.'}</p>${nomiScelta().length ? sceltaHtml() : `<div class="card notebox">Non hai ancora abilitato nessuno. Vai in <b>Backup → Chi può accedere</b>, scrivi l'email e il nome (es. Serena) e premi Abilita: poi la persona compare qui.</div><button class="btn block" style="margin-bottom:8px" onclick="closeSheet();go('altro')">Vai a Chi può accedere</button>`}
    <button class="btn sec block" onclick="closeSheet()">Annulla</button>`);
}
// Admin: chi può accedere = profili/{email} con il nome nel planning (scrivibili solo dall'admin, regole Firestore)
let PROFILI = null;
async function fetchProfili() {
  if (LOCAL || !USER || !isAdmin()) return;
  try { const r = await FB.getDocs(FB.collection(fbDb, 'profili')); const L = []; r.forEach(d => L.push({ email: d.id, nome: d.data().nome || '' })); L.sort((a, b) => a.email < b.email ? -1 : 1); PROFILI = L; }
  catch (e) { }
}
async function loadAccessi() {
  const box = document.getElementById('accessiBox'); if (!box || LOCAL || !USER || !isAdmin()) return;
  await fetchProfili(); if (!PROFILI) return;
  paintAccessi();
}
function paintAccessi() {
  const box = document.getElementById('accessiBox'); if (!box || !PROFILI) return;
  const ns = allNames();
  box.innerHTML = `<div class="card"><h2>Chi può accedere <span class="sub">· admin</span></h2><div class="muted" style="margin-bottom:8px">Solo queste email possono entrare. Ognuna è associata al suo nome nel planning e può correggere solo i propri turni.</div>
    ${PROFILI.length ? `<div class="list">${PROFILI.map((p, i) => `<div class="item"><div class="main"><div class="t">${esc(p.email)}</div><div class="s">${p.nome ? esc(nomeBello(p.nome)) : '<span class="neg">nessun nome</span>'}</div></div><button class="icon-btn" style="color:var(--neg);font-size:18px" onclick="delAccesso(${i})" aria-label="Togli">✕</button></div>`).join('')}</div>` : '<p class="muted">Nessuna email abilitata.</p>'}
    <label class="f">Email<input id="newEmail" type="email" placeholder="email da abilitare"></label>
    <label class="f">Nome nel planning<input id="newNome" list="nomiList" placeholder="es. SERENA"><datalist id="nomiList">${ns.map(n => `<option value="${esc(n)}">`).join('')}</datalist></label>
    <button class="btn block" onclick="addAccesso()">Abilita</button></div>`;
}
async function addAccesso() {
  const e = document.getElementById('newEmail').value.trim().toLowerCase(), n = T.nameKey(document.getElementById('newNome').value);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return toast('Email non valida');
  if (!n) return toast('Scrivi il nome come nel planning');
  try { await FB.setDoc(FB.doc(fbDb, 'profili', e), { nome: n, il: new Date().toISOString() }); toast(e + ' abilitata come ' + nomeBello(n)); loadAccessi(); }
  catch (x) { toast('Non salvato: ' + (x.code || x.message)); }
}
function delAccesso(i) {
  const p = PROFILI[i];
  openSheet(`<h3>Togliere l'accesso?</h3><p>${esc(p.email)} non potrà più entrare. I turni restano.</p><div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn danger" id="daOk">Togli</button></div>`);
  document.getElementById('daOk').onclick = async () => { closeSheet(); try { await FB.deleteDoc(FB.doc(fbDb, 'profili', p.email)); toast('Accesso tolto'); loadAccessi(); } catch (x) { toast('Non riuscito: ' + (x.code || x.message)); } };
}
function exitView() { }
function renderEmpty() {
  return `<div class="card"><h2>Benvenuto!</h2><p>Qui trovi i tuoi turni settimana per settimana.</p>
    <p class="muted">Per iniziare carica il planning: PDF, foto, screenshot o file Excel.</p>
    <button class="btn block" onclick="go('importa')">Importa file turni</button></div>`;
}
function moveWeek(n) { curMon = T.addDays(curMon || mondayOf(today()), 7 * n); rerender(); }

// ---------- MESE ----------
let curMonth = null;
TABS.mese = {
  title: 'Mese',
  render() {
    if (DB.settimane.length && !ME()) return false ? `<div class="card muted">Sei entrato come <b>Admin</b>: il mese mostra i turni di una persona. Scegline una da <b>Chi sei</b> (in Backup), oppure guarda tutte le colleghe nella settimana.</div>` : renderChiSei();
    const t = today(); if (!curMonth) curMonth = t.slice(0, 7);
    const [y, m] = curMonth.split('-').map(Number), idx = dayIndex();
    const first = curMonth + '-01', start = mondayOf(first);
    let h = `<div class="wnav"><button onclick="moveMonth(-1)">‹</button><div class="lbl">${MESI[m - 1]} ${y}</div><button onclick="moveMonth(1)">›</button></div>`;
    h += `<div class="cal">` + GG3.map(g => `<div class="wh">${g}</div>`).join('');
    let d = start, tot = 0, nT = 0, nR = 0, ill = 0;
    for (let k = 0; k < 42; k++) {
      const inM = d.slice(0, 7) === curMonth; if (k >= 35 && !inM && wdOf(d) === 0) break;
      const x = idx[d]; let cls = 'vuoto', txt = '';
      if (x) {
        const c = T.calcDay(x.g); cls = c.stato;
        if (c.stato === 'turno') { txt = `<div class="o">${fm(c.inizio)}<br>${fm(c.fine)}</div>`; if (inM) { nT++; if (!c.corretto) tot += c.ore; } }
        else if (c.stato === 'illeggibile') { txt = '<div class="o bad">?</div>'; if (inM) ill++; }
        else { txt = `<div class="o muted">${esc(c.stato === 'altro' ? c.nota : T.statoLabel(c))}</div>`; if (inM && c.stato === 'riposo') nR++; }
        if (x.g.appunti) txt += '<div class="muted">✎</div>';
      }
      h += `<div class="c ${cls} ${inM ? '' : 'out'} ${d === t ? 'today' : ''}" ${x ? `onclick="openDay('${d}')"` : ''}><div class="n">${pd(d).d}</div>${txt}</div>`;
      d = T.addDays(d, 1);
    }
    h += `</div><div class="card" style="margin-top:12px"><div class="grid2"><div><div class="l">Giorni di lavoro</div><div class="v">${nT}</div></div><div><div class="l">Ore (dal planning)</div><div class="v">${oreFmt(tot)}</div></div><div><div class="l">Riposi</div><div class="v">${nR}</div></div>${ill ? `<div><div class="l">Non leggibili</div><div class="v bad">${ill}</div></div>` : ''}</div></div>`;
    return h;
  },
};
function moveMonth(n) { const [y, m] = curMonth.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); curMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); rerender(); }

// ---------- Giorno: dettaglio, correzione, appunti ----------
// Giorno in modifica: settimana, persona e indice (le proprie righe, o di chiunque per l'admin)
let EDIT = null;
function editRef() { const w = EDIT && DB.settimane.find(x => x.id === EDIT.wid); const g = w && w.persone[EDIT.key] && w.persone[EDIT.key][EDIT.i]; return g ? { w, g, key: EDIT.key, i: EDIT.i } : null; }
function openDay(data, wid, key) {
  let x;
  if (wid && key) { const w = DB.settimane.find(y => y.id === wid), i = w ? w.persone[key].findIndex(g => g.data === data) : -1; if (i < 0) return; x = { w, g: w.persone[key][i], i }; }
  else { x = dayIndex()[data]; if (!x) return; key = myKey(x.w); }
  if (!canEdit(key)) return openOther(x.w.id, key, x.i);
  EDIT = { wid: x.w.id, key, i: x.i };
  const g = x.g, c = T.calcDay(g), f = T.calcFile(g);
  const corr = g.corr || { stato: f.stato === 'turno' || f.stato === 'illeggibile' ? 'turno' : f.stato, entrata: f.inizio !== null ? hhmm(f.inizio) : '', uscita: f.fine !== null ? hhmm(f.fine) : '', nota: '' };
  const fileTxt = f.stato === 'turno' ? `${fm(f.inizio)} – ${fm(f.fine)} · ${oreFmt(f.ore)}` : f.stato === 'illeggibile' ? 'Non leggibile' : T.statoLabel(f);
  openSheet(`<h3>${key !== ME() ? esc(nomeW(x.w, key)) + ' · ' : ''}${dLong(data)}</h3>
    <div class="card" style="background:var(--bg)">${orarioHtml(c)}<div class="s">${dayBadges(c, null)}</div>
      <div class="muted" style="margin-top:6px">Dal planning: <b>${esc(fileTxt)}</b></div>${f.stato === 'illeggibile' && !g.corr ? `<div class="alert" style="margin-top:8px"><b>⚠ Orario non sicuro, non usarlo senza controllare.</b><br>Motivo: ${esc(f.motivo || '')}.<br>Apri il planning originale qui sotto e scrivi entrata e uscita.</div>` : ''}
      ${slotsHtml(g)}</div>
    <div class="f-l">Correggi l'orario</div>
    <div class="seg" id="cSeg">${[['turno', 'Turno'], ['riposo', 'Riposo'], ['ferie', 'Ferie'], ['altro', 'Altro']].map(([k, l]) => `<button data-k="${k}" class="${corr.stato === k ? 'on' : ''}" onclick="setCorrStato('${k}')">${l}</button>`).join('')}</div>
    <div id="cTurno" class="grid2 ${corr.stato === 'turno' ? '' : 'hidden'}"><label class="f">Entrata<input type="time" id="cE" value="${esc(corr.entrata)}"></label><label class="f">Uscita<input type="time" id="cU" value="${esc(corr.uscita)}"></label></div>
    <label class="f ${corr.stato === 'altro' ? '' : 'hidden'}" id="cAltro">Cosa (es. malattia, permesso)<input id="cN" value="${esc(corr.nota || '')}"></label>
    <label class="f">Appunti<textarea id="cApp" placeholder="es. cambio turno con Lara">${esc(g.appunti || '')}</textarea></label>
    <div class="row-btns">${g.corr ? `<button class="btn danger" onclick="resetCorr('${data}')">Togli correzione</button>` : ''}<button class="btn sec" onclick="closeSheet()">Chiudi</button><button class="btn" onclick="saveDay('${data}')">Salva</button></div>
    <button class="btn sec block" style="margin-top:10px" onclick="closeSheet();openAllegato('${x.w.id}')">Vedi il planning originale</button>`);
  window._corrStato = corr.stato;
}
function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
function slotsHtml(g) {
  if (!g.slots.some(v => v)) return g.nota ? `<div class="muted" style="margin-top:6px">Nel planning: "${esc(g.nota)}"</div>` : '';
  let h = '<div class="slots">';
  for (let k = 0; k < 16; k++) h += `<div class="sl">${7 + k}</div>`;
  for (let k = 0; k < 16; k++) { const v = +g.slots[k] || 0, L = g.tag[7 + k]; h += `<button disabled class="${v >= 1 ? 'v1' : v > 0 ? 'v05' : ''} ${L === 'GMN' ? 'gmn' : L ? 'form' : ''}">${v ? String(v).replace('.', ',') : ''}</button>`; }
  return h + `</div><div class="muted">Le caselle come nel planning (dalle 7 alle 23). Mezza casella = mezz'ora.${g.nota ? ' Nota: "' + esc(g.nota) + '"' : ''}</div>`;
}
function setCorrStato(k) {
  window._corrStato = k;
  document.querySelectorAll('#cSeg button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  document.getElementById('cTurno').classList.toggle('hidden', k !== 'turno');
  document.getElementById('cAltro').classList.toggle('hidden', k !== 'altro');
}
async function persistCorr(x) {
  if (LOCAL) { saveDB(); return true; }
  try { await saveCorrCloud(x.w, x.key); saveLocal(); return true; } catch (e) { toast('Non salvato: ' + (e.code === 'permission-denied' ? 'puoi correggere solo i tuoi turni' : (e.code || e.message))); return false; }
}
async function saveDay(data) {
  const x = editRef(); if (!x) return; const g = x.g, f = T.calcFile(g);
  const st = window._corrStato, e = document.getElementById('cE').value, u = document.getElementById('cU').value, n = document.getElementById('cN').value.trim();
  if (st === 'turno' && (!e || !u)) return toast('Inserisci entrata e uscita');
  if (st === 'turno' && T.hm(u) <= T.hm(e)) return toast("L'uscita deve essere dopo l'entrata");
  const same = st === f.stato && (st !== 'turno' || (T.hm(e) === f.inizio && T.hm(u) === f.fine)) && (st !== 'altro' || n === f.nota);
  g.corr = same ? undefined : { stato: st, entrata: e, uscita: u, nota: n, il: new Date().toISOString() };
  if (!g.corr) delete g.corr;
  g.appunti = document.getElementById('cApp').value.trim();
  closeSheet(); if (await persistCorr(x)) toast('Salvato'); rerender();
}
async function resetCorr(data) { const x = editRef(); if (!x) return; delete x.g.corr; closeSheet(); if (await persistCorr(x)) toast('Correzione tolta'); rerender(); }

// ---------- Allegato originale ----------
async function openAllegato(id) {
  const w = DB.settimane.find(x => x.id === id); if (!w) return;
  push({
    title: () => 'Planning KW ' + w.kw,
    render: () => `<div class="muted" style="margin-bottom:8px">${dShort(w.da)} – ${dShort(w.a)} ${w.allegato ? '· ' + esc(w.allegato.nome || '') : ''}</div><div id="allBox"><div class="empty"><span class="spinner"></span>Carico l'allegato…</div></div>`,
    after: async () => {
      const box = document.getElementById('allBox');
      if (!w.allegato) { box.innerHTML = '<div class="card muted">Per questa settimana non c\'è un allegato salvato.</div>'; return; }
      let r = null; try { r = await getAllegato(w.id); } catch (e) { }
      if (!document.getElementById('allBox')) return;
      if (!r || !r.data) { box.innerHTML = `<div class="card muted">L'allegato non è disponibile su questo dispositivo${LOCAL ? '' : ' né online'}.</div>`; return; }
      if (/^image\//.test(r.mime)) box.innerHTML = `<div class="card muted" style="padding:8px 12px">Tocca l'immagine per ingrandirla.</div><div class="zoom" style="overflow:auto;background:#fff;border-radius:10px"><img src="data:${r.mime};base64,${r.data}" style="width:100%;display:block" onclick="this.style.width=this.style.width==='100%'?'260%':'100%'"></div>`;
      else if (r.mime === 'application/pdf') { const url = URL.createObjectURL(b64blob(r.data, r.mime)); box.innerHTML = `<a class="btn block" href="${url}" target="_blank">Apri il PDF</a><iframe src="${url}" style="width:100%;height:70vh;border:0;margin-top:10px;background:#fff;border-radius:10px"></iframe>`; }
      else {
        try { const wb = XLSX.read(r.data, { type: 'base64' }); box.innerHTML = wb.SheetNames.map(n => `<div class="card scroll-x"><h2>${esc(n)}</h2>${XLSX.utils.sheet_to_html(wb.Sheets[n], { header: '', footer: '' }).replace(/<table/, '<table class="t xl"')}</div>`).join(''); }
        catch (e) { box.innerHTML = '<div class="card muted">Impossibile mostrare il file.</div>'; }
      }
    },
  });
}
function b64blob(b64, mime) { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: mime }); }

// ---------- IMPORTA ----------
TABS.importa = {
  title: 'Importa',
  render() {
    if (READONLY) return `<div class="card muted">In consultazione non si possono importare planning.</div>`;
    const ws = [...DB.settimane].reverse();
    return `<div class="card"><h2>Importa file turni</h2><div class="muted" style="margin-bottom:12px">Scegli il planning ricevuto: <b>PDF, foto o screenshot</b> (anche più di uno, una settimana per foto) oppure <b>file Excel</b>. L'app legge i turni di tutti e prima di salvare ti mostra cosa ha letto.</div>
      <button class="btn block" onclick="pickFiles()">Importa file turni</button>
</div>
      <div class="card muted"><b>Come legge le foto.</b> L'app legge la foto direttamente sul telefono, senza mandarla a nessun servizio: trova la griglia, guarda casella per casella se c'è 1.0 o 0.5 e legge nomi e settimana. Un giorno viene accettato solo se ogni casella è riconosciuta con sicurezza e il totale ORE della riga torna. Altrimenti il giorno risulta <b class="bad">Non leggibile</b> e va controllato sull'originale (che resta sempre consultabile).</div>
      ${ws.length ? `<div class="list"><div class="yh">Settimane caricate</div>${ws.map(w => `<div class="item"><div class="main" onclick="curMon='${w.da}';go('home')"><div class="t">KW ${w.kw} · ${dShort(w.da)} – ${dShort(w.a)}</div><div class="s">${esc(w.fonte || '')}${w.caricataDa ? ' · da ' + esc(w.caricataDa) : ''}${w.importataIl ? ' · caricata il ' + new Date(w.importataIl).toLocaleDateString('it-IT') : ''}</div></div><button class="btn sec" style="padding:7px 10px;font-size:13px" onclick="openAllegato('${w.id}')">📄 Foto</button>${LOCAL || isAdmin() ? `<button class="icon-btn" style="color:var(--text2);font-size:18px" onclick="delWeek('${w.id}')" aria-label="Elimina">🗑</button>` : ''}</div>`).join('')}</div>` : ''}`;
  },
};
function pickFiles() {
  const i = document.createElement('input'); i.type = 'file'; i.multiple = true;
  i.accept = 'image/*,.pdf,application/pdf,.xlsx,.xls,.xlsm,.ods,.csv';
  i.onchange = () => importFiles([...i.files]); i.click();
}
function delWeek(id) {
  const w = DB.settimane.find(x => x.id === id);
  openSheet(`<h3>Eliminare la settimana ${w.kw}?</h3><p>Vengono tolti turni, correzioni, appunti e allegato di questa settimana${LOCAL ? '' : ', per tutti'}.</p><div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn danger" id="dwOk">Elimina</button></div>`);
  document.getElementById('dwOk').onclick = async () => {
    closeSheet();
    if (!LOCAL) { try { await delWeekCloud(w); } catch (e) { return toast('Non eliminata: ' + (e.code === 'permission-denied' ? 'solo l\'admin può eliminare' : (e.code || e.message))); } }
    DB.settimane = DB.settimane.filter(x => x.id !== id); delAllegato(id); saveDB(); rerender(); toast('Settimana eliminata');
  };
}
function readB64(file) { return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => ko(r.error); r.readAsDataURL(file); }); }
function isExcel(f) { return /\.(xlsx|xls|xlsm|ods|csv)$/i.test(f.name) || /spreadsheet|excel|csv/.test(f.type); }
function isPdf(f) { return f.type === 'application/pdf' || /\.pdf$/i.test(f.name); }
// Immagine ricompressa per l'archivio (sta in un documento online da 1 MB)
async function shrinkImage(file, maxSide, q) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
    const k = Math.min(1, maxSide / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  } finally { URL.revokeObjectURL(url); }
}
let IMP = null; // importazione in corso: [{nome, mime, data, settimane, errore, avvisi}]
async function importFiles(files) {
  if (!files.length) return;
  IMP = files.map(f => ({ nome: f.name, file: f, stato: 'attesa' }));
  showImport();
  for (const it of IMP) await processItem(it);
}
async function retryItem(k) { const it = IMP && IMP[k]; if (!it) return; it.errore = null; it.msg = null; await processItem(it); }
async function processItem(it) {
  {
    it.stato = 'lettura'; showImport();
    try {
      const f = it.file;
      if (isExcel(f)) {
        it.mime = 'xlsx'; it.data = await readB64(f);
        const wb = XLSX.read(it.data, { type: 'base64', cellDates: true, cellStyles: true });
        it.settimane = T.parseWorkbook(wb, XLSX);
        it.settimane.forEach(w => { w.fonte = 'Excel'; T.verify(w, null); });
        if (!it.settimane.length) throw new Error('Non trovo il planning (intestazioni orarie e nomi) nel file');
      } else if (isPdf(f)) {
        LETTURA_STATUS = msg => { it.msg = msg; showImport(); };
        LETTURA_STATUS('Apro il PDF…');
        const pg = await pdfPagina(f);
        it.mime = 'image/jpeg'; it.data = pg.jpeg; // nell'archivio va l'immagine della pagina (il PDF può superare 1 MB)
        let w;
        if (pg.diretto && !pg.diretto.errore) w = T.verify(T.weekFromAI(pg.diretto), null); // PDF da Excel: numeri letti direttamente
        else { LETTURA_STATUS('Il PDF non contiene il testo delle celle: lo leggo come una foto…'); w = await readImageData(pg.img); }
        LETTURA_STATUS = null;
        w.fonte = 'PDF';
        it.settimane = [w];
      } else if (/^image\//.test(f.type)) {
        const raw = await readB64(f), mime = f.type || 'image/jpeg';
        it.mime = 'image/jpeg';
        it.data = await shrinkImage(f, 2200, 0.85);
        if (it.data.length > MAX_CLOUD) it.data = await shrinkImage(f, 1700, 0.75);
        LETTURA_STATUS = msg => { it.msg = msg; showImport(); };
        const w = await readLocal(raw, mime);
        LETTURA_STATUS = null;
        w.fonte = 'Foto';
        it.settimane = [w];
      } else throw new Error('Formato non supportato');
      it.stato = 'ok';
    } catch (e) { LETTURA_STATUS = null; it.stato = 'errore'; it.errore = e.message || String(e); console.error(e, e.cause); }
    showImport();
  }
}
function nCorr(w) { return w.ordine.reduce((a, n) => a + w.persone[n].filter(g => g.corr).length, 0); }
function showImport() {
  let h = `<h3>Importa file turni</h3>`;
  IMP.forEach((it, k) => {
    h += `<div class="prev-week"><div class="hd"><span class="grow">${esc(it.nome)}</span>${it.stato === 'lettura' ? '<span class="spinner"></span>' : it.stato === 'attesa' ? '<span class="muted">in coda</span>' : it.stato === 'errore' ? '<span class="bad">errore</span>' : ''}</div>`;
    if (it.stato === 'lettura') h += `<div class="muted" style="padding:8px 12px">${esc(it.msg || 'Lettura in corso…')}</div>`;
    if (it.stato === 'errore') h += `<div class="bad" style="padding:8px 12px">${esc(it.errore)}</div><div style="padding:0 12px 10px"><button class="btn sec" onclick="retryItem(${k})">Riprova</button></div>`;
    (it.settimane || []).forEach(w => {
      const ex = weekByDa(w.da), me = ME() && w.persone[ME()] ? ME() : null, mine = me ? w.persone[me] : [];
      const ill = mine.filter(g => g.illeggibile).length, nAll = w.ordine.length, illAll = w.ordine.reduce((a, n) => a + w.persone[n].filter(g => g.illeggibile).length, 0);
      if (ex) h += `<div class="alert" style="margin:8px 12px"><b>⚠ Attenzione: esiste già un file caricato per questa settimana</b><br>${ex.caricataDa ? 'Caricato da ' + esc(ex.caricataDa) : 'Caricato'}${ex.importataIl ? ' il ' + new Date(ex.importataIl).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}. Salvando lo sostituisci${LOCAL ? '' : ' per tutti'}. ${nCorr(ex) ? 'Le ' + nCorr(ex) + ' correzioni e gli appunti fatti a mano restano.' : 'Gli appunti restano.'}</div>`;
      h += `<div style="padding:6px 12px" class="muted">KW ${w.kw} · ${dShort(w.da)} – ${dShort(w.a)}<br>Letti ${nAll} nomi: ${w.ordine.map(n => esc(w.nomi[n] || n)).join(', ')}${illAll ? ` · <span class="bad">${illAll} giorni non leggibili in totale</span>` : ''}${w.mancanti ? `<br><span class="bad">Nomi trovati solo dalla seconda lettura: ${w.mancanti.map(esc).join(', ')}</span>` : ''}</div>`;
      if (ME() && !me) h += `<div class="notebox" style="margin:8px 12px">Non trovo <b>${esc(nomeBello(ME()))}</b> in questo planning. Dopo il salvataggio potrai indicare il tuo nome per questa settimana.</div>`;
      if (me) h += `<div class="yh" style="padding:6px 12px">${esc(w.nomi[me] || me)}</div>`;
      h += mine.map((g, i) => { const c = T.calcDay(g); return `<div class="day"><div class="dd"><div class="wd">${GG3[i]}</div><div class="n">${pd(g.data).d}</div></div><div class="main">${orarioHtml(c)}<div class="s">${c.stato === 'illeggibile' ? esc(c.motivo) : dayBadges(c, null)}</div></div>${c.stato === 'turno' ? `<div class="h">${oreFmt(c.ore)}</div>` : ''}</div>`; }).join('');
      if (ill) h += `<div class="notebox" style="margin:8px 12px">${ill === 1 ? 'Un giorno non leggibile: dopo il salvataggio controllalo' : ill + ' giorni non leggibili: dopo il salvataggio controllali'} sull'originale e ${ill === 1 ? 'correggilo' : 'correggili'} a mano.</div>`;
    });
    h += `</div>`;
  });
  const done = IMP.every(it => it.stato === 'ok' || it.stato === 'errore'), n = IMP.reduce((a, it) => a + (it.settimane ? it.settimane.length : 0), 0);
  h += `<div class="row-btns"><button class="btn sec" onclick="closeSheet();IMP=null">Annulla</button>${done && n ? `<button class="btn" onclick="confirmImport()">${IMP.some(it => it.settimane && it.settimane.some(w => weekByDa(w.da))) ? 'Sostituisci e salva' : 'Salva ' + (n === 1 ? 'la settimana' : n + ' settimane')}</button>` : ''}</div>`;
  openSheet(h);
}
async function confirmImport() {
  const now = new Date().toISOString(), msgs = [];
  for (const it of IMP) {
    for (const w of (it.settimane || [])) {
      const ex = weekByDa(w.da);
      w.id = LOCAL ? (ex ? ex.id : uid()) : w.da; w.importataIl = now;
      w.allegato = it.data ? { nome: it.nome, mime: it.mime } : null;
      w.ordine.forEach(n => w.persone[n].forEach((g, i) => { const o = ex && ex.persone[n] && ex.persone[n][i]; g.appunti = o ? o.appunti || '' : ''; if (o && o.corr) g.corr = o.corr; }));
      if (it.data) { const m = await saveAllegato(w.id, { mime: it.mime, nome: it.nome, data: it.data, savedAt: now }); if (m) msgs.push('Allegato ' + it.nome + ': ' + m); }
      if (!LOCAL) { try { await saveWeekCloud(w); } catch (e) { msgs.push('KW ' + w.kw + ' non salvata online: ' + (e.code || e.message)); continue; } }
      DB.settimane = DB.settimane.filter(x => x !== ex && x.da !== w.da);
      DB.settimane.push(w);
    }
  }
  DB.settimane.sort((a, b) => a.da < b.da ? -1 : 1);
  saveDB(); closeSheet();
  const last = IMP.flatMap(it => it.settimane || []).map(w => w.da).sort().pop(); IMP = null;
  curMon = mondayOf(today()) >= (last || '') ? mondayOf(today()) : last;
  if (msgs.length) openSheet(`<h3>Turni salvati</h3><p>${msgs.map(esc).join('<br>')}</p><button class="btn block" onclick="closeSheet()">Ok</button>`); else toast('Turni salvati');
  go('home');
}

// ---------- Lettura delle foto sul dispositivo (lettore locale, nessuna AI) ----------
let LETTURA_STATUS = null; // funzione per mostrare lo stato nell'anteprima
async function readLocal(b64, mime) {
  if (!window.LETTORE) throw new Error('Lettore delle foto non disponibile');
  LETTURA_STATUS && LETTURA_STATUS('Leggo la foto…');
  const blob = await (await fetch('data:' + mime + ';base64,' + b64)).blob();
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0);
  return readImageData(ctx.getImageData(0, 0, c.width, c.height));
}
async function readImageData(img) {
  await new Promise(r => setTimeout(r, 30)); // lascia aggiornare lo stato a schermo
  const noti = new Set(); if (ME()) noti.add(ME());
  (PROFILI || []).forEach(p => p.nome && noti.add(p.nome));
  DB.settimane.forEach(w => (w.ordine || []).forEach(n => noti.add((w.nomi && w.nomi[n]) || n)));
  const A = await LETTORE.leggi(img, { nomiNoti: [...noti] });
  if (!A || A.errore) throw new Error(A && A.errore ? A.errore : 'Foto non riconosciuta');
  const w = T.weekFromAI(A);
  return T.verify(w, null);
}

// PDF: la prima pagina diventa un'immagine larga come le foto su cui è tarato il lettore
let PDFJS = null;
async function pdfPagina(file) {
  if (!PDFJS) { PDFJS = await import('./lib/pdf.min.mjs'); PDFJS.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.mjs'; }
  const doc = await PDFJS.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 });
    // Se la pagina è una foto messa nel PDF, la ridisegno alla sua risoluzione originale (1 pixel = 1 pixel)
    const nat = await pdfScalaFoto(page);
    const scale = nat || PDF_LARGHEZZA / v1.width, vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    let diretto = null; // PDF esportato da Excel: testo e colori delle caselle letti direttamente, senza pixel
    try { const inp = await PDFTURNI.daPagina(page, PDFJS.OPS); if (inp.items.length > 50) diretto = PDFTURNI.leggi(inp); } catch (e) { console.error(e); }
    window._PDF_DIRETTO = diretto;
    return { img: ctx.getImageData(0, 0, c.width, c.height), jpeg: c.toDataURL('image/jpeg', 0.85).split(',')[1], pagine: doc.numPages, diretto };
  } finally { doc.destroy(); }
}
const PDF_LARGHEZZA = 1060;
async function pdfScalaFoto(page) {
  try {
    const ops = await page.getOperatorList(), O = PDFJS.OPS, v = page.getViewport({ scale: 1 });
    let m = [1, 0, 0, 1, 0, 0]; const st = [], mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    let best = null;
    ops.fnArray.forEach((fn, k) => {
      const a = ops.argsArray[k];
      if (fn === O.save) st.push(m); else if (fn === O.restore) m = st.pop() || [1, 0, 0, 1, 0, 0]; else if (fn === O.transform) m = mul(m, a);
      else if (fn === O.paintImageXObject || fn === O.paintJpegXObject) {
        const wPx = a[1], dispW = Math.hypot(m[0], m[1]);
        if (wPx && dispW > v.width * 0.6 && (!best || dispW > best.dispW)) best = { wPx, dispW };
      }
    });
    if (!best) return null;
    return Math.min(4, best.wPx / best.dispW);
  } catch (e) { return null; }
}

// ---------- BACKUP ----------
TABS.altro = {
  title: 'Backup',
  after() { loadAccessi(); },
  render() {
    const n = DB.settimane.length;
    const chi = ME() ? (isAdmin() && !LOCAL ? `Stai vedendo l'app come <b>${esc(nomeBello(ME()))}</b>. Da admin puoi comunque correggere i turni di tutti.` : `Nel planning sei <b>${esc(nomeBello(ME()))}</b>: sono i turni messi in evidenza${isAdmin() ? '' : ' e gli unici che puoi correggere'}.`) : (isAdmin() ? 'Sei admin: scegli chi impersonare.' : 'Nessun nome associato al tuo account: chiedi all\'admin.');
    return `<div class="card"><h2>Account</h2><div class="muted">${LOCAL ? 'Dati salvati solo su questo dispositivo.' : `Accesso come <b>${esc(USER ? (USER.email || USER.displayName) : '')}</b>${isAdmin() ? ' · <b>admin</b>' : ''}<br>`}${n} settimane caricate · versione app <b>${esc(VERSIONE.replace('turni-', ''))}</b><br>${SYNC.state === 'ok' ? 'Ultimo aggiornamento: ' + SYNC.at.toLocaleTimeString('it-IT') : SYNC.state === 'err' ? '<span class="neg">' + esc(SYNC.msg) + '</span>' : ''}</div>
      ${LOCAL ? '' : `<div class="row-btns" style="margin-top:10px"><button class="btn danger" onclick="logout()">Esci</button></div>`}</div>
    <div id="accessiBox"></div>
    <div class="card"><h2>Chi sei</h2><div class="muted" style="margin-bottom:10px">${chi}</div>
      ${LOCAL || isAdmin() ? `<button class="btn sec block" onclick="chooseMe()">${!LOCAL && isAdmin() ? (ME() ? 'Cambia persona' : 'Scegli chi impersonare') : ME() ? 'Cambia nome' : 'Scegli il nome'}</button>` : ''}</div>
    <div class="card"><h2>Esporta</h2>
      <button class="btn block" onclick="exportIcs()">Aggiungi i miei turni al calendario (.ics)</button>
      <div class="muted" style="margin:6px 0 10px">Crea un file con tutti i turni da oggi in poi, da aprire con il calendario del telefono. Se poi un turno cambia, va aggiornato anche lì.</div>
      <button class="btn sec block" onclick="exportXlsx()">Esporta in Excel (.xlsx)</button>
      <button class="btn sec block" style="margin-top:8px" onclick="exportJson()">Esporta backup (.json)</button></div>
    ${LOCAL ? `<div class="card"><h2>Importa backup</h2><div class="muted" style="margin-bottom:10px">Sostituisce i turni con quelli del file .json scelto. Gli allegati non sono nel backup.</div>
      <button class="btn sec block" onclick="importJson()">Importa backup (.json)</button></div>` : ''}
    <div class="card"><h2>Come legge il planning</h2><div class="muted">
      <p>Ogni giorno ha 16 caselle, una per fascia oraria (7-8, 8-9 … 22-23). <b>1,0</b> = ora intera, <b>0,5</b> = mezz'ora.</p>
      <p><b>Entrata</b>: inizio della prima casella piena (alla mezza se è 0,5). <b>Uscita</b>: fine dell'ultima casella piena (alla mezza se è 0,5).</p>
      <p>Il totale delle caselle deve coincidere con la colonna <b>ORE</b>: se non torna, il giorno è segnato <b class="bad">Non leggibile</b>.</p>
      <p>Toccando un giorno puoi correggere l'orario e scrivere appunti; il planning originale resta sempre consultabile.</p></div></div>
    <div class="muted" style="text-align:center;margin:10px">Turni 1.0</div>`;
  },
};
function b64utf8(s) { return btoa(unescape(encodeURIComponent(s))); }
function doExport(name, mime, b64) { const a = document.createElement('a'); a.href = 'data:' + mime + ';base64,' + b64; a.download = name; a.click(); }
function allDays() { return DB.settimane.flatMap(w => (mineOf(w) || []).map((g, i) => ({ w, g, i, c: T.calcDay(g) }))); }
function exportJson() { doExport('turni-backup-' + today() + '.json', 'application/json', b64utf8(JSON.stringify(DB, null, 1))); }
function exportXlsx() {
  const rows = allDays().map(({ w, g, i, c }) => ({ 'Data': g.data, 'Giorno': GG[i], 'KW': w.kw, 'Entrata': c.stato === 'turno' ? fm(c.inizio) : '', 'Uscita': c.stato === 'turno' ? fm(c.fine) : '', 'Stato': c.stato === 'turno' ? 'Turno' : T.statoLabel(c), 'Ore (planning)': c.stato === 'turno' && !c.corretto ? c.ore : null, 'Corretto a mano': c.corretto ? 'sì' : '', 'GMN / formazione': c.tags.map(t => t.label + ' ' + fm(t.da) + '-' + fm(t.a)).join(', '), 'Appunti': g.appunti || '' }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Turni');
  doExport('turni-' + today() + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', XLSX.write(wb, { bookType: 'xlsx', type: 'base64' }));
}
function exportIcs() {
  const t = today(), days = allDays().filter(x => x.g.data >= t && x.c.stato === 'turno');
  if (!days.length) return toast('Nessun turno da oggi in poi');
  const dt = (d, m) => d.replace(/-/g, '') + 'T' + String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0') + '00';
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Turni//IT', 'CALSCALE:GREGORIAN'];
  days.forEach(({ g, c }) => L.push('BEGIN:VEVENT', 'UID:turno-' + g.data + '@turni', 'DTSTAMP:' + stamp, 'DTSTART;TZID=Europe/Rome:' + dt(g.data, c.inizio), 'DTEND;TZID=Europe/Rome:' + dt(g.data, c.fine), 'SUMMARY:Turno ' + fm(c.inizio) + '-' + fm(c.fine), ...(g.appunti ? ['DESCRIPTION:' + g.appunti.replace(/\n/g, '\\n').replace(/[,;]/g, m => '\\' + m)] : []), 'END:VEVENT'));
  L.push('END:VCALENDAR');
  doExport('turni-' + t + '.ics', 'text/calendar', b64utf8(L.join('\r\n')));
}
function importJson() {
  const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json';
  i.onchange = () => { const r = new FileReader(); r.onload = () => onImportJson(r.result); r.readAsText(i.files[0]); }; i.click();
}
function onImportJson(text) {
  let d; try { d = normalize(JSON.parse(text)); } catch (e) { toast('Questo file non è un backup valido di Turni (.json)'); return; }
  openSheet(`<h3>Importare il backup?</h3><p>Il file contiene ${d.settimane.length} settimane. I turni attuali (${DB.settimane.length} settimane) verranno sostituiti${LOCAL ? '' : ', anche online'}.</p>
    <div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn" id="impOk">Importa</button></div>`);
  document.getElementById('impOk').onclick = () => { DB = d; saveDB(); closeSheet(); toast('Backup importato'); go('home'); };
}

// ---------- Fogli e messaggi ----------
function openSheet(html) { if (document.getElementById('sheet').classList.contains('hidden')) navPush(); document.getElementById('sheetBody').innerHTML = html; document.getElementById('sheet').classList.remove('hidden'); }
function closeSheet() { document.getElementById('sheet').classList.add('hidden'); document.getElementById('sheetBody').innerHTML = ''; }
document.querySelector('.sheet-bg').addEventListener('click', () => { if (IMP && IMP.some(it => it.stato === 'lettura' || it.stato === 'attesa')) return; closeSheet(); });
let toastT;
function toast(s) { const t = document.getElementById('toast'); t.textContent = s; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2500); }

// ---------- Avvio ----------
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
document.getElementById('backBtn').addEventListener('click', back);
loadDB();
document.addEventListener('visibilitychange', () => { if (!document.hidden && TAB === 'home' && !STACK.length) rerender(); });
if (!initFirebase()) render(); else document.getElementById('view').innerHTML = '<div class="empty">Caricamento…</div>';
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => { });
  // quando arriva una versione nuova dell'app, ricarica una volta per usarla subito
  let reloaded = false; const hadCtrl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded && !IMP) { reloaded = true; location.reload(); } });
}
