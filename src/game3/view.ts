// Pure mapping from the v3 sim state to what is drawn where (no Three.js, no DOM; unit-tested in
// tests/game3-view.test.ts). World z comes from the LIVE layout bindings (the field depth is solved per page).
import * as L from './render/layout';

/** z where the red reaching it means the fort falls (f = 0): just in front of the cart's turntable */
export function fortZ(): number { return L.CANNON_Z - L.RING_R - 0.15; }

/**
 * The red front line (DIRECTION 2.3: f = 0 our fort, 1 the castle wall; f < OVERRUN = the red line is below the gate
 * row). Piecewise linear: f in [ovr, 1] spans the courtyard from the gate row to just in front of the castle wall;
 * f in [0, ovr] spans the corridors from the gate row down to the fort.
 */
export function frontZ(f: number, ovr = 0.3): number {
  const g = L.GATE_Z, castle = L.CASTLE_Z + 0.55, fort = fortZ();
  const ff = Math.max(0, Math.min(1, f));
  if (ff >= ovr) return g - ((ff - ovr) / (1 - ovr)) * (g - castle);
  return fort - (ff / ovr) * (fort - g);
}

/** depth (u) of the red band behind the front: the horde stands from the front back toward the castle; a small
 *  horde is a thin band at the front (160 reds per unit of depth), never thinner than 0.6 u while any red is left */
export function redDepth(R: number): number {
  if (R <= 0) return 0;
  return Math.max(0.6, R / 160);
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
  /** corridor whose arch burns (-1 none) */
  burn: number;
  /** corridor whose arch flickers before it burns (-1 none) */
  tele: number;
  /** 0..1 progress through the telegraph (1 = about to burn) */
  teleK: number;
  /** flicker on/off value now (0..1); speeds up toward the burn */
  flicker: number;
  /** 0..1 burn intensity (fades in 0.2 s, out over the last 0.3 s) */
  burnK: number;
}

/**
 * Golden gate presentation (RULES-v2 5): the next corridor flickers for `tele` s with a flicker that speeds up as the
 * burn nears (no countdown, no numbers); the burning corridor holds a solid halo. `t` = sim time (s), glow fields from
 * the sim (ticks at 30 Hz).
 */
export function glowPhase(t: number, hz: number, g: { glC?: number; glEnd?: number; glNC?: number; glNT?: number } | null, tele: number, len: number): GlowPhase {
  const out: GlowPhase = { burn: -1, tele: -1, teleK: 0, flicker: 0, burnK: 0 };
  if (!g) return out;
  const tick = t * hz;
  if ((g.glC ?? -1) >= 0 && g.glEnd != null) {
    out.burn = g.glC as number;
    const left = (g.glEnd - tick) / hz, done = len - left;
    out.burnK = Math.max(0, Math.min(1, Math.min(done / 0.2, left / 0.3)));
  }
  if ((g.glNC ?? -1) >= 0 && g.glNT != null) {
    const until = (g.glNT - tick) / hz;
    if (until <= tele && until > 0) {
      out.tele = g.glNC as number;
      out.teleK = 1 - until / tele;
      // phase of a chirp whose rate goes 2 -> 10 Hz over the telegraph: integral of the rate
      const u = out.teleK * tele, rate0 = 2, rate1 = 10;
      const ph = rate0 * u + ((rate1 - rate0) / (2 * tele)) * u * u;
      out.flicker = 0.5 + 0.5 * Math.cos(ph * Math.PI * 2);
    }
  }
  return out;
}

/** a body in flight toward corridor c arriving at tick `arrive` will be gold if a glow burns there at that tick */
export function goldOnArrival(c: number, arrive: number, g: { glC?: number; glEnd?: number; glNC?: number; glNT?: number } | null): boolean {
  if (!g) return false;
  if ((g.glC ?? -1) === c && g.glEnd != null && arrive < g.glEnd) return true;
  if ((g.glNC ?? -1) === c && g.glNT != null && arrive >= g.glNT) return true;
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

/** ring of queued bodies in front of a gate: n positions around the floor ring (centre gx, z), cap = ring size */
export function queueRing(n: number, cap: number, gx: number, z: number, r = 1.05): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.PI * (0.05 + 0.9 * ((i + 0.5) / Math.max(cap, 1))) ;
    out.push({ x: gx + Math.cos(a) * r * 1.25, z: z + Math.sin(a) * r * 0.75 });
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
