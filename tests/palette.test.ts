// GDD 16 item 15: blue (mine), red (horde) and gold (jackpot / knights) must be clearly separated:
// hue distance > 40 degrees between every pair, on every stage (stage 5 uses a hotter red).
import { describe, expect, it } from 'vitest';
import { PAL, LOOKS } from '../src/render/palette';

function hue(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d === 0) return 0;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
const dist = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

describe('team colour separation (GDD 13.1 / 16-15)', () => {
  for (const id of [1, 2, 3, 4, 5] as const) {
    it(`stage ${id}: blue / red / gold hue distances > 40 deg`, () => {
      const blue = hue(PAL.blue), red = hue(LOOKS[id].red), gold = hue(PAL.gold);
      expect(dist(blue, red)).toBeGreaterThan(40);
      expect(dist(blue, gold)).toBeGreaterThan(40);
      expect(dist(red, gold)).toBeGreaterThan(40);
    });
  }
});
