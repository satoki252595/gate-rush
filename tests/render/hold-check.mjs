// R2.1 / R2.2: every way into a stage holds the sim until the first touch of the attempt, on the REAL built game with
// touch emulation, in Chromium and WebKit (adopted from the R2.1 re-check's player-path script):
//   stage cards S1-S5, win -> つぎへ, lose -> もういちど button, lose card tap-anywhere (after its arming), pause -> やりなおす,
//   the Daily card; and (R2.2) a tap on the pause backdrop / Space / arrows / A / D while paused does NOT start a held stage.
// While held: sim t stays 0 over the window, the fronts stay at the rim, the start line is shown on S2-S5 and the ghost hand
// is running (its animation, not its pulsing opacity); the first playfield touch starts the clock.
// Transitions wait on game state (mode / stage / t), not on fixed wall-clock sleeps, so the check holds under machine load.
//   node tests/render/hold-check.mjs --url http://localhost:4173/ [--browser chromium|webkit|both] [--size 375x549] [--out DIR]
// Test setup only: the save is written once (stages unlocked) and wins / losses are forced by editing the sim.
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const SIZE = arg('size', '375x549');
const BROWSERS = arg('browser', 'both') === 'both' ? ['chromium', 'webkit'] : [arg('browser', 'chromium')];
const HOLD_MS = Number(arg('hold', 2500));
const OUT0 = arg('out', path.join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'hold', SIZE));
const [VW, VH] = SIZE.split('x').map(Number);
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const bn of BROWSERS) {
  const OUT = path.join(OUT0, bn);
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await (bn === 'webkit' ? webkit : chromium).launch();
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const T = 20000;
  const until = (fn, arg2, timeout = T) => page.waitForFunction(fn, arg2, { timeout, polling: 50 }).then(() => true, () => false);
  await page.goto(URL + '?hold-check-' + bn);
  await until(() => window.__dbg && window.__dbg.mode === 'title');
  await page.evaluate(() => localStorage.setItem('grs3', JSON.stringify({ v: 3, stars: [1, 1, 1, 1, 0], bestTime: [50, 60, 70, 70, null], bestScore: [1, 1, 1, 1, 0], starBits: [1, 1, 1, 1, 0], audioHintSeen: true, seenHints: { dragDone: true } })));
  await page.reload();
  await until(() => window.__dbg && window.__dbg.mode === 'title');
  const center = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; }, sel);
  const tapSel = async (sel) => { const c = await center(sel); if (!c) return false; await page.touchscreen.tap(c.x, c.y); return true; };
  const st = () => page.evaluate(() => { const s = window.__dbg.state(); return { mode: s.mode, stage: s.stage, t: s.t, f: s.lanes ? s.lanes.map((l) => l.f) : null }; });
  // a screen's buttons are armed 150 ms after it opens and a press that starts earlier never counts (R2.1): wait past it
  const armed = () => sleep(300);
  const toSelect = async () => { if ((await page.evaluate(() => window.__dbg.mode)) !== 'select') await page.evaluate(() => window.__dbg.select()); await until(() => window.__dbg.mode === 'select' && !!document.querySelector('[data-stage="1"]')); await armed(); };

  async function held(label, stage) {
    const entered = await until((n) => { const s = window.__dbg.state(); return s.mode === 'play' && (n == null || s.stage === n); }, stage);
    ok(entered, `${bn} ${label}: the stage opens (mode play${stage ? ', stage ' + stage : ''})`);
    if (!entered) return;
    const a = await st();
    const samples = [a.t];
    for (let k = 0; k < 5; k++) { await sleep(HOLD_MS / 5); samples.push((await st()).t); }
    const b = await st();
    const look = await page.evaluate(() => {
      const hint = document.querySelector('[data-hint="start"]');
      const g = document.querySelector('.gr-ghost');
      return {
        hint: !!hint && getComputedStyle(hint).visibility !== 'hidden' && hint.getBoundingClientRect().width > 0,
        ghost: !!g && getComputedStyle(g).display !== 'none' && g.getAnimations().some((x) => x.playState === 'running'),
      };
    });
    await page.screenshot({ path: path.join(OUT, `${label}-held.png`) });
    ok(samples.every((t) => t === 0), `${bn} ${label}: ${HOLD_MS} ms untouched, sim t stays 0 (${samples.join(', ')})`);
    ok(b.f && b.f.every((f) => f === 16.5), `${bn} ${label}: fronts at the rim (${b.f})`);
    if (b.stage !== 1) ok(look.hint, `${bn} ${label}: 「タッチで スタート」 shown while held`);
    ok(look.ghost, `${bn} ${label}: ghost hand running while held`);
    await page.touchscreen.tap(VW * 0.5, VH * 0.9);
    ok(await until(() => window.__dbg.state().t > 0.3), `${bn} ${label}: the first playfield touch starts the clock`);
    if (b.stage !== 1) ok(await until(() => { const e = document.querySelector('[data-hint="start"]'); return !e || getComputedStyle(e).visibility === 'hidden'; }), `${bn} ${label}: the start line is gone after the touch`);
  }

  // title (real tap) -> select
  await page.touchscreen.tap(VW / 2, VH * 0.62);
  await until(() => window.__dbg.mode === 'select', undefined, 5000);
  await toSelect();
  for (const id of [1, 2, 3, 4, 5]) {
    await toSelect();
    ok(await tapSel(`[data-stage="${id}"]`), `${bn} tap the stage ${id} card`);
    await held(`card-S${id}`, id);
  }
  // win -> つぎへ
  await toSelect(); await tapSel('[data-stage="2"]'); await held('card-S2b', 2);
  await page.evaluate(() => { const s = window.__dbg.sim; s.lanes.forEach((L) => { L.m = 0; L.cleared = true; }); });
  ok(await until(() => !!document.querySelector('[data-screen="win"] [data-action="next"]')), `${bn} win card with つぎへ`);
  await sleep(900); // the card's own entrance (buttons are armed after it opens)
  ok(await tapSel('[data-action="next"]'), `${bn} tap つぎへ`);
  await held('next-S3', 3);
  // lose -> もういちど button
  await page.evaluate(() => { const s = window.__dbg.sim; s.hearts = 0.01; s.lanes[1].f = 0; });
  ok(await until(() => !!document.querySelector('[data-screen="lose"] [data-action="retry"]')), `${bn} lose card`);
  await sleep(400);
  ok(await tapSel('[data-screen="lose"] [data-action="retry"]'), `${bn} tap もういちど`);
  await held('retryBtn-S3', 3);
  // lose -> tap anywhere on the card, only after its arming
  await page.evaluate(() => { const s = window.__dbg.sim; s.hearts = 0.01; s.lanes[1].f = 0; });
  ok(await until(() => !!document.querySelector('[data-screen="lose"][data-card-armed-at]')), `${bn} lose card (tap anywhere)`);
  const armedIn = await page.evaluate(() => Number(document.querySelector('[data-screen="lose"]').getAttribute('data-card-armed-at')) - performance.now());
  ok(armedIn > 300, `${bn} lose card: tap-anywhere armed ${armedIn.toFixed(0)} ms later (entrance)`);
  await until(() => performance.now() > Number(document.querySelector('[data-screen="lose"]').getAttribute('data-card-armed-at')) + 50);
  await page.touchscreen.tap(VW * 0.5, VH * 0.25);
  await held('cardTap-S3', 3);
  // pause -> やりなおす
  await page.evaluate(() => window.__dbg.pause());
  ok(await until(() => window.__dbg.mode === 'paused' && !!document.querySelector('[data-action="pause-retry"]')), `${bn} pause menu`);
  await sleep(300);
  ok(await tapSel('[data-action="pause-retry"]'), `${bn} tap やりなおす`);
  await held('pauseRetry-S3', 3);
  // R2.2: pause DURING the hold, tap the dim backdrop and press Space / arrows / A / D, then つづける: still held
  await toSelect(); await tapSel('[data-stage="2"]');
  await until(() => window.__dbg.state().mode === 'play');
  await page.evaluate(() => window.__dbg.pause());
  await until(() => window.__dbg.mode === 'paused' && !!document.querySelector('[data-action="resume"]'));
  await sleep(300);
  await page.touchscreen.tap(VW * 0.5, VH * 0.08); // the dim backdrop above the buttons
  for (const k of [' ', 'ArrowLeft', 'ArrowRight', 'a', 'd']) { await page.keyboard.down(k); await page.keyboard.up(k); }
  ok(await tapSel('[data-action="resume"]'), `${bn} tap つづける`);
  await until(() => window.__dbg.mode === 'play');
  await held('pauseBackdrop-S2', 2);
  // Daily
  await toSelect();
  ok(await tapSel('[data-daily]'), `${bn} tap the Daily card`);
  await held('daily', null);
  ok(errors.length === 0, `${bn} no page errors ${errors.slice(0, 3).join(' | ')}`);
  await browser.close();
}
console.log(fails ? `${fails} FAIL` : `ALL PASS; screenshots in ${OUT0}`);
process.exit(fails ? 1 : 0);
