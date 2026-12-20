// D12: the pause-menu credits open as an in-game sheet (no new tab, no second game instance).
//   node tests/render/credits-sheet-check.mjs --url http://localhost:4173/ [--out <dir>]
// Pauses a stage, taps 「クレジット・ライセンス」, checks the sheet (complete content, scrolls by touch, 「とじる」 returns to the
// pause menu, still one page / no popup), and screenshots it at 375x549 and 440x796.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const OUT = arg('out', path.join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'credits-sheet'));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const [w, h] of [[375, 549], [440, 796]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  let popups = 0;
  ctx.on('page', () => { popups++; });
  await page.goto(URL + '?credits-check', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate(() => window.__dbg.startStage(2));
  await sleep(1500);
  await page.evaluate(() => window.__dbg.pause());
  await sleep(500);
  const tap = async (sel) => { const b = await page.locator(sel).boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await sleep(350); };
  ok(await page.locator('[data-action="credits"]').isVisible(), `${w}x${h}: pause menu shows the credits button`);
  const lb = await page.locator('[data-action="credits"]').boundingBox();
  ok(lb.height >= 40 && lb.width >= 44, `${w}x${h}: credits button is a real tap target (${Math.round(lb.width)}x${Math.round(lb.height)})`);
  await tap('[data-action="credits"]');
  const sheet = page.locator('[data-sheet="credits"]');
  ok(await sheet.isVisible(), `${w}x${h}: the sheet opened inside the pause screen`);
  ok(popups === 0 && page.url().includes('credits-check'), `${w}x${h}: no new tab / navigation (popups ${popups}, url ${page.url()})`);
  const txt = await page.locator('.gr-cs-body').innerText();
  for (const s of ['Adventures in Adventureland', 'Run Amok', 'Kevin MacLeod', 'CC BY 4.0', 'Gregor Quendel', 'Kenney', 'CC0 1.0', 'Changes made', 'three.js', 'footstep_snow_000 / footstep_snow_002 / footstep_snow_004']) ok(txt.includes(s), `${w}x${h}: sheet text has "${s}"`);
  const links = await page.locator('.gr-cs-body a').evaluateAll((a) => a.map((x) => [x.getAttribute('href'), x.target, x.rel]));
  ok(links.length >= 10 && links.every(([hr, t, r]) => /^https:/.test(hr) && t === '_blank' && /noopener/.test(r)), `${w}x${h}: ${links.length} external links, all https + target=_blank + noopener`);
  await page.screenshot({ path: path.join(OUT, `credits-${w}x${h}-top.png`) });
  const cs = await page.locator('.gr-cs-body').evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight, top: e.scrollTop }));
  ok(cs.sh > cs.ch, `${w}x${h}: content is taller than the sheet, so it scrolls (${cs.sh} > ${cs.ch})`);
  // real touch scroll (CDP synthesised touch gesture) must work although the page itself is touch-action:none
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(w / 2), y: Math.round(h * 0.6), yDistance: -Math.round(h * 0.5), gestureSourceType: 'touch', speed: 800 });
  await sleep(400);
  const after = await page.locator('.gr-cs-body').evaluate((e) => e.scrollTop);
  ok(after > 50, `${w}x${h}: a touch swipe scrolls the sheet (scrollTop ${cs.top} -> ${after})`);
  await page.locator('.gr-cs-body').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await sleep(200);
  await page.screenshot({ path: path.join(OUT, `credits-${w}x${h}-end.png`) });
  const endBox = await page.locator('.gr-cs-end').boundingBox();
  ok(endBox && endBox.y + endBox.height <= h + 1, `${w}x${h}: the end of the content is reachable on screen`);
  await tap('[data-action="credits-close"]');
  ok((await page.locator('[data-sheet="credits"]').count()) === 0, `${w}x${h}: 「とじる」 closed the sheet`);
  ok(await page.locator('[data-action="resume"]').isVisible() && (await page.evaluate(() => window.__dbg.mode)) === 'paused', `${w}x${h}: back on the pause menu, still paused`);
  await page.screenshot({ path: path.join(OUT, `credits-${w}x${h}-closed.png`) });
  ok(errors.length === 0, `${w}x${h}: no page errors ${errors.join('|')}`);
  await ctx.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nall passed');
process.exit(fails.length ? 1 : 0);
