/* Gate Rush v2 (ゆきのとりで) service worker.
 * Same URL/scope as the v1 worker (./sw.js, scope ./) so existing installs update in place.
 * The BUILD_ID and PRECACHE placeholders below are replaced at build time by swBuildPlugin in vite.config.ts,
 * so every deploy changes the bytes of this file and triggers the browser's update check.
 *
 * The origin (satoki252595.github.io) is shared with other GitHub Pages projects: this worker only ever touches
 * Gate Rush caches (v1's 'gate-rush-v1' / 'gate-rush-v2' and its own 'snowline-*') and only Gate Rush pages
 * (clients under its scope). */
const BUILD_ID = '__BUILD_ID__';
const CACHE = 'snowline-' + BUILD_ID;
const PRECACHE = /*__PRECACHE__*/ ['./'];
const SCOPE = self.registration.scope;
const abs = (p) => new URL(p, SCOPE).href;
/** cache names used by Gate Rush v1 (git history: 301ec28 'gate-rush-v1', 5ffff50 'gate-rush-v2') */
const V1_CACHES = ['gate-rush-v1', 'gate-rush-v2'];
const isOwnCache = (k) => V1_CACHES.includes(k) || k.startsWith('snowline-');
/** a v2 page answers the update message within this time; silent pages are v1 and get navigated */
const ACK_MS = 500;
/** network-first HTML falls back to the cached shell after this long */
const HTML_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(abs(u), { cache: 'reload' })).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

/** Ask one page whether it is a v2 page; resolves its answer ({type:'gr-sw-ack', safe}) or null after ACK_MS. */
function ask(client) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => finish(e.data && e.data.type === 'gr-sw-ack' ? e.data : null);
    setTimeout(() => finish(null), ACK_MS);
    try { client.postMessage({ type: 'gr-sw-activated', build: BUILD_ID }, [ch.port2]); } catch (_) { finish(null); }
  });
}

/** After an upgrade: v2 pages reload themselves when they are on a safe screen (never during a stage);
 *  pages that do not answer are v1 pages, which are navigated to the new build as before. */
async function updateClients() {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const wins = all.filter((c) => c.url.startsWith(SCOPE)); // never other projects' pages on the shared origin
  const answers = await Promise.all(wins.map(ask));
  wins.forEach((c, i) => {
    if (answers[i]) return;
    // Fire-and-forget: awaiting navigate() inside waitUntil would deadlock, because the navigation's
    // fetch event cannot be dispatched until this worker finishes activating.
    try { c.navigate(c.url).catch(() => undefined); } catch (_) { /* ignore */ }
  });
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Remove the older Gate Rush caches only (v1's and previous v2 builds'); other projects' caches stay.
      const keys = await caches.keys();
      const stale = keys.filter((k) => isOwnCache(k) && k !== CACHE);
      await Promise.all(stale.map((k) => caches.delete(k)));
      await self.clients.claim();
      // Only an upgrade (older Gate Rush cache existed) updates open pages; a first-ever install does not.
      // This runs once per worker activation, so it cannot loop.
      if (stale.length > 0) await updateClients();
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

/** cache key of an HTML page: the game shell ('./', './index.html', any query) is stored as './index.html' */
function htmlKey(url) {
  const u = new URL(url);
  u.search = '';
  u.hash = '';
  return u.href === SCOPE || u.href === abs('./index.html') ? abs('./index.html') : u.href;
}

async function cachedHTML(key) {
  return (
    (await caches.match(key, { cacheName: CACHE })) ||
    (await caches.match(abs('./index.html'), { cacheName: CACHE })) ||
    (await caches.match(abs('./'), { cacheName: CACHE }))
  );
}

/** Network first (fresh deploys win), but a stalled network ("lie-fi") falls back to the cached page after
 *  HTML_TIMEOUT_MS; the network answer still refreshes the cache in the background. */
function networkFirstHTML(event, req) {
  const key = htmlKey(req.url);
  // cache:'reload' bypasses the HTTP cache (GitHub Pages sends max-age=600).
  const net = fetch(new Request(req.url, { cache: 'reload', credentials: req.credentials, headers: req.headers })).then(async (res) => {
    if (res.ok && res.type === 'basic') {
      try { const c = await caches.open(CACHE); await c.put(key, res.clone()); } catch (_) { /* quota: serve anyway */ }
    }
    return res;
  });
  event.waitUntil(net.catch(() => undefined));
  return (async () => {
    let timer;
    const slow = new Promise((r) => { timer = setTimeout(() => r('timeout'), HTML_TIMEOUT_MS); });
    try {
      const first = await Promise.race([net, slow]);
      if (first !== 'timeout') return first;
      return (await cachedHTML(key)) || (await net);
    } catch (err) {
      const hit = await cachedHTML(key);
      if (hit) return hit;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  })();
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
  if (isHTML) { event.respondWith(networkFirstHTML(event, req)); return; }
  if (url.pathname.includes('/assets/')) { event.respondWith(cacheFirst(req)); return; }
  event.respondWith(staleWhileRevalidate(event, req));
});
