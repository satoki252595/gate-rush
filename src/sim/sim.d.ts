// Type declarations for the balance-contract simulation (sim.js started as a copy of the proven reference sim;
// v2 r1 balance changes are listed in docs/DEVIATIONS.md; never edit sim.js / stages.js without re-running the
// full bot CI: `npm test`).
export const DT: number;
export const K: {
  RIM: number; BREACH: number; SPRINT: number; GATE_Z: number; GATE_HW: number; PUSH: number;
  BODY_SPEED: number; SPAWN_Z: number; FIRE_RATE: number; FEVER_FIRE: number; FEVER_DUR: number; FEVER_AUTO: number;
  FEVER_STOMP_FRAC: number; FEVER_STOMP_PUSH: number; CAP_BODIES: number; BLEED_PERIOD: number;
  OVERKILL_SPILL: number; SPILL_CAP: number; GRACE_TICKS: number; X_MAX: number; CANNON_VMAX: number; SMOOTH: number;
  PICK_MASS: number; SURGE_MULT: number; SURGE_DUR: number; HARD_END: number; THICK_HEARTS: number; THICK_RAGE_DELAY: number; FROST_FEVER_DUR: number;
};
export interface Body { id: number; x: number; z: number; w: number; r: number; gp: boolean; dead: boolean }
export interface Wall { hp: number; hp0: number; z: number }
export interface Jackpot { M: number; ch: number; ch0: number; z: number }
export interface Lane {
  m: number; m0: number; f: number; cleared: boolean; par: number; walls: Wall[]; jp: Jackpot | null;
  /** R2 M3 LAST STAND: s of continuous fire into this lane (decays when not fed); inLs = front inside the line; lsCool = next time an entry may cost hearts */
  rally?: number; inLs?: boolean; lsCool?: number;
}
/** R2 M3: per-run lane tempo waves (12-18 s each, announced `ann` s early on the lane clock) */
export interface TempoParams { t0: number; wall0?: number; wallMin?: number; per: [number, number]; ann: number; ramp: number; fade: number; vec: number[]; band: [number, number]; hot?: { band: [number, number]; per: [number, number] } }
/** R2 M3: LAST STAND line (sim z), rally rules and the entry heart cost */
export interface LastStandParams { line: number; push: number; dmg: number; slow: number; need: number; decay: number; grace: number; bleed: number; entry: number; cool: number; dug: number; bite?: number }
export interface StageParams {
  id: number; name: string; m0: number[]; N: number[]; gateType: 'plain' | 'split' | 'moving';
  split?: number[]; moving?: { amp: number; hw: number; periods: number[]; phases: number[] };
  walls: { hp: number; z: number }[][]; jp: { lane: number; M: number; ch: number; z: number } | null;
  vr: number; ts: number; tr: number; cap: number; par: number; q: number; startX: number; autoFire: number;
  boss: number[]; regen?: number; pickMass?: number;
  tempo?: TempoParams; ls?: LastStandParams;
}
export interface SimState {
  stageId: number; p: StageParams; seed: number; rs: number; tick: number; t: number; over: boolean; win: boolean;
  reason: 'hearts' | 'clear' | 'timeout' | null; fr: number; vr: number; digMul: number; hearts0: number; hearts: number;
  autoFever: boolean; cannon: { x: number; tx: number }; fireAcc: number; sinceLift: number; prevTouch: boolean;
  bodies: Body[]; nextId: number; lanes: Lane[]; total0: number; meterCap: number; meter: number; readyT: number;
  fever: { active: boolean; t: number; count: number };
  /** FEVER length in s (6 since R2, Frost Heart 11) */
  feverDur: number;
  /** R2 M3 tempo: wave list, actual per-lane multipliers, the ones the lane clock shows, s until the announced change (0 = none) */
  waves: { T: number; v: number[]; hot?: boolean }[]; tmAct: number[]; tmShow: number[]; tmNext: number;
  /** R2.1: sim time of the last line-crossing heart cost (any lane); undefined before the first */
  lsEntryT?: number;
  stats: {
    delivered: number; feverExtra: number; stompDmg: number; peakBodies: number; peakRed: number; shots: number; jpUnits: number;
    heartsLost: number; feverStarts: number; divLost: number; wallBreak: [number, number, number][]; jpOpenT: number | null; deliveredAt30: number;
  };
}
export interface SimInput { touch: boolean; x: number; flick: boolean }
export interface SimResult {
  win: boolean; time: number; reason: string | null; hearts: number; leftPct: number; stars: number; score: number; units: number;
  feverShare: number; peakBodies: number; peakRed: number; peakRedRaw: number; breached: number[]; jpCashed: boolean;
  /** R2: one star each for clear, no heart bleed at all, clear within par (time <= par) */
  starConds: StarConds;
}
export interface StarConds { clear: boolean; noDamage: boolean; inPar: boolean; par: number; time: number; heartsLost: number }
export type Pick = 'rapid' | 'thick' | 'frost' | 'slow' | 'sharp' | 'lucky';
export function createStage(stageId: number, seed?: number | null, picks?: Pick[], opts?: { autoFever?: boolean; params?: StageParams; pickMass?: number }): SimState;
export function step(s: SimState, input: SimInput): SimState;
export function isOver(s: SimState): boolean;
export function result(s: SimState): SimResult;
export function snapshot(s: SimState): unknown;
export function stateHash(s: SimState): string;
export function cloneState(s: SimState): SimState;
export function tbOf(s: SimState, lane: number, mult?: number): number;
export function redMult(s: SimState): number;
/** M3: this lane is inside its LAST STAND line / the cannon has rallied it (HUD: flashing lane / shield ring) */
export function lastStand(s: SimState, lane: number): boolean;
export function rallied(s: SimState, lane: number): boolean;
export function laneOf(x: number): number;
export function laneCentre(i: number): number;
export function isWallBlocked(L: Lane): boolean;
