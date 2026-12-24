// R2 M3 presentation evidence on the REAL built game (Chromium, CDP screencast -> 10 fps PNG sequences + contact sheets).
//   npx vite build --outDir <dir> && npx vite preview --outDir <dir> --port 4361 --host 127.0.0.1 &
//   node tests/render/m3-evidence.mjs --url http://localhost:4361/ --out .scratch/gamebot-qa/v2/r2/m3ui/evidence [--size 375x549]
// Scenarios (stage started with __dbg.startStage(id, [], seed), pinned seed, steered with Space + arrow keys):
//   tempo   S3: from 0.5 s before the first wave announcement to 2 s after the wave takes effect (no forced state)
//   rally   S3: lane 1's front is MOVED to the line (test setup, flagged), the cannon is on another lane until the lane
//           is in LAST STAND, then holds fire into it: ring fills, RALLIED, front thrown back
//   break   S4: lane front MOVED to just outside the line on the lane that marches fastest (test setup, flagged) while the
//           cannon fires elsewhere: the line breaks, the heart is lost
//   shots   S2..S5 mid-stage single screenshots (natural play, line visible)
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4361/');
const OUT = arg('out', '.scratch/gamebot-qa/v2/r2/m3ui/evidence');
const [VW, VH] = arg('size', '375x549').split('x').map(Number);
const ONLY = arg('only', 'tempo,rally,break,shots').split(',');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FPS = 10;

async function open(browser, stage, seed) {
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?m3=' + stage, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate(([st, sd]) => window.__dbg.startStage(st, [], sd), [stage, seed]);
  await sleep(300);
  // page-side clock map: (wall epoch s, sim t) every animation frame
  await page.evaluate(() => {
    window.__tl = [];
    const f = () => { const s = window.__dbg.sim; if (s) window.__tl.push([Date.now() / 1000, s.t]); requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  return { ctx, page, errors };
}

function makeSteer(page) {
  let held = null, fire = false;
  return async function steer(targetX, wantFire = true) {
    const cx = await page.evaluate(() => window.__dbg.sim.cannon.x);
    const want = cx < targetX - 0.15 ? 'ArrowRight' : cx > targetX + 0.15 ? 'ArrowLeft' : null;
    if (want !== held) { if (held) await page.keyboard.up(held); if (want) await page.keyboard.down(want); held = want; }
    if (wantFire !== fire) { if (wantFire) await page.keyboard.down(' '); else await page.keyboard.up(' '); fire = wantFire; }
  };
}

async function sheet(ctx, name, frames, label) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const p = await ctx.newPage();
  await p.setContent('<html><body style="margin:0;background:#111"></body></html>');
  const res = await p.evaluate(async ({ frames, label }) => {
    const imgs = await Promise.all(frames.map(async (f) => { const im = new Image(); im.src = 'data:image/jpeg;base64,' + f.data; await im.decode(); return im; }));
    const pngs = imgs.map((im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/png').split(',')[1]; });
    const cols = 6, cw = 250, ch = Math.round((cw * imgs[0].height) / imgs[0].width), pad = 4, head = 26;
    const rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas');
    c.width = cols * (cw + pad) + pad; c.height = head + rows * (ch + pad) + pad;
    const x = c.getContext('2d');
    x.fillStyle = '#111'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.font = 'bold 16px sans-serif'; x.fillText(label, 8, 18);
    imgs.forEach((im, i) => {
      const X = pad + (i % cols) * (cw + pad), Y = head + Math.floor(i / cols) * (ch + pad);
      x.drawImage(im, X, Y, cw, ch);
      x.fillStyle = 'rgba(0,0,0,.7)'; x.fillRect(X, Y, 58, 18);
      x.fillStyle = '#fff'; x.font = 'bold 13px sans-serif'; x.fillText(`t ${frames[i].t.toFixed(1)}`, X + 4, Y + 13);
    });
    return { pngs, sheet: c.toDataURL('image/png').split(',')[1] };
  }, { frames, label });
  res.pngs.forEach((b, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}_t${frames[i].t.toFixed(1)}.png`), Buffer.from(b, 'base64')));
  fs.writeFileSync(path.join(OUT, `${name}-sheet.png`), Buffer.from(res.sheet, 'base64'));
  await p.close();
  console.log(`${name}: ${frames.length} frames -> ${dir}/ ; sheet ${path.join(OUT, name + '-sheet.png')}`);
}

/** record: run `drive(page, steer, st)` until it returns true; keep frames with sim t in [t0, t1] at 10 fps */
async function record(browser, name, stage, seed, drive, label) {
  const { ctx, page, errors } = await open(browser, stage, seed);
  const cdp = await ctx.newCDPSession(page);
  const raw = [];
  cdp.on('Page.screencastFrame', (f) => { raw.push({ w: f.metadata.timestamp, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); if (raw.length > 900) raw.shift(); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1, maxWidth: VW * 2, maxHeight: VH * 2 });
  const steer = makeSteer(page);
  const t0 = Date.now();
  let win = null;
  while (Date.now() - t0 < 90000) {
    const st = await page.evaluate(() => window.__dbg.state());
    if (st.over || st.mode !== 'play') break;
    win = await drive(page, steer, st);
    if (win && win.done) break;
    await sleep(25);
  }
  await steer(0, false);
  await page.keyboard.up('ArrowLeft').catch(() => {}); await page.keyboard.up('ArrowRight').catch(() => {});
  await cdp.send('Page.stopScreencast').catch(() => {});
  const tl = await page.evaluate(() => window.__tl);
  const final = await page.evaluate(() => window.__dbg.state());
  console.log(`${name}: window ${win ? `${win.from.toFixed(2)}..${win.to.toFixed(2)}` : 'none'}; hearts ${final.hearts}; errors ${errors.length ? errors.join('|') : 'none'}; render fps ${final.render.fps.toFixed(0)} calls ${final.render.calls} particles ${final.render.instances.particles}`);
  if (win) {
    const simAt = (w) => { let b = tl[0]; for (const r of tl) if (Math.abs(r[0] - w) < Math.abs(b[0] - w)) b = r; return b[1]; };
    const picks = [];
    for (let k = 0; ; k++) {
      const t = win.from + k / FPS;
      if (t > win.to) break;
      let best = null, bd = 1e9;
      for (const f of raw) { const d = Math.abs(simAt(f.w) - t); if (d < bd) { bd = d; best = f; } }
      if (best && bd < 0.12) picks.push({ t, data: best.data });
    }
    if (picks.length) await sheet(ctx, name, picks, label);
  }
  await ctx.close();
  return { final, errors };
}

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const summary = {};

if (ONLY.includes('tempo')) {
  // S3, pinned seed: wave 1 is announced 3 s before W[1].T; frames from 0.5 s before to 2 s after the change
  let T1 = null, from = 0, to = 0, done = false;
  summary.tempo = await record(browser, 'tempo-S3', 3, 4242, async (page, steer, st) => {
    if (T1 == null) { T1 = await page.evaluate(() => window.__dbg.sim.waves[1].T); from = T1 - 3.5; to = T1 + 2; }
    await steer(-1.5, true);
    if (st.t > to + 0.2) return { done: true, from, to };
    return null;
  }, 'S3 tempo: announcement (-3 s) -> wave takes effect (T) -> +2 s, 10 fps');
}

if (ONLY.includes('rally')) {
  let lane = 0, forced = false, enterT = null, rallyT = null, ralliedT = null;
  summary.rally = await record(browser, 'rally-S3', 3, 777, async (page, steer, st) => {
    const L0 = st.lanes[lane];
    if (!forced && st.t > 2) { forced = true; await page.evaluate((i) => { const s = window.__dbg.sim; s.lanes[i].f = Math.min(s.lanes[i].f, 6.6); }, lane); }
    if (enterT == null && L0.lastStand) enterT = st.t;
    if (rallyT == null && enterT != null && st.t > enterT + 1.0) rallyT = st.t;
    if (rallyT != null && ralliedT == null && L0.rallied) ralliedT = st.t;
    // cannon: elsewhere (lane 4) until the lane is in LAST STAND for 1 s, then hold fire into it
    await steer(rallyT != null ? -3.85 : 4.5, true);
    if (ralliedT != null && st.t > ralliedT + 2.6) return { done: true, from: enterT - 0.5, to: ralliedT + 2.5 };
    return null;
  }, 'S3 LAST STAND: lane 1 front moved to the line (test setup); enters, ring fills, RALLIED, thrown back');
}

if (ONLY.includes('break')) {
  let forced = false, lane = -1, breakT = null, hearts0 = 0, forceT = 0;
  summary.break = await record(browser, 'break-S4', 4, 99, async (page, steer, st) => {
    if (!forced && st.t > 2) {
      forced = true; forceT = st.t; hearts0 = st.hearts;
      // pick the wall-free lane (1, 2 or 4) that marches fastest right now; put its front just outside the line
      lane = await page.evaluate(() => { const s = window.__dbg.sim; let b = 0; for (const i of [1, 3]) if (s.tmAct[i] > s.tmAct[b]) b = i; s.lanes[b].f = 8.6; return b; });
    }
    if (breakT == null && lane >= 0 && st.lanes[lane].broken) breakT = st.t;
    // cannon on the other far lane, away from the lane that must break
    await steer(lane === 3 ? -4.5 : 4.5, true);
    if (breakT != null && st.t > breakT + 2.6) return { done: true, from: Math.max(forceT, breakT - 3), to: breakT + 2.5 };
    return null;
  }, 'S4 entry cost: front moved next to the line (test setup); the line breaks, the heart is lost');
}

if (ONLY.includes('shots')) {
  for (const stage of [2, 3, 4, 5]) {
    const { ctx, page, errors } = await open(browser, stage, 1000 + stage);
    const steer = makeSteer(page);
    const t0 = Date.now();
    for (;;) {
      const st = await page.evaluate(() => window.__dbg.state());
      if (st.over || st.t > 13 || Date.now() - t0 > 60000) break;
      await steer(st.t < 7 ? -1.5 : 1.5, true);
      await sleep(30);
    }
    await steer(0, false);
    const file = path.join(OUT, `S${stage}-mid-line.png`);
    await page.screenshot({ path: file });
    const st = await page.evaluate(() => window.__dbg.state());
    console.log(`S${stage} mid-stage t=${st.t} -> ${file}; m3 ${JSON.stringify(st.m3)}; errors ${errors.length}`);
    await ctx.close();
  }
}
await browser.close();
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, { hearts: v.final.hearts, fps: v.final.render.fps, calls: v.final.render.calls, errors: v.errors }])), null, 1));
