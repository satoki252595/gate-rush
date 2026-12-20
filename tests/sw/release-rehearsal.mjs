// R1: the release rehearsal - the LIVE game (a build of origin/main, v2 with its service worker) is installed, the
// release build (v3) is deployed in its place, the player comes back twice; then a later v3 deploy arrives while a v3
// tab is in the middle of a stage. One origin, the Pages base path /gate-rush/, served by tests/sw/swap-server.mjs.
//   node tests/sw/release-rehearsal.mjs [--browser chromium|webkit] [--live DIR] [--rel DIR] [--out DIR] [--port N]
//     --live  a build of origin/main (default: built here from a git worktree of origin/main into <out>/live-src)
//     --rel   the release build (default: npm run build -> dist/)
// What it checks and records (<out>/<browser>-rehearsal.json, screenshots <out>/<browser>-*.png):
//   1. live visit: the v2 page installs its worker (cache snowline-<id>); a known save (grs3, muted), another key and
//      ANOTHER project's cache on the same origin are written; a second tab B is left playing a v2 stage
//   2. deploy (swap -> rel). Visit 1 of tab A: what it shows; the new worker takes over; no reload loop, no blank page
//   3. tab B (v2, mid-stage) is NOT reloaded by the update; it updates once it reaches its title
//   4. visit 2 of tab A: v3, controlled by the new worker; caches before / after (old Gate Rush caches gone, the other
//      project's kept); localStorage survived (grs3 untouched, the other key there); the mute setting came over
//   5. offline (airplane mode) after that visit: the game starts, a stage plays, the music and the sfx are served from
//      the cache and decoded, the credits open
//   6. a later deploy (swap -> relb, another build id) while tab A plays a v3 stage: A is NOT reloaded; it takes the
//      update on its title; a tab on the title takes it at once
// Exit code 1 on any failed check.
import { chromium, webkit } from 'playwright';
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSwapServer } from './swap-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const browserName = opt('browser', 'chromium');
const OUT = resolve(opt('out', join(ROOT, '.scratch/rehearsal')));
const port = Number(opt('port', browserName === 'webkit' ? 5197 : 5196));
const ORIGIN = `http://localhost:${port}`;
const BASE = `${ORIGIN}/gate-rush/`;
const OTHER = 'other-project-v1';
mkdirSync(OUT, { recursive: true });

const results = [];
const visits = [];
const t0 = Date.now();
const note = (m, extra) => console.log(`[${Date.now() - t0}ms] ${m}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`);
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, step = 200) {
  const s = Date.now();
  while (Date.now() - s < ms) { try { if (await fn()) return Date.now() - s; } catch { /* navigating */ } await sleep(step); }
  return -1;
}

// ---------- the two builds ----------
function buildLive() {
  const src = join(OUT, 'live-src');
  if (!existsSync(join(src, 'dist', 'sw.js'))) {
    rmSync(src, { recursive: true, force: true });
    execSync(`git worktree add --force --detach "${src}" origin/main`, { cwd: ROOT, stdio: 'pipe' });
    symlinkSync(join(ROOT, 'node_modules'), join(src, 'node_modules'));
    execSync('npx vite build', { cwd: src, stdio: 'pipe' });
  }
  return join(src, 'dist');
}
const LIVE = resolve(opt('live', '') || buildLive());
let REL = opt('rel', '');
if (!REL) { execSync('npm run build', { cwd: ROOT, stdio: 'pipe' }); REL = join(ROOT, 'dist'); }
REL = resolve(REL);
const relSw = readFileSync(join(REL, 'sw.js'), 'utf8');
const relId = relSw.match(/const BUILD_ID = '([^']+)'/)[1];
const relAudio = relSw.match(/const AUDIO_ID = '([^']+)'/)[1];
const relPre = JSON.parse(relSw.match(/const PRECACHE = (\[[^\]]*\])/)[1]);
const relAudioFiles = JSON.parse(relSw.match(/const AUDIO_FILES = (\[[^\]]*\])/)[1]);
const liveId = readFileSync(join(LIVE, 'sw.js'), 'utf8').match(/const BUILD_ID = '([^']+)'/)[1];
// a later deploy: the same files with another build id (worker + page stamp)
const RELB = join(OUT, `${browserName}-relb`);
rmSync(RELB, { recursive: true, force: true });
cpSync(REL, RELB, { recursive: true });
const relbId = relId + 'b';
writeFileSync(join(RELB, 'sw.js'), relSw.replace(`const BUILD_ID = '${relId}'`, `const BUILD_ID = '${relbId}'`));
writeFileSync(join(RELB, 'index.html'), readFileSync(join(REL, 'index.html'), 'utf8').split(relId).join(relbId));
note('builds', { live: LIVE, liveId, rel: REL, relId, relb: RELB, precache: relPre.length, audio: relAudioFiles.length });

// ---------- page helpers ----------
const kind = (title) => (/ゲートラッシュ/.test(title || '') ? 'v3' : /ゆきのとりで|Snow Line/.test(title || '') ? 'v2' : 'other');
async function state(p) {
  return Promise.race([
    p.evaluate(async () => ({
      title: document.title,
      build: document.querySelector('meta[name="gr-build"]')?.content || null,
      controlled: !!navigator.serviceWorker.controller,
      caches: (await caches.keys()).sort(),
      marker: window.__marker ?? null,
      v2mode: window.__dbg && typeof window.__dbg.mode === 'string' ? window.__dbg.mode : null,
      v3mode: window.__dbg && typeof window.__dbg.state === 'function' && window.__dbg.game ? window.__dbg.state().mode : null,
      blank: !document.body || document.body.innerText.trim().length === 0 && !document.querySelector('canvas'),
      muted: document.getElementById('snd') ? document.getElementById('snd').classList.contains('muted') : null,
      sw: window.__grSw ? window.__grSw() : null,
    })),
    new Promise((_, rej) => setTimeout(() => rej(new Error('state timeout')), 15000)),
  ]);
}
const own = (keys) => keys.filter((k) => k !== OTHER);
const SAVE = JSON.stringify({ v: 3, stars: [3, 2, 1, 0, 0], bestTime: [40, 55, 70, null, null], bestScore: [1234, 2345, 3456, 0, 0], mute: true, seenHints: {}, hats: [true, false, false, false, false], hat: 0, dailyBest: null, dailyStreak: null, audioHintSeen: true });

async function main() {
  const server = await startSwapServer({ port, v1: LIVE, v2: REL, v2b: RELB, extra: { live: LIVE, rel: REL, relb: RELB }, start: 'live', log: (m) => note('server ' + m) });
  const swap = (to) => fetch(`${ORIGIN}/__swap?to=${to}`).then((r) => r.text());
  const profile = mkdtempSync(join(OUT, 'profile-')); // (U1: inside the evidence folder, never the system temp dir)
  const bt = browserName === 'webkit' ? webkit : chromium;
  const ctx = await bt.launchPersistentContext(profile, { viewport: { width: 390, height: 700 }, ...(browserName === 'chromium' ? { serviceWorkers: 'allow' } : {}) });
  const loads = { A: 0, B: 0 };
  const watch = (p, k) => p.on('load', () => { loads[k]++; });
  try {
    // ---- 1. the live game ----
    await swap('live');
    const A = await ctx.newPage(); watch(A, 'A');
    await A.goto(BASE, { waitUntil: 'load' });
    const ctl0 = await waitFor(async () => (await state(A)).controlled && (await state(A)).caches.some((k) => k.startsWith('snowline-')), 15000);
    let s = await state(A);
    visits.push({ visit: 'live', page: 'A', kind: kind(s.title), title: s.title, caches: s.caches });
    check('live: the v2 page installs its worker and cache snowline-<id>', ctl0 >= 0 && kind(s.title) === 'v2' && s.caches.includes('snowline-' + liveId), s.caches);
    await A.evaluate(async ([save, other]) => {
      localStorage.setItem('grs3', save);
      localStorage.setItem('some-other-key', 'keep-me');
      const c = await caches.open(other); await c.put(new Request('/other-project/data.json'), new Response('{"keep":true}'));
    }, [SAVE, OTHER]);
    const cachesBefore = (await state(A)).caches;
    await A.screenshot({ path: join(OUT, `${browserName}-1-live.png`) });
    // tab B: left open in the middle of a v2 stage (slowed down so it outlasts the rehearsal)
    const B = await ctx.newPage(); watch(B, 'B');
    await B.goto(BASE, { waitUntil: 'load' });
    await waitFor(async () => (await state(B)).controlled, 8000);
    await B.evaluate(() => { window.__marker = 'B-mid-stage'; window.__dbg.startStage(1); window.__dbg.setTimeScale(0.2); });
    await sleep(800);
    const sB0 = await state(B);
    check('live: tab B is playing a v2 stage', sB0.v2mode === 'play', { mode: sB0.v2mode });

    // ---- 2. deploy, visit 1 ----
    note(await swap('rel'));
    loads.A = 0;
    await A.goto(BASE, { waitUntil: 'load' });
    await sleep(1500);
    const v1 = await state(A);
    visits.push({ visit: 'after deploy, 1st open', page: 'A', kind: kind(v1.title), title: v1.title, controlled: v1.controlled, caches: v1.caches });
    check('visit 1 after the deploy: the page shows a game (not blank)', !v1.blank && kind(v1.title) !== 'other', { title: v1.title });
    note('visit 1 shows', { kind: kind(v1.title), build: v1.build });
    // the new worker takes over (installs, activates, removes the old caches)
    const took = await waitFor(async () => { const x = await state(A); return x.caches.includes('gaterush-' + relId) && !x.caches.some((k) => k.startsWith('snowline-')); }, 20000);
    check('the release worker activates and removes the live caches', took >= 0, (await state(A)).caches);
    await sleep(4000); // anything that would reload A has had time to do it
    const v1b = await state(A);
    check('visit 1: no reload loop (tab A loaded at most twice) and it ends on v3', loads.A <= 2 && kind(v1b.title) === 'v3', { loads: loads.A, title: v1b.title });
    await A.screenshot({ path: join(OUT, `${browserName}-2-visit1.png`) });

    // ---- 3. the v2 tab B in the middle of its stage ----
    const sB1 = await state(B);
    check('tab B (v2, mid-stage) is NOT reloaded by the update (same document, still playing)', sB1.marker === 'B-mid-stage' && sB1.v2mode === 'play' && loads.B === 1, { marker: sB1.marker, mode: sB1.v2mode, loads: loads.B });
    await B.evaluate(() => window.__dbg.title());
    const bUp = await waitFor(async () => kind((await state(B)).title) === 'v3', 10000);
    const sB2 = await state(B);
    check('tab B takes the update once it reaches its title (becomes v3)', bUp >= 0 && sB2.marker === null, { ms: bUp, title: sB2.title });
    await B.screenshot({ path: join(OUT, `${browserName}-3-tabB-after-title.png`) });

    // ---- 4. visit 2 ----
    loads.A = 0;
    await A.goto(BASE, { waitUntil: 'load' });
    await sleep(2500);
    const v2 = await state(A);
    visits.push({ visit: 'after deploy, 2nd open', page: 'A', kind: kind(v2.title), title: v2.title, controlled: v2.controlled, caches: v2.caches });
    const audioReady = await waitFor(async () => (await state(A)).caches.includes('gaterush-audio-' + relAudio), 20000);
    const cachesAfter = (await state(A)).caches;
    check('visit 2: v3, controlled by the release worker', kind(v2.title) === 'v3' && v2.controlled && v2.build === relId, { title: v2.title, build: v2.build });
    check('caches after: exactly the release shell, its audio and the page memo (+ the other project\'s)', JSON.stringify(own(cachesAfter)) === JSON.stringify(['gaterush-' + relId, 'gaterush-audio-' + relAudio, 'gaterush-meta'].sort()) && cachesAfter.includes(OTHER) && audioReady >= 0, { before: cachesBefore, after: cachesAfter });
    const shellKeys = await A.evaluate(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname.replace('/gate-rush/', './')).sort(), 'gaterush-' + relId);
    const audioKeys = await A.evaluate(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname.replace('/gate-rush/', './')).sort(), 'gaterush-audio-' + relAudio);
    const prePaths = relPre.map((u) => (u === './' ? './' : u)).sort();
    check('the shell cache holds exactly the precache list (no proto.html, no v2 assets)', prePaths.every((u) => shellKeys.includes(u === './' ? './' : u)) && !shellKeys.some((k) => /proto|art\//.test(k)), { shell: shellKeys });
    check('the audio cache holds the music and every sfx', relAudioFiles.every((f) => audioKeys.includes(f)), { audio: audioKeys });
    const ls = await A.evaluate(() => ({ grs3: localStorage.getItem('grs3'), other: localStorage.getItem('some-other-key'), keys: Object.keys(localStorage).sort() }));
    check('localStorage survived: the live save (grs3) untouched, the other key kept', ls.grs3 === SAVE && ls.other === 'keep-me', ls.keys);
    check('the live game\'s mute setting came over to the new game (speaker shows muted)', v2.muted === true, { muted: v2.muted });
    await A.screenshot({ path: join(OUT, `${browserName}-4-visit2.png`) });

    // ---- 5. offline ----
    await ctx.setOffline(true);
    let offErr = null;
    try { await A.goto(BASE + '?dbg=1', { waitUntil: 'load', timeout: 15000 }); } catch (e) { offErr = String(e).slice(0, 160); }
    await A.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 20000 }).catch(() => {});
    const off = await state(A).catch((e) => ({ title: null, err: String(e) }));
    check('offline: the game starts (title of the cached v3 page)', !offErr && off && kind(off.title) === 'v3' && !off.blank, { offErr, title: off && off.title });
    await A.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 15000 }).catch(() => {});
    // a stage, played with a held thumb (real pointer input)
    await A.click('#b-start').catch(() => {});
    await sleep(500);
    await A.mouse.move(195, 500); await A.mouse.down(); await sleep(9000); await A.mouse.up();
    const play = await A.evaluate(() => { const st = window.__dbg.state(); return { mode: st.mode, t: st.sim ? st.sim.t : 0, stage: st.stage }; });
    check('offline: a stage plays (the sim ran under the thumb)', play.mode === 'play' && play.t > 2, play);
    const au = await A.evaluate(() => { const a = window.__dbg.audio(); return { normal: !!(a.tracks && a.tracks.normal && a.tracks.normal.decoded), pinch: !!(a.tracks && a.tracks.pinch && a.tracks.pinch.decoded), buffers: a.buffers, status: a.status, state: a.state }; });
    const offAudio = await A.evaluate(async () => { const out = {}; for (const f of ['manifest.json', 'bgm-normal.m4a', 'bgm-pinch.m4a', 'sfx/cheer.m4a']) { try { const r = await fetch('./audio/' + f); out[f] = r.ok ? (await r.arrayBuffer()).byteLength : -r.status; } catch (e) { out[f] = 'ERR'; } } return out; });
    check('offline: the music and the sfx come from the cache and both tracks are decoded', au.normal && au.pinch && offAudio['bgm-normal.m4a'] > 500000 && offAudio['sfx/cheer.m4a'] > 1000, { au, offAudio });
    await A.screenshot({ path: join(OUT, `${browserName}-5-offline-play.png`) });
    await A.evaluate(() => window.__dbg.title());
    await sleep(400);
    await A.click('#b-credits').catch(() => {});
    await sleep(2500);
    const cred = await A.evaluate(() => { const f = document.querySelector('#scr-credits iframe') || document.querySelector('iframe'); try { return { ok: !!f, h1: f && f.contentDocument ? (f.contentDocument.querySelector('h1') || {}).textContent : null }; } catch (e) { return { ok: !!f, h1: 'ERR ' + e }; } });
    check('offline: the credits open (from the cache)', cred.ok && /クレジット/.test(cred.h1 || ''), cred);
    await A.screenshot({ path: join(OUT, `${browserName}-5-offline-credits.png`) });
    await ctx.setOffline(false);

    // ---- 6. a later deploy while a v3 tab plays ----
    await A.goto(BASE + '?dbg=1', { waitUntil: 'load' });
    await A.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 15000 });
    await A.evaluate(() => { window.__marker = 'A-mid-stage'; window.__dbg.startStage(1, 1203, false); });
    await sleep(1000);
    await B.goto(BASE + '?dbg=1', { waitUntil: 'load' }); // B on the title
    await B.evaluate(() => { window.__marker = 'B-title'; });
    note(await swap('relb'));
    loads.A = 0; loads.B = 0;
    // the update check: a navigation of a third tab (a returning visit in another tab)
    const C = await ctx.newPage();
    await C.goto(BASE, { waitUntil: 'load' });
    const act = await waitFor(async () => (await state(C)).caches.includes('gaterush-' + relbId), 20000);
    await sleep(4000);
    const sA = await state(A), sB = await state(B);
    check('later deploy: the new worker activates', act >= 0, (await state(C)).caches);
    check('later deploy: tab A (v3, mid-stage) is NOT reloaded (same document, still playing)', sA.marker === 'A-mid-stage' && sA.v3mode === 'play' && loads.A === 0, { marker: sA.marker, mode: sA.v3mode, loads: loads.A });
    check('later deploy: tab B (v3, on the title) takes it at once', sB.marker === null && sB.build === relbId, { marker: sB.marker, build: sB.build });
    await A.evaluate(() => window.__dbg.title());
    const aUp = await waitFor(async () => (await state(A)).build === relbId, 30000);
    check('later deploy: tab A takes it once it reaches its title', aUp >= 0, { ms: aUp, before: sA.sw, after: (await state(A).catch(() => null)), relbId });
    await A.screenshot({ path: join(OUT, `${browserName}-6-later-deploy.png`) });
    await C.close();
  } finally {
    await ctx.close().catch(() => {});
    server.close();
  }
}

try { await main(); } catch (e) { check('rehearsal ran to the end', false, String(e && e.stack || e).slice(0, 400)); }
const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, `${browserName}-rehearsal.json`), JSON.stringify({ browser: browserName, liveId, relId, relbId, precache: relPre, audio: relAudioFiles, visits, results }, null, 1));
console.log(`${results.length - failed.length} / ${results.length} passed (${browserName})`);
process.exit(failed.length ? 1 : 0);
