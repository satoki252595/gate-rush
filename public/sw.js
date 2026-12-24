/* Gate Rush v3 (ゲートラッシュ) service worker.
 * Same URL / scope as the v1 and v2 workers (./sw.js, scope ./), so installed copies of the live game update in place.
 * BUILD_ID, PRECACHE, AUDIO_ID and AUDIO_FILES are replaced at build time by swBuildPlugin in vite.config.ts; every
 * deploy changes the bytes of this file and so triggers the browser's update check.
 *
 * The origin (satoki252595.github.io) is shared with other GitHub Pages projects: this worker only ever touches Gate
 * Rush caches and Gate Rush pages (clients under its scope).
 *
 * Update protocol (unchanged since v2, so the LIVE v2 pages understand it): when a new build activates it posts
 * {type:'gr-sw-activated', build} to every page. A v2 or v3 page answers {type:'gr-sw-ack'} and reloads ITSELF, only on a
 * safe screen (never in the middle of a stage). A page that never said hello and does not answer within ACK_MS is a v1
 * page; the worker navigates it, as v2 did. A v3 page that is already this build ignores the message. */
const BUILD_ID = '__BUILD_ID__';
const CACHE = 'gaterush-' + BUILD_ID;
const PRECACHE = /*__PRECACHE__*/ ['./'];
/** The music and the sfx samples are not content-hashed (public/audio/*): their cache is named after a hash of those
 *  files, so a deploy that does not touch audio keeps the player's copy and one that does gets a fresh cache. */
const AUDIO_ID = '__AUDIO_ID__';
const AUDIO_CACHE = 'gaterush-audio-' + AUDIO_ID;
const AUDIO_FILES = /*__AUDIO_FILES__*/ [];
/** ids of pages that said hello (v2 / v3 pages: never navigated by the worker). Lives across builds. */
const META_CACHE = 'gaterush-meta';
const SCOPE = self.registration.scope;
const abs = (p) => new URL(p, SCOPE).href;
/** the absolute URLs of this build's own files (no query) */
const PRE_SET = new Set(PRECACHE.map((u) => abs(u)));
/** every cache a Gate Rush build ever made: v1 ('gate-rush-v1' / 'gate-rush-v2'), the live v2 ('snowline-<id>'), the
 *  unreleased v2 branch ('snowline-audio-<id>', 'grmeta-v2-clients') and v3 ('gaterush-...') */
const LEGACY = ['gate-rush-v1', 'gate-rush-v2', 'grmeta-v2-clients'];
const isOwnCache = (k) => LEGACY.includes(k) || k.startsWith('snowline-') || (k.startsWith('gaterush-') && k !== META_CACHE);
/** a page we have not heard from before answers the update message within this time; silent pages are v1 */
const ACK_MS = 1500;
/** network-first HTML falls back to the cached page after this long */
const HTML_TIMEOUT_MS = 3000;

// (U1 B4) the install waits for the shell only: the music and the sfx (11 files, about 2.9 MB) never hold back the update
// of the game itself. They fill in after the activation (fillAudio: started on activation and again by every page's hello,
// whose message event keeps the worker alive while it runs), and each file is also cached on its first use (audioFirst).
// A deploy that does not touch the audio keeps the player's audio cache as it is (same AUDIO_ID: nothing to download).
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.all(PRECACHE.map((u) => c.add(new Request(abs(u), { cache: 'reload' })).catch(() => undefined))))
      .then(() => self.skipWaiting()),
  );
});

let audioFill = null;
/** fetch what the audio cache does not hold yet (one run at a time); once it holds every file, older Gate Rush audio
 *  caches (another AUDIO_ID: the audio changed) are removed - until then they are kept as the offline fallback */
function fillAudio() {
  if (!AUDIO_FILES.length) return Promise.resolve();
  if (!audioFill) {
    audioFill = (async () => {
      const c = await caches.open(AUDIO_CACHE);
      let all = true;
      for (const f of AUDIO_FILES) {
        const url = abs(f);
        try {
          if (await c.match(url)) continue;
          await c.add(new Request(url, { cache: 'reload' }));
        } catch (_) { all = false; /* offline or quota: later, on use or at the next hello */ }
      }
      if (all) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('gaterush-audio-') && k !== AUDIO_CACHE).map((k) => caches.delete(k)));
      }
    })().catch(() => undefined).finally(() => { audioFill = null; });
  }
  return audioFill;
}

async function loadKnownIds() {
  try {
    const hit = await (await caches.open(META_CACHE)).match(abs('./__clients'));
    const ids = hit ? await hit.json() : [];
    return new Set(Array.isArray(ids) ? ids : []);
  } catch (_) { return new Set(); }
}
async function saveKnownIds(ids) {
  try { await (await caches.open(META_CACHE)).put(abs('./__clients'), new Response(JSON.stringify([...ids].slice(-50)))); } catch (_) { /* quota */ }
}

// v2 (branch builds) and v3 pages say hello when they register; the worker remembers their ids. A v3 page that sees
// its controller change asks this worker its build (gr-sw-build), so a page that is already this build does not reload.
self.addEventListener('message', (event) => {
  const d = event.data;
  if (d && d.type === 'gr-sw-build' && event.ports && event.ports[0]) { try { event.ports[0].postMessage({ type: 'gr-sw-build', build: BUILD_ID }); } catch (_) { /* ignore */ } return; }
  if (d && d.type === 'gr-sw-hello' && event.source && event.source.id) {
    event.waitUntil(loadKnownIds().then((ids) => { if (!ids.has(event.source.id)) { ids.add(event.source.id); return saveKnownIds(ids); } return undefined; }));
    // (U1 B4) a page is open: the audio fills in now if it is not complete (the message keeps the worker alive)
    if (self.registration.active && self.registration.active.state === 'activated') event.waitUntil(fillAudio());
  }
});

/** Ask one page whether it is a v2 / v3 page; resolves its answer ({type:'gr-sw-ack', ...}) or null. */
function ask(client, noWait) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => finish(e.data && e.data.type === 'gr-sw-ack' ? e.data : null);
    // a known page gets the message but is not waited for (it may be busy rendering a stage)
    setTimeout(() => finish(null), noWait ? 0 : ACK_MS);
    try { client.postMessage({ type: 'gr-sw-activated', build: BUILD_ID }, [ch.port2]); } catch (_) { finish(null); }
  });
}

/** After an upgrade: v2 / v3 pages reload themselves on a safe screen (never during a stage); pages that never said
 *  hello and do not answer are v1 pages, which are navigated to the new build. */
async function updateClients() {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const wins = all.filter((c) => c.url.startsWith(SCOPE)); // never other projects' pages on the shared origin
  const known = await loadKnownIds();
  const answers = await Promise.all(wins.map((c) => ask(c, known.has(c.id))));
  const ids = new Set([...known].filter((id) => wins.some((c) => c.id === id)));
  wins.forEach((c, i) => { if (answers[i]) ids.add(c.id); });
  await saveKnownIds(ids);
  wins.forEach((c, i) => {
    if (answers[i] || known.has(c.id)) return;
    // fire-and-forget: awaiting navigate() inside waitUntil would deadlock (the navigation's fetch event waits for
    // this worker to finish activating)
    try { c.navigate(c.url).catch(() => undefined); } catch (_) { /* ignore */ }
  });
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // remove the older Gate Rush caches only (other projects' caches stay); the audio cache of the SAME audio content
      // and the page-id memo survive. (U1 B4) An older audio cache (the audio changed) is kept until this build's audio
      // cache is complete (fillAudio removes it then): it is the offline fallback meanwhile.
      const keys = await caches.keys();
      const stale = keys.filter((k) => isOwnCache(k) && k !== CACHE && k !== AUDIO_CACHE);
      await Promise.all(stale.filter((k) => !k.startsWith('gaterush-audio-')).map((k) => caches.delete(k)));
      await self.clients.claim();
      // only an upgrade (an older Gate Rush build cache existed) updates open pages; a first install does not.
      // This runs once per worker activation, so it cannot loop.
      if (stale.some((k) => !k.startsWith('gaterush-audio-'))) await updateClients();
    })(),
  );
  // (U1 B4) the audio fills in after the activation, without holding it (the pages' hellos keep it going)
  fillAudio();
});

/** Store a response; a failed put (quota, private mode) must never fail the response itself. */
async function put(req, res, cacheName = CACHE) {
  if (res && res.ok && res.type === 'basic') {
    try { const c = await caches.open(cacheName); await c.put(req, res.clone()); } catch (_) { /* serve anyway */ }
  }
  return res;
}

/** cache key of an HTML page (query and hash dropped): the game shell ('./', './index.html', './?dbg=1') is './index.html' */
function htmlKey(url) {
  const u = new URL(url);
  u.search = '';
  u.hash = '';
  return u.href === SCOPE || u.href === abs('./index.html') ? abs('./index.html') : u.href;
}

/** (U1 B4) guarded like every other cache read: a cache that cannot be read is a miss */
async function cachedHTML(key) {
  return (
    (await cachedOrNull(key, { cacheName: CACHE })) ||
    (key === abs('./index.html') ? (await cachedOrNull(abs('./'), { cacheName: CACHE })) : null) ||
    undefined
  );
}

/** Network first (fresh deploys win), but a stalled network ("lie-fi") falls back to the cached page after
 *  HTML_TIMEOUT_MS; the network answer still refreshes the cache in the background. */
function networkFirstHTML(event, req) {
  const key = htmlKey(req.url);
  // cache:'reload' bypasses the HTTP cache (GitHub Pages sends max-age=600)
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

/** (R1.1 B6) a cache that cannot be read (storage evicted, a broken entry) is a miss: the request goes to the network */
async function cachedOrNull(req, opts) {
  try { return (await caches.match(req, opts)) || null; } catch { return null; }
}

async function cacheFirst(req, cacheName = CACHE) {
  const hit = await cachedOrNull(req, { cacheName });
  if (hit) return hit;
  return put(req, await fetch(req), cacheName);
}

async function staleWhileRevalidate(event, req) {
  const hit = await cachedOrNull(req, { cacheName: CACHE });
  const net = fetch(req).then((res) => put(req, res)).catch(() => undefined);
  if (hit) { event.waitUntil(net); return hit; }
  return (await net) || Response.error();
}

/** the audio manifest asks for no-cache (fetch(..., {cache:'no-cache'})): match it without its query/vary. (U1 B4) Not in
 *  this build's audio cache yet and no network: an older Gate Rush audio cache still holding the file answers */
async function audioFirst(req) {
  const o = { ignoreSearch: true, ignoreVary: true };
  const hit = await cachedOrNull(req.url, { cacheName: AUDIO_CACHE, ...o });
  if (hit) return hit;
  try {
    // (U1) revalidated with the server, never taken from the HTTP cache as it is: after a deploy that changed the music,
    // the browser's HTTP cache (Pages: max-age=600) may still hold the OLD file under the same URL for 10 minutes
    return await put(new Request(req.url), await fetch(new Request(req.url, { cache: 'no-cache', credentials: req.credentials })), AUDIO_CACHE);
  } catch (err) {
    let keys = [];
    try { keys = (await caches.keys()).filter((k) => k.startsWith('gaterush-audio-') && k !== AUDIO_CACHE); } catch (_) { /* none */ }
    for (const k of keys) { const old = await cachedOrNull(req.url, { cacheName: k, ...o }); if (old) return old; }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!req.url.startsWith(SCOPE)) return; // other projects on the shared origin
  if (url.pathname.endsWith('/sw.js')) return; // the browser handles the worker script itself
  if (req.headers.has('range')) return; // media range requests go straight to the network
  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  if (isHTML) { event.respondWith(networkFirstHTML(event, req)); return; }
  if (url.pathname.includes('/audio/') && /\.(m4a|json)$/.test(url.pathname)) { event.respondWith(audioFirst(req)); return; }
  // (R1) only this build's own files are cached (so a page of an OLDER build still open in a tab cannot put its files
  // into this build's cache); anything else goes to the network untouched
  const bare = url.origin + url.pathname;
  if (!PRE_SET.has(bare)) return;
  if (url.pathname.includes('/assets/')) { event.respondWith(cacheFirst(req)); return; }
  event.respondWith(staleWhileRevalidate(event, req));
});
