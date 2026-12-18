// Gate Rush v3 P2g A1 (decision B): the horn only warns, the squad line comes at the stand. A first stage-1 run from an
// empty save (the practice marked done), a held thumb, real time, sampled every 0.1 s:
//   - while a horn is up (before its squad stands): no line pill "てきを うちかえそう", no drag ghost toward the announced
//     corridor; the mouth tag says "てきが くる!" at the run's first horn and "てきが でたら うとう" at the later ones
//   - when the first squad stands: "てきを うちかえそう" in the pill and the ghost (unless the cart is already there)
//   - the loss tip "てきが でたら うとう!" for a run lost after long waits at announced gates (the debug horn-goer plays one)
// node tests/play3/v3-horn.mjs <outdir> [browser]   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/horn';
const br = process.argv[3] || 'chromium';
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 375, height: 549 }, deviceScaleFactor: 2 })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
await page.evaluate(() => window.__dbg.startStage(1, 1203, true));
await page.mouse.move(187, 330); await page.mouse.down(); await sleep(300);
const rec = { horns: [], stands: [], viol: [] };
let lastAnn = -1, lastSq = [0, 0, 0], shots = 0;
const t0 = Date.now();
while (Date.now() - t0 < 50000) {
  const f = await page.evaluate(() => {
    const g = window.__dbg.game, s = g.ses && g.ses.s;
    if (!s || s.over) return { over: true };
    const tip = document.getElementById('tip');
    const gh = document.getElementById('ghost');
    const mouth = [...document.querySelectorAll('#labels .mouth span')].map((e) => e.textContent);
    return { over: false, t: s.t, ann: s.annC, sq: s.sq.slice(), pill: tip.classList.contains('on') ? tip.textContent : null, ghost: gh.classList.contains('on'), ghostC: performance.now() < g.hornGhostUntil ? g.hornGhostC : -1, mouth, cannonC: g.scene.cannonCorridor() };
  });
  if (f.over) break;
  if (f.ann >= 0) {
    if (lastAnn < 0) { rec.horns.push({ t: +f.t.toFixed(1), c: f.ann, mouth: null }); if (shots++ < 3) await page.screenshot({ path: `${out}/${br}-horn-${rec.horns.length}.png` }); }
    const h = rec.horns[rec.horns.length - 1];
    if (!h.mouth && f.mouth.length) h.mouth = f.mouth[0];
    if (f.pill === 'てきを うちかえそう') rec.viol.push({ t: f.t, what: 'squad line during the horn' });
    if (f.ghost && f.ghostC === f.ann && f.sq[f.ann] === 0) rec.viol.push({ t: f.t, what: 'ghost toward the announced corridor during the horn' });
  }
  for (let c = 0; c < 3; c++) if (f.sq[c] > 0 && lastSq[c] === 0) {
    rec.stands.push({ t: +f.t.toFixed(1), c, pill: f.pill, ghost: f.ghost, cannonC: f.cannonC });
    if (rec.stands.length === 1) await page.screenshot({ path: `${out}/${br}-first-stand.png` });
  }
  lastAnn = f.ann; lastSq = f.sq;
  await sleep(100);
}
await page.mouse.up();
// the loss tip: a scripted run that waits at every announced gate and loses (the debug horn-goer, fast-forwarded)
let tip = null;
// (a loss whose run moved to the named gate at two horns or more; a run lost before its second horn gets another tip)
for (let seed = 3301; seed < 3341 && !tip; seed++) {
  const r = await page.evaluate((sd) => { const d = window.__dbg; d.startStage(3, sd, false); d.ff(150, 'horn'); const st = d.state(); return { over: st.over, win: d.game.ses.s.win, tip: d.lossTip(), moves: d.game.tele.hornMoves }; }, seed);
  if (r.over && !r.win && r.moves >= 2) {
    await sleep(2600); // the loss card
    const card = await page.evaluate(() => { const e = document.querySelector('#rcard .ltip'); if (!e) return null; const b = e.getBoundingClientRect(); return { text: e.textContent, key: e.dataset.tip, w: b.width, h: b.height, fs: parseFloat(getComputedStyle(e).fontSize), lines: (() => { const rg = document.createRange(); rg.selectNodeContents(e); return new Set([...rg.getClientRects()].map((r) => Math.round(r.top))).size; })() }; });
    await page.screenshot({ path: `${out}/${br}-wait-tip-card.png` });
    tip = { seed, key: r.tip, moves: r.moves, card };
  }
}
const first = rec.horns[0], later = rec.horns.slice(1);
const s1 = rec.stands[0];
rec.ok = {
  hornsSeen: rec.horns.length >= 2,
  firstSaysComing: !!first && first.mouth === 'てきが くる!',
  laterSayWhen: later.length > 0 && later.every((h) => h.mouth === 'てきが でたら うとう'),
  nothingDuringHorn: rec.viol.length === 0,
  lineAtStand: !!s1 && s1.pill === 'てきを うちかえそう' && (s1.ghost || s1.cannonC === s1.c),
  waitTipOnCard: !!tip && tip.key === 'wait' && !!tip.card && tip.card.text === 'てきが でたら うとう!' && tip.card.fs >= 16 && tip.card.lines === 1,
};
rec.tip = tip;
rec.errors = errs.length;
console.log(JSON.stringify({ br, ok: rec.ok, horns: rec.horns, stands: rec.stands.slice(0, 3), viol: rec.viol.slice(0, 3), tip, errors: errs.length }));
fs.writeFileSync(`${out}/${br}-horn.json`, JSON.stringify(rec, null, 1));
await browser.close();
