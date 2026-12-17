// @ts-nocheck -- the sim3 module is plain JS (like src/sim, excluded from tsc); this file only drives it.
// Gate Rush v3 headless sim (src/sim3): rule and determinism checks. Fast; the bot tables live in `npm run sim3:ci`.
import { describe, it, expect } from 'vitest';
import { createStage, step, stateHash, cloneState, result, corridorOf, meterFull, members, redTotal, CX, GT, K0 } from '../src/sim3/sim.js';
import { STAGES } from '../src/sim3/stages.js';
import { play, seedOf } from '../src/sim3/run.js';
import { LAZY } from '../src/sim3/bots.js';

const fire = (c, pop = false) => ({ touch: true, x: CX[c], pop });
const run = (s, n, inp) => { for (let i = 0; i < n && !s.over; i++) step(s, typeof inp === 'function' ? inp(s) : inp); return s; };

describe('sim3 determinism', () => {
  it('same seed gives the same hash, other seeds differ', () => {
    for (const st of [1, 2, 3]) {
      const a = play(st, LAZY['biggest-open'], 4), b = play(st, LAZY['biggest-open'], 4), c = play(st, LAZY['biggest-open'], 5);
      expect(a.hash).toBe(b.hash);
      expect(a.time).toBe(b.time);
      expect(c.hash).not.toBe(a.hash);
    }
  });
  it('cloneState continues identically', () => {
    const s = createStage(3, seedOf(3, 7));
    run(s, 600, (x) => fire(x.plug[0] > 0 ? 0 : 1));
    const c = cloneState(s);
    run(s, 900, fire(1)); run(c, 900, fire(1));
    expect(stateHash(c)).toBe(stateHash(s));
  });
});

describe('sim3 rules (DIRECTION 2.3)', () => {
  it('counts are integers and the army only grows through gates', () => {
    const s = createStage(1, 11);
    run(s, 900, fire(1));
    for (const v of [s.A, s.Rn, s.Rg, ...s.q, ...s.plug, ...s.sq]) expect(Number.isInteger(v)).toBe(true);
    expect(s.st.gateOut[1]).toBeGreaterThan(0);
  });
  it('plug HP varies per attempt within the stage spread', () => {
    const p = STAGES[1];
    for (let k = 0; k < 40; k++) {
      const s = createStage(1, seedOf(1, k));
      expect(s.plug[0]).toBeGreaterThanOrEqual(Math.floor(p.plug[0] * (1 - p.plugVar)));
      expect(s.plug[0]).toBeLessThanOrEqual(Math.ceil(p.plug[0] * (1 + p.plugVar)));
    }
  });
  it('the stream is 6 bodies/s and nothing multiplies behind a plug', () => {
    const s = createStage(1, 3, { params: { ...STAGES[1], sortie: null } });
    run(s, 300, fire(2)); // 10 s into the x999 plug (well over 100 HP)
    expect(s.st.shots).toBeGreaterThanOrEqual(59);
    expect(s.st.shots).toBeLessThanOrEqual(61);
    expect(s.plug[2]).toBeGreaterThan(0);
    expect(s.st.gateOut[2]).toBe(0);
    expect(s.st.dug[2]).toBe(s.st.shots - s.flT.length);
  });
  it('x20 alone can never fill FEVER (any single gate supplies at most part of the meter)', () => {
    const s = createStage(1, 5, { params: { ...STAGES[1], sortie: null } });
    run(s, 30 * 60, fire(1));
    expect(s.mg[1]).toBeLessThanOrEqual(Math.round(K0.FEVER_GATE_CAP * K0.FEVER_FILL));
    expect(meterFull(s)).toBe(false);
  });
  it('the FEVER pop blasts only the plug under the cannon and clears every squad', () => {
    const s = createStage(1, 9);
    const capU = Math.round(K0.FEVER_GATE_CAP * K0.FEVER_FILL);
    s.mg = [capU, capU, 0]; s.cx = s.tx = CX[2];
    s.sq[1] = 20; s.Rn -= 20;
    const r0 = redTotal(s);
    step(s, fire(2, true));
    expect(s.feverT).toBeGreaterThan(0);
    expect(s.plug[2]).toBe(0);
    expect(s.plug[0]).toBeGreaterThan(0);
    expect(s.sq[1]).toBe(0);
    expect(redTotal(s)).toBeLessThanOrEqual(r0 - 20 + STAGES[1].rho);
  });
  it('a squad halts its gate and is seized only when left 9 s; seized costs twice the bodies', () => {
    const s = createStage(1, 13, { params: { ...STAGES[1], sortie: null } });
    s.sq[1] = 30; s.Rn -= 30; s.q[1] = 5;
    run(s, 8 * 30, fire(0));
    expect(s.seized[1]).toBe(0);
    expect(s.q[1]).toBe(5); // halted
    run(s, 2 * 30, fire(0));
    expect(s.seized[1]).toBe(1);
    expect(s.sq[1]).toBe(60);
    expect(members(s, 1)).toBe(30);
  });
  it('the seize clock stops while the squad is being hit', () => {
    const s = createStage(1, 13, { params: { ...STAGES[1], sortie: null } });
    s.sq[1] = 200; s.Rn -= 200;
    run(s, 15 * 30, fire(1));
    expect(s.seized[1]).toBe(0);
  });
  it('overrun (front below the gate row) doubles every gate time', () => {
    const mk = (f) => { const s = createStage(1, 21, { params: { ...STAGES[1], sortie: null } }); s.f = f; s.q[1] = 12; return s; };
    const a = mk(0.6), b = mk(0.25);
    for (let i = 0; i < 60; i++) { step(a, { touch: false, x: 0 }); b.f = 0.25; step(b, { touch: false, x: 0 }); }
    expect(12 - a.q[1]).toBe(10); // 2 s at tau 0.2
    expect(12 - b.q[1]).toBe(5); // doubled
  });
  it('corridors: centre, sides, wall bands plink', () => {
    expect(corridorOf(0)).toBe(1); expect(corridorOf(-4.3)).toBe(0); expect(corridorOf(4.3)).toBe(2);
    expect(corridorOf(2.15)).toBe(-1); expect(corridorOf(-1.8)).toBe(-1);
    expect(GT.map((g) => g.N)).toEqual([99, 20, 999]);
  });
  it('doing nothing never loses before 20 s', () => {
    for (const st of [1, 2, 3]) for (let k = 0; k < 10; k++) expect(play(st, LAZY.nothing, k).time).toBeGreaterThanOrEqual(20);
  });
  it('result() reports stars with reasons', () => {
    const r = play(1, LAZY['biggest-open'], 1);
    expect(r).toHaveProperty('starConds');
    expect(result(createStage(1, 1)).stars).toBe(0);
  });
});
