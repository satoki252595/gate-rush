// Seeded random search over one stage's data against the DIRECTION 6.2 rows (penalty in win-rate points / seconds).
// node src/sim3/autotune.js --stage 3 --n 40 [--seed 1] [--K '{...}'] [--base '{...stage fields...}'] [--space '{...}']
// Prints every candidate with its penalty and the rows that cost it; the best few at the end. Lazy rows that a
// perfect-execution ring reader passes (reactive-rings, the repaired FEVER line) are reported but weighted low:
// they cannot be separated from the human model by tuning (see REPORT.md).
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { LAZY } from './bots.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const st = Number(opt('stage', 3)), n = Number(opt('n', 40));
const K = JSON.parse(opt('K', '{}'));
const base = JSON.parse(opt('base', '{}'));
let seed = Number(opt('seed', 1));
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const U = (a, b) => a + (b - a) * rnd();
const I = (a, b) => Math.round(U(a, b));
const SPACE = JSON.parse(opt('space', 'null')) || {
  R0: [4000, 9000], rho: [4, 10], Fr: [170, 235], guard: st === 3 ? [500, 2500] : [0, 0], arm: st === 3 ? [10000, 30000] : [0, 0],
  p0: [30, 50], p2: [120, 200], ev: [8, 14], sq: [16, 34],
};
const lz = Object.keys(LAZY);
const cap = st === 1 ? 25 : 15;
const hum = { 1: [75, 100], 2: [65, 100], 3: [55, 70] }[st];
const plT = st === 3 ? 85 : 90;
const out = [];
for (let i = 0; i < n; i++) {
  const g = {};
  for (const [k, [a, b]] of Object.entries(SPACE)) g[k] = ['rho'].includes(k) ? +U(a, b).toFixed(1) : I(a, b);
  const P = { ...STAGES[st], ...base, R0: g.R0, rho: g.rho, Fr: g.Fr, guard: g.guard, arm: g.arm, plug: [g.p0, 0, g.p2],
    sortie: { ...STAGES[st].sortie, ...(base.sortie || {}), every: [g.ev, g.ev + 4], squad: [g.sq, g.sq + 16] } };
  const over = { K, params: P };
  const cells = [
    { st, spec: { kind: 'planner', opts: {} }, over, seeds: 20, k0: 1000 },
    { st, spec: { kind: 'human', opts: { react: 0.35 } }, over, seeds: 60, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { noDefend: true } } }, over, seeds: 20, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { ban: { 2: true }, banPop: true } } }, over, seeds: 20, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { ban: { 0: true } } } }, over, seeds: 20, k0: 1000 },
    ...lz.map((nm) => ({ st, spec: { kind: 'lazy', name: nm }, over, seeds: 40, k0: 1000 })),
  ];
  const r = (await runCells(cells)).map(agg);
  const [pl, hu, nd, nx, n99] = r;
  const L = Object.fromEntries(lz.map((nm, j) => [nm, r[5 + j]]));
  const pen = [];
  const P_ = (name, v) => { if (v > 0) pen.push([name, v]); };
  P_('planner', plT - 100 * pl.win);
  P_('human<', hum[0] - 100 * hu.win); P_('human>', 100 * hu.win - hum[1]);
  P_('gap', 100 * (pl.win - hu.win) - 35);
  for (const nm of lz) if (!['reactive-rings', 'x20-x99-fever-x999'].includes(nm)) P_(nm, 100 * L[nm].win - cap);
  for (const nm of ['reactive-rings', 'x20-x99-fever-x999']) P_(nm + '(w.2)', 0.2 * (100 * L[nm].win - cap));
  if (st === 3) { P_('never-def', 100 * nd.win - 20); P_('never-x999F', 100 * nx.win - 20); }
  if (st === 1) P_('never-x99', 100 * n99.win - 25);
  P_('plan t<60', 60 - pl.tMed); P_('plan t>75', pl.tMed - 75);
  P_('hum t<65', 65 - hu.tMed); P_('hum t>90', hu.tMed - 90);
  P_('hum >90s', 100 * hu.over90 / hu.n);
  let minLoss = Infinity; for (const a of r) if (a.tLossMin != null) minLoss = Math.min(minLoss, a.tLossMin);
  P_('loss<20', 5 * (20 - minLoss));
  const tot = pen.reduce((a, [, v]) => a + v, 0);
  out.push({ tot, g, pen });
  console.log(`${String(i).padStart(3)} pen ${tot.toFixed(0).padStart(4)} ${JSON.stringify(g)} | plan ${(100 * pl.win).toFixed(0)}%/${pl.tMed.toFixed(0)}s hum ${(100 * hu.win).toFixed(0)}%/${hu.tMed.toFixed(0)}s nd ${(100 * nd.win).toFixed(0)} nx ${(100 * nx.win).toFixed(0)} | ${pen.map(([k, v]) => k + ' ' + v.toFixed(0)).join(', ')}`);
}
out.sort((a, b) => a.tot - b.tot);
console.log('--- best');
for (const o of out.slice(0, 5)) console.log(`pen ${o.tot.toFixed(0)} ${JSON.stringify(o.g)} | ${o.pen.map(([k, v]) => k + ' ' + v.toFixed(0)).join(', ')}`);
closePool();
