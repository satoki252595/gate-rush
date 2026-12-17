// Bridge to the v3 rules (src/sim3, owned by the rules worker; never edited here). Re-exports what the game reads so
// the TypeScript side gets types from sim3-bridge.d.ts (src/sim3 ships plain JS without declarations).
export { createStage, step, result, snapshot, stateHash, cloneState, corridorOf, meterFull, meterSum, members, redTotal, isOpen, mouths, out8, CX, GT, HZ, DT, K0 } from '../sim3/sim.js';
export { STAGES, STAGE_IDS } from '../sim3/stages.js';
export { brainAct, newMem, DEFAULT as BRAIN_DEFAULT } from '../sim3/brain.js';
export { HUMAN_PLAN } from '../sim3/human.js';
