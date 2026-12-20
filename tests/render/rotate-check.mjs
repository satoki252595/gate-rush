// QA C12 + C11 on the REAL built game (Chromium, touch emulation):
//   - landscape (width > height) shows the full-window 「たてにしてね」 overlay and pauses a running stage (sim time stops,
//     audio paused like the pause menu); back in portrait the overlay is gone and the pause screen is up; つづける
//     resumes play
//   - the lane clock reads 1-4 and the lose reason names lanes by number (「2ばんと 4ばんが とっぱされた」)
//   node tests/render/rotate-check.mjs --url http://localhost:4173/ [--out <dir>]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const OUT = arg('out', path.join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'rotate'));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 375, height: 549 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL + '?rotate-check', { waitUntil: 'load' });
await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
await page.evaluate(() => window.__dbg.startStage(2));
await sleep(3000);
const st = () => page.evaluate(() => ({ mode: window.__dbg.mode, t: window.__dbg.state().t, screen: window.__game.ui.screens.current, rot: !!document.querySelector('[data-screen="rotate"]:not([hidden])'), paused: (window.__dbg.audio() || {}).paused }));
const labels = await page.evaluate(() => [...document.querySelectorAll('[data-seg] .gr-seg-num')].map((e) => e.textContent.trim()).join(','));
ok(labels === '1,2,3,4', `lane clock reads 1-4 (${labels})`);
const a = await st();
ok(a.mode === 'play' && !a.rot, `portrait: playing, no overlay (${JSON.stringify(a)})`);

await page.setViewportSize({ width: 549, height: 375 });
await sleep(600);
const b = await st();
await sleep(1000);
const b2 = await st();
ok(b.rot, 'landscape: 「たてにしてね」 overlay shown');
ok(b.mode === 'paused' && b2.t === b.t, `landscape: stage paused, sim time frozen (${b.t} -> ${b2.t}, mode ${b.mode})`);
ok(b.paused === true, `landscape: audio paused like the pause menu (audio.paused=${b.paused})`);
const cover = await page.evaluate(() => { const r = document.querySelector('[data-screen="rotate"]').getBoundingClientRect(); return { w: r.width, h: r.height, W: innerWidth, H: innerHeight, text: document.querySelector('.gr-rotate-t').textContent }; });
ok(cover.w >= cover.W && cover.h >= cover.H && cover.text === 'たてにしてね', `overlay covers the whole window ${cover.w}x${cover.h} of ${cover.W}x${cover.H}: "${cover.text}"`);
// a tap on the overlay must not reach the game
await page.touchscreen.tap(270, 300);
await sleep(300);
ok((await st()).mode === 'paused', 'a tap in landscape does not resume the stage');
await page.screenshot({ path: path.join(OUT, 'landscape-overlay.png') });

await page.setViewportSize({ width: 375, height: 549 });
await sleep(700);
const c = await st();
ok(!c.rot && c.mode === 'paused' && c.screen === 'pause', `portrait again: overlay gone, pause screen up (${JSON.stringify(c)})`);
await page.screenshot({ path: path.join(OUT, 'portrait-again-paused.png') });
const btn = await page.locator('[data-action="resume"]').boundingBox();
await page.touchscreen.tap(btn.x + btn.width / 2, btn.y + btn.height / 2);
await sleep(800);
const d = await st();
ok(d.mode === 'play' && d.t > c.t, `つづける resumes play (${c.t} -> ${d.t})`);

// lose screen: lanes 2 and 4 breach
await page.evaluate(() => { const s = window.__dbg.sim; s.hearts = 0.3; for (const i of [1, 3]) s.lanes[i].f = 1.6; });
await page.waitForFunction(() => window.__dbg.mode === 'result', null, { timeout: 20000 });
await sleep(900);
const reason = await page.evaluate(() => document.querySelector('.gr-reason span')?.textContent ?? '');
ok(/^[1-4・]+ばん|ぜんぶ|じかんぎれ|とりで/.test(reason) && !/L\d/.test(reason), `lose reason in child words: 「${reason}」`);
await page.screenshot({ path: path.join(OUT, 'lose-screen.png') });
ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);

// D13: tablets in landscape are letterboxed (the centred max-480 px portrait column), phones in landscape still get the overlay
for (const [w, h, tablet, name] of [[1024, 768, true, 'ipad-1024x768'], [1180, 820, true, 'ipad-1180x820'], [844, 390, false, 'phone-844x390'], [932, 430, false, 'phone-932x430']]) {
  const tctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const tp = await tctx.newPage();
  const terrs = [];
  tp.on('pageerror', (e) => terrs.push(String(e)));
  await tp.goto(URL + '?rotate-check-' + name, { waitUntil: 'load' });
  await tp.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await tp.evaluate(() => window.__dbg.startStage(2));
  await sleep(2500);
  const s = await tp.evaluate(() => {
    const r = document.querySelector('[data-screen="rotate"]');
    const stage = document.getElementById('stage').getBoundingClientRect();
    return { mode: window.__dbg.mode, t: window.__dbg.state().t, rot: !!r && !r.hidden, stageX: stage.x, stageW: stage.width, W: innerWidth, coarse: matchMedia('(pointer: coarse)').matches };
  });
  if (tablet) {
    ok(s.coarse && !s.rot && s.mode === 'play' && s.t > 0, `${name}: no overlay, the stage plays (${JSON.stringify(s)})`);
    ok(Math.abs(s.stageW - 480) < 1 && Math.abs(s.stageX - (s.W - 480) / 2) < 1, `${name}: portrait column 480 px wide, centred (x ${s.stageX}, w ${s.stageW} of ${s.W})`);
    // a drag that starts in the side margin (outside the column) steers, a tap in the margin does not break anything
    const x0 = await tp.evaluate(() => window.__dbg.state().x ?? window.__dbg.input().target);
    const cdp = await tctx.newCDPSession(tp);
    const sx = Math.round(s.stageX / 2); // inside the left margin
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: h * 0.8 }] });
    for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx + i * 12, y: h * 0.8 }] }); await sleep(16); }
    const mid = await tp.evaluate(() => window.__dbg.input().target);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    ok(mid - x0 > 0.5, `${name}: a drag from the side margin steers (target ${x0.toFixed(2)} -> ${mid.toFixed(2)})`);
    await tp.screenshot({ path: path.join(OUT, `${name}.png`) });
  } else {
    ok(s.rot, `${name}: phone in landscape: the 「たてにしてね」 overlay is shown (${JSON.stringify(s)})`); // (loaded sideways: the overlay covers the title, the stage only starts from the debug hook)
    await tp.screenshot({ path: path.join(OUT, `${name}.png`) });
  }
  ok(terrs.length === 0, `${name}: no page errors ${terrs.join('|')}`);
  await tctx.close();
}
await browser.close();
console.log(`\n${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}; screenshots in ${OUT}`);
process.exitCode = fails.length ? 1 : 0;
