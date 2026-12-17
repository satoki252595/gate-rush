// Difficulty curve for one rule variant: node src/sim3/curve.js --K '{...}' --P '{...}' --stage 3 --knob Fr --vals 150,200,250,300 [--seeds 30] [--pseeds 30] [--human]
// For each knob value: best reflex script (picked on seeds 0.., replayed on fresh seeds), best open-loop schedule, planner
// (base = top reflex scripts), and optionally the human model. Shows whether a variant opens a planner-vs-script gap
// at matched difficulty. --knob may be a K constant (Fr, kr, ...) or a stage field prefixed with P. (P.R0, ...).
import { runScan, runCells, closePool } from './pool.js';
import { allScripts, allSchedules } from './scripts.js';
import { STAGES } from './stages.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const st = Number(opt('stage', 3)), seeds = Number(opt('seeds', 30)), pseeds = Number(opt('pseeds', 30));
const K0 = JSON.parse(opt('K', '{}')), P0 = JSON.parse(opt('P', '{}'));
const knob = opt('knob', 'Fr'), vals = opt('vals', '180').split(',').map(Number);
const wantHuman = argv.includes('--human');
const scripts = allScripts(), scheds = allSchedules();
const pc = (x) => (100 * x).toFixed(0).padStart(3) + '%';
console.log(`stage ${st} K=${JSON.stringify(K0)} P=${JSON.stringify(P0)} knob ${knob}`);
for (const v of vals) {
  const K = { ...K0 }, P = { ...STAGES[st], ...P0 };
  if (knob.startsWith('P.')) P[knob.slice(2)] = v; else K[knob] = v;
  const over = { K, params: P };
  const M = await runScan(st, scripts.map((s) => s.P), seeds, over);
  const wins = M.map((row) => row.filter((x) => x > 0).length / seeds);
  const order = wins.map((w, i) => i).sort((a, b) => wins[b] - wins[a]);
  let orc = 0; for (let k = 0; k < seeds; k++) if (M.some((row) => row[k] > 0)) orc++;
  const MS = await runScan(st, scheds.map((s) => ({ sched: s.G })), seeds, over);
  const sw = MS.map((row) => row.filter((x) => x > 0).length / seeds);
  let bs = 0; for (let i = 1; i < sw.length; i++) if (sw[i] > sw[bs]) bs = i;
  const base = order.slice(0, 3).map((i) => scripts[i].P);
  const cells = [
    { st, spec: { kind: 'brain', P: base[0] }, over, seeds: pseeds, k0: 1000 },
    { st, spec: { kind: 'sched', G: scheds[bs].G }, over, seeds: pseeds, k0: 1000 },
    { st, spec: { kind: 'planner', opts: { base } }, over, seeds: pseeds, k0: 1000 },
  ];
  if (wantHuman) cells.push({ st, spec: { kind: 'human', opts: { react: 0.35 } }, over, seeds: pseeds, k0: 1000 });
  const r = (await runCells(cells)).map(agg);
  console.log(`${knob}=${v}: oracle(scripts,pick seeds) ${pc(orc / seeds)} reflex ${pc(r[0].win)} sched ${pc(r[1].win)} planner ${pc(r[2].win)} (${(r[2].tWinMed || 0).toFixed(0)}s)${wantHuman ? ' human ' + pc(r[3].win) : ''}  [${scripts[order[0]].id}]`);
}
closePool();
