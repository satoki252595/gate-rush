// Plays the REAL built game (not the headless sim) in Chromium with real touch events (CDP
// Input.dispatchTouchEvent) and reports how lazy and deliberate policies fare per stage.
//   node tests/play/real-build-sessions.mjs --url http://localhost:4173/ [--stages 1,2,3,4,5]
//        [--policies idle,wiggle,sweep,deliberate] [--size 402x714] [--par 4] [--out .scratch/gamebot-qa/v2/sessions]
// Expectation (GDD 9): idle / wiggle / sweep lose from stage 2 on; deliberate play wins.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { competentCore, aimX } from '../../src/sim/bots.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const STAGES = arg('stages', '1,2,3,4,5').split(',').map(Number);
const POLICIES = arg('policies', 'idle,wiggle,sweep,deliberate').split(',');
const [W, H] = arg('size', '402x714').split('x').map(Number);
const PAR = Number(arg('par', 4));
const OUT = arg('out', (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/sessions'); // evidence root: GR_QA_DIR
const TRACE = process.argv.includes('--trace');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function rng(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

async function session(browser, stage, policy) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?qa=' + policy + stage, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate((st) => window.__dbg.startStage(st), stage);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  let fx = W / 2, fy = 0.88 * H, down = false, idleStarted = false;
  const r = rng(stage * 31 + policy.length);
  const core = competentCore({ anticipate: true, hy: 26, urgent: 8, slack: 5, finish: 3, dig: true, feverMin: 450, digAbort: 3.5, readyTb: 5 });
  let wigTarget = 0, wigNext = 0, lastShot = 0;
  const shots = [];
  const t0 = Date.now();
  let bv = null;
  for (;;) {
    bv = await page.evaluate(() => window.__dbg.botView());
    if (!bv || bv.over || bv.mode !== 'play' || Date.now() - t0 > 200000) break;
    const t = bv.t;
    if (t - lastShot > 15) { lastShot = t; const f = path.join(OUT, `s${stage}-${policy}-${Math.round(t)}s.png`); await page.screenshot({ path: f }); shots.push(f); }
    // stage 1 waits for the first touch (release R1): the idle player touches once to start, then never again
    if (policy === 'idle') { if (!down && bv.t === 0 && !idleStarted) { idleStarted = true; await touch('touchStart', fx, fy); await sleep(60); await touch('touchEnd', fx, fy); } await sleep(100); continue; }
    let desired = bv.target, flick = false;
    if (policy === 'wiggle') { if (t >= wigNext) { wigTarget = (r() * 2 - 1) * 5.6; wigNext = t + 0.5 + r(); } desired = wigTarget; }
    else if (policy === 'sweep') desired = 5.6 * Math.sin((2 * Math.PI * t) / 6);
    else if (policy === 'deliberate') { const d = core(bv); desired = aimX(bv, d.lane); flick = d.flick; }
    if (!down) { await touch('touchStart', fx, fy); down = true; }
    if (flick) {
      // FEVER: down-flick with a fresh touch above 80 % of the page height
      await touch('touchEnd', fx, fy); await sleep(40);
      const y0 = 0.7 * H;
      await touch('touchStart', fx, y0); await sleep(30);
      for (let k = 1; k <= 4; k++) { await touch('touchMove', fx, y0 + k * 18); await sleep(20); }
      fy = y0 + 72;
    }
    if (TRACE && Math.floor(t * 2) !== Math.floor((t - 0.06) * 2)) console.log(JSON.stringify({ t: +t.toFixed(1), want: +desired.toFixed(2), target: +bv.target.toFixed(2), cannon: +bv.cannon.x.toFixed(2), fx: Math.round(fx), m: bv.lanes.map((L) => Math.round(L.m)), f: bv.lanes.map((L) => +L.f.toFixed(1)) }));
    let dx = (desired - bv.target) * bv.travel;
    dx = Math.max(-45, Math.min(45, dx));
    if (Math.abs(dx) > 0.5) {
      if (fx + dx < 24 || fx + dx > W - 24) { // re-centre the thumb like a player would
        await touch('touchEnd', fx, fy); await sleep(30); fx = W / 2; fy = 0.88 * H; await touch('touchStart', fx, fy); await sleep(30);
      }
      fx += dx; await touch('touchMove', fx, fy);
    }
    await sleep(50);
  }
  if (down) await touch('touchEnd', fx, fy);
  await sleep(500);
  const res = await page.evaluate(() => window.__dbg.state());
  const f = path.join(OUT, `s${stage}-${policy}-end.png`);
  await sleep(1800);
  await page.screenshot({ path: f }); shots.push(f);
  const fps = res.fps;
  await ctx.close();
  return { stage, policy, win: res.result?.win ?? null, time: res.result ? +res.result.time.toFixed(1) : null, leftPct: res.result ? +res.result.leftPct.toFixed(1) : null, stars: res.result?.stars ?? 0, fps, errors, shots };
}

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const jobs = [];
for (const st of STAGES) for (const pol of POLICIES) jobs.push([st, pol]);
const results = [];
let next = 0;
async function worker() { while (next < jobs.length) { const [st, pol] = jobs[next++]; const r = await session(browser, st, pol); results.push(r); console.log(JSON.stringify({ stage: r.stage, policy: r.policy, win: r.win, time: r.time, leftPct: r.leftPct, stars: r.stars, fps: r.fps, errors: r.errors.length })); } }
await Promise.all(Array.from({ length: PAR }, worker));
await browser.close();
results.sort((a, b) => a.stage - b.stage || a.policy.localeCompare(b.policy));
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
console.log('\nstage policy      result');
for (const r of results) console.log(`S${r.stage}    ${r.policy.padEnd(11)} ${r.win ? 'WIN ' : 'LOSE'} ${String(r.time).padStart(5)} s  left ${String(r.leftPct).padStart(5)}%  stars ${r.stars}  fps ${r.fps}${r.errors.length ? '  ERRORS ' + r.errors.length : ''}`);
const bad = results.filter((r) => (r.policy !== 'deliberate' && r.stage >= 2 && r.win) || (r.policy === 'deliberate' && !r.win) || r.errors.length);
console.log(bad.length ? `\nUNEXPECTED: ${bad.map((b) => `S${b.stage}/${b.policy}`).join(', ')}` : '\nAll sessions as expected (lazy lose S2-S5, deliberate wins).');
process.exitCode = bad.length ? 1 : 0;
