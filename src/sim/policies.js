// "No-thought" player strategies from the R1 balance review (verify-r1 bots_balance: lazy2 / rot scripts), kept in
// the repo so the bot CI can gate them (src/sim/tension.js). None of them reads the lane clock:
//  - randLane: a new uniformly random live lane every lo..hi seconds (the "hopper"), flicks FEVER as soon as READY
//  - rot: a fixed lane order, `dwell` seconds per lane (1-2-3-4 rotation, ping-pong, hub orders)
//  - wrap: the input model around either: instant target (a perfect thumb) or a thumb that moves at most `thumb` u/s,
//    with or without manual FEVER flicks (auto FEVER after 8 s of READY still happens in the sim)
// Harness only: nothing here is used by the game.
import { laneCentre, tbOf } from './sim.js';
import { aimX } from './bots.js';

export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const inp = (touch, x, flick = false) => ({ touch, x, flick });
const ready = (s) => s.meter >= s.meterCap && !s.fever.active;
const alive = (s) => [0, 1, 2, 3].filter((i) => !s.lanes[i].cleared);
const nextAlive = (s, lane) => { for (let k = 0; k < 4; k++) { const l = (lane + k) % 4; if (!s.lanes[l].cleared) return l; } return lane; };

/** fixed lane order, `dwell` s per lane, skipping cleared lanes */
export const rot = (order, dwell) => ({
  name: `rot[${order.map((i) => i + 1).join('')}]d${dwell}`,
  act: (s) => inp(true, aimX(s, nextAlive(s, order[Math.floor(s.t / dwell) % order.length]), 0.3), ready(s)),
});

/** random live lane every lo..hi s; weighted: null (uniform) | 'mass' | 'urgent' */
export const randLane = (seed, lo = 0.5, hi = 2, weighted = null) => {
  const r = mulberry32(seed * 31337 + 7);
  let lane = 1, next = 0;
  return {
    name: `rand-d${lo}-${hi}${weighted ? '-' + weighted : ''}`,
    act: (s) => {
      if (s.t >= next) {
        next = s.t + lo + (hi - lo) * r();
        const a = alive(s);
        if (weighted === 'mass') {
          const tot = a.reduce((q, i) => q + s.lanes[i].m, 0); let u = r() * tot; lane = a[0];
          for (const i of a) { u -= s.lanes[i].m; if (u <= 0) { lane = i; break; } }
        } else if (weighted === 'urgent') {
          const w = a.map((i) => 1 / (1 + tbOf(s, i))); const tot = w.reduce((q, v) => q + v, 0); let u = r() * tot; lane = a[0];
          a.forEach((i, k) => { if (u > 0) { u -= w[k]; if (u <= 0) lane = i; } });
        } else lane = a[Math.floor(r() * a.length)] ?? 0;
      }
      lane = nextAlive(s, lane);
      return inp(true, aimX(s, lane, 0.3), ready(s));
    },
  };
};

/** heaviest live lane, re-evaluated every tick (one-line closed loop) */
export const heaviest = () => ({
  name: 'heaviest-first',
  act: (s) => { const a = alive(s); if (!a.length) return inp(true, 0); let b = a[0]; for (const i of a) if (s.lanes[i].m > s.lanes[b].m) b = i; return inp(true, aimX(s, b, 0.3), ready(s)); },
});

/** lowest lane clock, re-evaluated every tick: this IS reading the board (the lane-clock bar), listed for reference */
export const edfLite = () => ({
  name: 'edf-lite',
  act: (s) => { const a = alive(s); if (!a.length) return inp(true, 0); let b = a[0]; for (const i of a) if (tbOf(s, i) < tbOf(s, b)) b = i; return inp(true, aimX(s, b, 0.3), ready(s)); },
});

/** input model: o.thumb = max target speed in u/s (0 = instant); o.noflick = never flick FEVER by hand */
export const wrap = (inner, o = {}) => {
  let x = null;
  return {
    name: inner.name + (o.thumb ? `-thumb${o.thumb}` : '-instant') + (o.noflick ? '-noflick' : '-flick'),
    act: (s) => {
      const a = inner.act(s);
      if (x === null) x = s.cannon.tx;
      if (o.thumb) { const st = o.thumb / 30; x += Math.max(-st, Math.min(st, a.x - x)); } else x = a.x;
      return { touch: a.touch, x, flick: o.noflick ? false : a.flick };
    },
  };
};

export const ORDERS = {
  rot1234: [0, 1, 2, 3], rot4321: [3, 2, 1, 0], rot2143: [1, 0, 3, 2], rot1324: [0, 2, 1, 3],
  pingpong: [0, 1, 2, 3, 2, 1], pingpongR: [3, 2, 1, 0, 1, 2],
  hubL1: [0, 1, 0, 2, 0, 3], hubL2: [1, 0, 1, 2, 1, 3], hubL3: [2, 0, 2, 1, 2, 3], hubL4: [3, 0, 3, 1, 3, 2],
  // R2 re-check (verify-r2 bots_balance): two- and three-lane patterns that beat the M3 board on some stages (INFO rows)
  pair34: [2, 3], pair14: [0, 3], tri124: [0, 1, 3],
};
export { laneCentre };
