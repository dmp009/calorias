// Al cambiar cualquier archivo de la app, subir la versión.
const CACHE = 'calorias-v25';
const FILES = ['./', './index.html', './style.css', './app.js', './core.js', './foods.js', './ideas.js', './photos.js', './manifest.webmanifest',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  './img/wrap.webp', './img/wrap-mini.webp',
  './img/arepa.webp', './img/arepa-mini.webp',
  './img/pasta.webp', './img/pasta-mini.webp',
  './img/salmon.webp', './img/salmon-mini.webp',
  './img/pescado.webp', './img/pescado-mini.webp',
  './img/atun.webp', './img/atun-mini.webp',
  './img/lentejas.webp', './img/lentejas-mini.webp',
  './img/pollo.webp', './img/pollo-mini.webp',
  './img/carne.webp', './img/carne-mini.webp',
  './img/cerdo.webp', './img/cerdo-mini.webp',
  './img/huevo.webp', './img/huevo-mini.webp',
  './img/frijoles.webp', './img/frijoles-mini.webp',
  './img/avena.webp', './img/avena-mini.webp',
  './img/yogur.webp', './img/yogur-mini.webp',
  './img/ensalada.webp', './img/ensalada-mini.webp',
  './img/papas-fritas.webp', './img/papas-fritas-mini.webp',
  './img/arroz.webp', './img/arroz-mini.webp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('calorias-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Solo archivos propios; las respuestas de Open Food Facts nunca pasan por la caché.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE)
    .then(c => c.match(e.request, { ignoreSearch: true }))
    .then(hit => hit || fetch(e.request)));
});
