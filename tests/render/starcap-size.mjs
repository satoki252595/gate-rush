// R2.1: measure the win card's star captions (クリア / ノーダメージ / あと Nびょう) on the REAL built game:
// font size >= 16 px (the game minimum) and every caption inside the card, at 375x549 / 375x667 / 402x714 / 440x796.
//   node tests/render/starcap-size.mjs --url http://localhost:4173/ [--out DIR]
// Test setup only: the sim state is edited so stage 2 ends at once with a win (all lanes cleared).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const OUT = arg('out', path.join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'starcap'));
fs.mkdirSync(OUT, { recursive: true });
const MIN_PX = 16; // R2.2: the real value (the game's minimum text size), not a loose 11 px floor
let fails = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++; };
const browser = await chromium.launch();
for (const size of ['375x549', '375x667', '402x714', '440x796']) {
  const [w, h] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate(() => localStorage.setItem('grs3', JSON.stringify({ v: 3, stars: [1, 0, 0, 0, 0], bestTime: [50, null, null, null, null], bestScore: [1000, 0, 0, 0, 0], starBits: [1, 0, 0, 0, 0], audioHintSeen: true })));
  await page.evaluate(() => window.__dbg.startStage(2));
  await page.waitForTimeout(600);
  // a win over par with a bleed: one caption of each kind (ok / missed / time)
  await page.evaluate(() => { const s = window.__dbg.sim; s.stats.heartsLost = 1; s.hearts = 4; s.t = s.p.par + 7; s.lanes.forEach((L) => { L.m = 0; L.cleared = true; }); });
  await page.waitForFunction(() => !!document.querySelector('[data-screen="win"] .gr-starcap'), null, { timeout: 15000 });
  await page.waitForTimeout(2600);
  const r = await page.evaluate(() => {
    const card = document.querySelector('[data-screen="win"]');
    const cb = card.getBoundingClientRect();
    return [...card.querySelectorAll('.gr-starcap')].map((e) => {
      const b = e.getBoundingClientRect();
      const range = document.createRange(); range.selectNodeContents(e); const tb = range.getBoundingClientRect();
      return { text: e.textContent, fontPx: parseFloat(getComputedStyle(e).fontSize), textH: +tb.height.toFixed(1), textW: +tb.width.toFixed(1),
        inside: b.left >= cb.left - 0.5 && b.right <= cb.right + 0.5 && b.top >= cb.top - 0.5 && b.bottom <= cb.bottom + 0.5 && tb.left >= 0 && tb.right <= innerWidth };
    });
  });
  await page.screenshot({ path: path.join(OUT, `win-${size}.png`) });
  for (const c of r) {
    ok(c.fontPx >= MIN_PX, `${size}: caption "${c.text}" font ${c.fontPx} px (>= ${MIN_PX})`);
    ok(c.inside, `${size}: caption "${c.text}" inside the card and the page (text ${c.textW}x${c.textH} px)`);
  }
  await ctx.close();
}
await browser.close();
console.log(fails ? `${fails} FAIL` : `ALL PASS; screenshots in ${OUT}`);
process.exit(fails ? 1 : 0);
