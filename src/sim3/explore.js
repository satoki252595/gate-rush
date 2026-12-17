// Design exploration: node src/sim3/explore.js --stages 1,3 --seeds 40 [--K json] [--P1 json] [--planner 20] [--human 60] [--mass 1]
// For each stage: the best fixed script (mean win over seeds), the per-seed best script (an oracle that picks the right
// script for each seed: how much there is to gain from reading the seed), the lazy bots, and optionally planner/human.
import { runScan, runCells, closePool } from './pool.js';
import { allScripts } from './scripts.js';
import { LAZY } from './bots.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,2,3').split(',').map(Number);
const seeds = Number(opt('seeds', 40));
const K = opt('K', null) ? JSON.parse(opt('K')) : undefined;
const mass = Number(opt('mass', 1));
const np = Number(opt('planner', 0)), nh = Number(opt('human', 0));
const scripts = allScripts();
const t0 = Date.now();
for (const st of stages) {
  const params = opt('P' + st, null) ? JSON.parse(opt('P' + st)) : undefined;
  const over = { K, params, mass };
  const M = await runScan(st, scripts.map((s) => s.P), seeds, over);
  const wins = M.map((row) => row.filter((x) => x > 0).length / row.length);
  const order = wins.map((w, i) => i).sort((a, b) => wins[b] - wins[a]);
  let oracle = 0;
  for (let k = 0; k < seeds; k++) if (M.some((row) => row[k] > 0)) oracle++;
  const best = order[0];
  const bt = M[best].filter((x) => x > 0);
  const medT = bt.length ? bt.sort((a, b) => a - b)[bt.length >> 1] : NaN;
  console.log(`=== stage ${st}${mass !== 1 ? ' mass x' + mass : ''}: scripts ${scripts.length}, seeds ${seeds}`);
  console.log(`best script ${(100 * wins[best]).toFixed(0)}% (median win t ${medT.toFixed(1)}): ${scripts[best].id}`);
  for (const i of order.slice(1, 6)) console.log(`   next ${(100 * wins[i]).toFixed(0)}%: ${scripts[i].id}`);
  console.log(`per-seed oracle over scripts: ${(100 * oracle / seeds).toFixed(0)}%   scripts >25%: ${wins.filter((w) => w > 0.25).length}   >50%: ${wins.filter((w) => w > 0.5).length}`);
  const cells = Object.keys(LAZY).map((n) => ({ st, spec: { kind: 'lazy', name: n }, over, seeds }));
  if (np) cells.push({ st, spec: { kind: 'planner', opts: {}, label: 'planner' }, over, seeds: np });
  if (nh) { cells.push({ st, spec: { kind: 'human', opts: { react: 0.35 }, label: 'human-0.35' }, over, seeds: nh }); cells.push({ st, spec: { kind: 'human', opts: { react: 0.8 }, label: 'human-0.8' }, over, seeds: nh }); }
  const res = await runCells(cells);
  console.log(cells.map((c, i) => { const a = agg(res[i]); return `${c.spec.label || c.spec.name} ${(100 * a.win).toFixed(0)}%${a.tWinMed ? '/' + a.tWinMed.toFixed(0) + 's' : ''}`; }).join('  '));
}
console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
closePool();
