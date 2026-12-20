// v3 game: the mapping from sim state to what is drawn (src/game3/view.ts) and the per-tick events the session
// derives from the sim (src/game3/session.ts), checked against the sim's own counters on real stage runs.
import { describe, it, expect } from 'vitest';
import * as L from '../src/game3/render/layout';
import { frontZ, drawnFrontZ, dangerOf, corridorDepth, fortZ, redDepth, blueDrawn, danger, glowPhase, goldOnArrival, queueRing, fmt, streamPos } from '../src/game3/view';
import { Session3, type Ev } from '../src/game3/session';
import { brainAct, newMem, HUMAN_PLAN, BRAIN_DEFAULT, CX } from '../src/game3/sim3-bridge.js';

describe('front line mapping', () => {
  it('anchors: castle at f=1, gate row at the overrun line, fort at f=0', () => {
    L.setDepth(0);
    expect(frontZ(0.3)).toBeCloseTo(L.GATE_Z, 6);
    expect(frontZ(0)).toBeCloseTo(fortZ(), 6);
    expect(frontZ(1)).toBeCloseTo(L.CASTLE_Z + 0.55, 6);
    expect(frontZ(-1)).toBeCloseTo(frontZ(0), 6);
    expect(frontZ(2)).toBeCloseTo(frontZ(1), 6);
  });
  it('moves toward the castle (more negative z) as f rises, on every page depth', () => {
    for (const e of [0, 2, 4]) {
      L.setDepth(e);
      let last = Infinity;
      for (let f = 0; f <= 1.0001; f += 0.05) { const z = frontZ(f); expect(z).toBeLessThan(last + 1e-9); last = z; }
      // the start front (0.5) is in the courtyard, beyond the arches
      expect(frontZ(0.5)).toBeLessThan(L.GATE_Z - 1);
    }
    L.setDepth(0);
  });
  it('danger is 0 above the gate row band and rises to 1 at the fort', () => {
    expect(danger(0.5)).toBe(0);
    expect(danger(0.38)).toBe(0);
    expect(danger(0.2)).toBeGreaterThan(0);
    expect(danger(0)).toBe(1);
  });
});

describe('the red edge as drawn (P2b)', () => {
  it('crosses the strip hidden by the boards in the first 0.02 of f, then lives in the visible courtyard', () => {
    L.setDepth(0);
    const occ = L.GATE_Z - 1.8;
    expect(frontZ(0.3, 0.3, occ)).toBeCloseTo(L.GATE_Z, 6);
    expect(frontZ(0.32, 0.3, occ)).toBeCloseTo(occ - 0.4, 6);
    expect(frontZ(1, 0.3, occ)).toBeCloseTo(L.CASTLE_Z + 0.55, 6);
  });
  it('with half the horde or more it is the sim front; few reds stand near the castle whatever the front says', () => {
    L.setDepth(0);
    const occ = L.GATE_Z - 1.8;
    // a winning run: the sim front is in the corridors (f 0.23) but 6 % of the reds are left
    expect(drawnFrontZ(0.23, 0.9, 0.3, occ)).toBeCloseTo(frontZ(0.23, 0.3, occ), 6);
    const late = drawnFrontZ(0.23, 0.06, 0.3, occ);
    expect(late).toBeLessThan(occ - 0.4); // in the courtyard, behind the visible line
    expect(late - (L.CASTLE_Z + 0.55)).toBeLessThan(2.5); // near the castle wall
    // monotone in the share at a fixed front
    let last = -Infinity;
    for (let sh = 0; sh <= 1.0001; sh += 0.05) { const z = drawnFrontZ(0.23, sh, 0.3, occ); expect(z).toBeGreaterThanOrEqual(last - 1e-9); last = z; }
    // a loss still reaches the fort even with few reds
    expect(drawnFrontZ(0, 0.3, 0.3, occ)).toBeCloseTo(fortZ(), 6);
  });
  it('danger only when the drawn edge is in the corridors and coming down (or very deep)', () => {
    L.setDepth(0);
    const mid = L.GATE_Z + 0.4 * (fortZ() - L.GATE_Z);
    expect(corridorDepth(L.GATE_Z - 2)).toBe(0);
    expect(dangerOf(L.GATE_Z - 2, 1)).toBe(0); // courtyard: never
    expect(dangerOf(mid, 0)).toBe(0); // in the corridors but holding (a winning push)
    expect(dangerOf(mid, -0.5)).toBe(0); // pushed back up
    expect(dangerOf(mid, 0.3)).toBeGreaterThan(0.5); // coming down
    expect(dangerOf(L.GATE_Z + 0.8 * (fortZ() - L.GATE_Z), 0)).toBeGreaterThan(0.7); // at the fort's door
  });
});

describe('counts drawn', () => {
  it('red band depth: none at 0, at least 0.6 u while any red is left, all the way to the castle at the start count', () => {
    const av = 9;
    expect(redDepth(0, 84000, av)).toBe(0);
    expect(redDepth(1, 84000, av)).toBe(0.6);
    expect(redDepth(84000, 84000, av)).toBeCloseTo(av, 6);
    expect(redDepth(90000, 84000, av)).toBeCloseTo(av, 6);
    expect(redDepth(42000, 84000, av)).toBeLessThan(redDepth(84000, 84000, av));
    expect(redDepth(42000, 84000, av)).toBeGreaterThan(redDepth(8400, 84000, av));
  });
  it('blue: 1:1 up to 320, monotone, capped', () => {
    expect(blueDrawn(0)).toBe(0);
    expect(blueDrawn(200)).toBe(200);
    expect(blueDrawn(320)).toBe(320);
    let last = 0;
    for (const a of [400, 1000, 5000, 20000, 100000, 1e7]) { const d = blueDrawn(a); expect(d).toBeGreaterThanOrEqual(last); last = d; }
    expect(blueDrawn(1e9)).toBe(3600);
  });
  it('queue ring: one position per queued body, all in front of the gate', () => {
    const r = queueRing(8, 12, 0, -1.4);
    expect(r).toHaveLength(8);
    for (const p of r) expect(p.z).toBeGreaterThan(-1.4);
  });
  it('HUD format', () => {
    expect(fmt(2400)).toBe('2,400');
    expect(fmt(12345)).toBe('12.3K');
    expect(fmt(2500000)).toBe('2.5M');
  });
  it('stream body ends in its corridor at the gate row', () => {
    const p = streamPos(1, 1.2, 0, 3.4, -1.4);
    expect(p.z).toBeCloseTo(-1.4, 6);
    expect(Math.abs(p.x - 0)).toBeLessThan(0.25);
  });
});

describe('golden gate presentation', () => {
  it('telegraph flicker speeds up toward the burn and shows no burn yet', () => {
    const flips = (t0: number, t1: number) => {
      let n = 0, last = glowPhase({ state: 'flicker', toBurnS: 3 - t0 }, 3, 3).flicker > 0.5;
      for (let t = t0; t < t1; t += 0.005) { const on = glowPhase({ state: 'flicker', toBurnS: 3 - t }, 3, 3).flicker > 0.5; if (on !== last) n++; last = on; }
      return n;
    };
    const p = glowPhase({ state: 'flicker', toBurnS: 2 }, 3, 3);
    expect(p.tele).toBe(true);
    expect(p.burn).toBe(false);
    expect(p.burnK).toBe(0);
    expect(flips(2, 3)).toBeGreaterThan(flips(0, 1) * 2);
    expect(glowPhase({ state: 'none' }, 3, 3)).toMatchObject({ tele: false, burn: false, flicker: 0, burnK: 0 });
  });
  it('burn fades in and out', () => {
    expect(glowPhase({ state: 'burning', leftS: 2.95 }, 3, 3).burnK).toBeLessThan(0.5);
    expect(glowPhase({ state: 'burning', leftS: 1.5 }, 3, 3).burnK).toBe(1);
    expect(glowPhase({ state: 'burning', leftS: 0.05 }, 3, 3).burnK).toBeLessThan(0.3);
  });
  it('a body in flight turns gold if it lands while its corridor burns', () => {
    expect(goldOnArrival(0.3, { state: 'burning', leftS: 1 }, 3)).toBe(true);
    expect(goldOnArrival(0.5, { state: 'burning', leftS: 0.4 }, 3)).toBe(false);
    expect(goldOnArrival(0.5, { state: 'flicker', toBurnS: 0.3 }, 3)).toBe(true);
    expect(goldOnArrival(0.2, { state: 'flicker', toBurnS: 0.3 }, 3)).toBe(false);
    expect(goldOnArrival(0.2, { state: 'none' }, 3)).toBe(false);
  });
});

type E<T extends Ev['type']> = Extract<Ev, { type: T }>;
function play(stage: number, seed: number, wobble = true, maxT = 140) {
  const ses = new Session3(stage, seed);
  const mem = newMem();
  const P = { ...BRAIN_DEFAULT, ...HUMAN_PLAN };
  const ev: Ev[] = [];
  const views: ReturnType<Session3['view']>[] = [];
  let wob = 0, mirrorOk = true, goldPredOk = 0, goldPredBad = 0;
  // predicted gold for each body in flight (judged when it was in the air 0.3 s before landing)
  const pred = new Map<number, boolean>();
  let shotN = 0, arrN = 0;
  while (!ses.over && ses.s.t < maxT) {
    const inp = brainAct(ses.s, mem, P);
    wob++;
    if (wobble && wob % 211 < 6) inp.x = 2.15; // drift across a wall band now and then so plinks happen
    const v0 = ses.view();
    // bodies landing in 9 ticks: predict gold from the view now
    for (let i = 0; i < ses.s.flT.length; i++) {
      const left = ses.s.flT[i] - ses.s.tick;
      if (left === 9) pred.set(arrN + i, goldOnArrival(left / 30, v0.corridors[ses.s.flC[i]].glow, ses.s.p.glow ? ses.s.p.glow.len : 3));
    }
    const out: Ev[] = [];
    ses.tick(inp, out);
    for (const e of out) {
      if (e.type === 'shot' && e.c >= 0) shotN++;
      if (e.type === 'arrive' && e.did !== 'plinked') {
        const p = pred.get(arrN);
        if (p !== undefined) { if (p === e.gold) goldPredOk++; else goldPredBad++; pred.delete(arrN); }
        arrN++;
      }
    }
    ev.push(...out);
    if (ses.flX.length !== ses.s.flT.length) mirrorOk = false;
    if (ses.s.tick % 15 === 0) views.push(ses.view());
  }
  void shotN;
  return { ses, ev, views, mirrorOk, goldPredOk, goldPredBad };
}

describe('session over the sim events', () => {
  for (const stage of [1, 2, 3]) {
    it(`stage ${stage}: the event list matches the sim counters; the stream mirror stays parallel`, () => {
      const { ses, ev, mirrorOk, goldPredOk, goldPredBad } = play(stage, stage * 1000 + 17);
      const st = ses.s.st;
      const count = <T extends Ev['type']>(t: T, f: (e: E<T>) => boolean = () => true) => ev.filter((e): e is E<T> => e.type === t).filter(f).length;
      expect(mirrorOk).toBe(true);
      expect(count('shot')).toBe(st.shots);
      expect(count('arrive', (e) => e.did === 'plinked')).toBe(st.plinks);
      expect(count('arrive', (e) => e.did === 'bounced') + ev.filter((e): e is E<'spill'> => e.type === 'spill').reduce((a, e) => a + e.n, 0)).toBe(st.bounced);
      expect(count('arrive', (e) => e.did !== 'plinked') + ses.s.flT.length).toBe(st.shots - st.plinks);
      expect(count('arrive', (e) => e.did !== 'plinked' && e.gold)).toBe(st.goldArr);
      const emits = ev.filter((e): e is E<'emit'> => e.type === 'emit');
      expect(emits.length).toBe(st.gateIn[0] + st.gateIn[1] + st.gateIn[2]);
      expect(emits.reduce((a, e) => a + e.n, 0)).toBe(st.gateOut[0] + st.gateOut[1] + st.gateOut[2]);
      expect(count('squadStand')).toBe(st.sorties);
      expect(count('horn')).toBeGreaterThanOrEqual(st.sorties);
      expect(count('feverPop')).toBe(st.pops);
      expect(count('glowBurn')).toBe(st.glows);
      expect(count('win') + count('loss')).toBe(ses.over ? 1 : 0);
      if (stage === 2) { expect(count('swing')).toBeGreaterThan(0); expect(count('swingWarn')).toBeGreaterThanOrEqual(count('swing')); }
      if (stage === 3 && ses.s.win) expect(count('guard')).toBe(1);
      // the picture's in-flight gold prediction (0.3 s before landing) agrees with the sim's verdict
      expect(goldPredOk).toBeGreaterThan(0);
      expect(goldPredBad / (goldPredOk + goldPredBad)).toBeLessThan(0.02);
    });
  }
  it('every burn is preceded by a 3 s flicker on the same corridor, and only open gates glow (stage 1)', () => {
    const { ev } = play(1, 777, false);
    const fl = ev.filter((e): e is E<'glowFlicker'> => e.type === 'glowFlicker');
    const bu = ev.filter((e): e is E<'glowBurn'> => e.type === 'glowBurn');
    expect(bu.length).toBeGreaterThan(3);
    for (const b of bu) {
      const f = fl.filter((x) => x.t < b.t).pop();
      if (!f) continue; // a first burn inside the first 3 s has a shorter telegraph
      expect(f.c).toBe(b.c);
      expect(b.t - f.t).toBeGreaterThan(2.9);
      expect(b.t - f.t).toBeLessThan(3.1);
    }
  });
  it('the red front drawn stays inside the field on a whole run, and the danger rises only at the gate row or below', () => {
    const { views } = play(1, 4243);
    for (const v of views) {
      const z = frontZ(v.front.f);
      expect(z).toBeLessThanOrEqual(fortZ() + 1e-6);
      expect(z).toBeGreaterThanOrEqual(L.CASTLE_Z);
      if (v.front.edge.zone === 'courtyard' && v.front.f > 0.4) expect(danger(v.front.f)).toBe(0);
      if (v.front.edge.zone === 'corridor') expect(z).toBeGreaterThan(L.GATE_Z);
    }
  });
  it('arrival outcomes follow the corridor: digs only into plugged corridors', () => {
    const ses = new Session3(1, 4242);
    const out: Ev[] = [];
    // fire into the plugged left corridor for 3 s: every arrival digs
    for (let i = 0; i < 90; i++) ses.tick({ touch: true, x: CX[0], pop: false }, out);
    const arr = out.filter((e): e is E<'arrive'> => e.type === 'arrive' && e.did !== 'plinked'); // the slide over the wall band plinks
    expect(arr.length).toBeGreaterThan(0);
    for (const a of arr) { expect(a.c).toBe(0); expect(a.did).toBe('dug'); }
  });
});
