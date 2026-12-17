// Gate Rush v3 P2d screenshots, per page size: the FEVER gauge in each state (empty, two colours, one part at its cap
// with MAX and "ほかの ゲート!", full, in FEVER), the practice lines (aim, dig, the glow with its ghost, the stall line,
// the big snow, the flick with its arrow), the "できた!" chips, the cues (thumb up, a nudge, the answer to a missed
// flick), the stage-1 loss cards with the fifth tip and the stall tip, the title with its credits link.
// Real pointer input where the player acts (drags, flicks, lifting the thumb); the debug fast-forward between beats.
// node tests/play3/v3-shots-d.mjs <outdir> [browser] [sizes]   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/shots-d';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '375x549,402x714,440x796').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
fs.mkdirSync(out, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CX = [-4.3, 0, 4.3];
const report = [];

// text boxes that overlap (the tip, the chip, the gauge text and MAX, banners, mouth labels) - and anything under 16 px
const textCheck = (page) => page.evaluate(() => {
  const els = [...document.querySelectorAll('#tip.on, #tipok.on, #gtxt, #gmax.on, #bslot .banner span, .mouth span, .seized span, #fchip.on, .ltip, .res-title, .credit')]
    .filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05; });
  const boxes = els.map((e) => {
    // the INK of the text (a range over its text), not the padded box
    const rg = document.createRange(); rg.selectNodeContents(e); const r = rg.getBoundingClientRect();
    return { id: e.id || e.className, t: (e.textContent || '').trim().slice(0, 20), l: r.left, r: r.right, tp: r.top, b: r.bottom, fs: parseFloat(getComputedStyle(e).fontSize) };
  }).filter((b) => b.t);
  const over = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.l < b.r - 1 && b.l < a.r - 1 && a.tp < b.b - 1 && b.tp < a.b - 1) over.push(`${a.t} x ${b.t}`);
  }
  const W = innerWidth, H = innerHeight;
  return { over, small: boxes.filter((b) => b.fs < 16).map((b) => b.t), outside: boxes.filter((b) => b.l < -1 || b.r > W + 1 || b.tp < -1 || b.b > H + 1).map((b) => b.t), n: boxes.length };
});

for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  const rec = { size, br, shots: {} };
  const shot = async (name, extra = {}) => {
    await page.screenshot({ path: `${out}/${br}-${W}x${H}-${name}.png` });
    const st = await page.evaluate(() => { const l = window.__dbg.lesson(); return { t: window.__dbg.state().sim ? +window.__dbg.state().sim.t.toFixed(1) : null, text: l.text, chip: l.chip, lesson: l.lesson, gauge: l.gauge }; }).catch(() => ({}));
    rec.shots[name] = { ...st, ...extra, check: await textCheck(page) };
  };
  const L = () => page.evaluate(() => window.__dbg.lesson());
  const ffUntil = async (pred, maxS, step, mode) => {
    for (let t = 0; t < maxS; t += step) {
      const s = await page.evaluate(([x, m]) => window.__dbg.ff(x, m), [step, mode]);
      if (s.over) return false;
      if (await page.evaluate(pred)) return true;
    }
    return false;
  };
  let fx = Math.round(W / 2); const fy = Math.round(H * 0.8);
  const aimAt = async (wantX) => {
    const i = await page.evaluate(() => window.__dbg.input());
    const dx = (wantX - i.target) * i.travel;
    if (Math.abs(dx) <= 3) return;
    let nx = Math.max(22, Math.min(W - 22, fx + dx));
    if (nx !== fx + dx) { await page.mouse.up(); fx = Math.round(dx > 0 ? W * 0.18 : W * 0.82); await page.mouse.move(fx, fy); await page.mouse.down(); nx = fx + dx; }
    await page.mouse.move(Math.round(nx), fy, { steps: 10 }); fx = Math.round(nx);
  };
  const flick = async (dir = 1) => {
    for (let j = 1; j <= 5; j++) { await page.mouse.move(fx, fy + dir * j * 15); await sleep(8); }
    await sleep(60);
    for (let j = 1; j <= 7; j++) { await page.mouse.move(fx, fy + dir * (75 - j * 10)); await sleep(45); }
    await page.mouse.move(fx, fy);
  };

  // ---- the title (credits link)
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
  await sleep(500);
  await shot('T1-title-credits');
  rec.creditsHref = await page.evaluate(() => { const a = document.getElementById('b-credits'); return a && a.getAttribute('href'); });

  // ---- the practice: a thumb that does not move (aim gives up after 5 s, the dig line, a nudge at 8 s)
  await page.click('#b-start'); await sleep(500);
  await page.mouse.move(fx, fy); await page.mouse.down(); await sleep(700);
  await shot('G1-gauge-empty-aim-line');
  await page.evaluate(() => window.__dbg.freeze(true));
  await ffUntil(() => window.__dbg.lesson().lesson === 'dig', 8, 0.2, 'hold');
  await sleep(700); await shot('D1-dig-line-ghost');
  await ffUntil(() => /ひだりへ/.test(window.__dbg.lesson().text || ''), 12, 0.2, 'hold');
  await sleep(500); await shot('D2-nudge');
  // the thumb up 2 s in real time: the cue
  await page.evaluate(() => window.__dbg.freeze(false));
  await page.mouse.up(); await sleep(2200);
  await shot('D3-thumb-up-cue');
  await page.mouse.move(fx, fy); await page.mouse.down(); await sleep(300);
  // follow the dig line with the real thumb until the left snow is open (the chip), then the two-colour gauge
  await aimAt(CX[0]);
  for (let i = 0; i < 40; i++) { const l = await L(); if (l.chip) break; await sleep(150); }
  await shot('D4-done-chip');
  await page.evaluate(() => window.__dbg.freeze(true));
  await ffUntil(() => { const g = window.__dbg.lesson().gauge; return g && g.mg[0] > 0.08 && g.mg[1] > 0.08 && g.capG < 0; }, 20, 0.2, 'calm');
  await sleep(400); await shot('G2-gauge-two-colours');
  // the glow line with its ghost (a glowing open gate the cannon is not in), then follow it with the real thumb
  const glowOk = await ffUntil(() => { const l = window.__dbg.lesson(); return l.lesson === 'glow' && l.ghost && l.ghost.kind === 'drag'; }, 40, 0.1, 'left');
  await sleep(700); await shot('D5-glow-line-ghost', { reached: glowOk });
  if (glowOk) {
    const c = (await L()).ghost.c;
    await page.evaluate(() => window.__dbg.freeze(false));
    await aimAt(CX[c]);
    for (let i = 0; i < 60; i++) { const l = await L(); if (l.chip && /きんいろ/.test(l.chip)) break; await sleep(150); }
    await shot('D6-glow-done-chip');
    await page.evaluate(() => window.__dbg.freeze(true));
  }
  // one gate at its cap: the stall line, MAX and ほかの ゲート! (hold the left gate)
  const capOk = await ffUntil(() => { const l = window.__dbg.lesson(); return l.gauge && l.gauge.capForS >= 2.2 && l.lesson === 'stall'; }, 40, 0.1, 'left');
  await sleep(500); await shot('G3-gauge-cap-stall-line', { reached: capOk });
  // a full meter: the big-snow line first (FEVER OK!)
  const fullOk = await ffUntil(() => window.__dbg.lesson().lesson === 'aimFever', 40, 0.1, 'calm');
  await sleep(700); await shot('G4-gauge-full-big-snow-line', { reached: fullOk });
  // at the big snow: the flick line with its arrow; then a flick UP (missed: the ghost shakes, the arrow pulses)
  await page.evaluate(() => window.__dbg.freeze(false));
  await aimAt(CX[2]);
  for (let i = 0; i < 30; i++) { const l = await L(); if (l.lesson === 'fever') break; await sleep(150); }
  await sleep(500); await shot('D7-flick-line-arrow');
  await flick(-1); await sleep(250);
  await shot('D8-missed-flick-answer');
  await flick(1); await sleep(900);
  await shot('G5-gauge-in-fever');
  rec.practice = await page.evaluate(() => { const s = window.__dbg.state().sim; return { t: s.t, bigOpen: s.corridors[2].plug === 0, pops: window.__dbg.game.ses.s.st.pops, missed: window.__dbg.game.tele.missedFlicks }; });
  await page.mouse.up();

  // ---- stage 1 losses: the fifth tip (a newcomer who did the four things) and the stall tip
  for (const [name, mode, seed] of [['L1-loss-fifth-tip', 'newcomer', 1206], ['L2-loss-stall-tip', 'left', 1206]]) {
    await page.evaluate(([sd]) => window.__dbg.startStage(1, sd, false), [seed]);
    await page.evaluate((m) => window.__dbg.ff(150, m), mode);
    await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 9000 }).catch(() => {});
    await sleep(1300);
    const tip = await page.evaluate(() => { const e = document.querySelector('.ltip'); return e ? { key: e.getAttribute('data-tip'), text: e.textContent, fits: e.scrollWidth <= e.clientWidth + 1 } : null; });
    await shot(name, { tip });
  }
  rec.errors = errs.length; rec.errorText = errs.slice(0, 3);
  report.push(rec);
  console.log(JSON.stringify({ size, br, errors: errs.length, practice: rec.practice, shots: Object.fromEntries(Object.entries(rec.shots).map(([k, v]) => [k, { text: v.text, chip: v.chip, gauge: v.gauge && v.gauge.text, reached: v.reached, tip: v.tip && v.tip.key, over: v.check && v.check.over.length, small: v.check && v.check.small.length, outside: v.check && v.check.outside.length }])) }));
  await ctx.close();
}
fs.writeFileSync(`${out}/${br}-shots-d.json`, JSON.stringify(report, null, 1));
await browser.close();
