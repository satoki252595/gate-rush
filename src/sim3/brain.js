// Gate Rush v3 - the parametrised player "brain" shared by the planner's rollouts, the fixed-script scan and the
// human model. A brain is (params, mem) -> input. mem holds hysteresis (where it is committed) and is cloneable.
// Counts in bodies (low, digGuard) are written in BASE units and multiplied by the state's body scale s.sc.
//
// Params (all optional):
//   digOrder   corridors to dig, in order, e.g. [0, 2]. A corridor whose plug is gone is skipped.
//   digAt      { [c]: s }  earliest start time per plug (open loop);  digMinF: only start a dig while f >= this
//   digA       { [c]: n }  alternative start condition: army A >= n (reads the board)
//   digQuiet   only start a dig while no squad stands and no horn is up
//   digGuard   while digging, leave to top up a big open gate whose queue (incl. in flight) is <= this (-1 = never)
//   x999       'stream' | 'fever' | 'never'  how the right plug is opened (fever = pop FEVER aimed at it)
//   defend     'never' | 'always' | 'big'    which standing squads to shoot (big = gates with N >= 99)
//   defDelay   s a squad must have stood before the brain answers it (0 = at once)
//   defMinF    defend anything when f < this (panic)
//   feeder     'topup' (reads the rings) | 'rotate' (open loop dwell times) | 'x20' (centre only)
//   low        { [gate type]: n } top-up threshold per gate type (queue + in flight <= n => go and fill it)
//   dwell      { [gate type]: s } rotate feeder dwell time per gate type
//   pop        'never' | 'full' | 'squad'      FEVER: pop as soon as full / only when it also clears a squad on a big gate
//   popAim     'plug' (blast the x999 plug, else the x99 plug) | 'here'
//   popMinA    only pop when A >= this (0 = any)
//   glow       golden gate: 'ignore' | 'follow' (a burning / about-to-burn corridor beats digging and feeding, after
//              squads) | 'greedy' (beats even standing squads) | 'idle' (only instead of feeding) | 'late' (as follow,
//              once the x99 plug is gone)
//   glowLead   s before a telegraphed burn starts at which the cannon leaves for it (flight 0.6 + travel)
//   glowMinF   ignore the glow while the red line f is below this
//   ban        { [c]: true } corridors the brain never shoots while plugged (never-dig rows); banPop: no FEVER
//   noDefend   never fire into a corridor while a squad stands there (never-defend row)
//   noSquadPop (R1.1) never pop FEVER while a squad is announced or standing (with noDefend: a player that never clears
//              a squad by any means)

import { CX, corridorOf, meterFull, isOpen } from './sim.js';

export const newMem = () => ({ c: 1, mode: 0, until: 0, rot: 0 });
export const cloneMem = (m) => ({ c: m.c, mode: m.mode, until: m.until, rot: m.rot });

// bodies already fired toward corridor c
export function inFlight(s, c) { let n = 0; for (let i = 0; i < s.flC.length; i++) if (s.flC[i] === c) n++; return n; }
export const corrOfType = (s, g) => (s.type[0] === g ? 0 : s.type[1] === g ? 1 : 2);
export const capOf = (s, c) => s.gt[s.type[c]].cap;
export const nOf = (s, c) => s.gt[s.type[c]].N;
const fireAt = (c, pop = false) => ({ touch: true, x: CX[c], pop });

export const DEFAULT = {
  digOrder: [0, 2], digAt: { 0: 6, 2: 20 }, digMinF: 0, digA: null, digGuard: 2,
  x999: 'stream', defend: 'always', defDelay: 0, defMinF: 0,
  feeder: 'topup', low: { 0: 5, 1: 6, 2: 4 }, dwell: { 0: 1.8, 1: 2.4, 2: 1.4 },
  pop: 'full', popAim: 'plug', popMinA: 0, ban: null, banPop: false, noDefend: false, noSquadPop: false,
  glow: 'ignore', glowLead: 1.1, glowMinF: 0,
};

export function wantsDefend(s, P, c) {
  if (s.sq[c] <= 0 || P.noDefend || P.defend === 'never' && !(P.defMinF > 0 && s.f < P.defMinF)) return false;
  if (P.defMinF > 0 && s.f < P.defMinF) return true;
  if (P.defend === 'big' && nOf(s, c) < 99) return false;
  return s.sqT[c] >= Math.round((P.defDelay || 0) * 30);
}

// the plug FEVER should blast, or -1
function popTarget(s, P) {
  if (P.popAim !== 'plug') return -1;
  const r = corrOfType(s, 2);
  if (s.plug[r] > 0 && !(P.ban && P.ban[r])) return r;
  if (s.plug[0] > 0 && !(P.ban && P.ban[0])) return 0;
  return -1;
}

// the corridor a glow-reading player is heading for now, or -1: the burning glow (while a body fired now still lands in
// it) else the flickering next one once it is within `glowLead` s; it must be worth it (plug to dig, squad to trade,
// open gate whose ring has room)
export function glowGo(s, P) {
  if (!s.p.glow || !P.glow || P.glow === 'ignore' || s.f < (P.glowMinF || 0)) return -1;
  const tick = s.tick, lead = Math.round((P.glowLead ?? 1.1) * 30);
  let c = -1;
  if (s.glC >= 0 && s.glEnd - tick > s.K.FLIGHT) c = s.glC;
  else if (s.glNC >= 0 && s.glNT - tick <= lead && s.glNT - tick <= Math.round(s.p.glow.tele * 30)) c = s.glNC;
  if (c < 0) return -1;
  if (s.plug[c] > 0) return P.ban && P.ban[c] ? -1 : c;
  if (s.sq[c] > 0) return wantsDefend(s, P, c) ? c : -1;
  return s.q[c] + inFlight(s, c) < capOf(s, c) ? c : -1;
}

/** (R1.1) a squad announced by a horn or standing in a corridor */
export const squadUp = (s) => s.annC >= 0 || s.sq[0] > 0 || s.sq[1] > 0 || s.sq[2] > 0;

export function brainAct(s, mem, P) {
  // 1. FEVER
  if (!P.banPop && !(P.noSquadPop && squadUp(s)) && P.pop !== 'never' && meterFull(s) && s.A >= (P.popMinA || 0) * s.sc) {
    let go = P.pop === 'full';
    if (P.pop === 'squad') go = [0, 1, 2].some((c) => s.sq[c] > 0 && nOf(s, c) >= 99) || popTarget(s, P) >= 0;
    if (go) {
      const tc = popTarget(s, P);
      const here = corridorOf(s.cx);
      if (tc < 0) return { touch: true, x: here >= 0 ? CX[here] : CX[mem.c], pop: here >= 0 };
      if (here === tc) return fireAt(tc, true);
      mem.c = tc; return fireAt(tc);
    }
  }
  const gc = glowGo(s, P);
  if (gc >= 0 && P.glow === 'greedy') { mem.c = gc; return fireAt(gc); }
  // 2. defend standing squads (the one that has stood longest first)
  let dc = -1;
  for (let c = 0; c < 3; c++) if (wantsDefend(s, P, c) && (dc < 0 || s.sqT[c] > s.sqT[dc])) dc = c;
  if (dc >= 0) { mem.c = dc; return fireAt(dc); }
  if (gc >= 0 && (P.glow === 'follow' || (P.glow === 'late' && s.plug[0] === 0))) { mem.c = gc; return fireAt(gc); }
  // 3. dig
  const dig = nextDig(s, P);
  if (dig >= 0) {
    // keep the big open gates from running dry while digging a long plug
    if (P.digGuard >= 0) {
      for (const g of [2, 0]) {
        const c = corrOfType(s, g);
        if (c === dig || !isOpen(s, c) || s.sq[c] > 0) continue;
        const have = s.q[c] + inFlight(s, c);
        if (mem.mode === 2 && mem.c === c && have < capOf(s, c)) return fireAt(c);
        if (have <= P.digGuard * s.sc) { mem.mode = 2; mem.c = c; return fireAt(c); }
      }
    }
    mem.mode = 1; mem.c = dig; return fireAt(dig);
  }
  if (gc >= 0 && P.glow === 'idle') { mem.c = gc; return fireAt(gc); }
  // 4. feed
  return feed(s, mem, P);
}

export function nextDig(s, P) {
  for (const c of P.digOrder || []) {
    if (s.plug[c] <= 0) continue;
    if (P.ban && P.ban[c]) continue;
    const isR = c === 2;
    if (isR && P.x999 !== 'stream') continue;
    const at = P.digAt && P.digAt[c] != null ? P.digAt[c] : 0;
    const aOk = P.digA && P.digA[c] != null ? s.A >= P.digA[c] * s.sc : false;
    // digQuiet: do not START a dig while a squad stands or the horn is up (a started dig is finished)
    if (P.digQuiet && s.plug[c] >= s.plug0[c] && (s.annC >= 0 || s.sq[0] > 0 || s.sq[1] > 0 || s.sq[2] > 0)) return -1;
    if ((s.t >= at || aOk) && s.f >= (P.digMinF || 0)) return c;
    return -1; // order is strict: do not skip ahead to a later plug
  }
  return -1;
}

export function feed(s, mem, P) {
  // feeding never shoots a standing squad: answering squads is the defend rule's job
  const avail = (c) => isOpen(s, c) && s.sq[c] === 0;
  if (P.feeder === 'x20') { const c = corrOfType(s, 1); mem.c = c; return fireAt(c); }
  if (P.feeder === 'rotate') {
    // open loop: cycle over the open gates, biggest first, a fixed dwell at each
    const order = [2, 0, 1].map((g) => corrOfType(s, g)).filter(avail);
    if (!order.length) return fallback(s, mem, P, avail);
    if (s.t >= mem.until || !order.includes(mem.c)) {
      mem.rot = (mem.rot + 1) % order.length;
      mem.c = order[mem.rot % order.length];
      mem.until = s.t + (P.dwell[s.type[mem.c]] || 1.5);
    }
    return fireAt(mem.c);
  }
  // topup: stay until the queue is full, then go to the biggest gate that is low, else x20
  if (mem.mode === 3 && avail(mem.c)) {
    const g = s.type[mem.c];
    if (s.q[mem.c] + inFlight(s, mem.c) < capOf(s, mem.c) && g !== 1) return fireAt(mem.c);
  }
  for (const g of [2, 0]) {
    const c = corrOfType(s, g);
    if (!avail(c) || s.sq[c] > 0) continue;
    if (s.q[c] + inFlight(s, c) <= (P.low[g] ?? 4) * s.sc) { mem.mode = 3; mem.c = c; return fireAt(c); }
  }
  const c1 = corrOfType(s, 1);
  mem.mode = 0;
  if (avail(c1)) { mem.c = c1; return fireAt(c1); }
  return fallback(s, mem, P, avail);
}

// x20 is blocked: feed any open gate, else dig an allowed plug, else shoot a squad (unless banned), else lift
function fallback(s, mem, P, avail) {
  for (const g of [0, 2, 1]) { const c = corrOfType(s, g); if (avail(c)) { mem.c = c; return fireAt(c); } }
  for (const c of [0, 2]) if (s.plug[c] > 0 && !(P.ban && P.ban[c]) && !(c === 2 && P.x999 !== 'stream')) { mem.c = c; return fireAt(c); }
  if (!P.noDefend) { const c1 = corrOfType(s, 1); mem.c = c1; return fireAt(c1); }
  return { touch: false, x: s.cx, pop: false };
}

export const brain = (P, name = 'brain') => {
  const PP = { ...DEFAULT, ...P };
  const mem = newMem();
  return { name, act: (s) => brainAct(s, mem, PP) };
};
