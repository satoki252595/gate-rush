// P2f A4: the camera solver over real page sizes (portrait phones from 320x460 to 440x796): never the fallback, and
// every layout rule holds - the cart and its ring inside the page and above the reserved bottom band (the line pill,
// the gauge and the crew's parapet live there), the gate boards inside the page with text >= 16 px, the castle below
// the HUD. (evaluate() returns the total violation in px; 0 = every rule holds.) Under 520 px tall the bands shrink
// (HUD 44, bottom 76) and the plates' floor is 14 px.
import { describe, it, expect } from 'vitest';
import { solve, evaluate, TEXT_FRAC_EST, plateTextMin } from '../src/game3/render/layout';

const SIZES: [number, number][] = [
  [320, 460], [360, 560], [360, 604], [360, 640], [375, 549], [375, 628], [390, 664], [393, 659],
  [402, 714], [412, 732], [414, 715], [428, 746], [440, 796],
];

describe('the camera solver over real page sizes', () => {
  for (const [W, H] of SIZES) {
    it(`${W}x${H}: solved without the fallback, every rule holds`, () => {
      const s = solve(W, H, TEXT_FRAC_EST);
      expect(s.fallback).toBe(false);
      const ev = evaluate(s.pitch, s.fov, s.D, s.tz, W, H, TEXT_FRAC_EST);
      expect(ev.v).toBe(0);
      // (the gate plates' numerals: 16 px, 14 on a page under 520 px tall)
      expect(ev.textPx).toBeGreaterThanOrEqual(plateTextMin(H) - 0.45);
    });
  }
});
