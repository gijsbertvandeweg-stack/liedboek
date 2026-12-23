// Liedboek service worker: maakt de app offline bruikbaar en ontvangt gedeelde bestanden
const CACHE = 'liedboek-v65';
const SHELL = [
  './', './index.html', './manifest.json', './chords.json',
  './icon.svg', './icoon-noot-192.png', './icoon-noot-512.png', './icoon-noot-maskable-512.png', './apple-touch-icon.png',
  './vendor/pdf.min.js', './vendor/pdf.worker.min.js', './vendor/inter-latin.woff2',
  './vendor/bricolage.woff2', './vendor/bricolage-ext.woff2', './vendor/atkinson-400.woff2', './vendor/atkinson-700.woff2', './vendor/atkinson-400-italic.woff2',
  './vendor/atkinson-ext-400.woff2', './vendor/atkinson-ext-700.woff2',
];

self.addEventListener('install', e => {
  // no-cache: altijd bij de server navragen, anders komt een oud bestand uit de browsercache in de nieuwe versie terecht
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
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
    const items = [], start = Date.now(); // het volgnummer houdt de volgorde van delen vast
    for (const f of fd.getAll('files')) {
      if (f && typeof f === 'object' && 'arrayBuffer' in f) {
        items.push({ id: start + '-' + String(items.length).padStart(5, '0') + '-' + Math.random(), name: f.name || 'gedeeld-bestand', type: f.type || '', data: f }); // als bestand bewaren: een grote zip past niet in het geheugen
      }
    }
    const text = ['title', 'text', 'url'].map(k => fd.get(k)).filter(v => typeof v === 'string' && v.trim()).join('\n');
    if (!items.length && text) items.push({ id: Date.now() + '-t', text });
    await new Promise((res, rej) => {
      const t = db.transaction('items', 'readwrite');
      items.forEach(i => t.objectStore('items').put(i));
      t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); // afgebroken = opslag vol
    });
  } catch (err) { /* toch doorsturen naar de app */ }
  return Response.redirect(new URL('./#/inbox', self.registration.scope).href, 303);
}

// ---- De pagina zelf ----
// Eerst netwerk (nieuwste versie). Komt die niet snel en helemaal binnen (geen internet, trage wifi, serverfout),
// dan opent de bewaarde versie. Alleen een goede, volledige pagina vervangt de bewaarde versie.
const WAIT = 2500, SCOPE = new URL(self.registration.scope).pathname;
async function freshPage(req) {
  const res = await fetch(req); if (!res.ok) return res;
  const page = new Response(await res.blob(), { headers: { 'Content-Type': res.headers.get('Content-Type') || 'text/html; charset=utf-8' } });
  try { await (await caches.open(CACHE)).put('./index.html', page.clone()); } catch (err) { /* opslag vol: de pagina gewoon tonen */ }
  return page;
}
async function openPage(net) {
  const saved = await caches.match('./index.html');
  if (!saved) return net;
  const slow = new Promise(r => setTimeout(r, WAIT));
  const res = await Promise.race([net.catch(() => null), slow]);
  return res && res.ok ? res : saved;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) { e.respondWith(handleShare(req)); return; }
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  if (req.mode === 'navigate' && [SCOPE, SCOPE + 'index.html'].includes(url.pathname)) {
    const net = freshPage(req);
    e.respondWith(openPage(net));
    e.waitUntil(net.catch(() => { })); // een trage nieuwe versie mag op de achtergrond nog binnenkomen, voor de volgende keer
    return;
  }
  // Overige bestanden: eerst cache, dan netwerk
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })));
});
