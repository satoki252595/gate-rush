// Gate Rush v3 P2e A4: the lesson strip, one slot each. A first practice from an empty save is played in real time by
// the newcomer bot (autoplay) and sampled every 0.25 s; every sample checks:
//   R1 the cart and its ring are never under the line pill (#tip)
//   R2 the "できた!" chip (the green banner) never overlaps the pill's text or the ghost hand
//   R3 the ghost hand never sits on the pill's text
//   R4 a drag ghost at rest points at its target: the fingertip within 14 px of the front of the target corridor's snow
// plus the pill below the parapet top (the crew stands above it) and inside the page.
// node tests/play3/v3-strip.mjs <outdir> [browser] [sizes] [seconds]   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/strip';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '375x549').split(',');
const SECS = +(process.argv[5] || 40);
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
fs.mkdirSync(out, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];

for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  const viol = { R1: 0, R2: 0, R3: 0, R4: 0, strip: 0 };
  const seen = { pill: 0, chip: 0, ghost: 0, dragRest: 0 };
  const firsts = {};
  let n = 0;
  // two phases: (a) a still thumb - the aim line gives up, the dig line and its drag ghost stay up (R4 at rest);
  // (b) the newcomer bot plays the practice (lines, chips, squads, FEVER)
  for (const phase of ['still', 'bot']) {
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  await page.click('#b-start'); await sleep(300);
  if (phase === 'bot') await page.evaluate(() => window.__dbg.autoplay(true, 'newcomer'));
  else { await page.mouse.move(W / 2, H * 0.6); await page.mouse.down(); }
  const t0 = Date.now();
  while (Date.now() - t0 < (phase === 'still' ? 14 : SECS) * 1000) {
    const f = await page.evaluate(() => {
      const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; };
      const ink = (e) => { const rg = document.createRange(); rg.selectNodeContents(e); const r = rg.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      const vis = (e) => { for (let a = e; a && a !== document.documentElement; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false; } return true; };
      const g = window.__dbg.game, sc = g.scene, st = window.__dbg.state();
      if (!st.sim || st.over || st.mode !== 'play') return { over: true };
      const tip = document.getElementById('tip');
      const pill = tip.classList.contains('on') && vis(tip) ? { box: box(tip), text: ink(tip) } : null;
      const chipEl = document.querySelector('#bslot .banner.ok span');
      const chip = chipEl && vis(chipEl) ? box(chipEl) : null;
      const gh = document.getElementById('ghost');
      const ghost = gh.classList.contains('on') && +getComputedStyle(gh).opacity > 0.3 ? box(gh.querySelector('svg:not(.arr)')) : null;
      const rc = sc.rects();
      const l = window.__dbg.lesson();
      let rest = null;
      if (ghost && l.ghost && l.ghost.kind === 'drag') {
        const u = (g.ghostT % 1.4) / 1.4;
        if (u > 0.62 && u < 0.78) { const tg = sc.corridorTargetPx(l.ghost.c); const m = new DOMMatrix(getComputedStyle(gh).transform); rest = { tip: { x: m.e + 19, y: m.f + 5 }, target: tg }; }
      }
      return { over: false, t: st.sim.t, pill, chip, ghost, cart: rc.cannon, ring: rc.ring, parapetTop: innerHeight - (innerHeight < 520 ? 76 : 90) + 2, H: innerHeight, W: innerWidth, rest, line: l.text };
    });
    if (f.over) break;
    n++;
    const hit = (a, b) => a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
    const asBox = (r) => r && (r.l !== undefined ? r : { l: r.x, r: r.right ?? r.x + r.w, t: r.y, b: r.bottom ?? r.y + r.h });
    const cart = asBox(f.cart), ring = asBox(f.ring);
    const note = (k, extra) => { viol[k]++; if (!firsts[k]) { firsts[k] = { t: +f.t.toFixed(1), line: f.line, ...extra }; page.screenshot({ path: `${out}/${br}-${size}-${k}-first.png` }).catch(() => {}); } };
    if (f.pill) {
      seen.pill++;
      if (hit(cart, f.pill.box) || hit(ring, f.pill.box)) note('R1', { cart, ring, pill: f.pill.box });
      if (f.pill.box.t < f.parapetTop - 1 || f.pill.box.b > f.H || f.pill.box.l < 0 || f.pill.box.r > f.W) note('strip', { pill: f.pill.box, parapetTop: f.parapetTop });
      if (f.ghost && hit(f.ghost, f.pill.text)) note('R3', { ghost: f.ghost, text: f.pill.text });
      if (f.chip && hit(f.chip, f.pill.text)) note('R2', { chip: f.chip, text: f.pill.text });
    }
    if (f.chip) { seen.chip++; if (f.ghost && hit(f.chip, f.ghost)) note('R2', { chip: f.chip, ghost: f.ghost }); }
    if (f.ghost) seen.ghost++;
    if (f.rest) { seen.dragRest++; const d = Math.hypot(f.rest.tip.x - f.rest.target.x, f.rest.tip.y - f.rest.target.y); if (d > 14) note('R4', { d: +d.toFixed(1), ...f.rest }); }
    await sleep(250);
  }
  if (phase === 'still') await page.mouse.up();
  }
  await page.screenshot({ path: `${out}/${br}-${size}-end.png` });
  const rec = { size, br, samples: n, seen, viol, firsts, errors: errs.length, ok: Object.values(viol).every((v) => v === 0) && seen.pill > 0 && seen.ghost > 0 };
  report.push(rec);
  console.log(JSON.stringify(rec));
  await page.context().close();
}
fs.writeFileSync(`${out}/${br}-strip.json`, JSON.stringify(report, null, 1));
await browser.close();
