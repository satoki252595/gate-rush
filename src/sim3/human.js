// Gate Rush v3 - the human model: a learned plan (brain params) played through human hands.
//   perception: the plan sees the board as it was `react` s ago (0.35 s or 0.8 s reader variants)
//   decisions:  re-made every 0.4-0.6 s (not every tick)
//   motor lag:  the decided cannon target reaches the cannon `lag` s later (0.2 s)
//   slips:      each decision has a `slip` chance (25% or 10%) of a 0.5 s slip aimed at a random corridor of the three
//               (the toy's model that DIRECTION 6.2 took: a third of slips land in the right corridor); the sim's
//               damping (fire while sliding, VMAX 34, corridor assist) applies to the human like to everyone
// FEVER: the human arms the pop only when the plan pops when full (P1c fix, found by the surges experiment: the model
// used to pop whenever the meter was full, whatever its plan said).

import { CX, corridorOf, meterFull, cloneLight } from './sim.js';
import { brainAct, DEFAULT } from './brain.js';

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const HUMAN = { react: 0.35, lag: 0.2, slip: 0.25, slipDur: 0.5, lift: 0, dec: [0.4, 0.6], popDelay: 0 };

// The plan a player learns (fixed rules, the same on every stage unless a run passes another plan): dig x99 at once;
// from 20 s dig x999 while the red line is above 0.35; answer every horn; go to the golden gate when it burns or is
// about to (after horns); pop FEVER when full at the x999 plug (else the x99 plug, else where you are); otherwise keep
// the x999 and x99 rings topped and put the rest into x20.
export const HUMAN_PLAN = { ...DEFAULT, feeder: 'topup', digOrder: [0, 2], digAt: { 0: 0, 2: 20 }, digMinF: 0.35, x999: 'stream', defend: 'always', defDelay: 0, pop: 'full', popAim: 'plug', digGuard: 2, glow: 'idle', glowLead: 1.7 };

// The newcomer (P1d): fires into the centre for the first 12 s, then digs the nearest plug (the left one: it is the one
// it tries, and it never sets out to dig the long right plug by hand), keeps the gates it has open fed, answers a squad
// standing in a gate, never reads the glow, and discovers the FEVER flick only once the meter has been full for 4 s
// (then pops where it is, so x999 opens only if that pop happens to land in its corridor). 25% slips, 0.8 s reaction.
export const NEWCOMER_PLAN = { ...DEFAULT, feeder: 'topup', digOrder: [0], digAt: { 0: 12 }, digMinF: 0, x999: 'never', defend: 'always', defDelay: 0, pop: 'full', popAim: 'here', digGuard: 2, glow: 'ignore' };
export const NEWCOMER = { react: 0.8, slip: 0.25, popDelay: 4, plan: NEWCOMER_PLAN, name: 'newcomer' };
export const newcomer = (seed) => human({ ...NEWCOMER, seed });

export function human(opts = {}) {
  const o = { ...HUMAN, ...opts };
  const r = mulberry(o.seed ?? 1);
  const hist = [];
  const lagQ = [];
  const plan = { ...DEFAULT, ...(o.plan || HUMAN_PLAN) };
  const bm = { c: 1, mode: 0, until: 0, rot: 0 };
  let next = 0, target = { c: 1, pop: false }, slipUntil = -1, slipKind = null, fullSince = -1;
  const reactT = Math.round(o.react * 30), lagT = Math.round(o.lag * 30);
  return {
    name: o.name || `human-${o.react}-${o.slip}`,
    act(s) {
      hist.push(cloneLight(s));
      if (hist.length > reactT + 1) hist.shift();
      const view = hist[0];
      // FEVER discovery (popDelay): the human only knows to pop once the meter has been full for popDelay s
      if (meterFull(view)) { if (fullSince < 0) fullSince = view.t; } else fullSince = -1;
      const popKnown = fullSince >= 0 && view.t - fullSince >= o.popDelay;
      if (s.t >= next) {
        next = s.t + o.dec[0] + (o.dec[1] - o.dec[0]) * r();
        if (r() < o.slip) {
          slipUntil = s.t + o.slipDur;
          slipKind = r() < o.lift ? { lift: true } : { c: Math.floor(r() * 3) };
        } else {
          const inp = popKnown ? brainAct(view, bm, plan) : brainAct(view, bm, { ...plan, pop: 'never' });
          const c = corridorOf(inp.x);
          target = { c: c >= 0 ? c : target.c, pop: popKnown && (!!inp.pop || (meterFull(view) && plan.pop === 'full' && !plan.banPop)) };
        }
      }
      let cmd;
      if (s.t < slipUntil) cmd = slipKind.lift ? { touch: false, c: target.c, pop: false } : { touch: true, c: slipKind.c, pop: false };
      else cmd = { touch: true, c: target.c, pop: target.pop };
      lagQ.push(cmd);
      const d = lagQ.length > lagT ? lagQ.shift() : lagQ[0];
      const popNow = d.pop && meterFull(s) && corridorOf(s.cx) === d.c;
      return { touch: d.touch, x: CX[d.c], pop: popNow };
    },
  };
}
