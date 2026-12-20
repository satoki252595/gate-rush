// Rescale check (P1c decision 2): the same rows at K.SCALE 1 (6 bodies/s) and 3 (18 bodies/s), same seeds.
//   SIM3_WORKERS=4 node src/sim3/rescale.js [--stages 1,2,3] [--seeds 300] [--pseeds 100] [--fr 1] [--config file] [--out file]
// Prints win rate, median time and the two-proportion z per row; |z| < 2 = within sampling noise.
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,2,3').split(',').map(Number);
const seeds = Number(opt('seeds', 300)), pseeds = Number(opt('pseeds', 100)), fr = Number(opt('fr', 1));
const cfg = opt('config', null) ? JSON.parse(fs.readFileSync(opt('config'), 'utf8')) : {};
const lines = []; const log = (s) => { lines.push(s); console.log(s); };
const rows = [
  ['planner', { kind: 'planner', opts: {} }, pseeds],
  ['human 25% slips', { kind: 'human', opts: { react: 0.35, slip: 0.25 } }, seeds],
  ['human 10% slips', { kind: 'human', opts: { react: 0.35, slip: 0.1 } }, seeds],
  ['glow-chaser', { kind: 'lazy', name: 'glow-chaser' }, seeds],
  ['biggest-open', { kind: 'lazy', name: 'biggest-open' }, seeds],
];
log(`rescale check, Fr x${fr}, seeds ${seeds} (planner ${pseeds}), fresh seeds 1000..`);
for (const st of stages) {
  const P = { ...STAGES[st], ...((cfg.P && cfg.P[st]) || {}) };
  const cells = [];
  for (const sc of [1, 3]) for (const [, spec, n] of rows) cells.push({ st, spec, over: { params: P, K: { SCALE: sc }, fr }, seeds: n, k0: 1000 });
  const res = (await runCells(cells)).map(agg);
  log(`--- stage ${st}`);
  rows.forEach(([name, , n], i) => {
    const a = res[i], b = res[rows.length + i];
    const p = (a.win + b.win) / 2, se = Math.sqrt(Math.max(1e-9, 2 * p * (1 - p) / n));
    const z = (b.win - a.win) / se;
    log(`${name.padEnd(18)} SCALE 1: ${(100 * a.win).toFixed(0).padStart(3)}% t ${(a.tMed ?? 0).toFixed(1).padStart(5)}s | SCALE 3: ${(100 * b.win).toFixed(0).padStart(3)}% t ${(b.tMed ?? 0).toFixed(1).padStart(5)}s | z ${z.toFixed(2).padStart(5)} ${Math.abs(z) < 2 ? 'ok' : 'DIFF'}`);
  });
}
if (opt('out', null)) fs.writeFileSync(opt('out'), lines.join('\n') + '\n');
closePool();
