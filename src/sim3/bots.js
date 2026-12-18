// Gate Rush v3 - the lazy / single-idea bots of DIRECTION 6.2. Each one is a genuine attempt to win with its rule:
// it fires all the time, pops FEVER as soon as it is full (aimed where its rule would aim), and never wastes a body
// on a full queue when its rule allows a better use. Rules are stated in REPORT.md and in each comment.

import { CX, corridorOf, meterFull, isOpen } from './sim.js';
import { brain, inFlight, corrOfType, capOf } from './brain.js';

const fire = (c, pop = false) => ({ touch: true, x: CX[c], pop });
const here = (s) => { const c = corridorOf(s.cx); return c >= 0 ? c : 1; };
const fullQ = (s, c) => s.q[c] + inFlight(s, c) >= capOf(s, c);

// pop FEVER when full; if `aimPlug`, first walk to the x999 plug (else the x99 plug) so the blast opens it
function popStep(s, aimPlug) {
  if (!meterFull(s)) return null;
  if (aimPlug) {
    const r = corrOfType(s, 2);
    const tc = s.plug[r] > 0 ? r : s.plug[0] > 0 ? 0 : -1;
    if (tc >= 0) return here(s) === tc && corridorOf(s.cx) === tc ? fire(tc, true) : fire(tc);
  }
  return fire(here(s), true);
}

/** nothing: never touches the screen */
export const nothing = () => ({ name: 'nothing', act: () => ({ touch: false, x: 0, pop: false }) });

/** hold x20: fires into the centre (x20) for the whole stage, pops FEVER whenever full (x20 alone cannot fill it) */
export const holdX20 = () => ({ name: 'hold-x20', act: (s) => popStep(s, false) || fire(corrOfType(s, 1)) });

/** hold centre (P2g): fires into the CENTRE corridor for the whole stage, whatever gate swings into it, and never pops
 *  FEVER (the code review's "centre-only" player; on stage 2 x99 swings into the centre half the time) */
export const holdCentre = () => ({ name: 'hold-centre', act: () => fire(1) });
/** hold centre and pop: the same, popping FEVER whenever full, where it is */
export const holdCentrePop = () => ({ name: 'hold-centre-pop', act: (s) => popStep(s, false) || fire(1) });

/** hold biggest: fires into the x999 corridor for the whole stage (digs its plug, then feeds only x999) */
export const holdBiggest = () => ({ name: 'hold-biggest', act: (s) => popStep(s, false) || fire(corrOfType(s, 2)) });

/** dig first: digs x99 then x999 from t = 0, then the queue-topping feeder, answers every squad, pops when full */
export const digFirst = () => brain({ digOrder: [0, 2], digAt: { 0: 0, 2: 0 }, digGuard: -1, x999: 'stream', defend: 'always', popAim: 'here' }, 'dig-first');

/** sweep: rotates left, centre, right with a fixed dwell per corridor, pops when full wherever it is */
export const sweep = (dwell) => {
  const order = [0, 1, 2];
  return { name: `sweep-${dwell}`, act: (s) => popStep(s, false) || fire(order[Math.floor(s.t / dwell) % 3]) };
};

/** nearest-front reactive (v2's winning rule, transplanted): answer whatever flashes (a standing squad, the longest
 *  standing first; else the corridor the horn names), else dig x99, else feed x20. Pops when full at the x999 plug. */
export const reactive = () => ({
  name: 'reactive',
  act: (s) => {
    const p = popStep(s, true); if (p) return p;
    let dc = -1;
    for (let c = 0; c < 3; c++) if (s.sq[c] > 0 && (dc < 0 || s.sqT[c] > s.sqT[dc])) dc = c;
    if (dc >= 0) return fire(dc);
    if (s.annC >= 0) return fire(s.annC);
    if (s.plug[0] > 0) return fire(0);
    return fire(corrOfType(s, 1));
  },
});

/** reactive + rings: as reactive, but instead of always x20 it feeds the open gate whose ring is emptiest (q/cap) */
export const reactiveRings = () => ({
  name: 'reactive-rings',
  act: (s) => {
    const p = popStep(s, true); if (p) return p;
    let dc = -1;
    for (let c = 0; c < 3; c++) if (s.sq[c] > 0 && (dc < 0 || s.sqT[c] > s.sqT[dc])) dc = c;
    if (dc >= 0) return fire(dc);
    if (s.plug[0] > 0) return fire(0);
    let best = -1, bv = 2;
    for (let c = 0; c < 3; c++) {
      if (!isOpen(s, c)) continue;
      const v = (s.q[c] + inFlight(s, c)) / capOf(s, c);
      if (v < bv) { bv = v; best = c; }
    }
    return fire(best >= 0 ? best : 1);
  },
});

/** biggest open: digs x99 first (a bigger gate), then always feeds the biggest gate that is open, not halted by a squad
 *  and not full; pops when full aimed at the x999 plug. */
export const biggestOpen = () => ({
  name: 'biggest-open',
  act: (s) => {
    const p = popStep(s, true); if (p) return p;
    if (s.plug[0] > 0) return fire(0);
    for (const g of [2, 0, 1]) {
      const c = corrOfType(s, g);
      if (!isOpen(s, c) || s.sq[c] > 0 || fullQ(s, c)) continue;
      return fire(c);
    }
    return fire(corrOfType(s, 1));
  },
});

/** the judge's line, literal: feed x20 until FEVER is full, pop at the x999 plug, then keep x999 topped, rest x20 */
export const x20FeverX999 = () => ({
  name: 'x20-fever-x999',
  act: (s) => {
    const p = popStep(s, true); if (p) return p;
    const r = corrOfType(s, 2);
    if (isOpen(s, r) && s.q[r] + inFlight(s, r) <= 4 * s.sc && s.sq[r] === 0) return fire(r);
    return fire(corrOfType(s, 1));
  },
});

/** the judge's line, repaired for the two-gate meter: x20, dig x99 at 6 s, x20/x99 top-ups until FEVER is full, pop
 *  at the x999 plug, then top up all three. Answers every squad. (An open-loop script with the rings as its only read.) */
export const x20x99FeverX999 = () => brain({ digOrder: [0], digAt: { 0: 6 }, x999: 'fever', defend: 'always', pop: 'full', popAim: 'plug' }, 'x20-x99-fever-x999');

/** glow chaser (golden gate, a single idea): always shoots the burning corridor (the flickering one once it is near),
 *  else x20; answers nothing, digs nothing on purpose (gold shots dig the plug they land on); pops FEVER when full */
export const glowChaser = () => ({
  name: 'glow-chaser',
  act: (s) => {
    const p = popStep(s, false); if (p) return p;
    const tick = s.tick;
    if (s.p.glow) {
      if (s.glC >= 0 && s.glEnd - tick > s.K.FLIGHT) return fire(s.glC);
      if (s.glNC >= 0 && s.glNT - tick <= 33 && s.glNT - tick <= Math.round(s.p.glow.tele * 30)) return fire(s.glNC);
    }
    return fire(corrOfType(s, 1));
  },
});

export const LAZY = {
  nothing, 'hold-x20': holdX20, 'hold-centre': holdCentre, 'hold-centre-pop': holdCentrePop, 'hold-biggest': holdBiggest, 'dig-first': digFirst,
  'sweep-1': () => sweep(1), 'sweep-2': () => sweep(2), 'sweep-4': () => sweep(4),
  reactive, 'reactive-rings': reactiveRings, 'biggest-open': biggestOpen,
  'x20-fever-x999': x20FeverX999, 'x20-x99-fever-x999': x20x99FeverX999, 'glow-chaser': glowChaser,
};
