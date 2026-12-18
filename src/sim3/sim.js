// Gate Rush v3 ("Tsunami") - deterministic headless simulation core.
// Rules: DIRECTION 2.3 as implemented in P1 (see p1/REPORT.md section 2) + RULES-v2 / P1c decisions:
//   golden gate (stage field `glow`), execution damping always on (fire while sliding, VMAX 34 u/s, corridor assist),
//   the stream at 18 bodies/s: every quantity counted in bodies is x SCALE (3) so the dynamics per second are unchanged.
// No DOM / Three.js. Fixed 30 Hz step, integer tick, mulberry32 RNG seeded per attempt, integer counts.
// Only the front f is a float. The renderer contract is src/sim3/API.md (createStage, step, view, events, result).
//
// Corridors c: 0 left, 1 centre, 2 right. Gate types g: 0 = x99, 1 = x20, 2 = x999 (gate row: x99 L, x20 C, x999 R;
// stage 2 swings the x20 and x99 arches between the left and centre corridors).

import { STAGES } from './stages.js';

export const HZ = 30;
export const DT = 1 / HZ;

// Constants. Body-counted values are written in BASE units (the P1 6 bodies/s game) and multiplied by SCALE at
// createStage (marked "x SCALE"); everything else is per second / per tick and does not change with SCALE.
// Overrides: opts.K (all stages) and the stage field `K` (that stage only).
export const K0 = {
  SCALE: 3,              // bodies per P1 body: 3 => 18 bodies/s stream (decision 2 of P1c)
  X_MAX: 5.2,
  VMAX: 34,              // u/s cannon speed (damping; P1 17.2): L<->C 0.126 s, L<->R 0.25 s
  FIRE_MOVE: 1,          // damping: the cannon fires while it slides; each body goes to the corridor under the cannon
  ASSIST: 1,             // corridor assist: a resting finger target eases to the nearest corridor centre
  ASSIST_REST: 4,        // ticks the target must rest (within ASSIST_EPS u) before the assist takes over
  ASSIST_EPS: 0.05,
  WALL_X: 2.15, WALL_BAND: 0.5,
  S: 6, S_FEVER: 9,      // stream bodies per s (x SCALE: 18 / 27)
  FLIGHT: 18,            // ticks (0.6 s) from the cannon to the gate row
  kb: 0.2, kr: 0.3, Fr: 180, F_MOUTH: 90, F_ARMY: 0.15, MOUTH_WIN: 120, // Fr, F_MOUTH x SCALE; MOUTH_WIN = 4 s
  // The front f (0 our fort .. 1 castle wall; f < OVERRUN = the red edge is below the gate row; f <= 0 = loss). P1d model:
  //   pressure x: FRONT_MODE 'diff' = (Kb - Kr) / (kr * Fr), the kill-rate gap against the red's full kill rate (x >= -1,
  //     capped at +1); 'ratio' (P1c) = (Kb - Kr) / (Kb + Kr). The line moves FRONT_UP * x when blue wins, FRONT_DOWN * x
  //     when red wins; each red destroyed pushes it FRONT_KILL / (reds at start) toward the castle; standing squads bleed
  //     it (SQ_BLEED per member); it never falls faster than FRONT_FALL_MAX per s; it cannot pass the reds still standing
  //     (f <= 1 - RED_CAP_D * (reds left / reds at start)^RED_CAP_G), so it reaches the wall as the last red falls.
  //   The red frontage grows from RED_RAMP0 to full over RED_RAMP s (the horde pours out of the door).
  //   P1c values: ratio mode, UP = DOWN = 0.014, F0 0.5, OVERRUN 0.30, SQ_BLEED 0.0003, no kill push, ramp or caps.
  FRONT_MODE: 'diff', FRONT_UP: 0.026, FRONT_DOWN: 0.014, FRONT_KILL: 0.37, F0: 0.64, OVERRUN: 0.25,
  SQ_BLEED: 0.0021,      // per member per s (/ SCALE)
  FRONT_FALL_MAX: 0.03, RED_CAP_D: 0.3, RED_CAP_G: 0.5, RED_RAMP: 15, RED_RAMP0: 0.26,
  CASTLE_EASE: 0,        // optional: slows the last stretch before the wall (unused: the red cap does it)
  REIN_STOP: 0.03,       // the castle stops sending reinforcements once its normal courtyard reds fall below this share
  SEIZE: 270,            // ticks a squad may be LEFT standing before the gate is seized (9 s)
  SEIZE_MUL: 2,          // clearing a seized gate costs this many bodies per squad member
  SEIZE_GRACE: 30,       // ticks after a stream hit during which the seize clock does not run
  SORTIE_MIN: 10,        // no sortie when fewer normal courtyard reds remain (x SCALE)
  OUT_WIN: 8,            // s of output the sortie looks at
  FEVER_T: 180, FEVER_FB: 2.5, FEVER_FILL: 5500, FEVER_GATE_CAP: 0.6, STOMP: 0.03, // FEVER_FILL x SCALE
  CRACKS: [0.66, 0.33],  // plug crack events at these HP fractions
  HARD_END: 150,         // s: safety stop (loss "timeout"; the CI counts games past 95 s)
};

// gate types (BASE units): N bodies out per body in, tau in ticks per body, queue cap (x SCALE: 30 / 36 / 24)
export const GT0 = [
  { name: 'x99', N: 99, tau: 18, cap: 10 },
  { name: 'x20', N: 20, tau: 6, cap: 12 },
  { name: 'x999', N: 999, tau: 75, cap: 8 },
];
export const CX = [-4.3, 0, 4.3];
const GT_DEFAULT = GT0.map((g) => ({ ...g, cap: g.cap * K0.SCALE }));
export const GT = GT_DEFAULT; // the default (SCALE 3) table; a state's own table is s.gt

export function corridorOf(x, K = K0) {
  const ax = Math.abs(x);
  if (ax >= K.WALL_X - K.WALL_BAND && ax <= K.WALL_X + K.WALL_BAND) return -1; // over a wall: shots plink
  return x < -K.WALL_X ? 0 : x > K.WALL_X ? 2 : 1;
}
export const nearestCorridor = (x) => (x < -2.15 ? 0 : x > 2.15 ? 2 : 1);

function mulberryStep(s, key) {
  let a = (s[key] = (s[key] + 0x6d2b79f5) | 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
// sorties / plugs stream; meanMode (planner rollouts) = the certainty-equivalent future (middle of every range)
function rnd(s) { return s.meanMode ? 0.5 : mulberryStep(s, 'rs'); }
// the glow's own stream (so the glow never disturbs the sorties)
function grnd(s) { return s.meanMode ? 0.5 : mulberryStep(s, 'gs'); }
const randInt = (s, lo, hi) => lo + Math.floor(rnd(s) * (hi - lo + 1));
const secT = (v) => Math.round(v * HZ);

export function createStage(stageId, seed, opts = {}) {
  if (seed == null) seed = stageId * 1000 + 17;
  const p = opts.params || STAGES[stageId];
  const K = { ...K0, ...(p.K || {}), ...(opts.K || {}) };
  const SC = K.SCALE;
  const gt = GT0.map((g) => ({ ...g, cap: g.cap * SC }));
  const R0 = Math.round(p.R0 * SC * (opts.mass || 1));
  const guard = Math.round((p.guard || 0) * SC);
  const s = {
    stageId, seed, p, K, sc: SC, gt,
    // scaled stage values (bodies)
    FrE: (p.Fr ?? K.Fr) * SC, rhoE: (p.rho || 0) * SC, armE: (p.arm || 0) * SC,
    FILL: K.FEVER_FILL * SC, FMOUTH: K.F_MOUTH * SC, BLEED: K.SQ_BLEED / SC,
    rs: seed | 0, gs: ((seed | 0) ^ 0x9e3779b9) | 0,
    tick: 0, t: 0, over: false, win: false, reason: null,
    A: 0, Rn: R0 - guard, Rg: guard, guardShown: false,
    accB: 0, accR: 0, accRho: 0, f: K.F0, reinOn: true,
    cx: CX[1], tx: CX[1], fireAcc: 0, inX: CX[1], restT: 0,
    flT: [], flC: [], // in-flight stream bodies: FIFO (constant flight time) of [arrive tick, corridor]
    type: [0, 1, 2],
    plug: [0, 0, 0], plug0: [0, 0, 0],
    q: [0, 0, 0], qg: [[], [], []], prog: [0, 0, 0],
    sq: [0, 0, 0], seized: [0, 0, 0], sqT: [0, 0, 0], sqN: [0, 0, 0], sqHit: [-9999, -9999, -9999],
    lastEmit: [-9999, -9999, -9999],
    out: new Array(3 * 8).fill(0), outSec: 0, // output per corridor in 1 s buckets (ring of OUT_WIN)
    mg: [0, 0, 0], // FEVER meter parts by gate TYPE, in bodies
    feverT: 0, feverBlast: -1,
    sNext: 0, sLo: 0, sHi: 0, annC: -1, annT: -1, // sorties: next strike tick, its draw range, announced corridor
    swingNext: p.swing ? secT(p.swing.every) : 0,
    // golden gate: glC burning corridor (-1 none) until glEnd; glNC / glNT the next burn (flickers from glNT - tele)
    glC: -1, glLast: -1, glEnd: 0, glNC: -1, glNT: 0, glLo: 0, glHi: 0, glFlk: false,
    evOn: opts.events !== false, ev: [],
    st: {
      firstEmit: [-1, -1, -1], plugOpen: [-1, -1, -1], plugBlast: [0, 0, 0],
      kField: 0, kStream: 0, kFever: 0, kStomp: 0,
      shots: 0, plinks: 0, bounced: 0, dug: [0, 0, 0], defended: 0,
      gateIn: [0, 0, 0], gateOut: [0, 0, 0],
      sorties: 0, seized: 0, sortieLog: [], pops: 0, popT: [], popAim: [],
      peakA: 0, minF: K.F0, overrunTicks: 0, R0: 0, arr: 0, goldArr: 0, glows: 0, glowOn: 0,
      fTrace: [], fAt30: null, fAt60: null,
    },
  };
  for (let c = 0; c < 3; c++) {
    const hp = p.plug[c] || 0;
    if (hp > 0) {
      const v = hp * (1 + (p.plugVar || 0) * (2 * rnd(s) - 1));
      s.plug[c] = s.plug0[c] = Math.max(1, Math.round(v * SC));
    }
  }
  const so = p.sortie;
  if (so) {
    s.sLo = secT(so.first[0]); s.sHi = secT(so.first[1]);
    s.sNext = s.sLo + Math.floor(rnd(s) * (s.sHi - s.sLo + 1));
  } else s.sNext = 1e9;
  if (p.glow) {
    const g = p.glow;
    s.glLo = secT(g.first[0]); s.glHi = secT(g.first[1]);
    s.glNT = s.glLo + Math.floor(grnd(s) * (s.glHi - s.glLo + 1));
    s.glNC = glowPick(s, -1);
  }
  s.st.R0 = redTotal(s); s.Rn0 = s.Rn; s.R0E = s.st.R0;
  return s;
}

const ev = (s, e) => { if (s.evOn) { e.t = s.t; s.ev.push(e); } };
export const gateIn = (s, c) => s.gt[s.type[c]];
export const members = (s, c) => (s.seized[c] ? Math.ceil(s.sq[c] / s.K.SEIZE_MUL) : s.sq[c]);
export function redTotal(s) { return s.Rn + s.Rg + members(s, 0) + members(s, 1) + members(s, 2); }
export const meterSum = (s) => s.mg[0] + s.mg[1] + s.mg[2];
export const meterFull = (s) => s.feverT === 0 && meterSum(s) >= s.FILL;
export const isOver = (s) => s.over;
export const isOpen = (s, c) => s.plug[c] === 0;
export const mouths = (s) => (s.tick - s.lastEmit[0] < s.K.MOUTH_WIN ? 1 : 0) + (s.tick - s.lastEmit[1] < s.K.MOUTH_WIN ? 1 : 0) + (s.tick - s.lastEmit[2] < s.K.MOUTH_WIN ? 1 : 0);
export function out8(s, c) { let v = 0; for (let b = 0; b < s.K.OUT_WIN; b++) v += s.out[c * 8 + b]; return v; }
export const goldMult = (s) => (s.p.glow ? s.p.glow.mult : 1);

// kill n reds of the squad in corridor c (stream trades, field overflow, FEVER clear); returns red kills
function hitSquad(s, c, hits, by) {
  const before = members(s, c);
  s.sq[c] = Math.max(0, s.sq[c] - hits);
  const after = members(s, c);
  if (s.sq[c] === 0) { s.seized[c] = 0; s.sqT[c] = 0; ev(s, { type: 'squadClear', c, by }); }
  return before - after;
}

function emit(s, c, gold) {
  const g = s.type[c], K = s.K, N = s.gt[g].N * (gold ? goldMult(s) : 1);
  s.A += N;
  s.out[c * 8 + (s.outSec % K.OUT_WIN)] += N;
  s.lastEmit[c] = s.tick;
  s.st.gateIn[g]++; s.st.gateOut[g] += N;
  if (s.st.firstEmit[g] < 0) s.st.firstEmit[g] = s.tick;
  if (s.feverT === 0) {
    const full0 = meterFull(s);
    s.mg[g] = Math.min(Math.round(K.FEVER_GATE_CAP * s.FILL), s.mg[g] + N);
    if (!full0 && meterFull(s)) ev(s, { type: 'feverReady' });
  }
  ev(s, { type: 'emit', c, gate: s.gt[g].name, n: N, gold: !!gold });
}

function plugHit(s, c, w, by) {
  const before = s.plug[c];
  s.plug[c] = Math.max(0, s.plug[c] - w);
  for (const f of s.K.CRACKS) { const lvl = Math.ceil(s.plug0[c] * f); if (before > lvl && s.plug[c] <= lvl && s.plug[c] > 0) ev(s, { type: 'crack', c, level: Math.round(f * 100) }); }
  if (s.plug[c] === 0) { s.st.plugOpen[c] = s.tick; ev(s, { type: 'plugBreak', c, by }); }
}

function arrive(s, c) {
  const gold = s.glC === c ? 1 : 0, w = gold ? goldMult(s) : 1;
  s.st.arr++; if (gold) s.st.goldArr++;
  if (s.sq[c] > 0) {
    s.sqHit[c] = s.tick;
    const k = hitSquad(s, c, w, 'stream'); s.st.kStream += k; s.st.defended++;
    ev(s, { type: 'arrive', c, gold: !!gold, did: 'traded', kills: k });
    return;
  }
  if (s.plug[c] > 0) {
    s.st.dug[c] += Math.min(w, s.plug[c]);
    ev(s, { type: 'arrive', c, gold: !!gold, did: 'dug' });
    plugHit(s, c, w, 'stream');
    return;
  }
  if (s.q[c] < s.gt[s.type[c]].cap) { s.q[c]++; s.qg[c].push(gold); ev(s, { type: 'arrive', c, gold: !!gold, did: 'queued' }); }
  else { s.st.bounced++; ev(s, { type: 'arrive', c, gold: !!gold, did: 'bounced' }); }
}

// kill n courtyard reds: normal first, the armoured guard last, then (courtyard empty) the squads from behind
function killReds(s, n) {
  let k = Math.min(n, s.Rn); s.Rn -= k; let done = k; n -= k;
  if (n > 0) { k = Math.min(n, s.Rg); s.Rg -= k; done += k; n -= k; }
  for (let c = 0; c < 3 && n > 0; c++) if (s.sq[c] > 0) { const take = Math.min(n, s.sq[c]); n -= take; done += hitSquad(s, c, take, 'army'); }
  return done;
}

// the next burning corridor: an OPEN gate (glow.open) other than the last; none open => the centre.
// meanMode (planner rollouts): the next candidate after the last one (a rotating, mid-range future)
function glowPick(s, last) {
  let cand = [0, 1, 2].filter((c) => !s.p.glow.open || s.plug[c] === 0);
  if (!cand.length) cand = [1];
  const other = cand.filter((c) => c !== last);
  if (other.length) cand = other;
  if (s.meanMode) return cand.find((c) => c > last) ?? cand[0];
  return cand[Math.floor(grnd(s) * cand.length)];
}

function glowStep(s) {
  const g = s.p.glow, tick = s.tick;
  if (s.glC >= 0 && tick >= s.glEnd) { ev(s, { type: 'glowEnd', c: s.glC }); s.glC = -1; }
  if (s.glNC >= 0 && !s.glFlk && tick >= s.glNT - secT(g.tele)) { s.glFlk = true; ev(s, { type: 'glowFlicker', c: s.glNC, inS: Math.max(0, s.glNT - tick) / HZ }); }
  if (s.glC < 0 && s.glNC >= 0 && tick >= s.glNT) {
    s.glC = s.glLast = s.glNC; s.glEnd = tick + secT(g.len); s.st.glows++; s.glFlk = false;
    ev(s, { type: 'glowBurn', c: s.glC, forS: g.len });
    s.glLo = s.glEnd + secT(g.gap[0]); s.glHi = s.glEnd + secT(g.gap[1]);
    s.glNT = s.glLo + Math.floor(grnd(s) * (s.glHi - s.glLo + 1));
    s.glNC = glowPick(s, s.glC);
  }
  if (s.glC >= 0) s.st.glowOn++;
}

export function step(s, inp) {
  if (s.over) return s;
  const K = s.K, p = s.p;
  if (s.evOn) s.ev = [];
  s.tick++; s.t = s.tick / HZ;
  const tick = s.tick;
  const sec = Math.floor((tick - 1) / HZ);
  if (sec !== s.outSec) { // advance the 1 s output ring
    while (s.outSec < sec) { s.outSec++; const b = s.outSec % K.OUT_WIN; s.out[b] = 0; s.out[8 + b] = 0; s.out[16 + b] = 0; }
  }

  // 1. FEVER pop: blasts the plug in the corridor under the cannon, clears every standing squad
  if (inp && inp.pop && meterFull(s)) {
    s.feverT = K.FEVER_T; s.mg[0] = s.mg[1] = s.mg[2] = 0; s.st.pops++; s.st.popT.push(s.t);
    for (let c = 0; c < 3; c++) if (s.sq[c] > 0) { s.st.kFever += members(s, c); s.sq[c] = 0; s.seized[c] = 0; s.sqT[c] = 0; ev(s, { type: 'squadClear', c, by: 'fever' }); }
    const c = corridorOf(s.cx, K);
    s.st.popAim.push(c);
    s.feverBlast = c >= 0 && s.plug[c] > 0 ? c : -1;
    ev(s, { type: 'feverPop', c, blast: s.feverBlast });
    if (s.feverBlast >= 0) { s.plug[c] = 0; s.st.plugBlast[c] = 1; s.st.plugOpen[c] = tick; ev(s, { type: 'plugBreak', c, by: 'fever' }); }
  }
  const fever = s.feverT > 0;

  // 2. golden gate: the glow in force at this tick (arrivals below are judged against it)
  if (p.glow) glowStep(s);

  // 3. cannon (relative drag: no finger, no steering), corridor assist, the stream
  const touch = !!(inp && inp.touch);
  if (touch) {
    const x = Math.max(-K.X_MAX, Math.min(K.X_MAX, inp.x));
    if (Math.abs(x - s.inX) <= K.ASSIST_EPS) s.restT++; else s.restT = 0;
    s.inX = x;
    s.tx = K.ASSIST && s.restT >= K.ASSIST_REST ? CX[nearestCorridor(x)] : x;
  }
  const dx = s.tx - s.cx, v = K.VMAX / HZ;
  s.cx = Math.abs(dx) <= v ? s.tx : s.cx + (dx > 0 ? v : -v);
  const cc = corridorOf(s.cx, K);
  if (touch && (K.FIRE_MOVE || cc === corridorOf(s.tx, K))) {
    s.fireAcc += (fever ? K.S_FEVER : K.S) * s.sc;
    while (s.fireAcc >= HZ) {
      s.fireAcc -= HZ; s.st.shots++;
      ev(s, { type: 'shot', c: cc, x: s.cx });
      if (cc < 0) { s.st.plinks++; ev(s, { type: 'arrive', c: -1, gold: false, did: 'plinked', x: s.cx }); }
      else { s.flT.push(tick + K.FLIGHT); s.flC.push(cc); }
    }
  }
  // 4. arrivals at the gate row
  while (s.flT.length && s.flT[0] <= tick) { s.flT.shift(); arrive(s, s.flC.shift()); }

  // 5. stage 2: the x20 / x99 arches swap the left and centre corridors; queues stay with the corridor
  if (p.swing && tick >= s.swingNext) {
    s.swingNext += secT(p.swing.every);
    const t0 = s.type[0]; s.type[0] = s.type[1]; s.type[1] = t0;
    for (let c = 0; c < 2; c++) {
      const g = s.gt[s.type[c]];
      if (s.q[c] > g.cap) { s.st.bounced += s.q[c] - g.cap; s.q[c] = g.cap; s.qg[c].length = g.cap; }
      s.prog[c] = Math.min(s.prog[c], 4 * g.tau);
    }
    ev(s, { type: 'swing', gates: s.type.map((g) => s.gt[g].name) });
  }

  // 6. sorties: horn + banner `warn` s early at the open gate with the highest output in the last 8 s
  const so = p.sortie;
  if (so && !(so.max != null && s.st.sorties >= so.max)) { // `max` (stage 0): no strikes after that many squads stood
    if (s.annC < 0 && tick >= s.sNext - secT(so.warn)) {
      let best = -1, bv = -1;
      for (const c of [1, 0, 2]) { // ties go to the centre
        if (s.plug[c] > 0 || s.sq[c] > 0) continue;
        const o = out8(s, c);
        if (o > bv) { bv = o; best = c; }
      }
      if (best >= 0 && s.Rn >= K.SORTIE_MIN * s.sc) { s.annC = best; s.annT = s.sNext; ev(s, { type: 'horn', c: best, inS: (s.sNext - tick) / HZ }); }
      else { s.sLo = s.sNext + secT(so.every[0]); s.sHi = s.sNext + secT(so.every[1]); s.sNext = s.sLo + Math.floor(rnd(s) * (s.sHi - s.sLo + 1)); }
    }
    if (s.annC >= 0 && tick >= s.annT) {
      const c = s.annC;
      // P2f: `squad1` (optional) sizes the FIRST sortie only - a first-timer who answers it with the stream alone, with
      // no army yet, must clear it in a few seconds; later sorties use `squad`
      const sr = s.st.sorties === 0 && so.squad1 ? so.squad1 : so.squad;
      const n = Math.min(Math.round(randInt(s, sr[0], sr[1]) * s.sc), s.Rn);
      if (s.sq[c] === 0 && n > 0) { s.Rn -= n; s.sq[c] = n; s.sqN[c] = n; s.seized[c] = 0; s.sqT[c] = 0; s.st.sorties++; s.st.sortieLog.push([s.t, c, n]); ev(s, { type: 'squadStand', c, n }); }
      s.annC = -1; s.annT = -1;
      s.sLo = tick + secT(so.every[0]); s.sHi = tick + secT(so.every[1]);
      s.sNext = s.sLo + Math.floor(rnd(s) * (s.sHi - s.sLo + 1));
    }
  }
  let sqMembers = 0;
  for (let c = 0; c < 3; c++) {
    if (s.sq[c] <= 0) continue;
    if (tick - s.sqHit[c] > K.SEIZE_GRACE) s.sqT[c]++; // "left 9 s": the seize clock stops while the squad is being hit
    if (!s.seized[c] && s.sqT[c] >= K.SEIZE) { s.seized[c] = 1; s.sq[c] *= K.SEIZE_MUL; s.st.seized++; ev(s, { type: 'seized', c }); }
    sqMembers += members(s, c);
  }

  // 7. gates: queued bodies pass at SCALE / tau per tick (x0.5 while overrun, x2 in FEVER); halted by a squad or a plug
  const overrun = s.f < K.OVERRUN;
  const rate = (overrun ? 2 : 4) * (fever ? 2 : 1) * s.sc;
  for (let c = 0; c < 3; c++) {
    if (s.plug[c] > 0 || s.sq[c] > 0) continue;
    const thr = 4 * s.gt[s.type[c]].tau;
    if (s.q[c] > 0) {
      s.prog[c] += rate;
      while (s.q[c] > 0 && s.prog[c] >= thr) { s.prog[c] -= thr; s.q[c]--; emit(s, c, s.qg[c].shift() || 0); }
      if (s.q[c] === 0 && s.prog[c] > thr) s.prog[c] = thr;
    } else if (s.prog[c] < thr) s.prog[c] = Math.min(thr, s.prog[c] + rate);
  }

  // 8. reinforcements from the castle door (first rhoT s), until the courtyard is nearly empty: then the castle stops,
  //    so a strong run is not held to the clock (P1d); field: blue kills kb*min(A,Fb)*G, red kills kr*min(Rc,Fr)
  if (s.reinOn && (s.t > p.rhoT || s.rhoE <= 0 || s.Rn < K.REIN_STOP * s.Rn0)) s.reinOn = false;
  if (s.reinOn) { s.accRho += s.rhoE / HZ; if (s.accRho >= 1) { const n = Math.floor(s.accRho); s.accRho -= n; s.Rn += n; } }
  const m = mouths(s);
  const Rc = s.Rn + s.Rg;
  let G = 1;
  if (s.Rn === 0 && s.Rg > 0 && s.armE > 0) { const r = s.A / s.armE; G = r >= 1 ? 1 : r * r; }
  if (s.Rn === 0 && s.Rg > 0 && !s.guardShown) { s.guardShown = true; ev(s, { type: 'guard', n: s.Rg }); }
  const Fb = (s.FMOUTH * m + K.F_ARMY * s.A) * (fever ? K.FEVER_FB : 1);
  const Kb = K.kb * Math.min(s.A, Fb) * G;
  const ramp = K.RED_RAMP > 0 ? Math.min(1, K.RED_RAMP0 + ((1 - K.RED_RAMP0) * s.t) / K.RED_RAMP) : 1;
  const Kr = Rc > 0 ? (p.kr ?? K.kr) * Math.min(Rc, s.FrE * ramp) : 0;
  s.accB += Kb / HZ;
  let killedNow = 0;
  if (s.accB >= 1) { const n = Math.floor(s.accB); s.accB -= n; killedNow = killReds(s, n); s.st.kField += killedNow; }
  s.accR += Kr / HZ;
  if (s.accR >= 1) { const n = Math.floor(s.accR); s.accR -= n; s.A = Math.max(0, s.A - n); }
  const f0 = s.f;
  if (Kb + Kr > 0) {
    const x = K.FRONT_MODE === 'diff' ? Math.min(1, (Kb - Kr) / ((p.kr ?? K.kr) * s.FrE)) : (Kb - Kr) / (Kb + Kr);
    let v = x >= 0 ? K.FRONT_UP * x : K.FRONT_DOWN * x;
    if (x > 0 && K.CASTLE_EASE > 0 && 1 - s.f < K.CASTLE_EASE) v *= Math.max(0, 1 - s.f) / K.CASTLE_EASE;
    s.f += v / HZ;
  }
  if (K.FRONT_KILL && killedNow > 0) s.f += (K.FRONT_KILL * killedNow) / s.R0E; // the courtyard empties: the edge recedes
  s.f -= (s.BLEED * sqMembers) / HZ;
  if (K.FRONT_FALL_MAX > 0 && s.f < f0 - K.FRONT_FALL_MAX / HZ) s.f = f0 - K.FRONT_FALL_MAX / HZ;
  if (K.RED_CAP_D > 0) { // no advance past the cap (a line already above it, e.g. after reinforcements, may only fall)
    const cap = 1 - K.RED_CAP_D * Math.pow(Math.max(0, redTotal(s)) / s.R0E, K.RED_CAP_G);
    if (s.f > cap) s.f = f0 <= cap ? cap : Math.min(s.f, f0);
  }
  if (s.f > 1) s.f = 1;
  const overNow = s.f < K.OVERRUN;
  if (overNow !== overrun) ev(s, { type: 'overrun', on: overNow });

  // 9. FEVER clock; the golden giant stomps in the last second
  if (s.feverT > 0) {
    s.feverT--;
    if (s.feverT === HZ) { const n = Math.floor(K.STOMP * (s.Rn + s.Rg)); s.st.kStomp += killReds(s, n); ev(s, { type: 'stomp', n }); }
    if (s.feverT === 0) { s.feverBlast = -1; ev(s, { type: 'feverEnd' }); }
  }

  // 10. stats, win / lose
  const st = s.st;
  if (s.A > st.peakA) st.peakA = s.A;
  if (s.f < st.minF) st.minF = s.f;
  if (overNow) st.overrunTicks++;
  if (tick % 15 === 0) st.fTrace.push(Math.round(s.f * 1000) / 1000); // 2 Hz telemetry of the front
  if (tick === 30 * HZ) st.fAt30 = s.f;
  if (tick === 60 * HZ) st.fAt60 = s.f;
  if (redTotal(s) <= 0) { s.over = true; s.win = true; s.reason = 'clear'; ev(s, { type: 'win' }); }
  else if (s.f <= 0) { s.f = 0; s.over = true; s.win = false; s.reason = 'front'; ev(s, { type: 'loss', reason: 'front', margin: redTotal(s) }); }
  else if (s.t >= K.HARD_END) { s.over = true; s.win = false; s.reason = 'timeout'; ev(s, { type: 'loss', reason: 'timeout', margin: redTotal(s) }); }
  return s;
}

// Re-roll what the player cannot know yet (planner rollouts must not read the future): the RNG streams and, when
// the next sortie / next glow is not announced yet, its time (and the glow's corridor) inside the range it was drawn from.
// mean = true: the certainty-equivalent future instead (every later draw is the middle of its range).
export function resampleHidden(s, seed, mean = false) {
  s.rs = seed | 0; s.gs = (seed ^ 0x51ed270b) | 0;
  if (mean) s.meanMode = true;
  if (s.p.glow) {
    const tele = secT(s.p.glow.tele);
    if (s.glNT - s.tick > tele) {
      const lo = Math.max(s.glLo, s.tick + tele + 1), hi = Math.max(lo, s.glHi);
      s.glNT = lo + Math.floor(grnd(s) * (hi - lo + 1));
      s.glNC = glowPick(s, s.glC >= 0 ? s.glC : s.glLast);
    }
  }
  if (!s.p.sortie || s.annC >= 0) return s;
  const warn = secT(s.p.sortie.warn);
  const lo = Math.max(s.sLo, s.tick + warn + 1), hi = s.sHi;
  if (hi >= lo) s.sNext = lo + Math.floor(rnd(s) * (hi - lo + 1));
  return s;
}

export function result(s) {
  const st = s.st, p = s.p;
  const kills = st.kField + st.kStream + st.kFever + st.kStomp;
  const goldShare = st.arr > 0 ? st.goldArr / st.arr : 0;
  const goldStar = p.goldStar ?? 0.6;
  const starConds = { clear: s.win, noSeize: s.win && st.seized === 0, goldRush: s.win && !!p.glow && goldShare >= goldStar, goldShare, goldStar, seized: st.seized };
  const stars = s.win ? 1 + (starConds.noSeize ? 1 : 0) + (starConds.goldRush ? 1 : 0) : 0;
  const f3 = (tk) => (tk < 0 ? null : tk / HZ);
  return {
    win: s.win, reason: s.reason, time: s.t, stars, starConds, margin: s.win ? 0 : redTotal(s),
    A: s.A, peakA: st.peakA, redLeft: redTotal(s), f: s.f, minF: st.minF, overrunT: st.overrunTicks / HZ,
    // front telemetry (P1d): share of the run with the red edge below the gate row, the front at 30 s / 60 s (null if the
    // run ended before) and at the end, and a 2 Hz trace of f
    frontBelowShare: s.tick > 0 ? st.overrunTicks / s.tick : 0, frontAt30: st.fAt30, frontAt60: st.fAt60, frontEnd: s.f,
    frontTrace: st.fTrace.slice(), redStart: st.R0,
    first: { x20: f3(st.firstEmit[1]), x99: f3(st.firstEmit[0]), x999: f3(st.firstEmit[2]) },
    plugOpen: st.plugOpen.map(f3), plugBlast: st.plugBlast.slice(),
    kills, gateShare: kills > 0 ? st.kField / kills : 0,
    kField: st.kField, kStream: st.kStream, kFever: st.kFever, kStomp: st.kStomp,
    sorties: st.sorties, seized: st.seized, pops: st.pops, popT: st.popT.slice(), popAim: st.popAim.slice(),
    gateIn: st.gateIn.slice(), gateOut: st.gateOut.slice(), shots: st.shots, plinks: st.plinks, bounced: st.bounced,
    goldShare, glows: st.glows, glowOn: st.glowOn / HZ,
  };
}

// The renderer's per-frame read (API.md). Plain data; does not change the state.
export function view(s) {
  const K = s.K, tick = s.tick, g = s.p.glow;
  const corr = [0, 1, 2].map((c) => {
    const gt = s.gt[s.type[c]];
    let squad = null;
    if (s.sq[c] > 0) squad = { n: members(s, c), state: s.seized[c] ? 'seized' : 'standing', standS: s.sqT[c] / HZ, seizeInS: s.seized[c] ? 0 : Math.max(0, K.SEIZE - s.sqT[c]) / HZ };
    else if (s.annC === c) squad = { n: null, state: 'announced', inS: Math.max(0, s.annT - tick) / HZ };
    let glow = { state: 'none' };
    if (s.glC === c) glow = { state: 'burning', leftS: Math.max(0, s.glEnd - tick) / HZ };
    else if (g && s.glNC === c && tick >= s.glNT - secT(g.tele)) glow = { state: 'flicker', toBurnS: Math.max(0, s.glNT - tick) / HZ };
    let gold = 0; for (const x of s.qg[c]) gold += x;
    return {
      gate: gt.name, mult: gt.N, queue: s.q[c], queueGold: gold, queueCap: gt.cap,
      plug: s.plug[c], plugMax: s.plug0[c], squad, glow, emittedRecently: tick - s.lastEmit[c] < 9,
    };
  });
  const f = s.f, OV = K.OVERRUN;
  const edge = f >= OV + 0.02 ? { zone: 'courtyard', depth: (f - OV) / (1 - OV) } : f >= OV - 0.02 ? { zone: 'gateRow', depth: 0 } : { zone: 'corridor', depth: (OV - f) / OV };
  const st = s.st;
  return {
    t: s.t, tick, stageId: s.stageId, over: s.over,
    cannon: { x: s.cx, targetX: s.tx, corridor: corridorOf(s.cx, K), sliding: Math.abs(s.tx - s.cx) > 1e-6 },
    corridors: corr,
    blue: s.A,
    red: { courtyard: s.Rn, guard: s.Rg, squads: members(s, 0) + members(s, 1) + members(s, 2), total: redTotal(s), guardRevealed: s.guardShown, start: st.R0 },
    front: { f, overrun: f < OV, edge },
    fever: { meter: Math.min(1, meterSum(s) / s.FILL), ready: meterFull(s), active: s.feverT > 0, leftS: s.feverT / HZ, blast: s.feverBlast },
    reinforcements: { active: s.reinOn, perS: s.reinOn ? s.rhoE : 0, leftS: s.reinOn ? Math.max(0, s.p.rhoT - s.t) : 0 },
    stars: { noSeize: st.seized === 0, goldShare: st.arr > 0 ? st.goldArr / st.arr : 0, goldStar: s.p.goldStar ?? 0.6 },
    inFlight: s.flC.length,
    result: s.over ? result(s) : null,
  };
}

export function snapshot(s) {
  return {
    t: +s.t.toFixed(3), A: s.A, R: redTotal(s), Rg: s.Rg, f: +s.f.toFixed(4), cx: +s.cx.toFixed(2),
    gates: [0, 1, 2].map((c) => ({ type: s.gt[s.type[c]].name, plug: s.plug[c], q: s.q[c], squad: members(s, c), seized: !!s.seized[c] })),
    meter: +(meterSum(s) / s.FILL).toFixed(3), fever: s.feverT, ann: s.annC, glow: s.glC,
  };
}

export function stateHash(s) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= v | 0; h = Math.imul(h, 16777619) >>> 0; };
  mix(s.tick); mix(s.A); mix(s.Rn); mix(s.Rg); mix(Math.round(s.f * 1e6)); mix(Math.round(s.cx * 1000)); mix(s.fireAcc);
  mix(Math.round(s.accB * 1e6)); mix(Math.round(s.accR * 1e6)); mix(s.feverT); mix(s.sNext); mix(s.annC); mix(s.rs); mix(s.gs);
  mix(s.glC); mix(s.glEnd); mix(s.glNC); mix(s.glNT); mix(s.restT);
  for (let c = 0; c < 3; c++) { mix(s.type[c]); mix(s.plug[c]); mix(s.q[c]); mix(s.prog[c]); mix(s.sq[c]); mix(s.seized[c]); mix(s.sqT[c]); mix(s.mg[c]); for (const x of s.qg[c]) mix(x); }
  for (let i = 0; i < s.flT.length; i++) { mix(s.flT[i]); mix(s.flC[i]); }
  return h.toString(16);
}

const cloneArrays = (s) => ({
  flT: s.flT.slice(), flC: s.flC.slice(), type: s.type.slice(), plug: s.plug.slice(),
  q: s.q.slice(), qg: [s.qg[0].slice(), s.qg[1].slice(), s.qg[2].slice()], prog: s.prog.slice(),
  sq: s.sq.slice(), seized: s.seized.slice(), sqT: s.sqT.slice(), sqN: s.sqN.slice(), sqHit: s.sqHit.slice(),
  lastEmit: s.lastEmit.slice(), out: s.out.slice(), mg: s.mg.slice(),
});

export function cloneState(s) {
  return {
    ...s, ...cloneArrays(s), ev: [],
    st: {
      ...s.st, firstEmit: s.st.firstEmit.slice(), plugOpen: s.st.plugOpen.slice(), plugBlast: s.st.plugBlast.slice(),
      dug: s.st.dug.slice(), gateIn: s.st.gateIn.slice(), gateOut: s.st.gateOut.slice(),
      sortieLog: s.st.sortieLog.slice(), popT: s.st.popT.slice(), popAim: s.st.popAim.slice(), fTrace: s.st.fTrace.slice(),
    },
  };
}

// Light clone for planner rollouts: no events, stats go to a throwaway sink.
export function cloneLight(s) {
  return { ...s, ...cloneArrays(s), evOn: false, ev: NO_EV, st: ROLL_ST };
}
const NO_EV = [];
const ROLL_ST = {
  firstEmit: [0, 0, 0], plugOpen: [0, 0, 0], plugBlast: [0, 0, 0], kField: 0, kStream: 0, kFever: 0, kStomp: 0,
  shots: 0, plinks: 0, bounced: 0, dug: [0, 0, 0], defended: 0, gateIn: [0, 0, 0], gateOut: [0, 0, 0],
  sorties: 0, seized: 0, sortieLog: { push() {} }, pops: 0, popT: { push() {} }, popAim: { push() {} },
  peakA: 0, minF: 0, overrunTicks: 0, R0: 0, arr: 0, goldArr: 0, glows: 0, glowOn: 0,
  fTrace: { push() {} }, fAt30: null, fAt60: null,
};
