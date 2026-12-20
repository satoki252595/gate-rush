// Gate Rush v3 - serialisable bot specs -> bot factories (so worker threads can rebuild any bot).
//   { kind: 'lazy', name }                 a bot from bots.js LAZY
//   { kind: 'brain', P, name }             the parametrised brain (fixed scripts)
//   { kind: 'planner', opts }              the depth-2 rollout planner (opts.restrict for the ablation rows)
//   { kind: 'human', opts }                the human model (expert reader + reaction, lag, slips)
import { LAZY } from './bots.js';
import { brain } from './brain.js';
import { planner } from './planner.js';
import { human } from './human.js';
import { schedAct } from './scripts.js';
import { atkFactory } from './attack.js';

export function factory(spec) {
  switch (spec.kind) {
    case 'lazy': return LAZY[spec.name];
    case 'brain': return () => brain(spec.P, spec.name || 'script');
    case 'sched': return () => { const mem = {}; return { name: spec.name || 'schedule', act: (s) => schedAct(s, mem, spec.G) }; };
    case 'atk': return atkFactory(spec);
    case 'planner': return (k, st) => planner({ ...spec.opts, seed: 977 * (k + 1) + st });
    case 'human': return (k, st) => human({ ...spec.opts, seed: 7919 * (k + 1) + 31 * st });
    default: throw new Error('unknown bot kind ' + spec.kind);
  }
}

export const specName = (spec) => spec.label || spec.name || (spec.kind === 'planner' ? (spec.opts && spec.opts.name) || 'planner' : spec.kind === 'human' ? (spec.opts && spec.opts.name) || 'human' : spec.kind);
