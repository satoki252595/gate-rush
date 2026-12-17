// Parameterised human model (from the balance QA round, /tmp/gamebot-qa/verify-v2/balance/sim/human.js).
// Decisions come from the competent core (or EDF-lite) fed a STALE view of the screen (reaction delay),
// re-decided every ~0.4 s; errors = a random wrong lane (or `lapse` = keep the previous lane, or `second` =
// the second most urgent lane); thumb speed limit with a 0.09 u dead zone and the real input lane assist;
// 50% chance of a 0.25 s finger lift on big moves; aim noise; does not see walls before stage 3 (digs by
// accident); FEVER only automatic unless `manualFever`.
// Harness only (INFO block in ci.js): it does not touch sim.js / stages.js.
import { K, laneCentre, laneOf, tbOf } from './sim.js';
import { competentCore, aimX } from './bots.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** casual player: 0.8 s reaction, 15% wrong-lane errors, 10 u/s thumb, no manual FEVER */
export const CASUAL = { react: 0.8, err: 0.15, thumb: 10, lift: 0.25, noise: 0.25, decInt: 0.4, digFrom: 3, manualFever: false, brain: 'competent', hy: 26, errMode: 'random', anticipate: true };
/** mid player: 0.5 s reaction, 5% lapses, 15 u/s thumb, flicks FEVER */
export const MID = { react: 0.5, err: 0.05, thumb: 15, errMode: 'lapse', manualFever: true };

export const human = (seed, opts = {}) => {
  const o = { ...CASUAL, ...opts };
  const r = mulberry32(seed * 7919 + 101);
  const mkCore = (dig) => competentCore({ anticipate: true, hy: o.hy, urgent: 8, slack: 5, finish: 3, dig, feverMin: 450, digAbort: 3.5, readyTb: 5 });
  const coreDig = mkCore(true), coreNo = mkCore(false);
  const hist = []; // per tick lane snapshots
  let next = 0, lane = 1, flick = false, x = null, liftUntil = -1, rest = 0, noise = 0, lead = 0.25;
  return {
    name: 'human',
    act: (s) => {
      const dt = 1 / 30;
      if (x === null) x = s.cannon.tx;
      hist.push(s.lanes.map((L) => ({ m: L.m, f: L.f, cleared: L.cleared, walls: L.walls.map((w) => ({ hp: w.hp, z: w.z })), jp: L.jp ? { ch: L.jp.ch, M: L.jp.M, z: L.jp.z } : null })));
      const lag = Math.round(o.react / dt);
      const old = hist[Math.max(0, hist.length - 1 - lag)];
      const understandsDig = s.stageId >= o.digFrom;
      const hide = !understandsDig;
      const view = { ...s, lanes: old.map((L) => ({ ...L, walls: hide ? [] : L.walls })) };
      if (s.t >= next) {
        next = s.t + o.decInt * (0.7 + 0.6 * r());
        noise = (r() * 2 - 1) * o.noise; lead = 0.25 + (r() * 2 - 1) * 0.15;
        const alive = [0, 1, 2, 3].filter((i) => !view.lanes[i].cleared);
        let d;
        if (o.brain === 'edf') {
          let b = alive[0]; for (const i of alive) if (tbOf(view, i) < tbOf(view, b)) b = i; d = { lane: b ?? 0, flick: false };
        } else d = (understandsDig ? coreDig : coreNo)(view);
        let nl = d.lane;
        if (r() < o.err && alive.length > 1) {
          const others = alive.filter((i) => i !== nl);
          if (o.errMode === 'lapse') nl = lane;                                   // forgot to re-decide: keep previous lane
          else if (o.errMode === 'second') { let b = others[0]; for (const i of others) if (tbOf(view, i) < tbOf(view, b)) b = i; nl = b; } // second most urgent lane
          else nl = others[Math.floor(r() * others.length)];                      // random other lane
        }
        if (Math.abs(laneCentre(nl) - laneCentre(lane)) > 2.9 && r() < 0.5) liftUntil = s.t + o.lift; // re-place thumb on big moves
        lane = nl; flick = o.manualFever && d.flick;
      }
      // a wall-blind human on a walled lane still shoots it (digs by accident): the sim handles that
      let want = aimX(s, lane, lead) + noise;
      want = Math.max(-K.X_MAX, Math.min(K.X_MAX, want));
      const lifted = s.t < liftUntil;
      if (!lifted) {
        const dx = want - x, st = o.thumb * dt;
        if (Math.abs(dx) > 0.09) { x += Math.max(-st, Math.min(st, dx)); rest = 0; } else rest += dt;
        if (rest >= 0.12 && s.p.gateType !== 'moving') {
          const li = laneOf(x); let c = laneCentre(li); if (s.p.gateType === 'split') c += s.p.split[li] * 0.65;
          if (Math.abs(c - x) <= 0.6) x += (c - x) * (1 - Math.exp(-dt / 0.08));
        }
      }
      const f = flick && !lifted; if (f) flick = false;
      return { touch: !lifted, x, flick: f };
    },
  };
};
