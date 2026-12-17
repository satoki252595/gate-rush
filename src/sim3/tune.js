// Tuning view: node src/sim3/tune.js --stages 1,3 --seeds 60 --pseeds 30 [--K '{...}'] [--P1 '{...}'] [--mass 1.1] [--bots lazy,planner,human,abl]
// Prints one compact table per stage. Overrides are applied on top of stages.js / sim.js K0.
import { runCells, closePool } from './pool.js';
import { LAZY } from './bots.js';
import { agg, HEAD, line } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,2,3').split(',').map(Number);
const seeds = Number(opt('seeds', 60)), pseeds = Number(opt('pseeds', 30));
const K = opt('K', null) ? JSON.parse(opt('K')) : undefined;
const mass = Number(opt('mass', 1));
const groups = opt('bots', 'lazy,planner,human').split(',');

const specs = [];
if (groups.includes('lazy')) for (const n of Object.keys(LAZY)) specs.push({ kind: 'lazy', name: n });
if (groups.includes('planner')) specs.push({ kind: 'planner', opts: {}, label: 'planner' });
if (groups.includes('abl')) {
  specs.push({ kind: 'planner', opts: { restrict: { ban: { 0: true } } }, label: 'planner-never-x99' });
  specs.push({ kind: 'planner', opts: { restrict: { ban: { 2: true }, banPop: true } }, label: 'planner-no-x999-no-fever' });
  specs.push({ kind: 'planner', opts: { restrict: { noDefend: true } }, label: 'planner-never-defend' });
}
if (groups.includes('oracle')) specs.push({ kind: 'planner', opts: { oracle: true }, label: 'planner-oracle' });
if (groups.includes('human')) { specs.push({ kind: 'human', opts: { react: 0.35 }, label: 'human-0.35' }); specs.push({ kind: 'human', opts: { react: 0.8 }, label: 'human-0.8' }); }

const cells = [];
for (const st of stages) {
  const P = opt('P' + st, null) ? JSON.parse(opt('P' + st)) : undefined;
  for (const sp of specs) cells.push({ st, spec: sp, over: { K, params: P, mass }, seeds: sp.kind === 'planner' ? pseeds : seeds });
}
const t0 = Date.now();
const res = await runCells(cells);
let i = 0;
for (const st of stages) {
  console.log(`--- stage ${st}` + (mass !== 1 ? ` mass x${mass}` : ''));
  console.log(HEAD);
  for (const sp of specs) console.log(line(sp.label || sp.name, agg(res[i++])));
}
console.log(`(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
closePool();
