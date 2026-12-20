// Human plan search (P1c): the learned plan by glow mode, picked by how the HUMAN MODEL plays it.
//   SIM3_WORKERS=4 node src/sim3/hplans.js --stage 1 [--glow '{"mult":4}'] [--fr 0.7] [--seeds 100] [--k0 0]
// One line per candidate: win at 25% / 10% slips, median time, gold share of wins (median) at 10%, star-3 share of wins.
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { agg, median } from './agg.js';
import { HUMAN_PLAN } from './human.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const st = Number(opt('stage', 1)), seeds = Number(opt('seeds', 100)), k0 = Number(opt('k0', 0));
const P = { ...STAGES[st] };
if (opt('glow', null)) P.glow = { ...P.glow, ...JSON.parse(opt('glow')) };
if (opt('fr', null)) P.Fr = P.Fr * Number(opt('fr'));
if (opt('P', null)) Object.assign(P, JSON.parse(opt('P')));
const over = { params: P };
export function humanCandidates() {
  const c = [];
  for (const glow of ['ignore', 'idle', 'late', 'follow', 'greedy']) for (const lead of glow === 'ignore' ? [1.7] : [1.1, 1.7]) for (const route of ['s20', 'fever', 's0'])
    for (const def of ['always', 'big']) {
      const p = { ...HUMAN_PLAN, glow, glowLead: lead, defend: def };
      if (route === 'fever') { p.x999 = 'fever'; p.digOrder = [0]; }
      if (route === 's0') { p.digAt = { 0: 0, 2: 0 }; p.digMinF = 0; }
      c.push({ id: `${glow}|lead${lead}|${route}|def:${def}`, glow, P: p });
    }
  return c;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const cand = humanCandidates();
  const cells = [];
  for (const c of cand) for (const sl of [0.25, 0.1]) cells.push({ st, spec: { kind: 'human', opts: { react: 0.35, slip: sl, plan: c.P } }, over, seeds, k0 });
  const res = await runCells(cells);
  const rows = cand.map((c, i) => {
    const a = res[2 * i], b = res[2 * i + 1];
    const w = (rs) => rs.filter((r) => r.win);
    return { id: c.id, w25: agg(a).win, w10: agg(b).win, t25: agg(a).tMed, g10: median(w(b).map((r) => r.goldShare)), g25: median(w(a).map((r) => r.goldShare)), s10: w(b).length ? w(b).filter((r) => r.stars === 3).length / w(b).length : NaN };
  }).sort((x, y) => y.w25 - x.w25);
  console.log(`stage ${st} glow ${JSON.stringify(P.glow)} Fr ${P.Fr}: candidate | win25 win10 tMed25 | gold share of wins (25/10) | star3/wins10`);
  for (const r of rows) console.log(`${r.id.padEnd(30)} ${(100 * r.w25).toFixed(0).padStart(3)} ${(100 * r.w10).toFixed(0).padStart(3)} ${(r.t25 ?? 0).toFixed(0).padStart(4)} | ${(r.g25 ?? 0).toFixed(2)} ${(r.g10 ?? 0).toFixed(2)} | ${Number.isFinite(r.s10) ? (100 * r.s10).toFixed(0) : '-'}`);
  closePool();
}
