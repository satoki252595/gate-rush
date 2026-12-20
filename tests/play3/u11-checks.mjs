// U1.1: the round's checks on any build (served under /gate-rush/ by this script), Chromium, 375x549 by default.
//   confetti  (A1) win stage 1, leave the win card within 1 s by its real buttons (もういちど / つぎは / ステージ), then lose
//             a stage: the loss card must show no confetti (#confetti switched off, no pieces)
//   card      (B2) the win card 100 ms and 500 ms after it appears: are the three rows on it (visible, dim until lit)?
//   ending    (B1) the card after stage 3 (its ending note)
//   credit    (B3) the title's クレジット pill: its drawn box and its tap area (the points elementFromPoint gives to the link)
//   node tests/play3/u11-checks.mjs --dist <build> --out <dir> --tag before|after [--size 375x549] [--port 5343]
import { chromium } from 'playwright';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { startSwapServer } from '../sw/swap-server.mjs';

const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const DIST = resolve(opt('dist', 'dist')), OUT = resolve(opt('out', '.scratch/u11-checks')), TAG = opt('tag', 'after');
const [W, H] = opt('size', '375x549').split('x').map(Number);
const PORT = Number(opt('port', 5343));
fs.mkdirSync(OUT, { recursive: true });
const url = `http://localhost:${PORT}/gate-rush/?dbg=1`;
const server = await startSwapServer({ port: PORT, v1: DIST, v2: DIST, start: 'v1' });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
const SAVE = { v: 1, stars: [3, 2, 0, 0, 0], bestTime: [52, 61, null, null, null], mute: true, seen: { aim: true, dug: true, goldHit: true, ghostRun: true, glow: true, horn: true, hornLine: true, fever: true, l_aim: true, l_dig: true, l_glow: true, l_squad: true, l_aimFever: true, l_fever: true, l_stall: true }, practice: 2, answered: 5, pops: 9 };
await page.goto(url);
await page.evaluate((s) => { localStorage.clear(); localStorage.setItem('gr-v3-save', JSON.stringify(s)); }, SAVE);
await page.goto(url);
await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
const rec = { dist: DIST, tag: TAG, size: `${W}x${H}`, build: await page.evaluate(() => document.querySelector('meta[name="gr-build"]')?.content) };
const shot = (n) => page.screenshot({ path: join(OUT, `${TAG}-${W}x${H}-${n}.png`) });
const until = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await page.evaluate(fn)) return Date.now() - t0; await sleep(40); } return -1; };
const finish = (st, mode) => page.evaluate(([id, m]) => { const d = window.__dbg; d.startStage(id, 1203, false); for (let i = 0; i < 80 && !d.state().over; i++) d.ff(5, m); return { over: d.state().over, win: d.game.ses.s.win }; }, [st, mode]);
const confettiState = () => page.evaluate(() => { const c = document.getElementById('confetti'); return { on: c.classList.contains('on'), pieces: c.childElementCount, shown: getComputedStyle(c).display !== 'none' && c.childElementCount > 0 && document.getElementById('scr-result').classList.contains('on') }; });

// ---- A1: confetti after leaving a win card early, then a loss
rec.confetti = [];
for (const exit of ['r-retry', 'r-next', 'r-sel']) {
  const w = await finish(1, 'plan');
  const cardMs = await until(() => document.getElementById('scr-result').classList.contains('on'), 4000);
  const atWin = await confettiState();
  await sleep(500); // (past the card's 300 ms tap guard; well within the 3.4 s the confetti lasts)
  await page.click('#' + exit);
  await sleep(150);
  // then a loss: the next stage played by a player who holds the centre and never steers or pops
  const l = await finish(exit === 'r-next' ? 2 : 1, 'hold');
  await until(() => document.getElementById('scr-result').classList.contains('on'), 4000);
  await sleep(600);
  const atLoss = await confettiState();
  const lossCard = await page.evaluate(() => !!document.querySelector('#rcard .res-title.lose'));
  rec.confetti.push({ exit, win: w.win, cardMs, confettiAtWin: atWin, loss: l.over && !l.win, lossCard, confettiAtLoss: atLoss, ok: w.win && atWin.on && l.over && !l.win && lossCard && !atLoss.on && atLoss.pieces === 0 });
  if (exit === 'r-retry') await shot('a1-loss-card-after-early-exit');
}

// ---- B2: the win card's first frames
await finish(1, 'plan');
await until(() => document.getElementById('scr-result').classList.contains('on'), 4000);
await sleep(100);
const rows = () => page.evaluate(() => [...document.querySelectorAll('#rcard .star')].map((e) => +(+getComputedStyle(e).opacity).toFixed(2)));
const r100 = await rows(); await shot('b2-card-100ms');
await sleep(400);
const r500 = await rows(); await shot('b2-card-500ms');
await sleep(1600);
const rEnd = await rows(); await shot('b2-card-done');
rec.card = { opacity100ms: r100, opacity500ms: r500, opacityDone: rEnd, rowsFromFirstFrame: r100.length === 3 && r100.every((o) => o > 0.4) };

// ---- B1: the ending note after stage 3
const w3 = await finish(3, 'plan');
await until(() => document.getElementById('scr-result').classList.contains('on'), 4000);
await sleep(2600);
rec.ending = { win: w3.win, text: await page.evaluate(() => document.querySelector('#rcard .ending')?.innerText ?? null) };
await shot('b1-ending');

// ---- B3: the credit pill on the title: what shows and where a tap lands on it
await page.evaluate(() => window.__dbg.title());
await sleep(700);
const cr = await page.evaluate(() => {
  const el = document.getElementById('b-credits'), r = el.getBoundingClientRect();
  let t = 1e9, b = -1e9, l = 1e9, rr = -1e9;
  for (let y = Math.floor(r.top) - 12; y <= Math.ceil(r.bottom) + 12; y++) for (let x = Math.floor(r.left) - 12; x <= Math.ceil(r.right) + 12; x += 2) {
    const h = document.elementFromPoint(x + 0.5, y + 0.5);
    if (h && (h === el || el.contains(h))) { t = Math.min(t, y); b = Math.max(b, y + 1); l = Math.min(l, x); rr = Math.max(rr, x + 2); }
  }
  // (an outline of the tap area, for the picture only)
  const o = document.createElement('div'); o.id = 'u11-hit';
  o.style.cssText = `position:fixed;left:${l}px;top:${t}px;width:${rr - l}px;height:${b - t}px;outline:2px dashed #E11D48;pointer-events:none;z-index:99`;
  document.body.appendChild(o);
  return { drawn: { w: Math.round(r.width), h: Math.round(r.height) }, tap: { w: rr - l, h: b - t } };
});
rec.credit = { ...cr, ok: cr.tap.h >= 44 };
await shot('b3-credit');
await page.evaluate(() => document.getElementById('u11-hit')?.remove());

rec.pageErrors = errs;
rec.ok = rec.confetti.every((c) => c.ok) && rec.card.rowsFromFirstFrame && rec.credit.ok && !errs.length;
fs.writeFileSync(join(OUT, `${TAG}-${W}x${H}.json`), JSON.stringify(rec, null, 1));
console.log(JSON.stringify({ build: rec.build, confetti: rec.confetti.map((c) => ({ exit: c.exit, ok: c.ok, atLoss: c.confettiAtLoss })), card: rec.card, ending: rec.ending.text, credit: rec.credit, errors: errs.length, ok: rec.ok }));
await browser.close();
server.close();
