// v3 game: the mapping from sim state to what is drawn (src/game3/view.ts) and the per-tick events the session
// derives from the sim (src/game3/session.ts), checked against the sim's own counters on real stage runs.
import { describe, it, expect } from 'vitest';
import * as L from '../src/game3/render/layout';
import { frontZ, fortZ, redDepth, blueDrawn, danger, glowPhase, goldOnArrival, queueRing, fmt, streamPos } from '../src/game3/view';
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

describe('counts drawn', () => {
  it('red band depth: none at 0, at least 0.6 u while any red is left, full for a big horde', () => {
    expect(redDepth(0)).toBe(0);
    expect(redDepth(1)).toBe(0.6);
    expect(redDepth(28000)).toBeGreaterThan(20);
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
  const HZ = 30;
  it('telegraph flicker speeds up toward the burn and shows no burn yet', () => {
    const g = { glC: -1, glEnd: 0, glNC: 2, glNT: 300 };
    const flips = (t0: number, t1: number) => {
      let n = 0, last = glowPhase(t0, HZ, g, 3, 3).flicker > 0.5;
      for (let t = t0; t < t1; t += 0.005) { const on = glowPhase(t, HZ, g, 3, 3).flicker > 0.5; if (on !== last) n++; last = on; }
      return n;
    };
    expect(glowPhase(6.5, HZ, g, 3, 3).tele).toBe(-1); // more than 3 s before
    const p = glowPhase(8, HZ, g, 3, 3);
    expect(p.tele).toBe(2);
    expect(p.burn).toBe(-1);
    expect(flips(9, 10)).toBeGreaterThan(flips(7, 8) * 2);
  });
  it('burn fades in and out', () => {
    const g = { glC: 1, glEnd: 300, glNC: -1, glNT: 0 };
    expect(glowPhase(7.05, HZ, g, 3, 3).burnK).toBeLessThan(0.5);
    expect(glowPhase(8.5, HZ, g, 3, 3).burnK).toBe(1);
    expect(glowPhase(9.95, HZ, g, 3, 3).burnK).toBeLessThan(0.3);
  });
  it('a body is gold if it lands while its corridor burns', () => {
    const g = { glC: 1, glEnd: 300, glNC: 2, glNT: 420 };
    expect(goldOnArrival(1, 290, g)).toBe(true);
    expect(goldOnArrival(1, 301, g)).toBe(false);
    expect(goldOnArrival(2, 430, g)).toBe(true);
    expect(goldOnArrival(0, 290, g)).toBe(false);
    expect(goldOnArrival(1, 290, null)).toBe(false);
  });
});

describe('session events match the sim counters', () => {
  for (const stage of [1, 2, 3]) {
    it(`stage ${stage}: shots, plinks, arrivals, emissions, plugs, sorties, end`, () => {
      const ses = new Session3(stage, stage * 1000 + 17);
      const mem = newMem();
      const P = { ...BRAIN_DEFAULT, ...HUMAN_PLAN };
      const ev: Ev[] = [];
      let wob = 0;
      while (!ses.over && ses.s.t < 140) {
        const inp = brainAct(ses.s, mem, P);
        // drift across a wall band now and then so plinks happen
        wob++;
        if (wob % 211 < 6) inp.x = 2.15;
        const out: Ev[] = [];
        ses.tick(inp, out);
        ev.push(...out);
        // the in-flight mirror stays parallel to the sim's FIFO
        expect(ses.flX.length).toBe(ses.s.flT.length);
      }
      const st = ses.s.st;
      const count = (t: Ev['type']) => ev.filter((e) => e.type === t).length;
      expect(count('shot')).toBe(st.shots - st.plinks);
      expect(count('plink')).toBe(st.plinks);
      expect(count('arrive') + ses.s.flT.length).toBe(st.shots - st.plinks);
      expect(ev.filter((e) => e.type === 'arrive' && e.outcome === 'bounce').length).toBe(st.bounced);
      const dug = ev.filter((e) => e.type === 'arrive' && e.outcome === 'dig').length;
      expect(dug).toBeLessThanOrEqual(st.dug[0] + st.dug[1] + st.dug[2]);
      const emits = ev.filter((e): e is Extract<Ev, { type: 'emit' }> => e.type === 'emit');
      expect(emits.length).toBe(st.gateIn[0] + st.gateIn[1] + st.gateIn[2]);
      expect(emits.reduce((a, e) => a + e.N, 0)).toBe(st.gateOut[0] + st.gateOut[1] + st.gateOut[2]);
      expect(count('plugBreak')).toBe(st.plugOpen.filter((x) => x >= 0).length);
      expect(count('squadStand')).toBe(st.sorties);
      expect(count('horn')).toBeGreaterThanOrEqual(st.sorties);
      expect(count('feverPop')).toBe(st.pops);
      expect(count('end')).toBe(ses.over ? 1 : 0);
      if (stage === 2) expect(count('swing')).toBeGreaterThan(0);
    });
  }
  it('arrival outcomes follow the corridor: digs only into plugged corridors, trades only with squads', () => {
    const ses = new Session3(1, 4242);
    const out: Ev[] = [];
    // fire into the plugged left corridor for 3 s: every arrival digs
    for (let i = 0; i < 90; i++) ses.tick({ touch: true, x: CX[0], pop: false }, out);
    const arr = out.filter((e): e is Extract<Ev, { type: 'arrive' }> => e.type === 'arrive');
    expect(arr.length).toBeGreaterThan(0);
    for (const a of arr) { expect(a.c).toBe(0); expect(a.outcome).toBe('dig'); }
    expect(ses.s.plug[0]).toBe(ses.s.plug0[0] - arr.length);
  });
});
