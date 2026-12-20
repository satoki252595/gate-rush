// Gate Rush v3 P0 prototype (throwaway): world layout + the per-viewport camera solver (DIRECTION 2.2,
// feasibility Option 1 "B2 portrait diorama"). Pure math, no Three.js, no DOM.
//
// Coordinates are Three.js DISPLAY units: x right, y up, z TOWARD the camera (up-field = -z).
// Depth is already compressed: display z = ZK x "sim" z with ZK = 0.6 (render only). World is 13 u wide.
//
// P0b: the field DEPTH is a per-viewport parameter `e` (extra display units). The page width fixes px per unit
// (cart travel +-5.2 with its ring must fit), so on taller pages the extra height goes to a deeper field
// (longer corridors 40 %, deeper courtyard 60 %), never to empty snow. The solver picks the largest e that keeps
// the scale of e = 0. The z constants below are LIVE bindings re-assigned by setDepth(); the scene is rebuilt
// when e changes.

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

export const CANNON_Z = 5.55;
export const CANNON_TRAVEL = 5.2;
/** the hero is drawn 1.4x the P0 size (judges: "too small and passive") */
export const CART_S = 1.4;
/** cart bounding box used for the margin checks (half width, height, half depth) */
export const CART_HW = 0.95 * CART_S;
export const CART_H = 2.3 * CART_S;
export const CART_HD = 0.9 * CART_S;
/** the snowy turntable under the cart that carries the FEVER groove (outer radius) */
export const RING_R = 1.6;

/** corridors run from the plaza edge to the gate row */
export const CORR_NEAR = 3.85;
/** gate arch: post height, board centre height, board size, board lean-back (rad, about X) */
export const POST_H = 2.0;
export const BOARD_Y = 1.8;
export const BOARD_W = 3.3;
export const BOARD_H = 1.42;
export const BOARD_TILT = (54 * Math.PI) / 180;
/** share of the board height covered by the numeral glyphs (measured from the canvas after it is drawn) */
export const TEXT_FRAC_EST = 0.6;
export const CASTLE_TOP = 6.3; // centre roof tip
/** highest flag tips (centre tower, side towers): they must clear the HUD on every page */
export const FLAG_TOP_C = 6.85;
export const FLAG_TOP_S = 6.05;
export const SIDE_TOWER_X = 5.95;
export const RED0 = 2400;

// ---- depth-dependent (live) ------------------------------------------------------------------------------
export let DEPTH_E = 0;
export let GATE_Z = -1.4;
/** the board hangs low, IN FRONT of the arch (over the gate opening): the jewel arch shows above it */
export let BOARD_Z = GATE_Z + 0.62;
/** snow plug footprint (side corridors): z range of the cube rows */
export let PLUG_Z0 = 2.75;
export let PLUG_Z1 = -0.55;
/** courtyard (walled) and the red carpet */
export let COURT_NEAR = -1.55;
export let RED_FRONT0 = -4.15;
export let RED_BACK = -9.55;
export let CASTLE_Z = -10.05; // front face of the rampart

export function setDepth(e: number): void {
  DEPTH_E = e;
  const ec = e * 0.4, ey = e * 0.6;
  GATE_Z = -1.4 - ec;
  BOARD_Z = GATE_Z + 0.62;
  PLUG_Z1 = GATE_Z + 0.85;
  PLUG_Z0 = PLUG_Z1 + 3.3 + ec * 0.5;
  COURT_NEAR = GATE_Z - 0.15;
  RED_FRONT0 = GATE_Z - 2.75;
  RED_BACK = RED_FRONT0 - 5.4 - ey;
  CASTLE_Z = RED_BACK - 0.5;
}

/** HUD band at the top of the page (CSS px): the castle (flags included) must stay below it */
export const HUD_H = 52;
/** bottom band kept for the FEVER gauge on the parapet (CSS px) */
export const GAUGE_H = 90;
/** P2f A4: a SHORT page (iPhone SE 1st gen in Safari, small landscape-ish windows) cannot hold the whole picture at the
 *  full bands: under SHORT_H px the HUD band, the bottom band (pill + gauge, smaller there) and the gate plates' text
 *  floor shrink (the plates are in-scene numerals; every DOM text stays >= 16 px) */
export const SHORT_H = 520;
export const hudBand = (H: number) => (H < SHORT_H ? 44 : HUD_H);
export const bottomBand = (H: number) => (H < SHORT_H ? 76 : GAUGE_H);
export const plateTextMin = (H: number) => (H < SHORT_H ? 14 : 16.4);
/** screen margin for cannon, ring and boards (CSS px) */
export const MARGIN = 6;
/** peak additive shake (world units, camera + target translate together) */
export const SHAKE_MAX = 0.16;

export interface Solution {
  pitch: number; fov: number; D: number; tz: number;
  W: number; H: number;
  /** extra field depth (display units) chosen for this page */
  e: number;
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
  const a = BOARD_TILT;
  return [gx + u, BOARD_Y + v * Math.cos(a), BOARD_Z - v * Math.sin(a)];
}

/** cannon base band as a share of H: short pages keep a thumb band, tall pages put the cart near the bottom */
export function cannonBand(H: number): [number, number] {
  return H <= 600 ? [0.765, 0.8] : [0.79, 0.86];
}

export interface Eval { v: number; sCannon: number; sGate: number; sCourt: number; textPx: number; castlePx: number; cannonY: number; flagY: number }

/** Violation (px) of every layout rule for one camera at the CURRENT depth; 0 = fits. */
export function evaluate(pitch: number, fov: number, D: number, tz: number, W: number, H: number, textFrac = TEXT_FRAC_EST): Eval {
  const pr = (x: number, y: number, z: number) => project(pitch, fov, D, tz, W, H, x, y, z);
  let v = 0;
  const over = (a: number) => (a > 0 ? a : 0);
  const base = pr(0, 0, CANNON_Z);
  const m = MARGIN + SHAKE_MAX * base.s + 1;
  // cart at both extremes (full box) and the turntable ring; the ring also stays above the gauge band
  for (const sx of [-1, 1]) {
    const cx = sx * CANNON_TRAVEL;
    for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) {
      const q = pr(cx + dx, y, CANNON_Z + dz);
      v += over(m - q.x) + over(q.x - (W - m)) + over(q.y - (H - m));
    }
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const q = pr(cx + Math.cos(a) * RING_R, 0.02, CANNON_Z + Math.sin(a) * RING_R);
      v += over(m - q.x) + over(q.x - (W - m)) + over(q.y - (H - bottomBand(H)));
    }
  }
  const [lo, hi] = cannonBand(H);
  v += over(base.y - hi * H) + over(lo * H - base.y);
  // gate boards: inside the page, below the HUD, text >= 16 px
  let textPx = 1e9;
  const g = pr(0, 0, GATE_Z);
  for (const gx of CORR_X) {
    const tl = pr(...boardPoint(gx, -BOARD_W / 2, BOARD_H / 2));
    const tr = pr(...boardPoint(gx, BOARD_W / 2, BOARD_H / 2));
    const bl = pr(...boardPoint(gx, -BOARD_W / 2, -BOARD_H / 2));
    const br = pr(...boardPoint(gx, BOARD_W / 2, -BOARD_H / 2));
    for (const q of [tl, tr, bl, br]) v += over(m - q.x) + over(q.x - (W - m));
    v += over(hudBand(H) + 4 - Math.min(tl.y, tr.y));
    textPx = Math.min(textPx, (bl.y - tl.y) * textFrac);
  }
  v += over(plateTextMin(H) - textPx) * 3;
  // gate bases and board bottoms above the cart top
  const cartTop = pr(0, CART_H, CANNON_Z - CART_HD);
  v += over(g.y + 8 - cartTop.y);
  const bb = pr(...boardPoint(0, 0, -BOARD_H / 2));
  v += over(bb.y + 8 - cartTop.y);
  // castle: every flag tip below the HUD band (judges: the pills touched the tower tops), strip >= 70 px
  const fc = pr(0, FLAG_TOP_C, CASTLE_Z - 1.3), fs = pr(SIDE_TOWER_X, FLAG_TOP_S, CASTLE_Z - 0.75);
  const flagY = Math.min(fc.y, fs.y);
  v += over(hudBand(H) + 4 - flagY);
  const roof = pr(0, CASTLE_TOP, CASTLE_Z - 1.3);
  const cbase = pr(0, 0, CASTLE_Z);
  const castlePx = cbase.y - roof.y;
  v += over(70 - castlePx);
  // courtyard depth >= 16 % of H
  const cn = pr(0, 0, COURT_NEAR), cf = pr(0, 0, CASTLE_Z);
  v += over(0.16 * H - (cn.y - cf.y));
  const cm = pr(0, 0.3, (RED_FRONT0 + RED_BACK) / 2);
  return { v, sCannon: base.s, sGate: g.s, sCourt: cm.s, textPx, castlePx, cannonY: base.y / H, flagY };
}

type C = { pitch: number; fov: number; D: number; tz: number; e: Eval };

/** Best camera for the current depth: largest min(px/u cannon, gate) with no violation (null = none fits). */
function solveAt(W: number, H: number, textFrac: number, full: boolean): { best: C | null; least: C | null } {
  let bestAll: C | null = null, leastAll: C | null = null;
  const combos: [number, number][] = full ? [[64, 34], [64, 32], [64, 30], [65, 34], [66, 34], [65, 32], [66, 32], [65, 30], [66, 30]] : [[64, 34], [64, 32]];
  const cands: C[] = [];
  for (const [pitch, fov] of combos) {
    let best: C | null = null, least: C | null = null;
    const scan = (D0: number, D1: number, dD: number, z0: number, z1: number, dz: number) => {
      for (let D = D0; D <= D1 + 1e-9; D += dD) {
        for (let tz = z0; tz <= z1 + 1e-9; tz += dz) {
          const e = evaluate(pitch, fov, D, tz, W, H, textFrac);
          const c = { pitch, fov, D, tz, e };
          if (!least || e.v < least.e.v - 1e-6) least = c;
          if (e.v > 1e-6) continue;
          const s = Math.min(e.sCannon, e.sGate);
          if (!best || s > Math.min(best.e.sCannon, best.e.sGate) + 1e-9) best = c;
        }
      }
    };
    scan(24, 96, 2, -9, 4, 0.5);
    let seed = (best ?? least) as C | null;
    if (seed) scan(Math.max(20, seed.D - 2), seed.D + 2, 0.25, seed.tz - 0.6, seed.tz + 0.6, 0.05);
    seed = (best ?? least) as C | null;
    if (seed) scan(Math.max(20, seed.D - 0.3), seed.D + 0.3, 0.05, seed.tz - 0.1, seed.tz + 0.1, 0.01);
    const bestC = best as C | null, leastC = least as C | null;
    if (bestC) cands.push(bestC);
    if (leastC && (!leastAll || leastC.e.v < (leastAll as C).e.v)) leastAll = leastC;
  }
  if (cands.length) {
    const top = Math.max(...cands.map((c) => Math.min(c.e.sCannon, c.e.sGate)));
    const ok = cands.filter((c) => Math.min(c.e.sCannon, c.e.sGate) >= top * 0.985);
    ok.sort((a, b) => b.fov - a.fov || a.pitch - b.pitch);
    bestAll = ok[0];
  }
  return { best: bestAll, least: leastAll };
}

/**
 * Per-viewport solver: pitch 64-66, vertical fov 30-34, distance, look-at and the field depth e.
 * 1. e = 0: the best camera (largest px/u). 2. The largest e in [0, 7] whose best camera keeps >= 98.5 % of that
 * scale (on a short page there is no spare height and e stays 0). The chosen depth is left applied.
 */
export function solve(W: number, H: number, textFrac = TEXT_FRAC_EST): Solution {
  setDepth(0);
  let r0 = solveAt(W, H, textFrac, false).best;
  if (!r0) r0 = solveAt(W, H, textFrac, true).best;
  if (!r0) {
    const l = solveAt(W, H, textFrac, true).least as C;
    return { pitch: l.pitch, fov: l.fov, D: l.D, tz: l.tz, W, H, e: 0, sCannon: l.e.sCannon, sGate: l.e.sGate, sCourt: l.e.sCourt, fallback: true };
  }
  const s0 = Math.min(r0.e.sCannon, r0.e.sGate);
  let pick: { e: number; c: C } = { e: 0, c: r0 };
  const okAt = (e: number): C | null => {
    setDepth(e);
    const r = solveAt(W, H, textFrac, false).best;
    return r && Math.min(r.e.sCannon, r.e.sGate) >= s0 * 0.985 ? r : null;
  };
  // bisection on e (feasibility shrinks as the field deepens), 0.25 u resolution; short pages have no spare height
  let lo = 0, hi = H <= 600 ? 0 : 7;
  const top = hi > 0 ? okAt(hi) : null;
  if (top) pick = { e: hi, c: top };
  else {
    while (hi - lo > 0.25 && hi > 0) {
      const mid = Math.round(((lo + hi) / 2) * 4) / 4;
      const r = okAt(mid);
      if (r) { lo = mid; pick = { e: mid, c: r }; } else hi = mid;
    }
  }
  setDepth(pick.e);
  const c = pick.c;
  return { pitch: c.pitch, fov: c.fov, D: c.D, tz: c.tz, W, H, e: pick.e, sCannon: c.e.sCannon, sGate: c.e.sGate, sCourt: c.e.sCourt, fallback: false };
}
