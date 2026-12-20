// Gate Rush v3 P2b: screenshots + checks for the director's points.
//   A. a winning push (stage 1, the plan, fast-forward): t 25 / 45 / 65 and "few reds left": where the red edge is drawn,
//      where the blue army stands (never behind the boards), danger off
//   B. the first FEVER pop on a fresh save (tips on): REAL-TIME autoplay with the full presentation; then FEVER with
//      all three gates paying: no two text boxes overlap (pairwise rect test) at every sampled frame
//   C. the loss card with each of the four tips
//   D. FEVER ready (gold ring + chip), the lane light, a halted gate, the ghost finger, stage 2 swing + glow
//   E. (R1.1) a fresh stage-1 run played by the newcomer bot in real time: no text box, tag, arrow or hand on another;
//      every tag centred on its gate and at most 1.5 gate widths (also checked in every B frame)
// node tests/play3/v3-shots-b.mjs <outdir> [browser] [sizes]   (URL env, default http://127.0.0.1:5191/?dbg=1)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/shots-b';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '375x549,402x714,440x796').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/?dbg=1';
fs.mkdirSync(out, { recursive: true });
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];

// every visible text box on the page (CSS px, transforms included)
const TEXTBOXES = () => {
  const sel = ['#labels .pop', '#labels .mouth span', '#labels .seized span', '#bslot .banner span', '#tip.on', '#rc', '#bc', '#gtxt', '#hint.on'];
  const out = [];
  for (const s of sel) for (const el of document.querySelectorAll(s)) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    let op = 1, p = el;
    while (p) { op *= +getComputedStyle(p).opacity; p = p.parentElement; }
    if (op < 0.2) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    out.push({ sel: s, text: (el.textContent || '').trim().slice(0, 16), x: r.left, y: r.top, r: r.right, b: r.bottom });
  }
  const hits = [];
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i], b = out[j];
    const ox = Math.min(a.r, b.r) - Math.max(a.x, b.x), oy = Math.min(a.b, b.b) - Math.max(a.y, b.y);
    if (ox > 2 && oy > 2) hits.push([a.text, b.text, Math.round(ox), Math.round(oy)]);
  }
  // (R1) a gate tag (the horn's, the squad's) never leaves the page
  for (const a of out) if ((a.sel.includes('.mouth') || a.sel.includes('.seized')) && (a.x < -0.5 || a.y < -0.5 || a.r > innerWidth + 0.5 || a.b > innerHeight + 0.5)) hits.push([a.text, '(outside the page)', Math.round(a.x), Math.round(a.r)]);
  // (R1.1) a gate tag is centred on its own gate (3 px) and at most 1.5 gate widths wide; no arrow or hand overlaps a tag
  // (or the other pointer)
  const sc = window.__dbg && window.__dbg.game.scene;
  const tagEls = [...document.querySelectorAll('#labels .mouth, #labels .seized')].filter((e) => e.style.visibility !== 'hidden');
  const tags = tagEls.map((e) => { const r = e.getBoundingClientRect(); return { text: (e.textContent || '').trim().slice(0, 16), x: r.left, y: r.top, r: r.right, b: r.bottom }; });
  if (sc && sc.gatePx) for (const t of tags) {
    const cx = (t.x + t.r) / 2, g = [0, 1, 2].map((c) => sc.gatePx(c)).sort((p, q) => Math.abs(p.cx - cx) - Math.abs(q.cx - cx))[0];
    if (t.r - t.x > 1.5 * g.w + 0.5) hits.push([t.text, '(wider than 1.5 gates)', Math.round(t.r - t.x), Math.round(1.5 * g.w)]);
    if (Math.abs(cx - g.cx) > 3) hits.push([t.text, '(off its gate)', Math.round(cx), Math.round(g.cx)]);
  }
  const vis = (e) => { let op = 1; for (let p = e; p; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.display === 'none' || cs.visibility === 'hidden') return false; op *= +cs.opacity; } return op >= 0.3; };
  const pointers = [];
  const tg = document.querySelector('#target.on svg'); if (tg && vis(tg)) { const r = tg.getBoundingClientRect(); pointers.push({ text: '(arrow)', x: r.left, y: r.top, r: r.right, b: r.bottom }); }
  const gh = document.querySelector('#ghost.on svg:not(.arr)'); if (gh && vis(gh)) { const r = gh.getBoundingClientRect(); pointers.push({ text: '(hand)', x: r.left, y: r.top, r: r.right, b: r.bottom }); }
  const ov = (a, b) => Math.min(a.r, b.r) - Math.max(a.x, b.x) > 1 && Math.min(a.b, b.b) - Math.max(a.y, b.y) > 1;
  for (const p of pointers) for (const t of tags) if (ov(p, t)) hits.push([p.text, t.text, 'pointer on a tag', 0]);
  if (pointers.length === 2 && ov(pointers[0], pointers[1])) hits.push(['(arrow)', '(hand)', 'pointers overlap', 0]);
  return { n: out.length, boxes: out.map((b) => b.text), hits, pointers: pointers.length, tags: tags.length };
};

for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const fresh = async () => {
    await page.goto(url, { waitUntil: 'load' });
    await page.evaluate(() => { localStorage.clear(); });
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__dbg && window.__dbg.ready, null, { timeout: 30000 });
    await sleep(400);
  };
  const shot = (name) => page.screenshot({ path: `${out}/${br}-${W}x${H}-${name}.png` });
  const S = () => page.evaluate(() => {
    const st = window.__dbg.state(), g = window.__dbg.game, sc = g.scene, v = st.sim;
    return { t: st.t, over: st.over, f: v && +v.front.f.toFixed(3), red: v && v.red.total, start: v && v.red.start, blue: v && v.blue,
      drawnZ: +sc.drawnZ.toFixed(2), occZ: +sc.occZ.toFixed(2), gateZ: st.rects.gates[1] ? undefined : undefined, danger: +sc.dangerK.toFixed(2),
      overrunDrawn: sc.w.blue.overrun, army: sc.w.blue.armyDrawn, frontY: st.rects.front.y, boardsBottom: Math.max(...st.rects.boards.map((b) => b.bottom)), boardsTop: Math.min(...st.rects.boards.map((b) => b.y)) };
  });
  const ffUntil = async (pred, maxS, stepS = 0.25, mode = 'plan') => {
    for (let t = 0; t < maxS; t += stepS) {
      const s = await page.evaluate(([x, m]) => window.__dbg.ff(x, m), [stepS, mode]);
      if (s.over) return false;
      if (await page.evaluate(pred)) return true;
    }
    return false;
  };
  const rec = { size, br };
  await fresh();

  // ---- A. the winning push
  await page.evaluate(() => { window.__dbg.freeze(true); window.__dbg.startStage(1, 1203, false); });
  rec.push = [];
  for (const T of [25, 45, 65]) {
    await page.evaluate((tt) => { const t = window.__dbg.state().t; if (t < tt) window.__dbg.ff(tt - t); }, T);
    await sleep(500);
    rec.push.push({ T, ...(await S()) });
    await shot(`A-push-t${T}`);
  }
  await ffUntil(() => { const v = window.__dbg.state().sim; return v.red.total < v.red.start * 0.07; }, 60, 0.25);
  await sleep(500);
  rec.push.push({ T: 'few', ...(await S()) });
  await shot('A-push-few-reds');

  // ---- B. the first FEVER pop on a fresh save, real time, full presentation
  await fresh();
  await page.evaluate(() => { window.__dbg.freeze(true); window.__dbg.startStage(1, 1203, false); });
  await ffUntil(() => window.__dbg.state().sim.fever.meter > 0.93, 60, 0.2, 'nopop');
  await page.evaluate(() => { window.__dbg.freeze(false); window.__dbg.autoplay(true); });
  rec.overlap = [];
  let popped = false;
  for (let i = 0; i < 400 && !popped; i++) { await sleep(25); popped = await page.evaluate(() => window.__dbg.state().sim.fever.active); }
  rec.firstPop = popped;
  for (const [k, ms] of [['pop+0.1', 100], ['pop+0.4', 300], ['pop+0.9', 500], ['pop+1.6', 700], ['pop+2.5', 900], ['pop+3.5', 1000]]) {
    await sleep(ms);
    const o = await page.evaluate(TEXTBOXES);
    rec.overlap.push({ at: k, n: o.n, hits: o.hits, boxes: o.boxes });
    if (k === 'pop+0.4' || k === 'pop+1.6' || k === 'pop+2.5') await shot(`B-fever-${k.replace('+', '')}`);
  }
  // three gates paying at once (in FEVER every open gate pays): sample more frames
  // (sample the whole FEVER until a frame with all three gates paying is seen: 30 frames, 150 ms apart)
  for (let i = 0; i < 30; i++) {
    await sleep(150);
    const o = await page.evaluate(TEXTBOXES);
    const pops = o.boxes.filter((t) => t.startsWith('+')).length;
    rec.overlap.push({ at: `fever-sample-${i}`, n: o.n, pops, hits: o.hits });
    if (pops >= 3 && !rec.threeShot) { rec.threeShot = true; await shot('B-three-gates-pay'); }
  }
  await page.evaluate(() => window.__dbg.autoplay(false));

  // ---- E (R1.1). a fresh save's stage-1 run in real time, played by the newcomer bot (late to squads: the squad pointer's
  // arrow, the dig hand, horn and squad tags): every text box, tag, arrow and hand, sampled every 0.3 s
  await fresh();
  await page.evaluate(() => { window.__dbg.startStage(1, 1101, false); window.__dbg.autoplay(true, 'newcomer'); });
  rec.play = { frames: 0, withPointer: 0, withTag: 0, both: 0 };
  for (let i = 0; i < 130; i++) {
    await sleep(300);
    const st = await page.evaluate(() => window.__dbg.state());
    if (st.over || st.mode !== 'play') break;
    const o = await page.evaluate(TEXTBOXES);
    rec.play.frames++; if (o.pointers) rec.play.withPointer++; if (o.tags) rec.play.withTag++; if (o.pointers && o.tags) rec.play.both++;
    rec.overlap.push({ at: `play-${i}`, n: o.n, hits: o.hits });
    if (o.pointers && o.tags && !rec.playShot) { rec.playShot = true; await shot('E-play-pointer-and-tag'); }
  }
  await page.evaluate(() => window.__dbg.autoplay(false));

  // ---- D1. FEVER ready (gold ring + chip) and the lane light, real frames
  await page.evaluate(() => { window.__dbg.freeze(true); window.__dbg.startStage(1, 1101, false); });
  await ffUntil(() => { const v = window.__dbg.state().sim; return v.fever.ready && v.cannon.corridor === 2 && v.corridors[2].plug > 0; }, 60, 0.2, 'nopop');
  await page.mouse.move(W / 2, H * 0.72); await page.mouse.down(); // a finger down: the lane light
  await sleep(500);
  // (R1) the "↓ OK!" chip is gone: ready is the bar's own "FEVER OK!"
  rec.readyChip = await page.evaluate(() => document.getElementById('gauge').classList.contains('ready') && /FEVER OK/.test(document.getElementById('gtxt').textContent) && !document.getElementById('fchip'));
  await shot('D-fever-ready-chip-ring-lane');
  await page.mouse.up();

  // ---- D2. a halted gate with a small squad (any size reads)
  await page.evaluate(() => window.__dbg.startStage(1, 1101, false));
  const halted = await ffUntil(() => window.__dbg.state().sim.corridors.some((c) => c.squad && c.squad.state === 'standing' && c.squad.standS > 0.6), 40, 0.1, 'nodefend');
  await sleep(300);
  rec.halted = halted;
  rec.haltedSquad = await page.evaluate(() => window.__dbg.state().sim.corridors.map((c) => c.squad && c.squad.n));
  await shot('D-halted-gate');

  // ---- D3. stage 2: the swing warning flash and the golden glow on the same arch
  await page.evaluate(() => window.__dbg.startStage(2, 2301, false));
  const both = await ffUntil(() => { const g = window.__dbg.game, v = window.__dbg.state().sim; return g.scene.swingFlash > 0.4 && [0, 1].some((c) => v.corridors[c].glow.state !== 'none'); }, 80, 0.1, 'plan');
  await sleep(120);
  rec.swingAndGlow = both;
  await shot('D-s2-swing-and-glow');

  // ---- C. the loss card, one per tip
  rec.tips = {};
  for (const [tip, mode, seed, params] of [['dig', 'hold', 2202, null], ['fever', 'nopop', 2203, { Fr: 900 }], ['squad', 'nodefend', 2202, { Fr: 900 }], ['glow', 'noglow', 2202, { Fr: 900 }]] /* P1d numbers */) {
    await page.evaluate(([sd, p]) => window.__dbg.startStage(1, sd, false, p || undefined), [seed, params]);
    await page.evaluate((m) => window.__dbg.ff(150, m), mode);
    await page.waitForFunction(() => window.__dbg.state().screen === 'result', null, { timeout: 8000 }).catch(() => {});
    await sleep(500);
    rec.tips[tip] = await page.evaluate(() => { const e = document.querySelector('.ltip'); const pr = document.querySelector('.prog'); return { tip: e && e.dataset.tip, text: e && e.textContent, share: pr && pr.dataset.share }; });
    await shot(`C-lose-card-${tip}`);
  }

  // ---- D4. the ghost finger: fresh save, stage 1, a thumb that holds the centre and never digs (real pointer, real time)
  await fresh();
  await page.evaluate(() => window.__dbg.startStage(1, 1203, true));
  await page.mouse.move(W / 2, H * 0.72); await page.mouse.down();
  let ghost = false;
  for (let i = 0; i < 80 && !ghost; i++) { await sleep(200); ghost = await page.evaluate(() => document.getElementById('ghost').classList.contains('on')); }
  await sleep(450);
  rec.ghost = ghost;
  rec.ghostAt = await page.evaluate(() => window.__dbg.state().t);
  await shot('D-ghost-finger');
  await page.mouse.up();

  rec.errors = errs.slice(0, 5);
  report.push(rec);
  fs.writeFileSync(`${out}/${br}-shots-b.json`, JSON.stringify(report, null, 1));
  const ov = rec.overlap.filter((o) => o.hits.length);
  console.log(JSON.stringify({ size, br, play: rec.play, firstPop: rec.firstPop, overlapFrames: rec.overlap.length, overlapsFound: ov.length, firstHits: ov.slice(0, 3), three: !!rec.threeShot, readyChip: rec.readyChip, halted: rec.halted, squad: rec.haltedSquad, swingAndGlow: rec.swingAndGlow, tips: rec.tips, ghost: rec.ghost, ghostAt: rec.ghostAt, push: rec.push, errors: errs.length }));
  await ctx.close();
}
await browser.close();
