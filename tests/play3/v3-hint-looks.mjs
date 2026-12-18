// P2f A1: the hold hint "タッチで スタート" over the snow of every stage look (the practice is drawn like stage 1),
// 375x549, at the small and the large end of its breathing; its computed opacity must stay 1.
// P2g B2: [size] too; the tapping hand (its lowest point over a full tap) must stay clear of the FEVER gauge.
// node tests/play3/v3-hint-looks.mjs <outdir> [browser] [size=375x549]   (URL env)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
const out = process.argv[2] || '.scratch/hint';
const br = process.argv[3] || 'chromium';
const [W, H] = (process.argv[4] || '375x549').split('x').map(Number);
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
fs.mkdirSync(out, { recursive: true });
const b = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
await p.goto(url); await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
const res = [];
for (const stage of [0, 1, 2, 3]) {
  await p.evaluate((st) => window.__dbg.startStage(st, 4400 + st, true), stage);
  const ops = [];
  let handLow = 0;
  for (let k = 0; k < 16; k++) { const o = await p.evaluate(() => ({ op: +getComputedStyle(document.getElementById('hint')).opacity, hand: document.querySelector('#hint svg').getBoundingClientRect().bottom })); ops.push(o.op); handLow = Math.max(handLow, o.hand); await p.waitForTimeout(100); }
  const gaugeTop = await p.evaluate(() => document.getElementById('gauge').getBoundingClientRect().top);
  const r = await p.evaluate(() => document.getElementById('hint').getBoundingClientRect().toJSON());
  await p.screenshot({ path: `${out}/${br}-${W}x${H}-hint-stage${stage}.png`, clip: { x: 0, y: Math.max(0, r.y - 150), width: W, height: Math.min(H, r.bottom + 70) - Math.max(0, r.y - 150) } });
  res.push({ stage, minOpacity: Math.min(...ops), box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], handLowest: Math.round(handLow), gaugeTop: Math.round(gaugeTop), handClear: handLow <= gaugeTop - 1 });
}
console.log(JSON.stringify(res));
await b.close();
