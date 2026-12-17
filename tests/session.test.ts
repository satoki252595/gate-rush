// The presentation Session must not change the sim: same inputs => same hash as the bare sim,
// and the event differ must report the moments the presentation depends on.
import { describe, expect, it } from 'vitest';
import { Session } from '../src/game/session';
import type { GameEvent } from '../src/game/events';
import { createStage, step, stateHash } from '../src/sim/sim.js';
// @ts-expect-error - plain JS bot module without typings
import * as B from '../src/sim/bots.js';

function runSession(stage: number, bot: { act: (s: unknown) => { touch: boolean; x: number; flick: boolean } }) {
  const ses = new Session(stage);
  const ev: GameEvent[] = [];
  let guard = 0;
  while (!ses.over && guard++ < 30 * 210) {
    ses.tick(bot.act(ses.s), ev);
    ses.buildView(0.5, 'normal', 1);
  }
  return { ses, ev };
}

describe('Session wraps the sim without changing it', () => {
  it('state hash equals the bare sim for the same inputs', () => {
    for (const st of [1, 2, 3, 4, 5]) {
      const a = createStage(st);
      const botA = B.competent({ hy: 26 });
      for (let i = 0; i < 1200 && !a.over; i++) step(a, botA.act(a));
      const ses = new Session(st);
      const botB = B.competent({ hy: 26 });
      const ev: GameEvent[] = [];
      for (let i = 0; i < 1200 && !ses.over; i++) ses.tick(botB.act(ses.s), ev);
      expect(stateHash(ses.s)).toBe(stateHash(a));
    }
  });

  it('competent play on stage 2 digs the wall, opens the jackpot and wins', () => {
    const { ses, ev } = runSession(2, B.competent({ hy: 30 }));
    const types = new Set(ev.map((e) => e.type));
    for (const t of ['shot', 'gate', 'wallHit', 'wallBreak', 'jackpotOpen', 'jackpotUse', 'soldOut', 'redPop', 'frontPush', 'laneTier', 'surge', 'feverReady', 'feverStart', 'stomp', 'laneCleared', 'win']) {
      expect(types.has(t as GameEvent['type']), t).toBe(true);
    }
    const win = ev.find((e) => e.type === 'win') as Extract<GameEvent, { type: 'win' | 'lose' }>;
    expect(win.result.win).toBe(true);
    expect(ses.result?.stars).toBeGreaterThanOrEqual(1);
    // gate events carry literal fan sizes (x4 lanes => 4 bodies per pass)
    const g = ev.filter((e) => e.type === 'gate') as Extract<GameEvent, { type: 'gate' }>[];
    expect(g.some((e) => e.k >= 3)).toBe(true);
  });

  it('stage 3 reports /2 losses and idle play loses with breach + heart events', () => {
    const r3 = runSession(3, B.sweep(6));
    expect(r3.ev.some((e) => e.type === 'div')).toBe(true);
    const idle = runSession(2, B.idle());
    const types = new Set(idle.ev.map((e) => e.type));
    expect(types.has('breachStart')).toBe(true);
    expect(types.has('heartLost')).toBe(true);
    expect(types.has('lose')).toBe(true);
    expect(idle.ses.result?.win).toBe(false);
  });

  it('builds an interpolated view with literal bodies', () => {
    const ses = new Session(1);
    const ev: GameEvent[] = [];
    for (let i = 0; i < 40; i++) ses.tick({ touch: true, x: -1.5, flick: false }, ev);
    const v = ses.buildView(0.5, 'normal', 1);
    expect(v.bodies.n).toBe(ses.s.bodies.length);
    expect(v.lanes[1].N).toBe(6);
    expect(v.lanes[2].jp?.M).toBe(20);
  });
});
