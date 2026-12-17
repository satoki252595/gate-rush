// R2 M3 presentation: the event differ and the RenderView must report the tempo waves, LAST STAND, the rally and the
// entry-cost line break exactly when the (deterministic) sim does them.
import { describe, expect, it } from 'vitest';
import { Session } from '../src/game/session';
import { tempoClass, type GameEvent } from '../src/game/events';
import type { SimInput } from '../src/sim/sim';

type Ev<T extends GameEvent['type']> = Extract<GameEvent, { type: T }>;
const idle: SimInput = { touch: false, x: 0, flick: false };
const fireAt = (x: number): SimInput => ({ touch: true, x, flick: false });

function run(ses: Session, secs: number, inp: (s: Session) => SimInput, ev: GameEvent[] = []): GameEvent[] {
  for (let i = 0; i < secs * 30 && !ses.over; i++) { ses.tick(inp(ses), ev); ses.buildView(0.5, 'normal', 1); }
  return ev;
}

describe('M3 tempo events', () => {
  it('announces the next wave 3 s early and reports the change when it takes effect (S3, pinned seed)', () => {
    const ses = new Session(3, [], 1234);
    const ev: GameEvent[] = [];
    const seen: { type: string; t: number }[] = [];
    for (let i = 0; i < 30 * 40 && !ses.over; i++) {
      const n0 = ev.length;
      ses.tick(fireAt(-1.5), ev);
      for (let k = n0; k < ev.length; k++) if (ev[k].type === 'tempoAnnounce' || ev[k].type === 'tempoChange') seen.push({ type: ev[k].type, t: ses.s.t });
    }
    const W = ses.s.waves;
    // wave 1 is at T = t0 = 8: announced at 5, effective at 8
    const ann = ev.filter((e) => e.type === 'tempoAnnounce') as Ev<'tempoAnnounce'>[];
    const chg = ev.filter((e) => e.type === 'tempoChange') as Ev<'tempoChange'>[];
    expect(ann.length).toBeGreaterThanOrEqual(1);
    expect(seen[0].type).toBe('tempoAnnounce');
    expect(seen[0].t).toBeCloseTo(W[1].T - 3, 0);
    expect(seen[1].type).toBe('tempoChange');
    expect(seen[1].t).toBeCloseTo(W[1].T, 0);
    // the announced lists are the lanes that newly rush / sleep in wave 1 relative to wave 0
    const cls = (v: number[]) => v.map(tempoClass);
    const c0 = cls(W[0].v), c1 = cls(W[1].v);
    expect(ann[0].rush).toEqual([0, 1, 2, 3].filter((i) => c1[i] === 1 && c0[i] !== 1));
    expect(ann[0].sleep).toEqual([0, 1, 2, 3].filter((i) => c1[i] === 2 && c0[i] !== 2));
    expect(chg[0].rush).toEqual([0, 1, 2, 3].filter((i) => c1[i] === 1));
    // one announce per wave
    expect(ann.length).toBeLessThanOrEqual(chg.length + 1);
  });

  it('stage 1 has no tempo and no LAST STAND events', () => {
    const ses = new Session(1, [], 7);
    const ev = run(ses, 25, () => fireAt(-1.5));
    expect(ev.some((e) => ['tempoAnnounce', 'tempoChange', 'lastStandEnter', 'lineBreak', 'rallied'].includes(e.type))).toBe(false);
    expect(ses.view.tmNext).toBe(0);
    expect(ses.view.lsLine).toBe(0);
  });

  it('the view carries the actual and the shown multipliers', () => {
    const ses = new Session(3, [], 99);
    run(ses, 6.5, () => fireAt(-1.5)); // inside the announcement window of wave 1 (T = 8)
    expect(ses.view.tmNext).toBeGreaterThan(0);
    const differs = ses.view.lanes.some((l) => Math.abs(l.tm - l.tmShow) > 1e-6);
    expect(differs).toBe(true);
    run(ses, 3, () => fireAt(-1.5)); // after the change
    expect(ses.view.tmNext).toBe(0);
  });
});

describe('M3 LAST STAND, rally and the line break', () => {
  it('S2 (no entry cost): the front entering the line reports lastStandEnter, never lineBreak', () => {
    const ses = new Session(2, [], 5);
    const ev = run(ses, 60, () => idle);
    expect(ev.some((e) => e.type === 'lastStandEnter')).toBe(true);
    expect(ev.some((e) => e.type === 'lineBreak')).toBe(false);
  });

  it('S4: the line break fires with the heart loss on the same tick, once per lane per 8 s, and the view keeps it broken until line + 1', () => {
    const ses = new Session(4, [], 5);
    const ev: GameEvent[] = [];
    let first: { hearts: number; heartLost: boolean } | null = null;
    for (let i = 0; i < 30 * 60 && !ses.over && !first; i++) {
      const n0 = ev.length;
      const h0 = ses.s.hearts;
      ses.tick(idle, ev);
      ses.buildView(0.5, 'normal', 1);
      const lb = ev.slice(n0).find((e) => e.type === 'lineBreak') as Ev<'lineBreak'> | undefined;
      if (lb) {
        first = { hearts: h0 - ses.s.hearts, heartLost: ev.slice(n0).some((e) => e.type === 'heartLost') };
        expect(lb.z).toBe(ses.s.p.ls!.line);
        expect(lb.cost).toBe(1);
        expect(ses.view.lanes[lb.lane].broken).toBe(true);
        expect(ses.view.lanes[lb.lane].ls).toBe(true);
        expect(ev.slice(n0).some((e) => e.type === 'lastStandEnter' && e.lane === lb.lane)).toBe(true);
        // push the front back above line + 1: the piece re-forms
        const L = ses.s.lanes[lb.lane];
        L.f = ses.s.p.ls!.line + 2;
        ses.tick(idle, ev); ses.buildView(0.5, 'normal', 1);
        expect(ses.view.lanes[lb.lane].broken).toBe(false);
      }
    }
    expect(first).not.toBeNull();
    expect(first!.hearts).toBeGreaterThanOrEqual(1);
    expect(first!.heartLost).toBe(true);
  });

  it('holding fire into a LAST STAND lane fills the rally ring and reports rallied; an un-dug lane cannot rally', () => {
    const ses = new Session(3, [], 11);
    const ev: GameEvent[] = [];
    ses.s.lanes[0].f = 8.0001; // force lane 1 (no wall) to the line (the next tick crosses it)
    ses.s.lanes[1].f = 8.0001; // lane 2 has an un-dug wall
    ses.tick(idle, ev); ses.buildView(0.5, 'normal', 1);
    expect(ev.filter((e) => e.type === 'lastStandEnter').map((e) => (e as Ev<'lastStandEnter'>).canRally).sort()).toEqual([false, true]);
    expect(ses.view.lanes[0].ls).toBe(true);
    let sawFraction = false;
    for (let i = 0; i < 30 * 1.2; i++) {
      ses.s.lanes[0].f = Math.min(ses.s.lanes[0].f, 7.9); // keep it in (the test drives the meter, not the fight)
      ses.tick(fireAt(-4.5), ev); ses.buildView(0.5, 'normal', 1);
      const r = ses.view.lanes[0].rally;
      if (r > 0.2 && r < 1) sawFraction = true;
    }
    const rl = ev.filter((e) => e.type === 'rallied') as Ev<'rallied'>[];
    expect(sawFraction).toBe(true);
    expect(rl.some((e) => e.lane === 0)).toBe(true);
    expect(ses.view.lanes[0].rallied).toBe(true);
    // lane 2 never rallies, shows no ring fraction
    expect(rl.some((e) => e.lane === 1)).toBe(false);
    expect(ses.view.lanes[1].canRally).toBe(false);
    expect(ses.view.lanes[1].rally).toBe(0);
  });
});
