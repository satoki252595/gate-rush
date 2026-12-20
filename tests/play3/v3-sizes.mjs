// P2f A4: the picture at the smallest / shortest page sizes and in landscape. Per size: the title, the practice with
// a line and the hand, and stage 1 in play; for each: solver fallback, the cart/ring vs the pill and the gauge, the
// pill and gauge inside the page, every DOM text >= 16 px.
// node tests/play3/v3-sizes.mjs <outdir> [sizes]   (URL env)
import { chromium } from 'playwright';
import fs from 'node:fs';
const out = process.argv[2] || '.scratch/sizes';
const sizes = (process.argv[3] || '320x460,360x560,375x549,844x390').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/?dbg=1';
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  // (P2g B1) sideways: a TOUCH screen gets the turn card (and can leave it); a mouse window of the same size does not
  if (W > H) {
    const d = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
    await d.goto(url); await d.waitForFunction(() => window.__dbg && window.__dbg.ready); await sleep(300);
    const desk = await d.evaluate(() => getComputedStyle(document.getElementById('rotate')).display !== 'none');
    await d.screenshot({ path: `${out}/${size}-mouse-window.png` });
    console.log(JSON.stringify({ size, mouseWindowCard: desk }));
    await d.context().close();
  }
  const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, ...(W > H ? { hasTouch: true, isMobile: true } : {}) })).newPage();
  await p.goto(url); await p.evaluate(() => localStorage.clear()); await p.goto(url);
  await p.waitForFunction(() => window.__dbg && window.__dbg.ready); await sleep(400);
  await p.screenshot({ path: `${out}/${size}-title.png` });
  // a phone held sideways: the "turn it" card covers the page
  const rotate = await p.evaluate(() => getComputedStyle(document.getElementById('rotate')).display !== 'none');
  if (rotate) {
    // and a game already running pauses under it: start one in portrait, then turn the page
    await p.setViewportSize({ width: H, height: W });
    await p.evaluate(() => window.__dbg.startStage(1, 1203, false)); await sleep(800);
    await p.setViewportSize({ width: W, height: H }); await sleep(600);
    const st = await p.evaluate(() => ({ mode: window.__dbg.state().mode }));
    await p.screenshot({ path: `${out}/${size}-rotate-card.png` });
    // its way out (a split view): the card goes; (R1) a game it paused resumes as the pause screen does (hold-to-start)
    await p.click('#b-rotate-go'); await sleep(300);
    const after = await p.evaluate(() => ({ gone: getComputedStyle(document.getElementById('rotate')).display === 'none', mode: window.__dbg.state().mode, holding: window.__dbg.state().holding, pauseCard: document.getElementById('scr-pause').classList.contains('on'), hint: document.getElementById('hint').classList.contains('on') }));
    await p.screenshot({ path: `${out}/${size}-rotate-left.png` });
    // (R1) upright, then sideways again: the card is back
    await p.setViewportSize({ width: H, height: W }); await sleep(500);
    await p.setViewportSize({ width: W, height: H }); await sleep(600);
    const back = await p.evaluate(() => getComputedStyle(document.getElementById('rotate')).display !== 'none');
    console.log(JSON.stringify({ size, rotateCard: true, pausedUnderIt: st.mode === 'paused', leftByButton: after.gone, resumedHoldToStart: after.mode === 'play' && after.holding && after.hint && !after.pauseCard, backAfterUpright: back }));
    await p.context().close();
    continue;
  }
  await p.click('#b-start'); await sleep(300);
  await p.mouse.move(W / 2, H * 0.55); await p.mouse.down(); await sleep(6500);
  const r = await p.evaluate(() => {
    const g = window.__dbg.game, sc = g.scene, rc = sc.rects(), sol = sc.solver();
    const box = (id) => { const e = document.getElementById(id); const r = e.getBoundingClientRect(); return r.width ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; };
    const tip = document.getElementById('tip').classList.contains('on') ? box('tip') : null;
    const gauge = box('gauge');
    const cart = { l: rc.cannon.x, r: rc.cannon.right, t: rc.cannon.y, b: rc.cannon.bottom }, ring = { l: rc.ring.x, r: rc.ring.right, t: rc.ring.y, b: rc.ring.bottom };
    const hit = (a, c) => a && c && a.l < c.r - 1 && c.l < a.r - 1 && a.t < c.b - 1 && c.t < a.b - 1;
    const small = [...document.querySelectorAll('body *')].filter((e) => { const rr = e.getBoundingClientRect(); return rr.width > 0 && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(e).visibility !== 'hidden'; }).map((e) => parseFloat(getComputedStyle(e).fontSize)).filter((f) => f < 16);
    return { fallback: sol.sol.fallback, textPx: +sol.ev.textPx.toFixed(1), line: window.__dbg.lesson().text, cartOnPill: hit(cart, tip) || hit(ring, tip), cartOnGauge: hit(cart, gauge) || hit(ring, gauge), pillInside: !tip || (tip.l >= 0 && tip.r <= innerWidth && tip.b <= innerHeight), gaugeInside: gauge.b <= innerHeight && gauge.l >= 0 && gauge.r <= innerWidth, smallText: small.length };
  });
  await p.screenshot({ path: `${out}/${size}-practice.png` });
  await p.mouse.up();
  console.log(JSON.stringify({ size, ...r }));
  await p.context().close();
}
await b.close();
