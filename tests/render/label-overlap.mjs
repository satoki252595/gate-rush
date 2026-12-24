// QA C10 label-slot assertion over REAL play of the built game (Chromium, real touch events through CDP).
//   npx vite build --outDir <dir> && npx vite preview --outDir <dir> --port 4193 &
//   node tests/render/label-overlap.mjs --url http://localhost:4193/ [--size 375x549] [--stages 1,2,3,4,5]
//        [--every 0.5] [--out <dir>] [--par 3]
// Plays every stage with the deliberate policy of tests/play/real-build-sessions.mjs (digs walls, cashes the jackpot,
// fires FEVER), samples a frame every ~0.5 s of play and collects
//   - plates: the gate-row numeral plates (incl. the stage-3 ÷2 boards and the stage-4 rail signs) and the jackpot
//     plate + its charge coins, projected from the renderer's CURRENT camera with the renderer's plate geometry
//     (render/models/gate.ts; computed here independently of the controller's slot code)
//   - labels: [data-pill], [data-chain], [data-wall], [data-jp] (jackpot counter / SOLD OUT), [data-pop] pops,
//     [data-banner] banners (each only while visible)
// and fails when any label intersects a plate or another label. Banners may cross labels but never a plate or a HUD
// item (R2: the FEVER! banner used to sit on the sound / menu buttons).
// Annotated screenshots (plates magenta, labels cyan, violations red) go to <out>/; exit code 1 on any violation.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { competentCore, aimX } from '../../src/sim/bots.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const SIZE = arg('size', '375x549');
const [W, H] = SIZE.split('x').map(Number);
const STAGES = arg('stages', '1,2,3,4,5').split(',').map(Number);
const EVERY = Number(arg('every', 0.5));
const PAR = Number(arg('par', 3));
const OUT = arg('out', path.join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'label-overlap', SIZE));
const MAX_BAD_SHOTS = 4;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** runs in the page: plates + visible label rects (CSS px, viewport coordinates) */
function collect() {
  const g = window.__game, r = g.r, s = g.ses && g.ses.s;
  if (!s) return null;
  const p = s.p, v = g.ses.view;
  const st = document.getElementById('stage').getBoundingClientRect();
  const T = -0.62, c = Math.cos(T), sn = Math.sin(T), ZK = 0.7, GATE_Z = 3.8;
  // quad centred at (x, y, display-z offset dzd from sim z) of w x h, tilted about X, 0.08 u in front of its slab
  const quad = (pts, x, y, simZ, dzd, w, h) => {
    for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) {
      const ly = sy * h, lz = 0.08;
      const wy = y + ly * c - lz * sn, wdz = dzd + ly * sn + lz * c;
      pts.push(r.project(x + sx * w, wy, simZ - wdz / ZK));
    }
  };
  const box = (pts, name) => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    return { name, x0: x0 + st.x, y0: y0 + st.y, x1: x1 + st.x, y1: y1 + st.y };
  };
  const plates = [];
  for (let i = 0; i < 4; i++) {
    const lc = -4.5 + 3 * i, gx = v.lanes[i].gateX;
    if (p.gateType === 'moving') { const q = []; quad(q, lc, 0.6, GATE_Z, 1.0, 2.1 + 0.08, 0.84 + 0.08); plates.push(box(q, `gate${i + 1}`)); continue; }
    if (p.gateType === 'split') {
      const sd = p.split[i], px = 1.3 + 0.2, pw = 2.7, ph = 1.08;
      const a = []; quad(a, gx + sd * px * 0.4, 1.8, GATE_Z, 0.12, pw * 0.6 + 0.08, ph + 0.08); plates.push(box(a, `gate${i + 1}`));
      const b = []; quad(b, gx - sd * px * 0.5, 1.8 - 0.06, GATE_Z, 0.12, pw * 0.46, ph * 0.84); plates.push(box(b, `div${i + 1}`));
      continue;
    }
    const q = []; quad(q, gx, 1.8, GATE_Z, 0.12, 2.7 + 0.08, 1.08 + 0.08); plates.push(box(q, `gate${i + 1}`));
  }
  if (p.jp) {
    const lc = -4.5 + 3 * p.jp.lane;
    const q = []; quad(q, lc, 1.34, p.jp.z, 0.16, 2.85 + 0.1, 1.14 + 0.1); plates.push(box(q, `jackpot x${p.jp.M}`));
    // charge coins (layoutCoins): rows of <= 10 at y 2.62 + row * 0.34, 0.46 u quads, display z -0.05
    const n = Math.max(1, p.jp.ch), per = Math.min(n, 10), rows = Math.ceil(n / per), sp = n > 10 ? 0.3 : 0.48;
    const k = [];
    for (const row of [0, rows - 1]) for (const sx of [-1, 1]) for (const sy of [-0.5, 0.5]) {
      const ly = sy * 0.46;
      k.push(r.project(lc + sx * ((per - 1) / 2 * sp + 0.23), 2.62 + row * 0.34 + ly * c, p.jp.z - (-0.05 + ly * sn) / ZK));
    }
    plates.push(box(k, 'jackpot coins'));
  }
  const vis = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return false;
    }
    return true;
  };
  const labels = [];
  const grab = (sel, kind, inner) => document.querySelectorAll(sel).forEach((el) => {
    const t = inner ? el.querySelector(inner) : el;
    if (!t || !vis(t)) return;
    const b = t.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return;
    labels.push({ kind, name: `${kind}:${(t.textContent || '').trim().slice(0, 14)}`, x0: b.left, y0: b.top, x1: b.right, y1: b.bottom });
  });
  // R2 M3: a pill in LAST STAND / RALLIED carries a ring (+5 px each side): the ring box is the pill's footprint then
  document.querySelectorAll('[data-pill]').forEach((el) => {
    const inn = el.querySelector('.gr-lab-in'), ring = el.querySelector('[data-ring]');
    const useRing = ring && getComputedStyle(ring).display !== 'none';
    const t = useRing ? ring : inn;
    if (!t || !vis(inn)) return;
    const b = t.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) return;
    labels.push({ kind: 'pill', name: `pill${useRing ? '+ring' : ''}:${(inn.textContent || '').trim().slice(0, 14)}`, x0: b.left, y0: b.top, x1: b.right, y1: b.bottom });
  });
  // the slot-board hints (M3 stand / line, the stage-3 ÷2 hint, stage-2 dig, stage-5 regen) must never cover a plate or a label
  document.querySelectorAll('[data-hint="stand"],[data-hint="line"],[data-hint="div"],[data-hint="dig"],[data-hint="regen"]').forEach((el) => {
    const t = el.querySelector('.gr-lab-in');
    if (!t || !vis(t)) return;
    const b = t.getBoundingClientRect();
    if (b.width > 1) labels.push({ kind: 'hint', name: `hint:${(t.textContent || '').trim().slice(0, 10)}`, x0: b.left, y0: b.top, x1: b.right, y1: b.bottom });
  });
  grab('[data-chain]', 'chain', '.gr-lab-in');
  grab('[data-wall]', 'wall', '.gr-lab-in');
  grab('[data-jp]', 'jackpot', '.gr-lab-in');
  grab('[data-pop]', 'pop', null);
  grab('[data-banner]', 'banner', '.gr-banner-in');
  // R2: HUD items a banner must never cover (sound / menu buttons, horde counter, hearts)
  const hud = [];
  for (const n of ['sound', 'menu', 'horde', 'hearts']) {
    const el = document.querySelector(`[data-hud="${n}"]`);
    if (!el || !vis(el)) continue;
    const b = el.getBoundingClientRect();
    if (b.width > 1) hud.push({ name: 'hud:' + n, x0: b.left, y0: b.top, x1: b.right, y1: b.bottom });
  }
  return { t: s.t, fever: s.fever.active, mode: g.mode, plates, labels, hud };
}

const overlap = (a, b, tol = 1) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > tol && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > tol;

function check(f) {
  const bad = [];
  for (const l of f.labels) for (const p of f.plates) if (overlap(l, p)) bad.push({ a: l, b: p, what: `${l.name} covers ${p.name}` });
  for (const l of f.labels) if (l.kind === 'banner') for (const h of f.hud || []) if (overlap(l, h)) bad.push({ a: l, b: h, what: `${l.name} covers ${h.name}` });
  const ls = f.labels.filter((l) => l.kind !== 'banner');
  for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) if (overlap(ls[i], ls[j])) bad.push({ a: ls[i], b: ls[j], what: `${ls[i].name} overlaps ${ls[j].name}` });
  return bad;
}

async function shot(page, f, bad, file) {
  await page.evaluate(({ f, bad }) => {
    const o = document.createElement('div');
    o.id = '__lo';
    o.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999';
    const add = (r, css) => { const d = document.createElement('div'); d.style.cssText = `position:absolute;left:${r.x0}px;top:${r.y0}px;width:${r.x1 - r.x0}px;height:${r.y1 - r.y0}px;${css}`; o.appendChild(d); };
    for (const p of f.plates) add(p, 'outline:1.5px dashed #ff00ff');
    for (const p of f.hud || []) add(p, 'outline:1.5px dotted #ffa500');
    for (const l of f.labels) add(l, 'outline:1.5px solid #00e5ff');
    for (const b of bad) { add(b.a, 'background:rgba(255,0,0,.35);outline:2px solid red'); add(b.b, 'outline:2px solid red'); }
    document.body.appendChild(o);
  }, { f, bad });
  await page.screenshot({ path: file });
  await page.evaluate(() => document.getElementById('__lo')?.remove());
}

async function session(browser, stage) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?label-overlap=' + stage, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate((st) => window.__dbg.startStage(st), stage);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  let fx = W / 2, fy = 0.88 * H, down = false;
  const core = competentCore({ anticipate: true, hy: 26, urgent: 8, slack: 5, finish: 3, dig: true, feverMin: 450, digAbort: 3.5, readyTb: 5 });
  const res = { stage, frames: 0, violations: 0, kinds: {}, fever: 0, worst: [], shots: [], errors, win: null, time: null };
  const want = { mid: false, fever: false, jackpot: false, wall: false, pop: false };
  let nextSample = 1.0, badShots = 0;
  const t0 = Date.now();
  for (;;) {
    const bv = await page.evaluate(() => window.__dbg.botView());
    if (!bv || bv.over || bv.mode !== 'play' || Date.now() - t0 > 240000) break;
    if (bv.t >= nextSample) {
      nextSample = bv.t + EVERY;
      const f = await page.evaluate(collect);
      if (f && f.mode === 'play') {
        res.frames++;
        if (f.fever) res.fever++;
        const ks = new Set(f.labels.map((l) => l.kind));
        for (const k of ks) res.kinds[k] = (res.kinds[k] || 0) + 1;
        const bad = check(f);
        const tag = `s${stage}-t${f.t.toFixed(1)}`;
        if (bad.length) {
          res.violations++;
          if (res.worst.length < 12) res.worst.push(`${tag}: ${bad.map((b) => b.what).join('; ')}`);
          if (badShots < MAX_BAD_SHOTS) { badShots++; const file = path.join(OUT, `${tag}-VIOLATION.png`); await shot(page, f, bad, file); res.shots.push(file); }
        }
        // evidence frames: mid-play, FEVER (banner or hot chain label), jackpot counter, wall pill, a pop
        const pick = (k, cond) => { if (!want[k] && cond) { want[k] = true; return true; } return false; };
        const tags = [];
        if (pick('mid', f.t > 9 && ks.has('pill'))) tags.push('mid');
        if (pick('fever', f.fever && (ks.has('banner') || ks.has('chain')))) tags.push('fever');
        if (pick('jackpot', ks.has('jackpot'))) tags.push('jackpot');
        if (pick('wall', ks.has('wall') && f.t > 6)) tags.push('wall');
        if (pick('pop', ks.has('pop'))) tags.push('pop');
        for (const k of tags) {
          const file = path.join(OUT, `s${stage}-${k}-t${f.t.toFixed(1)}.png`);
          await shot(page, f, bad, file);
          await page.screenshot({ path: file.replace('.png', '-clean.png') });
          res.shots.push(file);
        }
      }
    }
    const d = core(bv);
    const desired = aimX(bv, d.lane);
    if (!down) { await touch('touchStart', fx, fy); down = true; }
    if (d.flick) {
      await touch('touchEnd', fx, fy); await sleep(40);
      const y0 = 0.7 * H;
      await touch('touchStart', fx, y0); await sleep(30);
      for (let k = 1; k <= 4; k++) { await touch('touchMove', fx, y0 + k * 18); await sleep(20); }
      fy = y0 + 72;
    }
    let dx = (desired - bv.target) * bv.travel;
    dx = Math.max(-45, Math.min(45, dx));
    if (Math.abs(dx) > 0.5) {
      if (fx + dx < 24 || fx + dx > W - 24) { await touch('touchEnd', fx, fy); await sleep(30); fx = W / 2; fy = 0.88 * H; await touch('touchStart', fx, fy); await sleep(30); }
      fx += dx; await touch('touchMove', fx, fy);
    }
    await sleep(50);
  }
  if (down) await touch('touchEnd', fx, fy);
  const st = await page.evaluate(() => window.__dbg.state());
  res.win = st.result ? st.result.win : null;
  res.time = st.result ? +st.result.time.toFixed(1) : null;
  await ctx.close();
  return res;
}

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const results = [];
let next = 0;
async function worker() { while (next < STAGES.length) { const st = STAGES[next++]; const r = await session(browser, st); results.push(r); console.log(`S${r.stage} done: ${r.frames} frames, ${r.violations} with violations`); } }
await Promise.all(Array.from({ length: Math.min(PAR, STAGES.length) }, worker));
await browser.close();
results.sort((a, b) => a.stage - b.stage);
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
console.log(`\nlabel-overlap at ${SIZE} (sample every ${EVERY} s of play)`);
console.log('stage  result      frames  bad  fever  pill chain wall jackpot pop banner');
for (const r of results) {
  const k = r.kinds;
  console.log(`S${r.stage}     ${r.win == null ? 'timeout' : r.win ? `WIN ${r.time}s` : `LOSE ${r.time}s`}`.padEnd(19) + `${String(r.frames).padStart(6)} ${String(r.violations).padStart(4)} ${String(r.fever).padStart(6)}  ${[k.pill, k.chain, k.wall, k.jackpot, k.pop, k.banner].map((x) => String(x || 0).padStart(4)).join(' ')}`);
  for (const w of r.worst) console.log('   ' + w);
  if (r.errors.length) console.log('   page errors: ' + r.errors.join(' | '));
}
const total = results.reduce((a, r) => a + r.violations, 0), errs = results.reduce((a, r) => a + r.errors.length, 0);
console.log(`\n${total || errs ? `FAILED: ${total} frame(s) with overlaps, ${errs} page error(s)` : 'ALL PASS: no label covers a plate or another label'}; screenshots in ${OUT}`);
process.exitCode = total || errs ? 1 : 0;
