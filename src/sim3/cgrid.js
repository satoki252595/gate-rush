// P1c tuning grid: one line per config and stage with the required rows (quick seeds).
//   SIM3_WORKERS=4 node src/sim3/cgrid.js <configs.json> [--stages 1,2,3] [--seeds 100] [--pseeds 30] [--only text] [--noplan]
// configs.json: [{ "label", "P": { "1": {stage overrides}, ... }, "K": {...}, "glow": {glow overrides for every stage}, "fr": [m1,m2,m3] }]
// Rows: planner; human 25% / 10% slips (HUMAN_PLAN, glow follow); the same plan ignoring the glow (25% and 10%);
// single ideas (lazy bots + planner never-defend, never-x99); gold-rush star share of the human's wins at 10% slips.
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { agg } from './agg.js';
import { HUMAN_PLAN } from './human.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);
const stages = opt('stages', '1,2,3').split(',').map(Number);
const seeds = Number(opt('seeds', 100)), pseeds = Number(opt('pseeds', 30));
const configs = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
const only = opt('only', null);
const pc = (x) => (x == null || !Number.isFinite(x) ? '  -' : (100 * x).toFixed(0).padStart(3));
const f0 = (x) => (x == null || !Number.isFinite(x) ? '  -' : x.toFixed(0).padStart(3));
const LZ = ['nothing', 'hold-x20', 'hold-biggest', 'dig-first', 'sweep-1', 'sweep-2', 'sweep-4', 'biggest-open'];
const star = (rs) => { const w = rs.filter((r) => r.win); return w.length ? w.filter((r) => r.stars === 3).length / w.length : NaN; };
console.log('stage config: plan%/tMed | h25%/tMed/>95% h10%/tMed star10 | ign25 ign10 star(ign10) | lazy max | nd n99 | lossMin');
for (const cf of configs) {
  if (only && !cf.label.includes(only)) continue;
  for (const st of stages) {
    const base = STAGES[st];
    const P = { ...base, ...((cf.P && cf.P[st]) || {}) };
    if (cf.glow) P.glow = { ...base.glow, ...cf.glow };
    if (cf.fr) P.Fr = base.Fr * cf.fr[st - 1];
    if (cf.goldStar) P.goldStar = cf.goldStar;
    const over = { params: P, K: cf.K };
    const ign = { ...HUMAN_PLAN, glow: 'ignore' };
    const cells = [
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25 } }, over, seeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.1 } }, over, seeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25, plan: ign } }, over, seeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.1, plan: ign } }, over, seeds, k0: 1000 },
      ...LZ.map((n) => ({ st, spec: { kind: 'lazy', name: n }, over, seeds: Math.min(seeds, 60), k0: 1000 })),
    ];
    if (!has('noplan')) cells.push(
      { st, spec: { kind: 'planner', opts: {} }, over, seeds: pseeds, k0: 1000 },
      { st, spec: { kind: 'planner', opts: { restrict: { noDefend: true } } }, over, seeds: pseeds, k0: 1000 },
      { st, spec: { kind: 'planner', opts: { restrict: { ban: { 0: true } } } }, over, seeds: pseeds, k0: 1000 },
    );
    const raw = await runCells(cells);
    const r = raw.map(agg);
    const [h25, h10, i25, i10] = r;
    const lz = r.slice(4, 4 + LZ.length).map((a, i) => [LZ[i], a.win]).sort((a, b) => b[1] - a[1])[0];
    let pl = '  -/  -', nd = '  -', n99 = '  -';
    if (!has('noplan')) { const a = r[4 + LZ.length]; pl = `${pc(a.win)}/${f0(a.tMed)}`; nd = pc(r[5 + LZ.length].win); n99 = pc(r[6 + LZ.length].win); }
    const over95 = raw[0].filter((x) => x.time > 95).length / raw[0].length;
    let lossMin = Infinity; for (const a of r) if (a.tLossMin != null) lossMin = Math.min(lossMin, a.tLossMin);
    console.log(`S${st} ${cf.label.padEnd(24)} ${pl} | ${pc(h25.win)}/${f0(h25.tMed)}/${pc(over95)} ${pc(h10.win)}/${f0(h10.tMed)} ${pc(star(raw[1]))} | ${pc(i25.win)} ${pc(i10.win)} ${pc(star(raw[3]))} | ${lz[0]} ${pc(lz[1]).trim()} | ${nd} ${n99} | ${lossMin.toFixed(0)}`);
  }
}
closePool();
