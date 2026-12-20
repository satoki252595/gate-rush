// One stage run: owns the sim state, steps it at a fixed 30 Hz, derives events and builds the
// interpolated RenderView. No DOM, no Three.js (unit-testable).
import { createStage, step, result, tbOf, laneOf, laneCentre, redMult, lastStand, rallied, K } from '../sim/sim.js';
import type { SimState, SimInput, Pick, SimResult } from '../sim/sim';
import { EventDiffer, tierOf, canRally, type GameEvent } from './events';
import type { RenderView, LaneView, Face } from './types';

const CAP = K.CAP_BODIES + 64;

export class Session {
  readonly s: SimState;
  readonly differ = new EventDiffer();
  private prevZ = new Map<number, number>();
  private prevCannon = 0;
  /** M3: lane line pieces that are broken (set by lineBreak events, cleared when the front is back above line + 1) */
  private broken = [false, false, false, false];
  readonly view: RenderView;
  result: SimResult | null = null;
  firing = false;
  lastInput: SimInput = { touch: false, x: 0, flick: false };

  constructor(readonly stageId: number, readonly picks: Pick[] = [], seed?: number) {
    this.s = createStage(stageId, seed ?? null, picks);
    this.differ.reset(this.s);
    this.prevCannon = this.s.cannon.x;
    this.view = {
      t: 0, stageId, cannonX: this.s.cannon.x, firing: false, touch: false, face: 'normal',
      meter: 0, meterCap: this.s.meterCap, ready: false, fever: false, feverT: 0, feverDur: (this.s as { feverDur?: number }).feverDur ?? 7, activeLane: laneOf(this.s.cannon.x),
      bodies: { n: 0, id: new Uint32Array(CAP), x: new Float32Array(CAP), z: new Float32Array(CAP), w: new Uint16Array(CAP), fev: new Uint8Array(CAP) },
      lanes: this.s.lanes.map(() => ({} as LaneView)),
      tmNext: 0, lsLine: this.s.p.ls ? this.s.p.ls.line : 0, lsEntry: this.s.p.ls ? this.s.p.ls.entry : 0,
      surge: false, rage: 0, timeScale: 1, over: null, playing: true,
    };
    this.buildView(1, 'normal', 1);
  }

  get over(): boolean { return this.s.over; }

  /** Advance one sim tick; returns the events of that tick. */
  tick(input: SimInput, out: GameEvent[]): void {
    const s = this.s;
    if (s.over) return;
    this.prevZ.clear();
    for (const b of s.bodies) this.prevZ.set(b.id, b.z);
    this.prevCannon = s.cannon.x;
    this.differ.capture(s);
    this.lastInput = input;
    step(s, input);
    // firing state mirrors the sim's rule (touch, stage-1 auto-fire window, 6-tick grace)
    const auto = s.p.autoFire > 0 && s.t <= s.p.autoFire;
    this.firing = input.touch || auto || s.sinceLift <= K.GRACE_TICKS;
    const n0 = out.length;
    this.differ.diff(s, out);
    for (let i = n0; i < out.length; i++) { const e = out[i]; if (e.type === 'lineBreak') this.broken[e.lane] = true; }
    if (s.over) {
      this.result = result(s);
      for (let i = n0; i < out.length; i++) {
        const e = out[i];
        if (e.type === 'win' || e.type === 'lose') e.result = this.result;
      }
    }
  }

  /** Fill this.view for a render frame. alpha = fraction of the next tick elapsed (0..1). */
  buildView(alpha: number, face: Face, timeScale: number): RenderView {
    const s = this.s, v = this.view, p = s.p;
    v.t = s.t;
    v.cannonX = this.prevCannon + (s.cannon.x - this.prevCannon) * alpha;
    v.firing = this.firing;
    v.touch = this.lastInput.touch;
    v.face = face;
    v.meter = s.meter; v.meterCap = s.meterCap;
    v.ready = !s.fever.active && s.meter >= s.meterCap;
    v.fever = s.fever.active; v.feverT = s.fever.t;
    v.activeLane = laneOf(s.cannon.x);
    const mult = redMult(s);
    v.surge = s.t >= p.ts && s.t < p.ts + K.SURGE_DUR;
    v.rage = s.t >= p.tr ? mult : 0;
    v.timeScale = timeScale;
    v.tmNext = s.tmNext;
    v.over = s.over ? (s.win ? 'win' : 'lose') : null;
    // bodies (interpolated; new bodies appear at their spawn z)
    const B = v.bodies;
    let n = 0;
    for (const b of s.bodies) {
      if (n >= CAP) break;
      const pz = this.prevZ.get(b.id);
      // a body born this tick is drawn at its spawn z; others interpolate from their previous z
      const z = pz === undefined ? b.z : pz + (b.z - pz) * alpha;
      B.id[n] = b.id; B.x[n] = b.x; B.z[n] = z; B.w[n] = b.w; B.fev[n] = b.r < 1 ? 1 : 0;
      n++;
    }
    B.n = n;
    // lanes
    const t = s.t;
    for (let i = 0; i < 4; i++) {
      const L = s.lanes[i], lv = v.lanes[i];
      lv.m = L.m; lv.m0 = L.m0; lv.f = L.f; lv.cleared = L.cleared;
      lv.tier = L.cleared ? 0 : tierOf(tbOf(s, i));
      lv.breached = !L.cleared && L.f <= K.BREACH;
      const wallLive = L.walls.some((w) => w.hp > 0 && w.z < L.f);
      lv.walls = L.walls.map((w) => ({ hp: w.hp, hp0: w.hp0, z: w.z, live: w.hp > 0 && w.z < L.f }));
      lv.jp = L.jp ? { M: L.jp.M, ch: L.jp.ch, ch0: L.jp.ch0, z: L.jp.z, live: L.jp.ch > 0 && L.jp.z < L.f, open: !wallLive } : null;
      const c = laneCentre(i);
      if (p.gateType === 'moving' && p.moving) {
        const g = p.moving;
        lv.gateX = c + g.amp * Math.sin((2 * Math.PI * (t + g.phases[i])) / g.periods[i]);
        lv.gateHW = g.hw;
      } else { lv.gateX = c; lv.gateHW = K.GATE_HW; }
      lv.N = s.fever.active ? Math.ceil(1.5 * p.N[i]) : p.N[i];
      lv.split = p.gateType === 'split' && p.split ? p.split[i] : 0;
      lv.regen = p.boss.includes(i) && !L.cleared && L.m > 0 && L.m < L.m0;
      lv.tm = s.tmAct[i]; lv.tmShow = s.tmShow[i];
      const ls = p.ls;
      lv.ls = !!ls && lastStand(s, i);
      lv.canRally = !!ls && canRally(s, i);
      lv.rally = ls && lv.canRally ? Math.min(1, (L.rally || 0) / ls.need) : 0;
      lv.rallied = !!ls && lv.canRally && rallied(s, i);
      if (this.broken[i] && (!ls || L.cleared || (!L.inLs && L.f > ls.line + 1))) this.broken[i] = false;
      lv.broken = this.broken[i];
    }
    return v;
  }

  /** Seconds to breach per lane, for the HUD lane-clock bar. */
  tb(i: number): number { return tbOf(this.s, i); }
}
