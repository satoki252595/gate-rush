// Ad-hoc probe: node src/sim3/probe.js [stage] [seeds] [bot,bot] [--trace bot] [--K json] [--P json] [--mass m]
import { play } from './run.js';
import { LAZY } from './bots.js';
import { brain } from './brain.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const stages = (pos[0] || '1,2,3').split(',').map(Number);
const seeds = Number(pos[1] || 50);
const K = opt('K', null) ? JSON.parse(opt('K')) : undefined;
const params = opt('P', null) ? JSON.parse(opt('P')) : undefined;
const mass = Number(opt('mass', 1));
const BOTS = { ...LAZY, brain: () => brain({}, 'brain-default') };
const names = pos[2] ? pos[2].split(',') : Object.keys(BOTS);
const f1 = (v) => (v == null || !Number.isFinite(v) ? '   -' : v.toFixed(1).padStart(5));
for (const st of stages) {
  console.log(`--- stage ${st}`);
  console.log('bot'.padEnd(20) + ' win%  Tall  Twin  minT    A_end  gate%  x20  x99 x999 seiz pops');
  for (const bn of names) {
    const t0 = Date.now();
    const rs = [];
    for (let k = 0; k < seeds; k++) rs.push(play(st, BOTS[bn], k, { K, params, mass }));
    const w = rs.filter((r) => r.win);
    const mean = (a, f) => (a.length ? a.reduce((x, y) => x + f(y), 0) / a.length : NaN);
    const med = (a) => { const b = a.filter((x) => x != null).sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
    console.log(bn.padEnd(20) + f1(100 * w.length / rs.length) + f1(mean(rs, (r) => r.time)) + f1(mean(w, (r) => r.time)) + f1(Math.min(...rs.map((r) => r.time))) +
      String(Math.round(mean(rs, (r) => r.A))).padStart(9) + f1(100 * mean(rs, (r) => r.gateShare)) +
      f1(med(rs.map((r) => r.first.x20))) + f1(med(rs.map((r) => r.first.x99))) + f1(med(rs.map((r) => r.first.x999))) + f1(mean(rs, (r) => r.seized)) + f1(mean(rs, (r) => r.pops)) +
      `  ${Date.now() - t0}ms`);
  }
}
if (opt('trace', null)) {
  const tr = { every: 90, out: [] };
  const r = play(stages[0], BOTS[opt('trace')], 0, { K, params, mass }, tr);
  for (const x of tr.out) console.log(JSON.stringify(x));
  console.log(JSON.stringify(r));
}
