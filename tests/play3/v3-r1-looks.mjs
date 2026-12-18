// Gate Rush v3 R1: the release round's visual rules, per page size (Chromium unless a browser is given):
//   tags    a later horn's tag ("てきが でたら うとう", on its ARCH) and a standing squad's "とまった! うって!" (at its
//           mouth) up together, every pair of corridors: they never overlap and both stay inside the page
//   end     a horn still up when the stage ends: no tag is left beside the result card
//   flick   the FEVER step: the hand starts under the cart and ends on the bar (never over the cart or a gate plate),
//           the bar bounces; 4 s without a pop -> "ここを タップ!" with the hand on the bar
//   pointer a squad standing in a gate the cart is not in: the line "てきを うちかえそう" solid at its first frame and
//           the gold arrow over that gate; none of it once the save holds three answered squads
//   star3   the win card's third-star row is one line (no percentages)
// node tests/play3/v3-r1-looks.mjs <outdir> [browser] [sizes]   (URL env, default http://127.0.0.1:5191/?dbg=1)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/r1-looks';
const br = process.argv[3] || 'chromium';
const sizes = (process.argv[4] || '320x460,375x549,402x714,440x796').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/?dbg=1';
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const hit = (a, b) => a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
const all = [];
for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  const rec = { size, br, tags: [], ok: {} };
  const boxOf = `(sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; }`;

  // ---- tags: both up, every pair (horn c1 on its arch, squad c2 at its mouth)
  for (const [hc, sc] of [[0, 1], [1, 0], [1, 2], [2, 1], [0, 2], [2, 0]]) {
    await page.evaluate(([h, q]) => {
      const d = window.__dbg, g = d.game;
      d.startStage(1, 1203, false); d.freeze(true);
      const s = g.ses.s;
      s.plug[0] = 0; s.plug[2] = 0;
      s.sq[q] = 40; s.sqN[q] = 40;
      s.annC = h; s.annT = s.tick + 99999;
      g.scene.mouthText = 'てきが でたら うとう';
      g.scene.mouthBanner(h, 3);
      g.ses.v = null; // (the view is cached per tick; the sim is frozen)
    }, [hc, sc]);
    await sleep(500);
    const r = await page.evaluate((bo) => { const box = eval(bo); return { horn: box('#labels .mouth'), squad: box('#labels .seized'), W: innerWidth, H: innerHeight, n: document.querySelectorAll('#labels .mouth').length }; }, boxOf);
    const inside = (b) => b && b.l >= 0 && b.r <= r.W && b.t >= 0 && b.b <= r.H;
    const row = { horn: hc, squad: sc, both: !!r.horn && !!r.squad, overlap: hit(r.horn, r.squad), inside: inside(r.horn) && inside(r.squad) };
    rec.tags.push(row);
    if (hc === 1 && sc === 2) await page.screenshot({ path: `${out}/${br}-${size}-tags-horn1-squad2.png` });
    if (hc === 2 && sc === 1) await page.screenshot({ path: `${out}/${br}-${size}-tags-horn2-squad1.png` });
  }
  rec.ok.tags = rec.tags.every((x) => x.both && !x.overlap && x.inside);
  await page.evaluate(() => window.__dbg.freeze(false));

  // ---- end: a horn still up when the stage ends -> no tag beside the result card
  await page.evaluate(() => {
    const d = window.__dbg, g = d.game;
    d.startStage(1, 1203, false);
    const s = g.ses.s;
    s.annC = 1; s.annT = s.tick + 99999;
    g.scene.mouthText = 'てきが でたら うとう'; g.scene.mouthBanner(1, 3);
    s.Rn = 0; s.Rg = 0; s.sq = [0, 0, 0];
  });
  await page.waitForFunction(() => window.__dbg.state().screen === 'result' || document.getElementById('scr-result').classList.contains('on'), null, { timeout: 12000 }).catch(() => {});
  await sleep(1500);
  const endTags = await page.evaluate(() => document.querySelectorAll('#labels .mouth, #labels .seized').length);
  await page.screenshot({ path: `${out}/${br}-${size}-end-card.png` });
  // the win card's third star: one line
  const star3 = await page.evaluate(() => {
    const e = document.querySelector('#rcard .star[data-star="3"]');
    if (!e) return null;
    const line = e.querySelector('.line') || e.querySelector('span');
    const rg = document.createRange(); rg.selectNodeContents(line);
    const tops = new Set([...rg.getClientRects()].map((r) => Math.round(r.top)));
    const rr = e.getBoundingClientRect(), card = document.getElementById('rcard').getBoundingClientRect();
    const ink = rg.getBoundingClientRect();
    const cardBox = document.getElementById('rcard').getBoundingClientRect();
    return { text: line.textContent, lines: tops.size, pct: /%/.test(e.textContent), meter: !!e.querySelector('.meter'), inside: rr.right <= card.right + 0.5 && rr.left >= card.left - 0.5, scrollOver: ink.right > rr.right - 2, cardInPage: cardBox.top >= 0 && cardBox.bottom <= innerHeight };
  });
  rec.ok.endNoTag = endTags === 0;
  rec.ok.star3OneLine = !!star3 && star3.lines === 1 && !star3.pct && star3.meter && star3.inside && !star3.scrollOver && star3.cardInPage;
  rec.star3 = star3;

  // ---- pointer: a squad in corridor 2, the cart in corridor 1, nothing answered yet
  await page.evaluate(() => {
    const d = window.__dbg, g = d.game;
    g.save.answered = 0;
    d.startStage(1, 1203, false);
    const s = g.ses.s;
    s.plug[2] = 0; s.sq[2] = 40; s.sqN[2] = 40;
  });
  // the first frames: the line must be solid at once
  const firsts = [];
  for (let k = 0; k < 6; k++) {
    firsts.push(await page.evaluate(() => { const t = document.getElementById('tip'); return { on: t.classList.contains('on'), op: +getComputedStyle(t).opacity, text: t.textContent }; }));
    await sleep(30);
  }
  await sleep(300);
  const ptr = await page.evaluate((bo) => {
    const box = eval(bo), g = window.__dbg.game, sc = g.scene;
    const tg = box('#target'), t = sc.corridorTargetPx(2);
    const tag = box('#labels .seized span');
    const hitTag = !!tg && !!tag && tg.l < tag.r && tag.l < tg.r && tg.t < tag.b && tag.t < tg.b;
    return { line: document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null, arrow: tg, over2: !!tg && Math.abs((tg.l + tg.r) / 2 - t.x) < 14, hitTag };
  }, boxOf);
  await page.screenshot({ path: `${out}/${br}-${size}-squad-pointer.png` });
  const firstOn = firsts.find((f) => f.on && f.text === 'てきを うちかえそう');
  await page.evaluate(() => { const g = window.__dbg.game; g.save.answered = 3; });
  await sleep(400);
  const after3 = await page.evaluate((bo) => { const box = eval(bo); return { line: document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null, arrow: !!box('#target') }; }, boxOf);
  rec.pointer = { firstOn, ptr, after3 };
  rec.ok.pointer = !!firstOn && firstOn.op >= 0.99 && ptr.line === 'てきを うちかえそう' && ptr.over2 && !ptr.hitTag && after3.line !== 'てきを うちかえそう' && !after3.arrow;

  // ---- flick: the practice at a full meter (the calm newcomer fills it without popping)
  await page.evaluate(() => { const d = window.__dbg, g = d.game; g.save.answered = 3; d.startStage(0, 7, false); });
  let ready = false;
  for (let k = 0; k < 40 && !ready; k++) { ready = await page.evaluate(() => { const d = window.__dbg; d.ff(1, 'calm'); return !!d.state().sim && d.state().sim.fever.ready; }); }
  // stand at the big snow is "aimFever" first; move the cart there so the flick line shows
  await page.evaluate(() => { const g = window.__dbg.game; g.ses.s.cx = 4.3; g.ses.s.tx = 4.3; g.input.targetX = 4.3; g.ses.s.plug[2] = 0; });
  const samples = [];
  for (let k = 0; k < 14; k++) {
    samples.push(await page.evaluate((bo) => {
      const box = eval(bo), g = window.__dbg.game, rc = g.scene.rects();
      const gh = document.getElementById('ghost');
      const hand = gh.classList.contains('on') && +getComputedStyle(gh).opacity > 0.3 ? box('#ghost svg:not(.arr)') : null;
      return { line: document.getElementById('tip').textContent, fk: gh.classList.contains('fk'), hand, gauge: box('#gauge'), cue: document.getElementById('gauge').classList.contains('cue'), cart: { l: rc.cannon.x, r: rc.cannon.right, t: rc.cannon.y, b: rc.cannon.bottom }, boards: rc.boards.map((b) => ({ l: b.x, r: b.right, t: b.y, b: b.bottom })) };
    }, boxOf));
    await sleep(110);
  }
  await page.screenshot({ path: `${out}/${br}-${size}-flick.png` });
  const fl = samples.filter((x) => x.fk && x.hand);
  const overFace = fl.filter((x) => x.hand.t < x.cart.b - 8 && hit(x.hand, x.cart)).length;
  const overPlate = fl.filter((x) => x.boards.some((b) => hit(x.hand, b))).length;
  const onBar = fl.some((x) => x.hand.t + 5 >= x.gauge.t - 4 && x.hand.t + 5 <= x.gauge.b + 4);
  await sleep(4300);
  const tap = await page.evaluate(() => ({ line: document.getElementById('tip').textContent, ghostTap: document.getElementById('ghost').classList.contains('on') && !document.getElementById('ghost').classList.contains('fk') }));
  await page.screenshot({ path: `${out}/${br}-${size}-flick-tap.png` });
  rec.flick = { samples: fl.length, overFace, overPlate, onBar, cue: samples.some((x) => x.cue), tap };
  rec.ok.flick = fl.length > 0 && overFace === 0 && overPlate === 0 && onBar && rec.flick.cue && tap.line === 'ここを タップ!' && tap.ghostTap;
  rec.errors = errs.length;
  rec.allOk = Object.values(rec.ok).every(Boolean) && errs.length === 0;
  all.push(rec);
  console.log(JSON.stringify({ size, br, ok: rec.ok, star3, flick: rec.flick, pointer: { firstOn, line: ptr.line, after3 }, badTags: rec.tags.filter((x) => !(x.both && !x.overlap && x.inside)), errors: errs.length }));
  await page.context().close();
}
fs.writeFileSync(`${out}/${br}-r1-looks.json`, JSON.stringify(all, null, 1));
await browser.close();
