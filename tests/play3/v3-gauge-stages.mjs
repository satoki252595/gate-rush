// Gate Rush v3 P2e B1: the FEVER gauge with one part at its cap on every stage background (stage 1 noon snow, stage 2
// sunset, stage 3), 375x549: the cannon holds the left gate until its part has stood at the cap 2.5 s.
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
  const r = await p.evaluate(() => {
    window.__dbg.freeze(true);
    let t = 0;
    for (let i = 0; i < 600; i++) {
      window.__dbg.ff(0.1, 'left');
      const g = window.__dbg.lesson().gauge;
      if (g && g.capForS >= 2.5) { t = window.__dbg.state().sim.t; break; }
      if (window.__dbg.state().sim.fever.ready) break;
    }
    return { t, gauge: window.__dbg.lesson().gauge };
  });
  await p.waitForTimeout(600);
  const gr = await p.evaluate(() => document.getElementById('gauge').getBoundingClientRect().toJSON());
  await p.screenshot({ path: `${out}/${tag}-stage${stage}-gauge-cap.png`, clip: { x: 0, y: gr.y - 110, width: 375, height: 549 - (gr.y - 110) } });
  await p.screenshot({ path: `${out}/${tag}-stage${stage}-full.png` });
  console.log(JSON.stringify({ tag, stage, t: r.t, gauge: r.gauge && r.gauge.text, capFor: r.gauge && r.gauge.capForS }));
}
await b.close();
