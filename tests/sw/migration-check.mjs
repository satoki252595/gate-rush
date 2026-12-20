// Service-worker update checks: v1 -> v2 migration and v2 -> v2b update.
//   node tests/sw/migration-check.mjs [--browser chromium|webkit] [--skip-build] [--dist DIR] [--skip-mirror]
//        [--v1 DIR] [--out DIR] [--port 5191]
// Mirrors production v1 to <out>/v1-prod/ (or uses --v1), builds v2 (npm run build) unless --skip-build/--dist, makes a
// "v2b" copy with a different build id, serves all three on ONE origin via tests/sw/swap-server.mjs and drives a
// persistent Playwright context through:
//   1. v1 visit (+ a cache of ANOTHER project on the same origin, as on satoki252595.github.io)
//   2. v1 -> v2 takeover of a returning visitor and of a tab left open; only Gate Rush caches are deleted
//   3. HTML network-first, offline shell, and the ~3 s timeout to the cached shell on a stalled network
//   4. v2 -> v2b: a page in the middle of a stage (__dbg.mode 'play') is NOT reloaded; a page on the title is;
//      the playing page updates as soon as it reaches a safe screen (stage select)
//   5. the save (localStorage 'grs3', a known value written on the v1 page) survives v1 -> v2 and v2 -> v2b -> v2c
//   6. music: cached on install (own cache, named after the audio content), served from cache offline (second visit works
//      with sound) and NOT downloaded again by a deploy that did not touch audio
//   7. slow ack: a v2 page whose main thread is blocked for 3.5 s while an update arrives (it answers far later than the
//      worker's ack window) and that is mid-stage is not reloaded; it updates once it reaches a safe screen
// Artefacts: <out>/<browser>-*.png and <browser>-log.json (out = --out, else $GR_QA_DIR/sw, else .scratch/gamebot-qa/v2/sw).
// Exit code 1 on any failed assertion.
import { chromium, webkit } from 'playwright';
import { execSync } from 'node:child_process';
import { cpSync, symlinkSync, mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSwapServer } from './swap-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const OUT = resolve(opt('out', join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'sw')));
const V1_DIR = resolve(opt('v1', join(OUT, 'v1-prod')));
const PROD = 'https://satoki252595.github.io/gate-rush/';
const browserName = opt('browser', 'chromium');
const port = Number(opt('port', browserName === 'webkit' ? 5192 : 5191));
const ORIGIN = `http://localhost:${port}`;
const URL_ = `${ORIGIN}/gate-rush/`;
const OTHER = 'other-project-v1'; // a cache owned by another GitHub Pages project on the same origin
mkdirSync(OUT, { recursive: true });

const results = [];
const log = [];
const t0 = Date.now();
const note = (m, extra) => { const e = { t: Date.now() - t0, m, ...(extra ? { extra } : {}) }; log.push(e); console.log(`[${e.t}ms] ${m}`); };
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}

// ---------- a. mirror production v1 ----------
async function mirror() {
  mkdirSync(V1_DIR, { recursive: true });
  const get = async (rel) => {
    const r = await fetch(new URL(rel, PROD), { cache: 'no-store' });
    if (!r.ok) { note(`mirror skip ${rel} (${r.status})`); return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    const clean = rel.replace(/^\.\//, '').replace(/\/$/, '');
    const name = clean === '' ? 'index.html' : clean;
    mkdirSync(dirname(join(V1_DIR, name)), { recursive: true });
    writeFileSync(join(V1_DIR, name), buf);
    return buf;
  };
  const html = (await get('./index.html')).toString('utf8');
  const sw = (await get('./sw.js')).toString('utf8');
  const m = sw.match(/const URLS = (\[[^\]]*\])/);
  if (!m) throw new Error('production is no longer v1 (no URLS list in sw.js): pass --skip-mirror --v1 <saved v1 mirror>');
  const list = JSON.parse(m[1].replace(/'/g, '"'));
  const refs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((x) => x[1]);
  const all = [...new Set([...refs, ...list])].filter((u) => u !== './');
  for (const u of all) await get(u);
  const tracks = join(V1_DIR, 'audio/tracks.json');
  if (existsSync(tracks)) {
    const files = [...readFileSync(tracks, 'utf8').matchAll(/"([^"]+\.(?:m4a|mp3|ogg))"/g)].map((x) => x[1]);
    for (const f of files) await get('./audio/' + f.replace(/^(\.\/)?(audio\/)?/, ''));
  }
  // any /assets referenced from the main bundle (lazy chunks)
  for (const x of html.matchAll(/\.\/assets\/[^"]+\.js/g)) {
    const js = readFileSync(join(V1_DIR, x[0].slice(2)), 'utf8');
    for (const c of js.matchAll(/assets\/([\w.-]+\.(?:js|css|png|jpg|m4a|mp3))/g)) await get('./assets/' + c[1]);
  }
  note('mirrored v1-prod', { files: all.length, swUrls: list.length });
  writeFileSync(join(OUT, 'v1-prod-files.json'), JSON.stringify(all, null, 1));
}

/** a second v2 deploy: same files, different build id (cache name) and a visible marker in the HTML */
function makeV2b(v2Dir, buildId, suffix = 'b') {
  const dir = join(OUT, `${browserName}-v2${suffix}-dist`);
  rmSync(dir, { recursive: true, force: true });
  cpSync(v2Dir, dir, { recursive: true });
  const sw = readFileSync(join(dir, 'sw.js'), 'utf8').replace(`const BUILD_ID = '${buildId}'`, `const BUILD_ID = '${buildId}${suffix}'`);
  writeFileSync(join(dir, 'sw.js'), sw);
  const html = readFileSync(join(dir, 'index.html'), 'utf8').replace('name="gr-build" content="v2"', `name="gr-build" content="v2${suffix}"`);
  writeFileSync(join(dir, 'index.html'), html);
  return dir;
}

// ---------- helpers ----------
const kind = (title) => (/Snow Line/.test(title) ? 'v2' : 'v1');
async function state(p) { return Promise.race([state_(p), new Promise((_, rej) => setTimeout(() => rej(new Error('state timeout')), 3000))]); }
async function state_(p) {
  return p.evaluate(async () => ({
    title: document.title,
    meta: document.querySelector('meta[name="gr-build"]')?.content || null,
    controlled: !!navigator.serviceWorker.controller,
    ctrlUrl: navigator.serviceWorker.controller?.scriptURL || null,
    caches: (await caches.keys()).sort(),
    marker: window.__marker ?? null,
    mode: window.__dbg ? window.__dbg.mode : null,
    t: window.__dbg && window.__dbg.state().t !== undefined ? window.__dbg.state().t : null,
    sw: window.__grSw ? window.__grSw() : null,
  }));
}
async function waitFor(fn, ms, step = 150) {
  const s = Date.now();
  while (Date.now() - s < ms) { try { const v = await fn(); if (v) return Date.now() - s; } catch { /* navigating */ } await new Promise((r) => setTimeout(r, step)); }
  return -1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const own = (keys) => keys.filter((k) => k !== OTHER && k !== 'grmeta-v2-clients'); // (the worker's own client-id memo is not a build cache)

async function main() {
  if (!args.includes('--skip-mirror')) await mirror();
  check('v1 mirror present', existsSync(join(V1_DIR, 'sw.js')) && existsSync(join(V1_DIR, 'index.html')), V1_DIR);
  let V2_DIR = join(ROOT, 'dist');
  if (!args.includes('--skip-build') && !args.includes('--dist')) {
    note('npm run build');
    try { execSync('npm run build', { cwd: ROOT, stdio: 'pipe' }); }
    catch (e) {
      // The shared tree may be mid-edit by other work (tsc/vite errors). Fall back to building the SAME vite config + public/
      // + index.html with a stub entry, so the SW/plugin/manifest path is still exercised from this checkout.
      // (The v2 -> v2b stage checks need the real game and will fail on a stub.)
      note('npm run build failed (rest of the tree broken?); building stub game with the real vite.config/public/index.html', String(e.stdout || e).slice(0, 200));
      const stub = join(OUT, 'stub-v2-src');
      rmSync(stub, { recursive: true, force: true });
      mkdirSync(join(stub, 'src'), { recursive: true });
      cpSync(join(ROOT, 'public'), join(stub, 'public'), { recursive: true });
      cpSync(join(ROOT, 'index.html'), join(stub, 'index.html'));
      cpSync(join(ROOT, 'vite.config.ts'), join(stub, 'vite.config.ts'));
      writeFileSync(join(stub, 'src/main.ts'), "document.getElementById('boot')!.textContent = 'stub';\n");
      symlinkSync(join(ROOT, 'node_modules'), join(stub, 'node_modules'));
      execSync('npx vite build', { cwd: stub, stdio: 'pipe' });
      V2_DIR = join(stub, 'dist');
    }
  }
  if (args.includes('--dist')) V2_DIR = resolve(opt('dist'));
  const distSw = readFileSync(join(V2_DIR, 'sw.js'), 'utf8');
  const buildId = distSw.match(/const BUILD_ID = '([^']+)'/)[1];
  check('build: dist/sw.js stamped with build id (token replaced)', buildId && buildId !== '__BUILD_ID__', buildId);
  check('build: dist/sw.js precache list stamped (token replaced, credits.html included)', !distSw.includes('/*__PRECACHE__*/') && distSw.includes('./credits.html'));
  check('build: dist/index.html has gr-build=v2 meta', /name="gr-build" content="v2"/.test(readFileSync(join(V2_DIR, 'index.html'), 'utf8')));
  const expectedCache = 'snowline-' + buildId;
  const V2B_DIR = makeV2b(V2_DIR, buildId);
  const cacheB = expectedCache + 'b';
  const V2C_DIR = makeV2b(V2_DIR, buildId, 'c');
  const audioId = distSw.match(/const AUDIO_ID = '([^']+)'/)?.[1];
  const audioFiles = JSON.parse(distSw.match(/const AUDIO_FILES = (\[[^\]]*\])/)?.[1] || '[]');
  check('build: dist/sw.js audio cache id + file list stamped (manifest + both BGMs)', !!audioId && audioId !== '__AUDIO_ID__' && audioFiles.includes('./audio/manifest.json') && audioFiles.includes('./audio/bgm-normal.m4a') && audioFiles.includes('./audio/bgm-pinch.m4a'), { audioId, n: audioFiles.length });
  const audioCache = 'snowline-audio-' + audioId;
  const audioReqs = []; // every request for audio that reached the server
  const server = await startSwapServer({
    port, v1: V1_DIR, v2: V2_DIR, v2b: V2B_DIR, extra: { v2c: V2C_DIR }, start: 'v1', log: (m) => note('server ' + m),
    onRequest: ({ path, build }) => { if (/\/audio\/.*\.(m4a|json)/.test(path)) audioReqs.push({ path, build, t: Date.now() }); },
  });
  const SAVE = JSON.stringify({ v: 3, stars: [3, 2, 1, 0, 0], bestTime: [40, 55, 70, null, null], bestScore: [1234, 2345, 3456, 0, 0], mute: false, seenHints: {}, hats: [true, false, false, false, false], hat: 0, dailyBest: null, dailyStreak: null, audioHintSeen: true });
  const saveKeep = (raw) => { try { const o = JSON.parse(raw); return JSON.stringify([o.stars, o.bestTime, o.bestScore, o.hats, o.hat]) === JSON.stringify([[3, 2, 1, 0, 0], [40, 55, 70, null, null], [1234, 2345, 3456, 0, 0], [true, false, false, false, false], 0]); } catch { return false; } };
  const readSave = (p) => p.evaluate(() => localStorage.getItem('grs3'));
  const profile = mkdtempSync(join(OUT, 'profile-')); // (U1: inside the evidence folder, never the system temp dir)
  const bt = browserName === 'webkit' ? webkit : chromium;
  const ctx = await bt.launchPersistentContext(profile, { viewport: { width: 420, height: 800 }, ...(browserName === 'chromium' ? { serviceWorkers: 'allow' } : {}) });
  const swap = (to) => fetch(`${ORIGIN}/__swap?to=${to}`).then((r) => r.text());
  const stall = (ms) => fetch(`${ORIGIN}/__stall?ms=${ms}`).then((r) => r.text());
  try {
    // ---- v1 visit ----
    const A = await ctx.newPage();
    await A.goto(URL_, { waitUntil: 'load' });
    const upV1 = await waitFor(async () => (await state(A)).controlled, 8000);
    check('v1: SW controls the page after first visit', upV1 >= 0, { ms: upV1 });
    const upC = await waitFor(async () => (await state(A)).caches.includes('gate-rush-v2'), 8000);
    check("v1: cache 'gate-rush-v2' populated", upC >= 0, { ms: upC });
    let s = await state(A);
    check('v1: page is v1', kind(s.title) === 'v1' && !s.meta, s.title);
    await A.reload({ waitUntil: 'load' });
    s = await state(A);
    check('v1: reload is served under v1 SW control', s.controlled && kind(s.title) === 'v1', { title: s.title, caches: s.caches });
    // another project on the same origin (satoki252595.github.io/<other>/) has its own cache
    await A.evaluate(async (name) => { const c = await caches.open(name); await c.put(new Request('/other-project/data.json'), new Response('{"keep":true}')); }, OTHER);
    check(`other project's cache '${OTHER}' created`, (await state(A)).caches.includes(OTHER));
    await A.evaluate((v) => localStorage.setItem('grs3', v), SAVE);
    check("v1: known save written to localStorage['grs3']", (await readSave(A)) === SAVE);
    await A.screenshot({ path: join(OUT, `${browserName}-1-v1.png`) });

    // second tab left open on v1 across the swap
    const B = await ctx.newPage();
    await B.goto(URL_, { waitUntil: 'load' });
    await waitFor(async () => (await state(B)).controlled, 5000);
    check('v1: tab B (left open) is v1 + controlled', kind((await state(B)).title) === 'v1');

    // ---- deploy v2 ----
    note('swap -> v2: ' + (await swap('v2')).trim());

    // ---- returning visitor: navigate tab A again ----
    // Spec/Chromium/WebKit only run the SW update check on navigation when the last check is >24h old (v1 pages never call
    // update() themselves), so right after the swap the old v1 worker still serves v1 from its cache. We record that
    // (informational), then trigger the browser's staleness check explicitly from the v1 page (reg.update()) to simulate
    // the returning visitor whose last check is >24h old. Everything after that point is the real migration path.
    await A.goto(URL_, { waitUntil: 'load' }).catch(() => undefined);
    await sleep(2500);
    const first = await state(A).catch(() => null);
    note('INFO natural navigation <24h after last check (no SW update expected; old worker serves v1)', first && { title: first.title, kind: kind(first.title) });
    const tNav = Date.now();
    await B.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => { r.update().catch(() => {}); }));
    note('simulated >24h update check fired from v1 tab B');
    const msA = await waitFor(async () => kind((await state(A)).title) === 'v2', 10000);
    check('returning visit: tab A becomes v2 within 10s (no manual clearing)', msA >= 0, { ms: Date.now() - tNav });
    const msB = await waitFor(async () => kind((await state(B)).title) === 'v2', 10000);
    check('left-open v1 tab B (does not answer the update message) is navigated to v2 within 10s', msB >= 0, { ms: msB });

    // ---- state assertions ----
    await waitFor(async () => { const x = await state(A); return x.controlled && !x.caches.includes('gate-rush-v2') && x.caches.includes(expectedCache); }, 6000);
    s = await state(A);
    check("caches.keys() no longer contains 'gate-rush-v2'", !s.caches.includes('gate-rush-v2'), s.caches);
    const audioReady = await waitFor(async () => (await state(A)).caches.includes(audioCache), 15000);
    s = await state(A);
    check('Gate Rush caches === [current build cache, audio cache]', own(s.caches).length === 2 && s.caches.includes(expectedCache) && s.caches.includes(audioCache), s.caches);
    check('save survives v1 -> v2 (localStorage grs3: stars, scores, hats intact)', saveKeep(await readSave(A)) && saveKeep(await readSave(B)), await readSave(A));
    const audioKeys = await A.evaluate(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname.split('/').pop()).sort(), audioCache);
    check('music is precached on install (own cache holds manifest + both BGMs + sfx)', audioReady >= 0 && audioKeys.includes('manifest.json') && audioKeys.includes('bgm-normal.m4a') && audioKeys.includes('bgm-pinch.m4a') && audioKeys.length === audioFiles.length, audioKeys);
    check(`other project's cache '${OTHER}' survives the v1 -> v2 activation`, s.caches.includes(OTHER), s.caches);
    check('page is v2 (title + gr-build meta)', kind(s.title) === 'v2' && s.meta === 'v2', { title: s.title, meta: s.meta });
    const ctl = await A.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { active: r?.active?.scriptURL, state: r?.active?.state, waiting: !!r?.waiting, installing: !!r?.installing }; });
    check('controlling SW is the new one (activated, none waiting)', ctl.state === 'activated' && !ctl.waiting && ctl.active?.endsWith('/gate-rush/sw.js'), ctl);
    const swText = await A.evaluate(() => fetch('./sw.js', { cache: 'no-store' }).then((r) => r.text()));
    check('served sw.js contains the v2 build id', swText.includes(buildId), buildId);
    await A.screenshot({ path: join(OUT, `${browserName}-2-v2-after-migration.png`) });
    await B.screenshot({ path: join(OUT, `${browserName}-3-v2-tabB.png`) });

    // ---- reload stays v2; HTML is network-first ----
    const hitsBefore = Number((await (await fetch(`${ORIGIN}/__hits`)).text()));
    await A.reload({ waitUntil: 'load' });
    s = await state(A);
    check('further reload stays on v2', kind(s.title) === 'v2' && s.controlled, s.title);
    const hitsAfter = Number((await (await fetch(`${ORIGIN}/__hits`)).text()));
    check('HTML is network-first (reload hit the server for index.html)', hitsAfter > hitsBefore, { hitsBefore, hitsAfter });
    const cr = await A.evaluate(() => fetch('./credits.html').then(async (r) => ({ ok: r.ok, cc: (await r.text()).includes('CC BY 4.0') })));
    check('credits page served (./credits.html, mentions CC BY 4.0)', cr.ok && cr.cc, cr);

    // ---- stalled network ("lie-fi"): the cached shell after ~3 s instead of hanging ----
    note(await stall(12000));
    const C = await ctx.newPage();
    const tStall = Date.now();
    const cLog = [];
    let docMs = -1, docFromSw = false;
    C.on('response', (r) => {
      const ms = Date.now() - tStall;
      if (docMs < 0 && r.request().isNavigationRequest() && r.frame() === C.mainFrame()) { docMs = ms; docFromSw = r.fromServiceWorker(); }
      cLog.push(`${ms}ms ${r.status()} ${r.url().replace(ORIGIN, '')}${r.fromServiceWorker() ? ' (sw)' : ''}`);
    });
    C.on('domcontentloaded', () => cLog.push(`${Date.now() - tStall}ms DOMContentLoaded`));
    let stallTitle = null, stallErr = null;
    // (the page's own boot afterwards is slow under software GL with three pages open: time the document response)
    try { await C.goto(URL_ + '?lie-fi=1', { waitUntil: 'commit', timeout: 10000 }); await C.waitForLoadState('domcontentloaded', { timeout: 20000 }); stallTitle = await C.title(); } catch (e) { stallErr = String(e).slice(0, 160); }
    check('stalled network: the SW answers the navigation with the cached shell after ~3 s (< 5 s), not after the 12 s stall', docMs > 2500 && docMs < 5000 && docFromSw && kind(stallTitle || '') === 'v2', { docMs, docFromSw, stallTitle, stallErr });
    note('stalled navigation timeline', cLog.slice(0, 12));
    note(await stall(0));
    await C.close();

    // ---- offline ----
    await ctx.setOffline(true);
    let offTitle = null; let offErr = null;
    try { await A.goto(URL_, { waitUntil: 'load', timeout: 8000 }); offTitle = await A.title(); } catch (e) { offErr = String(e).slice(0, 200); }
    check('offline: navigation still loads the cached v2 shell', offTitle && kind(offTitle) === 'v2', { offTitle, offErr });
    const offAssets = await A.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('/assets/')).map((r) => r.name.split('/').pop()));
    check('offline: hashed JS asset loaded from cache', offAssets.length > 0, offAssets);
    // second visit offline, with sound: the music comes from the cache (the server is unreachable)
    const offAudio = await A.evaluate(async () => {
      const out = {};
      for (const f of ['manifest.json', 'bgm-normal.m4a', 'bgm-pinch.m4a', 'sfx/thud.m4a']) {
        try { const r = await fetch('./audio/' + f); out[f] = r.ok ? (await r.arrayBuffer()).byteLength : -r.status; } catch (e) { out[f] = 'ERR ' + e; }
      }
      return out;
    });
    check('offline: manifest + both BGMs + an SFX are served from the cache', offAudio['manifest.json'] > 100 && offAudio['bgm-normal.m4a'] > 500000 && offAudio['bgm-pinch.m4a'] > 300000 && offAudio['sfx/thud.m4a'] > 1000, offAudio);
    const decoded = await waitFor(async () => { const a = await A.evaluate(() => window.__dbg.audio()); return a.tracks?.normal?.decoded && a.tracks?.pinch?.decoded; }, 8000);
    check('offline: the game itself loaded and decoded both BGMs (sound works on the second visit)', decoded >= 0, await A.evaluate(() => { const a = window.__dbg.audio(); return { normal: !!a.tracks?.normal?.decoded, pinch: !!a.tracks?.pinch?.decoded, status: a.status }; }));
    check('offline: save still there', saveKeep(await readSave(A)));
    await A.screenshot({ path: join(OUT, `${browserName}-4-v2-offline.png`) });
    await ctx.setOffline(false);

    // ---- v2 -> v2b while A is in the middle of a stage and B is on the title ----
    await A.goto(URL_, { waitUntil: 'load' });
    await B.goto(URL_, { waitUntil: 'load' });
    await waitFor(async () => (await state(A)).mode === 'title' && (await state(B)).mode === 'title', 8000);
    // stage 2: stage 1 waits for the first touch since R1, so its clock would not advance in this headless check
    await A.evaluate(() => { window.__marker = 'A-before-update'; window.__dbg.startStage(2); });
    await B.evaluate(() => { window.__marker = 'B-before-update'; });
    await sleep(1500);
    const sA0 = await state(A);
    check('v2b setup: A is playing stage 2 (v2, mode play)', sA0.mode === 'play' && sA0.meta === 'v2' && sA0.t > 0, { mode: sA0.mode, t: sA0.t, meta: sA0.meta });
    check('v2b setup: B is on the title (v2)', (await state(B)).mode === 'title');
    const audioReqsBefore = audioReqs.length;
    note('swap -> v2b: ' + (await swap('v2b')).trim());
    await A.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => { r.update().catch(() => {}); }));
    const inst = await waitFor(async () => (await state(A)).caches.includes(cacheB), 10000);
    check('v2b worker installed (new build cache created)', inst >= 0, { ms: inst });
    // activate() deletes the previous build's cache right before it messages the pages
    const act = await waitFor(async () => !(await state(A)).caches.includes(expectedCache), 20000, 100);
    check('v2b worker activated (previous build cache deleted)', act >= 0, { ms: act });
    await sleep(2500); // > ACK window + any navigation
    const sA1 = await state(A);
    check('mid-stage page is NOT reloaded by the update (same document, still play, still v2)', sA1.marker === 'A-before-update' && sA1.mode === 'play' && sA1.meta === 'v2' && sA1.t > sA0.t, { marker: sA1.marker, mode: sA1.mode, t0: sA0.t, t1: sA1.t, meta: sA1.meta });
    check('mid-stage page knows an update is pending (answered "not safe")', !!sA1.sw && sA1.sw.pending === true && sA1.sw.lastSafe === false, sA1.sw);
    await A.screenshot({ path: join(OUT, `${browserName}-5-v2b-arrived-midstage.png`) });
    const msB2 = await waitFor(async () => { const x = await state(B); return x.meta === 'v2b' && x.marker === null; }, 8000);
    check('page on a safe screen (title) reloads itself into v2b', msB2 >= 0, { ms: msB2 });
    s = await state(A);
    check(`other project's cache '${OTHER}' survives the v2 -> v2b activation; old build cache deleted; audio cache kept`, s.caches.includes(OTHER) && !s.caches.includes(expectedCache) && own(s.caches).length === 2 && s.caches.includes(cacheB) && s.caches.includes(audioCache), s.caches);
    check('v2 -> v2b did not download the music again (audio cache is per audio content, not per build)', audioReqs.length === audioReqsBefore, audioReqs.slice(audioReqsBefore));
    check('save survives v2 -> v2b', saveKeep(await readSave(A)) && saveKeep(await readSave(B)), await readSave(B));
    // the player leaves the stage for the stage select -> the pending update applies now
    await A.evaluate(() => window.__dbg.select());
    const msA2 = await waitFor(async () => { const x = await state(A); return x.meta === 'v2b' && x.marker === null; }, 8000);
    check('the playing page updates to v2b as soon as it reaches a safe screen (stage select)', msA2 >= 0, { ms: msA2 });
    await A.screenshot({ path: join(OUT, `${browserName}-6-v2b-after-select.png`) });

    // ---- slow ack: v2b -> v2c while A is mid-stage and its main thread is blocked for 3.5 s (the ack window is 1.5 s) ----
    await waitFor(async () => (await state(A)).mode === 'select' || (await state(A)).mode === 'title', 5000);
    await A.evaluate(() => { window.__marker = 'A-before-slow'; window.__dbg.startStage(2); });
    await sleep(1200);
    const sS0 = await state(A);
    check('slow-ack setup: A is playing stage 2 on v2b', sS0.mode === 'play' && sS0.meta === 'v2b' && sS0.t > 0, { mode: sS0.mode, meta: sS0.meta, t: sS0.t });
    note('swap -> v2c: ' + (await swap('v2c')).trim());
    const cacheC = expectedCache + 'c';
    // fire the update check, then keep the page busy: the update message and the worker's wait time run while it cannot answer
    await A.evaluate(() => { navigator.serviceWorker.getRegistration().then((r) => r.update().catch(() => {})); const t0 = performance.now(); while (performance.now() - t0 < 3500) { /* busy */ } });
    const actC = await waitFor(async () => { const c = (await state(A)).caches; return c.includes(cacheC) && !c.includes(cacheB); }, 20000, 100);
    check('slow-ack: v2c worker activated while the page was busy', actC >= 0, { ms: actC });
    await sleep(2500);
    const sS1 = await state(A);
    check('slow-ack: a page that answers after the ack window while playing is NOT reloaded (same document, still play, still v2b)', sS1.marker === 'A-before-slow' && sS1.mode === 'play' && sS1.meta === 'v2b' && sS1.t > sS0.t, { marker: sS1.marker, mode: sS1.mode, meta: sS1.meta, t0: sS0.t, t1: sS1.t });
    check('slow-ack: the late answer said "not safe" (update pending)', !!sS1.sw && sS1.sw.pending === true && sS1.sw.lastSafe === false, sS1.sw);
    await A.evaluate(() => window.__dbg.select());
    const msS = await waitFor(async () => { const x = await state(A); return x.meta === 'v2c' && x.marker === null; }, 8000);
    check('slow-ack: the page updates to v2c when it reaches a safe screen', msS >= 0, { ms: msS });
    check('save survives v2b -> v2c', saveKeep(await readSave(A)), await readSave(A));
    check('audio still not downloaded again after three deploys', audioReqs.length === audioReqsBefore, audioReqs.slice(audioReqsBefore));
  } finally {
    await ctx.close().catch(() => undefined);
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

try { await main(); } catch (e) { check('script completed without exception', false, String(e && e.stack || e).slice(0, 600)); }
const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, `${browserName}-log.json`), JSON.stringify({ browser: browserName, origin: URL_, totalMs: Date.now() - t0, results, log }, null, 1));
console.log(`\n${browserName}: ${results.length - failed.length}/${results.length} passed in ${Date.now() - t0}ms; log: ${join(OUT, browserName + '-log.json')}`);
process.exit(failed.length ? 1 : 0);
