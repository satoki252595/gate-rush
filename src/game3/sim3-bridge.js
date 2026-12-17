// The v3 rules as the game imports them (src/sim3 is owned by the rules worker; the game never edits it).
// Types: sim3-bridge.d.ts (the contract is src/sim3/API.md).
export { createStage, step, view, result, snapshot, stateHash, cloneState, corridorOf, nearestCorridor, meterFull, meterSum, members, redTotal, isOpen, mouths, out8, goldMult, CX, GT, HZ, DT, K0 } from '../sim3/sim.js';
export { STAGES, STAGE_IDS } from '../sim3/stages.js';
export { brainAct, newMem, DEFAULT as BRAIN_DEFAULT } from '../sim3/brain.js';
export { HUMAN_PLAN, NEWCOMER_PLAN } from '../sim3/human.js';
