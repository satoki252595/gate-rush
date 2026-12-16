/* Gate Rush v2 (ゆきのとりで) service worker.
 * Same URL/scope as the v1 worker (./sw.js, scope ./) so existing installs update in place.
 * The BUILD_ID and PRECACHE placeholders below are replaced at build time by swBuildPlugin in vite.config.ts,
 * so every deploy changes the bytes of this file and triggers the browser's update check. */
const BUILD_ID = '__BUILD_ID__';
const CACHE = 'snowline-' + BUILD_ID;
const PRECACHE = /*__PRECACHE__*/ ['./'];
const SCOPE = self.registration.scope;
const abs = (p) => new URL(p, SCOPE).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(abs(u), { cache: 'reload' })).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Remove EVERY cache that is not this build's (includes v1's 'gate-rush-v2').
      const keys = await caches.keys();
      const stale = keys.filter((k) => k !== CACHE);
      await Promise.all(stale.map((k) => caches.delete(k)));
      await self.clients.claim();
      // Only an upgrade (older cache existed) reloads open pages; a first-ever install does not.
      // This runs once per worker activation, so it cannot loop.
      if (stale.length > 0) {
        const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        // Fire-and-forget: awaiting navigate() inside waitUntil would deadlock, because the navigation's
        // fetch event cannot be dispatched until this worker finishes activating.
        wins.forEach((c) => {
          try { c.navigate(c.url).catch(() => undefined); } catch (_) { /* ignore */ }
        });
      }
    })(),
  );
});

async function put(req, res) {
  if (res && res.ok && res.type === 'basic') {
    const c = await caches.open(CACHE);
    await c.put(req, res.clone());
  }
  return res;
}

async function networkFirstHTML(req) {
  try {
    // cache:'reload' bypasses the HTTP cache (GitHub Pages sends max-age=600).
    const res = await fetch(new Request(req.url, { cache: 'reload', credentials: req.credentials, headers: req.headers }));
    if (res.ok) {
      const c = await caches.open(CACHE);
      await c.put(abs('./index.html'), res.clone());
    }
    return res;
  } catch (err) {
    const hit = (await caches.match(abs('./index.html'), { cacheName: CACHE })) || (await caches.match(abs('./'), { cacheName: CACHE }));
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req) {
  const hit = await caches.match(req, { cacheName: CACHE });
  if (hit) return hit;
  return put(req, await fetch(req));
}

async function staleWhileRevalidate(event, req) {
  const hit = await caches.match(req, { cacheName: CACHE });
  const net = fetch(req).then((res) => put(req, res)).catch(() => undefined);
  if (hit) { event.waitUntil(net); return hit; }
  return (await net) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return; // always let the browser handle the worker script itself
  if (req.headers.has('range')) return; // media range requests go straight to the network
  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  if (isHTML) { event.respondWith(networkFirstHTML(req)); return; }
  if (url.pathname.includes('/assets/')) { event.respondWith(cacheFirst(req)); return; }
  event.respondWith(staleWhileRevalidate(event, req));
});
