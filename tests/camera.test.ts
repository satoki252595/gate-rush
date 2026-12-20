// GDD 3.2 camera fixture: the solver must reproduce the published table within +-0.5 px/u and +-1 % of height.
import { describe, expect, it } from 'vitest';
import { cannonBand, projectSim, RING_EDGE_X, solveCamera, travelPerU } from '../src/render/camera';

const ROWS: { W: number; H: number; safeTop: number; D: number; zt: number; px: number[]; y: number[] }[] = [
  { W: 375, H: 549, safeTop: 0, D: 37.5, zt: 6.1, px: [25.8, 24.9, 24.2, 22.5], y: [76, 69, 64, 58, 49, 30] },
  { W: 375, H: 667, safeTop: 0, D: 45.25, zt: 6.7, px: [25.8, 25.1, 24.4, 23.0], y: [73, 68, 64, 58, 51, 35] },
  { W: 402, H: 714, safeTop: 0, D: 44.75, zt: 5.7, px: [27.6, 26.9, 26.2, 24.7], y: [70, 65, 60, 55, 48, 32] },
  { W: 402, H: 714, safeTop: 59, D: 44.75, zt: 5.7, px: [27.6, 26.9, 26.2, 24.7], y: [70, 65, 60, 55, 48, 32] },
  { W: 430, H: 932, safeTop: 0, D: 54.5, zt: 6.7, px: [29.6, 28.9, 28.3, 26.9], y: [69, 65, 61, 57, 51, 37] },
  { W: 480, H: 720, safeTop: 0, D: 38.25, zt: 5.85, px: [33.0, 32.0, 31.0, 28.9], y: [74, 68, 63, 56, 48, 29] },
];

describe('camera solver fixture (GDD 3.2)', () => {
  for (const r of ROWS) {
    it(`${r.W}x${r.H} safeTop ${r.safeTop}`, () => {
      const sol = solveCamera(r.W, r.H, r.safeTop);
      expect(sol.fallback).toBe(false);
      expect(sol.D).toBeCloseTo(r.D, 5);
      expect(sol.zt).toBeCloseTo(r.zt, 5);
      [0, 3.8, 7.6, 16.5].forEach((z, i) => expect(Math.abs(projectSim(sol, 0, 0, z).s - r.px[i])).toBeLessThanOrEqual(0.5));
      [0, 2, 3.8, 6, 9, 16.5].forEach((z, i) => expect(Math.abs((100 * projectSim(sol, 0, 0, z).y) / r.H - r.y[i])).toBeLessThanOrEqual(1));
      // constraints
      const cannonTop = projectSim(sol, 0, 0.5, 0).y / r.H;
      const [lo, hi] = cannonBand(r.H);
      expect(cannonTop).toBeGreaterThanOrEqual(lo - 1e-9);
      expect(cannonTop).toBeLessThanOrEqual(hi + 1e-9);
      const L = projectSim(sol, -6.6, 0, -1.8), R = projectSim(sol, 6.6, 0, -1.8);
      expect(L.x).toBeGreaterThanOrEqual(0.02 * r.W - 1e-6);
      expect(R.x).toBeLessThanOrEqual(0.98 * r.W + 1e-6);
    });
  }
  it('finger travel table (GDD 3.3, reach-capped: lane 1 -> lane 4 = 60 % of the width)', () => {
    // px/u -> one lane (3 u), stage 3 good half (1.3 u), L1-L4 centres (9 u)
    const T: [number, number, number][] = [[375, 549, 25], [375, 667, 25], [402, 714, 26.8], [430, 932, 28.67], [440, 796, 29.33], [480, 720, 32]];
    for (const [W, H, px] of T) {
      const t = travelPerU(solveCamera(W, H));
      expect(t).toBeCloseTo(px, 1);
      expect(9 * t).toBeLessThanOrEqual(0.6 * W + 1e-9);
      expect(3 * t).toBeGreaterThanOrEqual(66); // a lane still needs a deliberate move
    }
    expect(1.3 * travelPerU(solveCamera(375, 549))).toBeCloseTo(32.5, 1);
    expect(1.3 * travelPerU(solveCamera(402, 714))).toBeCloseTo(34.84, 1);
    expect(1.3 * travelPerU(solveCamera(440, 796))).toBeCloseTo(38.13, 1);
    // floor for very narrow columns
    expect(travelPerU(solveCamera(320, 568))).toBeCloseTo(22, 5);
  });
  it('short pages: the fort band (parapet to page bottom) is 14-17 % and the cannon clears the thumb circle', () => {
    const sol = solveCamera(375, 549);
    const band = 1 - projectSim(sol, 0, 0, -2.5).y / 549;
    expect(band).toBeLessThanOrEqual(0.17);
    expect(band).toBeGreaterThanOrEqual(0.14);
    // the mound front (1.6 u toward the camera) stays above the 70 px thumb circle at 88 % of the height
    expect(projectSim(sol, 0, 0, -1.6).y).toBeLessThan(0.88 * 549 - 35);
  });
  it('the FEVER ring (outer radius 1.6 u) at the clamp x = +-5.6 stays inside the column on every row', () => {
    for (const r of ROWS) {
      const sol = solveCamera(r.W, r.H, r.safeTop);
      expect(projectSim(sol, -RING_EDGE_X, 0, 0).x).toBeGreaterThanOrEqual(0);
      expect(projectSim(sol, RING_EDGE_X, 0, 0).x).toBeLessThanOrEqual(r.W);
    }
  });
  it('the cannon at both clamp extremes stays fully inside the column', () => {
    for (const r of ROWS) {
      const sol = solveCamera(r.W, r.H, r.safeTop);
      // cannon body is 1.6 u wide: check its outer edge at +-(5.6 + 0.8)
      expect(projectSim(sol, -6.4, 0, 0).x).toBeGreaterThan(0);
      expect(projectSim(sol, 6.4, 0, 0).x).toBeLessThan(r.W);
    }
  });
});
