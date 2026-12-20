// Look evidence: mid-stage screenshots of S1-S5 at the given sizes + a contact sheet + perf numbers.
//   node tests/render/look-shots.mjs --url http://localhost:4342/ --out .scratch/x/after [--sizes 375x549,402x714] [--stages 1,2,3,4,5]
// Not a pass/fail test. Needs the built game served at --url.
import { chromium } from 'playwright';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const OUT = arg('out', '.scratch/gamebot-qa/v2/look');
const SIZES = arg('sizes', '375x549,402x714').split(',').map((s) => s.split('x').map(Number));
const STAGES = arg('stages', '1,2,3,4,5').split(',').map(Number);
const DSF = +arg('dsf', '2');
const CLIP = arg('clip', ''); // x,y,w,h in CSS px: also saves a close-up
const HIDE_UI = process.argv.includes('--hide-ui'); // world only (no DOM overlays)
const SIM_SECONDS = +arg('t', '15');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const [W, H] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DSF, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?look=' + W, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  for (const st of STAGES) {
    await page.evaluate((s) => window.__dbg.startStage(s), st);
    await page.evaluate(() => window.__dbg.setTimeScale(4));
    let fx = W / 2; const fy = 0.88 * H; let dir = 1;
    await touch('touchStart', fx, fy);
    for (let k = 0; k < 400; k++) {
      const s = await page.evaluate(() => window.__dbg.state());
      if (s.t >= SIM_SECONDS || s.over) break;
      fx += dir * 5; if (fx > W - 60 || fx < 60) dir = -dir;
      await touch('touchMove', fx, fy); await sleep(30);
    }
    await page.evaluate(() => window.__dbg.setTimeScale(1));
    await sleep(250);
    if (HIDE_UI) await page.addStyleTag({ content: '#labels,#hud,#screens{visibility:hidden !important}' });
    await page.screenshot({ path: `${OUT}/s${st}-${W}x${H}.png` });
    if (CLIP) { const [cx, cy, cw, ch] = CLIP.split(',').map(Number); await page.screenshot({ path: `${OUT}/close-s${st}-${W}x${H}.png`, clip: { x: cx, y: cy, width: cw, height: ch } }); }
    const s = await page.evaluate(() => window.__dbg.state());
    console.log(`${W}x${H} S${st} t=${s.t} fps=${s.fps} render=${JSON.stringify(s.render)}`);
    await touch('touchEnd', fx, fy);
    await page.evaluate(() => window.__dbg.title());
    await sleep(300);
  }
  if (errors.length) console.log('PAGE ERRORS', errors);
  await ctx.close();
}
await browser.close();
