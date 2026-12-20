// U1: the v3 -> v3 update rehearsal. The LIVE build (2037494cd37b: what players have today, with its worker) is installed and
// played (it writes the player's save itself); this round's build is deployed in its place while a second tab is in the
// middle of a stage; the player comes back; then a later deploy that also changes the audio arrives on a slow network
// while a tab plays. One origin, the Pages base path /gate-rush/, served by tests/sw/swap-server.mjs.
//   node tests/sw/update-rehearsal.mjs --live <live build dir> [--rel <dir, default dist>] [--browser chromium|webkit]
//        [--out <dir>] [--port N]
// What it checks (<out>/<browser>-update.json, screenshots <out>/<browser>-*.png):
//   1. live: the live page installs its worker (gaterush-<live>, its audio cache, the page memo); the live build writes the
//      save by playing (the practice and stage 1 won by its scripted player, the speaker muted with the real button)
//   2. tab B (live build) is in the middle of stage 2 under a held thumb when the new build is deployed
//   3. visit 1 of tab A after the deploy: the new build, loaded once (no reload loop, no blank page); the new worker
//      activates and removes the live shell cache, keeps the audio cache (same audio) and another project's cache
//   4. tab B is NOT reloaded (same document, still in its stage, its save untouched); it finishes the stage on the old
//      page (the old page records the win), reaches its result card and only then becomes the new build - which loads
//      the save with that win in it
//   5. visit 2 of tab A: controlled by the new worker; the caches are exactly the new shell, the audio, the memo (+ the
//      other project's); the shell holds the precache list (v3.html too); the save the live build wrote loads with
//      nothing lost (stars, times, practice, mute, seen tips, answered squads; the FEVER count derived)
//   6. offline after that: the game starts, a stage plays, the music and the sfx come from the cache, the credits open
//   7. a later deploy that changes the audio, on a slow audio download (every audio file 2.5 s): the new worker activates
//      and takes the pages over WITHOUT waiting for the audio (U1 B4); the older audio cache is kept until the new one is
//      complete, then removed; a tab in a stage is not reloaded and takes it on its title, a tab on the title at once
// Exit code 1 on any failed check.
import { chromium, webkit } from 'playwright';
import { cpSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSwapServer } from './swap-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const browserName = opt('browser', 'chromium');
const OUT = resolve(opt('out', join(ROOT, '.scratch/update-rehearsal')));
const port = Number(opt('port', browserName === 'webkit' ? 5327 : 5326));
const ORIGIN = `http://localhost:${port}`;
const BASE = `${ORIGIN}/gate-rush/`;
const OTHER = 'other-project-v1';
mkdirSync(OUT, { recursive: true });
if (!opt('live', '')) { console.error('--live <dir of the live build> is required'); process.exit(2); }
const LIVE = resolve(opt('live'));
const REL = resolve(opt('rel', join(ROOT, 'dist')));

const results = [];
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
const swRead = (dir) => readFileSync(join(dir, 'sw.js'), 'utf8');
const idOf = (sw) => sw.match(/const BUILD_ID = '([^']+)'/)[1];
const audioOf = (sw) => sw.match(/const AUDIO_ID = '([^']+)'/)[1];
const liveSw = swRead(LIVE), relSw = swRead(REL);
const liveId = idOf(liveSw), liveAudio = audioOf(liveSw), relId = idOf(relSw), relAudio = audioOf(relSw);
const relPre = JSON.parse(relSw.match(/const PRECACHE = (\[[^\]]*\])/)[1]);
const relAudioFiles = JSON.parse(relSw.match(/const AUDIO_FILES = (\[[^\]]*\])/)[1]);
// the later deploy: the same files with another build id and another audio id (as if the music had changed)
const RELB = join(OUT, `${browserName}-relb`);
rmSync(RELB, { recursive: true, force: true });
cpSync(REL, RELB, { recursive: true });
const relbId = relId + 'b', relbAudio = relAudio + 'b';
writeFileSync(join(RELB, 'sw.js'), relSw.replace(`const BUILD_ID = '${relId}'`, `const BUILD_ID = '${relbId}'`).replace(`const AUDIO_ID = '${relAudio}'`, `const AUDIO_ID = '${relbAudio}'`));
writeFileSync(join(RELB, 'index.html'), readFileSync(join(REL, 'index.html'), 'utf8').split(relId).join(relbId));
note('builds', { live: LIVE, liveId, liveAudio, rel: REL, relId, relAudio, relbId, relbAudio });

async function state(p) {
  return Promise.race([
    p.evaluate(async () => ({
      title: document.title,
      build: document.querySelector('meta[name="gr-build"]')?.content || null,
      controlled: !!navigator.serviceWorker.controller,
      caches: (await caches.keys()).sort(),
      marker: window.__marker ?? null,
      mode: window.__dbg && window.__dbg.game ? window.__dbg.state().mode : null,
      t: window.__dbg && window.__dbg.game && window.__dbg.game.ses ? window.__dbg.game.ses.s.t : null,
      blank: !document.body || (document.body.innerText.trim().length === 0 && !document.querySelector('canvas')),
      muted: document.getElementById('snd') ? document.getElementById('snd').classList.contains('muted') : null,
      sw: window.__grSw ? window.__grSw() : null,
      save: localStorage.getItem('gr-v3-save'),
    })),
    new Promise((_, rej) => setTimeout(() => rej(new Error('state timeout')), 15000)),
  ]);
}
const own = (keys) => keys.filter((k) => k !== OTHER);
const cacheKeys = (p, name) => p.evaluate(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname.replace('/gate-rush/', './')).sort(), name);
const hasCache = (p, name) => p.evaluate(async (n) => (await caches.keys()).includes(n), name);

async function main() {
  const server = await startSwapServer({ port, v1: LIVE, v2: REL, v2b: RELB, extra: { live: LIVE, rel: REL, relb: RELB }, start: 'live', log: (m) => note('server ' + m), audioNoStore: true });
  const ctl = (q) => fetch(`${ORIGIN}${q}`).then((r) => r.text());
  const profile = join(OUT, `${browserName}-profile`);
  rmSync(profile, { recursive: true, force: true });
  const bt = browserName === 'webkit' ? webkit : chromium;
  const ctx = await bt.launchPersistentContext(profile, { viewport: { width: 390, height: 700 }, ...(browserName === 'chromium' ? { serviceWorkers: 'allow' } : {}) });
  const loads = { A: 0, B: 0 };
  const watch = (p, k) => p.on('load', () => { loads[k]++; });
  const report = { liveId, relId, relbId, relAudio, relbAudio };
  try {
    // ---- 1. the live game, played: the live build writes the save itself ----
    await ctl('/__swap?to=live');
    const A = await ctx.newPage(); watch(A, 'A');
    await A.goto(BASE + '?dbg=1', { waitUntil: 'load' });
    const ins = await waitFor(async () => { const x = await state(A); return x.controlled && x.caches.includes('gaterush-' + liveId) && x.caches.includes('gaterush-audio-' + liveAudio); }, 30000);
    let s = await state(A);
    check('live: the live page (2037494cd37b) installs its worker, shell cache and audio cache', ins >= 0 && s.build === liveId, s.caches);
    const playOld = (st, seed) => A.evaluate(([id, sd]) => { const d = window.__dbg; d.startStage(id, sd, false); for (let i = 0; i < 60 && !d.state().over; i++) d.ff(5, 'plan'); return { win: d.game.ses.s.win }; }, [st, seed]);
    const p0 = await playOld(0, 1203); await sleep(1500);
    const p1 = await playOld(1, 1203); await sleep(1500);
    await A.evaluate(() => window.__dbg.startStage(2, 5, true));
    await A.click('#snd'); // muted through the real button (written by the live build)
    await A.evaluate(() => window.__dbg.title());
    await A.evaluate(async (other) => { localStorage.setItem('some-other-key', 'keep-me'); const c = await caches.open(other); await c.put(new Request('/other-project/data.json'), new Response('{"keep":true}')); }, OTHER);
    const oldSave = (await state(A)).save;
    report.oldSave = oldSave;
    const old = JSON.parse(oldSave || 'null');
    check('live: the live build wrote the save (practice and stage 1 won, muted)', !!old && p0.win && p1.win && old.practice >= 1 && old.stars[0] >= 1 && old.mute === true, { p0, p1, save: old });
    await A.screenshot({ path: join(OUT, `${browserName}-1-live.png`) });

    // ---- 2. tab B: the live build, in the middle of stage 2 under a held thumb ----
    const B = await ctx.newPage(); watch(B, 'B');
    await B.goto(BASE + '?dbg=1', { waitUntil: 'load' });
    await waitFor(async () => (await state(B)).controlled, 10000);
    await B.waitForFunction(() => window.__dbg && window.__dbg.ready);
    await B.evaluate(() => { window.__marker = 'B-mid-stage'; window.__dbg.startStage(2, 1207, true); });
    await B.mouse.move(195, 520); await B.mouse.down(); // the real first touch starts the stage (hold-to-start)
    await waitFor(async () => (await state(B)).t > 2, 10000, 100);
    await B.evaluate(() => window.__dbg.freeze(true)); // (it stays in the stage for as long as the rehearsal needs)
    const sB0 = await state(B);
    check('tab B (live build) is playing stage 2 under a held thumb', sB0.mode === 'play' && sB0.t > 2 && sB0.build === liveId, { mode: sB0.mode, t: sB0.t });

    // ---- 3. the deploy; visit 1 of tab A ----
    note(await ctl('/__swap?to=rel'));
    loads.A = 0;
    const tv = Date.now();
    await A.goto(BASE, { waitUntil: 'load' });
    await sleep(1200);
    const v1 = await state(A);
    check('visit 1 after the deploy: the new build shows (not blank)', !v1.blank && v1.build === relId, { title: v1.title, build: v1.build });
    const took = await waitFor(async () => { const x = await state(A); return x.caches.includes('gaterush-' + relId) && !x.caches.includes('gaterush-' + liveId); }, 20000);
    report.activationMs = took >= 0 ? Date.now() - tv : null;
    const v1c = (await state(A)).caches;
    check('the new worker activates, removes the live shell cache, keeps the audio cache (same audio) and the other project\'s', took >= 0 && v1c.includes('gaterush-audio-' + relAudio) && relAudio === liveAudio && v1c.includes(OTHER), { caches: v1c, ms: report.activationMs });
    await sleep(4000);
    const v1b = await state(A);
    check('visit 1: no reload loop (tab A loaded once) and it stays on the new build', loads.A === 1 && v1b.build === relId, { loads: loads.A, build: v1b.build });
    await A.screenshot({ path: join(OUT, `${browserName}-3-visit1.png`) });

    // ---- 4. tab B, in the middle of its stage when the new worker arrived ----
    const sB1 = await state(B);
    check('tab B (mid-stage) is NOT reloaded: same document, still in its stage, the update is pending', sB1.marker === 'B-mid-stage' && sB1.mode === 'play' && loads.B === 1 && sB1.build === liveId && !!(sB1.sw && sB1.sw.pending), { marker: sB1.marker, mode: sB1.mode, loads: loads.B, sw: sB1.sw });
    check('tab B: its save is untouched while it plays', sB1.save === oldSave);
    await B.screenshot({ path: join(OUT, `${browserName}-4-tabB-mid-stage.png`) });
    // it finishes the stage on the old page (the scripted player for the rest of it), the old page records the win
    await B.mouse.up();
    const fin = await B.evaluate(() => { const d = window.__dbg; d.freeze(false); for (let i = 0; i < 60 && !d.state().over; i++) d.ff(5, 'plan'); return { over: d.state().over, win: d.game.ses.s.win, save: localStorage.getItem('gr-v3-save') }; });
    const finSave = JSON.parse(fin.save || 'null');
    check('tab B finishes stage 2 on the old page and the old page records it', fin.win && !!finSave && finSave.stars[1] >= 1, { fin: { over: fin.over, win: fin.win }, stars: finSave && finSave.stars });
    const bUp = await waitFor(async () => (await state(B)).build === relId, 15000);
    const sB2 = await state(B);
    check('tab B becomes the new build only after its result card (not during the stage)', bUp >= 2500 && sB2.marker === null && loads.B === 2, { ms: bUp, loads: loads.B });
    await B.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 15000 });
    const bs = await B.evaluate(() => window.__dbg.save());
    check('the new build in tab B loads the save with the win the old page recorded', bs.stars[1] === finSave.stars[1] && bs.stars[0] === finSave.stars[0] && bs.practice === finSave.practice && bs.mute === true, { stars: bs.stars, practice: bs.practice, pops: bs.pops });
    await B.screenshot({ path: join(OUT, `${browserName}-4-tabB-after-card.png`) });
    report.saveAfterB = fin.save;

    // ---- 5. visit 2 of tab A ----
    loads.A = 0;
    await A.goto(BASE + '?dbg=1', { waitUntil: 'load' });
    await A.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 15000 });
    await sleep(1500);
    const v2 = await state(A);
    const audioDone = await waitFor(async () => (await cacheKeys(A, 'gaterush-audio-' + relAudio)).length >= relAudioFiles.length, 20000);
    const cachesAfter = (await state(A)).caches;
    check('visit 2: the new build, controlled by the new worker', v2.build === relId && v2.controlled, { build: v2.build, controlled: v2.controlled });
    check('caches: exactly the new shell, the audio and the page memo (+ the other project\'s)', JSON.stringify(own(cachesAfter)) === JSON.stringify(['gaterush-' + relId, 'gaterush-audio-' + relAudio, 'gaterush-meta'].sort()) && cachesAfter.includes(OTHER), cachesAfter);
    const shellKeys = await cacheKeys(A, 'gaterush-' + relId);
    check('the shell cache holds the precache list, v3.html included (U1 B4)', relPre.every((u) => shellKeys.includes(u)) && shellKeys.includes('./v3.html'), { shell: shellKeys });
    const audioKeys = await cacheKeys(A, 'gaterush-audio-' + relAudio);
    check('the audio cache holds the music and every sfx', audioDone >= 0 && relAudioFiles.every((f) => audioKeys.includes(f)), { audio: audioKeys.length });
    const ns = await A.evaluate(() => window.__dbg.save());
    const want = JSON.parse(report.saveAfterB);
    // (seen: the tips marked seen; the live build also writes `false` for a tip it set back to unseen - both builds read
    // that as not seen)
    const seenSet = (o) => Object.keys(o || {}).filter((k) => o[k] === true).sort().join(',');
    const same = JSON.stringify(ns.stars) === JSON.stringify(want.stars) && JSON.stringify(ns.bestTime) === JSON.stringify(want.bestTime) && ns.practice === want.practice && ns.mute === want.mute && ns.answered === want.answered && seenSet(ns.seen) === seenSet(want.seen);
    check('the save written by the live build loads in the new build with nothing lost', same && ns.v === 1 && ns.pops >= 1, { loaded: ns, written: want });
    const ls = await A.evaluate(() => ({ other: localStorage.getItem('some-other-key'), keys: Object.keys(localStorage).sort() }));
    check('localStorage: the other key kept; the speaker shows muted', ls.other === 'keep-me' && v2.muted === true, ls);
    await A.screenshot({ path: join(OUT, `${browserName}-5-visit2.png`) });

    // ---- 6. offline ----
    await ctx.setOffline(true);
    let offErr = null;
    try { await A.goto(BASE + '?dbg=1', { waitUntil: 'load', timeout: 15000 }); } catch (e) { offErr = String(e).slice(0, 160); }
    await A.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 20000 }).catch(() => {});
    const off = await state(A).catch((e) => ({ err: String(e) }));
    check('offline: the game starts (the cached new build)', !offErr && off.build === relId && !off.blank, { offErr, build: off.build });
    await A.click('#b-start').catch(() => {});
    await sleep(600);
    await A.evaluate(() => { const g = window.__dbg.game; if (g.mode !== 'play') window.__dbg.startStage(1, 77, true); });
    await A.mouse.move(195, 520); await A.mouse.down(); await sleep(7000); await A.mouse.up();
    const play = await A.evaluate(() => { const st = window.__dbg.state(); return { mode: st.mode, t: st.sim ? st.sim.t : 0, stage: st.stage }; });
    check('offline: a stage plays under the thumb', play.mode === 'play' && play.t > 2, play);
    const au = await A.evaluate(() => { const a = window.__dbg.audio(); return { normal: !!(a.tracks && a.tracks.normal && a.tracks.normal.decoded), pinch: !!(a.tracks && a.tracks.pinch && a.tracks.pinch.decoded), buffers: a.buffers }; });
    const offAudio = await A.evaluate(async () => { const out = {}; for (const f of ['manifest.json', 'bgm-normal.m4a', 'bgm-pinch.m4a', 'sfx/cheer.m4a']) { try { const r = await fetch('./audio/' + f); out[f] = r.ok ? (await r.arrayBuffer()).byteLength : -r.status; } catch { out[f] = 'ERR'; } } return out; });
    check('offline: the music and the sfx come from the cache, both tracks decoded', au.normal && au.pinch && offAudio['bgm-normal.m4a'] > 500000 && offAudio['sfx/cheer.m4a'] > 1000, { au, offAudio });
    await A.evaluate(() => window.__dbg.title());
    await sleep(400);
    await A.click('#b-credits').catch(() => {});
    await sleep(2500);
    const cred = await A.evaluate(() => { const f = document.getElementById('credits-frame'); try { return { h1: f.contentDocument.querySelector('h1').textContent, mit: !!f.contentDocument.getElementById('three-license') }; } catch (e) { return { err: String(e) }; } });
    check('offline: the credits open from the cache (with the three.js licence text)', /クレジット/.test(cred.h1 || '') && cred.mit, cred);
    await A.screenshot({ path: join(OUT, `${browserName}-6-offline-credits.png`) });
    await ctx.setOffline(false);

    // ---- 7. a later deploy that changes the audio, on a slow audio download ----
    await A.goto(BASE + '?dbg=1', { waitUntil: 'load' });
    await A.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 15000 });
    await A.evaluate(() => { window.__marker = 'A-mid-stage'; window.__dbg.startStage(1, 1203, false); });
    await sleep(800);
    await B.goto(BASE + '?dbg=1', { waitUntil: 'load' });
    await B.evaluate(() => { window.__marker = 'B-title'; });
    note(await ctl('/__stallaudio?ms=2500'));
    note(await ctl('/__swap?to=relb'));
    loads.A = 0; loads.B = 0;
    const C = await ctx.newPage();
    const t7 = Date.now();
    await C.goto(BASE, { waitUntil: 'load' });
    const act = await waitFor(async () => { const x = await state(C); return x.caches.includes('gaterush-' + relbId) && !x.caches.includes('gaterush-' + relId); }, 20000, 100);
    const actMs = act >= 0 ? Date.now() - t7 : null;
    const midAudio = await cacheKeys(C, 'gaterush-audio-' + relbAudio).catch(() => []);
    const oldAudioKept = await hasCache(C, 'gaterush-audio-' + relAudio);
    report.laterDeploy = { activationMs: actMs, newAudioFilesAtActivation: midAudio.length, oldAudioKept };
    check('later deploy (new audio, slow download): the new worker takes over while the new audio is still coming (U1 B4)', act >= 0 && midAudio.length < relAudioFiles.length, report.laterDeploy);
    check('meanwhile the older audio cache is kept (the offline fallback)', oldAudioKept, { caches: (await state(C)).caches });
    await sleep(3000);
    const sA = await state(A), sB = await state(B);
    check('later deploy: tab A (in a stage) is NOT reloaded', sA.marker === 'A-mid-stage' && sA.mode === 'play' && loads.A === 0, { marker: sA.marker, mode: sA.mode, loads: loads.A });
    check('later deploy: tab B (on the title) takes it at once', sB.marker === null && sB.build === relbId, { marker: sB.marker, build: sB.build });
    await A.evaluate(() => window.__dbg.title());
    const aUp = await waitFor(async () => (await state(A)).build === relbId, 30000);
    check('later deploy: tab A takes it once it reaches its title', aUp >= 0, { ms: aUp });
    const full = await waitFor(async () => (await cacheKeys(C, 'gaterush-audio-' + relbAudio)).length >= relAudioFiles.length && !(await hasCache(C, 'gaterush-audio-' + relAudio)), 90000, 500);
    report.laterDeploy.audioCompleteMs = full >= 0 ? Date.now() - t7 : null;
    check('the new audio fills in after the takeover (later by more than 2 s); then the older audio cache is removed', full >= 0 && report.laterDeploy.audioCompleteMs > actMs + 2000, { activationMs: actMs, audioCompleteMs: report.laterDeploy.audioCompleteMs, caches: (await state(C)).caches });
    await ctl('/__stallaudio?ms=0');
    await A.screenshot({ path: join(OUT, `${browserName}-7-later-deploy.png`) });
    await C.close();
  } finally {
    await ctx.close().catch(() => {});
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
  return report;
}

let report = {};
try { report = await main(); } catch (e) { check('rehearsal ran to the end', false, String((e && e.stack) || e).slice(0, 500)); }
const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, `${browserName}-update.json`), JSON.stringify({ browser: browserName, ...report, results }, null, 1));
console.log(`${results.length - failed.length} / ${results.length} passed (${browserName})`);
process.exit(failed.length ? 1 : 0);
