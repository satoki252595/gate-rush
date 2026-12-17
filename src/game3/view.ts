// Pure mapping from the v3 sim state to what is drawn where (no Three.js, no DOM; unit-tested in
// tests/game3-view.test.ts). World z comes from the LIVE layout bindings (the field depth is solved per page).
import * as L from './render/layout';

/** z where the red reaching it means the fort falls (f = 0): just in front of the cart's turntable */
export function fortZ(): number { return L.CANNON_Z - L.RING_R - 0.15; }

/**
 * The red front line (DIRECTION 2.3: f = 0 our fort, 1 the castle wall; f < OVERRUN = the red line is below the gate
 * row). f in [0, ovr] spans the corridors from the fort up to the gate row. Above it the courtyard: the strip right
 * behind the arches is hidden by the boards on screen (gate row .. `occZ`), so the line crosses it in the first 0.02 of f
 * and then spans the visible courtyard (`occZ` - 0.4 .. the castle wall), eased (^0.75).
 */
export function frontZ(f: number, ovr = 0.3, occZ = L.GATE_Z - 1.6): number {
  const g = L.GATE_Z, castle = L.CASTLE_Z + 0.55, fort = fortZ();
  const vis = Math.min(g, occZ - 0.4);
  const ff = Math.max(0, Math.min(1, f));
  if (ff < ovr) return fort - (ff / ovr) * (fort - g);
  const cross = 0.02;
  if (ff < ovr + cross) return g - ((ff - ovr) / cross) * (g - vis);
  return vis - Math.pow(Math.max(0, (ff - ovr - cross) / (1 - ovr - cross)), 0.75) * (vis - castle);
}

/**
 * The red edge as DRAWN (P2b): the sim's front, but never further forward than the reds left can fill. With half the
 * horde or more the sim front is drawn as is; below half the edge falls back toward the castle wall with the count, so a
 * thin remnant stands at the castle, not at a stale front far down the field. Near a loss (f < 0.08) the sim front wins
 * again so the line visibly reaches the fort. share = reds left / reds at the start.
 */
export function drawnFrontZ(f: number, share: number, ovr = 0.3, occZ = L.GATE_Z - 1.6): number {
  const zF = frontZ(f, ovr, occZ);
  const castle = L.CASTLE_Z + 0.55, vis = Math.min(L.GATE_Z, occZ - 0.4), fort = fortZ();
  const sh = Math.max(0, share);
  let cap: number;
  if (sh >= 0.7) cap = fort;
  else if (sh >= 0.5) cap = vis + ((sh - 0.5) / 0.2) * (fort - vis);
  else cap = castle + Math.pow(sh / 0.5, 0.8) * (vis - castle);
  const z = Math.min(zF, cap);
  if (f < 0.08) { const k = Math.max(0, Math.min(1, (0.08 - f) / 0.08)); return z + (zF - z) * k; }
  return z;
}

/** the drawn red edge is below the gate row: 0 at the gate row .. 1 at the fort */
export function corridorDepth(z: number): number {
  return Math.max(0, Math.min(1, (z - L.GATE_Z) / (fortZ() - L.GATE_Z)));
}

/** danger 0..1 (red vignette, pinch music, fort crew): only while the DRAWN edge is in the corridors AND moving down
 *  toward the fort (dz/dt > 0.12 u/s over the last second: a real collapse; a novice loss falls ~0.25 u/s), or very deep (>= 70 % of the way); never in a winning push */
export function dangerOf(z: number, dzPerS: number): number {
  const d = corridorDepth(z);
  if (d <= 0.02) return 0;
  if (d >= 0.7) return d;
  return dzPerS > 0.12 ? Math.min(1, 0.25 + d) : 0;
}

/** depth (u) of the red band behind the front: everything from the edge back to the castle wall (`avail`) at the start
 *  count R0, thinning with (R / R0)^0.7, never thinner than 0.6 u while any red is left */
export function redDepth(R: number, R0: number, avail: number): number {
  if (R <= 0) return 0;
  return Math.max(0.6, Math.max(0, avail) * Math.pow(Math.min(1, R / Math.max(1, R0)), 0.7));
}

/** drawn blue bodies for a counted army A (1:1 up to 320, then one drawn body stands for more) */
export function blueDrawn(A: number): number {
  if (A <= 320) return Math.max(0, Math.round(A));
  return Math.min(3600, Math.round(320 + Math.sqrt(A - 320) * 18));
}

/** danger 0..1 from the front: rises from the gate row (overrun) to the fort */
export function danger(f: number, ovr = 0.3): number {
  if (f >= ovr + 0.08) return 0;
  return Math.max(0, Math.min(1, (ovr + 0.08 - f) / (ovr + 0.08)));
}

export interface GlowPhase {
  /** this corridor burns */
  burn: boolean;
  /** this corridor flickers before it burns */
  tele: boolean;
  /** 0..1 progress through the telegraph (1 = about to burn) */
  teleK: number;
  /** flicker on/off value now (0..1); speeds up toward the burn */
  flicker: number;
  /** 0..1 burn intensity (fades in 0.2 s, out over the last 0.3 s) */
  burnK: number;
}

type GlowV = { state: 'none' } | { state: 'flicker'; toBurnS: number } | { state: 'burning'; leftS: number };

/**
 * Golden gate presentation of one corridor (RULES-v2 5), from the sim's view of its glow: a flicker for `tele` s that
 * speeds up as the burn nears (no countdown, no numbers), then a solid white-gold burn of `len` s.
 */
export function glowPhase(g: GlowV, tele: number, len: number): GlowPhase {
  const out: GlowPhase = { burn: false, tele: false, teleK: 0, flicker: 0, burnK: 0 };
  if (g.state === 'burning') {
    out.burn = true;
    const left = g.leftS, done = len - left;
    out.burnK = Math.max(0, Math.min(1, Math.min(done / 0.2, left / 0.3)));
  } else if (g.state === 'flicker') {
    out.tele = true;
    out.teleK = Math.max(0, Math.min(1, 1 - g.toBurnS / tele));
    // phase of a chirp whose rate goes 2 -> 10 Hz over the telegraph: the integral of the rate
    const u = out.teleK * tele, rate0 = 2, rate1 = 10;
    const ph = rate0 * u + ((rate1 - rate0) / (2 * tele)) * u * u;
    out.flicker = 0.5 + 0.5 * Math.cos(ph * Math.PI * 2);
  }
  return out;
}

/** a body in flight that lands in `inS` s will be gold if its corridor burns then (the sim judges at arrival) */
export function goldOnArrival(inS: number, g: GlowV, len: number): boolean {
  if (g.state === 'burning') return inS < g.leftS;
  if (g.state === 'flicker') return inS >= g.toBurnS && inS < g.toBurnS + len;
  return false;
}

/** where a stream body is: launch (x0, muzzle) -> corridor centre at the gate row over the flight; u = 0..1 */
export function streamPos(u: number, x0: number, cx: number, z0: number, z1: number): { x: number; y: number; z: number } {
  const k = Math.max(0, Math.min(1, u));
  // drift into the corridor over the first 40 % of the flight, a hop out of the barrel, then running
  const xk = Math.min(1, k / 0.4);
  const x = x0 + (cx - x0) * (xk * xk * (3 - 2 * xk)) * 0.85;
  const hop = k < 0.3 ? Math.sin((k / 0.3) * Math.PI) * 0.9 : Math.abs(Math.sin(k * 18)) * 0.08;
  return { x, y: hop, z: z0 + (z1 - z0) * k };
}

/** queued bodies in front of a gate: n positions on half rings around the floor ring (centre gx, z), 12 per ring, the
 *  next ring 0.36 u further out; the ring of a gate with cap > 12 is drawn as rows (x20: 36 = 3 rows) */
export function queueRing(n: number, _cap: number, gx: number, z: number, r = 0.85): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  const per = 12;
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / per), k = i % per;
    const rr = r + row * 0.36;
    const a = Math.PI * (0.08 + 0.84 * ((k + 0.5) / per)); // stable slots: a body keeps its spot as the queue grows
    out.push({ x: gx + Math.cos(a) * rr * 1.45, z: z + Math.sin(a) * rr * 0.8 });
  }
  return out;
}

/** HUD number: exact up to 9,999, then 12.3K */
export function fmt(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v < 10000) return v.toLocaleString('en-US');
  if (v < 1e6) return (Math.floor(v / 100) / 10).toFixed(1) + 'K';
  return (Math.floor(v / 1e5) / 10).toFixed(1) + 'M';
}
