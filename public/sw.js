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
/** The music is not content-hashed (public/audio/*): its cache is named after a hash of those files, so it is NOT
 *  re-downloaded on every deploy, and a deploy that changes any audio file gets a fresh cache with the new files. */
const AUDIO_ID = '__AUDIO_ID__';
const AUDIO_CACHE = 'snowline-audio-' + AUDIO_ID;
const AUDIO_FILES = /*__AUDIO_FILES__*/ [];
/** page ids that have told us they are v2 pages (they never get navigated by the worker; they reload themselves
 *  when safe). Survives worker versions: it lives in its own cache, which activate() does not delete. */
const META_CACHE = 'grmeta-v2-clients';
const SCOPE = self.registration.scope;
const abs = (p) => new URL(p, SCOPE).href;
/** cache names used by Gate Rush v1 (git history: 301ec28 'gate-rush-v1', 5ffff50 'gate-rush-v2') */
const V1_CACHES = ['gate-rush-v1', 'gate-rush-v2'];
const isAudioCache = (k) => k.startsWith('snowline-audio-');
const isOwnCache = (k) => V1_CACHES.includes(k) || k.startsWith('snowline-');
/** a v2 page we have not heard from before answers the update message within this time; silent pages are v1 and
 *  get navigated. (Pages that already said hello are never navigated, so a slow page cannot be reloaded mid-stage.) */
const ACK_MS = 1500;
/** network-first HTML falls back to the cached shell after this long */
const HTML_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(abs(u), { cache: 'reload' })).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
  // music: only what the audio cache does not hold yet (nothing on a deploy that did not touch audio); a failure
  // here (offline, quota) must not fail the install, the files are then cached on first use
  if (AUDIO_FILES.length) event.waitUntil(precacheAudio().catch(() => undefined));
});

async function precacheAudio() {
  const c = await caches.open(AUDIO_CACHE);
  for (const f of AUDIO_FILES) {
    const url = abs(f);
    if (await c.match(url)) continue;
    try { await c.add(new Request(url, { cache: 'reload' })); } catch (_) { /* later, on use */ }
  }
}

async function loadV2Ids() {
  try {
    const hit = await (await caches.open(META_CACHE)).match(abs('./__v2-clients'));
    const ids = hit ? await hit.json() : [];
    return new Set(Array.isArray(ids) ? ids : []);
  } catch (_) { return new Set(); }
}

async function rememberV2(id) {
  if (!id) return;
  try {
    const ids = await loadV2Ids();
    if (ids.has(id)) return;
    ids.add(id);
    await (await caches.open(META_CACHE)).put(abs('./__v2-clients'), new Response(JSON.stringify([...ids].slice(-50))));
  } catch (_) { /* quota: the answer to the update message still protects this page */ }
}

// v2 pages say hello when they register; the worker remembers their ids
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'gr-sw-hello' && event.source && event.source.id) event.waitUntil(rememberV2(event.source.id));
});

/** Ask one page whether it is a v2 page; resolves its answer ({type:'gr-sw-ack', safe}) or null after ACK_MS. */
function ask(client, noWait) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => finish(e.data && e.data.type === 'gr-sw-ack' ? e.data : null);
    // a known v2 page gets the message but is not waited for (it may be busy rendering a stage)
    setTimeout(() => finish(null), noWait ? 0 : ACK_MS);
    try { client.postMessage({ type: 'gr-sw-activated', build: BUILD_ID }, [ch.port2]); } catch (_) { finish(null); }
  });
}

/** After an upgrade: v2 pages reload themselves when they are on a safe screen (never during a stage);
 *  pages that do not answer are v1 pages, which are navigated to the new build as before. */
async function updateClients() {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const wins = all.filter((c) => c.url.startsWith(SCOPE)); // never other projects' pages on the shared origin
  const known = await loadV2Ids();
  // a page that ever said hello / answered is a v2 page: the page alone decides when to reload (never mid-stage),
  // however late it answers. Only pages we have never heard from and that stay silent are v1 pages.
  const answers = await Promise.all(wins.map((c) => ask(c, known.has(c.id))));
  const ids = new Set([...known].filter((id) => wins.some((c) => c.id === id)));
  wins.forEach((c, i) => { if (answers[i]) ids.add(c.id); });
  if (ids.size !== known.size || answers.some(Boolean)) {
    try { await (await caches.open(META_CACHE)).put(abs('./__v2-clients'), new Response(JSON.stringify([...ids].slice(-50)))); } catch (_) { /* ignore */ }
  }
  wins.forEach((c, i) => {
    if (answers[i] || known.has(c.id)) return;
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
      const stale = keys.filter((k) => isOwnCache(k) && k !== CACHE && !isAudioCache(k));
      // the music cache lives across builds: only an audio cache of OTHER audio content is dropped
      const oldAudio = keys.filter((k) => isAudioCache(k) && k !== AUDIO_CACHE);
      await Promise.all([...stale, ...oldAudio].map((k) => caches.delete(k)));
      await self.clients.claim();
      // Only an upgrade (older Gate Rush cache existed) updates open pages; a first-ever install does not.
      // This runs once per worker activation, so it cannot loop.
      if (stale.length > 0) await updateClients();
    })(),
  );
});

/** Store a response; a failed put (quota, private mode) must never fail the response itself. */
async function put(req, res, cacheName = CACHE) {
  if (res && res.ok && res.type === 'basic') {
    try {
      const c = await caches.open(cacheName);
      await c.put(req, res.clone());
    } catch (_) { /* serve anyway */ }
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

async function cacheFirst(req, cacheName = CACHE) {
  const hit = await caches.match(req, { cacheName });
  if (hit) return hit;
  return put(req, await fetch(req), cacheName);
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
  if (url.pathname.includes('/audio/') && /\.(m4a|json)$/.test(url.pathname)) { event.respondWith(cacheFirst(req, AUDIO_CACHE)); return; }
  if (url.pathname.includes('/assets/')) { event.respondWith(cacheFirst(req)); return; }
  event.respondWith(staleWhileRevalidate(event, req));
});
