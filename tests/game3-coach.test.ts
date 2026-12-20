// Result cards (P2b 4 and 5): the one loss tip in its order, the defeated share, the gold share never rounding up.
import { describe, it, expect } from 'vitest';
import { lossTipKey, tipText, defeatedShare, pctDown, HornWait, type CoachStats } from '../src/game3/coach';

const good: CoachStats = { dug: 120, maxReadyIdleS: 1, maxSquadStandS: 2, goldShare: 0.3 };

describe('loss tip: one, from what the player did not do, in the brief order', () => {
  it('never dug -> dig, whatever else', () => {
    expect(lossTipKey({ ...good, dug: 0, maxReadyIdleS: 9, maxSquadStandS: 9, goldShare: 0 })).toBe('dig');
  });
  it('then FEVER left full for 5 s', () => {
    expect(lossTipKey({ ...good, maxReadyIdleS: 5, maxSquadStandS: 9, goldShare: 0 })).toBe('fever');
    expect(lossTipKey({ ...good, maxReadyIdleS: 4.9 })).toBe('big');
  });
  it('then a squad left standing 5 s', () => {
    expect(lossTipKey({ ...good, maxSquadStandS: 5, goldShare: 0 })).toBe('squad');
  });
  it('then under 10 % gold', () => {
    expect(lossTipKey({ ...good, goldShare: 0.099 })).toBe('glow');
    expect(lossTipKey({ ...good, goldShare: 0.1 })).toBe('big');
  });
  it('a loss always has a next step: the big snow if it never opened, else chase the glow', () => {
    expect(lossTipKey(good)).toBe('big');
    expect(lossTipKey({ ...good, bigOpen: false })).toBe('big');
    expect(lossTipKey({ ...good, bigOpen: true })).toBe('chase');
    // the four taught things still come first
    expect(lossTipKey({ ...good, bigOpen: true, goldShare: 0.05 })).toBe('glow');
    expect(tipText('big', 4)).toBe('おおきな ゆきに FEVER!');
    expect(tipText('chase', 4)).toBe('ひかる ゲートを おいかけよう');
    // a stall of more than 10 s at a part cap comes right after FEVER left full
    expect(lossTipKey({ ...good, maxCapS: 10.1, maxSquadStandS: 9 })).toBe('stall');
    expect(lossTipKey({ ...good, maxCapS: 10, bigOpen: true })).toBe('chase');
    expect(lossTipKey({ ...good, maxCapS: 20, maxReadyIdleS: 6 })).toBe('fever');
    expect(tipText('stall', 4)).toBe('ほかの ゲートも つかおう!');
    for (const k of ['big', 'chase', 'stall'] as const) { expect(tipText(k, 4).length).toBeLessThanOrEqual(16); expect(tipText(k, 4)).not.toMatch(/[一-鿿]/); }
  });
  it('texts are one short kana line; the glow tip says what a gold body is worth', () => {
    for (const k of ['dig', 'fever', 'wait', 'squad', 'glow'] as const) {
      const t = tipText(k, 4);
      expect(t.length).toBeLessThanOrEqual(16);
      expect(t).not.toMatch(/[一-鿿]/); // no kanji
    }
    expect(tipText('glow', 4)).toBe('ひかる ゲートは 4ばい!');
  });
  it('P2g: long waits at announced gates get their own tip, after dig and FEVER, before the stall', () => {
    const good: CoachStats = { dug: 50, maxReadyIdleS: 0, maxSquadStandS: 0, goldShare: 0.3, bigOpen: true, maxCapS: 0 };
    expect(lossTipKey({ ...good, hornWaitS: 10, horns: 4 })).toBe('wait');
    expect(lossTipKey({ ...good, hornWaitS: 10, horns: 4, maxCapS: 20 })).toBe('wait');
    expect(lossTipKey({ ...good, hornWaitS: 10, horns: 4, maxReadyIdleS: 6 })).toBe('fever');
    expect(lossTipKey({ ...good, hornWaitS: 10, horns: 4, maxSquadStandS: 5 })).toBe('squad'); // (R1) a squad left 5 s first
    expect(lossTipKey({ ...good, hornWaitS: 10, horns: 4, dug: 0 })).toBe('dig');
    expect(lossTipKey({ ...good, hornWaitS: 1.9, horns: 3 })).toBe('chase'); // short in all
    expect(lossTipKey({ ...good, hornWaitS: 6, horns: 0 })).toBe('chase'); // (no counted horn)
    expect(lossTipKey({ ...good, hornWaitS: 0, horns: 0, maxCapS: 20 })).toBe('stall'); // never moved: a stall
    expect(tipText('wait', 4)).toBe('てきが でたら うとう!');
  });
  // (R1.1 B2) the counting starts at the run's second horn, so a run with exactly two horns that waited at the second
  // reaches the tip (a real stage's horn warns 3 s ahead)
  const DT = 1 / 30;
  const run = (horns: { at: number; c: number }[], cannon: (t: number) => number, endS = 40) => {
    const w = new HornWait();
    for (let t = 0; t < endS; t += DT) { const h = horns.find((x) => t >= x.at && t < x.at + 3); w.tick(h ? h.c : -1, cannon(t), DT); }
    return w;
  };
  it('R1.1 B2: two horns, the player waited at the second -> the wait tip', () => {
    const horns = [{ at: 10, c: 2 }, { at: 25, c: 0 }];
    // in the centre; at the second horn the cart goes to the named gate (0) and waits there until the squad stands
    const w = run(horns, (t) => (t >= 25.4 && t < 28.5 ? 0 : 1)); // (it reacts 0.4 s after the horn)
    expect(w.horns).toBe(1);
    expect(w.waitS).toBeGreaterThan(2.5);
    const good: CoachStats = { dug: 50, maxReadyIdleS: 0, maxSquadStandS: 0, goldShare: 0.3, bigOpen: true, maxCapS: 0 };
    expect(lossTipKey({ ...good, hornWaitS: w.waitS, horns: w.horns })).toBe('wait');
  });
  it('R1.1 B2: two horns, waiting at the FIRST only (its tag says only "てきが くる!") -> no wait tip', () => {
    const w = run([{ at: 10, c: 2 }, { at: 25, c: 0 }], (t) => (t >= 10 && t < 13.5 ? 2 : 1));
    expect(w.horns).toBe(0);
    expect(w.waitS).toBe(0);
  });
  it('R1.1 B2: a cart already in the named gate that never moves is not a wait', () => {
    const w = run([{ at: 10, c: 2 }, { at: 25, c: 0 }], () => 0);
    expect(w.horns).toBe(0);
  });
  it('R1.1 B2: a short visit (under 2 s in all) is not a wait', () => {
    const w = run([{ at: 10, c: 2 }, { at: 25, c: 0 }], (t) => (t >= 26.5 && t < 28 ? 0 : 1));
    expect(w.horns).toBe(1);
    const good: CoachStats = { dug: 50, maxReadyIdleS: 0, maxSquadStandS: 0, goldShare: 0.3, bigOpen: true, maxCapS: 0 };
    expect(lossTipKey({ ...good, hornWaitS: w.waitS, horns: w.horns })).toBe('chase');
  });
});

describe('numbers on the cards', () => {
  it('defeated share', () => {
    expect(defeatedShare(0, 100)).toBe(0);
    expect(defeatedShare(25, 75)).toBe(0.25);
    expect(defeatedShare(10, 0)).toBe(1);
    expect(defeatedShare(0, 0)).toBe(0);
  });
  it('the gold share rounds DOWN to one decimal: 28.5 % never reads as the 29 % target', () => {
    expect(pctDown(0.285)).toBe('28.5%');
    expect(pctDown(0.2899)).toBe('28.9%');
    expect(pctDown(0.29)).toBe('29.0%');
    expect(pctDown(0.29 - 1e-7)).toBe('28.9%');
    expect(pctDown(0)).toBe('0.0%');
  });
});
