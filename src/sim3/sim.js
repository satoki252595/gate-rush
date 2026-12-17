// Gate Rush v3 ("Tsunami") - deterministic headless simulation core (DIRECTION 2.3).
// No DOM / Three.js. Fixed 30 Hz step, integer tick, mulberry32 RNG seeded per attempt, integer counts
// (blue army A, red courtyard Rn + guard Rg, squads, queues, plugs). Only the front f is a float.
//
// API (same form as src/sim):
//   createStage(stageId, seed, opts?) -> state      opts = { params: <stage table override>, K: <constant overrides> }
//   step(state, input) -> state (mutates)            input = { touch: bool, x: cannon target x, pop: bool }
//   isOver(s), result(s), snapshot(s), stateHash(s), cloneState(s)
//   resampleHidden(s, seed)   planner helper: re-rolls the future that a player cannot see (next sortie time, RNG)
//   corridorOf(x), CX (corridor centres), GT (gate types), gateIn(s, c), redTotal(s), meterFull(s)
//
// Corridors c: 0 left, 1 centre, 2 right. Gate types g: 0 = x99, 1 = x20, 2 = x999 (gate row: x99 L, x20 C, x999 R).

import { STAGES } from './stages.js';

export const HZ = 30;
export const DT = 1 / HZ;

// Constants (DIRECTION 2.3 start values unless noted; overrides via opts.K for tuning sweeps).
export const K0 = {
  X_MAX: 5.2,
  VMAX: 17.2,            // u/s: L<->C (4.3 u) in 0.25 s, L<->R (8.6 u) in 0.5 s, no fire in transit
  WALL_X: 2.15, WALL_BAND: 0.5,
  S: 6, S_FEVER: 9,      // stream bodies per s
  FLIGHT: 18,            // ticks (0.6 s) from the cannon to the gate row
  kb: 0.2, kr: 0.3, Fr: 180, F_MOUTH: 90, F_ARMY: 0.15, MOUTH_WIN: 120, // field (MOUTH_WIN = 4 s in ticks)
  FRONT_V: 0.014, F0: 0.5, OVERRUN: 0.30, SQ_BLEED: 0.0003, // tuned: FRONT_V 0.02 -> 0.014, SQ_BLEED 0.0004 -> 0.0003
  SEIZE: 270,            // ticks a squad may stand before the gate is seized (9 s)
  SEIZE_MUL: 2,          // clearing a seized gate costs this many bodies per squad member
  SEIZE_GRACE: 30,       // ticks after a stream hit during which the seize clock does not run
  OUT_WIN: 8,            // s of output the sortie looks at
  FEVER_T: 180, FEVER_FB: 2.5, FEVER_FILL: 5500, FEVER_GATE_CAP: 0.6, STOMP: 0.03, FEVER_BLAST: 1, // tuned: FILL 2500 -> 5500
  HARD_END: 150,         // s: safety stop (counted as a loss "timeout"; CI checks nobody real gets near it)
  // rule switches for the redesign probes (0 / 'output' = DIRECTION 2.3 as written)
  OVR_STOP: 0,           // 1: while overrun the gates stop instead of running at half speed
  OVR_QLOSS: 0,          // ticks per queued body lost at every gate while overrun (0 = off)
  TARGET: 'output',      // sortie target: 'output' (highest output, last 8 s) | 'queue' (most bodies waiting)
  SQ_EAT: 0,             // ticks per queued body a standing squad kills (0 = off)
  DEF_FILL: 0,           // FEVER meter units per squad member the stream kills (0 = off)
  REGROW: 0,             // R1 snowfall: HP per s a partly dug plug regains once nobody has hit it for REGROW_WAIT ticks
  REGROW_WAIT: 30,
};

// gate types: N bodies out per body in, tau in ticks, queue cap
export const GT = [
  { name: 'x99', N: 99, tau: 18, cap: 10 },
  { name: 'x20', N: 20, tau: 6, cap: 12 },
  { name: 'x999', N: 999, tau: 75, cap: 8 },
];
export const CX = [-4.3, 0, 4.3];

export function corridorOf(x, K = K0) {
  const ax = Math.abs(x);
  if (ax >= K.WALL_X - K.WALL_BAND && ax <= K.WALL_X + K.WALL_BAND) return -1; // over a wall: shots plink
  return x < -K.WALL_X ? 0 : x > K.WALL_X ? 2 : 1;
}

function rnd(s) {
  if (s.meanMode) return 0.5; // planner rollouts on the certainty-equivalent future (mean sortie gaps and squads)
  let a = (s.rs = (s.rs + 0x6d2b79f5) | 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const randInt = (s, lo, hi) => lo + Math.floor(rnd(s) * (hi - lo + 1));
const secT = (v) => Math.round(v * HZ);

export function createStage(stageId, seed, opts = {}) {
  if (seed == null) seed = stageId * 1000 + 17;
  const p = opts.params || STAGES[stageId];
  const K = opts.K ? { ...K0, ...opts.K } : K0;
  const s = {
    stageId, seed, p, K,
    rs: seed | 0, tick: 0, t: 0, over: false, win: false, reason: null,
    A: 0, Rn: Math.round(p.R0 * (opts.mass || 1)) - (p.guard || 0), Rg: p.guard || 0,
    accB: 0, accR: 0, accRho: 0, f: K.F0,
    cx: CX[1], tx: CX[1], fireAcc: 0,
    // in-flight stream bodies: FIFO (constant flight time) of [arrive tick, corridor]
    flT: [], flC: [],
    type: [0, 1, 2],
    plug: [0, 0, 0], plug0: [0, 0, 0], lastHit: [0, 0, 0], regAcc: [0, 0, 0],
    q: [0, 0, 0], prog: [0, 0, 0],
    sq: [0, 0, 0], seized: [0, 0, 0], sqT: [0, 0, 0], sqN: [0, 0, 0], sqHit: [-9999, -9999, -9999],
    lastEmit: [-9999, -9999, -9999],
    out: new Array(3 * 8).fill(0), outSec: 0, // output per corridor in 1 s buckets (ring of OUT_WIN)
    mg: [0, 0, 0], // FEVER meter parts by gate TYPE, in 1/FEVER_FILL units
    feverT: 0,
    // sorties: next strike tick, the range it was drawn from (for resampleHidden), announced corridor
    sNext: 0, sLo: 0, sHi: 0, annC: -1, annT: -1,
    swingNext: p.swing ? secT(p.swing.every) : 0,
    st: {
      firstEmit: [-1, -1, -1], plugOpen: [-1, -1, -1], plugBlast: [0, 0, 0],
      kField: 0, kStream: 0, kFever: 0, kStomp: 0,
      shots: 0, plinks: 0, bounced: 0, dug: [0, 0, 0], defended: 0,
      gateIn: [0, 0, 0], gateOut: [0, 0, 0],
      sorties: 0, seized: 0, sortieLog: [], pops: 0, popT: [], popAim: [],
      peakA: 0, minF: K.F0, overrunTicks: 0, R0: 0,
    },
  };
  // R2 seeded castle: one plug budget per stage, split between the x99 and x999 plugs per attempt (seeded)
  if (p.plugTotal) {
    const u = p.plugSplit[0] + (p.plugSplit[1] - p.plugSplit[0]) * rnd(s);
    s.plug[0] = s.plug0[0] = Math.max(1, Math.round(p.plugTotal * u));
    s.plug[2] = s.plug0[2] = Math.max(1, p.plugTotal - s.plug[0]);
  } else for (let c = 0; c < 3; c++) {
    const hp = p.plug[c] || 0;
    if (hp > 0) {
      const v = Math.round(hp * (1 + (p.plugVar || 0) * (2 * rnd(s) - 1)));
      s.plug[c] = Math.max(1, Math.round(v * (opts.plugMul || 1)));
      s.plug0[c] = s.plug[c];
    }
  }
  const so = p.sortie;
  if (so) {
    // R2: a bimodal first raid (early or late), drawn per attempt
    const first = so.firstModes ? so.firstModes[rnd(s) < 0.5 ? 0 : 1] : so.first;
    s.sLo = secT(first[0]); s.sHi = secT(first[1]);
    s.sNext = s.sLo + Math.floor(rnd(s) * (s.sHi - s.sLo + 1));
  } else s.sNext = 1e9;
  s.st.R0 = redTotal(s);
  return s;
}

export const gateIn = (s, c) => GT[s.type[c]];
export const members = (s, c) => (s.seized[c] ? Math.ceil(s.sq[c] / s.K.SEIZE_MUL) : s.sq[c]);
export function redTotal(s) { return s.Rn + s.Rg + members(s, 0) + members(s, 1) + members(s, 2); }
export const meterSum = (s) => s.mg[0] + s.mg[1] + s.mg[2];
export const meterFull = (s) => s.feverT === 0 && meterSum(s) >= s.K.FEVER_FILL;
export const isOver = (s) => s.over;
export const isOpen = (s, c) => s.plug[c] === 0;
export const mouths = (s) => (s.tick - s.lastEmit[0] < s.K.MOUTH_WIN ? 1 : 0) + (s.tick - s.lastEmit[1] < s.K.MOUTH_WIN ? 1 : 0) + (s.tick - s.lastEmit[2] < s.K.MOUTH_WIN ? 1 : 0);
export function out8(s, c) { let v = 0; for (let b = 0; b < s.K.OUT_WIN; b++) v += s.out[c * 8 + b]; return v; }

// kill n reds of the squad in corridor c (stream trades, field overflow, FEVER clear); returns red kills
function hitSquad(s, c, hits) {
  const before = members(s, c);
  s.sq[c] = Math.max(0, s.sq[c] - hits);
  const after = members(s, c);
  if (s.sq[c] === 0) { s.seized[c] = 0; s.sqT[c] = 0; }
  return before - after;
}

function emit(s, c) {
  const g = s.type[c], N = GT[g].N, K = s.K;
  s.A += N;
  s.out[c * 8 + (s.outSec % K.OUT_WIN)] += N;
  s.lastEmit[c] = s.tick;
  s.st.gateIn[g]++; s.st.gateOut[g] += N;
  if (s.st.firstEmit[g] < 0) s.st.firstEmit[g] = s.tick;
  if (s.feverT === 0) {
    const cap = Math.round(K.FEVER_GATE_CAP * K.FEVER_FILL);
    s.mg[g] = Math.min(cap, s.mg[g] + N);
  }
}

function arrive(s, c) {
  if (s.sq[c] > 0) {
    s.sqHit[c] = s.tick;
    const k = hitSquad(s, c, 1); s.st.kStream += k; s.st.defended++;
    if (s.K.DEF_FILL && k > 0 && s.feverT === 0) { const g = s.type[c]; s.mg[g] = Math.min(Math.round(s.K.FEVER_GATE_CAP * s.K.FEVER_FILL), s.mg[g] + s.K.DEF_FILL * k); }
    return;
  }
  if (s.plug[c] > 0) {
    s.plug[c]--; s.st.dug[c]++; s.lastHit[c] = s.tick;
    if (s.plug[c] === 0) s.st.plugOpen[c] = s.tick;
    return;
  }
  const cap = GT[s.type[c]].cap;
  if (s.q[c] < cap) s.q[c]++; else s.st.bounced++;
}

// kill n courtyard reds: normal first, the armoured guard last, then (courtyard empty) the squads from behind
function killReds(s, n) {
  let k = Math.min(n, s.Rn); s.Rn -= k; let done = k; n -= k;
  if (n > 0) { k = Math.min(n, s.Rg); s.Rg -= k; done += k; n -= k; }
  for (let c = 0; c < 3 && n > 0; c++) if (s.sq[c] > 0) { const take = Math.min(n, s.sq[c]); n -= take; done += hitSquad(s, c, take); }
  return done;
}

export function step(s, inp) {
  if (s.over) return s;
  const K = s.K, p = s.p;
  s.tick++; s.t = s.tick / HZ;
  const tick = s.tick;
  const sec = Math.floor((tick - 1) / HZ);
  if (sec !== s.outSec) { // advance the 1 s output ring
    while (s.outSec < sec) { s.outSec++; const b = s.outSec % K.OUT_WIN; s.out[b] = 0; s.out[8 + b] = 0; s.out[16 + b] = 0; }
  }

  // 1. FEVER pop: blasts the plug in the corridor under the cannon, clears every standing squad
  if (inp && inp.pop && meterFull(s)) {
    s.feverT = K.FEVER_T; s.mg[0] = s.mg[1] = s.mg[2] = 0; s.st.pops++; s.st.popT.push(s.t);
    for (let c = 0; c < 3; c++) if (s.sq[c] > 0) { s.st.kFever += members(s, c); s.sq[c] = 0; s.seized[c] = 0; s.sqT[c] = 0; }
    const c = corridorOf(s.cx, K);
    s.st.popAim.push(c);
    if (K.FEVER_BLAST && c >= 0 && s.plug[c] > 0) { s.plug[c] = 0; s.st.plugBlast[c] = 1; s.st.plugOpen[c] = tick; }
  }
  const fever = s.feverT > 0;

  // 2. cannon (relative drag: no finger, no steering) and the stream
  const touch = !!(inp && inp.touch);
  if (touch) s.tx = Math.max(-K.X_MAX, Math.min(K.X_MAX, inp.x));
  const dx = s.tx - s.cx, v = K.VMAX / HZ;
  s.cx = Math.abs(dx) <= v ? s.tx : s.cx + (dx > 0 ? v : -v);
  const cc = corridorOf(s.cx, K);
  if (touch && cc === corridorOf(s.tx, K)) {
    s.fireAcc += fever ? K.S_FEVER : K.S;
    while (s.fireAcc >= HZ) {
      s.fireAcc -= HZ; s.st.shots++;
      if (cc < 0) s.st.plinks++;
      else { s.flT.push(tick + K.FLIGHT); s.flC.push(cc); }
    }
  }
  // 3. arrivals at the gate row
  while (s.flT.length && s.flT[0] <= tick) { s.flT.shift(); arrive(s, s.flC.shift()); }

  // 4. stage 2: the x20 / x99 arches swap the left and centre corridors; queues stay with the corridor
  if (p.swing && tick >= s.swingNext) {
    s.swingNext += secT(p.swing.every);
    const t0 = s.type[0]; s.type[0] = s.type[1]; s.type[1] = t0;
    for (let c = 0; c < 2; c++) {
      const g = GT[s.type[c]];
      if (s.q[c] > g.cap) { s.st.bounced += s.q[c] - g.cap; s.q[c] = g.cap; }
      s.prog[c] = Math.min(s.prog[c], 4 * g.tau);
    }
  }

  // 5. sorties: announce (horn + banner) warn s early at the open gate with the highest output in the last 8 s
  const so = p.sortie;
  if (so) {
    if (s.annC < 0 && tick >= s.sNext - secT(so.warn)) {
      let best = -1, bv = -1;
      for (const c of [1, 0, 2]) { // ties go to the centre
        if (s.plug[c] > 0 || s.sq[c] > 0) continue;
        const o = K.TARGET === 'queue' ? s.q[c] * 1000 + out8(s, c) / 1e4 : out8(s, c);
        if (o > bv) { bv = o; best = c; }
      }
      if (best >= 0 && s.Rn >= 10) { s.annC = best; s.annT = s.sNext; }
      else { s.sLo = s.sNext + secT(so.every[0]); s.sHi = s.sNext + secT(so.every[1]); s.sNext = s.sLo + Math.floor(rnd(s) * (s.sHi - s.sLo + 1)); }
    }
    if (s.annC >= 0 && tick >= s.annT) {
      const c = s.annC;
      const n = Math.min(randInt(s, so.squad[0], so.squad[1]), s.Rn);
      if (s.sq[c] === 0 && n > 0) { s.Rn -= n; s.sq[c] = n; s.sqN[c] = n; s.seized[c] = 0; s.sqT[c] = 0; s.st.sorties++; s.st.sortieLog.push([s.t, c, n]); }
      s.annC = -1; s.annT = -1;
      s.sLo = tick + secT(so.every[0]); s.sHi = tick + secT(so.every[1]);
      s.sNext = s.sLo + Math.floor(rnd(s) * (s.sHi - s.sLo + 1));
    }
  }
  let sqMembers = 0;
  for (let c = 0; c < 3; c++) {
    if (s.sq[c] <= 0) continue;
    if (tick - s.sqHit[c] > K.SEIZE_GRACE) s.sqT[c]++; // "left 9 s": the seize clock stops while the squad is being hit
    if (K.SQ_EAT && s.q[c] > 0 && s.sqT[c] % K.SQ_EAT === 0) s.q[c]--;
    if (!s.seized[c] && s.sqT[c] >= K.SEIZE) { s.seized[c] = 1; s.sq[c] *= K.SEIZE_MUL; s.st.seized++; }
    sqMembers += members(s, c);
  }

  // R1 snowfall: a partly dug plug that nobody hits fills back up
  if (K.REGROW) for (let c = 0; c < 3; c++) {
    if (s.plug[c] <= 0 || s.plug[c] >= s.plug0[c] || tick - s.lastHit[c] < K.REGROW_WAIT) continue;
    s.regAcc[c] += K.REGROW;
    if (s.regAcc[c] >= HZ) { s.regAcc[c] -= HZ; s.plug[c]++; }
  }

  // 6. gates: one queued body every tau (x2 while overrun, x0.5 in FEVER); halted by a squad or a plug
  const overrun = s.f < K.OVERRUN;
  const rate = (overrun ? (K.OVR_STOP ? 0 : 2) : 4) * (fever ? 2 : 1);
  if (overrun && K.OVR_QLOSS && tick % K.OVR_QLOSS === 0) for (let c = 0; c < 3; c++) if (s.q[c] > 0) s.q[c]--;
  for (let c = 0; c < 3; c++) {
    if (s.plug[c] > 0 || s.sq[c] > 0) continue;
    const thr = 4 * GT[s.type[c]].tau;
    if (s.q[c] > 0) {
      s.prog[c] += rate;
      if (s.prog[c] >= thr) { s.prog[c] -= thr; s.q[c]--; emit(s, c); }
    } else if (s.prog[c] < thr) s.prog[c] = Math.min(thr, s.prog[c] + rate);
  }

  // 7. field: blue kills kb*min(A,Fb)*G, red kills kr*min(Rc,Fr); the front moves with the balance
  const m = mouths(s);
  const Rc = s.Rn + s.Rg;
  let G = 1;
  if (s.Rn === 0 && s.Rg > 0 && p.arm > 0) { const r = s.A / p.arm; G = r >= 1 ? 1 : r * r; }
  const Fb = (K.F_MOUTH * m + K.F_ARMY * s.A) * (fever ? K.FEVER_FB : 1);
  const Kb = K.kb * Math.min(s.A, Fb) * G;
  const Kr = Rc > 0 ? (p.kr ?? K.kr) * Math.min(Rc, p.Fr ?? K.Fr) : 0; // stage may set its courtyard frontage
  s.accB += Kb / HZ;
  if (s.accB >= 1) { const n = Math.floor(s.accB); s.accB -= n; s.st.kField += killReds(s, n); }
  s.accR += Kr / HZ;
  if (s.accR >= 1) { const n = Math.floor(s.accR); s.accR -= n; s.A = Math.max(0, s.A - n); }
  if (Kb + Kr > 0) s.f += (K.FRONT_V * (Kb - Kr)) / (Kb + Kr) / HZ;
  s.f -= (K.SQ_BLEED * sqMembers) / HZ;
  if (s.f > 1) s.f = 1;
  if (s.t <= p.rhoT && p.rho > 0) { s.accRho += p.rho / HZ; if (s.accRho >= 1) { const n = Math.floor(s.accRho); s.accRho -= n; s.Rn += n; } }

  // 8. FEVER clock; the golden giant stomps in the last second
  if (s.feverT > 0) {
    s.feverT--;
    if (s.feverT === HZ) { const n = Math.floor(K.STOMP * (s.Rn + s.Rg)); s.st.kStomp += killReds(s, n); }
  }

  // 9. stats, win / lose
  const st = s.st;
  if (s.A > st.peakA) st.peakA = s.A;
  if (s.f < st.minF) st.minF = s.f;
  if (overrun) st.overrunTicks++;
  if (redTotal(s) <= 0) { s.over = true; s.win = true; s.reason = 'clear'; }
  else if (s.f <= 0) { s.f = 0; s.over = true; s.win = false; s.reason = 'front'; }
  else if (s.t >= K.HARD_END) { s.over = true; s.win = false; s.reason = 'timeout'; }
  return s;
}

// Re-roll what the player cannot know yet (planner rollouts must not read the future): the RNG stream and, when
// the next sortie is not announced yet, its strike time inside the range it was drawn from (conditioned on "not yet").
// mean = true: the certainty-equivalent future instead (every later draw is the middle of its range).
export function resampleHidden(s, seed, mean = false) {
  s.rs = seed | 0;
  if (mean) s.meanMode = true;
  if (!s.p.sortie || s.annC >= 0) return s;
  const warn = secT(s.p.sortie.warn);
  const lo = Math.max(s.sLo, s.tick + warn + 1), hi = s.sHi;
  if (hi >= lo) s.sNext = lo + Math.floor(rnd(s) * (hi - lo + 1));
  return s;
}

export function result(s) {
  const st = s.st, p = s.p;
  const kills = st.kField + st.kStream + st.kFever + st.kStomp;
  const starConds = { clear: s.win, noSeize: s.win && st.seized === 0, inPar: s.win && s.t <= p.par, par: p.par };
  const stars = s.win ? 1 + (starConds.noSeize ? 1 : 0) + (starConds.inPar ? 1 : 0) : 0;
  const f3 = (tk) => (tk < 0 ? null : tk / HZ);
  return {
    win: s.win, reason: s.reason, time: s.t, stars, starConds,
    A: s.A, peakA: st.peakA, redLeft: redTotal(s), f: s.f, minF: st.minF, overrunT: st.overrunTicks / HZ,
    first: { x20: f3(st.firstEmit[1]), x99: f3(st.firstEmit[0]), x999: f3(st.firstEmit[2]) },
    plugOpen: st.plugOpen.map(f3), plugBlast: st.plugBlast.slice(),
    kills, gateShare: kills > 0 ? st.kField / kills : 0,
    kField: st.kField, kStream: st.kStream, kFever: st.kFever, kStomp: st.kStomp,
    sorties: st.sorties, seized: st.seized, pops: st.pops, popT: st.popT.slice(), popAim: st.popAim.slice(),
    gateIn: st.gateIn.slice(), gateOut: st.gateOut.slice(), shots: st.shots, plinks: st.plinks, bounced: st.bounced,
  };
}

export function snapshot(s) {
  return {
    t: +s.t.toFixed(3), A: s.A, R: redTotal(s), Rg: s.Rg, f: +s.f.toFixed(4), cx: +s.cx.toFixed(2),
    gates: [0, 1, 2].map((c) => ({ type: GT[s.type[c]].name, plug: s.plug[c], q: s.q[c], squad: members(s, c), seized: !!s.seized[c] })),
    meter: +(meterSum(s) / s.K.FEVER_FILL).toFixed(3), fever: s.feverT, ann: s.annC,
  };
}

export function stateHash(s) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= v | 0; h = Math.imul(h, 16777619) >>> 0; };
  mix(s.tick); mix(s.A); mix(s.Rn); mix(s.Rg); mix(Math.round(s.f * 1e6)); mix(Math.round(s.cx * 1000)); mix(s.fireAcc);
  mix(Math.round(s.accB * 1e6)); mix(Math.round(s.accR * 1e6)); mix(s.feverT); mix(s.sNext); mix(s.annC); mix(s.rs);
  for (let c = 0; c < 3; c++) { mix(s.type[c]); mix(s.plug[c]); mix(s.q[c]); mix(s.prog[c]); mix(s.sq[c]); mix(s.seized[c]); mix(s.sqT[c]); mix(s.mg[c]); mix(s.regAcc[c]); }
  for (let i = 0; i < s.flT.length; i++) { mix(s.flT[i]); mix(s.flC[i]); }
  return h.toString(16);
}

export function cloneState(s) {
  return {
    ...s,
    flT: s.flT.slice(), flC: s.flC.slice(), type: s.type.slice(),
    plug: s.plug.slice(), plug0: s.plug0, lastHit: s.lastHit.slice(), regAcc: s.regAcc.slice(), q: s.q.slice(), prog: s.prog.slice(),
    sq: s.sq.slice(), seized: s.seized.slice(), sqT: s.sqT.slice(), sqN: s.sqN.slice(), sqHit: s.sqHit.slice(),
    lastEmit: s.lastEmit.slice(), out: s.out.slice(), mg: s.mg.slice(),
    st: {
      ...s.st, firstEmit: s.st.firstEmit.slice(), plugOpen: s.st.plugOpen.slice(), plugBlast: s.st.plugBlast.slice(),
      dug: s.st.dug.slice(), gateIn: s.st.gateIn.slice(), gateOut: s.st.gateOut.slice(),
      sortieLog: s.st.sortieLog.slice(), popT: s.st.popT.slice(), popAim: s.st.popAim.slice(),
    },
  };
}

// Light clone for planner rollouts: stats arrays are shared (rollouts never read them back).
export function cloneLight(s) {
  return {
    ...s,
    flT: s.flT.slice(), flC: s.flC.slice(), type: s.type.slice(),
    plug: s.plug.slice(), lastHit: s.lastHit.slice(), regAcc: s.regAcc.slice(), q: s.q.slice(), prog: s.prog.slice(),
    sq: s.sq.slice(), seized: s.seized.slice(), sqT: s.sqT.slice(), sqN: s.sqN.slice(), sqHit: s.sqHit.slice(),
    lastEmit: s.lastEmit.slice(), out: s.out.slice(), mg: s.mg.slice(),
    st: ROLL_ST,
  };
}
// a throwaway stats sink for rollouts
const ROLL_ST = {
  firstEmit: [0, 0, 0], plugOpen: [0, 0, 0], plugBlast: [0, 0, 0], kField: 0, kStream: 0, kFever: 0, kStomp: 0,
  shots: 0, plinks: 0, bounced: 0, dug: [0, 0, 0], defended: 0, gateIn: [0, 0, 0], gateOut: [0, 0, 0],
  sorties: 0, seized: 0, sortieLog: { push() {} }, pops: 0, popT: { push() {} }, popAim: { push() {} },
  peakA: 0, minF: 0, overrunTicks: 0, R0: 0,
};
