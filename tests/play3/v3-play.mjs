// Gate Rush v3 P2 check: the real build played through REAL pointer events (mouse pointer, button 0) by a scripted
// player that ports the sim's human plan (src/sim3 brainAct with HUMAN_PLAN, read through __dbg.bot()) to finger
// moves: relative drag to the corridor the plan wants, a downward flick for FEVER. Per browser and page size:
//   - title -> select -> stage 1 by clicks; the LOSE path: a novice who drags to the centre gate and holds (margin card,
//     retry < 3 s)
//   - the WIN path (stage 1, seed 1203, the human plan), with pause / resume and hidden / back in the middle; then
//     "next" -> stage 2 waits for a touch. Both on the stage's real numbers (WIN_PARAMS env: a debug override)
//   - margins (cart, ring, boards inside the page at both cannon extremes and peak shake), every visible text >= 16 px,
//     console errors, frame stats of the finale
// node tests/play3/v3-play.mjs <browser> <sizes> <outdir>   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const br = process.argv[2] || 'chromium';
const sizes = (process.argv[3] || '375x549,402x714,440x796').split(',');
const outDir = process.argv[4] || '.scratch/v3play';
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
// stage overrides for the win path (debug only); empty = the stage's real numbers (the default since the P1c retune)
const WIN = JSON.parse(process.env.WIN_PARAMS || '{}');
const winParams = Object.keys(WIN).length ? WIN : undefined;
// P2c: a debug stand-in for the practice stage, used ONLY while the sim has no STAGES[0] (PRACTICE_PARAMS env, JSON)
const STAND_IN = process.env.PRACTICE_PARAMS ? JSON.parse(process.env.PRACTICE_PARAMS) : null;
fs.mkdirSync(outDir, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function playOut(page, W, H, opts = {}) {
  // the finger: down in the lower middle of the page (never on a button), then steer and flick
  let fx = Math.round(W / 2), fy = Math.round(H * 0.72);
  await page.mouse.move(fx, fy);
  await page.mouse.down();
  const t0 = Date.now();
  let flicks = 0, downs = 1, moves = 0, lastTick = -1, frozen = 0, maxInFlight = 0, finale = null, pauseDone = !opts.pauseAt, hideDone = !opts.hideAt;
  const checks = {};
  for (;;) {
    const kind = opts.kind || 'plan';
    const s = await page.evaluate((kind) => {
      const st = window.__dbg.state(), b = window.__dbg.bot(kind), i = window.__dbg.input();
      return { over: st.over, mode: st.mode, t: st.t, tick: st.tick, ready: !!(st.sim && st.sim.fever.ready), red: st.sim ? st.sim.red.total : 0, inFlight: st.sim ? st.sim.inFlight : 0, b, i };
    }, kind);
    if (s.over || s.mode === 'result') break;
    if (Date.now() - t0 > (opts.maxMs || 200000)) { checks.timeout = true; break; }
    maxInFlight = Math.max(maxInFlight, s.inFlight);
    if (s.tick === lastTick) frozen++; else frozen = 0;
    lastTick = s.tick;
    // pause / resume in the middle (real clicks on the HUD pause and the resume button)
    if (!pauseDone && s.t > opts.pauseAt) {
      pauseDone = true;
      await page.mouse.up();
      await page.click('#pause');
      await sleep(150);
      const a = await page.evaluate(() => ({ mode: window.__dbg.state().mode, tick: window.__dbg.state().tick, enabled: window.__dbg.input().enabled, screen: window.__dbg.state().screen }));
      await sleep(1000);
      const b2 = await page.evaluate(() => window.__dbg.state().tick);
      await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-paused.png` });
      await page.click('#b-resume');
      await sleep(150);
      const c = await page.evaluate(() => ({ mode: window.__dbg.state().mode, enabled: window.__dbg.input().enabled }));
      // P2d: after a resume the game is back at hold-to-start: the sim does not run until the thumb is down again
      const h0 = await page.evaluate(() => ({ tick: window.__dbg.state().tick, holding: window.__dbg.state().holding }));
      await sleep(400);
      const h1 = await page.evaluate(() => window.__dbg.state().tick);
      checks.pause = { paused: a.mode === 'paused' && a.screen === 'pause', inputOffWhilePaused: !a.enabled, frozen: b2 === a.tick, resumed: c.mode === 'play' && c.enabled, holdsAfterResume: h0.holding && h1 === h0.tick };
      await page.mouse.move(fx, fy); await page.mouse.down(); downs++;
      continue;
    }
    // hidden / back: the page reports hidden (visibilitychange), then visible; the resume overlay waits for a tap
    if (!hideDone && s.t > opts.hideAt) {
      hideDone = true;
      await page.mouse.up();
      await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
      await sleep(200);
      const a = await page.evaluate(() => ({ mode: window.__dbg.state().mode, tick: window.__dbg.state().tick, enabled: window.__dbg.input().enabled }));
      await sleep(600);
      await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
      await sleep(300);
      const b2 = await page.evaluate(() => ({ mode: window.__dbg.state().mode, tick: window.__dbg.state().tick, screen: window.__dbg.state().screen }));
      await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-hidden-back.png` });
      await page.mouse.click(Math.round(W / 2), Math.round(H / 2));
      await sleep(200);
      const c = await page.evaluate(() => ({ mode: window.__dbg.state().mode, enabled: window.__dbg.input().enabled }));
      // P2d: after a resume the game is back at hold-to-start: the sim does not run until the thumb is down again
      const h0 = await page.evaluate(() => ({ tick: window.__dbg.state().tick, holding: window.__dbg.state().holding }));
      await sleep(400);
      const h1 = await page.evaluate(() => window.__dbg.state().tick);
      checks.hidden = { hidden: a.mode === 'hidden', inputOff: !a.enabled, frozen: b2.tick === a.tick, overlay: b2.screen === 'hidden', resumedByTap: c.mode === 'play' && c.enabled, holdsAfterResume: h0.holding && h1 === h0.tick };
      await page.mouse.move(fx, fy); await page.mouse.down(); downs++;
      continue;
    }
    // the novice (lose path): drags to the centre gate once and holds; never steers to a plug, a squad or the glow
    const wantX = opts.novice ? 0 : s.b.x;
    const dx = (wantX - s.i.target) * s.i.travel;
    if (Math.abs(dx) > 0.5) {
      const nx = Math.max(24, Math.min(W - 24, fx + dx));
      await page.mouse.move(nx, fy, { steps: Math.max(1, Math.round(Math.abs(nx - fx) / 14)) });
      fx = nx; moves++;
    }
    if (!opts.novice && s.b.pop && s.ready) {
      // the FEVER flick (P2b): 70 px down inside ~50 ms with the thumb KEPT DOWN, then it creeps back up (no gesture);
      // every FEVER of the run is popped inside one continuous touch unless pause / hidden made the thumb lift
      await page.mouse.move(fx, fy + 35); await page.mouse.move(fx, fy + 70);
      flicks++;
      await sleep(60);
      for (let k = 1; k <= 7; k++) { await page.mouse.move(fx, fy + 70 - k * 10); await sleep(45); }
    }
    if (opts.finaleAt && s.red < opts.finaleAt && !finale) {
      await page.evaluate(() => window.__dbg.stats()); // reset window: stats keep the last 5 s
      await sleep(1500);
      finale = await page.evaluate(() => window.__dbg.stats());
    }
    await sleep(70);
  }
  await page.mouse.up();
  const tele = await page.evaluate(() => window.__dbg.telemetry().slice(-1)[0] || null);
  return { ms: Date.now() - t0, flicks, downs, moves, maxInFlight, finale, checks, rejectedFlicks: tele && tele.rejectedFlicks };
}

async function textCheck(page) {
  return page.evaluate(() => {
    const bad = [];
    let n = 0;
    for (const el of document.querySelectorAll('body *')) {
      const hasText = Array.from(el.childNodes).some((c) => c.nodeType === 3 && c.textContent.trim());
      if (!hasText) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
      let p = el, vis = true;
      while (p) { const ps = getComputedStyle(p); if (ps.display === 'none' || +ps.opacity === 0) { vis = false; break; } p = p.parentElement; }
      if (!vis) continue;
      n++;
      const fs = parseFloat(cs.fontSize);
      if (fs < 16) bad.push({ text: el.textContent.trim().slice(0, 20), fs });
    }
    return { n, bad };
  });
}

function inside(r, W, H, top = 0) { return r.x >= -0.5 && r.y >= top - 0.5 && r.right <= W + 0.5 && r.bottom <= H + 0.5; }

for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const res = { browser: br, size };
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear()); // a first launch
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
  await sleep(500);
  res.practiceStandIn = await page.evaluate((p) => { const g = window.__dbg.game; if (!g.hasPractice() && p) window.__dbg.practiceParams(p); return !!g.practiceParams; }, STAND_IN);
  res.textTitle = await textCheck(page);
  // ---- P2c: the first start goes straight into the practice stage; the newcomer plan wins it with real pointer input
  await page.click('#b-start');
  await sleep(400);
  const p0 = await page.evaluate(() => ({ stage: window.__dbg.state().stage, holding: window.__dbg.state().holding, screen: window.__dbg.state().screen }));
  const prac = await playOut(page, W, H, { maxMs: 150000, kind: 'newcomer' });
  const Pr = await page.evaluate(() => { const s = window.__dbg.state(); return s.sim && s.sim.result; });
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 9000 }).catch(() => {});
  await sleep(1300);
  await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-practice-card.png` });
  res.textPractice = await textCheck(page);
  const nextText = await page.evaluate(() => { const n = document.getElementById('r-next'); return n ? n.textContent : null; });
  res.practice = { firstStartIsPractice: p0.stage === 0 && p0.holding && p0.screen === null, win: Pr && Pr.win, time: Pr && +Pr.time.toFixed(1), stars: Pr && Pr.stars, nextText, flicks: prac.flicks, pops: Pr && Pr.pops };
  // つぎは ステージ1 -> stage 1, waiting for a touch: the LOSE path (a newcomer-like novice holding the centre)
  if (nextText) await page.click('#r-next');
  await sleep(400);
  const h0 = await page.evaluate(() => ({ mode: window.__dbg.state().mode, holding: window.__dbg.state().holding, tick: window.__dbg.state().tick, hint: document.getElementById('hint').classList.contains('on') }));
  await sleep(800);
  const h1 = await page.evaluate(() => window.__dbg.state().tick);
  res.holdToStart = { waits: h0.holding && h0.hint && h1 === h0.tick };
  const lose = await playOut(page, W, H, { maxMs: 150000, novice: true });
  const lossAt = Date.now();
  const L = await page.evaluate(() => { const s = window.__dbg.state(); return { over: s.over, result: s.sim && s.sim.result }; });
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 8000 }).catch(() => {});
  const cardAt = Date.now();
  await sleep(300);
  await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-lose-card.png` });
  res.textLose = await textCheck(page);
  const marginText = await page.evaluate(() => (document.querySelector('.margin') || {}).textContent || '');
  await page.click('#r-retry');
  await page.waitForFunction(() => { const s = window.__dbg.state(); return s.mode === 'play' && s.holding && document.getElementById('hint').classList.contains('on'); }, null, { timeout: 5000 }).catch(() => {});
  res.lose = { win: L.result && L.result.win, reason: L.result && L.result.reason, time: L.result && +L.result.time.toFixed(1), margin: L.result && L.result.margin, marginText, cardAfterMs: cardAt - lossAt, retryPlayableMs: Date.now() - lossAt, play: lose };
  // after the practice is cleared, the title leads to the stage select, with the practice card above stage 1
  await page.evaluate(() => window.__dbg.title());
  await sleep(300);
  await page.click('#b-start');
  await sleep(300);
  res.select = await page.evaluate(() => window.__dbg.state().screen);
  res.selectCards = await page.evaluate(() => [...document.querySelectorAll('#stages .st')].map((b) => b.dataset.stage));
  res.selectFits = await page.evaluate(() => { const r = document.getElementById('b-back').getBoundingClientRect(); return r.bottom <= window.innerHeight + 0.5; });
  res.textSelect = await textCheck(page);
  await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-select.png` });
  // ---- the WIN path: stage 1 (the plan, s30 route), pause/resume and hidden/back in the middle
  await page.evaluate((p) => window.__dbg.startStage(1, 1203, true, p), winParams);
  await sleep(300);
  const win = await playOut(page, W, H, { pauseAt: 12, hideAt: 22, finaleAt: 4000, maxMs: 200000 });
  const Wr = await page.evaluate(() => { const s = window.__dbg.state(); return s.sim && s.sim.result; });
  await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 9000 }).catch(() => {});
  await sleep(1300);
  await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-win-card.png` });
  res.textWin = await textCheck(page);
  res.win = { win: Wr && Wr.win, time: Wr && +Wr.time.toFixed(1), stars: Wr && Wr.stars, starConds: Wr && Wr.starConds, pops: Wr && Wr.pops, play: win };
  res.telemetry = await page.evaluate(() => window.__dbg.telemetry().slice(-2));
  // ---- next -> stage 2 waits for a touch
  const hasNext = await page.$('#r-next');
  if (hasNext) {
    await page.click('#r-next');
    await sleep(500);
    const n0 = await page.evaluate(() => ({ stage: window.__dbg.state().stage, holding: window.__dbg.state().holding, tick: window.__dbg.state().tick }));
    await page.mouse.move(Math.round(W / 2), Math.round(H * 0.72)); await page.mouse.down();
    await sleep(700);
    const n1 = await page.evaluate(() => ({ holding: window.__dbg.state().holding, tick: window.__dbg.state().tick, inFlight: window.__dbg.state().sim.inFlight }));
    await page.mouse.up();
    res.next = { stage2: n0.stage === 2, waitedForTouch: n0.holding && n0.tick === 0, startedOnTouch: !n1.holding && n1.tick > 0, streamAfterTouch: n1.inFlight > 0 };
    await page.screenshot({ path: `${outDir}/${br}-${W}x${H}-s2-started.png` });
  }
  // ---- P2d.1: with a full meter, the touch that restarts play after a pause (a tap on the gauge, then a tap on the
  // cannon ring) must not pop FEVER; a deliberate tap on the gauge once play runs again still pops
  res.resumeTap = await (async () => {
    const out = {};
    await page.evaluate(() => window.__dbg.startStage(1, 1203, false));
    await page.mouse.move(Math.round(W / 2), Math.round(H * 0.72)); await page.mouse.down(); await sleep(300);
    await page.evaluate(() => { window.__dbg.freeze(true); for (let i = 0; i < 400 && !window.__dbg.state().sim.fever.ready; i++) window.__dbg.ff(0.1, 'nopop'); window.__dbg.freeze(false); });
    await page.mouse.up();
    const pops = () => page.evaluate(() => window.__dbg.game.ses.s.st.pops);
    const center = (id) => page.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }, id);
    out.ready = await page.evaluate(() => window.__dbg.state().sim.fever.ready);
    const p0 = await pops();
    for (const [name, where] of [['gauge', () => center('gauge')], ['ring', () => page.evaluate(() => { const c = window.__dbg.input().cannonPx; const r = document.getElementById('stage').getBoundingClientRect(); return { x: Math.round(r.left + c.x), y: Math.round(r.top + c.y) }; })]]) {
      await page.click('#pause'); await sleep(250);
      await page.click('#b-resume'); await sleep(250);
      const held = await page.evaluate(() => window.__dbg.state().holding);
      const tip = await page.evaluate(() => ({ tip: document.getElementById('tip').classList.contains('on'), chip: document.getElementById('tipok').classList.contains('on'), hint: document.getElementById('hint').classList.contains('on') }));
      const pt = await where();
      await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await sleep(90); await page.mouse.up(); await sleep(400);
      out[name] = { heldAfterResume: held, hintOnly: tip.hint && !tip.tip && !tip.chip, popped: (await pops()) > p0, playing: !(await page.evaluate(() => window.__dbg.state().holding)) };
    }
    // play runs again: now a deliberate tap on the gauge pops
    const g = await center('gauge');
    await page.mouse.move(g.x, g.y); await page.mouse.down(); await sleep(90); await page.mouse.up(); await sleep(400);
    out.laterGaugeTapPops = (await pops()) > p0;
    out.ok = out.ready && !out.gauge.popped && !out.ring.popped && out.gauge.heldAfterResume && out.ring.heldAfterResume && out.gauge.playing && out.laterGaugeTapPops;
    return out;
  })();
  // ---- margins at both cannon extremes and peak shake
  const peak = await page.evaluate(() => window.__dbg.peakRects());
  const hudBottom = peak[0].hudBottom;
  res.margins = {
    allInside: peak.every((r) => inside(r.cannon, W, H) && inside(r.ring, W, H) && r.boards.every((b) => inside(b, W, H, hudBottom))),
    worst: peak.map((r) => ({ cart: [r.cannon.x, r.cannon.right, r.cannon.bottom], ring: [r.ring.x, r.ring.right, r.ring.bottom], boardsTop: Math.min(...r.boards.map((b) => b.y)), shake: r.shake })).slice(0, 2),
    hudBottom, H, W,
  };
  res.errors = errs.slice(0, 5);
  res.errorCount = errs.length;
  results.push(res);
  fs.writeFileSync(`${outDir}/${br}-results.json`, JSON.stringify(results, null, 1));
  console.log(JSON.stringify({ size, br, practice: res.practice, standIn: res.practiceStandIn, select: res.select, cards: (res.selectCards || []).join(","), selectFits: res.selectFits, textPractice: res.textPractice && res.textPractice.bad.length, lose: { ...res.lose, play: undefined }, win: { win: res.win.win, time: res.win.time, stars: res.win.stars }, pause: res.win.play.checks.pause, hidden: res.win.play.checks.hidden, next: res.next, hold: res.holdToStart, margins: res.margins.allInside, text: [res.textTitle.bad.length, res.textSelect.bad.length, res.textLose.bad.length, res.textWin.bad.length], errors: res.errorCount, finale: res.win.play.finale && res.win.play.finale.frameMs, resumeTap: res.resumeTap }));
  await ctx.close();
}
await browser.close();
