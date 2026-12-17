// Gate Rush v3 P0 prototype (throwaway): world layout + the per-viewport camera solver (DIRECTION 2.2,
// feasibility Option 1 "B2 portrait diorama"). Pure math, no Three.js, no DOM.
//
// Coordinates are Three.js DISPLAY units: x right, y up, z TOWARD the camera (up-field = -z).
// Depth is already compressed: display z = ZK x "sim" z with ZK = 0.6 (render only). World is 13 u wide.

export const ZK = 0.6;

/** corridor centres: L = x99 gold, C = x20 cyan, R = x999 violet */
export const CORR_X = [-4.3, 0, 4.3] as const;
export const CORR_W = 3.9;
export const GATE_MULT = [99, 20, 999] as const;
export const GATE_LABEL = ['×99', '×20', '×999'] as const;
/** inner divider centre line (between corridors) and its visual thickness */
export const DIV_X = 2.15;
export const DIV_T = 0.66;
/** outer wall centre line and thickness (inner face at OUT_X - OUT_T / 2 = 6.2) */
export const OUT_X = 6.56;
export const OUT_T = 0.72;
export const INNER_HALF = OUT_X - OUT_T / 2;

export const CANNON_Z = 5.4;
export const CANNON_TRAVEL = 5.2;
/** cart bounding box used for the margin checks (half width, height, half depth) */
export const CART_HW = 0.95;
export const CART_H = 2.25;
export const CART_HD = 0.9;
/** FEVER ring around the cart (outer radius) */
export const RING_R = 1.42;

/** corridors run from the plaza edge to the gate row */
export const CORR_NEAR = 3.85;
export const GATE_Z = -1.4;
/** gate arch: post height, board centre height, board size, board lean-back (rad, about X) */
export const POST_H = 2.0;
/** the board hangs low, IN FRONT of the arch (over the gate opening): the jewel arch shows above it and the
 *  courtyard front (where blue meets red) stays uncovered */
export const BOARD_Y = 1.8;
export const BOARD_Z = GATE_Z + 0.62;
export const BOARD_W = 3.3;
export const BOARD_H = 1.3;
export const BOARD_TILT = (54 * Math.PI) / 180;
/** share of the board height covered by the numeral glyphs (measured from the canvas after it is drawn) */
export const TEXT_FRAC_EST = 0.6;

/** snow plug footprint (side corridors): z range of the cube rows */
export const PLUG_Z0 = 2.75;
export const PLUG_Z1 = -0.55;

/** courtyard (walled) and the red carpet */
export const COURT_NEAR = -1.55;
export const RED_FRONT0 = -3.85;
export const RED_BACK = -9.25;
export const CASTLE_Z = -9.75; // front face of the rampart
export const CASTLE_TOP = 6.5; // centre roof tip (castle max 6.5 u high)
export const RED0 = 2400;

/** HUD band at the top of the page (CSS px) */
export const HUD_H = 56;
/** screen margin for cannon, ring and boards (CSS px) */
export const MARGIN = 6;
/** peak additive shake (world units, camera + target translate together) */
export const SHAKE_MAX = 0.16;

export interface Solution {
  pitch: number; fov: number; D: number; tz: number;
  W: number; H: number;
  /** px per unit at the cannon row, the gate row and the courtyard middle */
  sCannon: number; sGate: number; sCourt: number;
  fallback: boolean;
}

export interface P2 { x: number; y: number; s: number }

const D2R = Math.PI / 180;

/** Project a display-space point for a camera at (0, D sin p, tz + D cos p) looking at (0, 0, tz). */
export function project(pitch: number, fov: number, D: number, tz: number, W: number, H: number, x: number, y: number, z: number): P2 {
  const p = pitch * D2R;
  const sp = Math.sin(p), cp = Math.cos(p);
  const t = Math.tan((fov * D2R) / 2);
  const vy = y - D * sp, vz = z - (tz + D * cp);
  const zc = -vy * sp - vz * cp; // along forward (0, -sin p, -cos p)
  const yc = vy * cp - vz * sp; // along up (0, cos p, -sin p)
  if (zc < 0.1) return { x: -1e5, y: -1e5, s: 0 };
  return { x: ((x / (zc * t * (W / H)) + 1) / 2) * W, y: ((1 - yc / (zc * t)) / 2) * H, s: H / 2 / t / zc };
}

/** Corners of a gate board leaned back by BOARD_TILT (local: u along x, v along the board's up). */
export function boardPoint(gx: number, u: number, v: number): [number, number, number] {
  // the board's up vector after leaning back: (0, cos a, -sin a)
  const a = BOARD_TILT;
  return [gx + u, BOARD_Y + v * Math.cos(a), BOARD_Z - v * Math.sin(a)];
}

export interface Eval { v: number; sCannon: number; sGate: number; sCourt: number; textPx: number; castlePx: number; cannonY: number }

/** Violation (px) of every layout rule for one camera; 0 = fits. */
export function evaluate(pitch: number, fov: number, D: number, tz: number, W: number, H: number, textFrac = TEXT_FRAC_EST): Eval {
  const pr = (x: number, y: number, z: number) => project(pitch, fov, D, tz, W, H, x, y, z);
  let v = 0;
  const over = (a: number) => (a > 0 ? a : 0);
  const base = pr(0, 0, CANNON_Z);
  const m = MARGIN + SHAKE_MAX * base.s + 1;
  // cart at both extremes (full box) and the ring
  for (const sx of [-1, 1]) {
    const cx = sx * CANNON_TRAVEL;
    for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) {
      const q = pr(cx + dx, y, CANNON_Z + dz);
      v += over(m - q.x) + over(q.x - (W - m)) + over(q.y - (H - m));
    }
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const q = pr(cx + Math.cos(a) * RING_R, 0.02, CANNON_Z + Math.sin(a) * RING_R);
      v += over(m - q.x) + over(q.x - (W - m)) + over(q.y - (H - m));
    }
  }
  // cannon base near 80 % of H (never below)
  v += over(base.y - 0.8 * H) + over(0.765 * H - base.y);
  // gate boards: inside the page, below the HUD, text >= 16 px
  let textPx = 1e9;
  const g = pr(0, 0, GATE_Z);
  for (const gx of CORR_X) {
    const tl = pr(...boardPoint(gx, -BOARD_W / 2, BOARD_H / 2));
    const tr = pr(...boardPoint(gx, BOARD_W / 2, BOARD_H / 2));
    const bl = pr(...boardPoint(gx, -BOARD_W / 2, -BOARD_H / 2));
    const br = pr(...boardPoint(gx, BOARD_W / 2, -BOARD_H / 2));
    for (const q of [tl, tr, bl, br]) v += over(m - q.x) + over(q.x - (W - m));
    v += over(HUD_H + 4 - Math.min(tl.y, tr.y));
    textPx = Math.min(textPx, (bl.y - tl.y) * textFrac);
  }
  v += over(16.4 - textPx) * 3;
  // gate bases and board bottoms above the cart top
  const cartTop = pr(0, CART_H, CANNON_Z - CART_HD);
  v += over(g.y + 8 - cartTop.y);
  const bb = pr(...boardPoint(0, 0, -BOARD_H / 2));
  v += over(bb.y + 8 - cartTop.y);
  // castle: roof tips below the HUD band (the HUD pills sit over the sky), strip >= 70 px on every page
  const roof = pr(0, CASTLE_TOP, CASTLE_Z - 0.9);
  const cbase = pr(0, 0, CASTLE_Z);
  const castlePx = cbase.y - roof.y;
  v += over(HUD_H - 4 - roof.y);
  v += over(70 - castlePx);
  // courtyard depth >= 16 % of H
  const cn = pr(0, 0, COURT_NEAR), cf = pr(0, 0, CASTLE_Z);
  v += over(0.16 * H - (cn.y - cf.y));
  const cm = pr(0, 0.3, (RED_FRONT0 + RED_BACK) / 2);
  return { v, sCannon: base.s, sGate: g.s, sCourt: cm.s, textPx, castlePx, cannonY: base.y / H };
}

/**
 * Per-viewport solver: pitch 64-66, vertical fov 30-34. Grid over distance D and look-at z, coarse then fine.
 * Rule: no violation first; then the largest min(px/u cannon row, px/u gate row); within 1.5 % of the best,
 * the larger fov wins (more perspective = a stronger funnel).
 */
export function solve(W: number, H: number, textFrac = TEXT_FRAC_EST): Solution {
  type C = { pitch: number; fov: number; D: number; tz: number; e: Eval };
  const cands: C[] = [];
  let bestV: C | null = null;
  for (const pitch of [64, 65, 66]) {
    for (const fov of [30, 32, 34]) {
      let best: C | null = null;
      let least: C | null = null;
      const scan = (D0: number, D1: number, dD: number, z0: number, z1: number, dz: number) => {
        for (let D = D0; D <= D1 + 1e-9; D += dD) {
          for (let tz = z0; tz <= z1 + 1e-9; tz += dz) {
            const e = evaluate(pitch, fov, D, tz, W, H, textFrac);
            const c = { pitch, fov, D, tz, e };
            if (!bestV || e.v < bestV.e.v - 1e-6) bestV = c;
            if (!least || e.v < least.e.v - 1e-6) least = c;
            if (e.v > 1e-6) continue;
            const s = Math.min(e.sCannon, e.sGate);
            if (!best || s > Math.min(best.e.sCannon, best.e.sGate) + 1e-9) best = c;
          }
        }
      };
      scan(20, 95, 1, -6, 6, 0.25);
      // refine around the best feasible point, or (thin feasible band) around the least-violating one
      const seedC = (best ?? least) as C | null;
      if (seedC) scan(Math.max(20, seedC.D - 1.5), seedC.D + 1.5, 0.1, seedC.tz - 0.5, seedC.tz + 0.5, 0.02);
      if (best) cands.push(best as C);
    }
  }
  if (cands.length) {
    const top = Math.max(...cands.map((c) => Math.min(c.e.sCannon, c.e.sGate)));
    const ok = cands.filter((c) => Math.min(c.e.sCannon, c.e.sGate) >= top * 0.985);
    ok.sort((a, b) => b.fov - a.fov || a.pitch - b.pitch || Math.min(b.e.sCannon, b.e.sGate) - Math.min(a.e.sCannon, a.e.sGate));
    const c = ok[0];
    return { pitch: c.pitch, fov: c.fov, D: c.D, tz: c.tz, W, H, sCannon: c.e.sCannon, sGate: c.e.sGate, sCourt: c.e.sCourt, fallback: false };
  }
  // nothing fits (landscape, tiny page): the least-violating camera, flagged
  const c = bestV as unknown as C;
  return { pitch: c.pitch, fov: c.fov, D: c.D, tz: c.tz, W, H, sCannon: c.e.sCannon, sGate: c.e.sGate, sCourt: c.e.sCourt, fallback: true };
}
