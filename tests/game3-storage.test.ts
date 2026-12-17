// v3 saves: a NEW key (the live v2 save `grs3` is never touched), tolerant parsing, unlocks, best stars / times.
import { describe, it, expect } from 'vitest';
import { SAVE_KEY_V3, TELEMETRY_KEY_V3, defaultSave3, parseSave3, unlocked, recordResult } from '../src/game3/storage3';
import { SAVE_KEY } from '../src/game/storage';

describe('v3 saves', () => {
  it('uses its own keys, never the live one', () => {
    expect(SAVE_KEY_V3).not.toBe(SAVE_KEY);
    expect(TELEMETRY_KEY_V3).not.toBe(SAVE_KEY);
    expect(SAVE_KEY_V3).not.toBe(TELEMETRY_KEY_V3);
  });
  it('parses defensively: garbage, wrong version and out-of-range values fall back to defaults', () => {
    expect(parseSave3(null)).toEqual(defaultSave3());
    expect(parseSave3('{oops')).toEqual(defaultSave3());
    expect(parseSave3(JSON.stringify({ v: 3, stars: [3, 3, 3] }))).toEqual(defaultSave3());
    const d = parseSave3(JSON.stringify({ v: 1, stars: [2, 9, -1, 'x'], bestTime: [61.5, -3, 1e9], mute: true, seen: { aim: true, x: 'no' } }));
    expect(d.stars).toEqual([2, 0, 0, 0, 0]);
    expect(d.bestTime).toEqual([61.5, null, null, null, null]);
    expect(d.mute).toBe(true);
    expect(d.seen).toEqual({ aim: true });
  });
  it('stage 1 is open; a stage opens when the one before it is cleared', () => {
    const d = defaultSave3();
    expect(unlocked(d, 1)).toBe(true);
    expect(unlocked(d, 2)).toBe(false);
    d.stars[0] = 1;
    expect(unlocked(d, 2)).toBe(true);
    expect(unlocked(d, 3)).toBe(false);
  });
  it('the practice stage (id 0) keeps its own record and never touches stage 1', () => {
    let d = defaultSave3();
    expect(d.practice).toBe(0);
    d = recordResult(d, 0, false, 0, 40);
    expect(d.practice).toBe(0);
    d = recordResult(d, 0, true, 2, 60);
    expect(d.practice).toBe(2);
    expect(d.stars[0]).toBe(0);
    expect(recordResult(defaultSave3(), 0, true, 3, 50).practice).toBe(2); // no gold-rush star on the practice
    expect(parseSave3(JSON.stringify({ v: 1, practice: 2 })).practice).toBe(2);
    expect(parseSave3(JSON.stringify({ v: 1, practice: 'x' })).practice).toBe(0);
  });
  it('keeps the best stars and the best clear time; a loss changes nothing', () => {
    let d = defaultSave3();
    d = recordResult(d, 1, true, 2, 70);
    d = recordResult(d, 1, true, 1, 60);
    d = recordResult(d, 1, false, 0, 30);
    expect(d.stars[0]).toBe(2);
    expect(d.bestTime[0]).toBe(60);
    d = recordResult(d, 2, false, 0, 40);
    expect(d.stars[1]).toBe(0);
    expect(d.bestTime[1]).toBeNull();
  });
});
