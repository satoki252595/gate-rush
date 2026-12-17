// Tuning grid: node src/sim3/grid.js <configs.json> [--stage 1] [--seeds 60] [--pseeds 24] [--only text]
// One line per config: planner, human 0.35, the strongest lazy bots, the ablations, key timings. No script scan (fast).
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { LAZY } from './bots.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const st = Number(opt('stage', 1)), seeds = Number(opt('seeds', 60)), pseeds = Number(opt('pseeds', 24));
const configs = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
const only = opt('only', null);
const pc = (x) => (100 * x).toFixed(0).padStart(3);
const f0 = (x) => (x == null ? '  -' : x.toFixed(0).padStart(3));
console.log(`stage ${st}: plan% tMed x99 x999 pops | hum% tMed lossMin | never-def never-x999F never-x99 | lazy (best two) | biggest-open reactive-rings x20-x99-F`);
for (const cf of configs) {
  if (only && !cf.label.includes(only)) continue;
  const over = { K: cf.K, params: { ...STAGES[st], ...((cf.P && cf.P[st]) || {}) }, mass: cf.mass || 1 };
  const lz = Object.keys(LAZY);
  const cells = [
    { st, spec: { kind: 'planner', opts: {} }, over, seeds: pseeds, k0: 1000 },
    { st, spec: { kind: 'human', opts: { react: 0.35 } }, over, seeds: seeds, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { noDefend: true } } }, over, seeds: pseeds, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { ban: { 2: true }, banPop: true } } }, over, seeds: pseeds, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { ban: { 0: true } } } }, over, seeds: pseeds, k0: 1000 },
    ...lz.map((n) => ({ st, spec: { kind: 'lazy', name: n }, over, seeds, k0: 1000 })),
  ];
  const r = (await runCells(cells)).map(agg);
  const L = r.slice(5).map((a, i) => [lz[i], a.win]);
  const top = [...L].sort((a, b) => b[1] - a[1]).slice(0, 2);
  const g = (n) => L.find((x) => x[0] === n)[1];
  console.log(`${cf.label.padEnd(30)} ${pc(r[0].win)} ${f0(r[0].tMed)} ${f0(r[0].x99)} ${f0(r[0].x999)} ${r[0].pops.toFixed(1)} | ${pc(r[1].win)} ${f0(r[1].tMed)} ${f0(r[1].tLossMin)} | ${pc(r[2].win)} ${pc(r[3].win)} ${pc(r[4].win)} | ${top.map(([n, w]) => n + ' ' + pc(w).trim()).join(', ')} | ${pc(g('biggest-open'))} ${pc(g('reactive-rings'))} ${pc(g('x20-x99-fever-x999'))}`);
}
closePool();
