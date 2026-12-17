// P1d seeded random search over the front / field model against one stage's lines (front feel + required rows).
//   SIM3_WORKERS=4 node src/sim3/fsearch.js --stage 1 --n 40 [--seed 1] [--seeds 80] [--space '{...}'] [--fixK '{...}'] [--newcomer]
// space: { name: [lo, hi] } over K constants (F0, FRONT_UP, FRONT_DOWN, FRONT_KILL, RED_RAMP, CASTLE_EASE, ...) and the
// stage multipliers frm (red frontage) and r0m (red mass). Prints every candidate with its penalty, then the best five.
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { agg, median } from './agg.js';
import { HUMAN_PLAN, NEWCOMER } from './human.js';
import { frontMetrics } from './frontfeel.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const st = Number(opt('stage', 1)), n = Number(opt('n', 40)), seeds = Number(opt('seeds', 80));
const withNew = argv.includes('--newcomer') || st === 1;
let seed = Number(opt('seed', 1));
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const SPACE = JSON.parse(opt('space', 'null')) || { F0: [0.5, 0.65], FRONT_UP: [0, 0.03], FRONT_DOWN: [0.012, 0.04], FRONT_KILL: [0.2, 0.5], RED_RAMP: [0, 25], frm: [0.8, 1.6], r0m: [0.4, 1.0] };
const FIXK = JSON.parse(opt('fixK', '{}'));
const REQ = { 1: { h25: 60, h10: 85, single: 25 }, 2: { h25: 55, h10: 75, single: 15 }, 3: { h25: 50, h10: 65, single: 15 } }[st];
const LZ = ['nothing', 'hold-x20', 'hold-biggest', 'dig-first', 'sweep-1', 'sweep-2', 'sweep-4', 'biggest-open'];
const killsOf = (r) => r.kField + r.kStream + r.kFever + r.kStomp;
const defeated = (r) => { const k = killsOf(r), total = r.redLeft + k; return total > 0 ? k / total : 0; };
const out = [];
for (let i = 0; i < n; i++) {
  const g = {};
  for (const [k, [a, b]] of Object.entries(SPACE)) g[k] = +(a + (b - a) * rnd()).toFixed(k === 'RED_RAMP' ? 0 : 4);
  const base = STAGES[st];
  const K = { ...FIXK };
  for (const k of Object.keys(g)) if (!['frm', 'r0m', 'sq0', 'sf0'].includes(k)) K[k] = g[k];
  const P = { ...base, Fr: base.Fr * (g.frm ?? 1), R0: Math.round(base.R0 * (g.r0m ?? 1)) };
  if (g.sq0 != null) P.sortie = { ...base.sortie, first: [Math.round(g.sf0), Math.round(g.sf0) + 3], squad: [Math.round(g.sq0), Math.round(g.sq0) + 16] };
  const over = { params: P, K };
  const cells = [
    { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25 } }, over, seeds, k0: 1000 },
    { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.1 } }, over, seeds, k0: 1000 },
    { st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25, plan: { ...HUMAN_PLAN, glow: 'ignore' } } }, over, seeds, k0: 1000 },
    ...(withNew ? [{ st, spec: { kind: 'human', opts: { ...NEWCOMER } }, over, seeds, k0: 1000 }] : []),
    ...LZ.map((nm) => ({ st, spec: { kind: 'lazy', name: nm }, over, seeds: 40, k0: 1000 })),
    { st, spec: { kind: 'planner', opts: {} }, over, seeds: 12, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { restrict: { noDefend: true } } }, over, seeds: Number(opt('ndseeds', 12)), k0: 1000 },
  ];
  const raw = await runCells(cells);
  const a = raw.map(agg);
  const [h25, h10, ign] = a;
  const nc = withNew ? a[3] : null, ncRaw = withNew ? raw[3] : [];
  const off = withNew ? 4 : 3;
  const lz = Math.max(...a.slice(off, off + LZ.length).map((x) => x.win));
  const pl = a[off + LZ.length], nd = a[off + LZ.length + 1];
  const m = frontMetrics([...raw[0], ...raw[1]], K.OVERRUN ?? 0.3);
  const ml = frontMetrics([...raw[0], ...ncRaw], K.OVERRUN ?? 0.3);
  const ncDef = median(ncRaw.filter((r) => !r.win).map(defeated));
  const o95 = raw[0].filter((r) => r.time > 95).length / raw[0].length;
  const pen = [];
  const P_ = (k, v) => { if (v > 0) pen.push([k, v]); };
  const W1 = Number(opt('wreq', 2)), WN = Number(opt('wnew', 0.5));
  P_('h25', W1 * (REQ.h25 - 100 * h25.win)); P_('h10', W1 * (REQ.h10 - 100 * h10.win)); P_('gap', W1 * (25 - 100 * (h25.win - ign.win)));
  P_('single', W1 * (100 * Math.max(lz, nd.win) - REQ.single)); P_('planner', W1 * (90 - 100 * pl.win));
  if (withNew) { P_('newc<', WN * (40 - 100 * nc.win)); P_('newc>', WN * (100 * nc.win - 60)); P_('newcDef', WN * 0.5 * (35 - 100 * (ncDef ?? 0))); }
  P_('below', 100 * m.below - 10); P_('belowEnd', 50 * m.belowEnd); P_('afterX99', 100 * (0.45 - m.afterX99)); P_('after10', 100 * (0.6 - m.after10));
  P_('atEnd', 100 * (0.85 - m.atEnd)); P_('still', 3 * (m.stillP90 - 8)); P_('slide', 3 * (8 - (ml.slideP10 ?? 99))); P_('lossMin', 5 * (25 - (ml.lossMin ?? 99)));
  P_('hT<', 60 - h25.tMed); P_('hT>', h25.tMed - 90); P_('o95', 100 * o95 - 5); P_('pT<', 55 - pl.tMed); P_('pT>', pl.tMed - 75);
  const tot = pen.reduce((s, [, v]) => s + v, 0);
  out.push({ tot, g, pen });
  console.log(`${String(i).padStart(3)} pen ${tot.toFixed(0).padStart(4)} ${JSON.stringify(g)} | h ${(100 * h25.win).toFixed(0)}/${(100 * h10.win).toFixed(0)} ign ${(100 * ign.win).toFixed(0)}${withNew ? ` new ${(100 * nc.win).toFixed(0)} def ${(100 * (ncDef ?? 0)).toFixed(0)}` : ''} lazy ${(100 * lz).toFixed(0)} nd ${(100 * nd.win).toFixed(0)} pl ${(100 * pl.win).toFixed(0)}/${(pl.tMed ?? 0).toFixed(0)} hT ${(h25.tMed ?? 0).toFixed(0)} | below ${(100 * m.below).toFixed(0)} x99 ${m.afterX99?.toFixed(2)} a10 ${m.after10?.toFixed(2)} end ${m.atEnd?.toFixed(2)} still ${m.stillP90?.toFixed(1)} slide ${ml.slideP10?.toFixed(1)} | ${pen.map(([k, v]) => k + ' ' + v.toFixed(0)).join(', ')}`);
}
out.sort((a, b) => a.tot - b.tot);
console.log('--- best');
for (const o of out.slice(0, 5)) console.log(`pen ${o.tot.toFixed(0)} ${JSON.stringify(o.g)} | ${o.pen.map(([k, v]) => k + ' ' + v.toFixed(0)).join(', ')}`);
closePool();
