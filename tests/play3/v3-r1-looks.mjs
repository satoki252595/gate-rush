// Gate Rush v3 R1 / R1.1: the release round's visual rules, per page size (Chromium unless a browser is given):
//   tags    (R1.1) a later horn's tag ("でたら うとう!", on its ARCH) and a standing squad's "とまった! うって!" (at its
//           mouth), every pair of corridors with the cart in each corridor, and each tag alone: every tag is centred on
//           its own gate (within 3 px) and at most 1.5 gate widths wide (the gate's outline, as rects().gates); no two
//           tags overlap, no tag covers the cart or a gate plate or leaves the page. The squad pointer's arrow and a
//           drag hand (sampled over its loop) are up in the same frames: no arrow or hand overlaps a tag, or each other
//   end     a horn still up when the stage ends: no tag is left beside the result card; (R1.1 B1) and none after
//           leaving a paused stage through ステージ, nor right after its やりなおす
//   flick   the FEVER step: the hand is drawn from the line's first frame, rests BESIDE the cart (never over it or a
//           gate plate), ends on the bar with the whole hand on the page, the bar bounces, the big arrow (>= 40 px wide)
//           is mostly clear of the line pill, the aim ring is faint; 4 s without a pop -> "ここを タップ!" with the
//           hand on the bar's end, clear of its words
//   pointer a squad standing in a gate the cart is not in: the line "てきを うちかえそう" solid at its first frame and
//           the gold arrow over that gate; none of it once the save holds three answered squads
//   one     (R1.1) the practice: while a horn's tag is up on the gate the line points at, the lesson's arrow and hand
//           are not drawn (the tag and the red arch point there)
//   star3   (R1.1 A1) the win card's third row is a sibling of the other two: the same height, its star at the same
//           place and size, the title "ゴールドラッシュ" and a second line, no percentages; its pips touch neither the
//           star nor the text; checked for the three cases (far / close / earned) and the card inside the page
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
const BOXES = `(() => {
  const bx = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; };
  const g = window.__dbg.game, sc = g.scene, rc = sc.rects();
  const gh = document.getElementById('ghost'), tg = document.getElementById('target');
  const hand = gh.classList.contains('on') && +getComputedStyle(gh).opacity > 0.3 ? bx(gh.querySelector('svg:not(.arr)')) : null;
  const tags = [...document.querySelectorAll('#labels .mouth, #labels .seized')].filter((e) => e.style.visibility !== 'hidden').map((e) => ({ kind: e.classList.contains('mouth') ? 'horn' : 'squad', box: bx(e) }));
  return { hand, arrow: tg.classList.contains('on') ? bx(tg.querySelector('svg')) : null, tags, gates: [0, 1, 2].map((c) => sc.gatePx(c)), cart: { l: rc.cannon.x, r: rc.cannon.right, t: rc.cannon.y, b: rc.cannon.bottom }, boards: rc.boards.map((b) => ({ l: b.x, r: b.right, t: b.y, b: b.bottom })), cartC: sc.cannonCorridor(), W: innerWidth, H: innerHeight };
})()`;
for (const size of sizes) {
  const [W, H] = size.split('x').map(Number);
  const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  const rec = { size, br, tags: [], bad: [], ok: {} };

  // ---- tags: horn h on its arch, squad q at its mouth, the cart in corridor k (h or q -1: that tag alone)
  let worst = 0, handSamples = 0, arrowSamples = 0;
  for (const k of [0, 1, 2]) for (const [hc, sc] of [[0, 1], [1, 0], [1, 2], [2, 1], [0, 2], [2, 0], [k, -1], [-1, k]]) {
    await page.evaluate(([h, q, k]) => {
      const d = window.__dbg, g = d.game;
      g.save.answered = 0; // the squad pointer's arrow is up for a squad the cart is not in
      d.startStage(1, 1203, false); d.freeze(true);
      const s = g.ses.s;
      s.plug[0] = 0; s.plug[2] = 0;
      const X = [-4.3, 0, 4.3];
      s.cx = X[k]; s.tx = X[k]; s.inX = X[k]; g.ses.prevCx = X[k]; g.input.targetX = X[k];
      if (q >= 0) { s.sq[q] = 40; s.sqN[q] = 40; }
      if (h >= 0) { s.annC = h; s.annT = s.tick + 99999; g.scene.mouthText = 'でたら うとう!'; g.scene.mouthBanner(h, 3); }
      g.ses.v = null; // (the view is cached per tick; the sim is frozen)
    }, [hc, sc, k]);
    // a few real ticks (the coach sets the squad pointer's arrow), then frozen again with a drag hand to the next
    // corridor (the stage-1 dig hint's hand)
    await page.evaluate(() => window.__dbg.freeze(false)); await sleep(120);
    await page.evaluate((k) => { const d = window.__dbg, g = d.game; d.freeze(true); g.ghostC = (k + 1) % 3; g.ghostT = 0; g.ses.v = null; }, k);
    await sleep(800);
    const tagCase = `h${hc} q${sc} cart${k}`;
    // the hand over its loop (1.4 s): five samples
    for (let i = 0; i < 5; i++) {
      const r = await page.evaluate(BOXES);
      if (i === 0) {
        if (r.cartC !== k) rec.bad.push(`${tagCase}: the cart is not in ${k}`);
        for (const [kind, c] of [['horn', hc], ['squad', sc]]) {
          if (c < 0) continue;
          const t = r.tags.find((x) => x.kind === kind);
          if (!t || !t.box) { rec.bad.push(`${tagCase}: no ${kind} tag`); continue; }
          const g = r.gates[c], w = t.box.r - t.box.l, off = (t.box.l + t.box.r) / 2 - g.cx;
          worst = Math.max(worst, w / g.w);
          rec.tags.push({ case: tagCase, kind, c, w: +w.toFixed(1), gate: +g.w.toFixed(1), off: +off.toFixed(1) });
          if (w > 1.5 * g.w + 0.5) rec.bad.push(`${tagCase}: ${kind} tag ${w.toFixed(0)} px > 1.5 gate widths (${(1.5 * g.w).toFixed(0)})`);
          if (Math.abs(off) > 3) rec.bad.push(`${tagCase}: ${kind} tag ${off.toFixed(1)} px off its gate`);
          if (hit(t.box, r.cart)) rec.bad.push(`${tagCase}: ${kind} tag on the cart`);
          if (r.boards.some((p) => hit(t.box, p))) rec.bad.push(`${tagCase}: ${kind} tag on a plate`);
          if (t.box.l < 0 || t.box.r > r.W || t.box.t < 0 || t.box.b > r.H) rec.bad.push(`${tagCase}: ${kind} tag outside the page`);
        }
        if (r.tags.length === 2 && hit(r.tags[0].box, r.tags[1].box)) rec.bad.push(`${tagCase}: the two tags overlap`);
        if (hc === 2 && sc === 1 && k === 1) await page.screenshot({ path: `${out}/${br}-${size}-tags-horn2-squad1-cart1.png` });
        if (hc === 0 && sc === 1 && k === 0) await page.screenshot({ path: `${out}/${br}-${size}-tags-horn0-squad1-cart0.png` });
        if (hc === 1 && sc === 2 && k === 1) await page.screenshot({ path: `${out}/${br}-${size}-tags-horn1-squad2-cart1.png` });
      }
      if (r.arrow) { arrowSamples++; for (const t of r.tags) if (hit(r.arrow, t.box)) rec.bad.push(`${tagCase}: the arrow on the ${t.kind} tag`); }
      if (r.hand) { handSamples++; for (const t of r.tags) if (hit(r.hand, t.box)) rec.bad.push(`${tagCase}: the hand on the ${t.kind} tag (sample ${i})`); }
      if (r.hand && r.arrow && hit(r.hand, r.arrow)) rec.bad.push(`${tagCase}: the hand on the arrow`);
      await sleep(280);
    }
  }
  rec.tagStats = { worstGateWidths: +worst.toFixed(2), handSamples, arrowSamples };
  rec.ok.tags = rec.bad.length === 0 && handSamples > 0 && arrowSamples > 0;
  await page.evaluate(() => { const g = window.__dbg.game; g.ghostC = -1; window.__dbg.freeze(false); });

  // ---- end: a horn still up when the stage ends -> no tag beside the result card
  await page.evaluate(() => {
    const d = window.__dbg, g = d.game;
    d.startStage(1, 1203, false);
    const s = g.ses.s;
    s.annC = 1; s.annT = s.tick + 99999;
    g.scene.mouthText = 'でたら うとう!'; g.scene.mouthBanner(1, 3);
    s.Rn = 0; s.Rg = 0; s.sq = [0, 0, 0];
  });
  await page.waitForFunction(() => window.__dbg.state().screen === 'result' || document.getElementById('scr-result').classList.contains('on'), null, { timeout: 12000 }).catch(() => {});
  await sleep(1500);
  const endTags = await page.evaluate(() => document.querySelectorAll('#labels .mouth, #labels .seized').length);
  await page.screenshot({ path: `${out}/${br}-${size}-end-card.png` });
  // the win card's third row, three ways: as played (far), close to the line, earned
  const STAR3 = () => {
    const rows = [1, 2, 3].map((n) => document.querySelector(`#rcard .star[data-star="${n}"]`));
    if (rows.some((e) => !e)) return null;
    const bx = (r) => ({ l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height });
    const rect = (e) => bx(e.getBoundingClientRect());
    const ink = (e) => { const rg = document.createRange(); rg.selectNodeContents(e); return [...rg.getClientRects()].map(bx); };
    const e = rows[2];
    const star = rect(e.querySelector('i'));
    const ttl = e.querySelector('.ttl'), small = e.querySelector('small'), meter = e.querySelector('.meter');
    const ttlText = ttl ? ttl.firstChild.textContent : '';
    const textBoxes = [...(ttl ? ink(ttl.firstChild) : []), ...(small ? ink(small) : [])];
    const pips = meter ? [...meter.querySelectorAll('u')].map((u) => rect(u)) : [];
    const ov = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
    const rr = rect(e), card = rect(document.getElementById('rcard'));
    const stars = rows.map((x) => rect(x.querySelector('i')));
    const heights = rows.map((x) => rect(x).h);
    return {
      title: ttlText, line: small ? small.textContent : '', steps: meter ? +meter.dataset.steps : null, lines: small ? new Set(ink(small).map((r) => Math.round(r.t))).size : 0,
      sameHeight: Math.max(...heights) - Math.min(...heights) <= 1, heights: heights.map((h) => +h.toFixed(1)),
      sameStar: stars.every((s) => Math.abs(s.l - stars[0].l) <= 1 && Math.abs(s.w - stars[0].w) <= 1 && Math.abs(s.h - stars[0].h) <= 1),
      pipsClear: pips.every((p) => !ov(p, star) && textBoxes.every((t) => !ov(p, t))), pipsInRow: pips.every((p) => p.r <= rr.r - 2 && p.l >= rr.l),
      textClear: textBoxes.every((t) => !ov(t, star) && t.r <= rr.r + 0.5), starInRow: star.t >= rr.t - 0.5 && star.b <= rr.b + 0.5,
      pct: /%/.test(e.textContent), inside: rr.r <= card.r + 0.5 && rr.l >= card.l - 0.5, cardInPage: card.t >= 0 && card.b <= innerHeight,
    };
  };
  const star3 = {};
  star3.far = await page.evaluate(STAR3);
  for (const [name, gold] of [['close', -0.03], ['earned', 0.1]]) {
    await page.evaluate((gold) => {
      const g = window.__dbg.game, ses = g.ses;
      const r0 = ses.result.bind(ses);
      ses.result = () => { const r = r0(); r.starConds.goldShare = r.starConds.goldStar + gold; r.starConds.goldRush = gold > 0; return r; };
      g.showResult();
    }, gold);
    await sleep(1600);
    star3[name] = await page.evaluate(STAR3);
    await page.screenshot({ path: `${out}/${br}-${size}-card-${name}.png` });
  }
  const s3ok = (x, line) => !!x && x.title === 'ゴールドラッシュ' && (!line || x.line === line) && x.sameHeight && x.sameStar && x.pipsClear && x.pipsInRow && x.textClear && x.starInRow && !x.pct && x.inside && x.cardInPage;
  rec.ok.endNoTag = endTags === 0;
  rec.ok.star3 = s3ok(star3.far) && s3ok(star3.close, 'あと すこし!') && s3ok(star3.earned) && star3.earned.steps === 3;
  rec.star3 = star3;

  // ---- (R1.1 B1) leaving a paused stage: through ステージ, and through やりなおす
  const exits = {};
  for (const [name, btn] of [['select', '#b-psel'], ['retry', '#b-pretry']]) {
    await page.evaluate(() => {
      const d = window.__dbg, g = d.game;
      d.startStage(1, 1203, false); d.freeze(true);
      const s = g.ses.s;
      s.plug[2] = 0; s.sq[2] = 40; s.sqN[2] = 40;
      s.annC = 0; s.annT = s.tick + 99999; g.scene.mouthText = 'でたら うとう!'; g.scene.mouthBanner(0, 3);
      g.ses.v = null;
    });
    await sleep(700);
    const before = await page.evaluate(() => document.querySelectorAll('#labels .mouth, #labels .seized').length);
    await page.click('#pause'); await sleep(400);
    await page.click(btn); await sleep(150);
    const after = await page.evaluate(() => document.querySelectorAll('#labels .mouth, #labels .seized').length);
    await sleep(600);
    const later = await page.evaluate(() => document.querySelectorAll('#labels .mouth, #labels .seized').length);
    exits[name] = { before, after, later };
    if (name === 'select') await page.screenshot({ path: `${out}/${br}-${size}-pause-select.png` });
    await page.evaluate(() => window.__dbg.freeze(false));
  }
  rec.exits = exits;
  rec.ok.exitsNoTag = exits.select.before === 2 && exits.select.after === 0 && exits.select.later === 0 && exits.retry.before === 2 && exits.retry.after === 0;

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
  const ptr = await page.evaluate(() => {
    const bx = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; };
    const g = window.__dbg.game, sc = g.scene;
    const tg = document.getElementById('target').classList.contains('on') ? bx(document.querySelector('#target svg')) : null, t = sc.gateTopPx(2);
    const tag = bx(document.querySelector('#labels .seized'));
    const hitTag = !!tg && !!tag && tg.l < tag.r && tag.l < tg.r && tg.t < tag.b && tag.t < tg.b;
    return { line: document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null, arrow: tg, over2: !!tg && Math.abs((tg.l + tg.r) / 2 - t.x) < 14 && tg.b <= t.y + 14, hitTag };
  });
  await page.screenshot({ path: `${out}/${br}-${size}-squad-pointer.png` });
  const firstOn = firsts.find((f) => f.on && f.text === 'てきを うちかえそう');
  // (R1.1 B4) a first-time tip while the pointer holds the band: not shown, not counted as seen
  const blocked = await page.evaluate(() => { const g = window.__dbg.game; g.save.seen.glow = false; const shown = g.showOnce('glow', 'ひかる ゲートに うつと ×3!', 2.4); return { shown, seen: !!g.save.seen.glow }; });
  await page.evaluate(() => { const g = window.__dbg.game; g.save.answered = 3; });
  await sleep(400);
  const after3 = await page.evaluate(() => ({ line: document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null, arrow: document.getElementById('target').classList.contains('on') }));
  // (R1.1 B4) a first-time tip the pointer cuts short (a squad stands 0.3 s after it): counted as not seen
  await page.evaluate(() => { const d = window.__dbg, g = d.game; g.save.answered = 0; d.startStage(1, 1203, false); g.save.seen.glow = false; g.showOnce('glow', 'ひかる ゲートに うつと ×3!', 2.4); });
  await sleep(300);
  await page.evaluate(() => { const s = window.__dbg.game.ses.s; s.plug[2] = 0; s.sq[2] = 40; s.sqN[2] = 40; });
  await sleep(400);
  const cut = await page.evaluate(() => { const g = window.__dbg.game; return { line: document.getElementById('tip').textContent, seen: !!g.save.seen.glow }; });
  await page.evaluate(() => { const g = window.__dbg.game; g.save.answered = 3; });
  rec.pointer = { firstOn, ptr, after3, blocked, cut };
  rec.ok.pointer = !!firstOn && firstOn.op >= 0.99 && ptr.line === 'てきを うちかえそう' && ptr.over2 && !ptr.hitTag && after3.line !== 'てきを うちかえそう' && !after3.arrow && !blocked.shown && !blocked.seen && cut.line === 'てきを うちかえそう' && !cut.seen;

  // ---- one pointer at a time (the practice): the dig line points at the left snow; a horn names that gate
  await page.evaluate(() => { const d = window.__dbg, g = d.game; g.save.answered = 3; d.startStage(0, 7, false); });
  let digUp = false;
  for (let k = 0; k < 30 && !digUp; k++) digUp = await page.evaluate(() => { const d = window.__dbg; d.ff(0.5, 'hold'); return d.lesson().lesson === 'dig'; });
  // a thumb held still (no "ゆびを おいたまま" cue in the line's place)
  await page.mouse.move(W / 2, H * 0.62); await page.mouse.down();
  await sleep(500);
  const oneBefore = await page.evaluate(`(() => { const b = ${BOXES}; return { arrow: !!b.arrow, hand: !!b.hand, line: document.getElementById('tip').textContent }; })()`);
  await page.evaluate(() => { const g = window.__dbg.game, s = g.ses.s; s.annC = 0; s.annT = s.tick + 99999; g.scene.mouthText = 'てきが くる!'; g.scene.mouthBanner(0, 3); g.ses.v = null; });
  const oneDuring = [];
  for (let i = 0; i < 6; i++) { await sleep(250); oneDuring.push(await page.evaluate(`(() => { const b = ${BOXES}; return { arrow: !!b.arrow, hand: !!b.hand, tag: b.tags.some((t) => t.kind === 'horn'), ghost: window.__dbg.lesson().ghost, line: document.getElementById('tip').textContent }; })()`)); }
  await page.screenshot({ path: `${out}/${br}-${size}-one-pointer.png` });
  await page.mouse.up();
  rec.one = { digUp, before: oneBefore, during: oneDuring };
  rec.ok.onePointer = digUp && oneBefore.arrow && oneDuring.every((x) => x.line === "ひだりの ゆきを ほろう" && x.tag && !x.arrow && !x.hand);

  // ---- flick: the practice at a full meter (the calm newcomer fills it without popping)
  await page.evaluate(() => { const d = window.__dbg, g = d.game; g.save.answered = 3; d.startStage(0, 7, false); });
  let ready = false;
  for (let k = 0; k < 40 && !ready; k++) { ready = await page.evaluate(() => { const d = window.__dbg; d.ff(1, 'calm'); return !!d.state().sim && d.state().sim.fever.ready; }); }
  // stand at the big snow is "aimFever" first; move the cart there so the flick line shows
  await page.evaluate(() => { const g = window.__dbg.game; g.ses.s.cx = 4.3; g.ses.s.tx = 4.3; g.input.targetX = 4.3; g.ses.s.plug[2] = Math.max(1, g.ses.s.plug[2]); });
  const samples = [];
  const FK = () => {
    const bx = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; };
    const g = window.__dbg.game, rc = g.scene.rects();
    const gh = document.getElementById('ghost'), tip = document.getElementById('tip');
    const on = gh.classList.contains('on'), op = +getComputedStyle(gh).opacity;
    const hand = on && op > 0.3 ? bx(gh.querySelector('svg:not(.arr)')) : null;
    const ar = gh.querySelector('svg.arr');
    const arr = on && op > 0.3 && getComputedStyle(ar).display !== 'none' && +getComputedStyle(ar).opacity > 0.3 ? bx(ar) : null;
    const rg = document.createRange(); rg.selectNodeContents(document.getElementById('gtxt')); const w = rg.getBoundingClientRect();
    return { line: tip.textContent, lineOn: tip.classList.contains('on'), on, op, fk: gh.classList.contains('fk'), hand, arr, pill: tip.classList.contains('on') ? bx(tip) : null, words: { l: w.left, r: w.right, t: w.top, b: w.bottom }, gauge: bx(document.getElementById('gauge')), cue: document.getElementById('gauge').classList.contains('cue'), cart: { l: rc.cannon.x, r: rc.cannon.right, t: rc.cannon.y, b: rc.cannon.bottom }, boards: rc.boards.map((b) => ({ l: b.x, r: b.right, t: b.y, b: b.bottom })), ring: g.scene.reticleCalm, H: innerHeight };
  };
  // the line's first frame: the hand is there at once
  let first = null;
  for (let k = 0; k < 40 && !first; k++) { const f = await page.evaluate(FK); if (f.lineOn && f.line === 'したに はじいて FEVER') first = f; else await sleep(20); }
  for (let k = 0; k < 14; k++) { samples.push(await page.evaluate(FK)); await sleep(110); }
  await page.screenshot({ path: `${out}/${br}-${size}-flick.png` });
  const fl = samples.filter((x) => x.fk && x.hand);
  const overCart = fl.filter((x) => hit(x.hand, x.cart)).length;
  const overPlate = fl.filter((x) => x.boards.some((b) => hit(x.hand, b))).length;
  const offPage = fl.filter((x) => x.hand.b > x.H + 0.5).length;
  const onBar = fl.some((x) => x.hand.t + 5 >= x.gauge.t - 4 && x.hand.t + 5 <= x.gauge.b + 4);
  const arrs = fl.filter((x) => x.arr);
  const arrBig = arrs.length > 0 && arrs.every((x) => x.arr.r - x.arr.l >= 40);
  const visible = (a, p) => { if (!p) return 1; const oy = Math.max(0, Math.min(a.b, p.b) - Math.max(a.t, p.t)), ox = Math.max(0, Math.min(a.r, p.r) - Math.max(a.l, p.l)); return 1 - (ox * oy) / ((a.r - a.l) * (a.b - a.t)); };
  const arrSeen = arrs.length > 0 && arrs.every((x) => visible(x.arr, x.pill) >= 0.6);
  await sleep(4300);
  const tap = [];
  for (let k = 0; k < 6; k++) { tap.push(await page.evaluate(FK)); await sleep(150); }
  await page.screenshot({ path: `${out}/${br}-${size}-flick-tap.png` });
  const tapOk = tap.every((x) => x.line === 'ここを タップ!' && x.hand && !x.fk && !hit(x.hand, x.words) && x.hand.b <= x.H + 0.5 && hit(x.hand, x.gauge));
  rec.flick = { firstFrameHand: !!first && !!first.hand, samples: fl.length, overCart, overPlate, offPage, onBar, arrBig, arrSeen, ringCalm: samples.every((x) => x.ring), cue: samples.some((x) => x.cue), tapOk, tapLine: tap[0] && tap[0].line };
  rec.ok.flick = rec.flick.firstFrameHand && fl.length > 0 && overCart === 0 && overPlate === 0 && offPage === 0 && onBar && arrBig && arrSeen && rec.flick.ringCalm && rec.flick.cue && tapOk;
  rec.errors = errs.length;
  rec.allOk = Object.values(rec.ok).every(Boolean) && errs.length === 0;
  all.push(rec);
  console.log(JSON.stringify({ size, br, ok: rec.ok, allOk: rec.allOk, tagStats: rec.tagStats, bad: rec.bad.slice(0, 8), star3: Object.fromEntries(Object.entries(star3).map(([k, v]) => [k, v && { line: v.line, lines: v.lines, steps: v.steps, heights: v.heights, sameStar: v.sameStar, pipsClear: v.pipsClear, textClear: v.textClear, cardInPage: v.cardInPage }])), exits, one: { before: oneBefore, during: oneDuring[oneDuring.length - 1] }, flick: rec.flick, pointer: { firstOn, line: ptr.line, over2: ptr.over2, after3, blocked, cut }, errors: errs.length }));
  await page.context().close();
}
fs.writeFileSync(`${out}/${br}-r1-looks.json`, JSON.stringify(all, null, 1));
await browser.close();
