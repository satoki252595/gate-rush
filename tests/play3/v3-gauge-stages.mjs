// Gate Rush v3 P2e B1: the FEVER gauge with one part at its cap on every stage background (stage 1 noon snow, stage 2
// sunset, stage 3), 375x549.
// node tests/play3/v3-gauge-stages.mjs <outdir> <tag> [browser]   (URL env)
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
const out = process.argv[2] || '.scratch/gauge-stages';
const tag = process.argv[3] || 'now';
const br = process.argv[4] || 'chromium';
const url = process.env.URL || 'http://127.0.0.1:5192/v3.html';
fs.mkdirSync(out, { recursive: true });
const b = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await (await b.newContext({ viewport: { width: 375, height: 549 }, deviceScaleFactor: 2 })).newPage();
await p.goto(url); await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
for (const stage of [1, 2, 3]) {
  await p.evaluate((st) => window.__dbg.startStage(st, 3300 + st, false), stage);
  // the centre gate's part set at its cap (every stage opens the centre gate; stage 2's swing would otherwise feed both
  // types), then the thumb holds the centre for 2.6 s: the capped look, the blink and the text, the same on every stage
  const r = await p.evaluate(() => {
    window.__dbg.freeze(true);
    window.__dbg.ff(1, 'hold');
    const s = window.__dbg.game.ses.s;
    const cap = Math.round(s.K.FEVER_GATE_CAP * s.FILL);
    s.mg[0] = s.mg[1] = s.mg[2] = 0; s.mg[s.type[1]] = cap;
    window.__dbg.ff(2.6, 'hold');
    return { t: s.t, gauge: window.__dbg.lesson().gauge };
  });
  await p.waitForTimeout(600);
  const gr = await p.evaluate(() => document.getElementById('gauge').getBoundingClientRect().toJSON());
  await p.screenshot({ path: `${out}/${tag}-stage${stage}-gauge-cap.png`, clip: { x: 0, y: gr.y - 110, width: 375, height: 549 - (gr.y - 110) } });
  await p.screenshot({ path: `${out}/${tag}-stage${stage}-full.png` });
  console.log(JSON.stringify({ tag, stage, t: r.t, gauge: r.gauge && r.gauge.text, capFor: r.gauge && r.gauge.capForS }));
}
await b.close();
