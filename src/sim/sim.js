// Gate Rush: Snow Line - deterministic headless simulation core.
// No DOM / Three.js. 30 Hz fixed step, mulberry32 RNG, integer tick counter.
//
// API
//   createStage(stageId, seed?, picks?, opts?) -> state
//   step(state, input)   input = {touch:bool, x:float (cannon target x), flick:bool}   (mutates + returns state)
//   isOver(state), result(state), snapshot(state), stateHash(state), cloneState(state)
//   tbOf(state, lane), redMult(state), laneOf(x), laneCentre(i)  (read helpers for bots / HUD)

import { STAGES } from './stages.js';

export const DT = 1 / 30;
export const K = {
  RIM: 16.5, BREACH: 2.0, SPRINT: 6.0, GATE_Z: 3.8, GATE_HW: 1.3, PUSH: 30,
  BODY_SPEED: 11, SPAWN_Z: 1.2, FIRE_RATE: 8, FEVER_FIRE: 1.5, FEVER_DUR: 6.0, FEVER_AUTO: 8.0,
  FEVER_STOMP_FRAC: 0.03, FEVER_STOMP_PUSH: 4, CAP_BODIES: 1800, BLEED_PERIOD: 1.2,
  OVERKILL_SPILL: 0.5, SPILL_CAP: 300, GRACE_TICKS: 6, X_MAX: 5.6, CANNON_VMAX: 22, SMOOTH: 0.06,
  PICK_MASS: 1.08, SURGE_MULT: 1.8, SURGE_DUR: 5, HARD_END: 200,
  THICK_HEARTS: 3, THICK_RAGE_DELAY: 4, FROST_FEVER_DUR: 11.0,
  LS_ENTRY_GAP: 1.0, // R2.1: the line-crossing heart cost is charged at most once per this many s ACROSS lanes
};
// The three shipped Snowpack picks are pure gifts (no enemy-mass compensation): with any mass cost they lowered
// the casual win rate (balance QA v2 r1). pickMass still applies to the unshipped CI picks (slow / sharp / lucky).
const FREE_PICKS = new Set(['rapid', 'thick', 'frost']);

// M3 UNEVEN PRESSURE: per-run lane tempo waves from a SEPARATE stream (never rnd(s), so body jitter is unchanged)
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function makeWaves(seed, tp, p) {
  if (!tp) return [{ T: 0, v: [1, 1, 1, 1] }];
  const r = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  // hold-demand of a lane ~ mass / gate multiplier; a wave keeps the demand-weighted mean tempo inside its band
  const D = p.m0.map((m, i) => m / p.N[i]), DT_ = D.reduce((a, b) => a + b, 0);
  const demand = (v) => v.reduce((a, x, i) => a + x * D[i], 0) / DT_;
  const perm = (band, wmin) => {
    let best = null, bd = 9;
    for (let g = 0; g < 80; g++) {
      const a = tp.vec.slice();
      for (let i = 3; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      // a lane behind walls (or a boss lane) never sleeps: waiting it out must not be a plan
      if (wmin && a.some((x, i) => x < wmin && (p.walls[i].length || p.boss.includes(i)))) continue;
      const d = demand(a);
      if (!band || (d >= band[0] && d <= band[1])) return a;
      const e = Math.min(Math.abs(d - band[0]), Math.abs(d - band[1]));
      if (e < bd) { bd = e; best = a; }
    }
    return best;
  };
  // wave 0 and every even wave: calm (tp.band). odd waves (when tp.hot is set): a short RUSH pulse (tp.hot.band, tp.hot.per)
  const w = [{ T: 0, v: perm(tp.band, tp.wall0), hot: false }];
  let T = tp.t0;
  while (T < K.HARD_END + 10) {
    const hot = !!tp.hot && w.length % 2 === 1;
    let v = perm(hot ? tp.hot.band : tp.band, tp.wallMin);
    for (let g = 0; g < 8 && v.every((x, i) => x === w[w.length - 1].v[i]); g++) v = perm(hot ? tp.hot.band : tp.band, tp.wallMin);
    w.push({ T, v, hot });
    const per = hot ? tp.hot.per : tp.per;
    T += per[0] + (per[1] - per[0]) * r();
  }
  return w;
}
// actual lane speed multipliers at time t, and the multipliers the lane clock shows (the next wave is shown `ann` s early)
function tempoAt(s, t) {
  const W = s.waves;
  let k = 0;
  while (k + 1 < W.length && W[k + 1].T <= t) k++;
  const tp = s.p.tempo;
  const cur = W[k].v;
  let act = cur;
  if (k > 0 && t < W[k].T + tp.ramp) { const u = (t - W[k].T) / tp.ramp, pv = W[k - 1].v; act = cur.map((c, i) => pv[i] + (c - pv[i]) * u); }
  const nx = W[k + 1];
  const show = nx && t >= nx.T - tp.ann ? nx.v : (k > 0 && t < W[k].T + tp.ramp ? cur : act);
  // RAGE: the whole horde marches as one again (tempo fades out over the tp.fade s before p.tr), so no lane can be waited out
  if (t > s.p.tr - tp.fade) {
    const u = Math.min(1, (t - (s.p.tr - tp.fade)) / tp.fade);
    act = act.map((a) => a + (1 - a) * u); const sh = show.map((a) => a + (1 - a) * u);
    return { act, show: sh, next: u >= 1 ? 0 : (nx && t >= nx.T - tp.ann ? nx.T - t : 0) };
  }
  return { act, show, next: nx && t >= nx.T - tp.ann ? nx.T - t : 0 };
}
const ONE = [1, 1, 1, 1];

export const laneCentre = (i) => -4.5 + 3 * i;
export const laneOf = (x) => Math.max(0, Math.min(3, Math.floor((x + 6) / 3)));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function rnd(s) {
  let a = (s.rs = (s.rs + 0x6d2b79f5) | 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function createStage(stageId, seed, picks = [], opts = {}) {
  if (seed == null) seed = stageId * 1000 + 17;
  const p = JSON.parse(JSON.stringify(opts.params || STAGES[stageId]));
  const pk = new Set(picks);
  // Thick Fort: the thick walls also hold the horde's RAGE back a little (release R1, see docs/DEVIATIONS.md)
  if (pk.has('thick')) p.tr += K.THICK_RAGE_DELAY;
  const massMul = picks.some((q) => !FREE_PICKS.has(q)) && stageId >= 2 ? (opts.pickMass || p.pickMass || K.PICK_MASS) : 1;
  const m0 = p.m0.map((v) => Math.round(v * massMul));
  const lucky = pk.has('lucky') && p.jp && p.jp.M <= 99 ? 2 : 0;
  const s = {
    stageId, p, seed, waves: makeWaves(seed, p.tempo, p), tmAct: ONE, tmShow: ONE, tmNext: 0, rs: seed | 0, tick: 0, t: 0, over: false, win: false, reason: null,
    fr: K.FIRE_RATE + (pk.has('rapid') ? 0.5 : 0),
    vr: p.vr * (pk.has('slow') ? 0.92 : 1),
    digMul: pk.has('sharp') ? 1.5 : 1,
    hearts0: 5 + (pk.has('thick') ? K.THICK_HEARTS : 0), hearts: 5 + (pk.has('thick') ? K.THICK_HEARTS : 0),
    autoFever: opts.autoFever !== false,
    cannon: { x: p.startX, tx: p.startX },
    fireAcc: 0, sinceLift: 999, prevTouch: false,
    bodies: [], nextId: 1,
    lanes: m0.map((m, i) => ({
      m, m0: m, f: K.RIM, cleared: false, par: 0,
      walls: p.walls[i].map((w) => ({ hp: w.hp, hp0: w.hp, z: w.z })),
      jp: p.jp && p.jp.lane === i ? { M: p.jp.M, ch: p.jp.ch + lucky, ch0: p.jp.ch + lucky, z: p.jp.z } : null,
    })),
    total0: m0.reduce((a, b) => a + b, 0),
    meterCap: p.cap, meter: 0, readyT: 0,
    fever: { active: false, t: 0, count: 0 },
    // Frost Heart: every FEVER lasts 11 s instead of 7 s (was: meter starts at 30%, which lowered casual wins)
    feverDur: pk.has('frost') ? K.FROST_FEVER_DUR : K.FEVER_DUR,
    stats: {
      delivered: 0, feverExtra: 0, stompDmg: 0, peakBodies: 0, peakRed: 0, shots: 0, jpUnits: 0,
      heartsLost: 0, feverStarts: 0, divLost: 0, wallBreak: [], jpOpenT: null, deliveredAt30: 0,
    },
  };
  if (p.tempo) { const q = tempoAt(s, 0); s.tmAct = q.act; s.tmShow = q.show; s.tmNext = q.next; }
  updatePeaks(s);
  return s;
}

// last stand needs the lane's walls broken (an un-dug lane has nothing to rally behind)
const lsOk = (s, L) => !s.p.ls.dug || L.walls.every((w) => w.hp <= 0);
// last stand: a front inside the line (or breached) is rallying; the HUD flashes the lane
export const lastStand = (s, i) => { const L = s.lanes[i]; const ls = s.p.ls; return !!ls && !L.cleared && L.f <= ls.line; };
export const rallied = (s, i) => { const L = s.lanes[i]; const ls = s.p.ls; return !!ls && !L.cleared && L.f <= ls.line && (L.rally || 0) >= ls.need; };

export function redMult(s) {
  const t = s.t, p = s.p;
  let m = 1;
  if (t >= p.ts && t < p.ts + K.SURGE_DUR) m = K.SURGE_MULT;
  if (t >= p.tr) m = K.SURGE_MULT + (t - p.tr) / 10;
  return m;
}

// time to breach for lane i given current front (seconds), as the HUD strip would show
export function tbOf(s, i, mult) {
  const L = s.lanes[i];
  if (L.cleared) return Infinity;
  const v = s.vr * (mult == null ? redMult(s) : mult) * s.tmShow[i];
  const f = L.f;
  if (f <= K.BREACH) return 0;
  return f > K.SPRINT ? (f - K.SPRINT) / v + 4 / (2 * v) : (f - K.BREACH) / (2 * v);
}

function updatePeaks(s) {
  const st = s.stats;
  if (s.bodies.length > st.peakBodies) st.peakBodies = s.bodies.length;
  let red = 0;
  let raw = 0;
  for (const L of s.lanes) if (!L.cleared) { const n = Math.ceil(L.m / s.p.q); raw += n; red += Math.min(40, n); }
  if (red > st.peakRed) st.peakRed = red;
  if (raw > (st.peakRedRaw || 0)) st.peakRedRaw = raw;
}

function gateAt(s, lane, t) {
  const p = s.p, c = laneCentre(lane), N = p.N[lane];
  if (p.gateType === 'moving') {
    const g = p.moving;
    return { cx: c + g.amp * Math.sin((2 * Math.PI * (t + g.phases[lane])) / g.periods[lane]), hw: g.hw, N, sd: 0, c };
  }
  if (p.gateType === 'split') return { cx: c, hw: K.GATE_HW, N, sd: p.split[lane], c };
  return { cx: c, hw: K.GATE_HW, N, sd: 0, c };
}

// weight W spread over k=min(W,20) bodies fanned across [cx-hw,cx+hw] at height z
function fan(s, out, cx, hw, z, W, r) {
  let k = Math.min(W, 20);
  if (s.bodies.length + out.length + k > K.CAP_BODIES) k = Math.min(k, 8);
  const base = Math.floor(W / k), rem = W - base * k;
  for (let j = 0; j < k; j++) {
    out.push({
      id: s.nextId++, x: cx - hw + ((j + 0.5) / k) * 2 * hw, z, w: base + (j < rem ? 1 : 0), r, gp: true, dead: false,
    });
  }
}

function clearLane(s, L) {
  L.m = 0; L.cleared = true;
}

function damageLane(s, L, amount, r) {
  const ls = s.p.ls;
  const on = ls && L.f <= ls.line && (L.rally || 0) >= ls.need && lsOk(s, L);
  const dm = on ? ls.dmg : 1, pm = on ? ls.push : 1;
  const d = Math.min(amount * dm, L.m);
  if (d <= 0) return 0;
  L.m -= d;
  L.f = Math.min(K.RIM, L.f + (K.PUSH * d * pm) / (L.m0 * dm));
  s.stats.delivered += d;
  s.stats.feverExtra += d * (1 - r);
  if (L.m <= 1e-6) clearLane(s, L);
  return d / dm;
}

function hitFront(s, laneIdx, w, r) {
  const L = s.lanes[laneIdx];
  const d = damageLane(s, L, w, r);
  const over = w - d;
  if (over > 1e-9) {
    const spill = Math.min(K.SPILL_CAP, over * K.OVERKILL_SPILL);
    const others = [];
    for (let i = 0; i < 4; i++) if (i !== laneIdx && !s.lanes[i].cleared) others.push(i);
    if (others.length) {
      const share = spill / others.length;
      for (const i of others) damageLane(s, s.lanes[i], share, 1);
    }
  }
}

function wallsAlive(L) {
  for (const w of L.walls) if (w.hp > 0 && w.z < L.f) return true;
  return false;
}
export const isWallBlocked = wallsAlive;

function moveBody(s, b, out) {
  const lane = laneOf(b.x);
  const L = s.lanes[lane];
  if (L.cleared) { b.dead = true; return; }
  let z = b.z;
  const zEnd = z + K.BODY_SPEED * DT;
  const c = laneCentre(lane);
  for (let guard = 0; guard < 12; guard++) {
    let ez = Infinity, kind = 0, wi = -1;
    if (!b.gp && z <= K.GATE_Z && K.GATE_Z <= zEnd && L.f > K.GATE_Z) { ez = K.GATE_Z; kind = 1; }
    for (let i = 0; i < L.walls.length; i++) {
      const w = L.walls[i];
      if (w.hp > 0 && w.z < L.f && z < w.z && w.z <= zEnd && Math.abs(b.x - c) <= K.GATE_HW && w.z < ez) { ez = w.z; kind = 2; wi = i; }
    }
    if (L.jp && L.jp.ch > 0 && L.jp.z < L.f && z < L.jp.z && L.jp.z <= zEnd && Math.abs(b.x - c) <= K.GATE_HW && !wallsAlive(L) && L.jp.z < ez) {
      ez = L.jp.z; kind = 3;
    }
    if (L.f <= zEnd) { const fz = Math.max(L.f, z); if (fz < ez || (fz === ez && kind === 0)) { ez = fz; kind = 4; } }
    if (kind === 0) { b.z = zEnd; return; }
    z = ez;
    if (kind === 1) {
      const g = gateAt(s, lane, s.t);
      b.gp = true;
      const dx = b.x - g.cx;
      if (Math.abs(dx) > g.hw) continue; // curb bypass: x1
      if (s.p.gateType === 'split' && dx * g.sd < 0) {
        // /2 half
        if (b.w === 1) {
          if ((L.par++ & 1) === 0) { b.dead = true; s.stats.divLost++; return; }
        } else b.w = Math.ceil(b.w / 2);
        continue;
      }
      const Nn = s.fever.active ? Math.ceil(1.5 * g.N) : g.N;
      if (!s.fever.active && s.meter < s.meterCap) s.meter++;
      const r = s.fever.active ? (b.r * g.N) / Nn : b.r;
      const fcx = s.p.gateType === 'split' ? g.c + g.sd * 0.65 : g.cx;
      const fhw = s.p.gateType === 'split' ? 0.65 : g.hw;
      b.dead = true;
      fan(s, out, fcx, fhw, K.GATE_Z, b.w * Nn, r);
      return;
    } else if (kind === 2) {
      const w = L.walls[wi];
      w.hp -= b.w * s.digMul;
      if (w.hp <= 0) {
        w.hp = 0;
        s.stats.wallBreak.push([+s.t.toFixed(2), lane, wi]);
      }
      b.dead = true; return;
    } else if (kind === 3) {
      const jp = L.jp;
      const use = Math.min(b.w, jp.ch);
      const W = use * jp.M + (b.w - use);
      jp.ch -= use;
      s.stats.jpUnits += use * jp.M;
      if (s.stats.jpOpenT == null) s.stats.jpOpenT = s.t;
      b.dead = true;
      fan(s, out, c, K.GATE_HW, jp.z, W, b.r);
      return;
    } else {
      b.dead = true;
      hitFront(s, lane, b.w, b.r);
      return;
    }
  }
  b.z = zEnd;
}

export function step(s, input) {
  if (s.over) return s;
  const p = s.p;
  s.tick++;
  s.t = s.tick * DT;
  const t = s.t, c = s.cannon;
  // 1-2 input + cannon. Relative-drag model: with no finger down the cannon cannot be steered.
  const autoTouch = p.autoFire > 0 && t <= p.autoFire;
  const touch = !!input.touch;
  if (touch && input.x != null) c.tx = clamp(input.x, -K.X_MAX, K.X_MAX);
  const a = 1 - Math.exp(-DT / K.SMOOTH);
  c.x += clamp((c.tx - c.x) * a, -K.CANNON_VMAX * DT, K.CANNON_VMAX * DT);
  // 3 fire
  const down = touch || autoTouch;
  if (down) {
    if (!s.prevTouch && s.sinceLift > K.GRACE_TICKS) s.fireAcc = Math.max(s.fireAcc, 1);
    s.sinceLift = 0;
  } else s.sinceLift++;
  s.prevTouch = down;
  const firing = down || s.sinceLift <= K.GRACE_TICKS;
  const fev = s.fever.active;
  if (firing) {
    s.fireAcc += s.fr * (fev ? K.FEVER_FIRE : 1) * DT;
    let n = Math.floor(s.fireAcc);
    s.fireAcc -= n;
    for (; n > 0 && s.bodies.length < K.CAP_BODIES; n--) {
      s.bodies.push({ id: s.nextId++, x: c.x + (rnd(s) * 0.5 - 0.25), z: K.SPAWN_Z, w: 1, r: fev ? 1 / K.FEVER_FIRE : 1, gp: false, dead: false });
      s.stats.shots++;
    }
  } else s.fireAcc = 0;
  // 3b rally: seconds of continuous fire into one lane (only matters for a lane inside its last-stand line)
  if (p.ls) {
    const cl = laneOf(c.x);
    for (let i = 0; i < 4; i++) {
      const L = s.lanes[i];
      if (i === cl && firing) L.rally = Math.min(p.ls.need + 1, (L.rally || 0) + DT);
      else L.rally = Math.max(0, (L.rally || 0) - DT * p.ls.decay);
    }
  }
  // 4 bodies (id order == array order)
  const bodies = s.bodies, out = [];
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.dead) continue;
    moveBody(s, b, out);
  }
  let w = 0;
  for (let i = 0; i < bodies.length; i++) if (!bodies[i].dead) bodies[w++] = bodies[i];
  bodies.length = w;
  for (const o of out) bodies.push(o);
  // 5 FEVER
  if (s.fever.active) {
    s.fever.t -= DT;
    if (s.fever.t <= 1e-9) {
      s.fever.active = false;
      const L = s.lanes[laneOf(c.x)];
      if (!L.cleared) {
        const d = Math.min(L.m, K.FEVER_STOMP_FRAC * s.total0);
        L.m -= d; s.stats.delivered += d; s.stats.feverExtra += d; s.stats.stompDmg += d;
        L.f = Math.min(K.RIM, L.f + K.FEVER_STOMP_PUSH);
        if (L.m <= 1e-6) clearLane(s, L);
      }
    }
  } else if (s.meter >= s.meterCap) {
    s.readyT += DT;
    if (input.flick || (s.autoFever && s.readyT >= K.FEVER_AUTO)) {
      s.fever.active = true; s.fever.t = s.feverDur; s.fever.count++; s.stats.feverStarts++;
      s.meter = 0; s.readyT = 0;
    }
  }
  // 6 regen (boss lanes)
  for (const i of p.boss) {
    const L = s.lanes[i];
    if (!L.cleared && L.m > 0 && L.m < L.m0) L.m = Math.min(L.m0, L.m + (p.regen || 12) * DT);
  }
  // 7 red advance
  const mult = redMult(s);
  if (p.tempo) { const q = tempoAt(s, t); s.tmAct = q.act; s.tmShow = q.show; s.tmNext = q.next; }
  for (let i = 0; i < 4; i++) {
    const L = s.lanes[i];
    if (L.cleared) continue;
    L.f -= s.vr * mult * s.tmAct[i] * (L.f <= K.SPRINT ? 2 : 1) * (p.ls && L.f <= p.ls.line && (L.rally || 0) >= p.ls.need && lsOk(s, L) ? (p.ls.slow == null ? 1 : p.ls.slow) : 1) * DT;
    if (L.f > K.RIM) L.f = K.RIM;
    if (L.f < 0) L.f = 0;
  }
  // 8 breach / hearts
  const ls = p.ls;
  for (const L of s.lanes) {
    if (L.cleared) continue;
    if (ls && ls.entry) {
      // LAST STAND entry: the front crossing the line costs `entry` hearts (the wall cracks), at most once per `cool` s per lane
      // and (R2.1) at most once per LS_ENTRY_GAP s across lanes: in RAGE several fronts cross on the same tick and took up
      // to 4 of 5 hearts at once. A lane that crosses inside the gap pays nothing for the crossing (it bleeds if it breaches).
      if (L.f <= ls.line && !L.inLs) {
        L.inLs = true;
        if (t >= (L.lsCool || 0) && t >= (s.lsEntryT ?? -Infinity) + K.LS_ENTRY_GAP) { s.hearts -= ls.entry; s.stats.heartsLost += ls.entry; L.lsCool = t + ls.cool; s.lsEntryT = t; }
      }
      else if (L.f > ls.line + 1) L.inLs = false;
    }
    if (L.f <= K.BREACH) {
      if (!L.bt && ls && ls.bite) { s.hearts -= ls.bite; s.stats.heartsLost += ls.bite; }
      L.bt = (L.bt || 0) + DT;
      const b = DT / K.BLEED_PERIOD * (ls && L.bt <= ls.grace ? ls.bleed : 1);
      s.hearts -= b; s.stats.heartsLost += b;
    } else L.bt = 0;
  }
  if (s.tick === 900) s.stats.deliveredAt30 = s.stats.delivered;
  updatePeaks(s);
  // 9 win/lose
  if (s.hearts <= 1e-9) { s.over = true; s.win = false; s.reason = 'hearts'; s.hearts = 0; }
  else if (s.lanes.every((L) => L.cleared)) { s.over = true; s.win = true; s.reason = 'clear'; }
  else if (t >= K.HARD_END) { s.over = true; s.win = false; s.reason = 'timeout'; }
  return s;
}

export const isOver = (s) => s.over;

export function result(s) {
  const left = s.lanes.reduce((a, L) => a + L.m, 0);
  const jpAll = s.lanes.every((L) => !L.jp || L.jp.ch === 0);
  // R2 stars: three independent, explainable conditions, one star each (the result and stage-select screens say
  // which one is missing): clear / no heart bleed at all / clear within par. (v4 tied the 3rd star to par AND no
  // bleed AND every jackpot charge, so the same no-damage win gave 1 or 3 stars with no reason shown.)
  const starConds = {
    clear: s.win, noDamage: s.win && s.stats.heartsLost < 1e-9, inPar: s.win && s.t <= s.p.par,
    par: s.p.par, time: s.t, heartsLost: s.stats.heartsLost,
  };
  const stars = s.win ? 1 + (starConds.noDamage ? 1 : 0) + (starConds.inPar ? 1 : 0) : 0;
  const score = s.win ? stars * 1000 + s.stats.delivered + 200 * Math.max(0, s.hearts) + Math.max(0, s.p.par - s.t) * 20 : 0;
  const breached = s.lanes.map((L, i) => (!L.cleared && L.f <= K.BREACH ? i : -1)).filter((i) => i >= 0);
  return {
    win: s.win, time: s.t, reason: s.reason, hearts: s.hearts, leftPct: (100 * left) / s.total0, stars, score,
    units: s.stats.delivered, feverShare: s.stats.delivered > 0 ? s.stats.feverExtra / s.stats.delivered : 0,
    peakBodies: s.stats.peakBodies, peakRed: s.stats.peakRed, peakRedRaw: s.stats.peakRedRaw, breached, jpCashed: jpAll, starConds,
  };
}

export function snapshot(s) {
  return {
    t: +s.t.toFixed(3), tick: s.tick, hearts: +s.hearts.toFixed(3), meter: s.meter, fever: s.fever.active ? +s.fever.t.toFixed(2) : 0,
    cannon: +s.cannon.x.toFixed(3), bodies: s.bodies.length,
    lanes: s.lanes.map((L) => ({ m: +L.m.toFixed(1), f: +L.f.toFixed(2), walls: L.walls.map((w) => w.hp), jp: L.jp ? L.jp.ch : null, cleared: L.cleared })),
  };
}

export function stateHash(s) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= Math.round(v * 1000) | 0; h = Math.imul(h, 16777619) >>> 0; };
  mix(s.tick); mix(s.hearts); mix(s.meter); mix(s.cannon.x); mix(s.bodies.length);
  for (const b of s.bodies) { mix(b.x); mix(b.z); mix(b.w); }
  for (const L of s.lanes) { mix(L.m); mix(L.f); for (const w of L.walls) mix(w.hp); if (L.jp) mix(L.jp.ch); }
  return h.toString(16);
}

export function cloneState(s) {
  return {
    ...s,
    cannon: { ...s.cannon },
    bodies: s.bodies.map((b) => ({ ...b })),
    lanes: s.lanes.map((L) => ({ ...L, walls: L.walls.map((w) => ({ ...w })), jp: L.jp ? { ...L.jp } : null })),
    fever: { ...s.fever },
    stats: { ...s.stats, wallBreak: s.stats.wallBreak.slice() },
  };
}
