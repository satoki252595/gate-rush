// Gate Rush v3 P2d check: the practice stage played through real pointer events (mouse, button 0) by scripted
// first-timers, from an empty save (title -> スタート -> the practice stage). Each run reports the result, whether the
// big-snow line showed and x999 opened, and the longest time ONE unchanged line or cue stayed on screen.
// Personas (argv[6], default 'follower'):
//   follower  only what the visible line says, reacting 0.9 s after a new line; then what was taught (answer a squad once
//             taught, pop 2 s after the meter is full once taught, follow the glow to open gates once taught);
//             otherwise it stays put. Lines: うごかす wiggle; ゆきを ほろう to that snow; ひかる ゲートへ to the glowing open
//             gate; うちかえそう to the squad; おおきな ゆきへ to the big snow; はじいて flick; ほかの ゲートへ to the gate
//             the ghost points at; ゆびを おいたまま finger down; nudges: ひだりへ / みぎへ one gate over, したへ flick.
//   taps      only taps (never holds, never drags)
//   lifts     the follower, but the thumb is up 30 % of the time (1.5 s up every 5 s)
//   flickup   the follower, but every flick goes UP
//   late      ignores the lines for the first 15 s (holds where it is), then follows
//   slow      the follower at a third of the speed, reacting 2.5 s after a new line
//   centre    stays in the centre gate forever (holds, never moves, never flicks)
//   glow      the follower that also chases the glow whenever one is lit (any open gate), from the start
// node tests/play3/v3-follower.mjs <outdir> <browser> <sizes> <runs> [persona]   (URL env, default :5191)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/follower';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '402x714').split(',');
const RUNS = +(process.argv[5] || 1);
const P = process.argv[6] || 'follower';
const url = process.env.URL || 'http://127.0.0.1:5191/?dbg=1';
const SHOTS = process.env.SHOTS === '1';
fs.mkdirSync(out, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CX = [-4.3, 0, 4.3];
const all = [];
const REACT_MS = P === 'slow' ? 2500 : 900;
const SPEED = P === 'slow' ? 1 / 3 : 1;

async function run(size, k) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
  await sleep(300);
  await page.click('#b-start');
  await sleep(600);
  const first = await page.evaluate(() => { const s = window.__dbg.state(); return { stage: s.stage, holding: s.holding, seed: s.seed }; });
  const tag = `${br}-${size}-${P}-r${String(k).padStart(2, '0')}`;
  let fx = Math.round(W / 2); const fy = Math.round(H * 0.8);
  let isDown = false, downs = 0;
  const down = async () => { await page.mouse.move(fx, fy); await page.mouse.down(); isDown = true; downs++; };
  const up = async () => { await page.mouse.up(); isDown = false; };
  const moveTo = async (nx) => {
    nx = Math.round(nx);
    // a slow player drags at a third of the speed
    const n = Math.max(1, Math.round(Math.abs(nx - fx) / (14 * SPEED)));
    await page.mouse.move(nx, fy, { steps: n });
    if (SPEED < 1) await sleep(Math.min(900, n * 25));
    fx = nx;
  };
  const aimAt = async (s, wantX) => {
    const dx = (wantX - s.inp.target) * s.inp.travel;
    if (Math.abs(dx) <= 3) return;
    if (fx + dx < 22 || fx + dx > W - 22) {
      await up(); await sleep(250);
      fx = Math.round(dx > 0 ? W * 0.18 : W * 0.82);
      await down(); await sleep(120);
    }
    await moveTo(fx + dx);
  };
  // a real flick: a quick stroke in small samples (a resting thumb's first sample is never a whole flick)
  const flick = async () => {
    const dir = P === 'flickup' ? -1 : 1;
    for (let j = 1; j <= 5; j++) { await page.mouse.move(fx, fy + dir * j * 15); await sleep(8); }
    await sleep(60);
    for (let j = 1; j <= 7; j++) { await page.mouse.move(fx, fy + dir * (75 - j * 10)); await sleep(45); }
    await page.mouse.move(fx, fy);
  };
  // (R1) "ここを タップ!": lift the thumb, tap the bar, put the thumb back
  const tapBar = async () => {
    const g = await page.evaluate(() => { const r = document.getElementById('gauge').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.mouse.up(); await page.mouse.move(g.x, g.y); await page.mouse.down(); await sleep(60); await page.mouse.up();
    await page.mouse.move(fx, fy); await page.mouse.down();
  };
  const read = () => page.evaluate(() => {
    const st = window.__dbg.state(), l = window.__dbg.lesson(), i = window.__dbg.input(), sim = st.sim;
    return {
      over: st.over || (sim && sim.over), mode: st.mode, t: sim ? sim.t : 0,
      ready: !!(sim && sim.fever.ready), active: !!(sim && sim.fever.active),
      corr: sim ? sim.cannon.corridor : -1, plugs: sim ? sim.corridors.map((c) => c.plug) : [], sq: sim ? sim.corridors.map((c) => (c.squad ? 1 : 0)) : [],
      glow: l.glowDrawn ? l.glowDrawn.map((x) => (x ? 'lit' : 'none')) : (sim ? sim.corridors.map((c) => c.glow.state) : []), text: l.text, chip: l.chip, lesson: l.lesson, ghost: l.ghost, gauge: l.gauge,
      inp: { target: i.target, travel: i.travel, down: i.down },
    };
  });
  const learned = { squad: false, flick: false, glow: false };
  const texts = []; let lastText = null, textSince = 0, textSinceSim = 0, longest = { s: 0, text: null }, readySince = null, flicks = 0, maxCap = 0;
  const chips = new Set();
  const t0 = Date.now();
  let lastTap = 0, cycle = Date.now();
  if (P !== 'taps') await down();
  let s = null;
  for (let n = 0; n < 5000; n++) {
    s = await read();
    if (!s || s.over || s.mode === 'result') break;
    if (Date.now() - t0 > 300000) break;
    // the longest one unchanged line / cue stayed on screen (sim seconds)
    if (s.text !== lastText) {
      if (lastText) { const d = s.t - textSinceSim; if (d > longest.s) longest = { s: +d.toFixed(1), text: lastText }; }
      if (s.text) {
        texts.push({ text: s.text, key: s.lesson, at: +s.t.toFixed(1) });
        if (SHOTS) await page.screenshot({ path: `${out}/${tag}-line${texts.length}.png` });
      }
      lastText = s.text; textSince = Date.now(); textSinceSim = s.t;
    }
    if (s.chip) chips.add(s.chip);
    if (s.gauge) maxCap = Math.max(maxCap, s.gauge.capForS);
    readySince = s.ready && !s.active ? (readySince ?? Date.now()) : null;
    // ---- the taps-only player
    if (P === 'taps') {
      if (Date.now() - lastTap > 380) { await page.mouse.move(fx, fy); await page.mouse.down(); await sleep(110); await page.mouse.up(); lastTap = Date.now(); downs++; }
      await sleep(60);
      continue;
    }
    // ---- the lifting player: 1.5 s up every 5 s
    if (P === 'lifts') {
      const ph = (Date.now() - cycle) % 5000;
      if (ph > 3500 && isDown) { await up(); continue; }
      if (ph <= 3500 && !isDown) { await down(); continue; }
      if (!isDown) { await sleep(150); continue; }
    }
    if (!s.inp.down && isDown) { await up(); await sleep(150); await down(); continue; }
    if (!isDown) { await down(); continue; }
    if (P === 'centre') { await sleep(200); continue; }
    if (P === 'late' && s.t < 15) { await sleep(200); continue; }
    // the glow chaser: any lit open gate, at once
    if (P === 'glow') {
      const g = s.glow.findIndex((x, i) => x !== 'none' && s.plugs[i] === 0);
      const flickLine = s.text && /はじいて|したへ/.test(s.text);
      if (g >= 0 && !flickLine) { await aimAt(s, CX[g]); learned.glow = true; await sleep(200); continue; }
    }
    const reacted = Date.now() - textSince > REACT_MS;
    let did = false;
    if (s.text && reacted) {
      const L = s.text;
      const ghostC = s.ghost && s.ghost.kind === 'drag' ? s.ghost.c : -1;
      if (/うごかす/.test(L)) { await moveTo(fx + (fx > W / 2 ? -60 : 60)); did = true; }
      else if (/ひだりの ゆき/.test(L)) { await aimAt(s, CX[0]); did = true; }
      else if (/みぎの ゆき/.test(L)) { await aimAt(s, CX[2]); did = true; }
      else if (/ひかる ゲート/.test(L)) {
        const g = ghostC >= 0 ? ghostC : s.glow.findIndex((x, i) => x !== 'none' && s.plugs[i] === 0);
        if (g >= 0) { await aimAt(s, CX[g]); learned.glow = true; did = true; }
      } else if (/うちかえそう/.test(L)) { const q = s.sq.findIndex((x) => x); if (q >= 0) { await aimAt(s, CX[q]); learned.squad = true; did = true; } }
      else if (/おおきな ゆきへ/.test(L)) { await aimAt(s, CX[2]); did = true; }
      else if (/ここを タップ/.test(L)) { if (s.ready && !s.active) { await tapBar(); flicks++; learned.flick = true; did = true; } }
      else if (/はじいて|したへ/.test(L)) { if (s.ready && !s.active) { await flick(); flicks++; learned.flick = true; did = true; } }
      else if (/ほかの ゲート/.test(L)) { if (ghostC >= 0) { await aimAt(s, CX[ghostC]); did = true; } }
      else if (/ゆびを ひだりへ/.test(L)) { if (s.corr > 0) await aimAt(s, CX[s.corr - 1]); did = true; }
      else if (/ゆびを みぎへ/.test(L)) { if (s.corr >= 0 && s.corr < 2) await aimAt(s, CX[s.corr + 1]); did = true; }
      else if (/よこへ/.test(L)) { await moveTo(fx + (fx > W / 2 ? -60 : 60)); did = true; }
    }
    if (!did && !s.text) {
      // no line on screen: what it was taught, otherwise it stays put
      const q = s.sq.findIndex((x) => x);
      const g = s.glow.findIndex((x, i) => x !== 'none' && s.plugs[i] === 0);
      if (learned.squad && q >= 0) await aimAt(s, CX[q]);
      else if (learned.flick && readySince && Date.now() - readySince > 2000) { await flick(); flicks++; readySince = null; }
      else if (learned.glow && g >= 0) await aimAt(s, CX[g]);
      // otherwise: stay put
    }
    await sleep(200);
  }
  if (lastText && s) { const d = s.t - textSinceSim; if (d > longest.s) longest = { s: +d.toFixed(1), text: lastText }; }
  if (isDown) await up();
  await sleep(1500);
  const fin = await page.evaluate(() => {
    const st = window.__dbg.state(), r = st.sim && st.sim.result, tel = window.__dbg.telemetry().slice(-1)[0] || null, l = window.__dbg.lesson();
    return { win: r ? r.win : null, time: r ? +r.time.toFixed(1) : null, pops: r ? r.pops : null, plugs: st.sim ? st.sim.corridors.map((c) => c.plug) : null, done: l.done, tel, frame: window.__dbg.stats() };
  });
  if (SHOTS) await page.screenshot({ path: `${out}/${tag}-end.png` });
  const rec = {
    size, br, persona: P, run: k, seed: first.seed, firstIsPractice: first.stage === 0 && first.holding, win: fin.win, time: fin.time,
    simPerWall: fin.time && +(fin.time / ((Date.now() - t0 - 1500) / 1000)).toFixed(2),
    sawBig: texts.some((x) => x.key === 'aimFever'), bigOpen: !!(fin.plugs && fin.plugs[2] === 0), sawStall: texts.some((x) => x.key === 'stall'),
    sawGlow: texts.some((x) => x.key === 'glow'), done: Object.keys(fin.done || {}).filter((x) => fin.done[x]).join(','),
    longestLineS: longest.s, longestLine: longest.text, popAt: fin.tel ? fin.tel.pops.map((x) => `${x.t}@${x.aim}${x.blasted >= 0 ? '!' : ''}`).join(' ') : '', maxCapS: +maxCap.toFixed(1), pops: fin.pops, flicks, missed: fin.tel && fin.tel.missedFlicks, downs,
    chips: [...chips].join('|'), lines: texts.map((x) => `${x.at}:${x.key || '-'}:${x.text}`).join(' / '), errors: errs.length, lossTip: fin.tel && fin.tel.lossTip,
  };
  await ctx.close();
  return rec;
}

for (const size of sizes) for (let k = 1; k <= RUNS; k++) {
  const r = await run(size, k);
  all.push(r);
  console.log(JSON.stringify(r));
}
fs.writeFileSync(`${out}/${br}-${P}.json`, JSON.stringify(all, null, 1));
await browser.close();
