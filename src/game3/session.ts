// One attempt of a v3 stage: the sim state (src/sim3 via the bridge), stepped at 30 Hz, plus the presentation
// events of every tick. Until the sim publishes its own event list (src/sim3/API.md), the events are DERIVED here by
// comparing the state before and after each step; the classification of each arriving body repeats the sim's
// arrive() order on a scratch copy (squad, then plug, then queue / bounce). A mirror of the in-flight FIFO keeps the
// x each body was fired from, so the stream is drawn from where the cannon was.
import { createStage, step, result, corridorOf, meterFull, meterSum, members, redTotal, GT, HZ, STAGES, type SimState3, type SimInput3, type Result3, type StageParams3, type K3 } from './sim3-bridge.js';

export type Outcome = 'queue' | 'bounce' | 'dig' | 'trade';
export type Ev =
  | { type: 'shot'; c: number; x: number }
  | { type: 'plink'; x: number }
  | { type: 'arrive'; c: number; outcome: Outcome; gold: boolean }
  | { type: 'emit'; c: number; g: number; N: number; gold: boolean }
  | { type: 'plugCrack'; c: number; level: 1 | 2 }
  | { type: 'plugBreak'; c: number; blast: boolean }
  | { type: 'horn'; c: number; strikeT: number }
  | { type: 'squadStand'; c: number; n: number }
  | { type: 'seized'; c: number }
  | { type: 'squadCleared'; c: number; seized: boolean }
  | { type: 'feverReady' }
  | { type: 'feverPop'; aim: number; blasted: boolean }
  | { type: 'stomp' }
  | { type: 'feverEnd' }
  | { type: 'glowTele'; c: number; burnT: number }
  | { type: 'glowBurn'; c: number }
  | { type: 'glowEnd'; c: number }
  | { type: 'swingWarn' }
  | { type: 'swing' }
  | { type: 'overrun'; on: boolean }
  | { type: 'end'; win: boolean; reason: string | null };

interface Pre {
  tick: number; over: boolean; f: number; feverT: number; full: boolean; pops: number; shots: number; plinks: number;
  plug: number[]; q: number[]; sq: number[]; seized: number[]; annC: number; type: number[]; glC: number; glNT: number;
  qgHead: number[]; flLen: number; arriving: number[]; swingNext: number;
}

export class Session3 {
  readonly s: SimState3;
  readonly stageId: number;
  readonly seed: number;
  /** launch x of every in-flight body (parallel to s.flT / s.flC) */
  readonly flX: number[] = [];
  /** state of the previous tick for render interpolation */
  prevCx: number;
  prevF: number;
  /** ticks since the last glow end (quiet window detection), telemetry hooks */
  constructor(stageId: number, seed: number, opts: { params?: Partial<StageParams3>; K?: Partial<K3> } = {}) {
    this.stageId = stageId;
    this.seed = seed;
    this.s = createStage(stageId, seed, opts.params || opts.K ? { params: opts.params ? { ...STAGES[stageId], ...opts.params } : undefined, K: opts.K } : undefined);
    this.prevCx = this.s.cx;
    this.prevF = this.s.f;
  }

  get over(): boolean { return this.s.over; }
  get K(): K3 { return this.s.K; }
  get flight(): number { return this.s.K.FLIGHT; }
  result(): Result3 { return result(this.s); }
  meter(): number { return Math.min(1, meterSum(this.s) / this.s.K.FEVER_FILL); }
  ready(): boolean { return meterFull(this.s); }
  red(): number { return redTotal(this.s); }
  members(c: number): number { return members(this.s, c); }

  private pre(): Pre {
    const s = this.s;
    const arriving: number[] = [];
    for (let i = 0; i < s.flT.length && s.flT[i] <= s.tick + 1; i++) arriving.push(s.flC[i]);
    return {
      tick: s.tick, over: s.over, f: s.f, feverT: s.feverT, full: meterFull(s), pops: s.st.pops, shots: s.st.shots, plinks: s.st.plinks,
      plug: s.plug.slice(), q: s.q.slice(), sq: s.sq.slice(), seized: s.seized.slice(), annC: s.annC, type: s.type.slice(),
      glC: s.glC ?? -1, glNT: s.glNT ?? 0, qgHead: [0, 1, 2].map((c) => (s.qg && s.qg[c].length ? s.qg[c][0] : 0)),
      flLen: s.flT.length, arriving, swingNext: s.swingNext,
    };
  }

  /** advance one 30 Hz tick; events of this tick are appended to `out` */
  tick(inp: SimInput3, out: Ev[]): void {
    const s = this.s;
    if (s.over) return;
    this.prevCx = s.cx;
    this.prevF = s.f;
    const a = this.pre();
    step(s, inp);
    const K = s.K, tick = s.tick;
    const popped = s.st.pops > a.pops;
    // ---- arrivals (repeat the sim's arrive() on a scratch copy of the pre-step corridor state)
    const sqC = a.sq.slice(), plugC = a.plug.slice(), qC = a.q.slice();
    if (popped) { for (let c = 0; c < 3; c++) sqC[c] = 0; const pc = corridorOf(s.cx, K); if (pc >= 0 && s.st.plugBlast[pc]) plugC[pc] = 0; }
    const mult = s.p.glow ? s.p.glow.mult : 1;
    for (const c of a.arriving) {
      const gold = (s.glC ?? -1) === c;
      const w = gold ? mult : 1;
      let outcome: Outcome;
      if (sqC[c] > 0) { outcome = 'trade'; sqC[c] = Math.max(0, sqC[c] - w); }
      else if (plugC[c] > 0) { outcome = 'dig'; plugC[c] = Math.max(0, plugC[c] - w); }
      else if (qC[c] < GT[a.type[c]].cap) { outcome = 'queue'; qC[c]++; }
      else outcome = 'bounce';
      out.push({ type: 'arrive', c, outcome, gold });
    }
    // ---- the in-flight mirror: drop the arrived, append the newly fired (fired from where the cannon is now)
    this.flX.splice(0, a.arriving.length);
    const fired = s.st.shots - a.shots, plinks = s.st.plinks - a.plinks;
    for (let i = 0; i < plinks; i++) out.push({ type: 'plink', x: s.cx });
    const newBodies = s.flT.length - (a.flLen - a.arriving.length);
    for (let i = 0; i < newBodies; i++) {
      const c = s.flC[s.flT.length - newBodies + i];
      this.flX.push(s.cx);
      out.push({ type: 'shot', c, x: s.cx });
    }
    void fired;
    while (this.flX.length > s.flT.length) this.flX.shift();
    while (this.flX.length < s.flT.length) this.flX.unshift(s.cx);
    // ---- emissions
    for (let c = 0; c < 3; c++) {
      if (s.lastEmit[c] !== tick) continue;
      const g = s.type[c];
      const gold = a.qgHead[c] === 1;
      out.push({ type: 'emit', c, g, N: GT[g].N * (gold ? mult : 1), gold });
    }
    // ---- plugs
    for (let c = 0; c < 3; c++) {
      const p0 = s.plug0[c];
      if (!p0 || a.plug[c] <= 0) continue;
      if (s.plug[c] === 0) { out.push({ type: 'plugBreak', c, blast: popped && !!s.st.plugBlast[c] }); continue; }
      const f0 = a.plug[c] / p0, f1 = s.plug[c] / p0;
      if (f0 > 0.66 && f1 <= 0.66) out.push({ type: 'plugCrack', c, level: 1 });
      if (f0 > 0.33 && f1 <= 0.33) out.push({ type: 'plugCrack', c, level: 2 });
    }
    // ---- sorties
    if (a.annC < 0 && s.annC >= 0) out.push({ type: 'horn', c: s.annC, strikeT: s.annT / HZ });
    for (let c = 0; c < 3; c++) {
      if (a.sq[c] === 0 && s.sq[c] > 0) out.push({ type: 'squadStand', c, n: s.sq[c] });
      if (!a.seized[c] && s.seized[c]) out.push({ type: 'seized', c });
      if (a.sq[c] > 0 && s.sq[c] === 0) out.push({ type: 'squadCleared', c, seized: !!a.seized[c] });
    }
    // ---- FEVER
    if (popped) {
      const aim = s.st.popAim[s.st.popAim.length - 1] ?? -1;
      out.push({ type: 'feverPop', aim, blasted: aim >= 0 && a.plug[aim] > 0 && s.plug[aim] === 0 });
    } else if (!a.full && meterFull(s)) out.push({ type: 'feverReady' });
    if (a.feverT > HZ && s.feverT === HZ) out.push({ type: 'stomp' });
    if (a.feverT > 0 && s.feverT === 0) out.push({ type: 'feverEnd' });
    // ---- golden gate
    if (s.p.glow) {
      const tele = Math.round(s.p.glow.tele * HZ);
      const glC = s.glC ?? -1;
      if (a.glC < 0 && glC >= 0) out.push({ type: 'glowBurn', c: glC });
      if (a.glC >= 0 && glC !== a.glC) out.push({ type: 'glowEnd', c: a.glC });
      const nt = s.glNT ?? 0, nc = s.glNC ?? -1;
      // the next glow becomes visible (its flicker starts) `tele` s before it burns
      if (nc >= 0 && nt - tick <= tele && (nt !== a.glNT ? true : a.glNT - a.tick > tele)) out.push({ type: 'glowTele', c: nc, burnT: nt / HZ });
    }
    // ---- stage 2 swing
    if (s.p.swing) {
      if (s.type[0] !== a.type[0]) out.push({ type: 'swing' });
      const warn = 2 * HZ;
      if (s.swingNext - tick <= warn && a.swingNext - a.tick > warn) out.push({ type: 'swingWarn' });
    }
    // ---- the red line
    if (a.f >= K.OVERRUN && s.f < K.OVERRUN) out.push({ type: 'overrun', on: true });
    if (a.f < K.OVERRUN && s.f >= K.OVERRUN) out.push({ type: 'overrun', on: false });
    if (!a.over && s.over) out.push({ type: 'end', win: s.win, reason: s.reason });
  }
}

/** a fresh 31-bit seed per attempt (crypto when available) */
export function freshSeed(stageId: number): number {
  let r = Math.floor(Math.random() * 0x7fffffff);
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); r = a[0] & 0x7fffffff; } catch { /* Math.random fallback */ }
  return (stageId * 1000 + 17 + r) | 0;
}
