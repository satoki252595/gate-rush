// Practice-stage lessons (P2c): one at a time, only until done, in the right order, one short kana line each.
import { describe, it, expect } from 'vitest';
import { pickLesson, doneNow, type LessonInput, type Done } from '../src/game3/lessons';

const base: LessonInput = { t: 5, cannonC: 1, plug: [50, 0, 400], glowC: -1, squadC: -1, ready: false, mult: 4 };

describe('practice lessons', () => {
  it('aiming first, with the wiggling ghost', () => {
    const l = pickLesson(base, {});
    expect(l?.key).toBe('aim');
    expect(l?.ghost).toEqual({ kind: 'wiggle' });
  });
  it('then the left snow, the ghost pointing at it until the cannon is there', () => {
    expect(pickLesson(base, { aim: true })).toMatchObject({ key: 'dig', ghost: { kind: 'drag', c: 0 } });
    expect(pickLesson({ ...base, cannonC: 0 }, { aim: true })).toMatchObject({ key: 'dig', ghost: null });
    expect(pickLesson({ ...base, t: 1 }, { aim: true })).toBe(null); // a breath after aiming
  });
  it('a squad in a mouth comes before everything else after aiming', () => {
    const l = pickLesson({ ...base, squadC: 1, glowC: 2, ready: true }, { aim: true });
    expect(l?.key).toBe('squad');
  });
  it('FEVER: the flick first, wherever the cannon points; the big snow from the next full meter', () => {
    expect(pickLesson({ ...base, ready: true }, { aim: true, dig: true })).toMatchObject({ key: 'fever', ghost: { kind: 'flick' } });
    expect(pickLesson({ ...base, ready: true, cannonC: 2 }, { aim: true, dig: true })).toMatchObject({ key: 'fever', ghost: { kind: 'flick' } });
    // flicked once: the next full meter points the ghost at the big snow, until the cannon is there
    expect(pickLesson({ ...base, ready: true }, { aim: true, dig: true, fever: true })).toMatchObject({ key: 'aimFever', ghost: { kind: 'drag', c: 2 } });
    expect(pickLesson({ ...base, ready: true, cannonC: 2 }, { aim: true, dig: true, fever: true })).toBe(null);
    // the big snow already open: nothing to aim at
    expect(pickLesson({ ...base, ready: true, plug: [0, 0, 0] }, { aim: true, dig: true, fever: true })).toBe(null);
    // no full meter: no FEVER line
    expect(pickLesson({ ...base, plug: [0, 0, 400] }, { aim: true, dig: true })).toBe(null);
  });
  it('the glowing gate says what gold is worth in this build', () => {
    const l = pickLesson({ ...base, glowC: 1, plug: [0, 0, 400] }, { aim: true, dig: true });
    expect(l).toMatchObject({ key: 'glow', line: 'ひかる ゲートは 4ばい', ghost: null });
  });
  it('a lesson never comes back once done; nothing left when all are done', () => {
    const all: Done = { aim: true, dig: true, glow: true, squad: true, fever: true, aimFever: true };
    expect(pickLesson({ ...base, squadC: 0, glowC: 1, ready: true }, all)).toBe(null);
  });
  it('every line is one short kana line', () => {
    const lines = [
      pickLesson(base, {}), pickLesson(base, { aim: true }), pickLesson({ ...base, glowC: 1 }, { aim: true, dig: true }),
      pickLesson({ ...base, squadC: 1 }, { aim: true }), pickLesson({ ...base, ready: true }, { aim: true }), pickLesson({ ...base, ready: true }, { aim: true, fever: true }),
    ].map((l) => l?.line ?? '');
    expect(new Set(lines).size).toBe(6);
    for (const t of lines) { expect(t.length).toBeLessThanOrEqual(14); expect(t).not.toMatch(/[一-鿿]/); }
  });
  it('done is read from what the sim saw', () => {
    expect(doneNow({ moved: false, dugLeft: 0, leftOpen: false, goldArr: 0, traded: 0, pops: 0, bigOpen: false })).toEqual({ aim: false, dig: false, glow: false, squad: false, fever: false, aimFever: false });
    expect(doneNow({ moved: true, dugLeft: 3, leftOpen: false, goldArr: 1, traded: 2, pops: 1, bigOpen: true })).toEqual({ aim: true, dig: true, glow: true, squad: true, fever: true, aimFever: true });
  });
});
