// "Thumb" bot (GDD 12.4 RE-PROVE item 1): the noisy-competent decision maker, but steering goes through a
// human-thumb model instead of instant retargeting:
//  - decisions every 0.3-0.7 s (reaction), 25 % lapses, +-0.25 u aim noise
//  - the thumb moves at most `thumbSpeed` u/s (finger travel / travelPerU) with a 3 px (~0.09 u) dead zone
//  - input-side lane assist as in the game (GDD 3.3): when the thumb rests, ease to the lane centre within 0.6 u
//    (stage 3: centre of the good half; stage 4: assist OFF)
//  - stage 4 moving gates: the player leads the gate with a 0.25 +- 0.15 s lead and tracks it with the thumb speed limit
//  - every lane change of more than `refit` u lifts the thumb for 0.25 s (re-placing it), which costs fire after the 0.2 s grace
// Harness only: it does not touch sim.js / stages.js.
import { K, laneCentre, laneOf } from './sim.js';
import { competentCore, aimX } from './bots.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const thumb = (seed, opts = {}) => {
  const o = { thumbSpeed: 12, refit: 6, lapse: 0.25, noise: 0.25, hy: 26, ...opts };
  const r = mulberry32(seed * 7907 + 3);
  const core = competentCore({ anticipate: true, hy: o.hy, urgent: 8, slack: 5, finish: 3, dig: true, feverMin: 450, digAbort: 3.5, readyTb: 5 });
  let next = 0, lane = 1, flick = false, noise = 0, lead = 0.25, x = null, liftUntil = -1, rest = 0;
  return {
    name: 'thumb-noisy',
    act: (s) => {
      const dt = 1 / 30;
      if (x === null) x = s.cannon.tx;
      if (s.t >= next) {
        next = s.t + 0.3 + 0.4 * r();
        noise = (r() * 2 - 1) * o.noise;
        lead = 0.25 + (r() * 2 - 1) * 0.15;
        if (r() >= o.lapse) {
          const d = core(s);
          if (Math.abs(laneCentre(d.lane) - laneCentre(lane)) > o.refit) liftUntil = s.t + 0.25;
          lane = d.lane; flick = d.flick;
        }
      }
      let want = aimX(s, lane, lead) + noise;
      want = Math.max(-K.X_MAX, Math.min(K.X_MAX, want));
      const lifted = s.t < liftUntil;
      if (!lifted) {
        const dx = want - x;
        const step = o.thumbSpeed * dt;
        if (Math.abs(dx) > 0.09) { x += Math.max(-step, Math.min(step, dx)); rest = 0; } else rest += dt;
        // lane assist while resting (not on stage 4)
        if (rest >= 0.12 && s.p.gateType !== 'moving') {
          const li = laneOf(x);
          let c = laneCentre(li);
          if (s.p.gateType === 'split') c += s.p.split[li] * 0.65;
          if (Math.abs(c - x) <= 0.6) x += (c - x) * (1 - Math.exp(-dt / 0.08));
        }
      }
      const f = flick && !lifted; if (f) flick = false;
      return { touch: !lifted, x, flick: f };
    },
  };
};
