// GDD 3.2 camera fixture: the solver must reproduce the published table within +-0.5 px/u and +-1 % of height.
import { describe, expect, it } from 'vitest';
import { projectSim, solveCamera, travelPerU } from '../src/render/camera';

const ROWS: { W: number; H: number; safeTop: number; D: number; zt: number; px: number[]; y: number[] }[] = [
  { W: 375, H: 549, safeTop: 0, D: 35.5, zt: 4.6, px: [26.8, 25.9, 25.1, 23.3], y: [70, 64, 58, 52, 43, 23] },
  { W: 375, H: 667, safeTop: 0, D: 43.25, zt: 6.15, px: [26.9, 26.1, 25.4, 23.9], y: [72, 67, 62, 57, 49, 33] },
  { W: 402, H: 714, safeTop: 0, D: 42.75, zt: 5.15, px: [28.8, 28.0, 27.3, 25.6], y: [69, 63, 59, 53, 46, 29] },
  { W: 402, H: 714, safeTop: 59, D: 42.75, zt: 5.15, px: [28.8, 28.0, 27.3, 25.6], y: [69, 63, 59, 53, 46, 29] },
  { W: 430, H: 932, safeTop: 0, D: 52.5, zt: 7.3, px: [30.9, 30.2, 29.5, 28.0], y: [72, 67, 64, 59, 53, 39] },
  { W: 480, H: 720, safeTop: 0, D: 36.5, zt: 5.05, px: [34.3, 33.2, 32.2, 29.9], y: [72, 65, 60, 53, 45, 26] },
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
      expect(cannonTop).toBeGreaterThanOrEqual(0.68);
      expect(cannonTop).toBeLessThanOrEqual(0.74);
      const L = projectSim(sol, -6.6, 0, -1.8), R = projectSim(sol, 6.6, 0, -1.8);
      expect(L.x).toBeGreaterThanOrEqual(0.02 * r.W - 1e-6);
      expect(R.x).toBeLessThanOrEqual(0.98 * r.W + 1e-6);
    });
  }
  it('finger travel table (GDD 3.3)', () => {
    expect(travelPerU(solveCamera(375, 549))).toBeCloseTo(33.5, 0);
    expect(travelPerU(solveCamera(402, 714))).toBeCloseTo(36, 0);
    expect(travelPerU(solveCamera(430, 932))).toBeCloseTo(38.6, 0);
    expect(travelPerU(solveCamera(480, 720))).toBeCloseTo(42.9, 0);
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
