// Gate Rush v3 - the human model (DIRECTION 6.2): an "expert reader" brain played through human hands.
//   perception: the brain sees the board as it was `react` s ago (0.35 s or 0.8 s reader variants)
//   decisions:  re-made every 0.4-0.6 s (not every tick)
//   motor lag:  the decided cannon target reaches the cannon `lag` s later (0.2 s)
//   slips:      each decision has a `slip` chance (25%) of 0.5 s of wrong aim (a random other corridor) or a lifted
//               finger (slip model of the toy: a random corridor of three); corridor switches cost the sim's travel time (0.25 s / 0.5 s, no fire in transit)
// The brain reads what the screen shows: rings (queues), plugs and cracks, squads (and how long they have stood),
// the horn banner, the FEVER ring, the red line (front) and the blue count. Its rules are human rules of thumb,
// written once (see REPORT.md); they are not fitted to the sim's seeds.

import { CX, GT, corridorOf, meterFull, meterSum, isOpen, cloneLight } from './sim.js';
import { inFlight, corrOfType, brainAct, DEFAULT } from './brain.js';

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// slip: as the toy that DIRECTION 6.2 took the model from (scratch/faithful-final.mjs): 0.5 slips per s, each one
// 0.5 s aimed at a random corridor of the three (a third of them land in the right one); lift = share of slips that
// lift the finger instead (0 in the toy)
export const HUMAN = { react: 0.35, lag: 0.2, slip: 0.25, slipDur: 0.5, lift: 0, dec: [0.4, 0.6], brain: 'plan' };

// The plan a player learns after a few tries (fixed once; it is the best reflex script of the first scan, written as
// rules a person would say): dig x99 at once; from 20 s dig x999 whenever the red line is above 0.35, keeping x99
// fed; answer every horn at once; when FEVER is full pop it at the x999 plug (else the x99 plug, else where you are);
// otherwise keep the x999 ring and the x99 ring topped and put the rest into x20.
export const HUMAN_PLAN = { ...DEFAULT, feeder: 'topup', digOrder: [0, 2], digAt: { 0: 0, 2: 20 }, digMinF: 0.35, x999: 'stream', defend: 'always', defDelay: 0, pop: 'full', popAim: 'plug', digGuard: 2 };

// the expert reader: returns { c, pop } (corridor to aim at, pop FEVER when there)
export function readerDecide(v, mem) {
  const qf = (c) => v.q[c] + inFlight(v, c);
  const cap = (c) => GT[v.type[c]].cap;
  const L = corrOfType(v, 0), C = corrOfType(v, 1), Rr = corrOfType(v, 2);
  const meter = meterSum(v) / v.K.FEVER_FILL;
  // 1. FEVER: blast the x999 plug if it is still closed, else pop at once (it also clears squads)
  if (meterFull(v)) {
    if (v.plug[Rr] > 0) return { c: Rr, pop: true };
    if (v.plug[L] > 0 && L === 0) return { c: L, pop: true };
    const h = corridorOf(v.cx);
    return { c: h >= 0 ? h : C, pop: true };
  }
  // 2. squads: big gates at once; x20 only when the big rings are healthy, or before it is seized
  const feverSoon = meter >= 0.85;
  let dc = -1;
  for (let c = 0; c < 3; c++) {
    if (v.sq[c] <= 0) continue;
    const big = GT[v.type[c]].N >= 99;
    let want;
    if (big) want = !(feverSoon && c !== Rr);
    else {
      const bigOk = (!isOpen(v, L) || v.sq[L] > 0 || qf(L) >= 4) && (!isOpen(v, Rr) || v.sq[Rr] > 0 || qf(Rr) >= 3);
      want = (bigOk || v.sqT[c] >= 6 * 30 || v.seized[c]) && !feverSoon;
    }
    if (want && (dc < 0 || GT[v.type[c]].N > GT[v.type[dc]].N)) dc = c;
  }
  if (dc >= 0) return { c: dc, pop: false };
  // 3. dig the left plug from the first second, straight through (a started dig is finished)
  if (v.plug[0] > 0 && v.t >= 1) return { c: 0, pop: false };
  // 4. x999 plug: wait for FEVER once its ring is past 40%; else dig it once the red line is up (keep x99 fed);
  //    a started dig is finished unless the red line gets close
  if (v.plug[Rr] > 0 && isOpen(v, 0) && (mem.dig2 ? v.f >= 0.2 : meter < 0.4 && v.f >= 0.35 && v.t >= 20)) {
    mem.dig2 = true;
    if (isOpen(v, L) && v.sq[L] === 0 && qf(L) <= 2) return { c: L, pop: false };
    return { c: Rr, pop: false };
  }
  if (mem.dig2 && v.f < 0.2) mem.dig2 = false;
  // 5. top up: x999 ring, x99 ring, else x20; if x20 is full or blocked, the next ring with room
  const ok = (c) => isOpen(v, c) && v.sq[c] === 0;
  if (ok(Rr) && qf(Rr) <= 4) return { c: Rr, pop: false };
  if (ok(L) && qf(L) <= 5) return { c: L, pop: false };
  if (ok(C) && qf(C) < cap(C)) return { c: C, pop: false };
  for (const c of [L, Rr, C]) if (ok(c) && qf(c) < cap(c)) return { c, pop: false };
  return { c: ok(C) ? C : mem.c ?? C, pop: false };
}

export function human(opts = {}) {
  const o = { ...HUMAN, ...opts };
  const r = mulberry(o.seed ?? 1);
  const hist = [];
  const lagQ = [];
  const mem = { c: 1, bm: { c: 1, mode: 0, until: 0, rot: 0 } };
  let next = 0, target = { c: 1, pop: false }, slipUntil = -1, slipKind = null;
  const reactT = Math.round(o.react * 30), lagT = Math.round(o.lag * 30);
  const plan = { ...DEFAULT, ...(o.plan || HUMAN_PLAN) };
  return {
    name: o.name || `human-${o.react}`,
    act(s) {
      hist.push(cloneLight(s));
      if (hist.length > reactT + 1) hist.shift();
      const view = hist[0];
      if (s.t >= next) {
        next = s.t + o.dec[0] + (o.dec[1] - o.dec[0]) * r();
        if (r() < o.slip) {
          slipUntil = s.t + o.slipDur;
          if (r() < o.lift) slipKind = { lift: true };
          else slipKind = { c: Math.floor(r() * 3) };
        } else {
          if (o.brain === 'plan') {
            const inp = brainAct(view, mem.bm, plan);
            const c = corridorOf(inp.x);
            target = { c: c >= 0 ? c : target.c, pop: !!inp.pop || (meterFull(view) && plan.pop !== 'never') };
          } else target = readerDecide(view, mem);
          mem.c = target.c;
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
