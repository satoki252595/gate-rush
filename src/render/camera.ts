// Per-viewport camera solver (GDD 3.2). Pure math: no Three.js, no DOM, so it is unit-testable.
//
// World conventions used by the whole renderer ("display" space):
//   Three.js X  = sim x (lateral, lanes L1..L4 at -4.5, -1.5, 1.5, 4.5)
//   Three.js Y  = up
//   Three.js Z  = -ZK * sim z  (up-field goes toward -Z, so screen-right is +X and nothing is mirrored)
// The solver works with a positive "display depth" d = ZK * simZ (= -threeZ).
//
// Shake / FOV punch / dolly are ADDITIVE offsets applied on top of the stored base camera by the
// renderer each frame; nothing but this solver ever writes the base camera (v1's off-screen bug).

export const PITCH_DEG = 64;
export const FOV_DEG = 34;
export const ZK = 0.7;

const P = (PITCH_DEG * Math.PI) / 180;
const T = Math.tan(((FOV_DEG * Math.PI) / 180) / 2);

export interface CameraSolution {
  /** distance from camera to look-at point along the view axis (display units) */
  D: number;
  /** look-at depth (display units, positive up-field) */
  zt: number;
  /** column width / page height in CSS px used for the solve */
  W: number;
  H: number;
  safeTop: number;
  /** lateral px per sim unit at the cannon row (z = 0) */
  pxPerU: number;
  /** true when no (D, zt) pair satisfied every constraint and a fallback was used */
  fallback: boolean;
}

export interface Projected { x: number; y: number; /** px per unit at that depth */ s: number }

/** Project a display-space point (x, y up, d = display depth up-field) to CSS px of a W x H canvas. */
export function projectDisplay(D: number, zt: number, W: number, H: number, x: number, y: number, d: number): Projected {
  const h = D * Math.sin(P);
  const dc = zt - D * Math.cos(P);
  const vy = y - h;
  const vd = d - dc;
  const zc = -vy * Math.sin(P) + vd * Math.cos(P);
  const yc = vy * Math.cos(P) + vd * Math.sin(P);
  const asp = W / H;
  return { x: ((x / (zc * T * asp) + 1) / 2) * W, y: ((1 - yc / (zc * T)) / 2) * H, s: H / 2 / T / zc };
}

/** Project a SIM-space point (sim z is compressed by ZK). */
export function projectSim(sol: CameraSolution, x: number, y: number, simZ: number): Projected {
  return projectDisplay(sol.D, sol.zt, sol.W, sol.H, x, y, simZ * ZK);
}

/** Camera position / target in Three.js world coordinates for a solution. */
export function cameraPose(sol: { D: number; zt: number }) {
  const h = sol.D * Math.sin(P);
  const dc = sol.zt - sol.D * Math.cos(P);
  return { position: [0, h, -dc] as [number, number, number], target: [0, 0, -sol.zt] as [number, number, number] };
}

/** Outer edge of the FEVER ring when the cannon sits at the sim clamp (5.6 + ring radius 1.6). */
export const RING_EDGE_X = 7.2;
/** Pages at or below this height are "short" (iPhone SE Safari): the cannon sits lower to give the field more height. */
export const SHORT_PAGE = 600;
/** Cannon-top band as a share of the page height: [lo, hi]. */
export function cannonBand(H: number): [number, number] {
  return H <= SHORT_PAGE ? [0.745, 0.785] : [0.68, 0.74];
}

function accepts(D: number, zt: number, W: number, H: number, safeTop: number): boolean {
  const a1 = projectDisplay(D, zt, W, H, -6.6, 0, -1.26);
  const a2 = projectDisplay(D, zt, W, H, 6.6, 0, -1.26);
  if (a1.x < 0.02 * W || a2.x > 0.98 * W || a1.y > 0.94 * H || a2.y > 0.94 * H) return false;
  // the FEVER ring at the clamp (x = +-5.6, outer radius 1.6 u) must stay on the page (0.5 % margin)
  const r1 = projectDisplay(D, zt, W, H, -RING_EDGE_X, 0, 0);
  const r2 = projectDisplay(D, zt, W, H, RING_EDGE_X, 0, 0);
  if (r1.x < 0.005 * W || r2.x > 0.995 * W) return false;
  const b = projectDisplay(D, zt, W, H, 0, 0.5, 0);
  const [lo, hi] = cannonBand(H);
  if (b.y < lo * H || b.y > hi * H) return false;
  const c = projectDisplay(D, zt, W, H, -6, 0, 16.5 * ZK);
  if (c.y < Math.max(0.2 * H, safeTop + 0.17 * H)) return false;
  return true;
}

/**
 * GDD 3.2 solver. W = column width (min(viewport width, 480)), H = visible page height (visualViewport),
 * safeTop = top safe-area inset in CSS px. Search D in [20, 90] step 0.25, zt in [2, 10] step 0.05,
 * keep the accepted pair with the largest px/u at the cannon row.
 */
export function solveCamera(W: number, H: number, safeTop = 0): CameraSolution {
  let best: { D: number; zt: number; s: number } | null = null;
  for (let i = 0; i <= 280; i++) {
    const D = 20 + i * 0.25;
    for (let j = 0; j <= 160; j++) {
      const zt = 2 + j * 0.05;
      if (!accepts(D, zt, W, H, safeTop)) continue;
      const s = projectDisplay(D, zt, W, H, 0, 0, 0).s;
      if (!best || s > best.s + 1e-9) best = { D, zt, s };
    }
  }
  if (best) return { D: best.D, zt: best.zt, W, H, safeTop, pxPerU: best.s, fallback: false };
  // Fallback for extreme shapes (e.g. landscape phone): fit the width at the cannon row and keep the rim visible.
  // Keep the largest D that is still width-feasible and put the cannon at ~72%.
  let fb = { D: 90, zt: 6 };
  let bestErr = Infinity;
  for (let i = 0; i <= 280; i++) {
    const D = 20 + i * 0.25;
    for (let j = 0; j <= 160; j++) {
      const zt = 2 + j * 0.05;
      const a1 = projectDisplay(D, zt, W, H, -6.6, 0, -1.26);
      const c = projectDisplay(D, zt, W, H, -6, 0, 16.5 * ZK);
      const b = projectDisplay(D, zt, W, H, 0, 0.5, 0);
      if (a1.x < 0.02 * W || c.y < 0.12 * H || b.y > 0.9 * H) continue;
      const err = Math.abs(b.y / H - 0.72);
      if (err < bestErr - 1e-6) { bestErr = err; fb = { D, zt }; }
    }
  }
  return { D: fb.D, zt: fb.zt, W, H, safeTop, pxPerU: projectDisplay(fb.D, fb.zt, W, H, 0, 0, 0).s, fallback: true };
}

/** Share of the column width that the lane 1 -> lane 4 centre span (9 u) may need in finger travel (one-hand reach). */
export const REACH_FRAC = 0.6;
/** Floor so one lane (3 u) still needs a deliberate move (66 px). */
export const TRAVEL_FLOOR = 22;

/**
 * Finger travel per sim unit (GDD 3.3, reach-capped after the pm_controls review):
 * min(max(1.25 x px/u at the cannon row, 31), 0.6 x W / 9), floored at 22 px/u.
 * On every phone the reach cap binds: lane 1 -> lane 4 = 60 % of the column width.
 */
export function travelPerU(sol: CameraSolution): number {
  return Math.max(TRAVEL_FLOOR, Math.min(Math.max(1.25 * sol.pxPerU, 31), (REACH_FRAC * sol.W) / 9));
}
