// Cache dell'app per l'uso offline. I dati non passano da qui (vanno a Firebase).
const CACHE = 'turni-v25';
const FILES = ['./', 'index.html', 'app.js', 'style.css', 'config.js', 'turni.js', 'griglia.js', 'lettore-modelli.js', 'lettore.js', 'pdfturni.js', 'manifest.json', 'icona-dm-192.png', 'icona-dm-512.png', 'logo.png',
  'lib/xlsx.full.min.js', 'lib/firebase.min.js', 'lib/pdf.min.mjs', 'lib/pdf.worker.min.mjs'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Rete prima (così gli aggiornamenti arrivano subito), cache se offline.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  // no-cache: chiede sempre al server se c'è una versione nuova (evita la cache HTTP di GitHub Pages)
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
