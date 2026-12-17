// Gate Rush v3 P2c screenshots: the practice stage with each lesson (fresh save, first start goes straight into it),
// its result card, the select after it; stage 1 at 10 / 30 / 60 s of a winning run on the P1d numbers (with the drawn
// edge, danger and the sim front), and the stage 1 loss card of a newcomer.
// node tests/play3/v3-shots-c.mjs <outdir> [browser] [sizes]   (URL env, default http://127.0.0.1:5191/v3.html)
// PRACTICE_PARAMS env (JSON): a debug stand-in for stage 0, used only while the sim has no STAGES[0]
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/shots-c';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '375x549,402x714,440x796').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
const STAND_IN = process.env.PRACTICE_PARAMS ? JSON.parse(process.env.PRACTICE_PARAMS) : null;
fs.mkdirSync(out, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];

for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
  await sleep(400);
  const usedStandIn = await page.evaluate((p) => {
    const g = window.__dbg.game;
    if (!g.hasPractice() && p) window.__dbg.practiceParams(p);
    return !!g.practiceParams;
  }, STAND_IN);
  const shot = (name) => page.screenshot({ path: `${out}/${br}-${W}x${H}-${name}.png` });
  const L = () => page.evaluate(() => window.__dbg.lesson());
  const ffUntil = async (pred, maxS, stepS, mode) => {
    for (let t = 0; t < maxS; t += stepS) {
      const s = await page.evaluate(([x, m]) => window.__dbg.ff(x, m), [stepS, mode]);
      if (s.over) return false;
      if (await page.evaluate(pred)) return true;
    }
    return false;
  };
  const rec = { size, br, usedStandIn, lessons: {} };

  // ---- the first start: the title button goes straight into the practice stage
  await page.click('#b-start');
  await sleep(500);
  rec.firstStart = await page.evaluate(() => { const s = window.__dbg.state(); return { stage: s.stage, holding: s.holding, mode: s.mode }; });
  await shot('P0-practice-hold');
  // lesson 1: aim (a real thumb rests on the page)
  await page.mouse.move(W / 2, H * 0.72); await page.mouse.down();
  await sleep(900);
  rec.lessons.aim = await L();
  await shot('P1-lesson-aim');
  await page.mouse.move(W / 2 + 110, H * 0.72, { steps: 12 }); // drag: aiming is done
  await sleep(400);
  await page.mouse.up();
  await page.evaluate(() => window.__dbg.freeze(true));
  // lessons 2-4: the left snow, the glowing gate, a squad in a mouth. They come in the order the field brings them (the
  // glow can burn before the snow line shows), so the thumb holds the centre (nothing dug) and each lesson is shot the
  // first time it is on. Once the snow line is shot, the newcomer bot plays on without its pop ('calm': digs the left
  // snow at 12 s, never reads the glow, defends every squad) - a long centre-only hold would lose the practice.
  const NAME = { dig: 'P2-lesson-dig', glow: 'P3-lesson-glow', squad: 'P4-lesson-squad' };
  for (let t = 0; t <= 45 && Object.keys(NAME).some((k) => !rec.lessons[k]); t += 0.2) {
    const cur = await L();
    if (NAME[cur.lesson] && !rec.lessons[cur.lesson]) { await sleep(700); rec.lessons[cur.lesson] = { ok: true, ...(await L()) }; await shot(NAME[cur.lesson]); }
    const st = await page.evaluate(([x, m]) => window.__dbg.ff(x, m), [0.2, rec.lessons.dig ? 'calm' : 'hold']);
    if (st.over) break;
  }
  for (const k of Object.keys(NAME)) if (!rec.lessons[k]) rec.lessons[k] = { ok: false, ...(await L()) };
  // lessons 5 and 6: the first full meter teaches the flick (wherever the cannon points); after the first pop, the next
  // full meter points the ghost at the big snow. The newcomer fills the meter on the centre and the left gate (each
  // gate type gives at most 60 %) and never aims at the big snow by itself.
  let ok = await ffUntil(() => window.__dbg.lesson().lesson === 'fever', 60, 0.1, 'calm');
  await sleep(700); rec.lessons.fever = { ok, ...(await L()) }; await shot('P5-lesson-flick-fever');
  await ffUntil(() => window.__dbg.game.ses.s.st.pops > 0, 20, 0.1, 'newcomer'); // the newcomer flicks
  ok = await ffUntil(() => window.__dbg.lesson().lesson === 'aimFever', 60, 0.1, 'calm');
  await sleep(700); rec.lessons.aimFever = { ok, ...(await L()) }; await shot('P6-lesson-aim-fever');
  // the newcomer finishes the practice stage
  await page.evaluate(() => window.__dbg.ff(150, 'newcomer'));
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 9000 }).catch(() => {});
  await sleep(1300);
  rec.practiceEnd = await page.evaluate(() => { const r = window.__dbg.state().sim.result; const n = document.getElementById('r-next'); return { win: r.win, time: Math.round(r.time), stars: r.stars, next: n && n.textContent }; });
  await shot('P7-practice-result');
  // the title now leads to the select, with the practice card above stage 1
  await page.evaluate(() => window.__dbg.title());
  await sleep(300);
  await page.click('#b-start');
  await sleep(500);
  rec.afterPractice = await page.evaluate(() => ({ screen: window.__dbg.state().screen, cards: [...document.querySelectorAll('#stages .st')].map((b) => b.dataset.stage) }));
  await shot('P8-select-after-practice');

  // ---- stage 1 on the P1d numbers: a winning run at 10 / 30 / 60 s (the plan, s30 route)
  await page.evaluate(() => { window.__dbg.freeze(true); window.__dbg.startStage(1, 1221, false); });
  rec.win = [];
  for (const T of [10, 30, 60]) {
    await page.evaluate((tt) => { const t = window.__dbg.state().t; if (t < tt) window.__dbg.ff(tt - t, 'plan'); }, T);
    await sleep(600);
    rec.win.push(await page.evaluate(() => { const s = window.__dbg.state(), sc = window.__dbg.game.scene, v = s.sim;
      return { t: s.t, over: s.over, f: v && +v.front.f.toFixed(3), red: v && v.red.total, blue: v && v.blue, drawnZ: +sc.drawnZ.toFixed(2), occZ: +sc.occZ.toFixed(2), danger: +sc.dangerK.toFixed(2), armyInCorridors: sc.w.blue.overrun, army: sc.w.blue.armyDrawn }; }));
    await shot(`S1-win-t${String(T).padStart(2, '0')}`);
  }
  await page.evaluate(() => window.__dbg.ff(120, 'plan'));
  await sleep(300);
  rec.winEnd = await page.evaluate(() => window.__dbg.telemetry().slice(-1)[0]);
  // ---- stage 1 loss of a newcomer: the loss card
  await page.evaluate(() => window.__dbg.startStage(1, 1206, false));
  await page.evaluate(() => window.__dbg.ff(150, 'newcomer'));
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 9000 }).catch(() => {});
  await sleep(700);
  rec.loss = await page.evaluate(() => { const pr = document.querySelector('.prog'); const t = document.querySelector('.ltip'); const r = window.__dbg.state().sim.result; return { win: r.win, time: Math.round(r.time), share: pr && pr.dataset.share, tip: t && t.textContent, front: window.__dbg.telemetry().slice(-1)[0] }; });
  await shot('S1-loss-card');
  rec.errors = errs.slice(0, 5);
  report.push(rec);
  fs.writeFileSync(`${out}/${br}-shots-c.json`, JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ size, br, standIn: usedStandIn, first: rec.firstStart, lessons: Object.fromEntries(Object.entries(rec.lessons).map(([k, v]) => [k, v.lesson + (v.ok === false ? '(NOT REACHED)' : '')])), practice: rec.practiceEnd, after: rec.afterPractice, win: rec.win, winEnd: rec.winEnd && { result: rec.winEnd.result, d: rec.winEnd.duration, below: rec.winEnd.overrunShare, f30: rec.winEnd.front30, f60: rec.winEnd.front60, end: rec.winEnd.frontEnd }, loss: rec.loss && { ...rec.loss, front: rec.loss.front && { below: rec.loss.front.overrunShare, f30: rec.loss.front.front30, end: rec.loss.front.frontEnd } }, errors: errs.length }));
  await ctx.close();
}
await browser.close();
