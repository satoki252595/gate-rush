// v3 P0 prototype check (not a CI test): screenshots + layout rules + frame stats in Chromium and WebKit.
//   npm run build && npx vite preview --port 4176 --strictPort --base /gate-rush/ &
//   node tests/proto/p0-check.mjs --url http://127.0.0.1:4176/gate-rush/proto.html --out <dir> [--browsers chromium,webkit] [--sizes 375x549,402x714,440x796] [--perf 10]
// Desktop frame times are NOT phone evidence.
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://127.0.0.1:4176/gate-rush/proto.html');
const OUT = arg('out', '.scratch/p0');
const BROWSERS = arg('browsers', 'chromium,webkit').split(',');
const SIZES = arg('sizes', '375x549,402x714,440x796').split(',').map((s) => s.split('x').map(Number));
const TIMES = arg('times', '0,5,13,25,34,46,55,62.5').split(',').map(Number);
// extra frames at another visual stream rate (the design fires 6/s; P0b compares a denser stream)
const ALT_STREAM = +arg('alt-stream', '18');
const PERF_S = +arg('perf', '10');
// Chromium only: a second finale window with the CPU throttled (a rough stand-in for a slower phone CPU, still not evidence)
const THROTTLE = +arg('throttle', '4');
const MARGIN = 6;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const fails = [];
function inside(name, r, W, H, ctx) {
  const bad = [];
  if (r.x < MARGIN) bad.push(`left ${r.x}`);
  if (r.right > W - MARGIN) bad.push(`right ${r.right} > ${W - MARGIN}`);
  if (r.y < MARGIN) bad.push(`top ${r.y}`);
  if (r.bottom > H - MARGIN) bad.push(`bottom ${r.bottom} > ${H - MARGIN}`);
  if (bad.length) fails.push(`${ctx}: ${name} outside the 6 px margin (${bad.join(', ')})`);
  return bad.length === 0;
}
function checkRects(rc, W, H, ctx) {
  inside('cannon', rc.cannon, W, H, ctx);
  if (rc.castle && rc.hudBottom !== undefined && rc.castle.flagTopY < rc.hudBottom + 2) fails.push(`${ctx}: castle flags (y ${rc.castle.flagTopY}) touch the HUD (bottom ${rc.hudBottom})`);
  inside('ring', rc.ring, W, H, ctx);
  for (const b of rc.boards) {
    inside('board ' + b.gate, b, W, H, ctx);
    if (b.textPx < 16) fails.push(`${ctx}: board ${b.gate} text ${b.textPx} px < 16`);
  }
}

for (const bname of BROWSERS) {
  const bt = bname === 'webkit' ? webkit : chromium;
  const browser = await bt.launch(bname === 'chromium' ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
  for (const [W, H] of SIZES) {
    const tag = `${bname}-${W}x${H}`;
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
    const rec = { browser: bname, size: `${W}x${H}`, shots: {}, rects: {}, stats: {} };
    // 1. held at t = 0 until the first touch ("touch to start")
    await sleep(1200);
    const held = await page.evaluate(() => window.__dbg.state());
    if (held.started || held.t !== 0) fails.push(`${tag}: the page did not hold at t = 0 before the first touch (${JSON.stringify(held)})`);
    await page.screenshot({ path: path.join(OUT, `${tag}-held.png`) });
    rec.shots.held = `${tag}-held.png`;
    rec.rects.held = await page.evaluate(() => window.__dbg.rects());
    checkRects(rec.rects.held, W, H, `${tag} held`);
    if (W === 375 && H === 549 && rec.rects.held.castle.strip < 70) fails.push(`${tag}: castle strip ${rec.rects.held.castle.strip} px < 70`);
    // 2. the timeline beats (paused + seek: deterministic)
    for (const t of TIMES) {
      await page.evaluate(() => window.__dbg.pause());
      await page.evaluate((s) => window.__dbg.seek(s), t);
      await sleep(350);
      const name = `${tag}-t${String(t).replace('.', '_').padStart(2, '0')}.png`;
      await page.screenshot({ path: path.join(OUT, name) });
      rec.shots['t' + t] = name;
      rec.rects['t' + t] = await page.evaluate(() => window.__dbg.rects());
      rec.stats['t' + t] = await page.evaluate(() => window.__dbg.stats());
      checkRects(rec.rects['t' + t], W, H, `${tag} t=${t}`);
    }
    // 2b. the same small-phone moment with a denser visual stream (for the stream-rate comparison)
    if (ALT_STREAM > 0) {
      const alt = await ctx.newPage();
      await alt.goto(URL + (URL.includes('?') ? '&' : '?') + 'stream=' + ALT_STREAM, { waitUntil: 'load' });
      await alt.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
      await alt.evaluate(() => window.__dbg.pause());
      await alt.evaluate(() => window.__dbg.seek(5));
      await sleep(350);
      await alt.screenshot({ path: path.join(OUT, `${tag}-t05-stream${ALT_STREAM}.png`) });
      rec.shots['t5-stream' + ALT_STREAM] = `${tag}-t05-stream${ALT_STREAM}.png`;
      await alt.close();
    }
    // 3. drag extremes with a real pointer (relative 1:1 drag through input.ts), mid-stage (t = 25)
    await page.evaluate(() => window.__dbg.seek(25));
    await page.evaluate(() => window.__dbg.play());
    const fy = Math.round(0.9 * H);
    await page.mouse.move(W / 2, fy);
    await page.mouse.down();
    for (const [side, toX] of [['left', 22], ['right', W - 22]]) {
      const from = side === 'left' ? W / 2 : 22;
      const steps = 24;
      for (let k = 1; k <= steps; k++) { await page.mouse.move(from + ((toX - from) * k) / steps, fy); await sleep(16); }
      await sleep(700);
      await page.evaluate(() => window.__dbg.pause());
      await sleep(200);
      const st = await page.evaluate(() => window.__dbg.state());
      const name = `${tag}-drag-${side}.png`;
      await page.screenshot({ path: path.join(OUT, name) });
      rec.shots['drag-' + side] = name;
      rec.rects['drag-' + side] = await page.evaluate(() => window.__dbg.rects());
      rec.rects['drag-' + side].state = st;
      checkRects(rec.rects['drag-' + side], W, H, `${tag} drag-${side}`);
      if (Math.abs(Math.abs(st.cartX) - 5.2) > 0.05) fails.push(`${tag}: drag ${side} left the cart at x = ${st.cartX.toFixed(2)} (expected +-5.2)`);
      await page.evaluate(() => window.__dbg.play());
    }
    await page.mouse.up();
    // 4. peak shake at both drag extremes (analytic worst case on a scratch camera)
    const peak = await page.evaluate(() => window.__dbg.peakRects());
    rec.rects.peakShake = peak.map((r) => ({ cart: r.cannon.cartX, shake: r.shake, cannon: r.cannon, ring: r.ring, boards: r.boards }));
    peak.forEach((r, i) => checkRects(r, W, H, `${tag} peak-shake #${i} (cart ${r.cannon.cartX}, shake ${r.shake})`));
    // 5. real-time frame statistics over the finale (t 48 -> 48 + PERF_S), last 5 s window
    if (PERF_S > 0) {
      await page.evaluate(() => window.__dbg.seek(48));
      await page.evaluate(() => window.__dbg.play());
      await sleep(PERF_S * 1000);
      rec.stats.perf = await page.evaluate(() => window.__dbg.stats());
      await page.evaluate(() => window.__dbg.pause());
      if (bname === 'chromium' && THROTTLE > 1) {
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
        await page.evaluate(() => window.__dbg.seek(48));
        await page.evaluate(() => window.__dbg.play());
        await sleep(PERF_S * 1000);
        rec.stats.perfThrottled = { rate: THROTTLE, ...(await page.evaluate(() => window.__dbg.stats())) };
        await page.evaluate(() => window.__dbg.pause());
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      }
    }
    rec.errors = errors;
    if (errors.length) fails.push(`${tag}: console errors: ${errors.join(' | ')}`);
    results.push(rec);
    const p = rec.stats.perf;
    console.log(`${tag}: text ${rec.rects.held.boards.map((b) => b.textPx).join('/')} px, castle ${rec.rects.held.castle.strip} px, px/u ${JSON.stringify(rec.rects.held.pxPerU)}` +
      (p ? ` | perf median ${p.frameMs.median} ms p95 ${p.frameMs.p95} ms cpu ${p.cpuMs.median}/${p.cpuMs.p95} ms` + (rec.stats.perfThrottled ? ` [cpu x${THROTTLE}: frame ${rec.stats.perfThrottled.frameMs.median}/${rec.stats.perfThrottled.frameMs.p95} ms, cpu ${rec.stats.perfThrottled.cpuMs.median}/${rec.stats.perfThrottled.cpuMs.p95} ms]` : '') + ` calls ${p.calls} tris ${p.tris} bodies ${JSON.stringify(p.bodies)}` : '') + ` | errors ${errors.length}`);
    await ctx.close();
  }
  await browser.close();
}
fs.writeFileSync(path.join(OUT, 'p0-check.json'), JSON.stringify({ url: URL, results, fails }, null, 1));
console.log(fails.length ? `FAILS (${fails.length}):\n  ` + fails.join('\n  ') : 'ALL CHECKS PASS');
process.exit(fails.length ? 1 : 0);
