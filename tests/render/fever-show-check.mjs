// R2 B5 FEVER show check on the REAL built game in Chromium (CDP screencast, 10 fps frame sequence + contact sheet).
//   npx vite build --outDir <dir> && npx vite preview --outDir <dir> --port 4341 &
//   node tests/render/fever-show-check.mjs [--url http://localhost:4341/] [--out .scratch/gamebot-qa/v2/r2/show/fever] [--size 375x549] [--stage 3]
// Plays a stage (holds fire), then (test setup only) fills the FEVER meter so FEVER starts, and records from 0.2 s before
// to 1.2 s after the feverStart event. It asserts, every animation frame of the show:
//   - the FEVER banner never intersects the HUD (sound / menu buttons, horde counter, hearts)
//   - the show overlay (gold wash) is gone by 0.8 s: the page canvas colours near the lane centre are not gold-washed
//     (measured as: the overlay uniform uGold is 0 at t >= 0.8 s; the flash is gone at t >= 0.4 s)
//   - prefers-reduced-motion run (second context): no flash / wash at all, banner still clear of the HUD
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4341/');
const OUT = arg('out', '.scratch/gamebot-qa/v2/r2/show/fever');
const SIZE = arg('size', '375x549');
const STAGE = Number(arg('stage', 3));
const [VW, VH] = SIZE.split('x').map(Number);
const PRE = 0.2, POST = 1.2, FPS = 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails.push(msg); };
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function run(reduced) {
  const tag = reduced ? 'reduced' : 'full';
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?fever-show=' + tag, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate((n) => window.__dbg.startStage(n), STAGE);
  await sleep(300);
  // per-frame probe inside the page: wall-clock of feverStart, banner / HUD rects, overlay gold uniform
  await page.evaluate(() => {
    window.__fs = { start: 0, rows: [] };
    const g = window.__game;
    const ov = g.r.overlay;
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 1 ? [r.left, r.top, r.right, r.bottom] : null; };
    const hit = (a, b) => a && b && Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
    const tick = () => {
      const s = g.ses && g.ses.s;
      if (s && s.fever.active && !window.__fs.start) window.__fs.start = Date.now() / 1000;
      if (window.__fs.start) {
        const banners = [...document.querySelectorAll('[data-banner]')].filter((b) => Number(getComputedStyle(b).opacity) > 0.05).map((b) => rect(b.querySelector('.gr-banner-in')));
        const hud = ['sound', 'menu', 'horde', 'hearts'].map((n) => [n, rect(document.querySelector(`[data-hud="${n}"]`))]);
        const bad = [];
        for (const b of banners) for (const [n, r] of hud) if (hit(b, r)) bad.push(n);
        window.__fs.rows.push({ t: Date.now() / 1000 - window.__fs.start, gold: ov.gold, flashA: ov.flashT < ov.flashDur ? ov.flashA0 * (1 - ov.flashT / ov.flashDur) : 0, banners: banners.length, bad, hudVisible: !document.querySelector('.gr-hud.is-off') });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, maxWidth: VW * 2, maxHeight: VH * 2 });
  await page.keyboard.down(' ');
  await sleep(2500);
  // test setup only: READY, then let the 8 s auto-FEVER rule (or a flick) fire it right away
  await page.evaluate(() => { const s = window.__dbg.sim; s.meter = s.meterCap; s.readyT = 7.95; });
  let start = 0;
  for (let i = 0; i < 100 && !start; i++) { start = await page.evaluate(() => window.__fs.start); if (!start) await sleep(40); }
  ok(!!start, `${tag}: FEVER started`);
  while (frames.length && Date.now() / 1000 < start + POST + 0.3) { await sleep(50); const cut = Date.now() / 1000 - 3; while (frames.length && frames[0].t < cut) frames.shift(); }
  await sleep(300);
  await cdp.send('Page.stopScreencast').catch(() => {});
  await page.keyboard.up(' ');
  const rows = await page.evaluate(() => window.__fs.rows);
  const bad = rows.filter((r) => r.bad.length);
  ok(bad.length === 0, `${tag}: FEVER banner never over the HUD (${rows.length} frames, ${bad.length} bad ${bad.slice(0, 2).map((r) => r.bad.join('+')).join(',')})`);
  const late = rows.filter((r) => r.t >= 0.8 && r.gold > 0.001);
  ok(late.length === 0, `${tag}: gold wash is gone from 0.8 s (${late.length} frames with wash)`);
  const lateFlash = rows.filter((r) => r.t >= 0.4 && r.flashA > 0.01);
  ok(lateFlash.length === 0, `${tag}: flash gone from 0.4 s`);
  if (reduced) {
    const any = rows.filter((r) => r.gold > 0.001 || r.flashA > 0.01);
    ok(any.length === 0, `${tag}: reduced motion: no wash, no flash (${any.length} frames)`);
  } else {
    const early = rows.filter((r) => r.t < 0.15 && (r.gold > 0.2 || r.flashA > 0.2));
    ok(early.length > 0, `${tag}: the wash / flash is visible at the start`);
  }
  ok(errors.length === 0, `${tag}: no page errors ${errors.join(' | ')}`);
  console.log(`${tag}: peak gold ${Math.max(...rows.map((r) => r.gold)).toFixed(2)}, peak flash ${Math.max(...rows.map((r) => r.flashA)).toFixed(2)}, banner frames ${rows.filter((r) => r.banners).length}`);

  // 10 fps sequence + contact sheet
  const dir = path.join(OUT, `${tag}-${SIZE}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const pick = [];
  for (let k = 0; k <= (PRE + POST) * FPS; k++) {
    const want = start - PRE + k / FPS;
    let best = null;
    for (const f of frames) if (!best || Math.abs(f.t - want) < Math.abs(best.t - want)) best = f;
    if (best && Math.abs(best.t - want) < 0.09) pick.push({ dt: want - start, data: best.data });
  }
  const sheetPage = await ctx.newPage();
  await sheetPage.setContent('<html><body style="margin:0;background:#111"></body></html>');
  const res = await sheetPage.evaluate(async ({ pick, tag, SIZE }) => {
    const imgs = await Promise.all(pick.map(async (p) => { const im = new Image(); im.src = 'data:image/jpeg;base64,' + p.data; await im.decode(); return im; }));
    const pngs = imgs.map((im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/png').split(',')[1]; });
    const cols = 8, cw = 200, ch = Math.round((cw * imgs[0].height) / imgs[0].width), pad = 4, head = 26;
    const rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas');
    c.width = cols * (cw + pad) + pad; c.height = head + rows * (ch + pad) + pad;
    const x = c.getContext('2d');
    x.fillStyle = '#111'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.font = 'bold 16px sans-serif';
    x.fillText(`FEVER show (${tag}) ${SIZE}, 10 fps, t relative to FEVER start`, 8, 18);
    imgs.forEach((im, i) => {
      const X = pad + (i % cols) * (cw + pad), Y = head + Math.floor(i / cols) * (ch + pad);
      x.drawImage(im, X, Y, cw, ch);
      x.fillStyle = 'rgba(0,0,0,.65)'; x.fillRect(X, Y, 52, 18);
      x.fillStyle = '#fff'; x.font = 'bold 13px sans-serif'; x.fillText(`${pick[i].dt >= 0 ? '+' : ''}${pick[i].dt.toFixed(1)}s`, X + 4, Y + 14);
    });
    return { pngs, sheet: c.toDataURL('image/jpeg', 0.9).split(',')[1] };
  }, { pick, tag, SIZE });
  res.pngs.forEach((b, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}_${pick[i].dt >= 0 ? 'p' : 'm'}${Math.abs(pick[i].dt).toFixed(1)}s.png`), Buffer.from(b, 'base64')));
  fs.writeFileSync(path.join(OUT, `fever-${tag}-${SIZE}-sheet.jpg`), Buffer.from(res.sheet, 'base64'));
  console.log(`${tag}: ${pick.length} frames -> ${dir}/, sheet ${path.join(OUT, `fever-${tag}-${SIZE}-sheet.jpg`)}`);
  await ctx.close();
}

await run(false);
await run(true);
await browser.close();
console.log(`\n${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}`);
process.exitCode = fails.length ? 1 : 0;
