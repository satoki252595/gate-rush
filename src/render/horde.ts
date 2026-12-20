// Red horde rendering (render-only; director override 2): per lane a dense slab of small red soldiers,
// 5 per rank across the 3 u lane, ranks ~0.42 u deep with jitter, starting at the drawn front and running
// up-field past the rim onto the grandstand slope (the waiting army), one drawn body per `q` red units.
// Ranks 0-5 go to the FRONT crowd (shadows + outline), the rest to the BACK crowd (outline can be dropped by
// the safety valve). Pops knock holes in the first two ranks for a moment.
import { ZK } from './camera';
import type { Crowd } from './crowd';
import { groundY, laneCentre } from './palette';

export const HORDE = {
  perRank: 5,
  rankDepth: 0.42,
  fileSpacing: 0.56,
  scale: 0.74,
  firstRank: 0.32,
  frontRanks: 6,
};

function hash(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

export interface HordeLane { m: number; f: number; cleared: boolean }
export interface Hole { x: number; t: number }

export interface HordeOpts {
  q: number;
  zMax: number;
  holes: Hole[][];
  /** per lane: regen pulse 0..1 (stage 5 boss), surge glow handled by the material */
  regen: number[];
  /** lose sequence: bodies flood over the fort, no culling */
  flood: boolean;
  /** per lane: cells (rank * perRank + file, rank 0 = front) knocked out by a jackpot flood (flood.ts) */
  knock?: Uint8Array[];
  knockRanks?: number;
  /** M3: per lane accumulated march phase (rad); when given the bob runs on it (rate follows the lane tempo) instead of the shader clock */
  lanePh?: number[];
  /** M3: per lane 0..1 white glint on the front ranks while the lane is RALLIED */
  glint?: number[];
}

/** Partial front rank: which files (0..4) are filled when only k of 5 remain. */
const PARTIAL: number[][] = [[], [2], [1, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4]];

export function layoutHorde(front: Crowd, back: Crowd, lanes: HordeLane[], drawnF: number[], o: HordeOpts): { drawn: number; logical: number } {
  let nf = 0, nb = 0, logical = 0;
  for (let li = 0; li < lanes.length; li++) {
    const L = lanes[li];
    if (L.cleared || L.m <= 1e-6) continue;
    const count = Math.ceil(L.m / o.q);
    logical += count;
    const f = drawnF[li];
    const lc = laneCentre(li);
    const ranks = Math.ceil(count / HORDE.perRank);
    const frontN = count - (ranks - 1) * HORDE.perRank;
    const rate = o.lanePh ? 0 : f <= 6 ? 2 : 1; // the march doubles inside the sprint zone (with lanePh the phase carries it)
    const lph = o.lanePh ? o.lanePh[li] : 0;
    const gl = o.glint ? o.glint[li] : 0;
    const holes = o.holes[li];
    const regen = o.regen[li];
    const knock = o.knock ? o.knock[li] : null;
    const kR = o.knockRanks ?? 0;
    for (let r = 0; r < ranks; r++) {
      const zr = f + HORDE.firstRank + r * HORDE.rankDepth;
      if (zr > o.zMax) break;
      const files = r === 0 ? PARTIAL[frontN] : PARTIAL[5];
      const target = r < HORDE.frontRanks ? front : back;
      for (const c of files) {
        if (knock && r < kR && knock[r * HORDE.perRank + c]) continue;
        const key = ranks - r; // keyed from the BACK so bodies keep their look as the front erodes
        const j1 = hash(li, key, c), j2 = hash(li + 7, key, c), j3 = hash(li + 13, key, c);
        const x = lc + (c - 2) * HORDE.fileSpacing + (r % 2 ? 0.07 : -0.07) + (j1 - 0.5) * 0.12;
        if (r < 2 && holes.length) {
          let hit = false;
          for (const h of holes) if (Math.abs(h.x - x) < 0.32) { hit = true; break; }
          if (hit) continue;
        }
        const z = zr + (j2 - 0.5) * 0.12;
        const s = HORDE.scale * (0.94 + j3 * 0.12);
        let tint = r < 3 ? (gl > 0 && r < 4 ? -gl * (0.22 + 0.2 * hash(li + r, c, 5)) : 0) : -(2 + Math.min(0.24, (r - 2) * 0.03));
        const yaw = (j2 - 0.5) * 0.35;
        const ph = r * 0.55 + c * 0.3 + j1 * 0.6 + lph;
        if (target === front) { if (nf < front.capacity) front.set(nf++, x, groundY(z), -ZK * z, s, ph, yaw, tint, 1, rate); }
        else if (nb < back.capacity) back.set(nb++, x, groundY(z), -ZK * z, s, ph, yaw, tint, 1, rate);
      }
    }
  }
  front.commit(nf);
  back.commit(nb);
  return { drawn: nf + nb, logical };
}

/** War banners carried inside each slab (ranks 3 / 10 / 17); boss lanes also carry a big horned standard. */
export function layoutBanners(banners: Crowd, boss: Crowd, lanes: HordeLane[], drawnF: number[], q: number, zMax: number, bossLanes: number[]): void {
  let n = 0, nb = 0;
  for (let li = 0; li < lanes.length; li++) {
    const L = lanes[li];
    if (L.cleared || L.m <= 1e-6) continue;
    const ranks = Math.ceil(Math.ceil(L.m / q) / HORDE.perRank);
    for (const [k, r] of [3, 10, 17].entries()) {
      if (r >= ranks) break;
      const z = drawnF[li] + HORDE.firstRank + r * HORDE.rankDepth + 0.2;
      if (z > zMax) break;
      const side = (li + k) % 2 ? 1 : -1;
      banners.set(n++, laneCentre(li) + side * 0.62, groundY(z), -ZK * z, 1, li * 1.3 + k, 0, r < 3 ? 0 : -2.15);
    }
    if (bossLanes.includes(li) && ranks > 2) {
      const z = drawnF[li] + HORDE.firstRank + 2 * HORDE.rankDepth;
      boss.set(nb++, laneCentre(li), groundY(z), -ZK * z, 1, li, 0, 0);
    }
  }
  banners.commit(n);
  boss.commit(nb);
}
