// Liedboek service worker: maakt de app offline bruikbaar en ontvangt gedeelde bestanden
const CACHE = 'liedboek-v39';
const SHELL = [
  './', './index.html', './manifest.json', './chords.json',
  './icon.svg', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
  './vendor/pdf.min.js', './vendor/pdf.worker.min.js', './vendor/inter-latin.woff2',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// ---- Postvak voor bestanden die via "Delen" binnenkomen ----
function openInbox() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('liedboek-inbox', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function handleShare(request) {
  try {
    const fd = await request.formData();
    const db = await openInbox();
    const items = [];
    for (const f of fd.getAll('files')) {
      if (f && typeof f === 'object' && 'arrayBuffer' in f) {
        items.push({ id: Date.now() + '-' + Math.random(), name: f.name || 'gedeeld-bestand', type: f.type || '', data: f }); // als bestand bewaren: een grote zip past niet in het geheugen
      }
    }
    const text = ['title', 'text', 'url'].map(k => fd.get(k)).filter(v => typeof v === 'string' && v.trim()).join('\n');
    if (!items.length && text) items.push({ id: Date.now() + '-t', text });
    await new Promise((res, rej) => {
      const t = db.transaction('items', 'readwrite');
      items.forEach(i => t.objectStore('items').put(i));
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
  } catch (err) { /* toch doorsturen naar de app */ }
  return Response.redirect(new URL('./#/inbox', self.registration.scope).href, 303);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) { e.respondWith(handleShare(req)); return; }
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  // Pagina zelf: eerst netwerk (nieuwste versie), zonder internet uit de cache
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return res;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  // Overige bestanden: eerst cache, dan netwerk
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
