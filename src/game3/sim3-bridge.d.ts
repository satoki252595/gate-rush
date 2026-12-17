// Types for the v3 rules as the game reads them (src/sim3/sim.js, P1 + the RULES-v2 additions the rules worker is
// adding). Fields marked optional are not in every sim build yet (golden gate, FIRE_MOVE): the game reads them when
// present and draws nothing for them otherwise.

export const HZ: number;
export const DT: number;

export interface K3 {
  X_MAX: number; VMAX: number; WALL_X: number; WALL_BAND: number; S: number; S_FEVER: number; FLIGHT: number;
  kb: number; kr: number; Fr: number; F_MOUTH: number; F_ARMY: number; MOUTH_WIN: number;
  FRONT_V: number; F0: number; OVERRUN: number; SQ_BLEED: number; SEIZE: number; SEIZE_MUL: number; SEIZE_GRACE: number;
  OUT_WIN: number; FEVER_T: number; FEVER_FB: number; FEVER_FILL: number; FEVER_GATE_CAP: number; STOMP: number; FEVER_BLAST: number;
  HARD_END: number; FIRE_MOVE?: number;
  [k: string]: unknown;
}
export const K0: K3;

export interface GateType { name: string; N: number; tau: number; cap: number }
export const GT: GateType[];
export const CX: number[];

export interface GlowParams { first: [number, number]; len: number; tele: number; gap: [number, number]; mult: number; open?: boolean }
export interface StageParams3 {
  id: number; name: string; R0: number; rho: number; rhoT: number; Fr: number; guard: number; arm: number; kr?: number;
  plug: number[]; plugVar: number;
  sortie?: { first: [number, number]; every: [number, number]; squad: [number, number]; warn: number };
  swing?: { every: number }; par: number; glow?: GlowParams; goldStar?: number;
  [k: string]: unknown;
}
export const STAGES: Record<number, StageParams3>;
export const STAGE_IDS: number[];

export interface SimStats3 {
  firstEmit: number[]; plugOpen: number[]; plugBlast: number[];
  kField: number; kStream: number; kFever: number; kStomp: number;
  shots: number; plinks: number; bounced: number; dug: number[]; defended: number;
  gateIn: number[]; gateOut: number[]; sorties: number; seized: number; sortieLog: [number, number, number][];
  pops: number; popT: number[]; popAim: number[]; peakA: number; minF: number; overrunTicks: number; R0: number;
  arr?: number; goldArr?: number; glows?: number; glowOn?: number;
}

export interface SimState3 {
  stageId: number; seed: number; p: StageParams3; K: K3;
  tick: number; t: number; over: boolean; win: boolean; reason: string | null;
  A: number; Rn: number; Rg: number; f: number;
  cx: number; tx: number; fireAcc: number;
  /** in-flight stream bodies: arrival tick and corridor (FIFO, constant flight time) */
  flT: number[]; flC: number[];
  /** gate type per corridor (0 = x99, 1 = x20, 2 = x999) */
  type: number[];
  plug: number[]; plug0: number[]; q: number[]; prog: number[];
  sq: number[]; seized: number[]; sqT: number[]; sqN: number[]; sqHit: number[];
  lastEmit: number[]; mg: number[]; feverT: number;
  sNext: number; annC: number; annT: number; swingNext: number;
  st: SimStats3;
  // golden gate (RULES-v2 2.1), when the stage has `glow`
  glC?: number; glLast?: number; glEnd?: number; glNC?: number; glNT?: number; qg?: number[][];
}

export interface Result3 {
  win: boolean; reason: string | null; time: number; stars: number;
  starConds: { clear: boolean; noSeize: boolean; inPar: boolean; par: number };
  A: number; peakA: number; redLeft: number; f: number; minF: number; overrunT: number;
  first: { x20: number | null; x99: number | null; x999: number | null };
  plugOpen: (number | null)[]; plugBlast: number[];
  kills: number; gateShare: number; sorties: number; seized: number; pops: number; popT: number[]; popAim: number[];
  gateIn: number[]; gateOut: number[]; shots: number; plinks: number; bounced: number;
  goldShare?: number; glows?: number; glowOn?: number;
}

export interface SimInput3 { touch: boolean; x: number; pop: boolean }

export function createStage(stageId: number, seed?: number, opts?: { params?: Partial<StageParams3>; K?: Partial<K3>; mass?: number }): SimState3;
export function step(s: SimState3, inp: SimInput3): SimState3;
export function result(s: SimState3): Result3;
export function snapshot(s: SimState3): unknown;
export function stateHash(s: SimState3): string;
export function cloneState(s: SimState3): SimState3;
export function corridorOf(x: number, K?: K3): number;
export function meterFull(s: SimState3): boolean;
export function meterSum(s: SimState3): number;
export function members(s: SimState3, c: number): number;
export function redTotal(s: SimState3): number;
export function isOpen(s: SimState3, c: number): boolean;
export function mouths(s: SimState3): number;
export function out8(s: SimState3, c: number): number;

export interface BrainMem { c: number; mode: number; until: number; rot: number }
export function brainAct(s: SimState3, mem: BrainMem, P: Record<string, unknown>): SimInput3;
export function newMem(): BrainMem;
export const BRAIN_DEFAULT: Record<string, unknown>;
export const HUMAN_PLAN: Record<string, unknown>;
