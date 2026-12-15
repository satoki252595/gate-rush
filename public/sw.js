const CACHE = 'gate-rush-v2';
const URLS = ['./', './index.html', './manifest.webmanifest', './audio/tracks.json', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/favicon.png', './icons/icon-maskable-512.png', './art/hero-keyart.jpg', './art/victory-emblem.jpg', './art/defeat-emblem.jpg', './textures/floor-tile.jpg', './textures/wall-tile.jpg', './textures/snow-tile.jpg'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(URLS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; }).catch(() => caches.match('./index.html'))));
});
