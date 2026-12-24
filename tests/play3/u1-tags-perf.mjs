// U1 B3 + the frame budget, on any build (served under /gate-rush/ by this script):
//   tags   a 480x390 window (short and wide: small gates): a later horn's tag and a squad's tag in every pair of
//          corridors, the cart in each: every tag at most 1.5 gate widths and centred on its gate (as v3-r1-looks) -
//          measured by what shows: a text that overflows its box (a word wider than the box) counts with its overflow
//   order  the stacking order of two tags while the cart hovers across the corridor boundary (x 2.15 +- 0.3, back and
//          forth 6 times): how often the order of the two tags flips (U1: hysteresis - it changes once at most)
//   frames 6 s of real-time autoplay on stage 1 and on stage 3 (the snowfall), the median / p95 frame CPU (ms) and the
//          frame interval - headless Chromium on this Mac, a comparison of builds, not a phone figure
//   shake  (U1.1 A2) tags up (a later horn's tag and a squad's tag, the cart in each corridor; 320x460 and 375x549), the
//          stage frozen, the camera shaken as by a hit / the win (a new shake every 0.45 s for 4 s): how often a tag is
//          RE-FITTED (its data-fit attribute rewritten; each re-fit is a forced layout and up to five font passes),
//          counted with a MutationObserver - works on any build. Target: 0 per second
//   node tests/play3/u1-tags-perf.mjs --dist <build> --out <file.json> [--port 5334]
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { startSwapServer } from '../sw/swap-server.mjs';

const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const DIST = resolve(opt('dist', 'dist')), OUT = resolve(opt('out', '.scratch/u1-tags-perf.json')), PORT = Number(opt('port', 5334));
const url = `http://localhost:${PORT}/gate-rush/?dbg=1`;
const server = await startSwapServer({ port: PORT, v1: DIST, v2: DIST, start: 'v1' });
const BR = opt('browser', 'chromium');
const browser = BR === 'webkit' ? await webkit.launch() : await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rec = { dist: DIST, browser: BR };
const SETUP = ([h, q, x, txt, seized]) => {
  const d = window.__dbg, g = d.game;
  d.startStage(1, 1203, false); d.freeze(true);
  const s = g.ses.s; s.plug[0] = 0; s.plug[2] = 0;
  s.cx = x; s.tx = x; s.inX = x; g.ses.prevCx = x; g.input.targetX = x;
  if (q >= 0) { s.sq[q] = 40; s.sqN[q] = 40; if (seized) s.seized[q] = 1; }
  if (h >= 0) { s.annC = h; s.annT = s.tick + 99999; g.scene.mouthText = txt || 'でたら うとう!'; g.scene.mouthBanner(h, 3); }
  g.ses.v = null;
};
const TAGS = () => {
  const sc = window.__dbg.game.scene;
  return { gates: [0, 1, 2].map((c) => sc.gatePx(c)), tags: [...document.querySelectorAll('#labels .mouth, #labels .seized')].filter((e) => e.style.visibility !== 'hidden').map((e) => { const r = e.getBoundingClientRect(); const sp = e.firstElementChild; const over = Math.max(0, sp.scrollWidth - sp.clientWidth); return { kind: e.classList.contains('mouth') ? 'horn' : 'squad', l: r.left - over / 2, r: r.right + over / 2, t: r.top, b: r.bottom, over, fs: parseFloat(getComputedStyle(sp).fontSize) }; }) };
};
{
  const page = await (await browser.newContext({ viewport: { width: 480, height: 390 }, deviceScaleFactor: 2 })).newPage();
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  const X = [-4.3, 0, 4.3];
  let worst = 0, off = 0, n = 0, minFs = 99;
  const cases = [];
  for (const [txt, seized] of [['でたら うとう!', false], ['てきが くる!', true]]) for (const k of [0, 1, 2]) for (const [h, q] of [[0, 1], [1, 0], [1, 2], [2, 1], [0, 2], [2, 0], [k, -1], [-1, k]]) {
    await page.evaluate(SETUP, [h, q, X[k], txt, seized]);
    await page.evaluate(() => window.__dbg.freeze(false)); await sleep(90); await page.evaluate(() => { window.__dbg.freeze(true); window.__dbg.game.ses.v = null; });
    await sleep(350);
    const r = await page.evaluate(TAGS);
    for (const t of r.tags) {
      const c = t.kind === 'horn' ? h : q; const g = r.gates[c];
      const w = (t.r - t.l) / g.w, o = Math.abs((t.l + t.r) / 2 - g.cx);
      worst = Math.max(worst, w); off = Math.max(off, o); n++; minFs = Math.min(minFs, t.fs);
      cases.push({ h, q, cart: k, txt, seized, kind: t.kind, widths: +w.toFixed(2), offPx: +o.toFixed(1), fs: t.fs });
    }
  }
  await page.screenshot({ path: OUT.replace(/\.json$/, '-480x390.png') });
  rec.tags = { size: '480x390', tags: n, worstGateWidths: +worst.toFixed(2), worstOffCentrePx: +off.toFixed(1), smallestFontPx: minFs, ok: worst <= 1.5 && off <= 3, cases };
  // the stacking order while the cart hovers on a corridor's edge (horn on 1, squad on 0): the edges of "the cart is in
  // corridor 1" (x -1.5) and "in corridor 0" (x -2.8), back and forth 6 times across each
  await page.evaluate(SETUP, [1, 0, -1.6]);
  const seq = [];
  const xs = [];
  for (let i = 0; i < 6; i++) for (const x of [-1.85, -1.7, -1.55, -1.4, -1.25, -1.4, -1.55, -1.7]) xs.push(x);
  for (let i = 0; i < 6; i++) for (const x of [-3.1, -2.95, -2.8, -2.65, -2.5, -2.65, -2.8, -2.95]) xs.push(x);
  for (const x of xs) {
    await page.evaluate((x) => { const g = window.__dbg.game, s = g.ses.s; s.cx = x; s.tx = x; s.inX = x; g.ses.prevCx = x; g.input.targetX = x; g.ses.v = null; window.__dbg.freeze(false); }, x);
    await sleep(70);
    await page.evaluate(() => window.__dbg.freeze(true));
    const r = await page.evaluate(TAGS);
    const ho = r.tags.find((t) => t.kind === 'horn'), sq = r.tags.find((t) => t.kind === 'squad');
    if (ho && sq) seq.push(ho.t < sq.t ? 'horn-above' : 'squad-above');
  }
  let flips = 0; for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) flips++;
  rec.order = { samples: seq.length, flips, first: seq[0], last: seq[seq.length - 1], ok: flips <= 1 };
  await page.context().close();
}
{
  const page = await (await browser.newContext({ viewport: { width: 375, height: 549 }, deviceScaleFactor: 2 })).newPage();
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  rec.frames = {};
  for (const st of [1, 3]) {
    await page.evaluate((st) => { const d = window.__dbg; d.startStage(st, 1203, false); d.ff(15, 'plan'); d.autoplay(true, 'plan'); }, st);
    await sleep(6000);
    rec.frames['stage' + st] = await page.evaluate(() => { const s = window.__dbg.stats(); return { frameMs: s.frameMs, cpuMs: s.cpuMs, calls: s.calls, tris: s.tris }; });
    await page.evaluate(() => window.__dbg.autoplay(false));
  }
  await page.context().close();
}
rec.shake = { cases: [] };
for (const [W, H] of [[320, 460], [375, 549]]) {
  const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  const X = [-4.3, 0, 4.3];
  for (const k of [0, 1, 2]) for (const [h, q] of [[k, (k + 1) % 3], [(k + 1) % 3, k], [k, -1]]) {
    await page.evaluate(SETUP, [h, q, X[k], 'でたら うとう!', false]);
    await page.evaluate(() => window.__dbg.freeze(false)); await sleep(90); await page.evaluate(() => { window.__dbg.freeze(true); window.__dbg.game.ses.v = null; });
    // (the stage's start dolly is finished first - it legitimately re-fits the tags while the gates grow - then the first
    // fit is done before counting)
    await page.evaluate(() => window.__dbg.game.scene.settleRig());
    await sleep(400);
    const r = await page.evaluate(async () => {
      const sc = window.__dbg.game.scene;
      let n = 0;
      const mo = new MutationObserver((ms) => { for (const m of ms) if (m.attributeName === 'data-fit') n++; });
      mo.observe(document.getElementById('labels'), { attributes: true, subtree: true, attributeFilter: ['data-fit'] });
      const tags = document.querySelectorAll('#labels .mouth, #labels .seized').length;
      const t0 = performance.now();
      while (performance.now() - t0 < 4000) { sc.shake(0.16, 0.6); await new Promise((r) => setTimeout(r, 450)); }
      await new Promise((r) => setTimeout(r, 50));
      mo.disconnect();
      return { tags, refits: n, perS: +(n / ((performance.now() - t0) / 1000)).toFixed(2) };
    });
    rec.shake.cases.push({ size: `${W}x${H}`, horn: h, squad: q, cart: k, ...r });
  }
  await page.context().close();
}
const tot = rec.shake.cases.reduce((a, c) => a + c.refits, 0), secs = rec.shake.cases.length * 4;
rec.shake.total = { refits: tot, perSecond: +(tot / secs).toFixed(2), worstCasePerSecond: Math.max(...rec.shake.cases.map((c) => c.perS)), seconds: secs };
fs.writeFileSync(OUT, JSON.stringify(rec, null, 1));
console.log(JSON.stringify({ tags: rec.tags && { worst: rec.tags.worstGateWidths, off: rec.tags.worstOffCentrePx, fs: rec.tags.smallestFontPx, ok: rec.tags.ok }, order: rec.order, frames: rec.frames, shake: rec.shake.total }));
await browser.close();
server.close();
