// Derives presentation events by diffing the sim state across one tick.
// The sim (sim.js) is the balance contract and emits nothing itself, so everything the player sees/hears
// is reconstructed here from public state: body ids, lane masses/fronts, wall hp, jackpot charges, meter, hearts.
import { K, laneOf, laneCentre, tbOf, redMult, lastStand, rallied } from '../sim/sim.js';
import type { SimState, SimResult } from '../sim/sim';

export type Tier = 0 | 1 | 2;

export type GameEvent =
  | { type: 'shot'; n: number; x: number }
  | { type: 'gate'; lane: number; N: number; k: number; fever: boolean; x: number }
  | { type: 'div'; lane: number; x: number }
  | { type: 'wallHit'; lane: number; wall: number; hp: number; hp0: number; dmg: number }
  | { type: 'wallCrack'; lane: number; wall: number; level: 1 | 2 }
  | { type: 'wallBreak'; lane: number; wall: number }
  | { type: 'jackpotOpen'; lane: number; M: number; z: number }
  | { type: 'jackpotUse'; lane: number; M: number; used: number; ch: number; ch0: number; units: number }
  | { type: 'soldOut'; lane: number; M: number }
  | { type: 'redPop'; lane: number; d: number; x: number; xs: number[]; spill: boolean }
  | { type: 'frontPush'; lane: number; from: number; to: number }
  | { type: 'laneTier'; lane: number; tier: Tier; prev: Tier }
  | { type: 'breachStart' | 'breachEnd'; lane: number }
  | { type: 'heartLost'; hearts: number }
  /** M3: the NEXT tempo wave was just announced (3 s early); rush / sleep = lanes that WILL newly rush / newly sleep */
  | { type: 'tempoAnnounce'; rush: number[]; sleep: number[]; next: number }
  /** M3: the announced wave took effect (lists = lanes that now rush / sleep, whole vector) */
  | { type: 'tempoChange'; rush: number[]; sleep: number[] }
  /** M3 LAST STAND: the front of `lane` crossed the line inward / left it (pushed back or cleared); canRally = its walls are dug */
  | { type: 'lastStandEnter'; lane: number; canRally: boolean }
  | { type: 'lastStandExit'; lane: number }
  /** M3: 0.6-0.75 s of held fire made the lane RALLIED (x3 shove) */
  | { type: 'rallied'; lane: number }
  /** M3 (S4/S5): the front broke through the line and it cost a heart (z = sim z of the line) */
  | { type: 'lineBreak'; lane: number; z: number; cost: number }
  | { type: 'surge' }
  | { type: 'rage'; mult: number }
  | { type: 'feverReady' }
  | { type: 'feverStart' }
  | { type: 'feverEnd' }
  | { type: 'stomp'; lane: number; dmg: number }
  | { type: 'laneCleared'; lane: number }
  | { type: 'win' | 'lose'; result: SimResult };

/** tempo class of a lane multiplier: 0 normal, 1 rushing (>= 1.6), 2 sleeping (< 0.6) */
export const RUSH_AT = 1.6, SLEEP_AT = 0.6;
export function tempoClass(m: number): 0 | 1 | 2 {
  return m >= RUSH_AT ? 1 : m < SLEEP_AT ? 2 : 0;
}

/** the lane's walls are dug (an un-dug lane cannot rally, see sim lsOk) */
export function canRally(s: SimState, i: number): boolean {
  return !s.p.ls || !s.p.ls.dug || s.lanes[i].walls.every((w) => w.hp <= 0);
}

export function tierOf(tb: number): Tier {
  return tb > 14 ? 0 : tb >= 7 ? 1 : 2;
}

interface LaneSnap { m: number; f: number; cleared: boolean; hp: number[]; ch: number; tier: Tier; breached: boolean; ls: boolean; rallied: boolean; lsCool: number }

/** Per-tick snapshot of everything the differ needs (cheap: no body copies except a position map). */
export class EventDiffer {
  private lanes: LaneSnap[] = [];
  private maxId = 0;
  private hearts = 0;
  private meter = 0;
  private fever = false;
  private surge = false;
  private rageStep = -1;
  private bodyPos = new Map<number, { x: number; z: number; w: number }>();
  private over = false;
  private tmNext = 0;
  private tmAct: number[] = [1, 1, 1, 1];

  reset(s: SimState): void {
    this.capture(s);
    this.over = false;
    this.rageStep = -1;
  }

  /** Remember state before step(). */
  capture(s: SimState): void {
    this.lanes = s.lanes.map((L, i) => ({
      m: L.m, f: L.f, cleared: L.cleared, hp: L.walls.map((w) => w.hp), ch: L.jp ? L.jp.ch : 0,
      tier: L.cleared ? 0 : tierOf(tbOf(s, i)), breached: !L.cleared && L.f <= K.BREACH,
      ls: lastStand(s, i), rallied: rallied(s, i) && canRally(s, i), lsCool: L.lsCool ?? -1,
    }));
    this.tmNext = s.tmNext;
    for (let i = 0; i < 4; i++) this.tmAct[i] = s.tmAct[i];
    this.maxId = s.nextId - 1;
    this.hearts = s.hearts;
    this.meter = s.meter;
    this.fever = s.fever.active;
    const t = s.t;
    this.surge = t >= s.p.ts && t < s.p.ts + K.SURGE_DUR;
    this.bodyPos.clear();
    for (const b of s.bodies) this.bodyPos.set(b.id, { x: b.x, z: b.z, w: b.w });
  }

  /** Diff after step(); pushes events into `out`. */
  diff(s: SimState, out: GameEvent[]): void {
    const p = s.p;
    // --- new bodies: shots, gate fans, jackpot fans
    let shots = 0, shotX = 0;
    const gateK = [0, 0, 0, 0], gateX = [0, 0, 0, 0];
    const alive = new Set<number>();
    for (const b of s.bodies) {
      alive.add(b.id);
      if (b.id <= this.maxId) continue;
      if (!b.gp) { shots++; shotX += b.x; continue; } // spawned this tick (already moved once)
      if (b.z === K.GATE_Z) { const l = laneOf(b.x); gateK[l]++; gateX[l] += b.x; }
    }
    if (shots) out.push({ type: 'shot', n: shots, x: shotX / shots });
    for (let i = 0; i < 4; i++) {
      if (!gateK[i]) continue;
      const N = s.fever.active ? Math.ceil(1.5 * p.N[i]) : p.N[i];
      out.push({ type: 'gate', lane: i, N, k: gateK[i], fever: s.fever.active, x: gateX[i] / gateK[i] });
    }
    // --- vanished bodies: front hits (for pop positions) and /2 losses
    const frontXs: number[][] = [[], [], [], []];
    const step = K.BODY_SPEED / 30;
    for (const [id, b] of this.bodyPos) {
      if (alive.has(id)) continue;
      const lane = laneOf(b.x);
      const prev = this.lanes[lane];
      if (p.gateType === 'split' && b.z < K.GATE_Z && b.z + step >= K.GATE_Z && prev.f > K.GATE_Z && b.w === 1) {
        const sd = p.split![lane];
        if ((b.x - laneCentre(lane)) * sd < 0) { out.push({ type: 'div', lane, x: b.x }); continue; }
      }
      if (b.z + step >= prev.f - 0.01) frontXs[lane].push(b.x);
    }
    // --- lanes
    for (let i = 0; i < 4; i++) {
      const L = s.lanes[i], P = this.lanes[i];
      // walls
      L.walls.forEach((w, wi) => {
        const before = P.hp[wi];
        if (w.hp < before) {
          out.push({ type: 'wallHit', lane: i, wall: wi, hp: w.hp, hp0: w.hp0, dmg: before - w.hp });
          const f0 = before / w.hp0, f1 = w.hp / w.hp0;
          if (f0 > 2 / 3 && f1 <= 2 / 3 && w.hp > 0) out.push({ type: 'wallCrack', lane: i, wall: wi, level: 1 });
          if (f0 > 1 / 3 && f1 <= 1 / 3 && w.hp > 0) out.push({ type: 'wallCrack', lane: i, wall: wi, level: 2 });
          if (w.hp <= 0) out.push({ type: 'wallBreak', lane: i, wall: wi });
        }
      });
      // jackpot
      if (L.jp && L.jp.ch < P.ch) {
        const used = P.ch - L.jp.ch;
        if (P.ch === L.jp.ch0) out.push({ type: 'jackpotOpen', lane: i, M: L.jp.M, z: L.jp.z });
        out.push({ type: 'jackpotUse', lane: i, M: L.jp.M, used, ch: L.jp.ch, ch0: L.jp.ch0, units: used * L.jp.M });
        if (L.jp.ch === 0) out.push({ type: 'soldOut', lane: i, M: L.jp.M });
      }
      // damage / pushes
      const d = P.m - L.m;
      if (d > 1e-6) {
        const xs = frontXs[i];
        out.push({ type: 'redPop', lane: i, d, x: xs.length ? xs[0] : laneCentre(i), xs, spill: xs.length === 0 });
      }
      if (!L.cleared && L.f > P.f + 1e-6) out.push({ type: 'frontPush', lane: i, from: P.f, to: L.f });
      if (L.cleared && !P.cleared) out.push({ type: 'laneCleared', lane: i });
      // tiers / breach
      const tier = L.cleared ? 0 : tierOf(tbOf(s, i));
      if (!L.cleared && tier !== P.tier) out.push({ type: 'laneTier', lane: i, tier, prev: P.tier });
      const br = !L.cleared && L.f <= K.BREACH;
      if (br && !P.breached) out.push({ type: 'breachStart', lane: i });
      if (!br && P.breached) out.push({ type: 'breachEnd', lane: i });
    }
    // --- M3: tempo waves, LAST STAND, the line break
    if (p.tempo) {
      if (s.tmNext > 0 && this.tmNext <= 0) {
        const rush: number[] = [], sleep: number[] = [];
        for (let i = 0; i < 4; i++) {
          const c = tempoClass(s.tmShow[i]);
          if (c !== tempoClass(this.tmAct[i])) (c === 1 ? rush : c === 2 ? sleep : null)?.push(i);
        }
        out.push({ type: 'tempoAnnounce', rush, sleep, next: s.tmNext });
      } else if (s.tmNext <= 0 && this.tmNext > 0 && s.t < p.tr - p.tempo.fade) {
        const rush: number[] = [], sleep: number[] = [];
        for (let i = 0; i < 4; i++) { const c = tempoClass(s.tmShow[i]); if (c === 1) rush.push(i); else if (c === 2) sleep.push(i); }
        out.push({ type: 'tempoChange', rush, sleep });
      }
    }
    if (p.ls) {
      for (let i = 0; i < 4; i++) {
        const L = s.lanes[i], P = this.lanes[i];
        const ls = lastStand(s, i);
        if (ls && !P.ls) out.push({ type: 'lastStandEnter', lane: i, canRally: canRally(s, i) });
        else if (!ls && P.ls) out.push({ type: 'lastStandExit', lane: i });
        if (rallied(s, i) && canRally(s, i) && !P.rallied) out.push({ type: 'rallied', lane: i });
        if (p.ls.entry && (L.lsCool ?? -1) !== P.lsCool && L.inLs) out.push({ type: 'lineBreak', lane: i, z: p.ls.line, cost: p.ls.entry });
      }
    }
    // --- hearts (a heart "pops" each time the integer ceiling drops)
    if (Math.ceil(s.hearts - 1e-9) < Math.ceil(this.hearts - 1e-9)) out.push({ type: 'heartLost', hearts: s.hearts });
    // --- surge / rage
    const t = s.t;
    const surgeNow = t >= p.ts && t < p.ts + K.SURGE_DUR;
    if (surgeNow && !this.surge) out.push({ type: 'surge' });
    if (t >= p.tr) {
      const stepN = Math.floor((t - p.tr) / 5); // +0.5x every 5 s
      if (stepN > this.rageStep) { this.rageStep = stepN; out.push({ type: 'rage', mult: redMult(s) }); }
    }
    // --- fever
    if (!this.fever && s.fever.active) out.push({ type: 'feverStart' });
    if (this.fever && !s.fever.active) {
      out.push({ type: 'feverEnd' });
      const lane = laneOf(s.cannon.x);
      const dm = this.lanes[lane].m - s.lanes[lane].m;
      out.push({ type: 'stomp', lane, dmg: Math.max(0, dm) });
    }
    if (!s.fever.active && s.meter >= s.meterCap && this.meter < s.meterCap) out.push({ type: 'feverReady' });
    // --- end
    if (s.over && !this.over) {
      this.over = true;
      // result() is computed by the caller; it fills `result` before dispatch.
      out.push({ type: s.win ? 'win' : 'lose', result: null as unknown as SimResult });
    }
  }
}
