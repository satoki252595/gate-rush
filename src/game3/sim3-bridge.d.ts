// Types for the v3 rules as the game reads them (src/sim3/sim.js; the contract is src/sim3/API.md, P1c).

export const HZ: number;
export const DT: number;

export interface K3 {
  SCALE: number; X_MAX: number; VMAX: number; FIRE_MOVE: number; ASSIST: number; ASSIST_REST: number; ASSIST_EPS: number;
  WALL_X: number; WALL_BAND: number; S: number; S_FEVER: number; FLIGHT: number;
  kb: number; kr: number; Fr: number; F_MOUTH: number; F_ARMY: number; MOUTH_WIN: number;
  FRONT_V: number; F0: number; OVERRUN: number; SQ_BLEED: number; SEIZE: number; SEIZE_MUL: number; SEIZE_GRACE: number;
  SORTIE_MIN: number; OUT_WIN: number; FEVER_T: number; FEVER_FB: number; FEVER_FILL: number; FEVER_GATE_CAP: number; STOMP: number;
  HARD_END: number;
  [k: string]: unknown;
}
export const K0: K3;

export interface GateType { name: GateName; N: number; tau: number; cap: number }
export type GateName = 'x99' | 'x20' | 'x999';
export const GT: GateType[];
export const CX: number[];

export interface GlowParams { first: [number, number]; len: number; tele: number; gap: [number, number]; mult: number; open?: boolean }
export interface StageParams3 {
  id: number; name: string; R0: number; rho: number; rhoT: number; Fr: number; guard: number; arm: number; kr?: number;
  plug: number[]; plugVar: number;
  sortie?: { first: [number, number]; every: [number, number]; squad: [number, number]; warn: number };
  swing?: { every: number }; glow?: GlowParams; goldStar?: number; K?: Partial<K3>;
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
  arr: number; goldArr: number; glows: number; glowOn: number;
}

export interface SimState3 {
  stageId: number; seed: number; p: StageParams3; K: K3; sc: number; gt: GateType[]; FILL: number;
  tick: number; t: number; over: boolean; win: boolean; reason: string | null;
  A: number; Rn: number; Rg: number; f: number;
  cx: number; tx: number; fireAcc: number;
  /** in-flight stream bodies: arrival tick and corridor (FIFO, constant flight time) */
  flT: number[]; flC: number[];
  /** gate type per corridor (0 = x99, 1 = x20, 2 = x999) */
  type: number[];
  plug: number[]; plug0: number[]; q: number[]; qg: number[][]; prog: number[];
  sq: number[]; seized: number[]; sqT: number[]; sqN: number[]; sqHit: number[];
  lastEmit: number[]; mg: number[]; feverT: number; feverBlast: number;
  sNext: number; annC: number; annT: number; swingNext: number;
  glC: number; glLast: number; glEnd: number; glNC: number; glNT: number;
  evOn: boolean; ev: SimEvent[];
  st: SimStats3;
}

export type SimEvent = { t: number } & (
  | { type: 'shot'; c: number; x: number }
  | { type: 'arrive'; c: number; gold: boolean; did: 'queued' | 'bounced' | 'dug' | 'traded' | 'plinked'; kills?: number; x?: number }
  | { type: 'emit'; c: number; gate: GateName; n: number; gold: boolean }
  | { type: 'crack'; c: number; level: number }
  | { type: 'plugBreak'; c: number; by: 'stream' | 'fever' }
  | { type: 'horn'; c: number; inS: number }
  | { type: 'squadStand'; c: number; n: number }
  | { type: 'squadClear'; c: number; by: 'stream' | 'fever' | 'army' }
  | { type: 'seized'; c: number }
  | { type: 'glowFlicker'; c: number; inS: number }
  | { type: 'glowBurn'; c: number; forS: number }
  | { type: 'glowEnd'; c: number }
  | { type: 'feverReady' }
  | { type: 'feverPop'; c: number; blast: number }
  | { type: 'feverEnd' }
  | { type: 'stomp'; n: number }
  | { type: 'overrun'; on: boolean }
  | { type: 'guard'; n: number }
  | { type: 'swing'; gates: GateName[] }
  | { type: 'win' }
  | { type: 'loss'; reason: 'front' | 'timeout'; margin: number }
);

export type SquadView =
  | null
  | { state: 'announced'; n: null; inS: number }
  | { state: 'standing'; n: number; standS: number; seizeInS: number }
  | { state: 'seized'; n: number; standS: number; seizeInS: 0 };
export type GlowView = { state: 'none' } | { state: 'flicker'; toBurnS: number } | { state: 'burning'; leftS: number };
export interface CorridorView {
  gate: GateName; mult: number; queue: number; queueGold: number; queueCap: number;
  plug: number; plugMax: number; squad: SquadView; glow: GlowView; emittedRecently: boolean;
}
export interface SimView {
  t: number; tick: number; stageId: number; over: boolean;
  cannon: { x: number; targetX: number; corridor: number; sliding: boolean };
  corridors: CorridorView[];
  blue: number;
  red: { courtyard: number; guard: number; squads: number; total: number; guardRevealed: boolean; start: number };
  front: { f: number; overrun: boolean; edge: { zone: 'courtyard' | 'gateRow' | 'corridor'; depth: number } };
  fever: { meter: number; ready: boolean; active: boolean; leftS: number; blast: number };
  reinforcements: { active: boolean; perS: number; leftS: number };
  stars: { noSeize: boolean; goldShare: number; goldStar: number };
  inFlight: number;
  result: Result3 | null;
}

export interface Result3 {
  win: boolean; reason: 'clear' | 'front' | 'timeout' | null; time: number; stars: number;
  starConds: { clear: boolean; noSeize: boolean; goldRush: boolean; goldShare: number; goldStar: number; seized: number };
  margin: number;
  A: number; peakA: number; redLeft: number; f: number; minF: number; overrunT: number;
  first: { x20: number | null; x99: number | null; x999: number | null };
  plugOpen: (number | null)[]; plugBlast: number[];
  kills: number; gateShare: number; kField: number; kStream: number; kFever: number; kStomp: number;
  sorties: number; seized: number; pops: number; popT: number[]; popAim: number[];
  gateIn: number[]; gateOut: number[]; shots: number; plinks: number; bounced: number;
  goldShare: number; glows: number; glowOn: number;
  /** P1d front telemetry: share of the run below the gate row, f at 30 s / 60 s (null if ended before), at the end */
  frontBelowShare?: number; frontAt30?: number | null; frontAt60?: number | null; frontEnd?: number; frontTrace?: number[]; redStart?: number;
}

export interface SimInput3 { touch: boolean; x: number; pop: boolean }

export function createStage(stageId: number, seed?: number, opts?: { params?: StageParams3; K?: Partial<K3>; mass?: number; events?: boolean }): SimState3;
export function step(s: SimState3, inp: SimInput3): SimState3;
export function view(s: SimState3): SimView;
export function result(s: SimState3): Result3;
export function snapshot(s: SimState3): unknown;
export function stateHash(s: SimState3): string;
export function cloneState(s: SimState3): SimState3;
export function corridorOf(x: number, K?: K3): number;
export function nearestCorridor(x: number): number;
export function meterFull(s: SimState3): boolean;
export function meterSum(s: SimState3): number;
export function members(s: SimState3, c: number): number;
export function redTotal(s: SimState3): number;
export function isOpen(s: SimState3, c: number): boolean;
export function mouths(s: SimState3): number;
export function out8(s: SimState3, c: number): number;
export function goldMult(s: SimState3): number;

export interface BrainMem { c: number; mode: number; until: number; rot: number }
export function brainAct(s: SimState3, mem: BrainMem, P: Record<string, unknown>): SimInput3;
export function newMem(): BrainMem;
export const BRAIN_DEFAULT: Record<string, unknown>;
export const HUMAN_PLAN: Record<string, unknown>;
/** P1d: the newcomer policy (centre 12 s, then the nearest plug, no glow; its FEVER delay lives in human.js) */
export const NEWCOMER_PLAN: Record<string, unknown>;
