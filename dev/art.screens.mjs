// Looks at the in-engine art IN PLACE on the real built game: title at three phone sizes, the win and lose screens
// (emblems), and the icons at real size on a light and a dark background.
//   node dev/art.screens.mjs [--url http://localhost:4194/] [--out .scratch/gamebot-qa/v2/r1/art]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4194/');
const OUT = arg('out', '.scratch/gamebot-qa/v2/r1/art');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function open(w, h) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(URL + '?art-screens', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 10000 });
  await sleep(900);
  return { ctx, page };
}

for (const [w, h] of [[375, 549], [402, 714], [440, 796], [440, 956]]) {
  const { ctx, page } = await open(w, h);
  const f = path.join(OUT, `title-${w}x${h}.png`);
  await page.screenshot({ path: f });
  console.log('title', f);
  await ctx.close();
}

// win / lose: drive the real sim to its end state
// stage 5 wins offer no pack picks, so the win emblem is shown (short/medium screens hide it next to the picks)
for (const [kind, w, h, st] of [['win', 402, 714, 5], ['lose', 402, 714, 2], ['win', 375, 549, 5], ['lose', 375, 549, 2], ['win', 440, 956, 2]]) {
  const { ctx, page } = await open(w, h);
  // stage 2 (stage 1 waits for the first touch); a short key press so the sim is surely running
  await page.evaluate((n) => window.__dbg.startStage(n), st);
  await sleep(600);
  await page.keyboard.press('ArrowLeft');
  await page.evaluate((k) => {
    const s = window.__dbg.sim;
    if (k === 'win') for (const L of s.lanes) { L.m = 0; L.cleared = true; }
    else { s.hearts = 0; for (const L of s.lanes) L.f = 0; }
  }, kind);
  await page.waitForFunction(() => window.__dbg.mode !== 'play', null, { timeout: 15000 }).catch(() => {});
  await sleep(3200);
  const f = path.join(OUT, `${kind}-s${st}-${w}x${h}.png`);
  await page.screenshot({ path: f });
  console.log(kind, f, await page.evaluate(() => window.__dbg.mode));
  await ctx.close();
}

// icons at real CSS size (DPR 3 like an iPhone) on light and dark backgrounds
{
  const ctx = await browser.newContext({ viewport: { width: 760, height: 300 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const src = (n) => URL + 'icons/' + n;
  const row = (bg, fg) => `<div style="background:${bg};color:${fg};padding:14px 16px;display:flex;gap:22px;align-items:flex-end;font:12px -apple-system,sans-serif">
    <figure style="margin:0;text-align:center"><img src="${src('apple-touch-icon.png')}" style="width:60px;height:60px;border-radius:13.5px;display:block"><figcaption>home 60pt</figcaption></figure>
    <figure style="margin:0;text-align:center"><img src="${src('icon-192.png')}" style="width:76px;height:76px;border-radius:17px;display:block"><figcaption>192 @76</figcaption></figure>
    <figure style="margin:0;text-align:center"><img src="${src('icon-maskable-512.png')}" style="width:76px;height:76px;border-radius:50%;display:block"><figcaption>maskable (circle)</figcaption></figure>
    <figure style="margin:0;text-align:center"><img src="${src('icon-maskable-512.png')}" style="width:76px;height:76px;border-radius:22px;display:block;clip-path:inset(6% round 22px)"><figcaption>maskable (squircle)</figcaption></figure>
    <figure style="margin:0;text-align:center"><img src="${src('icon-512.png')}" style="width:120px;height:120px;border-radius:27px;display:block"><figcaption>512 @120</figcaption></figure>
    <figure style="margin:0;text-align:center"><img src="${src('favicon.png')}" style="width:16px;height:16px;display:block"><figcaption>tab 16</figcaption></figure>
    <figure style="margin:0;text-align:center"><img src="${src('favicon.png')}" style="width:32px;height:32px;display:block"><figcaption>32</figcaption></figure></div>`;
  await page.setContent(`<html><body style="margin:0">${row('#F2F2F7', '#111')}${row('#1C1C1E', '#eee')}</body></html>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const f = path.join(OUT, 'icons-real-size.png');
  await page.screenshot({ path: f, fullPage: true });
  console.log('icons', f);
  await ctx.close();
}
await browser.close();
