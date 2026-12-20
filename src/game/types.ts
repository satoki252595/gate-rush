// Shared presentation-side types (contracts in docs/ARCHITECTURE.md).
import type { StageParams, SimResult, Pick } from '../sim/sim';
import type { GameEvent } from './events';

export type Face = 'normal' | 'fire' | 'worried' | 'hurt' | 'cheer' | 'sad';

export interface LaneView {
  m: number; m0: number; f: number; cleared: boolean; tier: 0 | 1 | 2; breached: boolean;
  walls: { hp: number; hp0: number; z: number; live: boolean }[];
  jp: { M: number; ch: number; ch0: number; z: number; live: boolean; open: boolean } | null;
  gateX: number; gateHW: number; N: number; split: number; regen: boolean;
  /** M3 tempo: actual march multiplier, the multiplier the lane clock shows (the NEXT wave during the announcement) */
  tm: number; tmShow: number;
  /** M3 LAST STAND: front inside the line; fraction of the rally meter (0 when the lane cannot rally); RALLIED (x3 shove);
   *  the line piece is broken (entry cost paid, front not yet pushed back above line + 1) */
  ls: boolean; canRally: boolean; rally: number; rallied: boolean; broken: boolean;
}

export interface BodiesView { n: number; id: Uint32Array; x: Float32Array; z: Float32Array; w: Uint16Array; fev: Uint8Array }

export interface RenderView {
  t: number; stageId: number; cannonX: number; firing: boolean; touch: boolean; face: Face;
  meter: number; meterCap: number; ready: boolean; fever: boolean; feverT: number; /** FEVER length of this run (7 s, Frost Heart 11 s) */ feverDur: number;
  activeLane: number;
  /** M3: seconds until the announced tempo wave takes effect (0 = none announced); line = sim z of the LAST STAND line (0 = none), entry = hearts it costs */
  tmNext: number; lsLine: number; lsEntry: number;
  bodies: BodiesView;
  lanes: LaneView[];
  surge: boolean; rage: number; timeScale: number;
  over: null | 'win' | 'lose';
  /** seconds since the stage started (presentation clock, for idle anims at the title) */
  playing: boolean;
}

export interface RendererLike {
  resize(cssW: number, cssH: number, safeTop: number): void;
  setStage(stageId: number, params: StageParams, hat: number): void;
  render(v: RenderView, dtReal: number): void;
  project(x: number, y: number, simZ: number): { x: number; y: number; s: number };
  drawnFront(lane: number): number;
  fx: {
    shake(amp: number, dur: number): void; fovPunch(deg: number, dur: number): void; dolly(frac: number, dur: number): void;
    flash(color: string, dur: number): void; event(e: GameEvent): void; intro?(dur?: number): void;
  };
  projectBase?(x: number, y: number, simZ: number): { x: number; y: number; s: number };
  stats(): { fps: number; instances: Record<string, number>; quality: number };
  /** M3 debug: line decal states per lane + arrows drawn */
  m3Debug?(): { line: number[][] | null; arrows: number };
}

export type SoundStatus = 'on' | 'muted' | 'off';

export interface AudioLike {
  unlock(): void;
  readonly status: SoundStatus;
  onStatus(cb: (s: SoundStatus) => void): void;
  setMuted(m: boolean): void;
  startMusic(fadeInS?: number): void; stopMusic(fadeS?: number): void;
  update(dt: number, s: { fever: boolean; danger: boolean }): void;
  sfx(name: string, o?: { n?: number; tier?: number; frac?: number; pitch?: number; star?: 1 | 2 | 3 }): void;
  feverLift(sweepS?: number): void;
  duck(seconds?: number): void; lowpassDip(seconds?: number): void;
  setPaused(p: boolean): void; onHidden(): void; onVisible(): void;
  debug(): unknown;
  credits(): { title: string; author: string; url: string; licence: string }[];
}

export interface StartOptions { stageId: number; picks: Pick[]; seed?: number; daily?: string | null }

export type { SimResult };
