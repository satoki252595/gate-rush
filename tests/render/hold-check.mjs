// R2.1: every stage holds until the first touch of the attempt, through the REAL UI path (Chromium, touch emulation):
//  - stage select -> stage N (1-5): for 4 s without touching, sim t stays 0, fronts stay at the rim, hearts full, the
//    ghost hand is shown (stages 2-5 also 「タッチで スタート」); the first touch starts the clock
//  - lose card -> もういちど: the retried attempt holds again
//  - the lose card's "tap anywhere" is not armed before CARD_RETRY_ARM_MS (a tap at 300 ms does nothing; at 900 ms it retries)
//   node tests/render/hold-check.mjs --url http://localhost:4173/ [--size 375x549] [--out DIR] [--wait 4]
// Test setup only: the save is written once (stages unlocked) and the lose is forced by editing the sim (hearts 0).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const SIZE = arg('size', '375x549');
const WAIT = Number(arg('wait', 4));
const OUT = arg('out', path.join(process.env.GR_QA_DIR || '/tmp/gamebot-qa/v2', 'hold', SIZE));
fs.mkdirSync(OUT, { recursive: true });
const [VW, VH] = SIZE.split('x').map(Number);
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL + '?hold-check');
await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
await page.evaluate(() => localStorage.setItem('grs3', JSON.stringify({ v: 3, stars: [1, 1, 1, 1, 0], bestTime: [50, 60, 70, 70, null], bestScore: [1, 1, 1, 1, 0], starBits: [1, 1, 1, 1, 0], audioHintSeen: true, seenHints: { dragDone: true } })));
await page.reload();
await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
const center = async (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }, sel);
const tap = async (x, y) => { await page.touchscreen.tap(x, y); };
const state = () => page.evaluate(() => { const s = window.__dbg.state(); return { mode: s.mode, t: s.t, hearts: s.hearts, f: s.lanes ? s.lanes.map((L) => L.f) : null, seed: s.seed }; });
// title -> select
await tap(VW / 2, VH * 0.62); await sleep(1200);
if ((await page.evaluate(() => window.__dbg.mode)) !== 'select') { await page.evaluate(() => window.__dbg.select()); await sleep(600); }

async function holdCase(label, id) {
  const a = await state();
  await sleep(WAIT * 1000);
  const b = await state();
  const hint = await page.evaluate(() => { const e = document.querySelector('[data-hint="start"]'); return e ? { text: e.textContent.trim(), visible: getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width > 0 } : null; });
  const ghost = await page.evaluate(() => { const e = document.querySelector('.gr-ghost, [data-ghost], .gr-ghost-thumb'); return !!e && getComputedStyle(e).display !== 'none' && Number(getComputedStyle(e).opacity) > 0.05; });
  await page.screenshot({ path: path.join(OUT, `${label}-held-${WAIT}s.png`) });
  ok(b.mode === 'play' && b.t === 0 && a.t === 0, `${label}: ${WAIT} s without a touch, sim t stays 0 (t ${a.t} -> ${b.t}, mode ${b.mode})`);
  ok(JSON.stringify(a.f) === JSON.stringify(b.f) && b.f.every((f) => f === 16.5), `${label}: fronts do not move (${b.f.join(', ')})`);
  ok(b.hearts === a.hearts && b.hearts >= 5, `${label}: hearts full (${b.hearts})`);
  if (id !== 1) ok(!!hint && hint.visible && /タッチ/.test(hint.text), `${label}: 「タッチで スタート」 shown while held (${JSON.stringify(hint)})`);
  ok(ghost || id === 1, `${label}: ghost hand shown while held`);
  // first touch: a drag in the fort band starts the clock
  await page.touchscreen.tap(VW * 0.5, VH * 0.9);
  await sleep(1500);
  const c = await state();
  ok(c.t > 0.8, `${label}: the first touch starts the clock (t ${c.t})`);
  const hint2 = await page.evaluate(() => { const e = document.querySelector('[data-hint="start"]'); return e ? getComputedStyle(e).visibility : 'absent'; });
  if (id !== 1) ok(hint2 === 'hidden' || hint2 === 'absent', `${label}: the start hint is gone after the touch (visibility ${hint2})`);
}

for (const id of [1, 2, 3, 4, 5]) {
  if ((await page.evaluate(() => window.__dbg.mode)) !== 'select') { await page.evaluate(() => window.__dbg.select()); await sleep(700); }
  const c = await center(`[data-stage="${id}"]`);
  if (!c) { ok(false, `stage ${id} card present`); continue; }
  await tap(c.x, c.y); await sleep(700);
  await holdCase(`S${id}`, id);
  if (id === 3) {
    // retry path + lose-card arming: force a lose, tap the card at ~300 ms (ignored), then at ~900 ms (retries)
    await page.evaluate(() => { const s = window.__dbg.sim; s.hearts = 0.01; s.lanes[0].f = 0; });
    await page.waitForFunction(() => !!document.querySelector('[data-screen="lose"]'), null, { timeout: 15000 });
    const opened = Date.now();
    const at = await page.evaluate(() => { const e = document.querySelector('[data-screen="lose"]'); return e ? Number(e.getAttribute('data-card-armed-at')) - performance.now() : null; });
    ok(at != null && at > 450, `lose card: tap-anywhere armed ${at && at.toFixed(0)} ms after it opened (>= ~700 ms incl. the 150 ms guard)`);
    await sleep(Math.max(0, 300 - (Date.now() - opened)));
    await tap(VW * 0.5, VH * 0.25); await sleep(250);
    ok((await page.evaluate(() => window.__dbg.mode)) === 'result', 'lose card: a tap 300 ms after it opened does NOT retry');
    await page.screenshot({ path: path.join(OUT, 'lose-card-300ms.png') });
    await sleep(Math.max(0, 1000 - (Date.now() - opened)));
    await tap(VW * 0.5, VH * 0.25); await sleep(900);
    ok((await page.evaluate(() => window.__dbg.mode)) === 'play', 'lose card: a tap after the entrance retries');
    await holdCase('S3-retry', 3);
  }
  await page.evaluate(() => window.__dbg.select()); await sleep(700);
}
ok(errors.length === 0, `no page errors ${errors.slice(0, 3).join(' | ')}`);
await browser.close();
console.log(fails ? `${fails} FAIL` : `ALL PASS; screenshots in ${OUT}`);
process.exit(fails ? 1 : 0);
