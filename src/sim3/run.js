// Gate Rush v3 - game runner. play() runs one attempt; seedOf() gives a fresh sim seed per attempt index.
// CLI (ad hoc): node src/sim3/run.js --stages 1,2,3 --seeds 50 --bots hold-x20,dig-first [--trace]
import { createStage, step, result, stateHash, snapshot } from './sim.js';
import { STAGES } from './stages.js';

// attempt k on stage st: a fresh seed per attempt (mulberry32 state)
export const seedOf = (st, k) => (Math.imul(st * 1000003 + 7919 * (k + 1), 2654435761) ^ 0x5bd1e995) | 0;

// stage parameters with the red mass scaled (for the +-10% sweep) or other overrides
export function stageParams(st, over = {}) {
  const p = { ...STAGES[st], ...(over.params || {}) };
  if (over.mass && over.mass !== 1) { p.R0 = Math.round(p.R0 * over.mass); p.rho = p.rho * over.mass; p.guard = Math.round((p.guard || 0) * over.mass); }
  if (over.fr && over.fr !== 1) p.Fr = (p.Fr ?? 180) * over.fr; // red frontage sweep
  return p;
}

export function play(st, botFactory, k, over = {}, trace = null) {
  const s = createStage(st, seedOf(st, k), { params: stageParams(st, over), K: over.K, events: false });
  const bot = botFactory(k, st);
  while (!s.over) {
    const inp = bot.act(s);
    step(s, inp);
    if (trace && s.tick % trace.every === 0) trace.out.push(snapshot(s));
  }
  const r = result(s);
  r.hash = stateHash(s);
  if (bot.stats) r.bot = bot.stats();
  return r;
}
