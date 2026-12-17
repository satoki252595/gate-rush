// Design probe on a list of configs: node src/sim3/pgap.js <configs.json> [--stages 1,3] [--seeds 40] [--pseeds 30] [--only text] [--NS 2]
// Per stage: best reflex script (the full grammar), best open-loop schedule, the strongest lazy bot, the planner (seeded
// with the top reflex scripts as base plans), the human model (0.35 s). Scripts are picked on seeds 0..seeds-1 and the
// picked script, planner and human are then played on fresh seeds 1000.. (so the "best" is not a lucky pick).
import fs from 'node:fs';
import { runScan, runCells, closePool } from './pool.js';
import { allScripts, allSchedules } from './scripts.js';
import { STAGES } from './stages.js';
import { LAZY } from './bots.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,3').split(',').map(Number);
const seeds = Number(opt('seeds', 40)), pseeds = Number(opt('pseeds', 30)), NS = Number(opt('NS', 0));
const configs = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
const scripts = allScripts();
const scheds = allSchedules();
const only = opt('only', null);
const pc = (x) => (100 * x).toFixed(0) + '%';
for (const cf of configs) {
  if (only && !cf.label.includes(only)) continue;
  console.log(`== ${cf.label}`);
  for (const st of stages) {
    const over = { K: cf.K, params: cf.P && cf.P[st] ? { ...STAGES[st], ...cf.P[st] } : undefined, mass: cf.mass || 1 };
    const M = await runScan(st, scripts.map((s) => s.P), seeds, over);
    const wins = M.map((row) => row.filter((x) => x > 0).length / seeds);
    const order = wins.map((w, i) => i).sort((a, b) => wins[b] - wins[a]);
    const MS = await runScan(st, scheds.map((s) => ({ sched: s.G })), seeds, over);
    const sw = MS.map((row) => row.filter((x) => x > 0).length / seeds);
    let bs = 0; for (let i = 1; i < sw.length; i++) if (sw[i] > sw[bs]) bs = i;
    const base = order.slice(0, 3).map((i) => scripts[i].P);
    const cells = [
      { st, spec: { kind: 'planner', opts: { base, samples: NS } }, over, seeds: pseeds, k0: 1000 },
      { st, spec: { kind: 'brain', P: base[0] }, over, seeds: pseeds, k0: 1000 },
      { st, spec: { kind: 'sched', G: scheds[bs].G }, over, seeds: pseeds, k0: 1000 },
      { st, spec: { kind: 'human', opts: { react: 0.35 } }, over, seeds: pseeds, k0: 1000 },
      ...Object.keys(LAZY).map((n) => ({ st, spec: { kind: 'lazy', name: n }, over, seeds: pseeds, k0: 1000 })),
    ];
    const res = (await runCells(cells)).map(agg);
    const [ap, ab, as, ah] = res;
    const lz = res.slice(4).map((a, i) => [Object.keys(LAZY)[i], a.win]).sort((x, y) => y[1] - x[1]);
    console.log(`  S${st} planner ${pc(ap.win)}/${(ap.tWinMed || 0).toFixed(0)}s | reflex ${pc(ab.win)}/${(ab.tWinMed || 0).toFixed(0)}s [${scripts[order[0]].id}] | sched ${pc(as.win)} [${scheds[bs].id}] | human ${pc(ah.win)}/${(ah.tWinMed || 0).toFixed(0)}s lossMin ${(ah.tLossMin || 0).toFixed(0)} | lazy max ${lz[0][0]} ${pc(lz[0][1])}, ${lz[1][0]} ${pc(lz[1][1])}`);
  }
}
closePool();
