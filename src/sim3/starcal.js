// Gold-rush star calibration: gold share (landed bodies that were gold) of the wins of the glow-reading human plan and
// of glow-ignoring plans, at 10% and 25% slips. Prints quantiles and the share of wins at or above candidate thresholds.
//   SIM3_WORKERS=4 node src/sim3/starcal.js [--config file] [--stages 1,2,3] [--seeds 200]
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { quant } from './agg.js';
import { HUMAN_PLAN } from './human.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,2,3').split(',').map(Number), seeds = Number(opt('seeds', 200));
const cfg = opt('config', null) ? JSON.parse(fs.readFileSync(opt('config'), 'utf8')) : {};
const TH = [0.26, 0.27, 0.28, 0.29, 0.3, 0.31, 0.32, 0.33];
for (const st of stages) {
  const P = { ...STAGES[st], ...((cfg.P && cfg.P[st]) || {}) };
  const over = { params: P };
  const ign = { ...HUMAN_PLAN, glow: 'ignore' };
  const rows = [['read 10%', HUMAN_PLAN, 0.1], ['read 25%', HUMAN_PLAN, 0.25], ['ignore 10%', ign, 0.1], ['ignore 25%', ign, 0.25]];
  const res = await runCells(rows.map(([, plan, sl]) => ({ st, spec: { kind: 'human', opts: { react: 0.35, slip: sl, plan } }, over, seeds, k0: 0 })));
  console.log(`--- stage ${st}: win, gold share of wins p25/p50/p75/p90, share of wins >= ${TH.join(' / ')}`);
  rows.forEach(([n], i) => {
    const w = res[i].filter((r) => r.win).map((r) => r.goldShare);
    const at = TH.map((t) => (w.length ? (100 * w.filter((g) => g >= t).length / w.length).toFixed(0) : '-'));
    console.log(`${n.padEnd(11)} win ${(100 * w.length / res[i].length).toFixed(0).padStart(3)}% | ${[0.25, 0.5, 0.75, 0.9].map((q) => (quant(w, q) ?? 0).toFixed(3)).join(' ')} | ${at.join(' / ')}`);
  });
}
closePool();
