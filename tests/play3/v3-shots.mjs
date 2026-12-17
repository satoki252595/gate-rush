// Gate Rush v3 P2: full-size screenshots of the beats (title, S1 start, a dig, a sortie, a glow, FEVER, the flood, win
// card, lose card; S2 and S3 once) at the three phone sizes. Uses window.__dbg.ff (the human plan, fast) to reach
// each beat; a beat that is reached by waiting for a sim condition says so in the log.
// node tests/play3/v3-shots.mjs <outdir> [browser] [sizes]   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/v3shots';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '375x549,402x714,440x796').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
// while the sim's P1c starting numbers are unwinnable (see REPORT), the win beats use a debug-only override
// debug stage override for the win beats; empty = the real numbers (the default since the P1c retune)
const WIN0 = JSON.parse(process.env.WIN_PARAMS || '{}');
const WIN = Object.keys(WIN0).length ? WIN0 : undefined;
fs.mkdirSync(out, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const log = [];
for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const shot = async (name) => { await page.screenshot({ path: `${out}/${br}-${W}x${H}-${name}.png` }); };
  const st = () => page.evaluate(() => window.__dbg.state());
  const ffUntil = async (pred, maxS, stepS = 0.2, mode = 'plan') => {
    for (let t = 0; t < maxS; t += stepS) {
      const s = await page.evaluate(([x, m]) => window.__dbg.ff(x, m), [stepS, mode]);
      if (s.over) return { ok: false, s };
      if (await page.evaluate(pred)) return { ok: true, s };
    }
    return { ok: false, s: await st() };
  };
  const settle = (ms = 450) => page.waitForTimeout(ms);
  await shot('01-title');
  // ---- stage 1 (win override for the later beats)
  // the sim only advances through ff (deterministic runs: no real-time ticks without a finger between the beats)
  await page.evaluate(() => window.__dbg.freeze(true));
  await page.evaluate((p) => window.__dbg.startStage(1, 1101, true, p), WIN);
  await settle(700);
  await shot('02-s1-start');
  let r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.corridors[0].plug > 0 && v.corridors[0].plug < v.corridors[0].plugMax * 0.6; }, 12, 0.1);
  await settle(120); await shot('03-dig'); log.push([size, 'dig', r.ok]);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.corridors.some((c) => c.squad && c.squad.state === 'announced'); }, 30, 0.1);
  await settle(300); await shot('04-sortie-horn'); log.push([size, 'horn', r.ok]);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.corridors.some((c) => c.squad && c.squad.state !== 'announced'); }, 5, 0.1);
  await settle(200); await shot('05-sortie-squad'); log.push([size, 'squad', r.ok]);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.corridors.some((c) => c.glow.state === 'burning' && c.glow.leftS > 1.6 && c.glow.leftS < 2.6); }, 20, 0.1);
  await settle(150); await shot('06-glow'); log.push([size, 'glow', r.ok]);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.corridors.some((c) => c.glow.state === 'flicker' && c.glow.toBurnS < 1.2); }, 20, 0.1);
  await settle(80); await shot('07-glow-flicker'); log.push([size, 'flicker', r.ok]);
  // the plan pops the moment the meter fills: hold the pop back to show the ready state and the aim mark
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.fever.ready && v.cannon.corridor === 2 && v.corridors[2].plug > 0 || (v.fever.ready && v.corridors[2].plug === 0); }, 60, 0.2, 'nopop');
  await settle(300); await shot('08-fever-ready'); log.push([size, 'ready', r.ok]);
  r = await ffUntil(() => window.__dbg.state().sim.fever.active, 10, 0.1);
  await settle(250); await shot('09-fever'); log.push([size, 'fever', r.ok]);
  r = await ffUntil(() => { const f = window.__dbg.state().sim.fever; return f.active && f.leftS < 4.6; }, 6, 0.1);
  await settle(150); await shot('10-flood'); log.push([size, 'flood', r.ok]);
  const fin = await page.evaluate(() => window.__dbg.ff(200));
  log.push([size, 'end', fin.sim && fin.sim.result ? fin.sim.result.win : null, fin.t]);
  await settle(800); await shot('11-win-castle');
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 8000 }).catch(() => {});
  await settle(1200); await shot('12-result-card');
  // ---- a loss (stage 1, seed 2202, a novice who holds the centre gate): the red line comes down, the margin card
  await page.evaluate(() => window.__dbg.startStage(1, 2202, false));
  for (let i = 0; i < 120; i++) { const s = await page.evaluate(() => window.__dbg.ff(0.5, 'hold')); if (s.over || (s.sim && s.sim.front.f < 0.2)) break; }
  await settle(300); await shot('13-overrun');
  await page.evaluate(() => window.__dbg.ff(80, 'hold'));
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 8000 }).catch(() => {});
  await settle(700); await shot('14-lose-card');
  // ---- stage 2 (sunset, swing) and stage 3 (ice, guard) once each
  await page.evaluate((p) => window.__dbg.startStage(2, 2301, false, p), WIN);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.t > 6 && v.corridors[0].plug === 0; }, 25, 0.25);
  await settle(300); await shot('15-s2'); log.push([size, 's2', r.ok]);
  await page.evaluate((p) => window.__dbg.startStage(3, 3301, false, p), WIN);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.t > 14; }, 20, 0.5);
  await settle(300); await shot('16-s3'); log.push([size, 's3', r.ok]);
  await page.evaluate((p) => window.__dbg.startStage(3, 3303, false, p), WIN);
  r = await ffUntil(() => { const v = window.__dbg.state().sim; return v.red.guardRevealed; }, 120, 0.5);
  await settle(300); await shot('17-s3-guard'); log.push([size, 'guard', r.ok]);
  log.push([size, 'errors', errs.length, errs.slice(0, 3)]);
  await ctx.close();
}
for (const l of log) console.log(JSON.stringify(l));
await browser.close();
