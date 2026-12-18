// Practice-stage lessons (P2c, P2d + addendum): one at a time, done only while or after shown, in the right order, one
// short kana line each; the FEVER gauge read per gate type.
import { describe, it, expect } from 'vitest';
import { pickLesson, doneNow, doneChip, nudgeText, gaugeParts, maxPlacement, LINES, AIM_GIVE_UP_S, type LessonInput, type Done, type DoneInput } from '../src/game3/lessons';

const base: LessonInput = { t: 5, sinceTouch: 1, cannonC: 1, plug: [50, 0, 400], glowC: -1, squadC: -1, ready: false, mult: 4 };
const aimed: Done = { aim: true };
const dug: Done = { aim: true, dig: true };
const open = { ...base, plug: [0, 0, 400] };

describe('practice lessons', () => {
  it('aiming first, with the wiggling ghost; it gives up 5 s after the first touch', () => {
    expect(pickLesson(base, {})).toMatchObject({ key: 'aim', line: LINES.aim, ghost: { kind: 'wiggle' } });
    expect(pickLesson({ ...base, sinceTouch: AIM_GIVE_UP_S }, {})).toMatchObject({ key: 'dig', ghost: { kind: 'drag', c: 0 } });
  });
  it('then the left snow until it is OPEN, the line back whenever the snow stands', () => {
    expect(pickLesson(base, aimed)).toMatchObject({ key: 'dig', line: LINES.dig, ghost: { kind: 'drag', c: 0 } });
    expect(pickLesson({ ...base, cannonC: 0 }, aimed)).toMatchObject({ key: 'dig', ghost: null });
    expect(pickLesson({ ...base, t: 1 }, aimed)).toBe(null); // a breath after aiming
    expect(pickLesson(open, aimed)).toBe(null); // open: nothing to dig
  });
  it('a squad comes before everything else after aiming', () => {
    expect(pickLesson({ ...base, squadC: 1, glowC: 2, ready: true }, aimed)).toMatchObject({ key: 'squad', preempt: true });
  });
  it('the flick beats the squad once the meter has stood full 3 s (FEVER clears a squad too)', () => {
    expect(pickLesson({ ...base, squadC: 1, ready: true, readyS: 2.9 }, dug)?.key).toBe('squad');
    expect(pickLesson({ ...base, squadC: 1, ready: true, readyS: 3 }, dug)).toMatchObject({ key: 'fever', ghost: { kind: 'flick' } });
  });
  it('FEVER at the first full meter: the big snow first, then the flick there', () => {
    expect(pickLesson({ ...base, ready: true }, dug)).toMatchObject({ key: 'aimFever', line: LINES.aimFever, ghost: { kind: 'drag', c: 2 }, preempt: true });
    expect(pickLesson({ ...base, ready: true, cannonC: 2 }, dug)).toMatchObject({ key: 'fever', line: LINES.fever, ghost: { kind: 'flick' } });
    // no big snow: just the flick
    expect(pickLesson({ ...base, ready: true, plug: [0, 0, 0] }, dug)).toMatchObject({ key: 'fever' });
    // the flick learned elsewhere: the big snow at the next full meter, nothing once there
    expect(pickLesson({ ...base, ready: true }, { ...dug, fever: true })).toMatchObject({ key: 'aimFever' });
    expect(pickLesson({ ...base, ready: true, cannonC: 2 }, { ...dug, fever: true })).toBe(null);
  });
  it('P2e B8: the FEVER lines do not flip back while the cannon wobbles out of the big snow corridor', () => {
    expect(pickLesson({ ...base, ready: true, cannonC: -1 }, dug)?.key).toBe('aimFever');
    expect(pickLesson({ ...base, ready: true, cannonC: -1, atBig: true }, dug)?.key).toBe('fever');
    expect(pickLesson({ ...base, ready: true, cannonC: 1, atBig: true }, dug)?.key).toBe('fever');
  });
  it('P2e B8: the full-meter fallback flick also beats a standing squad', () => {
    expect(pickLesson({ ...base, squadC: 1, ready: true, readyS: 4 }, { ...dug, fever: true })?.key).toBe('squad');
    expect(pickLesson({ ...base, squadC: 1, ready: true, readyS: 5 }, { ...dug, fever: true })?.key).toBe('fever');
  });
  it('a meter full 5 s gets the flick line wherever the cannon is, even once the flick is known', () => {
    expect(pickLesson({ ...base, ready: true, readyS: 5 }, dug)).toMatchObject({ key: 'fever', ghost: { kind: 'flick' } });
    expect(pickLesson({ ...base, ready: true, readyS: 5 }, { ...dug, fever: true })).toMatchObject({ key: 'fever' });
    expect(pickLesson({ ...base, ready: true, readyS: 4.9 }, { ...dug, fever: true })?.key).toBe('aimFever');
  });
  it('the glow only once the left snow is open, only for a glowing open gate the cannon is not in', () => {
    expect(pickLesson({ ...base, glowC: 2 }, aimed)?.key).toBe('dig');
    expect(pickLesson({ ...open, cannonC: 0, glowC: 1 }, dug)).toMatchObject({ key: 'glow', line: LINES.glow, ghost: { kind: 'drag', c: 1 } });
    expect(pickLesson({ ...open, cannonC: 1, glowC: 1, glowIn: true }, dug)).toMatchObject({ key: 'glow', ghost: null });
    expect(pickLesson({ ...open, glowC: -1 }, dug)).toBe(null);
  });
  it('the stall: another open gate, or the nearest snow when no other gate is open', () => {
    expect(pickLesson({ ...open, cannonC: 0, stalled: true, stallC: 1 }, dug)).toMatchObject({ key: 'stall', line: LINES.stall, ghost: { kind: 'drag', c: 1 } });
    expect(pickLesson({ ...base, cannonC: 1, stalled: true, stallC: -1 }, dug)).toMatchObject({ key: 'stall', line: LINES.dig, ghost: { kind: 'drag', c: 0 } });
    expect(pickLesson({ ...open, cannonC: 1, stalled: true, stallC: -1 }, dug)).toMatchObject({ key: 'stall', line: LINES.digRight, ghost: { kind: 'drag', c: 2 } });
    expect(pickLesson({ ...open, cannonC: 0, stalled: false, stallC: 1 }, dug)).toBe(null);
    // the glow comes first (following it changes the gate too)
    expect(pickLesson({ ...open, cannonC: 0, stalled: true, stallC: 1, glowC: 1 }, dug)?.key).toBe('glow');
  });
  it('a lesson never comes back once done; nothing left when all are done', () => {
    const all: Done = { aim: true, dig: true, glow: true, squad: true, fever: true, aimFever: true, stall: true };
    expect(pickLesson({ ...base, squadC: 0, glowC: 1, ready: true, readyS: 4, stalled: true, stallC: 2 }, all)).toBe(null);
    // (a meter full 5 s still gets the flick reminder)
    expect(pickLesson({ ...base, ready: true, readyS: 5 }, all)?.key).toBe('fever');
  });
  it('every line is one short kana line', () => {
    for (const t of Object.values(LINES)) { expect(t.length).toBeLessThanOrEqual(14); expect(t).not.toMatch(/[一-鿿]/); }
    expect(doneChip('glow', 4)).toBe('できた! きんいろは 4ばい');
    expect(doneChip('dig', 4)).toBe('できた!');
  });
  it('nudges say how, in other words', () => {
    expect(nudgeText({ key: 'dig', line: LINES.dig, ghost: { kind: 'drag', c: 0 } }, 1)).toBe('ゆびを ひだりへ');
    expect(nudgeText({ key: 'stall', line: LINES.stall, ghost: { kind: 'drag', c: 2 } }, 1)).toBe('ゆびを みぎへ');
    expect(nudgeText({ key: 'fever', line: LINES.fever, ghost: { kind: 'flick' } }, 1)).toBe('ゆびを したへ シュッ!');
    expect(nudgeText({ key: 'dig', line: LINES.dig, ghost: null }, 0)).toBe('そのまま うちつづけよう');
  });
});

describe('done is lesson-scoped', () => {
  const did: DoneInput = { aimTravel: 1, leftOpen: true, glowTaught: true, traded: 3, pops: 1, bigOpen: true, unstalled: true };
  it('nothing counts for a line that was never on screen (an accident before is not saved)', () => {
    expect(doneNow(did, {})).toEqual({ aim: false, dig: false, glow: false, squad: false, fever: false, aimFever: false, stall: false });
  });
  it('everything counts once its line was shown', () => {
    expect(doneNow(did, { aim: true, dig: true, glow: true, squad: true, fever: true, aimFever: true, stall: true }))
      .toEqual({ aim: true, dig: true, glow: true, squad: true, fever: true, aimFever: true, stall: true });
  });
  it('aim needs 0.6 u of finger travel; a pop after the big-snow line also teaches the flick', () => {
    expect(doneNow({ ...did, aimTravel: 0.59 }, { aim: true }).aim).toBe(false);
    expect(doneNow({ ...did, aimTravel: 0.6 }, { aim: true }).aim).toBe(true);
    expect(doneNow({ ...did, bigOpen: false }, { aimFever: true })).toMatchObject({ fever: true, aimFever: false });
  });
});

describe('the FEVER gauge in three parts', () => {
  it('each part is its type share of the meter, stacked from the left in type order', () => {
    const p = gaugeParts([300, 600, 0], 1000, 0.6);
    expect(p.map((x) => [+x.left.toFixed(9), +x.width.toFixed(9)])).toEqual([[0, 0.3], [0.3, 0.6], [0.9, 0]]);
    expect(p.map((x) => x.max)).toEqual([false, true, false]);
  });
  it('a part is at its cap from the rounded cap the sim uses', () => {
    expect(gaugeParts([599, 0, 0], 999, 0.6)[0].max).toBe(true); // round(0.6 x 999) = 599
    expect(gaugeParts([598, 0, 0], 999, 0.6)[0].max).toBe(false);
  });
  it('never wider than the gauge', () => {
    const p = gaugeParts([600, 600, 600], 1000, 0.6);
    expect(p[2].left + p[2].width).toBeCloseTo(1, 9);
    expect(p[2].width).toBe(0);
  });
  it('MAX and the text never share a side', () => {
    expect(maxPlacement({ g: 0, left: 0, width: 0.6, max: true })).toEqual({ maxAt: 'left', textAt: 'right' });
    expect(maxPlacement({ g: 1, left: 0.3, width: 0.6, max: true })).toEqual({ maxAt: 'right', textAt: 'left' });
  });
});
