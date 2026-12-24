// One attempt of a v3 stage: the sim state (src/sim3 via the bridge, contract src/sim3/API.md), stepped at 30 Hz, the
// sim's own events of every tick, plus what the picture needs that the sim does not keep: the launch x of every body in
// flight (so the stream is drawn from where the cannon was) and the stage 2 swing warning (U1: 3 s before the arches swap,
// was 2 s - the swap cue over the arches fills during those 3 s).
import { createStage, step, view, result, meterFull, members, redTotal, HZ, STAGES, type SimState3, type SimInput3, type Result3, type StageParams3, type K3, type SimEvent, type SimView } from './sim3-bridge.js';

export type Ev = SimEvent | { type: 'swingWarn'; t: number } | { type: 'spill'; t: number; c: number; n: number };

export class Session3 {
  readonly s: SimState3;
  readonly stageId: number;
  readonly seed: number;
  /** launch x of every in-flight body (parallel to s.flT / s.flC) */
  readonly flX: number[] = [];
  /** state of the previous tick for render interpolation */
  prevCx: number;
  prevF: number;
  private v: SimView | null = null;

  constructor(stageId: number, seed: number, opts: { params?: Partial<StageParams3>; K?: Partial<K3> } = {}) {
    this.stageId = stageId;
    this.seed = seed;
    this.s = createStage(stageId, seed, { events: true, params: opts.params ? { ...STAGES[stageId], ...opts.params } : undefined, K: opts.K });
    this.prevCx = this.s.cx;
    this.prevF = this.s.f;
  }

  get over(): boolean { return this.s.over; }
  get K(): K3 { return this.s.K; }
  get flight(): number { return this.s.K.FLIGHT; }
  result(): Result3 { return result(this.s); }
  ready(): boolean { return meterFull(this.s); }
  red(): number { return redTotal(this.s); }
  members(c: number): number { return members(this.s, c); }
  /** the sim's per-frame read (cached per tick) */
  view(): SimView { if (!this.v || this.v.tick !== this.s.tick) this.v = view(this.s); return this.v; }

  /** advance one 30 Hz tick; events of this tick are appended to `out` */
  tick(inp: SimInput3, out: Ev[]): void {
    const s = this.s;
    if (s.over) return;
    this.prevCx = s.cx;
    this.prevF = s.f;
    const swing0 = s.swingNext - s.tick;
    const bounced0 = s.st.bounced;
    step(s, inp);
    let bouncedEv = 0, swung = false;
    for (const e of s.ev) {
      if (e.type === 'arrive' && e.did === 'bounced') bouncedEv++;
      if (e.type === 'swing') swung = true;
      if (e.type === 'shot' && e.c >= 0) this.flX.push(e.x);
      else if (e.type === 'arrive' && e.did !== 'plinked') this.flX.shift();
      out.push(e);
    }
    // keep the mirror parallel even if the two ever disagree (never seen; cheap)
    while (this.flX.length > s.flT.length) this.flX.shift();
    while (this.flX.length < s.flT.length) this.flX.unshift(s.cx);
    // stage 2: a swing to a smaller ring spills the queued bodies over its cap (counted as bounced, no sim event)
    let spill = s.st.bounced - bounced0 - bouncedEv;
    if (swung && spill > 0) for (let c = 0; c < 2 && spill > 0; c++) if (s.q[c] === s.gt[s.type[c]].cap) { out.push({ type: 'spill', t: s.t, c, n: spill }); spill = 0; }
    if (s.p.swing && !s.over) {
      const warn = 3 * HZ, left = s.swingNext - s.tick;
      if (left <= warn && swing0 > warn) out.push({ type: 'swingWarn', t: s.t });
    }
  }
}

/** a fresh 31-bit seed per attempt (crypto when available) */
export function freshSeed(stageId: number): number {
  let r = Math.floor(Math.random() * 0x7fffffff);
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); r = a[0] & 0x7fffffff; } catch { /* Math.random fallback */ }
  return (stageId * 1000 + 17 + r) | 0;
}
