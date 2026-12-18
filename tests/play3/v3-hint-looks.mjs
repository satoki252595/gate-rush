// P2f A1: the hold hint "タッチで スタート" over the snow of every stage look (the practice is drawn like stage 1),
// 375x549, at the small and the large end of its breathing; its computed opacity must stay 1.
// node tests/play3/v3-hint-looks.mjs <outdir> [browser]   (URL env)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
const out = process.argv[2] || '.scratch/hint';
const br = process.argv[3] || 'chromium';
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
fs.mkdirSync(out, { recursive: true });
const b = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await (await b.newContext({ viewport: { width: 375, height: 549 }, deviceScaleFactor: 2 })).newPage();
await p.goto(url); await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
const res = [];
for (const stage of [0, 1, 2, 3]) {
  await p.evaluate((st) => window.__dbg.startStage(st, 4400 + st, true), stage);
  const ops = [];
  for (let k = 0; k < 8; k++) { ops.push(await p.evaluate(() => +getComputedStyle(document.getElementById('hint')).opacity)); await p.waitForTimeout(200); }
  const r = await p.evaluate(() => document.getElementById('hint').getBoundingClientRect().toJSON());
  await p.screenshot({ path: `${out}/${br}-375-hint-stage${stage}.png`, clip: { x: 0, y: Math.max(0, r.y - 150), width: 375, height: Math.min(549, r.bottom + 70) - Math.max(0, r.y - 150) } });
  res.push({ stage, minOpacity: Math.min(...ops), box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] });
}
console.log(JSON.stringify(res));
await b.close();
