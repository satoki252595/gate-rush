// P1d probe: front feel + the main required rows for a list of configs (quick seeds).
//   SIM3_WORKERS=4 node src/sim3/ffeel.js <configs.json> [--stages 1,2,3] [--seeds 100] [--pseeds 24] [--only text] [--noplan]
// configs.json: [{ "label", "K": {...all stages}, "P": { "1": {stage overrides incl. K}, ... } }]
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { agg, median } from './agg.js';
import { HUMAN_PLAN, NEWCOMER } from './human.js';
import { frontMetrics } from './frontfeel.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);
const stages = opt('stages', '1,2,3').split(',').map(Number);
const seeds = Number(opt('seeds', 100)), pseeds = Number(opt('pseeds', 24));
const configs = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
const only = opt('only', null);
const pc = (x) => (x == null || !Number.isFinite(x) ? '  -' : (100 * x).toFixed(0).padStart(3));
const f2 = (x) => (x == null || !Number.isFinite(x) ? '   -' : x.toFixed(2).padStart(4));
const f0 = (x) => (x == null || !Number.isFinite(x) ? '  -' : x.toFixed(0).padStart(3));
const LZ = ['nothing', 'hold-x20', 'hold-biggest', 'dig-first', 'sweep-1', 'sweep-2', 'sweep-4', 'biggest-open'];
const star = (rs) => { const w = rs.filter((r) => r.win); return w.length ? w.filter((r) => r.stars === 3).length / w.length : NaN; };
const killsOf = (r) => r.kField + r.kStream + r.kFever + r.kStomp;
const defeated = (r) => { const k = killsOf(r), total = r.redLeft + k; return total > 0 ? k / total : 0; };
console.log('cfg | plan%/t | h25%/t >95 h10% ign25 star10 | newc% def%L | lazy | nd | below belowEnd afterX99 after10 atEnd stillP90 | slideP10 lossMin');
for (const cf of configs) {
  if (only && !cf.label.includes(only)) continue;
  for (const st of stages) {
    const base = STAGES[st];
    const ps = (cf.P && cf.P[st]) || {};
    const P = { ...base, ...ps, K: { ...(base.K || {}), ...((ps && ps.K) || {}) } };
    if (cf.fr) P.Fr = base.Fr * (Array.isArray(cf.fr) ? cf.fr[st - 1] : cf.fr);
    const over = { params: P, K: cf.K };
    const ign = { ...HUMAN_PLAN, glow: 'ignore' };
    const cells = [
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25 } }, over, seeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.1 } }, over, seeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25, plan: ign } }, over, seeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { ...NEWCOMER } }, over, seeds, k0: 1000 },
      ...LZ.map((n) => ({ st, spec: { kind: 'lazy', name: n }, over, seeds: Math.min(seeds, 60), k0: 1000 })),
    ];
    if (!has('noplan')) cells.push({ st, spec: { kind: 'planner', opts: {} }, over, seeds: pseeds, k0: 1000 }, { st, spec: { kind: 'planner', opts: { restrict: { noDefend: true } } }, over, seeds: pseeds, k0: 1000 });
    const raw = await runCells(cells);
    const r = raw.map(agg);
    const [h25, h10, i25, nc] = r;
    const lz = r.slice(4, 4 + LZ.length).map((a, i) => [LZ[i], a.win]).sort((a, b) => b[1] - a[1])[0];
    let pl = '  -/  -', nd = '  -';
    if (!has('noplan')) { const a = r[4 + LZ.length]; pl = `${pc(a.win)}/${f0(a.tMed)}`; nd = pc(r[5 + LZ.length].win); }
    const o95 = raw[0].filter((x) => x.time > 95).length / raw[0].length;
    const ovr = (cf.K && cf.K.OVERRUN) || (P.K && P.K.OVERRUN) || 0.3;
    const m = frontMetrics([...raw[0], ...raw[1]], ovr);
    const ml = frontMetrics([...raw[0], ...raw[3]], ovr);
    const ncDef = median(raw[3].filter((x) => !x.win).map(defeated));
    let lossMin = Infinity; for (const a of r) if (a.tLossMin != null) lossMin = Math.min(lossMin, a.tLossMin);
    console.log(`S${st} ${cf.label.padEnd(22)} ${pl} | ${pc(h25.win)}/${f0(h25.tMed)} ${pc(o95)} ${pc(h10.win)} ${pc(i25.win)} ${pc(star(raw[1]))} | ${pc(nc.win)} ${pc(ncDef)} | ${lz[0]} ${pc(lz[1]).trim()} | ${nd} | ${pc(m.below)} ${pc(m.belowEnd)} ${f2(m.afterX99)} ${f2(m.after10)} ${f2(m.atEnd)} ${f2(m.stillP90)} | ${f2(ml.slideP10)} ${lossMin.toFixed(0)}`);
  }
}
closePool();
