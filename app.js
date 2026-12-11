'use strict';
/* Turni: i turni di lavoro letti dal planning settimanale. Dati sul dispositivo e, con l'accesso Google, su Firebase. */
const T = window.TURNI;
function ME() { return DB && DB.profilo && DB.profilo.nome || null; }
// chiave della propria riga in una settimana (nome scelto o nomi alternativi indicati per le settimane lette diversamente)
function myKey(w) { const p = DB.profilo || {}; if (!p.nome) return null; if (w.persone[p.nome]) return p.nome; const a = (p.alias || {})[w.id]; return a && w.persone[a] ? a : null; }
function mineOf(w) { const k = myKey(w); return k ? w.persone[k] : null; }

// ---------- Storage locale + cloud (Firebase) ----------
const LS = window.localStorage;
let DB = null;
function emptyDB() { return { version: 2, updatedAt: 0, profilo: { nome: null }, settimane: [] }; }
function loadDB() {
  const raw = LS.getItem('turni-data');
  try { DB = raw ? normalize(JSON.parse(raw)) : emptyDB(); } catch (e) { DB = emptyDB(); }
}
function normalize(d) {
  if (!d || !Array.isArray(d.settimane)) throw new Error('File non valido');
  d.updatedAt = +d.updatedAt || 0;
  d.profilo = d.profilo || { nome: null };
  if (d.version !== 2) { d.profilo.nome = d.profilo.nome || 'SERENA'; d.settimane.forEach(w => { if (w.giorni && !w.persone) { w.persone = { SERENA: w.giorni }; w.ordine = ['SERENA']; delete w.giorni; } }); }
  d.version = 2;
  d.settimane.forEach(w => {
    w.id = w.id || uid();
    w.persone = w.persone || {}; w.ordine = (w.ordine || Object.keys(w.persone)).filter(n => w.persone[n]);
    w.ordine.forEach(n => w.persone[n] = w.persone[n].slice(0, 7));
    w.ordine.forEach(n => w.persone[n].forEach((g, i) => { g.data = g.data || T.addDays(w.da, i); g.slots = Array.isArray(g.slots) ? g.slots : new Array(16).fill(0); g.tag = g.tag || {}; g.nota = g.nota || ''; g.appunti = g.appunti || ''; }));
  });
  d.settimane.sort((a, b) => a.da < b.da ? -1 : 1);
  return d;
}
function saveDB(opts) {
  opts = opts || {};
  if (READONLY) { toast('Sola lettura'); return; }
  if (!opts.keepTime) DB.updatedAt = Date.now();
  try { LS.setItem('turni-data', JSON.stringify(DB)); } catch (e) { toast('Errore nel salvataggio!'); }
  if (!opts.keepTime) scheduleSync();
}

// ---- Firebase ----
let READONLY = false, VIEW = null, OWN = null, NEGATO = false, ACCESSO = 'attesa'; // consultazione (admin) dei turni di un altro account
let fbApp = null, fbAuth = null, fbDb = null, USER = null, unsubSnap = null, AI = null;
const SYNC = { state: 'off', at: null, msg: '' };
function cfg() { return window.FB_CONFIG || null; }
const LOCAL = !cfg();
function lastSynced() { return +LS.getItem('turni-lastSynced') || 0; }
function setLastSynced(t) { LS.setItem('turni-lastSynced', String(t)); }
function userDoc() { return FB.doc(fbDb, 'utenti', USER.uid); }
function setSync(state, msg) { SYNC.state = state; SYNC.msg = msg || ''; if (state === 'ok') SYNC.at = new Date(); paintSync(); }
function paintSync() {
  const el = document.getElementById('syncDot'); if (!el) return;
  const m = { ok: ['✓', 'Sincronizzato'], busy: ['⟳', 'Sincronizzazione…'], err: ['!', 'Non sincronizzato: ' + SYNC.msg], off: ['', ''] }[SYNC.state];
  el.textContent = m[0]; el.title = m[1]; el.className = 'sync-' + SYNC.state;
}
function initFirebase() {
  if (!cfg() || typeof FB === 'undefined') return false;
  fbApp = FB.initializeApp(cfg());
  if (window.RECAPTCHA_KEY) {
    try { FB.initializeAppCheck(fbApp, { provider: new FB.ReCaptchaEnterpriseProvider(window.RECAPTCHA_KEY), isTokenAutoRefreshEnabled: true }); } catch (e) { console.warn(e); }
    try { AI = FB.getAI(fbApp, { backend: new FB.GoogleAIBackend(), useLimitedUseAppCheckTokens: true }); } catch (e) { console.warn(e); }
  }
  fbAuth = FB.getAuth(fbApp);
  fbDb = FB.getFirestore(fbApp);
  FB.onAuthStateChanged(fbAuth, u => {
    const prevUid = LS.getItem('turni-uid');
    USER = u;
    if (u) {
      if (prevUid && prevUid !== u.uid) { LS.removeItem('turni-data'); LS.removeItem('turni-lastSynced'); loadDB(); idbClear(); }
      LS.setItem('turni-uid', u.uid);
      ACCESSO = LS.getItem('turni-ok') === u.uid ? 'ok' : 'attesa';
      if (u.emailVerified) { startSnapshot(); syncNow(); }
    } else if (unsubSnap) { unsubSnap(); unsubSnap = null; }
    render();
  });
  return true;
}
function startSnapshot() {
  if (unsubSnap) unsubSnap();
  unsubSnap = FB.onSnapshot(userDoc(), snap => {
    if (snap.metadata.hasPendingWrites) return;
    const r = snap.exists() ? snap.data() : null;
    if (r && +r.updatedAt !== lastSynced()) syncNow();
  }, e => setSync('err', e.code || e.message));
}
let syncing = false, syncAgain = false, syncTimer = null;
function scheduleSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 600); }
async function syncNow() {
  if (!USER || !fbDb || READONLY) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true; setSync('busy');
  try {
    const snap = await FB.getDoc(userDoc());
    const remote = snap.exists() ? snap.data() : null;
    const last = lastSynced(), L = DB.updatedAt || 0, localDirty = L > last;
    if (!remote) { if (DB.settimane.length) { if (!L) DB.updatedAt = Date.now(), saveDB({ keepTime: true }); await pushRemote(); } }
    else {
      const Rt = +remote.updatedAt || 0, remoteChanged = Rt !== last;
      if (remoteChanged && !localDirty) adoptRemote(remote, false);
      else if (localDirty && !remoteChanged) await pushRemote();
      else if (localDirty && remoteChanged) {
        if (L >= Rt) { await saveConflict(remote.data, Rt, 'cloud'); await pushRemote(); }
        else { await saveConflict(JSON.stringify(DB), L, 'questo dispositivo'); adoptRemote(remote, true); }
        showConflict();
      }
    }
    setSync('ok');
    if (ACCESSO !== 'ok') { ACCESSO = 'ok'; LS.setItem('turni-ok', USER.uid); render(); }
  } catch (e) {
    if (e.code === 'permission-denied') { ACCESSO = 'negato'; LS.removeItem('turni-ok'); render(); }
    setSync('err', navigator.onLine ? (e.code || e.message) : 'sei offline, i dati sono salvati qui e si sincronizzano appena torni online');
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; syncNow(); }
  }
}
async function pushRemote() {
  await FB.setDoc(userDoc(), { updatedAt: DB.updatedAt, data: JSON.stringify(DB), device: deviceName(), savedAt: new Date().toISOString(), email: USER.email || '', nome: (DB.profilo && DB.profilo.nome) || '' });
  setLastSynced(DB.updatedAt);
}
function adoptRemote(remote, quiet) {
  const d = normalize(JSON.parse(remote.data)); d.updatedAt = +remote.updatedAt;
  const had = DB.settimane.length > 0;
  DB = d; saveDB({ keepTime: true }); setLastSynced(d.updatedAt);
  rerender();
  if (had && !quiet) toast('Turni aggiornati da ' + (remote.device || 'altro dispositivo'));
}
async function saveConflict(data, t, from) { await FB.addDoc(FB.collection(fbDb, 'utenti', USER.uid, 'copie'), { data, updatedAt: t, from, savedAt: new Date().toISOString() }); }
function showConflict() {
  openSheet(`<h3>Modifiche su due dispositivi</h3><p>Hai modificato i dati su due dispositivi prima che si sincronizzassero. Ho tenuto la versione modificata per ultima. L'altra è salvata come copia di sicurezza: la trovi in Backup → Copie di sicurezza.</p><button class="btn block" onclick="closeSheet()">Ok</button>`);
}
function deviceName() { return /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'telefono' : 'PC'; }
async function showCopies() {
  let cs = [];
  try { const q = FB.query(FB.collection(fbDb, 'utenti', USER.uid, 'copie'), FB.orderBy('savedAt', 'desc'), FB.limit(10)); const res = await FB.getDocs(q); res.forEach(d => cs.push(Object.assign({ id: d.id }, d.data()))); }
  catch (e) { toast('Impossibile leggere le copie: ' + (e.code || e.message)); return; }
  window._copies = cs;
  openSheet(`<h3>Copie di sicurezza</h3>${cs.length ? cs.map((c, i) => `<div class="item" style="padding:10px 0"><div class="main"><div class="t">${new Date(c.savedAt).toLocaleString('it-IT')}</div><div class="s">versione di: ${esc(c.from)}</div></div><button class="btn sec" onclick="dlCopy(${i})">Scarica</button></div>`).join('') : '<p class="muted">Nessuna copia.</p>'}
    <p class="muted">Per ripristinarne una: scaricala e usa "Importa backup".</p><button class="btn block" onclick="closeSheet()">Chiudi</button>`);
}
function dlCopy(i) { const c = window._copies[i]; doExport('turni-copia-' + c.savedAt.slice(0, 16).replace(/[:T]/g, '-') + '.json', 'application/json', b64utf8(c.data)); }
async function loginGoogle() {
  try { await FB.signInWithPopup(fbAuth, new FB.GoogleAuthProvider()); }
  catch (e) { if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') toast('Accesso non riuscito: ' + (e.code || e.message)); }
}
function logout() {
  openSheet(`<h3>Uscire?</h3><p>I turni restano salvati online. Su questo dispositivo vengono cancellati e tornano al prossimo accesso.</p>
    <div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn danger" id="loOk">Esci</button></div>`);
  document.getElementById('loOk').onclick = async () => {
    closeSheet();
    if (DB.updatedAt > lastSynced()) { try { await syncNow(); } catch (e) { } }
    await FB.signOut(fbAuth);
    ['turni-data', 'turni-lastSynced', 'turni-uid', 'turni-ok'].forEach(k => LS.removeItem(k)); idbClear();
    loadDB(); render();
  };
}
// L'elenco degli account ammessi sta nelle regole di Firestore (non nel codice pubblico):
// se il database rifiuta l'accesso, l'account non è autorizzato.
function autorizzato() { return LOCAL || ACCESSO === 'ok'; }
// Limite giornaliero di letture con Gemini (protezione contro usi anomali)
const MAX_FOTO_GIORNO = +window.MAX_FOTO_GIORNO || 20;
function fotoOggi() { return +LS.getItem('turni-ai-' + today()) || 0; }
function contaFoto() { LS.setItem('turni-ai-' + today(), String(fotoOggi() + 1)); }
function renderGate() {
  return `<div class="login"><img src="icon-192.png" width="96" height="96" style="border-radius:20px;box-shadow:0 1px 4px rgba(0,0,0,.15)"><h2>Turni</h2><p class="muted">Accedi per vedere i tuoi turni.</p>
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
async function checkVerified() { try { await FB.reload(USER); USER = fbAuth.currentUser; if (USER.emailVerified) { await USER.getIdToken(true); syncNow(); } else toast('Email non ancora confermata'); } catch (e) { } render(); }
async function resendVerify() { try { await FB.sendEmailVerification(USER); toast('Email di conferma inviata di nuovo'); } catch (e) { toast(authErr(e)); } }
function renderVerify() {
  return `<div class="login"><h2>Conferma la tua email</h2><p class="muted">Ti abbiamo mandato un'email a <b>${esc(USER.email)}</b>. Apri il link che contiene (guarda anche nella posta indesiderata), poi torna qui.</p>
    <button class="btn block" onclick="checkVerified()">Ho confermato</button>
    <div class="row-btns" style="margin-top:8px"><button class="btn sec" onclick="resendVerify()">Rimanda l'email</button><button class="btn sec" onclick="FB.signOut(fbAuth)">Esci</button></div></div>`;
}

// ---------- Allegati (file originale di ogni settimana) ----------
// In locale: IndexedDB. Online: un documento per allegato in utenti/{uid}/allegati/{idSettimana}.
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
    try { await FB.setDoc(FB.doc(fbDb, 'utenti', USER.uid, 'allegati', id), rec); } catch (e) { return 'non salvato online (' + (e.code || e.message) + ')'; }
  }
  return null;
}
async function getAllegato(id) {
  let r = READONLY ? null : await idbGet(id);
  if (READONLY) { const s = await FB.getDoc(FB.doc(fbDb, 'utenti', VIEW.uid, 'allegati', id)); return s.exists() ? s.data() : null; }
  if (!r && USER && fbDb) { const s = await FB.getDoc(FB.doc(fbDb, 'utenti', USER.uid, 'allegati', id)); if (s.exists()) { r = s.data(); await idbPut(id, r); } }
  return r;
}
async function delAllegato(id) { await idbDel(id); if (USER && fbDb) { try { await FB.setDoc(FB.doc(fbDb, 'utenti', USER.uid, 'allegati', id), { eliminato: true, data: '' }); } catch (e) { } } }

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
function nomeBello(k) { return String(dispName(k) || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()); }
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
  if (!LOCAL && ACCESSO !== 'ok') { document.getElementById('backBtn').classList.add('hidden'); setTitle('Turni'); view.innerHTML = ACCESSO === 'negato' ? `<div class="login"><h2>Accesso non abilitato</h2><p class="muted">L'account <b>${esc(USER.email || '')}</b> non è ancora abilitato a usare l'app. Chiedi all'amministratore di aggiungerlo, poi riprova.</p><button class="btn block" onclick="syncNow()">Riprova</button><button class="btn sec block" style="margin-top:8px" onclick="FB.signOut(fbAuth)">Esci</button></div>` : '<div class="empty"><span class="spinner"></span>Verifico l\'accesso…</div>'; return; }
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
    if (!ME()) return renderChiSei();
    const t = today(), idx = dayIndex();
    if (!curMon) curMon = mondayOf(t);
    let h = '';
    // oggi / prossimo turno
    if (curMon === mondayOf(t)) {
      const o = idx[t], dom = idx[T.addDays(t, 1)];
      const box = (lbl, x, d) => { if (!x) return `<div><div class="muted">${lbl}</div><div class="orario off">Nessun turno caricato</div></div>`; const c = T.calcDay(x.g); return `<div onclick="openDay('${d}')"><div class="muted">${lbl} · ${dShort(d)}</div>${orarioHtml(c)}</div>`; };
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
    h += `<div class="chips"><button class="chip ${vista === 'mie' ? 'on' : ''}" onclick="vista='mie';rerender()">${READONLY ? 'Turni di ' + esc(VIEW.label) : 'I miei turni'}</button><button class="chip ${vista === 'tutti' ? 'on' : ''}" onclick="vista='tutti';rerender()">Tutti</button></div>`;
    h += `<button class="btn orig block" onclick="openAllegato('${w.id}')">📄 Vedi la foto originale del planning</button>`;
    if (vista === 'tutti') return h + renderTutti(w, t);
    const mine = mineOf(w);
    if (!mine) return h + `<div class="card notebox">In questo planning non trovo <b>${esc(nomeBello(ME()))}</b>. Forse il nome è scritto in modo diverso: <a onclick="chooseAlias('${w.id}')" style="text-decoration:underline;font-weight:600">scegli il tuo nome per questa settimana</a>.</div><button class="btn sec block" onclick="openAllegato('${w.id}')">Vedi il planning originale</button>`;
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
// Tutti i colleghi, giorno per giorno (sola lettura)
function renderTutti(w, t) {
  const me = myKey(w);
  return w.persone[w.ordine[0]].map((_, i) => {
    const data = T.addDays(w.da, i);
    const rows = w.ordine.map(n => ({ n, c: T.calcDay(w.persone[n][i]) }));
    const lav = rows.filter(r => r.c.stato === 'turno').sort((a, b) => a.c.inizio - b.c.inizio || a.c.fine - b.c.fine);
    const ill = rows.filter(r => r.c.stato === 'illeggibile');
    const off = rows.filter(r => r.c.stato !== 'turno' && r.c.stato !== 'illeggibile' && r.c.stato !== 'vuoto');
    const line = r => `<div class="item ${r.n === me ? 'me' : ''}" onclick="openOther('${w.id}','${esc(r.n)}',${i})"><div class="main"><div class="t">${esc(nomeW(w, r.n))}</div></div><div class="r">${r.c.stato === 'turno' ? `<b>${fm(r.c.inizio)} – ${fm(r.c.fine)}</b>` : r.c.stato === 'illeggibile' ? '<b class="bad">Non leggibile</b>' : `<span class="muted">${esc(T.statoLabel(r.c))}</span>`}</div></div>`;
    return `<div class="list"><div class="yh">${GG[i]} ${dShort(data)}${data === t ? ' · oggi' : ''}</div>${lav.map(line).join('')}${ill.map(line).join('')}${off.length ? `<div class="item"><div class="main muted">${off.map(r => esc(nomeW(w, r.n)) + ' (' + esc(T.statoLabel(r.c).toLowerCase()) + ')').join(', ')}</div></div>` : ''}</div>`;
  }).join('') + `<button class="btn sec block" onclick="openAllegato('${w.id}')">Vedi il planning originale</button>`;
}
function nomeW(w, k) { return String((w.nomi && w.nomi[k]) || k).toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()); }
function openOther(wid, n, i) {
  const w = DB.settimane.find(x => x.id === wid), g = w.persone[n][i];
  if (n === myKey(w) && !READONLY) return openDay(g.data);
  const c = T.calcDay(g);
  openSheet(`<h3>${esc(nomeW(w, n))} · ${dLong(g.data)}</h3><div class="card" style="background:var(--bg)">${orarioHtml(c)}<div class="s">${dayBadges(c, null)}</div>${c.stato === 'illeggibile' ? `<div class="muted bad" style="margin-top:6px">${esc(c.motivo || '')}</div>` : ''}${slotsHtml(g)}</div>
    <p class="muted">${READONLY ? 'Consultazione in sola lettura.' : 'I turni dei colleghi si possono solo consultare.'}</p>${g.appunti ? `<div class="notebox">✎ ${esc(g.appunti)}</div>` : ''}${(g.corr && g.corr.il) ? `<p class="muted">Orario corretto a mano.</p>` : ''}<button class="btn block" onclick="closeSheet()">Chiudi</button>`);
}
function renderChiSei() {
  const ns = allNames();
  return `<div class="card"><h2>Chi sei?</h2><p class="muted">Scegli il tuo nome come è scritto nel planning: l'app metterà in evidenza i tuoi turni e potrai correggere solo quelli.</p>
    <div class="list">${ns.map(n => `<div class="item" onclick="setMe('${esc(n)}')"><div class="main"><div class="t">${esc(nomeBello(n))}</div></div><div class="muted">›</div></div>`).join('')}</div></div>`;
}
function chooseAlias(wid) {
  const w = DB.settimane.find(x => x.id === wid);
  openSheet(`<h3>Qual è il tuo nome in questa settimana?</h3><div class="list">${w.ordine.map(n => `<div class="item" onclick="setAlias('${wid}','${esc(n)}')"><div class="main"><div class="t">${esc(w.nomi[n] || n)}</div></div></div>`).join('')}</div><button class="btn sec block" onclick="closeSheet()">Annulla</button>`);
}
function setAlias(wid, n) { DB.profilo.alias = DB.profilo.alias || {}; DB.profilo.alias[wid] = n; saveDB(); closeSheet(); rerender(); }
function setMe(n) { DB.profilo.nome = n; DB.profilo.alias = {}; saveDB(); closeSheet(); toast('Ciao ' + nomeBello(n) + '!'); go('home'); }
async function chooseMe() {
  if (READONLY) return toast('Sei in consultazione: torna ai tuoi turni');
  const ns = allNames();
  const others = await adminList();
  if (!ns.length && !others.length) return toast('Prima importa un planning');
  openSheet(`<h3>Chi sei?</h3>${ns.length ? `<p class="muted">Il tuo nome come è scritto nel planning.</p><div class="list">${ns.map(n => `<div class="item" onclick="setMe('${esc(n)}')"><div class="main"><div class="t">${esc(nomeBello(n))}</div></div>${n === ME() ? '<b>✓</b>' : ''}</div>`).join('')}</div>` : ''}
    ${others.length ? `<div class="list"><div class="yh">Admin · consulta i turni di</div>${others.map((o, i) => `<div class="item" onclick="viewUser(${i})"><div class="main"><div class="t">${esc(o.label)}</div><div class="s">${esc(o.email)}</div></div><div class="muted">›</div></div>`).join('')}</div>` : ''}
    <button class="btn sec block" onclick="closeSheet()">Annulla</button>`);
}
// Admin: chi può accedere (documento config/accessi, scrivibile solo dall'admin secondo le regole)
let ACCESSI = null;
async function loadAccessi() {
  const box = document.getElementById('accessiBox'); if (!box || LOCAL || !USER || READONLY) return;
  try { const d = await FB.getDoc(FB.doc(fbDb, 'config', 'accessi')); ACCESSI = d.exists() ? (d.data().emails || []) : []; }
  catch (e) { ACCESSI = null; return; } // non admin
  paintAccessi();
}
function paintAccessi() {
  const box = document.getElementById('accessiBox'); if (!box || !ACCESSI) return;
  box.innerHTML = `<div class="card"><h2>Chi può accedere <span class="sub">· admin</span></h2><div class="muted" style="margin-bottom:8px">Solo queste email possono entrare nell'app (oltre a te).</div>
    ${ACCESSI.length ? `<div class="list">${ACCESSI.map((e, i) => `<div class="item"><div class="main"><div class="t">${esc(e)}</div></div><button class="icon-btn" style="color:var(--neg);font-size:18px" onclick="delAccesso(${i})" aria-label="Togli">✕</button></div>`).join('')}</div>` : '<p class="muted">Nessuna email abilitata.</p>'}
    <label class="f"><input id="newEmail" type="email" placeholder="email da abilitare"></label><button class="btn block" onclick="addAccesso()">Abilita</button></div>`;
}
async function saveAccessi(list) { try { await FB.setDoc(FB.doc(fbDb, 'config', 'accessi'), { emails: list, aggiornato: new Date().toISOString() }); ACCESSI = list; paintAccessi(); return true; } catch (e) { toast('Non salvato: ' + (e.code || e.message)); return false; } }
async function addAccesso() {
  const e = document.getElementById('newEmail').value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return toast('Email non valida');
  if (ACCESSI.includes(e)) return toast('Già abilitata');
  if (await saveAccessi(ACCESSI.concat(e))) toast(e + ' abilitata');
}
function delAccesso(i) {
  const e = ACCESSI[i];
  openSheet(`<h3>Togliere l'accesso?</h3><p>${esc(e)} non potrà più entrare. I suoi dati restano salvati.</p><div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn danger" id="daOk">Togli</button></div>`);
  document.getElementById('daOk').onclick = async () => { closeSheet(); if (await saveAccessi(ACCESSI.filter(x => x !== e))) toast('Accesso tolto'); };
}
// Admin: l'elenco degli altri account è leggibile solo se le regole di Firestore lo permettono a questo account
let ADMIN_LIST = [];
async function adminList() {
  ADMIN_LIST = [];
  if (LOCAL || !USER || !fbDb) return ADMIN_LIST;
  try {
    const res = await FB.getDocs(FB.collection(fbDb, 'utenti'));
    res.forEach(d => { if (d.id !== USER.uid && d.data().data) { const x = d.data(); ADMIN_LIST.push({ uid: d.id, email: x.email || '', label: x.nome ? String(x.nome).toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()) : (x.email || d.id), data: x.data }); } });
  } catch (e) { }
  return ADMIN_LIST;
}
function viewUser(i) {
  const o = ADMIN_LIST[i]; if (!o || !o.data) return toast('Nessun dato per questo account');
  let d; try { d = normalize(JSON.parse(o.data)); } catch (e) { return toast('Dati non leggibili'); }
  OWN = DB; DB = d; READONLY = true; VIEW = o; curMon = null; curMonth = null;
  closeSheet(); go('home');
}
function exitView() { if (!READONLY) return; DB = OWN; OWN = null; READONLY = false; VIEW = null; curMon = null; curMonth = null; go('home'); }
function renderEmpty() {
  return `<div class="card"><h2>Benvenuto!</h2><p>Qui trovi i tuoi turni settimana per settimana.</p>
    <p class="muted">Per iniziare carica il planning: foto, screenshot, PDF o file Excel. Poi scegli il tuo nome.</p>
    <button class="btn block" onclick="go('importa')">Importa file turni</button></div>`;
}
function moveWeek(n) { curMon = T.addDays(curMon || mondayOf(today()), 7 * n); rerender(); }

// ---------- MESE ----------
let curMonth = null;
TABS.mese = {
  title: 'Mese',
  render() {
    if (DB.settimane.length && !ME()) return renderChiSei();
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
function openDay(data) {
  const x = dayIndex()[data]; if (!x) return;
  if (READONLY) return openOther(x.w.id, myKey(x.w), x.i);
  const g = x.g, c = T.calcDay(g), f = T.calcFile(g);
  const corr = g.corr || { stato: f.stato === 'turno' || f.stato === 'illeggibile' ? 'turno' : f.stato, entrata: f.inizio !== null ? hhmm(f.inizio) : '', uscita: f.fine !== null ? hhmm(f.fine) : '', nota: '' };
  const fileTxt = f.stato === 'turno' ? `${fm(f.inizio)} – ${fm(f.fine)} · ${oreFmt(f.ore)}` : f.stato === 'illeggibile' ? 'Non leggibile' : T.statoLabel(f);
  openSheet(`<h3>${dLong(data)}</h3>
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
function saveDay(data) {
  const x = dayIndex()[data], g = x.g, f = T.calcFile(g);
  const st = window._corrStato, e = document.getElementById('cE').value, u = document.getElementById('cU').value, n = document.getElementById('cN').value.trim();
  if (st === 'turno' && (!e || !u)) return toast('Inserisci entrata e uscita');
  if (st === 'turno' && T.hm(u) <= T.hm(e)) return toast("L'uscita deve essere dopo l'entrata");
  const same = st === f.stato && (st !== 'turno' || (T.hm(e) === f.inizio && T.hm(u) === f.fine)) && (st !== 'altro' || n === f.nota);
  g.corr = same ? undefined : { stato: st, entrata: e, uscita: u, nota: n, il: new Date().toISOString() };
  if (!g.corr) delete g.corr;
  g.appunti = document.getElementById('cApp').value.trim();
  saveDB(); closeSheet(); toast('Salvato'); rerender();
}
function resetCorr(data) { const g = dayIndex()[data].g; delete g.corr; saveDB(); closeSheet(); toast('Correzione tolta'); rerender(); }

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
    const aiOk = !!AI, ws = [...DB.settimane].reverse();
    return `<div class="card"><h2>Importa file turni</h2><div class="muted" style="margin-bottom:12px">Scegli il planning ricevuto: <b>foto o screenshot</b> (anche più di uno, una settimana per foto), <b>PDF</b> o <b>file Excel</b>. L'app legge i turni di tutti e prima di salvare ti mostra cosa ha letto.</div>
      <button class="btn block" onclick="pickFiles()">Importa file turni</button>
      ${aiOk ? '' : `<div class="muted" style="margin-top:8px">${LOCAL ? 'Per leggere foto e PDF serve collegare l\'app al database (config.js). Per ora si possono importare solo file Excel.' : 'Lettura di foto e PDF non attiva: manca la chiave App Check (config.js). I file Excel funzionano.'}</div>`}</div>
      <div class="card muted"><b>Come legge le foto.</b> Ogni foto viene letta due volte in modo indipendente: una casella per casella, una chiedendo direttamente entrata e uscita. Un giorno viene accettato solo se le due letture coincidono e il totale ORE della riga torna. Altrimenti il giorno risulta <b class="bad">Non leggibile</b> e va controllato sull'originale (che resta sempre consultabile).</div>
      ${ws.length ? `<div class="list"><div class="yh">Settimane caricate</div>${ws.map(w => `<div class="item"><div class="main" onclick="curMon='${w.da}';go('home')"><div class="t">KW ${w.kw} · ${dShort(w.da)} – ${dShort(w.a)}</div><div class="s">${esc(w.fonte || '')}${w.importataIl ? ' · caricata il ' + new Date(w.importataIl).toLocaleDateString('it-IT') : ''}</div></div><button class="btn sec" style="padding:7px 10px;font-size:13px" onclick="openAllegato('${w.id}')">📄 Foto</button><button class="icon-btn" style="color:var(--text2);font-size:18px" onclick="delWeek('${w.id}')" aria-label="Elimina">🗑</button></div>`).join('')}</div>` : ''}`;
  },
};
function pickFiles() {
  const i = document.createElement('input'); i.type = 'file'; i.multiple = true;
  i.accept = 'image/*,application/pdf,.pdf,.xlsx,.xls,.xlsm,.ods,.csv';
  i.onchange = () => importFiles([...i.files]); i.click();
}
function delWeek(id) {
  const w = DB.settimane.find(x => x.id === id);
  openSheet(`<h3>Eliminare la settimana ${w.kw}?</h3><p>Vengono tolti turni, correzioni, appunti e allegato di questa settimana.</p><div class="row-btns"><button class="btn sec" onclick="closeSheet()">Annulla</button><button class="btn danger" id="dwOk">Elimina</button></div>`);
  document.getElementById('dwOk').onclick = () => { DB.settimane = DB.settimane.filter(x => x.id !== id); delAllegato(id); saveDB(); closeSheet(); rerender(); toast('Settimana eliminata'); };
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
      } else if (isPdf(f) || /^image\//.test(f.type)) {
        if (!AI) throw new Error('Lettura di foto e PDF non attiva');
        if (!autorizzato()) throw new Error('Account non abilitato');
        if (fotoOggi() >= MAX_FOTO_GIORNO) throw new Error('Raggiunto il limite di ' + MAX_FOTO_GIORNO + ' letture al giorno. Riprova domani.');
        const raw = await readB64(f), mime = isPdf(f) ? 'application/pdf' : (f.type || 'image/jpeg');
        it.mime = isPdf(f) ? 'application/pdf' : 'image/jpeg';
        it.data = isPdf(f) ? raw : await shrinkImage(f, 2200, 0.85);
        if (it.data.length > MAX_CLOUD && !isPdf(f)) it.data = await shrinkImage(f, 1700, 0.75);
        AI_STATUS = msg => { it.msg = msg; showImport(); };
        const w = await readWithAI(raw, mime);
        AI_STATUS = null; contaFoto();
        w.fonte = isPdf(f) ? 'PDF' : 'Foto';
        it.settimane = [w];
      } else throw new Error('Formato non supportato');
      it.stato = 'ok';
    } catch (e) { AI_STATUS = null; it.stato = 'errore'; it.errore = e.message || String(e); console.error(e, e.cause); }
    showImport();
  }
}
function showImport() {
  let h = `<h3>Importa file turni</h3>`;
  IMP.forEach((it, k) => {
    h += `<div class="prev-week"><div class="hd"><span class="grow">${esc(it.nome)}</span>${it.stato === 'lettura' ? '<span class="spinner"></span>' : it.stato === 'attesa' ? '<span class="muted">in coda</span>' : it.stato === 'errore' ? '<span class="bad">errore</span>' : ''}</div>`;
    if (it.stato === 'lettura') h += `<div class="muted" style="padding:8px 12px">${esc(it.msg || 'Lettura in corso (doppia verifica), può richiedere fino a un minuto…')}</div>`;
    if (it.stato === 'errore') h += `<div class="bad" style="padding:8px 12px">${esc(it.errore)}</div><div style="padding:0 12px 10px"><button class="btn sec" onclick="retryItem(${k})">Riprova</button></div>`;
    (it.settimane || []).forEach(w => {
      const ex = weekByDa(w.da), me = ME() && w.persone[ME()] ? ME() : null, mine = me ? w.persone[me] : [];
      const ill = mine.filter(g => g.illeggibile).length, nAll = w.ordine.length, illAll = w.ordine.reduce((a, n) => a + w.persone[n].filter(g => g.illeggibile).length, 0);
      h += `<div style="padding:6px 12px" class="muted">KW ${w.kw} · ${dShort(w.da)} – ${dShort(w.a)}${ex ? ' · <b>già presente: verrà sostituita</b>' : ''}<br>Letti ${nAll} nomi: ${w.ordine.map(n => esc(w.nomi[n] || n)).join(', ')}${illAll ? ` · <span class="bad">${illAll} giorni non leggibili in totale</span>` : ''}${w.mancanti ? `<br><span class="bad">Nomi trovati solo dalla seconda lettura: ${w.mancanti.map(esc).join(', ')}</span>` : ''}</div>`;
      if (ME() && !me) h += `<div class="notebox" style="margin:8px 12px">Non trovo <b>${esc(nomeBello(ME()))}</b> in questo planning. Dopo il salvataggio potrai indicare il tuo nome per questa settimana.</div>`;
      if (me) h += `<div class="yh" style="padding:6px 12px">${esc(w.nomi[me] || me)}</div>`;
      h += mine.map((g, i) => { const c = T.calcDay(g); return `<div class="day"><div class="dd"><div class="wd">${GG3[i]}</div><div class="n">${pd(g.data).d}</div></div><div class="main">${orarioHtml(c)}<div class="s">${c.stato === 'illeggibile' ? esc(c.motivo) : dayBadges(c, null)}</div></div>${c.stato === 'turno' ? `<div class="h">${oreFmt(c.ore)}</div>` : ''}</div>`; }).join('');
      if (ill) h += `<div class="notebox" style="margin:8px 12px">${ill === 1 ? 'Un giorno non leggibile: dopo il salvataggio controllalo' : ill + ' giorni non leggibili: dopo il salvataggio controllali'} sull'originale e ${ill === 1 ? 'correggilo' : 'correggili'} a mano.</div>`;
    });
    h += `</div>`;
  });
  const done = IMP.every(it => it.stato === 'ok' || it.stato === 'errore'), n = IMP.reduce((a, it) => a + (it.settimane ? it.settimane.length : 0), 0);
  h += `<div class="row-btns"><button class="btn sec" onclick="closeSheet();IMP=null">Annulla</button>${done && n ? `<button class="btn" onclick="confirmImport()">Salva ${n === 1 ? 'la settimana' : n + ' settimane'}</button>` : ''}</div>`;
  if (done && IMP.some(it => it.settimane && it.settimane.some(w => weekByDa(w.da)))) h += `<div class="muted" style="margin-top:8px">Sostituendo una settimana già presente, gli appunti restano; le correzioni manuali vengono tolte perché valeva il planning nuovo.</div>`;
  openSheet(h);
}
async function confirmImport() {
  const now = new Date().toISOString(), msgs = [];
  for (const it of IMP) {
    for (const w of (it.settimane || [])) {
      const ex = weekByDa(w.da);
      w.id = ex ? ex.id : uid(); w.importataIl = now;
      w.allegato = it.data ? { nome: it.nome, mime: it.mime } : null;
      w.ordine.forEach(n => w.persone[n].forEach((g, i) => { const o = ex && ex.persone[n] && ex.persone[n][i]; g.appunti = o ? o.appunti || '' : ''; }));
      if (ex) DB.settimane = DB.settimane.filter(x => x !== ex);
      DB.settimane.push(w);
      if (it.data) { const m = await saveAllegato(w.id, { mime: it.mime, nome: it.nome, data: it.data, savedAt: now }); if (m) msgs.push('Allegato ' + it.nome + ': ' + m); }
    }
  }
  DB.settimane.sort((a, b) => a.da < b.da ? -1 : 1);
  saveDB(); closeSheet();
  const last = IMP.flatMap(it => it.settimane || []).map(w => w.da).sort().pop(); IMP = null;
  curMon = mondayOf(today()) >= (last || '') ? mondayOf(today()) : last;
  if (msgs.length) openSheet(`<h3>Turni salvati</h3><p>${msgs.map(esc).join('<br>')}</p><button class="btn block" onclick="closeSheet()">Ok</button>`); else toast('Turni salvati');
  go('home');
}

// ---------- Lettura di foto/PDF con Gemini (Firebase AI Logic) ----------
const LAYOUT = `Il documento è il "PLANNING SETTIMANA" dei turni di un negozio (una settimana, numero "kw" in alto, date "DA:" e "A:" in alto nel formato mese/giorno/anno, es. 9/21/2026 = 21 settembre 2026).
È diviso in 7 blocchi, uno per giorno: in alto LUN (a sinistra) e MAR (a destra); sotto MER e GIO; poi VEN e SAB; in basso a sinistra DOM (in basso a destra ci sono i totali, da ignorare). Il giorno di ogni blocco è scritto nella cella rosa "ORE LUN", "ORE MAR", ecc.
Ogni blocco ha una riga per persona. Nei blocchi di SINISTRA il nome è scritto per intero (es. SERENA); nei blocchi di DESTRA c'è solo una sigla arancione (es. SE) e la persona sta sulla STESSA riga orizzontale che ha nel blocco di sinistra accanto. Attenzione a non confondere persone con nomi simili (es. SARA e SARAH, PAOLA e PAOLA L).
Ogni blocco ha 16 colonne orarie. L'intestazione è su due righe: in alto l'ora di inizio (7, 8, … 22), sotto l'ora di fine (8, 9, … 23). La colonna "7/8" è la fascia dalle 7:00 alle 8:00.
In ogni cella della riga c'è 1.0 (ora intera lavorata), 0.5 (mezz'ora lavorata) oppure niente. Alcune celle hanno sfondo colorato (azzurro/blu = GMN, verde = formazione, vedi eventuale legenda in fondo al foglio). Al posto degli orari può esserci un testo (RIPOSO, FERIE, CP, FNO, NON TIMBRI…), di solito nelle prime celle della riga.
Dopo le 16 colonne c'è la colonna ORE (bianca, sotto la cella rosa) con il totale delle ore del giorno per quella persona.
Per stabilire la colonna di una cella, guarda il numero dell'intestazione esattamente sopra di essa, nello stesso blocco; i numeri nelle celle sono allineati a destra della cella.`;
const GIORNO_ENUM = ['LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB', 'DOM'];
function schemaA() {
  const S = FB.Schema;
  return S.object({
    properties: {
      kw: S.integer({ description: 'numero della settimana (kw)' }),
      dal: S.string({ description: 'data DA: esattamente come scritta' }),
      legenda: S.array({ items: S.object({ properties: { colore: S.enumString({ enum: ['blu', 'verde', 'azzurro', 'altro'] }), testo: S.string() } }) }),
      totali: S.array({
        description: 'riga TOT. in fondo a ogni blocco giorno: 7 elementi, da LUN a DOM',
        items: S.object({ properties: { giorno: S.enumString({ enum: GIORNO_ENUM }), celle: S.string({ description: 'valori della riga TOT. sotto ciascuna colonna oraria, formato ora=valore separati da spazio, anche gli zeri. Es. "7=0 8=2 9=2.5 … 22=0"' }) } }),
      }),
      persone: S.array({
        description: 'tutte le persone, nell\'ordine in cui compaiono nel blocco LUN',
        items: S.object({
          properties: {
            nome: S.string({ description: 'nome per intero come scritto nella colonna NOME a sinistra' }),
            giorni: S.array({
              description: 'esattamente 7 elementi, da LUN a DOM',
              items: S.object({
                properties: {
                  giorno: S.enumString({ enum: GIORNO_ENUM }),
                  celle: S.string({ description: 'celle orarie NON vuote della riga, da sinistra a destra, nel formato ora=valore[colore] separate da spazio: ora = numero in alto nell\'intestazione della colonna (7..22), valore = 1 o 0.5, colore facoltativo: b blu, v verde, a azzurro, x altro. Es. "13=1 14=1 15=0.5 16=1". Vuoto se nessuna.' }),
                  nota: S.string({ description: 'testo scritto nella riga (RIPOSO, FERIE, CP…), vuoto se assente' }),
                  ore_totali: S.number({ description: 'numero nella colonna ORE di quella riga' }),
                  incerto: S.boolean({ description: 'true se anche solo una cella della riga non si legge con certezza' }),
                },
              }),
            }),
          },
        }),
      }),
    },
  });
}
function schemaB() {
  const S = FB.Schema;
  return S.object({
    properties: {
      kw: S.integer(), dal: S.string({ description: 'data DA: esattamente come scritta' }),
      persone: S.array({
        items: S.object({
          properties: {
            nome: S.string({ description: 'nome per intero come scritto nella colonna NOME a sinistra' }),
            giorni: S.array({
              description: 'esattamente 7 elementi, da LUN a DOM',
              items: S.object({
                properties: {
                  giorno: S.enumString({ enum: GIORNO_ENUM }),
                  stato: S.enumString({ enum: ['turno', 'riposo', 'ferie', 'altro', 'vuoto', 'illeggibile'] }),
                  entrata: S.string({ description: 'HH:MM, vuoto se non lavora' }),
                  uscita: S.string({ description: 'HH:MM, vuoto se non lavora' }),
                  ore_totali: S.number({ description: 'numero nella colonna ORE di quella riga' }),
                },
              }),
            }),
          },
        }),
      }),
    },
  });
}
// Una chiamata a Gemini, con nuovi tentativi se il servizio è occupato e, alla fine, un modello di riserva.
let AI_STATUS = null; // funzione per mostrare lo stato nell'anteprima
const sleep = ms => new Promise(r => setTimeout(r, ms));
function busyErr(e) { const m = String((e && (e.message || e.code)) || ''); return /\[(429|500|502|503|504) ?\]|overloaded|UNAVAILABLE|RESOURCE_EXHAUSTED|Deadline|timed? ?out|network|Failed to fetch/i.test(m) && !/\[(400|401|403|404) ?\]/.test(m); }
const NO_THINK = {}; // modelli che non accettano il livello di ragionamento
async function askOnce(prompt, schema, b64, mime, modelName) {
  const gc = { temperature: 0, responseMimeType: 'application/json', responseSchema: schema };
  const lvl = window.AI_THINKING === undefined ? 'LOW' : window.AI_THINKING;
  if (lvl && !NO_THINK[modelName]) gc.thinkingConfig = { thinkingLevel: lvl };
  const model = (window.__getModel || FB.getGenerativeModel)(AI, { model: modelName, generationConfig: gc }, { timeout: 170000 });
  try {
    const res = await model.generateContent([prompt, { inlineData: { data: b64, mimeType: mime } }]);
    return JSON.parse(res.response.text());
  } catch (e) {
    if (gc.thinkingConfig && /\b400\b/.test(String(e.message)) && /think/i.test(String(e.message))) { NO_THINK[modelName] = 1; return askOnce(prompt, schema, b64, mime, modelName); }
    throw e;
  }
}
async function askAI(prompt, schema, b64, mime, modelName) {
  const models = [modelName || window.AI_MODEL || 'gemini-3.8-flash'].concat(window.AI_FALLBACK || []);
  const waits = window.__aiWaits || [4000, 10000, 20000];
  let last = null;
  for (const m of models) {
    for (let t = 0; t <= waits.length; t++) {
      try { return await askOnce(prompt, schema, b64, mime, m); }
      catch (e) {
        last = e;
        if (!busyErr(e)) { if (m === models[0]) throw e; break; } // errore vero: sul modello principale si ferma, su quelli di riserva passa oltre
        if (t < waits.length) { AI_STATUS && AI_STATUS('Server AI sovraccarico, riprovo da solo tra ' + Math.round(waits[t] / 1000) + ' secondi…'); await sleep(waits[t]); }
      }
    }
    if (models.indexOf(m) < models.length - 1) AI_STATUS && AI_STATUS('Server AI ancora sovraccarico, provo con un modello di riserva…');
  }
  const err = new Error('Server AI sovraccarico, riprova tra qualche minuto'); err.cause = last; throw err;
}
async function readWithAI(b64, mime) {
  const pA = LAYOUT + `\n\nCOMPITO: leggi i turni di TUTTE le persone del planning. Per ogni persona e per ognuno dei 7 giorni elenca le celle orarie non vuote della sua riga, indicando per ciascuna l'ora di inizio della colonna (numero in alto nell'intestazione), il valore e il colore di sfondo se non è il giallo normale; riporta il testo eventuale e il totale ORE. Nei blocchi di destra usa la riga che sta alla stessa altezza del nome nel blocco di sinistra. Riporta anche la riga TOT. di ogni blocco (i totali per colonna oraria) e la legenda dei colori se presente. Non inventare nulla: se qualcosa non si legge con certezza metti incerto=true.`;
  const pB = LAYOUT + `\n\nCOMPITO: per TUTTE le persone del planning e per ognuno dei 7 giorni dimmi a che ora ENTRA e a che ora ESCE.
Regole: entrata = ora di inizio della prima cella piena della riga, più 30 minuti se quella cella contiene 0.5 (es. 0.5 nella colonna 13/14 → 13:30; 1.0 nella colonna 13/14 → 13:00). Uscita = ora di fine dell'ultima cella piena, meno 30 minuti se contiene 0.5 (es. 1.0 nella colonna 19/20 → 20:00; 0.5 nella colonna 20/21 → 20:30). Ignora le pause in mezzo.
Nei blocchi di destra usa la riga che sta alla stessa altezza del nome nel blocco di sinistra. Se nella riga c'è RIPOSO o FERIE indica lo stato; se la riga è vuota stato "vuoto". Se non riesci a leggere con certezza metti stato "illeggibile". Riporta anche il totale ORE della riga.`;
  // controllo indipendente dai pixel della foto (non usa l'AI): quali caselle sono piene
  let GR = null;
  if (/^image\//.test(mime) && window.GRIGLIA) { try { GR = await GRIGLIA.daImmagine(b64, mime); } catch (e) { GR = { ok: false, motivo: 'immagine non analizzabile' }; } }
  AI_STATUS && AI_STATUS('Prima lettura (casella per casella)…');
  const A = await askAI(pA, schemaA(), b64, mime);
  AI_STATUS && AI_STATUS('Seconda lettura (entrata e uscita)…');
  const B = await askAI(pB, schemaB(), b64, mime, window.AI_MODEL_B);
  const w = T.verifyTot(T.verify(T.weekFromAI(A), B), A.totali);
  return GR ? GRIGLIA.controlla(w, GR, T.H0) : w;
}

// ---------- BACKUP ----------
TABS.altro = {
  title: 'Backup',
  after() { loadAccessi(); },
  render() {
    const n = DB.settimane.length;
    return `<div class="card"><h2>Account</h2><div class="muted">${LOCAL ? 'Dati salvati solo su questo dispositivo.' : `Accesso come <b>${esc(USER ? (USER.email || USER.displayName) : '')}</b><br>`}${n} settimane caricate.<br>${SYNC.state === 'ok' ? 'Ultima sincronizzazione: ' + SYNC.at.toLocaleTimeString('it-IT') : SYNC.state === 'err' ? '<span class="neg">' + esc(SYNC.msg) + '</span>' : ''}</div>
      ${LOCAL ? '' : `<div class="row-btns" style="margin-top:10px"><button class="btn sec" onclick="syncNow().then(()=>{rerender();toast(SYNC.state==='ok'?'Sincronizzato':'Non sincronizzato')})">Sincronizza ora</button><button class="btn danger" onclick="logout()">Esci</button></div>
      <button class="btn sec block" style="margin-top:8px" onclick="showCopies()">Copie di sicurezza</button>`}</div>
    <div id="accessiBox"></div>
    <div class="card"><h2>Chi sei</h2><div class="muted" style="margin-bottom:10px">${ME() ? `Nel planning sei <b>${esc(nomeBello(ME()))}</b>: questi sono i turni messi in evidenza e gli unici che puoi correggere.` : 'Non hai ancora scelto il tuo nome.'}</div>
      <button class="btn sec block" onclick="chooseMe()">${ME() ? 'Cambia nome' : 'Scegli il tuo nome'}</button></div>
    <div class="card"><h2>Esporta</h2>
      <button class="btn block" onclick="exportIcs()">Aggiungi i miei turni al calendario (.ics)</button>
      <div class="muted" style="margin:6px 0 10px">Crea un file con tutti i turni da oggi in poi, da aprire con il calendario del telefono. Se poi un turno cambia, va aggiornato anche lì.</div>
      <button class="btn sec block" onclick="exportXlsx()">Esporta in Excel (.xlsx)</button>
      <button class="btn sec block" style="margin-top:8px" onclick="exportJson()">Esporta backup (.json)</button></div>
    <div class="card"><h2>Importa backup</h2><div class="muted" style="margin-bottom:10px">Sostituisce i turni (qui${LOCAL ? '' : ' e online'}) con quelli del file .json scelto. Gli allegati non sono nel backup.</div>
      <button class="btn sec block" onclick="importJson()">Importa backup (.json)</button></div>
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
window.addEventListener('online', syncNow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncNow(); if (TAB === 'home' && !STACK.length) rerender(); } });
if (!initFirebase()) render(); else document.getElementById('view').innerHTML = '<div class="empty">Caricamento…</div>';
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => { });
  // quando arriva una versione nuova dell'app, ricarica una volta per usarla subito
  let reloaded = false; const hadCtrl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded && !IMP) { reloaded = true; location.reload(); } });
}
