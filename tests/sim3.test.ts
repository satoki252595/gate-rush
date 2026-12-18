// @ts-nocheck -- the sim3 module is plain JS (like src/sim, excluded from tsc); this file only drives it.
// Gate Rush v3 headless sim (src/sim3): rule, interface and determinism checks. Fast; the tables live in `npm run sim3:ci`.
import { describe, it, expect } from 'vitest';
import { createStage, step, stateHash, cloneState, result, view, corridorOf, meterFull, members, redTotal, CX, GT, K0 } from '../src/sim3/sim.js';
import { STAGES } from '../src/sim3/stages.js';
import { play, seedOf } from '../src/sim3/run.js';
import { LAZY } from '../src/sim3/bots.js';
import { human } from '../src/sim3/human.js';

const fire = (c, pop = false) => ({ touch: true, x: CX[c], pop });
const run = (s, n, inp) => { for (let i = 0; i < n && !s.over; i++) step(s, typeof inp === 'function' ? inp(s) : inp); return s; };
const quiet = (st, extra = {}) => ({ params: { ...STAGES[st], sortie: null, glow: null, ...extra } });

describe('sim3 determinism', () => {
  it('same seed gives the same hash, other seeds differ', () => {
    for (const st of [1, 2, 3]) {
      const f = (k) => human({ seed: k });
      const a = play(st, f, 4), b = play(st, f, 4), c = play(st, f, 5);
      expect(a.hash).toBe(b.hash);
      expect(a.time).toBe(b.time);
      expect(c.hash).not.toBe(a.hash);
    }
  });
  it('cloneState continues identically, and events do not change the game', () => {
    const s = createStage(3, seedOf(3, 7));
    run(s, 600, (x) => fire(x.plug[0] > 0 ? 0 : 1));
    const c = cloneState(s);
    run(s, 900, fire(1)); run(c, 900, fire(1));
    expect(stateHash(c)).toBe(stateHash(s));
    const e1 = createStage(1, 99, { events: true }), e0 = createStage(1, 99, { events: false });
    run(e1, 1500, fire(1)); run(e0, 1500, fire(1));
    expect(stateHash(e1)).toBe(stateHash(e0));
  });
});

describe('sim3 scale x3 (P1c decision 2)', () => {
  it('the stream is 18 bodies/s, queues and plugs are x3', () => {
    const s = createStage(1, 3, quiet(1));
    expect(s.gt.map((g) => g.cap)).toEqual([30, 36, 24]);
    expect(GT.map((g) => g.N)).toEqual([99, 20, 999]);
    expect(s.plug[2]).toBeGreaterThanOrEqual(Math.floor(160 * 3 * 0.88));
    run(s, 300, fire(2)); // 10 s into the x999 plug
    expect(s.st.shots).toBeGreaterThanOrEqual(179);
    expect(s.st.shots).toBeLessThanOrEqual(181);
    expect(s.st.gateOut[2]).toBe(0);
  });
  it('SCALE 1 is the 6 bodies/s game', () => {
    const s = createStage(1, 3, { ...quiet(1), K: { SCALE: 1 } });
    run(s, 300, fire(2));
    expect(s.st.shots).toBeGreaterThanOrEqual(59);
    expect(s.st.shots).toBeLessThanOrEqual(61);
    expect(s.gt.map((g) => g.cap)).toEqual([10, 12, 8]);
  });
});

describe('sim3 rules', () => {
  it('counts are integers and the army only grows through gates', () => {
    const s = createStage(1, 11);
    run(s, 900, fire(1));
    for (const v of [s.A, s.Rn, s.Rg, ...s.q, ...s.plug, ...s.sq]) expect(Number.isInteger(v)).toBe(true);
    expect(s.st.gateOut[1]).toBeGreaterThan(0);
  });
  it('x20 alone can never fill FEVER (any single gate supplies at most 60% of the meter)', () => {
    const s = createStage(1, 5, quiet(1));
    run(s, 30 * 60, fire(1));
    expect(s.mg[1]).toBeLessThanOrEqual(Math.round(K0.FEVER_GATE_CAP * s.FILL));
    expect(meterFull(s)).toBe(false);
  });
  it('the FEVER pop blasts only the plug under the cannon and clears every squad', () => {
    const s = createStage(1, 9, quiet(1));
    const capU = Math.round(K0.FEVER_GATE_CAP * s.FILL);
    s.mg = [capU, capU, 0]; s.cx = s.tx = s.inX = CX[2];
    s.sq[1] = 60; s.Rn -= 60;
    step(s, fire(2, true));
    expect(s.feverT).toBeGreaterThan(0);
    expect(s.plug[2]).toBe(0);
    expect(s.plug[0]).toBeGreaterThan(0);
    expect(s.sq[1]).toBe(0);
    const types = s.ev.map((e) => e.type);
    expect(types).toContain('feverPop');
    expect(s.ev.find((e) => e.type === 'plugBreak')).toMatchObject({ c: 2, by: 'fever' });
  });
  it('a squad halts its gate and is seized only when left 9 s; seized costs twice the bodies', () => {
    const s = createStage(3, 13, quiet(3)); // (stage 3 keeps the default 9 s; stage 1 seizes after 5 s since P2g)
    s.sq[1] = 90; s.Rn -= 90; s.q[1] = 15; s.qg[1] = new Array(15).fill(0);
    run(s, 8 * 30, fire(0));
    expect(s.seized[1]).toBe(0);
    expect(s.q[1]).toBe(15); // halted
    run(s, 2 * 30, fire(0));
    expect(s.seized[1]).toBe(1);
    expect(s.sq[1]).toBe(180);
    expect(members(s, 1)).toBe(90);
  });
  it('P2g: stage 1 (the on-ramp) seizes a squad left 5 s', () => {
    const s = createStage(1, 13, quiet(1));
    expect(s.K.SEIZE).toBe(150);
    s.sq[1] = 90; s.Rn -= 90;
    run(s, 4.9 * 30, fire(0));
    expect(s.seized[1]).toBe(0);
    run(s, 0.2 * 30, fire(0));
    expect(s.seized[1]).toBe(1);
  });
  it('the seize clock stops while the squad is being hit', () => {
    const s = createStage(1, 13, quiet(1));
    s.sq[1] = 900; s.Rn -= 900;
    run(s, 15 * 30, fire(1));
    expect(s.seized[1]).toBe(0);
  });
  it('overrun (front below the gate row) doubles every gate time', () => {
    const mk = (f) => { const s = createStage(1, 21, quiet(1)); s.f = f; s.q[1] = 36; s.qg[1] = new Array(36).fill(0); return s; };
    const a = mk(0.6), b = mk(0.2);
    for (let i = 0; i < 30; i++) { a.f = 0.6; step(a, { touch: false, x: 0 }); b.f = 0.2; step(b, { touch: false, x: 0 }); }
    expect(36 - a.q[1]).toBe(15); // 1 s at 15 per s (5/s x3)
    expect(36 - b.q[1]).toBe(7); // doubled tau (7.5 per s)
  });
  it('golden gate: only open gates burn, gold bodies count x mult, the clock is irregular', () => {
    const s = createStage(1, 31);
    const burns = [];
    let gold = 0;
    run(s, 30 * 40, (x) => { for (const e of x.ev) { if (e.type === 'glowBurn') burns.push([e.t, e.c]); if (e.type === 'arrive' && e.gold) gold++; } return fire(1); });
    for (const [, c] of burns) expect(c).toBe(1); // x99 / x999 are plugged: only the centre can burn
    expect(gold).toBeGreaterThan(0);
    const t = createStage(1, 31, quiet(1, { glow: { ...STAGES[1].glow, first: [1, 1], gap: [1.5, 4] } }));
    const starts = [];
    run(t, 30 * 60, (x) => { for (const e of x.ev) if (e.type === 'glowBurn') starts.push(e.t); return fire(1); });
    const periods = starts.slice(1).map((v, i) => +(v - starts[i]).toFixed(2));
    expect(new Set(periods).size).toBeGreaterThan(3); // not a metronome
    for (const p of periods) { expect(p).toBeGreaterThanOrEqual(4.49); expect(p).toBeLessThanOrEqual(7.01); }
  });
  it('damping: the cannon fires while it slides and crosses L<->R in 0.25 s', () => {
    const s = createStage(1, 41, quiet(1));
    s.cx = s.tx = s.inX = CX[0];
    let ticks = 0;
    while (Math.abs(s.cx - CX[2]) > 1e-9) { step(s, fire(2)); ticks++; }
    expect(ticks).toBeLessThanOrEqual(8);
    expect(s.st.shots).toBeGreaterThan(0);
  });
  it('corridor assist: a finger resting off-centre eases to the corridor centre', () => {
    const s = createStage(1, 43, quiet(1));
    run(s, 30, { touch: true, x: 2.2 }); // resting on the wall band
    expect(s.tx).toBe(CX[2]);
    expect(corridorOf(s.cx)).toBe(2);
  });
  it('corridors: centre, sides, wall bands plink', () => {
    expect(corridorOf(0)).toBe(1); expect(corridorOf(-4.3)).toBe(0); expect(corridorOf(4.3)).toBe(2);
    expect(corridorOf(2.15)).toBe(-1); expect(corridorOf(-1.8)).toBe(-1);
  });
  it('doing nothing never loses before 20 s', () => {
    for (const st of [1, 2, 3]) for (let k = 0; k < 10; k++) expect(play(st, LAZY.nothing, k).time).toBeGreaterThanOrEqual(20);
  });
});

describe('sim3 practice stage 0 (P1e)', () => {
  it('is created like the others and reads through the same view()', () => {
    const s = createStage(0, 5);
    expect(s.stageId).toBe(0);
    run(s, 30 * 10, fire(1));
    const v = view(s);
    expect(v.stageId).toBe(0);
    expect(Object.keys(v).sort()).toEqual(['blue', 'cannon', 'corridors', 'fever', 'front', 'inFlight', 'over', 'red', 'reinforcements', 'result', 'stageId', 'stars', 't', 'tick'].sort());
    expect(v.corridors.map((c) => c.gate)).toEqual(['x99', 'x20', 'x999']);
    expect(STAGES[0].look).toBe(1);
  });
  it('the left plug takes about 3 s of stream, the x999 plug about 8 s', () => {
    for (const [c, lo, hi] of [[0, 2.5, 3.8], [2, 7, 9.5]]) {
      const s = createStage(0, 7, quiet(0));
      let t = -1;
      run(s, 30 * 15, (x) => { if (t < 0 && x.plug[c] === 0) t = x.t; return fire(c); });
      expect(t - 0.6).toBeGreaterThanOrEqual(lo); // minus the 0.6 s flight
      expect(t - 0.6).toBeLessThanOrEqual(hi);
    }
  });
  it('no sortie before 25 s, at most two, announced 6 s ahead', () => {
    for (let k = 0; k < 6; k++) {
      const s = createStage(0, seedOf(0, k));
      const h = human({ seed: k });
      const horns = [], stands = [];
      while (!s.over) { step(s, h.act(s)); for (const e of s.ev) { if (e.type === 'horn') horns.push(e); if (e.type === 'squadStand') stands.push(e); } }
      expect(stands.length).toBeLessThanOrEqual(2);
      for (const e of stands) expect(e.t).toBeGreaterThanOrEqual(25);
      for (const e of horns) expect(e.inS).toBeGreaterThanOrEqual(5.9);
    }
  });
  it('doing nothing loses, never before 40 s; same seed, same game', () => {
    for (let k = 0; k < 10; k++) { const r = play(0, LAZY.nothing, k); expect(r.win).toBe(false); expect(r.time).toBeGreaterThanOrEqual(40); }
    const f = (k) => human({ seed: k });
    expect(play(0, f, 3).hash).toBe(play(0, f, 3).hash);
  });
});

describe('sim3 renderer interface (API.md)', () => {
  it('view() has the documented shape every frame', () => {
    const s = createStage(2, 7);
    run(s, 30 * 20, (x) => fire(x.plug[0] > 0 ? 0 : 1));
    const v = view(s);
    expect(Object.keys(v).sort()).toEqual(['blue', 'cannon', 'corridors', 'fever', 'front', 'inFlight', 'over', 'red', 'reinforcements', 'result', 'stageId', 'stars', 't', 'tick'].sort());
    expect(v.corridors).toHaveLength(3);
    for (const c of v.corridors) {
      expect(Object.keys(c).sort()).toEqual(['emittedRecently', 'gate', 'glow', 'mult', 'plug', 'plugMax', 'queue', 'queueCap', 'queueGold', 'squad'].sort());
      expect(['none', 'flicker', 'burning']).toContain(c.glow.state);
    }
    expect(['courtyard', 'gateRow', 'corridor']).toContain(v.front.edge.zone);
    expect(Object.keys(v.cannon).sort()).toEqual(['corridor', 'sliding', 'targetX', 'x']);
    expect(v.red.total).toBe(redTotal(s));
  });
  it('every step lists its events; a whole game produces the documented vocabulary', () => {
    const s = createStage(1, 5);
    const h = human({ seed: 2, slip: 0.1 });
    const seen = new Set();
    while (!s.over) { step(s, h.act(s)); for (const e of s.ev) { seen.add(e.type); expect(typeof e.t).toBe('number'); } }
    for (const t of ['shot', 'arrive', 'emit', 'crack', 'horn', 'squadStand', 'glowFlicker', 'glowBurn', 'glowEnd']) expect(seen).toContain(t);
    const d = createStage(1, 6, quiet(1));
    const dug = [];
    run(d, 30 * 8, (x) => { for (const e of x.ev) if (e.type === 'plugBreak' || e.type === 'crack') dug.push(e); return fire(0); });
    expect(dug.map((e) => e.type)).toEqual(['crack', 'crack', 'plugBreak']);
    expect(dug[2]).toMatchObject({ c: 0, by: 'stream' });
    expect(seen.has('win') || seen.has('loss')).toBe(true);
    const r = result(s);
    expect(r).toHaveProperty('starConds.goldShare');
    expect(r).toHaveProperty('margin');
  });
});
