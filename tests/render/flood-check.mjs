// D13 jackpot flood check on the REAL built game in Chromium (director override 2: x20 = 20 visible soldiers,
// x99 = about 99, x999 = 20 golden knights leading >= 600 soldiers).
//   npx vite build --outDir <dir> && npx vite preview --outDir <dir> --port 4194 &
//   node tests/render/flood-check.mjs [--url http://localhost:4194/] [--out .scratch/gamebot-qa/v2/r1/art] [--size 402x714]
// For each case it starts the stage with __dbg.startStage(n), (test setup only) zeroes the jackpot lane's snow-wall
// hp so the jackpot is reachable at once, then PLAYS: holds Space to fire and steers with the arrow keys onto the
// jackpot lane until the real sim opens the jackpot. It reads GameRenderer.stats().flood through
// __dbg.state().render and asserts the peak visible flood bodies and that they are drawn at full soldier scale.
// The x99 and x999 floods are recorded with a CDP screencast and saved as a 10 fps PNG sequence + contact sheet.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4194/');
const OUT = arg('out', '.scratch/gamebot-qa/v2/r1/art');
const [VW, VH] = arg('size', '402x714').split('x').map(Number);
fs.mkdirSync(OUT, { recursive: true });
const CASES = [
  // warm: seconds of deliberate play on a neighbour lane first (the intro is over and the fronts have come in)
  { stage: 1, M: 20, min: 20, burst: true, warm: 4, warmLane: 1 },
  { stage: 3, M: 99, min: 95, burst: true, warm: 6, warmLane: 2 },
  { stage: 5, M: 999, min: 600, burst: true, warm: 6, warmLane: 0 },
];
const BURST_PRE = 0.3, BURST_POST = 3.2, FPS = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails.push(msg); };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const summary = [];
for (const c of CASES) {
  const tag = `x${c.M}`;
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?flood-check=' + tag, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate((n) => window.__dbg.startStage(n), c.stage);
  await sleep(200);
  // test setup only: dig the jackpot lane's snow walls so the jackpot can be reached right away
  const jp = await page.evaluate(() => {
    const s = window.__dbg.sim;
    const i = s.lanes.findIndex((L) => L.jp);
    for (const w of s.lanes[i].walls) w.hp = 0;
    return { lane: i, M: s.lanes[i].jp.M, ch: s.lanes[i].jp.ch, z: s.lanes[i].jp.z };
  });
  ok(jp.M === c.M, `${tag}: stage ${c.stage} has a x${jp.M} jackpot on lane ${jp.lane + 1} (${jp.ch} charges)`);
  const jpX = -4.5 + 3 * jp.lane, warmX = -4.5 + 3 * c.warmLane;
  // test setup only: the cannon starts ON the jackpot lane in stages 3 and 5; put it on the warm-up lane before the
  // first shot so the jackpot is opened deliberately after the warm-up, not by the opening volley
  await page.evaluate((x) => { const s = window.__dbg.sim; s.cannon.x = s.cannon.tx = x; window.__game.input.targetX = x; }, warmX);

  // screencast (rolling 1 s pre-roll, then everything until the burst window ends)
  const frames = [];
  let cdp = null;
  if (c.burst) {
    cdp = await ctx.newCDPSession(page);
    cdp.on('Page.screencastFrame', (f) => {
      frames.push({ t: f.metadata.timestamp, data: f.data });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1, maxWidth: VW * 2, maxHeight: VH * 2 });
  }

  // R2 B7: per-frame log of the jackpot counter / SOLD OUT label (centre x, y) and the lane pills it must not touch
  await page.evaluate(() => {
    window.__jl = [];
    const f = () => {
      const e = document.querySelector('[data-jp]:not(.is-hidden)');
      if (e) {
        const i = e.querySelector('.gr-lab-in').getBoundingClientRect();
        const pills = [...document.querySelectorAll('[data-pill]:not(.is-hidden) .gr-lab-in')].map((p) => p.getBoundingClientRect());
        const hit = pills.some((p) => Math.min(i.right, p.right) - Math.max(i.left, p.left) > 1 && Math.min(i.bottom, p.bottom) - Math.max(i.top, p.top) > 1);
        window.__jl.push({ sold: e.classList.contains('is-sold'), x: (i.left + i.right) / 2, y: (i.top + i.bottom) / 2, hit });
      }
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  // play: hold fire, steer onto the jackpot lane with the arrow keys
  await page.keyboard.down(' ');
  let held = null, openAt = null, st = null, worst = -1e9, pushed = false;
  const perf = { calls: 0, tris: 0, particles: 0, fpsMin: 999 };
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    st = await page.evaluate(() => {
      // cannon box with the CURRENT camera (jackpot FOV punch / dolly / shake): left, right and top edges on screen
      const g = window.__game, x = g.ses.s.cannon.x;
      const a = g.r.project(x - 0.85, 0.6, 0), b = g.r.project(x + 0.85, 0.6, 0), c = g.r.project(x, 1.9, 0);
      return { ...window.__dbg.state(), overflow: Math.max(-a.x, b.x - g.W, -c.y) };
    });
    if (openAt != null) { worst = Math.max(worst, st.overflow); perf.calls = Math.max(perf.calls, st.render.calls); perf.tris = Math.max(perf.tris, st.render.tris); perf.particles = Math.max(perf.particles, st.render.instances.particles); perf.fpsMin = Math.min(perf.fpsMin, st.render.fps); }
    const fl = st.render && st.render.flood;
    if (openAt == null && fl && fl.M === c.M) openAt = Date.now() / 1000;
    // R2 B7 stress (test setup only): 0.3 s after the opening, bring the other lanes' fronts up beside the jackpot plate so
    // their count pills compete for the slot under it (the old placement made +N slide onto a pill and SOLD OUT hop)
    if (openAt != null && !pushed && Date.now() / 1000 - openAt > 0.3) {
      pushed = true;
      await page.evaluate(() => { const s = window.__dbg.sim; const i = s.lanes.findIndex((L) => L.jp); s.lanes.forEach((L, k) => { if (k !== i) L.f = s.lanes[i].jp.z - 0.9 + k * 0.1; }); });
    }
    if (openAt != null && Date.now() / 1000 - openAt > BURST_POST + 0.2) break;
    if (st.over) break;
    const target = Date.now() - t0 < c.warm * 1000 ? warmX : jpX;
    const want = st.cannon < target - 0.12 ? 'ArrowRight' : st.cannon > target + 0.12 ? 'ArrowLeft' : null;
    if (want !== held) {
      if (held) await page.keyboard.up(held);
      if (want) await page.keyboard.down(want);
      held = want;
    }
    if (c.burst && openAt == null) { const cut = Date.now() / 1000 - 1.0; while (frames.length && frames[0].t < cut) frames.shift(); }
    await sleep(25);
  }
  if (held) await page.keyboard.up(held);
  await page.keyboard.up(' ');
  if (cdp) await cdp.send('Page.stopScreencast').catch(() => {});
  st = await page.evaluate(() => window.__dbg.state());
  const fl = st.render.flood;
  console.log(`${tag}: PERF during flood: peak draw calls ${perf.calls}, peak tris ${perf.tris}, peak particles ${perf.particles}, min render fps ${perf.fpsMin.toFixed(1)}`);
  console.log(`${tag}: opened=${openAt != null} flood=${JSON.stringify(fl)} quality=${st.render.quality} fps=${st.fps} jp charges left=${st.lanes[jp.lane].jp}`);
  ok(openAt != null, `${tag}: the jackpot opened in real play`);
  ok(fl.peak >= c.min, `${tag}: peak visible flood bodies ${fl.peak} (${fl.peakSim} sim + ${fl.peakFollowers} followers) >= ${c.min}`);
  ok(worst <= 0, `${tag}: cannon fully on screen through the jackpot camera punch (worst overflow ${worst.toFixed(1)} px)`);
  ok(fl.scaleMin >= fl.bodyScale * 0.99, `${tag}: flood bodies drawn at full soldier size (smallest instance scale ${fl.scaleMin} vs single blue soldier ${fl.bodyScale})`);
  const jl = await page.evaluate(() => window.__jl);
  const sold = jl.filter((r) => r.sold), cnt = jl.filter((r) => !r.sold);
  ok(sold.length > 5, `${tag}: SOLD OUT stamp shown (${sold.length} frames)`);
  if (sold.length > 5) {
    const xs = sold.map((r) => r.x), ys = sold.map((r) => r.y);
    ok(Math.max(...xs) - Math.min(...xs) <= 4 && Math.max(...ys) - Math.min(...ys) <= 4, `${tag}: SOLD OUT stamp does not drift sideways (x spread ${(Math.max(...xs) - Math.min(...xs)).toFixed(1)} px, y spread ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} px)`);
  }
  ok(!jl.some((r) => r.hit), `${tag}: the +N counter / SOLD OUT never touches a lane pill (${jl.length} frames, ${jl.filter((r) => r.hit).length} touching)`);
  ok(errors.length === 0, `${tag}: no page errors ${errors.join(' | ')}`);
  summary.push({ case: tag, peak: fl.peak, sim: fl.peakSim, followers: fl.peakFollowers, scaleMin: fl.scaleMin, bodyScale: fl.bodyScale, quality: st.render.quality, fps: st.fps });

  // 10 fps PNG sequence + contact sheet of the burst window
  if (c.burst && openAt != null && frames.length) {
    const dir = path.join(OUT, `burst-${tag}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const pick = [];
    for (let k = 0; k <= (BURST_PRE + BURST_POST) * FPS; k++) {
      const want = openAt - BURST_PRE + k / FPS;
      let best = null;
      for (const f of frames) if (!best || Math.abs(f.t - want) < Math.abs(best.t - want)) best = f;
      if (best && Math.abs(best.t - want) < 0.08) pick.push({ dt: want - openAt, data: best.data });
    }
    const sheetPage = await ctx.newPage();
    await sheetPage.setContent('<html><body style="margin:0;background:#111"></body></html>');
    const res = await sheetPage.evaluate(async ({ pick, tag }) => {
      const imgs = await Promise.all(pick.map(async (p) => { const im = new Image(); im.src = 'data:image/jpeg;base64,' + p.data; await im.decode(); return im; }));
      const pngs = imgs.map((im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/png').split(',')[1]; });
      const cols = 6, cw = 240, ch = Math.round((cw * imgs[0].height) / imgs[0].width), pad = 4, head = 28;
      const rows = Math.ceil(imgs.length / cols);
      const c = document.createElement('canvas');
      c.width = cols * (cw + pad) + pad; c.height = head + rows * (ch + pad) + pad;
      const x = c.getContext('2d');
      x.fillStyle = '#111'; x.fillRect(0, 0, c.width, c.height);
      x.fillStyle = '#fff'; x.font = 'bold 18px sans-serif';
      x.fillText(`${tag} jackpot flood, 10 fps, t relative to the jackpot opening`, 8, 20);
      imgs.forEach((im, i) => {
        const X = pad + (i % cols) * (cw + pad), Y = head + Math.floor(i / cols) * (ch + pad);
        x.drawImage(im, X, Y, cw, ch);
        x.fillStyle = 'rgba(0,0,0,.65)'; x.fillRect(X, Y, 64, 20);
        x.fillStyle = '#fff'; x.font = 'bold 14px sans-serif'; x.fillText(`${pick[i].dt >= 0 ? '+' : ''}${pick[i].dt.toFixed(1)}s`, X + 4, Y + 15);
      });
      return { pngs, sheet: c.toDataURL('image/jpeg', 0.88).split(',')[1] };
    }, { pick, tag });
    res.pngs.forEach((b, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}_${pick[i].dt >= 0 ? 'p' : 'm'}${Math.abs(pick[i].dt).toFixed(1)}s.png`), Buffer.from(b, 'base64')));
    fs.writeFileSync(path.join(OUT, `burst-${tag}-sheet.jpg`), Buffer.from(res.sheet, 'base64'));
    console.log(`${tag}: ${pick.length} frames -> ${dir}/, contact sheet ${path.join(OUT, `burst-${tag}-sheet.jpg`)}`);
    await sheetPage.close();
  }
  await ctx.close();
}
await browser.close();
fs.writeFileSync(path.join(OUT, 'flood-check.json'), JSON.stringify(summary, null, 2));
console.log(`\n${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}; frames in ${OUT}`);
process.exitCode = fails.length ? 1 : 0;
