// Bots for Gate Rush. Each bot: { name, act(state) -> {touch,x,flick} }.
// Bots only read public state (lane masses/fronts/walls/jackpot charges/meter/time), like a player reading the screen.

import { K, DT, laneCentre, laneOf, tbOf, redMult, isWallBlocked, step, cloneState } from './sim.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Best x to aim at lane i: lane centre; good half centre (S3); predicted gate centre (S4 ghost).
export function aimX(s, i, lead = 0.3) {
  const p = s.p, c = laneCentre(i);
  if (p.gateType === 'split') return c + p.split[i] * 0.65;
  if (p.gateType === 'moving') {
    const g = p.moving;
    return c + g.amp * Math.sin((2 * Math.PI * (s.t + lead + g.phases[i])) / g.periods[i]);
  }
  return c;
}
const live = (s) => [0, 1, 2, 3].filter((i) => !s.lanes[i].cleared);
const rateOf = (s) => s.fr * (s.fever.active ? 1.5 : 1);
const nEff = (s, i) => (s.fever.active ? Math.ceil(1.5 * s.p.N[i]) : s.p.N[i]);
const wallHp = (L) => L.walls.reduce((a, w) => a + (w.hp > 0 && w.z < L.f ? w.hp : 0), 0);
// strict no-dig: a lane with a living wall is off limits whenever pushing would bring the front within 1 u of the wall
const strictBlocked = (L) => L.walls.some((w) => w.hp > 0 && L.f > w.z - 1.0);
const inp = (touch, x, flick = false) => ({ touch, x, flick });

// ---------- lazy / fixed-policy bots ----------
export const idle = () => ({ name: 'idle', act: () => inp(false, 0) });
export const centreHold = () => ({ name: 'centre-hold', act: () => inp(true, 0) });
export const holdLane = (i) => ({ name: `hold-L${i + 1}`, act: (s) => inp(true, aimX(s, i)) });
export const bestLaneHold = () => ({
  name: 'best-lane-hold',
  act: (s) => { let b = 0; for (let i = 1; i < 4; i++) if (s.lanes[i].m0 > s.lanes[b].m0) b = i; return inp(true, aimX(s, b)); },
});
export const sweep = (period, amp = K.X_MAX, name) => ({
  name: name || `sweep-P${period}-A${amp}`,
  act: (s) => inp(true, amp * Math.sin((2 * Math.PI * s.t) / period)),
});
export const wiggle = (seed) => {
  const r = mulberry32(seed * 7919 + 5);
  let next = 0, x = 0;
  return {
    name: 'wiggle',
    act: (s) => { if (s.t >= next) { x = (r() * 2 - 1) * K.X_MAX; next = s.t + 0.5 + r(); } return inp(true, x); },
  };
};

// always-greedy: dig / cash the jackpot lane first, then stay on the heaviest lane. Flicks FEVER immediately.
export const greedy = () => {
  let heavy = -1;
  return {
    name: 'always-greedy',
    act: (s) => {
      const jl = s.lanes.findIndex((L) => L.jp);
      let target = -1;
      if (jl >= 0) {
        const L = s.lanes[jl];
        const reachable = !L.cleared && L.jp.z < L.f && (L.jp.ch > 0 || wallHp(L) > 0);
        if (reachable) target = jl;
      }
      if (target < 0) {
        if (heavy < 0 || s.lanes[heavy].cleared) {
          heavy = -1; let bm = -1;
          for (const i of live(s)) if (s.lanes[i].m > bm) { bm = s.lanes[i].m; heavy = i; }
        }
        target = heavy < 0 ? 0 : heavy;
      }
      return inp(true, aimX(s, target), s.meter >= s.meterCap && !s.fever.active);
    },
  };
};

// ---------- competent heuristic ----------
// opts: hy (leave a lane once its tb exceeds hy), urgent, slack, finish, dig, feverMin
export function competentCore(o) {
  const st = { cur: -1, digging: false, jpTimer: 0 };
  return function decide(s) {
    const L = s.lanes;
    const lv = live(s);
    if (!lv.length) return { lane: Math.max(0, st.cur), flick: false };
    let mult = redMult(s);
    if (o.anticipate && s.t > s.p.ts - 4 && s.t < s.p.ts + 5) mult = Math.max(mult, K.SURGE_MULT);
    const tbs = L.map((l, i) => (l.cleared ? Infinity : tbOf(s, i, mult)));
    const blocked = (i) => !L[i].cleared && (o.strict ? strictBlocked(L[i]) : isWallBlocked(L[i]));
    const D = lv.find((i) => blocked(i));
    let pick = -1;
    // --- dig / cash decision
    if (o.dig && D != null) {
      const l = L[D];
      const topZ = Math.max(...l.walls.filter((w) => w.hp > 0).map((w) => w.z));
      const digTime = wallHp(l) / (s.fr * nEff(s, D) * s.digMul);
      const others = lv.filter((i) => i !== D);
      const minOther = others.length ? Math.min(...others.map((i) => tbs[i])) : Infinity;
      const v = s.vr * mult * s.tmShow[D] * (l.f <= K.SPRINT ? 2 : 1);
      const reach = (l.f - topZ) / v;               // time until the wall is overrun
      const feasible = reach > digTime + 0.5;
      if (feasible && (minOther > digTime + o.slack || (st.digging && minOther > o.digAbort) || !others.length)) {
        pick = D; st.digging = true;
      } else st.digging = false;
    } else st.digging = false;
    // finish a freshly opened jackpot (a burst takes < 1 s)
    if (pick < 0 && o.dig && st.cur >= 0 && L[st.cur].jp && L[st.cur].jp.ch > 0 && !blocked(st.cur) && L[st.cur].jp.z < L[st.cur].f &&
        L[st.cur].walls.every((w) => w.hp === 0) && L[st.cur].walls.length) {
      const others = lv.filter((i) => i !== st.cur);
      const minOther = others.length ? Math.min(...others.map((i) => tbs[i])) : Infinity;
      if (minOther > 3 && st.jpTimer < 2.5) { pick = st.cur; st.jpTimer += DT; }
    }
    // --- FEVER pre-positioning: when ready, move to the heaviest serviceable lane
    const cand = lv.filter((i) => !blocked(i));
    const ready = s.meter >= s.meterCap && !s.fever.active;
    let flick = false;
    if (pick < 0) {
      if (!cand.length) pick = D != null ? D : lv[0];
      else {
        let best = cand[0];
        for (const i of cand) if (tbs[i] < tbs[best]) best = i;
        const cur = st.cur;
        if (cur < 0 || !cand.includes(cur)) pick = best;
        else {
          const rem = L[cur].m / (s.fr * nEff(s, cur));
          pick = cur;
          const boss = s.p.boss.includes(cur) && L[cur].m < L[cur].m0 && rem < 40;   // regen lane: partial progress is lost if we leave
          if (best !== cur) {
            if (boss && !(tbs[best] < o.urgent && tbs[cur] > tbs[best] + 3)) { /* stay and finish the boss lane */ }
            else if (tbs[cur] > o.hy && tbs[best] < tbs[cur] - 0.5 && rem > o.finish) pick = best;
            else if (tbs[best] < o.urgent && tbs[cur] > tbs[best] + 3 && (rem > o.finish || tbs[cur] < o.urgent)) pick = best;
          }
        }
        if (ready) {
          const minTb = Math.min(...cand.map((i) => tbs[i]));
          if (minTb > o.readyTb || s.fever.active) {
            let hv = cand[0];
            for (const i of cand) if (L[i].m > L[hv].m) hv = i;
            if (L[hv].m >= o.feverMin) pick = hv;
          }
        }
      }
    }
    if (pick !== st.cur) st.jpTimer = 0;
    st.cur = pick;
    if (ready && pick >= 0 && !blocked(pick) && Math.abs(s.cannon.x - aimX(s, pick)) < 0.6 &&
        (L[pick].m >= o.feverMin || s.readyT > 5.5 || L[pick].m / (s.fr * 1.5 * 1.5 * nEff(s, pick)) > 4)) flick = true;
    return { lane: pick, flick };
  };
}

const DEF = { anticipate: true, hy: 30, urgent: 8, slack: 5, finish: 3, dig: true, feverMin: 450, digAbort: 3.5, readyTb: 5 };
export const competent = (opts = {}) => {
  const o = { ...DEF, ...opts };
  const core = competentCore(o);
  return {
    name: o.name || `competent-hy${o.hy}${o.dig ? '' : '-lineholder'}`,
    act: (s) => { const d = core(s); return inp(true, aimX(s, d.lane), d.flick); },
  };
};
// never-dig / always-safe: earliest-deadline among unwalled lanes, never fires into a walled lane
export const safe = () => {
  const o = { ...DEF, dig: false, strict: true };
  const core = competentCore(o);
  return {
    name: 'always-safe',
    act: (s) => {
      const d = core(s);
      const blockedOnly = s.lanes[d.lane] && strictBlocked(s.lanes[d.lane]);
      if (blockedOnly) return inp(false, s.cannon.x, false);
      return inp(true, aimX(s, d.lane), d.flick);
    },
  };
};

// noisy human-like: aim noise, reaction delay, lapses
export const noisy = (seed, opts = {}) => {
  const r = mulberry32(seed * 104729 + 11);
  const o = { ...DEF, hy: 26, ...opts };
  const core = competentCore(o);
  let next = 0, lane = 1, flick = false, noise = 0, lapseUntil = 0;
  return {
    name: 'noisy-competent',
    act: (s) => {
      if (s.t >= next) {
        next = s.t + 0.3 + 0.4 * r();
        noise = (r() * 2 - 1) * 0.25;
        if (r() < 0.25) { /* lapse: keep previous lane, no new decision */ }
        else { const d = core(s); lane = d.lane; flick = d.flick; }
      }
      const f = flick; flick = false;
      return inp(true, aimX(s, lane, 0.3 + (r() - 0.5) * 0.15) + noise, f);
    },
  };
};

// ---------- short-lookahead search (upper bound) ----------
// every `every` seconds: roll out candidate lane choices (hold lane i for `h1` s, then competent for `h2` s) on a cloned state
export const lookahead = (opts = {}) => {
  const o = { every: 1.0, h1: 2.0, h2: 4.0, ...opts };
  const base = { ...DEF, hy: 30, ...opts.base };
  const driver = competentCore(base);
  let next = 0, plan = null;
  function evalState(s) {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const L = s.lanes[i];
      if (L.cleared) continue;
      v += L.m;
      const tb = tbOf(s, i);
      if (tb < 12) v += (12 - tb) * 25;
    }
    v += (s.hearts0 - s.hearts) * 3000;
    if (s.over) v += s.win ? -1e5 + s.t * 100 : 1e5;
    return v;
  }
  function rollout(s0, lane, flick0) {
    const s = cloneState(s0);
    const pol = competentCore(base);
    const n1 = Math.round(o.h1 / DT), n2 = Math.round(o.h2 / DT);
    for (let k = 0; k < n1 + n2 && !s.over; k++) {
      let x, fl = false;
      if (k < n1 && lane >= 0) { x = aimX(s, lane); fl = k === 0 && flick0; }
      else { const d = pol(s); x = aimX(s, d.lane); fl = d.flick; }
      step(s, { touch: true, x, flick: fl });
    }
    return evalState(s);
  }
  return {
    name: 'lookahead',
    act: (s) => {
      if (s.t >= next) {
        next = s.t + o.every;
        const lv = live(s);
        let bestV = Infinity, bestLane = -2;
        // candidate -1 = defer to the competent heuristic for the whole horizon
        for (const lane of [-1, ...lv]) {
          const v = rollout(s, lane, false);
          if (v < bestV - 1e-9) { bestV = v; bestLane = lane; }
        }
        plan = bestLane;
      }
      const d = driver(s);
      const lane = plan >= 0 && !s.lanes[plan].cleared ? plan : d.lane;
      return inp(true, aimX(s, lane), d.flick);
    },
  };
};
