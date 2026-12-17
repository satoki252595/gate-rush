// Glow value, best against best (P1d extra measurement): the same 32 human plan structures as the CI's glow-ignoring
// search (x999 route x defend x feeder x FEVER aim), once reading the glow ('idle') and once ignoring it. Each side's
// best is picked by the human model (25% slips) on seeds 0..pick-1 and replayed on fresh seeds 1000.. .
//   SIM3_WORKERS=4 node src/sim3/glowfair.js [--stages 1,2,3] [--pick 100] [--seeds 300] [--out file]
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { HUMAN_PLAN } from './human.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,2,3').split(',').map(Number), pick = Number(opt('pick', 100)), seeds = Number(opt('seeds', 300));
const lines = []; const log = (s) => { lines.push(s); console.log(s); };
const win = (rs) => rs.filter((r) => r.win).length / rs.length;
function structures(glow) {
  const c = [];
  for (const route of ['s20', 's30', 'fever', 's0']) for (const defend of ['always', 'big']) for (const feeder of ['topup', 'rotate']) for (const popAim of ['plug', 'here']) {
    const P = { ...HUMAN_PLAN, glow, defend, feeder, popAim };
    if (route === 'fever') { P.x999 = 'fever'; P.digOrder = [0]; }
    if (route === 's0') { P.digAt = { 0: 0, 2: 0 }; P.digMinF = 0; }
    if (route === 's30') P.digAt = { 0: 0, 2: 30 };
    c.push({ id: `${glow}|${route}|def:${defend}|${feeder}|pop:${popAim}`, P });
  }
  return c;
}
for (const st of stages) {
  const over = { params: STAGES[st] };
  const best = {};
  for (const glow of ['idle', 'ignore']) {
    const cand = structures(glow);
    const res = await runCells(cand.map((c) => ({ st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25, plan: c.P } }, over, seeds: pick, k0: 0 })));
    const b = res.map((rs, i) => ({ i, w: win(rs) })).sort((x, y) => y.w - x.w)[0];
    const fresh = (await runCells([{ st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25, plan: cand[b.i].P } }, over, seeds, k0: 1000 }]))[0];
    best[glow] = { id: cand[b.i].id, pickW: b.w, w: win(fresh) };
  }
  log(`stage ${st}: best reading plan ${(100 * best.idle.w).toFixed(0)}% [${best.idle.id}] vs best glow-ignoring plan ${(100 * best.ignore.w).toFixed(0)}% [${best.ignore.id}] -> ${(100 * (best.idle.w - best.ignore.w)).toFixed(0)} points (fresh ${seeds} seeds; picked on ${pick})`);
}
if (opt('out', null)) fs.writeFileSync(opt('out'), lines.join('\n') + '\n');
closePool();
