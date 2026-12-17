// Steering acceptance (pm_controls section 7): the real InputController driven with synthetic pointer
// streams on fake event targets and a fake clock, ticked like the game (frame() at 30 Hz).
import { describe, expect, it } from 'vitest';
import { InputController, STEER, type InputConfig } from '../src/input/input';
import { laneCentre } from '../src/sim/sim.js';

const W = 440, H = 796; // iPhone 17 Pro Max page
const TRAVEL = (0.6 * W) / 9; // travelPerU at 440 px (29.33 px/u)
const TICK = 1000 / 30;
const TOL = 0.03;

type Fn = (e: unknown) => void;
class Target {
  private h = new Map<string, Fn[]>();
  addEventListener(type: string, fn: EventListenerOrEventListenerObject | null): void {
    if (!fn) return;
    const f: Fn = typeof fn === 'function' ? (fn as Fn) : (e) => fn.handleEvent(e as Event);
    this.h.set(type, [...(this.h.get(type) ?? []), f]);
  }
  emit(type: string, e: unknown): void { for (const f of this.h.get(type) ?? []) f(e); }
}
class El extends Target { getBoundingClientRect() { return { left: 0, top: 0 }; } }

class Rig {
  t = 0;
  private nextTick = TICK;
  el = new El();
  win = new Target();
  doc = new Target();
  inp: InputController;
  ready = false;
  cannon = { x: 220, y: 572 };
  fevers = 0;
  flicks = 0;
  gestures = 0;
  /** 1:1 reference: target must equal base + (fingerX - x0) / TRAVEL while the finger moves */
  ref: { base: number; x0: number } | null = null;
  fingerX = 0;
  maxDev = 0;
  constructor(stageId = 1, startX = -4.5, split?: number[], extra: Partial<InputConfig> = {}) {
    this.inp = new InputController(this.el as unknown as HTMLElement, { win: this.win, doc: this.doc, now: () => this.t, viewW: () => W });
    this.inp.configure({ travelPerU: TRAVEL, stageId, split, cannonPx: () => this.cannon, ready: () => this.ready, pageH: () => H, pageW: () => W, ...extra }, startX);
    this.inp.enabled = true;
    this.inp.onFever = () => { this.fevers++; };
    this.inp.onGesture = () => { this.gestures++; };
  }
  get x() { return this.inp.targetX; }
  private dev() {
    if (this.ref) this.maxDev = Math.max(this.maxDev, Math.abs(this.x - (this.ref.base + (this.fingerX - this.ref.x0) / TRAVEL)));
  }
  /** advance the clock to `ms`, running the 30 Hz sim ticks on the way */
  to(ms: number): void {
    while (this.nextTick <= ms) {
      this.t = this.nextTick;
      const f = this.inp.frame(1 / 30, 0);
      if (f.flick) this.flicks++;
      this.dev();
      this.nextTick += TICK;
    }
    this.t = Math.max(this.t, ms);
  }
  wait(ms: number) { this.to(this.t + ms); }
  private ev(x: number, y: number, extra: object = {}) {
    return { pointerId: 1, pointerType: 'touch', button: 0, clientX: x, clientY: y, target: null, preventDefault() {}, ...extra };
  }
  down(x: number, y: number) { this.fingerX = x; this.el.emit('pointerdown', this.ev(x, y)); }
  move(x: number, y: number, coalesced?: [number, number][]) {
    this.fingerX = x;
    const extra = coalesced ? { getCoalescedEvents: () => coalesced.map(([cx, cy]) => this.ev(cx, cy)) } : {};
    this.win.emit('pointermove', this.ev(x, y, extra));
    this.dev();
  }
  up(x: number, y: number) { this.fingerX = x; this.win.emit('pointerup', this.ev(x, y)); }
  cancel(x: number, y: number) { this.win.emit('pointercancel', this.ev(x, y)); }
}

interface Stream { name: string; every: number; q: number }
const FINE60: Stream = { name: '60 Hz fractional', every: 1000 / 60, q: 0 };
const Q120: Stream = { name: '120 Hz, 1/3 px (3x screen)', every: 1000 / 120, q: 1 / 3 };
const Q120_HALF: Stream = { name: '120 Hz, 1/2 px (2x screen)', every: 1000 / 120, q: 1 / 2 };
const SPARSE70: Stream = { name: 'one event per 70 ms, 1/3 px', every: 70, q: 1 / 3 };

const quant = (x: number, q: number) => (q ? Math.round(x / q) * q : x);

/** Constant-speed horizontal drag of `dist` px at `v` px/s; only position changes are delivered (like a digitizer). */
function drag(rig: Rig, dir: number, dist: number, v: number, s: Stream, y = 0.88 * H): void {
  const x0 = rig.fingerX, t0 = rig.t, dur = (dist / v) * 1000;
  let last = x0;
  for (let k = 1; ; k++) {
    const te = Math.min(t0 + k * s.every, t0 + dur);
    const x = te >= t0 + dur ? x0 + dir * dist : quant(x0 + (dir * v * (te - t0)) / 1000, s.q);
    rig.to(te);
    if (x !== last) { rig.move(x, y); last = x; }
    if (te >= t0 + dur) break;
  }
}

/** One measured move: touch down, optional rest, drag, read the target before any further tick. */
function measure(o: { v: number; dist: number; dir: number; start: number; s: Stream; preRest?: number; stage?: number }) {
  const rig = new Rig(o.stage ?? 1, o.start);
  const x0 = o.dir > 0 ? 60 : 380;
  rig.down(x0, 0.88 * H);
  rig.wait(o.preRest ?? 0);
  rig.ref = { base: rig.x, x0 };
  drag(rig, o.dir, o.dist, o.v, o.s);
  const delta = rig.x - rig.ref.base;
  return { rig, delta, expected: (o.dir * o.dist) / TRAVEL };
}

describe('1:1 steering at every speed (pm_controls 7.1, 7.3, 7.7)', () => {
  const speeds = [1, 3, 8, 15, 30, 50, 80, 150, 300, 600];
  const dists = [20, 120, 250];
  // starts: on a lane centre, and 0.5 u short of one (the old assist pulled these to the centre)
  const starts: [number, number][] = [[1, -4.5], [1, -5.0], [-1, 4.5], [-1, 5.0]];
  for (const s of [FINE60, Q120, Q120_HALF, SPARSE70]) {
    it(`${s.name}: delta = dx / travelPerU within ${TOL} u, never off by more than ${TOL} u during the move`, () => {
      const bad: string[] = [];
      for (const v of speeds) for (const dist of dists) for (const [dir, start] of starts) for (const preRest of [0, 150]) {
        const { rig, delta, expected } = measure({ v, dist, dir, start, s, preRest });
        if (Math.abs(delta - expected) > TOL || rig.maxDev > TOL) bad.push(`v=${v} D=${dist} dir=${dir} start=${start} pre=${preRest}: delta ${delta.toFixed(3)} vs ${expected.toFixed(3)}, maxDev ${rig.maxDev.toFixed(3)}`);
      }
      expect(bad).toEqual([]);
    });
  }

  // pointermove gaps (ms) the page saw on the iPhone 17 Pro Max simulator for real (AXe HID) slow drags, one 1/3 px
  // step each: the cadence is irregular (83 ms, then 184 ms, ...), which a "last gap" rest window gets wrong.
  const DEV_3PX = [83, 200, 84, 100, 100, 83, 83, 184, 83, 84, 166, 100, 83, 167, 100, 83, 84, 100, 183, 100, 67, 83, 183, 84, 83, 167, 83, 83, 150, 84, 66, 150, 84, 150, 83, 150, 67, 167, 66, 83, 150, 84, 167, 100, 66, 167, 66, 184, 66, 84, 166, 67, 167, 83, 83, 167, 100, 83, 84, 183, 100, 117, 83, 83, 167, 83, 84, 166, 84, 83, 167, 83, 83, 167, 83, 84, 183, 83, 100, 84, 100, 100, 216, 84, 100, 100, 100, 83, 200];
  const DEV_1PX = [283, 417, 283, 283, 384, 283, 283, 467, 283, 284, 383, 283, 384, 333, 317, 300, 416, 300, 300, 400, 300, 317, 400];
  for (const [name, gaps, reps] of [['3 px/s', DEV_3PX, 8], ['1 px/s', DEV_1PX, 4]] as const) {
    it(`replay of a device-recorded ${name} drag (irregular 1/3 px steps) stays 1:1 through capture bands`, () => {
      const bad: string[] = [];
      for (const [dir, start] of [[1, -5.6], [1, -5.0], [1, -2.4], [-1, 5.6], [-1, 5.0], [-1, 2.4]]) {
        const rig = new Rig(1, start);
        const x0 = dir > 0 ? 60 : 380;
        rig.down(x0, 700);
        rig.wait(150);
        rig.ref = { base: rig.x, x0 };
        const maxN = Math.min(reps * gaps.length, Math.floor((5.5 - dir * start) * TRAVEL * 3)); // stay inside the clamp
        let n = 0;
        while (n < maxN) { rig.wait(gaps[n % gaps.length]); n++; rig.move(x0 + (dir * n) / 3, 700); }
        const exp = (dir * n) / 3 / TRAVEL;
        if (Math.abs(rig.x - rig.ref.base - exp) > TOL || rig.maxDev > TOL) bad.push(`dir=${dir} start=${start}: delta ${(rig.x - rig.ref.base).toFixed(3)} vs ${exp.toFixed(3)}, maxDev ${rig.maxDev.toFixed(3)}`);
      }
      expect(bad).toEqual([]);
    });
  }

  // Streams recorded on the device under heavy host load that broke the first fix: [gap ms, step in 1/3 px].
  // 8 px/s: 1.67-2.33 px catch-up steps after 184-284 ms stalls; 3 px/s: a 367 ms stall after eight ~100 ms gaps.
  const STALL_8PX: [number, number][] = [[100, 2], [100, 3], [100, 2], [100, 3], [200, 2], [200, 4], [83, 5], [100, 3], [100, 2], [117, 2], [83, 3], [100, 2], [100, 3], [200, 2], [284, 5], [166, 6], [184, 5], [183, 3], [100, 2], [200, 3], [200, 4], [184, 5], [200, 5], [100, 4], [100, 3], [100, 2], [300, 7], [100, 3], [183, 2], [200, 5], [183, 4], [100, 5], [184, 2], [283, 5], [200, 7], [100, 4]];
  const STALL_3PX: [number, number][] = [[100, 1], [100, 1], [100, 1], [100, 1], [83, 1], [101, 1], [116, 1], [100, 1], [367, 2], [100, 2], [117, 1], [83, 1], [200, 1], [100, 1], [100, 1], [100, 1], [100, 1], [100, 1], [100, 1], [100, 1], [200, 1], [200, 1], [100, 2], [100, 1], [117, 1], [100, 1], [100, 1], [116, 1], [100, 1], [334, 2], [200, 2], [116, 2], [184, 1], [100, 1], [216, 1], [184, 2], [99, 2], [117, 1], [100, 1], [200, 1], [184, 1], [116, 2], [417, 2], [100, 2], [100, 1], [200, 1], [200, 2], [133, 2]];
  for (const [name, seq] of [['8 px/s', STALL_8PX], ['3 px/s', STALL_3PX]] as const) {
    it(`replay of a device-recorded ${name} drag with driver stalls (184-417 ms gaps) stays 1:1`, () => {
      const bad: string[] = [];
      for (const [dir, start] of [[1, -5.6], [1, -5.0], [1, -2.4], [-1, 5.6], [-1, 5.0], [-1, 2.4]]) for (let rot = 0; rot < seq.length; rot += 7) {
        const rig = new Rig(1, start);
        const x0 = dir > 0 ? 60 : 380;
        rig.down(x0, 700);
        rig.wait(230);
        rig.ref = { base: rig.x, x0 };
        let q = 0;
        for (let k = 0; k < 3 * seq.length; k++) {
          const [g, s] = seq[(k + rot) % seq.length];
          if (Math.abs(start + (dir * (q + s)) / 3 / TRAVEL) > 5.5) break;
          rig.wait(g); q += s; rig.move(x0 + (dir * q) / 3, 700);
        }
        const exp = (dir * q) / 3 / TRAVEL;
        if (Math.abs(rig.x - rig.ref.base - exp) > TOL || rig.maxDev > TOL) bad.push(`dir=${dir} start=${start} rot=${rot}: delta ${(rig.x - rig.ref.base).toFixed(3)} vs ${exp.toFixed(3)}, maxDev ${rig.maxDev.toFixed(3)}`);
      }
      expect(bad).toEqual([]);
    });
  }

  it('the first move is applied whole (no 3 px dead zone): start loss = 0', () => {
    for (const d of [1, 3, 4, 10, 20, 42]) {
      const rig = new Rig(1, 0);
      rig.down(200, 700);
      rig.move(200 + d, 700);
      expect(rig.x).toBeCloseTo(d / TRAVEL, 9);
    }
  });

  it('quick 20 px flick sideways: 4 events at 300 px/s, and a single sparse event', () => {
    const a = new Rig(1, 0);
    a.down(200, 700);
    for (let i = 1; i <= 4; i++) { a.wait(1000 / 60); a.move(200 + 5 * i, 700); }
    a.up(220, 700);
    expect(a.x).toBeCloseTo(20 / TRAVEL, 6);
    const b = new Rig(1, 0);
    b.down(200, 700); b.wait(70); b.move(180, 700); b.wait(20); b.up(180, 700);
    expect(b.x).toBeCloseTo(-20 / TRAVEL, 6);
  });

  it('pointerup position is applied as the final move', () => {
    const rig = new Rig(1, 0);
    rig.down(100, 700);
    rig.wait(16); rig.move(110, 700);
    rig.wait(16); rig.move(118, 700);
    rig.wait(16); rig.up(124, 700);
    expect(rig.x).toBeCloseTo(24 / TRAVEL, 9);
  });

  it('pointercancel does not apply its position', () => {
    const rig = new Rig(1, 0);
    rig.down(100, 700); rig.wait(16); rig.move(110, 700); rig.wait(16); rig.cancel(0, 0);
    expect(rig.x).toBeCloseTo(10 / TRAVEL, 9);
    expect(rig.inp.down).toBe(false);
  });

  it('coalesced samples are all processed (and the event itself is authoritative)', () => {
    const rig = new Rig(1, 0);
    rig.down(100, 700);
    rig.wait(16);
    rig.move(140, 700, [[105, 700], [112, 700], [121, 700], [131, 700], [140, 700]]);
    expect(rig.x).toBeCloseTo(40 / TRAVEL, 9);
    rig.wait(16);
    rig.move(150, 700, []); // empty list -> fall back to the event
    expect(rig.x).toBeCloseTo(50 / TRAVEL, 9);
    rig.wait(16);
    rig.move(170, 700, [[155, 700], [160, 700]]); // list ends short of the event -> event applied too
    expect(rig.x).toBeCloseTo(70 / TRAVEL, 9);
  });

  it('target is clamped to the sim range and comes back with the finger at once', () => {
    const rig = new Rig(1, 5.0);
    rig.down(100, 700);
    rig.wait(16); rig.move(200, 700); // +3.4 u -> clamp 5.6
    expect(rig.x).toBeCloseTo(5.6, 9);
    rig.wait(16); rig.move(190, 700);
    expect(rig.x).toBeCloseTo(5.6 - 10 / TRAVEL, 9);
  });

  it('touches within 16 px of an edge fire but cannot steer', () => {
    const rig = new Rig(1, 0);
    rig.down(10, 700); rig.wait(16); rig.move(60, 700);
    expect(rig.x).toBe(0);
    expect(rig.inp.down).toBe(true);
  });
});

describe('lane assist only at rest (pm_controls 7.3-7.5)', () => {
  /** fast drag of `px` from x=100, then hold still and sample the target over time */
  function moveThenRest(stage: number, start: number, px: number, split?: number[]) {
    const rig = new Rig(stage, start, split);
    rig.down(200, 700);
    drag(rig, Math.sign(px), Math.abs(px), 300, Q120);
    const tEnd = rig.t, xEnd = rig.x;
    const at = (ms: number) => { rig.to(tEnd + ms); return rig.x; };
    return { rig, xEnd, at };
  }

  it('eases forward to the lane centre, but only after the finger has rested 150 ms', () => {
    // -4.5 + 75 px (2.557 u) = -1.943: lane 1, centre -1.5 is 0.44 u ahead (in the band)
    const { xEnd, at } = moveThenRest(1, -4.5, 75);
    expect(xEnd).toBeCloseTo(-4.5 + 75 / TRAVEL, 6);
    expect(at(STEER.REST_MS - 10)).toBe(xEnd);
    expect(at(1000)).toBeCloseTo(laneCentre(1), 2);
  });

  it('never pulls back against the finger (overshoot past the centre stays where the thumb put it)', () => {
    // -4.5 + 100 px = -1.09: centre -1.5 is behind the motion
    const { xEnd, at } = moveThenRest(1, -4.5, 100);
    expect(at(2000)).toBe(xEnd);
    const l = moveThenRest(1, 4.5, -100); // leftward overshoot past +1.5
    expect(l.at(2000)).toBe(l.xEnd);
  });

  it('outside the 0.6 u band nothing happens', () => {
    const { xEnd, at } = moveThenRest(1, -4.5, 50); // -2.80: lane 1 centre 1.3 u ahead
    expect(at(2000)).toBe(xEnd);
  });

  it('no snap on a fresh touch that has not moved, nor on touch-down jitter', () => {
    const rig = new Rig(1, -1.9);
    rig.down(200, 700);
    rig.wait(2000);
    expect(rig.x).toBe(-1.9);
    rig.move(200.33, 700); // sub-3 px settle toward the centre
    rig.wait(2000);
    expect(rig.x).toBeCloseTo(-1.9 + 0.33 / TRAVEL, 9);
  });

  it('no assist while the finger creeps at 1 px/s right through a capture band', () => {
    const rig = new Rig(1, -2.4);
    rig.down(200, 700);
    rig.ref = { base: rig.x, x0: 200 };
    drag(rig, 1, 20, 1, Q120); // 20 s, passes -2.1 .. -1.72
    expect(rig.maxDev).toBeLessThanOrEqual(TOL);
  });

  it('the assist window starts at the last motion: movement resets it', () => {
    const rig = new Rig(1, -4.5);
    rig.down(200, 700);
    drag(rig, 1, 75, 300, Q120);
    const x1 = rig.x;
    rig.wait(120);
    expect(rig.x).toBe(x1);
    rig.move(rig.fingerX + 1, 700); // moves again just before the window closes
    const x2 = rig.x;
    rig.wait(140);
    expect(rig.x).toBe(x2);
    rig.wait(400);
    expect(rig.x).toBeCloseTo(laneCentre(1), 1);
  });

  it('a rest or a slow creep before a swipe does not delay the assist after the swipe (window back to 150 ms)', () => {
    for (const creepFirst of [false, true]) {
      const rig = new Rig(1, -4.5);
      rig.down(200, 700);
      rig.wait(600); // thumb parked
      if (creepFirst) drag(rig, 1, 2, 3, Q120); // 2 px at 3 px/s (stretches the window while creeping)
      // natural minimum-jerk swipe of 75 px in 250 ms at 120 Hz, 1/3 px quantised
      const x0 = rig.fingerX, t0 = rig.t, mj = (s: number) => 10 * s ** 3 - 15 * s ** 4 + 6 * s ** 5;
      let last = x0;
      for (let k = 1; k <= 30; k++) { rig.to(t0 + (k * 250) / 30); const x = quant(x0 + 75 * mj(k / 30), 1 / 3); if (x !== last) { rig.move(x, 700); last = x; } }
      const xEnd = rig.x, tEnd = rig.t;
      rig.to(tEnd + STEER.REST_MS - 10);
      expect(rig.x).toBe(xEnd);
      rig.to(tEnd + 400);
      expect(Math.abs(rig.x - laneCentre(1))).toBeLessThan(Math.abs(xEnd - laneCentre(1)) * 0.2);
    }
  });

  it('after lift there is no assist', () => {
    const rig = new Rig(1, -4.5);
    rig.down(200, 700);
    drag(rig, 1, 75, 300, Q120);
    rig.up(rig.fingerX, 700);
    const x = rig.x;
    rig.wait(2000);
    expect(rig.x).toBe(x);
  });

  it('stage 3 eases to the good-half centre (lane centre +- 0.65)', () => {
    const split = [1, -1, 1, -1];
    // -4.5 + 60 px = -2.455: lane 1, good half centre -1.5 - 0.65 = -2.15 (0.3 u ahead)
    const { at } = moveThenRest(3, -4.5, 60, split);
    expect(at(1500)).toBeCloseTo(laneCentre(1) - STEER.S3_HALF, 2);
  });

  it('stage 4: assist off', () => {
    const { xEnd, at } = moveThenRest(4, -4.5, 75);
    expect(at(2000)).toBe(xEnd);
  });
});

describe('FEVER gestures (pm_controls 4, 5)', () => {
  function readyRig() { const r = new Rig(1, 0); r.ready = true; return r; }

  it('down-flick fires from the thumb resting zone (y = 88 %) and from mid screen', () => {
    for (const y0 of [0.88 * H, 700, 660, 0.62 * H]) {
      const rig = readyRig();
      rig.down(200, y0);
      for (let i = 1; i <= 3; i++) { rig.wait(33); rig.move(200, y0 + 20 * i); }
      rig.wait(TICK);
      expect(rig.fevers).toBe(1);
      expect(rig.flicks).toBe(1);
      expect(rig.x).toBe(0); // a vertical flick does not steer
    }
  });

  it('a flick of 48 px over 3 coarse 70 ms steps still counts; 40 px or a slow pull does not', () => {
    const a = readyRig(); a.down(200, 700); for (let i = 1; i <= 3; i++) { a.wait(70); a.move(200, 700 + 18 * i); }
    expect(a.fevers).toBe(1);
    const b = readyRig(); b.down(200, 700); for (let i = 1; i <= 2; i++) { b.wait(70); b.move(200, 700 + 20 * i); }
    expect(b.fevers).toBe(0);
    const c = readyRig(); c.down(200, 650); for (let i = 1; i <= 10; i++) { c.wait(70); c.move(200, 650 + 10 * i); }
    expect(c.fevers).toBe(0);
  });

  it('a held, resting thumb flicks with ONE coarse downward step (R1 device finding); 40 px or a diagonal does not', () => {
    const a = readyRig(); a.down(200, 700); a.wait(100); a.move(210, 700); a.wait(1200); a.move(210, 760); a.wait(TICK);
    expect(a.fevers).toBe(1);
    const b = readyRig(); b.down(200, 700); b.wait(100); b.move(210, 700); b.wait(1200); b.move(210, 740); b.wait(TICK);
    expect(b.fevers).toBe(0);
    const c = readyRig(); c.down(200, 700); c.wait(100); c.move(210, 700); c.wait(1200); c.move(250, 760); c.wait(TICK);
    expect(c.fevers).toBe(0);
  });

  it('only when READY', () => {
    const rig = new Rig(1, 0);
    rig.down(200, 700); for (let i = 1; i <= 3; i++) { rig.wait(33); rig.move(200, 700 + 20 * i); }
    expect(rig.fevers).toBe(0);
  });

  it('sloppy steering drags and thumb re-grips never trigger it (the reviewer 12 cases)', () => {
    let fired = 0;
    const ys = [560, 600, 700, 640, 520, 680, 600, 700];
    for (let k = 0; k < 8; k++) {
      const rig = readyRig();
      const cx = 220;
      rig.down(cx, ys[k]);
      for (let i = 1; i <= 5; i++) { rig.wait(70); rig.move(Math.max(30, Math.min(410, cx + (k % 2 ? -1 : 1) * 30 * i)), ys[k] + 8 * i); }
      rig.wait(200); rig.up(rig.fingerX, ys[k] + 40);
      fired += rig.fevers;
    }
    for (let k = 0; k < 4; k++) {
      const rig = readyRig();
      rig.down(220, 450); rig.wait(500);
      rig.wait(70); rig.move(224, 480); rig.wait(70); rig.move(228, 510); rig.wait(200); rig.up(228, 510);
      fired += rig.fevers;
    }
    // fast natural drags with sag at 120 Hz, both directions, from the thumb zone
    for (const [dist, ms, sag] of [[150, 250, 40], [250, 300, 60], [100, 150, 30]] as const) for (const dir of [1, -1]) {
      const rig = readyRig();
      const x0 = dir > 0 ? 60 : 380;
      rig.down(x0, 680);
      for (let i = 1, n = Math.round(ms / (1000 / 120)); i <= n; i++) { rig.wait(1000 / 120); const s = i / n; rig.move(x0 + dir * dist * s, 680 + sag * Math.sin(Math.PI * s * 0.5)); }
      rig.up(rig.fingerX, 680 + sag);
      fired += rig.fevers;
    }
    expect(fired).toBe(0);
  });

  it('ring tap: a quick tap on the cannon fires FEVER on pointerup', () => {
    const rig = readyRig();
    rig.down(225, 590);
    rig.wait(60); rig.up(225, 590);
    rig.wait(TICK);
    expect(rig.fevers).toBe(1);
    expect(rig.flicks).toBe(1);
  });

  it('ring candidate does not suppress steering: the first pixels steer, a drag from the ring is 1:1 and fires nothing', () => {
    const rig = readyRig();
    rig.down(220, 580);
    rig.wait(16); rig.move(226, 580);
    expect(rig.x).toBeCloseTo(6 / TRAVEL, 9);
    for (let i = 1; i <= 10; i++) { rig.wait(16); rig.move(226 + 3.4 * i, 580); }
    rig.wait(16); rig.up(260, 580);
    expect(rig.x).toBeCloseTo(40 / TRAVEL, 9);
    expect(rig.fevers).toBe(0);
  });

  it('ring tap needs < 250 ms, < 10 px, and a start within 44 px of the cannon', () => {
    const slow = readyRig(); slow.down(225, 590); slow.wait(300); slow.up(225, 590);
    const far = readyRig(); far.down(225, 640); far.wait(60); far.up(225, 640);
    const moved = readyRig(); moved.down(225, 590); moved.wait(30); moved.move(237, 590); moved.wait(30); moved.up(224, 590);
    expect([slow.fevers, far.fevers, moved.fevers]).toEqual([0, 0, 0]);
  });
});

describe('onGesture hook', () => {
  it('is called synchronously at the start of pointerdown and pointerup, even when input is disabled; not on cancel', () => {
    const rig = new Rig(1, 0);
    rig.inp.enabled = false;
    rig.down(200, 700);
    expect(rig.gestures).toBe(1);
    rig.up(200, 700);
    expect(rig.gestures).toBe(2);
    rig.inp.enabled = true;
    let seenDown: boolean | null = null;
    rig.inp.onGesture = () => { seenDown = rig.inp.down; rig.gestures++; };
    rig.down(200, 700);
    expect(seenDown).toBe(false); // ran before the handler did its work
    rig.cancel(200, 700);
    expect(rig.gestures).toBe(3);
  });

  it('a throwing hook does not break steering', () => {
    const rig = new Rig(1, 0);
    rig.inp.onGesture = () => { throw new Error('boom'); };
    rig.down(200, 700); rig.wait(16); rig.move(230, 700); rig.up(230, 700);
    expect(rig.x).toBeCloseTo(30 / TRAVEL, 9);
  });
});

describe('stale pointer takeover (D9)', () => {
  const evt = (id: number, x: number, y: number, extra: object = {}) =>
    ({ pointerId: id, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y, target: null, preventDefault() {}, ...extra });

  it('a pointerup that never arrives: a new primary pointerdown after 1 s of silence steers again', () => {
    const rig = new Rig(4, 0);
    rig.el.emit('pointerdown', evt(1, 200, 700));
    rig.wait(20); rig.win.emit('pointermove', evt(1, 230, 700));
    const x1 = rig.x;
    rig.wait(900);
    // 0.9 s of silence: not stale yet, a new primary pointer is still ignored
    rig.el.emit('pointerdown', evt(2, 100, 700));
    rig.wait(20); rig.win.emit('pointermove', evt(2, 130, 700));
    expect(rig.x).toBeCloseTo(x1, 9);
    rig.wait(300); // > 1 s since the last event of pointer 1
    rig.el.emit('pointerdown', evt(2, 100, 700));
    rig.wait(20); rig.win.emit('pointermove', evt(2, 130, 700));
    expect(rig.x).toBeCloseTo(x1 + 30 / TRAVEL, 9);
    // the dead pointer's late events are ignored
    rig.win.emit('pointermove', evt(1, 400, 700));
    expect(rig.x).toBeCloseTo(x1 + 30 / TRAVEL, 9);
    rig.win.emit('pointerup', evt(2, 130, 700));
    expect(rig.inp.down).toBe(false);
  });

  it('lostpointercapture of the active pointer lets the next primary pointerdown take over at once', () => {
    const rig = new Rig(4, 0);
    rig.el.emit('pointerdown', evt(1, 200, 700));
    rig.wait(20); rig.win.emit('pointermove', evt(1, 215, 700));
    const x1 = rig.x;
    rig.win.emit('lostpointercapture', evt(1, 215, 700));
    rig.wait(40); rig.win.emit('pointermove', evt(1, 225, 700)); // steering continues until the takeover
    expect(rig.x).toBeCloseTo(x1 + 10 / TRAVEL, 9);
    const x2 = rig.x;
    rig.wait(40);
    rig.el.emit('pointerdown', evt(2, 100, 700));
    rig.wait(20); rig.win.emit('pointermove', evt(2, 120, 700));
    expect(rig.x).toBeCloseTo(x2 + 20 / TRAVEL, 9);
  });

  it('a second finger (non-primary) while the first is live is ignored, even after 1 s of silence', () => {
    const rig = new Rig(4, 0);
    rig.el.emit('pointerdown', evt(1, 200, 700));
    rig.wait(20); rig.win.emit('pointermove', evt(1, 230, 700));
    const x1 = rig.x;
    rig.wait(20);
    rig.el.emit('pointerdown', evt(2, 100, 700, { isPrimary: false }));
    rig.win.emit('pointermove', evt(2, 150, 700, { isPrimary: false }));
    expect(rig.x).toBeCloseTo(x1, 9);
    rig.wait(1500); // resting finger: silent, but the second finger is never primary
    rig.el.emit('pointerdown', evt(3, 100, 700, { isPrimary: false }));
    rig.win.emit('pointermove', evt(3, 150, 700, { isPrimary: false }));
    expect(rig.x).toBeCloseTo(x1, 9);
    rig.win.emit('pointermove', evt(1, 245, 700));
    expect(rig.x).toBeCloseTo(x1 + 15 / TRAVEL, 9);
  });

  it('a live, moving first finger keeps its touch against a second primary pointerdown', () => {
    const rig = new Rig(4, 0);
    rig.el.emit('pointerdown', evt(1, 200, 700));
    for (let i = 1; i <= 10; i++) { rig.wait(100); rig.win.emit('pointermove', evt(1, 200 + i * 5, 700)); }
    const x1 = rig.x;
    rig.el.emit('pointerdown', evt(2, 50, 700)); // primary flag set, but pointer 1 spoke 0 ms ago
    rig.win.emit('pointermove', evt(2, 90, 700));
    expect(rig.x).toBeCloseTo(x1, 9);
  });
});

describe('v3: FEVER again and again with the thumb held down (rearmFlick)', () => {
  /** one down-flick of 80 px in 4 steps from a resting thumb, then the thumb creeps back up (no gesture) */
  function flick(rig: Rig, y0: number) {
    for (let i = 1; i <= 4; i++) { rig.wait(33); rig.move(rig.fingerX, y0 + 20 * i); }
    rig.wait(TICK);
    for (let i = 1; i <= 8; i++) { rig.wait(120); rig.move(rig.fingerX, y0 + 80 - 10 * i); }
  }
  /** the sim spends the meter at the pop and refills it later */
  function spendAndRefill(rig: Rig) { rig.ready = false; rig.wait(3000); rig.ready = true; rig.wait(200); }

  it('one continuous touch pops FEVER three times', () => {
    let rejected = 0;
    const rig = new Rig(4, 0, undefined, { rearmFlick: true, onFlickReject: () => { rejected++; } });
    rig.ready = true;
    rig.down(220, 640);
    rig.wait(300);
    for (let k = 1; k <= 3; k++) {
      flick(rig, 640);
      expect(rig.fevers).toBe(k);
      expect(rig.flicks).toBe(k);
      spendAndRefill(rig);
    }
    expect(rig.inp.down).toBe(true); // never lifted
    expect(rejected).toBe(0); // the tail of an accepted stroke is not a refused flick
  });

  it('one stroke never fires twice: still ready (not yet spent) -> the same touch cannot pop again', () => {
    let rejected = 0;
    const rig = new Rig(4, 0, undefined, { rearmFlick: true, onFlickReject: () => { rejected++; } });
    rig.ready = true;
    rig.down(220, 640);
    rig.wait(300);
    flick(rig, 640);
    flick(rig, 640); // the meter was never spent: refused
    expect(rig.fevers).toBe(1);
    expect(rejected).toBe(1);
  });

  it('a flick while FEVER is not ready is refused and counted (telemetry), and fires nothing', () => {
    let rejected = 0;
    const rig = new Rig(4, 0, undefined, { rearmFlick: true, onFlickReject: () => { rejected++; } });
    rig.down(220, 640);
    rig.wait(300);
    flick(rig, 640);
    expect(rig.fevers).toBe(0);
    expect(rejected).toBe(1);
  });

  it('the ring tap still works as before', () => {
    const rig = new Rig(4, 0, undefined, { rearmFlick: true });
    rig.ready = true;
    rig.down(225, 590);
    rig.wait(60); rig.up(225, 590);
    rig.wait(TICK);
    expect(rig.fevers).toBe(1);
  });

  it('without rearmFlick (the live game) the second flick of a held touch still does nothing', () => {
    const rig = new Rig(1, 0);
    rig.ready = true;
    rig.down(220, 640);
    rig.wait(300);
    flick(rig, 640);
    spendAndRefill(rig);
    flick(rig, 640);
    expect(rig.fevers).toBe(1);
  });
});
