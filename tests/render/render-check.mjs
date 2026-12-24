// GDD 3.2 render test + 3.4 thumb occlusion + 13.5 button rules, on the REAL built game in Chromium.
//   npm run build && npx vite preview --port 4173 &   then   node tests/render/render-check.mjs [--url http://localhost:4173/]
// Sizes: 375x549 (iPhone SE Safari), 375x667, 402x714 (iPhone 17 Safari), 402x714 with safeTop 59 (PWA), 440x796.
// Saves screenshots with the occlusion overlay to .scratch/gamebot-qa/v2/render/ and exits 1 on any failed assertion.
import { chromium } from 'playwright';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const OUT = arg('out', (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/render'); // evidence root: GR_QA_DIR
fs.mkdirSync(OUT, { recursive: true });
const SIZES = [[375, 549, 0], [375, 667, 0], [402, 714, 0], [402, 714, 59], [440, 796, 0]];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails.push(msg); };
const inter = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const circleHits = (c, r, b) => { const nx = Math.max(b.x, Math.min(c.x, b.x + b.w)), ny = Math.max(b.y, Math.min(c.y, b.y + b.h)); return Math.hypot(nx - c.x, ny - c.y) < r; };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const [W, H, safeTop] of SIZES) {
  const tag = `${W}x${H}${safeTop ? '-safe' + safeTop : ''}`;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?render-check=' + tag, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  // simulate a notched home-screen app: CSS env() insets for the UI layers + the controller's safe-area probe
  if (safeTop) await page.evaluate((st) => { const css = document.createElement('style'); css.textContent = `.gr-ui{--sat:${st}px !important}`; document.head.appendChild(css); const p = document.getElementById('safe-probe'); if (p) p.style.setProperty('padding-top', st + 'px', 'important'); window.__game.layout(); }, safeTop);
  await page.screenshot({ path: `${OUT}/${tag}-title.png` });
  await page.evaluate(() => window.__dbg.startStage(1));
  await sleep(2200);
  const m = await page.evaluate(() => {
    const d = window.__dbg, rect = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
    const q = (s) => [...document.querySelectorAll(s)].filter((e) => { const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05; });
    const stageRect = document.getElementById('stage').getBoundingClientRect();
    return {
      cam: d.camera(), cannon: d.project('cannon'), base: d.project('cannonBase'), rim: d.project('rim'),
      pills: q('[data-pill]').map(rect), chains: q('[data-chain]').map(rect),
      hud: Object.fromEntries(['hearts', 'horde', 'menu', 'sound', 'laneclock'].map((k) => [k, rect(document.querySelector(`[data-hud="${k}"]`))])),
      stage: { x: stageRect.x, y: stageRect.y, w: stageRect.width, h: stageRect.height },
    };
  });
  const sx = m.stage.x;
  const cy = m.cannon.y / H;
  const [bLo, bHi] = H <= 600 ? [0.745, 0.785] : [0.68, 0.74]; // GDD 3.2: short pages seat the cannon lower
  ok(cy >= bLo && cy <= bHi, `${tag}: cannon top at ${(100 * cy).toFixed(1)}% height (${100 * bLo}-${100 * bHi}%)`);
  if (H <= 600) {
    const par = await page.evaluate(() => window.__game.r.project(0, 0, -2.5).y / window.__game.H);
    ok(1 - par <= 0.17 && 1 - par >= 0.14, `${tag}: fort band is ${(100 * (1 - par)).toFixed(1)}% of the page (14-17%)`);
  }
  ok(m.rim.y >= Math.max(0.2 * H, safeTop + 0.17 * H), `${tag}: rim y ${m.rim.y.toFixed(0)} >= max(20%H, safeTop+17%H) = ${Math.max(0.2 * H, safeTop + 0.17 * H).toFixed(0)}`);
  ok(m.pills.length === 4, `${tag}: 4 lane pills visible (${m.pills.length})`);
  let ov = false;
  for (let i = 0; i < m.pills.length; i++) for (let j = i + 1; j < m.pills.length; j++) if (inter(m.pills[i], m.pills[j])) ov = true;
  ok(!ov, `${tag}: no lane pill overlaps a neighbour`);
  for (const [k, r] of Object.entries(m.hud)) {
    ok(!!r && r.x >= sx - 0.5 && r.y >= safeTop - 0.5 && r.x + r.w <= sx + m.stage.w + 0.5 && r.y + r.h <= H + 0.5, `${tag}: HUD ${k} inside the visible page ${r ? `[${r.x.toFixed(0)},${r.y.toFixed(0)} ${r.w.toFixed(0)}x${r.h.toFixed(0)}]` : 'missing'}`);
    if (r && (k === 'menu' || k === 'sound')) ok(r.w >= 47.5 && r.h >= 47.5, `${tag}: ${k} button >= 48x48 (${r.w.toFixed(0)}x${r.h.toFixed(0)})`);
  }
  const lc = m.hud.laneclock;
  if (lc) ok(lc.y >= 0.1 * H - 2 + safeTop * 0 && lc.y + lc.h <= 0.18 * H + safeTop + 2, `${tag}: lane-clock bar at ${(100 * lc.y / H).toFixed(1)}-${(100 * (lc.y + lc.h) / H).toFixed(1)}% (target 11-17%)`);
  // thumb occlusion: 70 px circle centred at 88% height must not cover cannon, lane clock, pills, chain labels
  const thumb = { x: sx + m.stage.w / 2, y: 0.88 * H };
  const cannonBox = { x: sx + m.base.x - 0.8 * m.base.s, y: m.cannon.y - 1.4 * m.base.s, w: 1.6 * m.base.s, h: 1.4 * m.base.s + (m.base.y - m.cannon.y) };
  ok(!circleHits(thumb, 35, cannonBox), `${tag}: thumb circle at 88% does not cover the cannon`);
  ok(!lc || !circleHits(thumb, 35, lc), `${tag}: thumb circle does not cover the lane clock`);
  ok(!m.pills.some((p) => circleHits(thumb, 35, p)) && !m.chains.some((p) => circleHits(thumb, 35, p)), `${tag}: thumb circle does not cover pills / chain labels`);
  // cannon at both clamp extremes (real touch drags), also during a shake + FOV punch
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  for (const dir of [-1, 1]) {
    let fx = sx + m.stage.w / 2; const fy = 0.88 * H;
    await touch('touchStart', fx, fy);
    for (let k = 0; k < 40; k++) { fx += dir * 12; if (fx < sx + 20 || fx > sx + m.stage.w - 20) { await touch('touchEnd', fx, fy); fx = sx + m.stage.w / 2; await touch('touchStart', fx, fy); } await touch('touchMove', fx, fy); await sleep(16); }
    await sleep(500);
    await page.evaluate(() => { window.__game.r.fx.shake(0.3, 0.4); window.__game.r.fx.fovPunch(10, 0.5); window.__game.r.fx.dolly(0.08, 0.5); });
    let worst = 0;
    for (let k = 0; k < 12; k++) {
      const e = await page.evaluate(() => { const g = window.__game, x = g.ses.s.cannon.x; const a = g.r.project(x - 1.6, 0.26, 0), b = g.r.project(x + 1.6, 0.26, 0), c = g.r.project(x, 1.9, 0); return { a: a.x, b: b.x, top: c.y, W: g.W, H: g.H, x }; });
      worst = Math.max(worst, -e.a, e.b - e.W, -e.top);
      await sleep(40);
    }
    const st = await page.evaluate(() => window.__dbg.state());
    ok(worst <= 0, `${tag}: cannon + FEVER ring (r 1.6 u) fully visible at x=${st.cannon} during shake/FOV/dolly (worst overflow ${worst.toFixed(1)} px)`);
    await page.screenshot({ path: `${OUT}/${tag}-extreme-${dir < 0 ? 'left' : 'right'}.png` });
    await touch('touchEnd', fx, fy);
  }
  // overlay screenshot
  await page.evaluate(({ x, y }) => { const d = document.createElement('div'); d.style.cssText = `position:fixed;left:${x - 35}px;top:${y - 35}px;width:70px;height:70px;border-radius:50%;background:rgba(255,0,255,.35);border:2px solid #f0f;z-index:99;pointer-events:none`; document.body.appendChild(d); }, thumb);
  await page.screenshot({ path: `${OUT}/${tag}-t2-occlusion.png` });
  // pause screen buttons
  await page.evaluate(() => window.__dbg.pause());
  await sleep(400);
  const btns = await page.evaluate(() => [...document.querySelectorAll('#screens button:not(.gr-credits-link)')].filter((b) => b.offsetParent).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim().slice(0, 12), x: r.x, y: r.y, w: r.width, h: r.height }; }));
  await page.screenshot({ path: `${OUT}/${tag}-pause.png` });
  for (const b of btns) ok(b.w >= 47.5 && b.h >= 47.5 && b.y + b.h <= 0.8 * H + 0.5, `${tag}: pause button "${b.t}" ${b.w.toFixed(0)}x${b.h.toFixed(0)} bottom ${(100 * (b.y + b.h) / H).toFixed(0)}% (>=48, above 80%)`);
  ok(errors.length === 0, `${tag}: no page errors ${errors.join(' | ')}`);
  await ctx.close();
}
await browser.close();
console.log(`\n${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}; screenshots in ${OUT}`);
process.exitCode = fails.length ? 1 : 0;
