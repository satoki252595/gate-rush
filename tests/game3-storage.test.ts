// v3 saves: a NEW key (the live v2 save `grs3` is never touched), tolerant parsing, unlocks, best stars / times.
import { describe, it, expect } from 'vitest';
import { SAVE_KEY_V3, TELEMETRY_KEY_V3, SAVE_KEY_V2, defaultSave3, parseSave3, unlocked, recordResult, loadSave3, writeSave3, v2Mute, _resetMem } from '../src/game3/storage3';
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

describe('R1: the release and the saves that exist', () => {
  /** a fake localStorage in node, recording every write */
  function fakeWindow(init: Record<string, string>) {
    _resetMem(); // (writes of earlier tests without a window stayed in memory)
    const data: Record<string, string> = { ...init };
    const writes: string[] = [];
    const ls = { getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { writes.push(k); data[k] = v; }, removeItem: (k: string) => { writes.push('-' + k); delete data[k]; } };
    (globalThis as unknown as { window: unknown }).window = { localStorage: ls };
    return { data, writes };
  }
  it('the live save key is the v2 one and is never the v3 one', () => {
    expect(SAVE_KEY_V2).toBe(SAVE_KEY);
    expect(SAVE_KEY_V2).not.toBe(SAVE_KEY_V3);
  });
  it('first run: only the mute setting comes over from the live save; the live save is read, never written', () => {
    const live = JSON.stringify({ v: 3, stars: [3, 3, 2, 1, 0], mute: true });
    const w = fakeWindow({ [SAVE_KEY_V2]: live });
    const d = loadSave3();
    expect(d.mute).toBe(true);
    expect(d.stars).toEqual([0, 0, 0, 0, 0]); // the old stars are not carried over
    expect(w.data[SAVE_KEY_V2]).toBe(live);
    expect(w.writes.filter((k) => k.includes(SAVE_KEY_V2))).toEqual([]);
    delete (globalThis as { window?: unknown }).window;
  });
  it('a v3 save wins over the live mute; a broken live save is ignored', () => {
    fakeWindow({ [SAVE_KEY_V2]: JSON.stringify({ mute: true }), [SAVE_KEY_V3]: JSON.stringify({ v: 1, mute: false, stars: [1] }) });
    expect(loadSave3().mute).toBe(false);
    expect(v2Mute('{broken')).toBe(false);
    expect(v2Mute(null)).toBe(false);
    expect(v2Mute(JSON.stringify({ mute: 'yes' }))).toBe(false);
    delete (globalThis as { window?: unknown }).window;
  });
  it('saves written by the P2 test builds load as they are (same schema v1; the new counter starts at 0)', () => {
    const p2c = { v: 1, stars: [0, 0, 0, 0, 0], bestTime: [null, null, null, null, null], mute: false, seen: { aim: true, hornLine: true }, practice: 2 };
    const p2g = { ...p2c, stars: [3, 2, 1, 0, 0], bestTime: [55.2, 61, 70.4, null, null], seen: { ...p2c.seen, glow: true, swTip1: true, ghostRun: true } };
    for (const o of [p2c, p2g]) {
      const d = parseSave3(JSON.stringify(o));
      expect(d.stars).toEqual(o.stars);
      expect(d.bestTime).toEqual(o.bestTime);
      expect(d.practice).toBe(2);
      expect(d.seen).toEqual(o.seen);
      expect(d.answered).toBe(0);
    }
    expect(parseSave3(JSON.stringify({ ...p2g, answered: 7.6 })).answered).toBe(7);
    expect(parseSave3(JSON.stringify({ ...p2g, answered: -1 })).answered).toBe(0);
  });
});

describe('R1.1 B5: storage reads go straight to localStorage', () => {
  it('getItem works, setItem throws (a full or locked store): the saved game is read, a new write is kept in memory', () => {
    _resetMem();
    const saved = JSON.stringify({ v: 1, stars: [2, 1, 0, 0, 0], mute: false });
    let gets = 0, sets = 0;
    const ls = { getItem: (k: string) => { gets++; return k === SAVE_KEY_V3 ? saved : null; }, setItem: () => { sets++; throw new Error('QuotaExceededError'); }, removeItem: () => { throw new Error('no'); } };
    (globalThis as unknown as { window: unknown }).window = { localStorage: ls };
    const d = loadSave3();
    expect(d.stars).toEqual([2, 1, 0, 0, 0]); // read straight from the store (no probe write first)
    expect(sets).toBe(0);
    expect(gets).toBeGreaterThan(0);
    d.stars[2] = 3;
    writeSave3(d); // throws inside: kept in memory, no exception
    expect(sets).toBe(1);
    expect(loadSave3().stars).toEqual([2, 1, 3, 0, 0]); // this page sees its own write
    delete (globalThis as { window?: unknown }).window;
    _resetMem();
  });
  it('a store that works: no memory copy, every write goes to the store', () => {
    _resetMem();
    const data: Record<string, string> = {};
    const ls = { getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v; }, removeItem: (k: string) => { delete data[k]; } };
    (globalThis as unknown as { window: unknown }).window = { localStorage: ls };
    const d = loadSave3();
    d.stars[0] = 1;
    writeSave3(d);
    expect(JSON.parse(data[SAVE_KEY_V3]).stars[0]).toBe(1);
    expect(Object.keys(data)).toEqual([SAVE_KEY_V3]); // (no probe key written)
    delete (globalThis as { window?: unknown }).window;
  });
  it('no storage at all (reading throws): the defaults, and play goes on', () => {
    _resetMem();
    (globalThis as unknown as { window: unknown }).window = { get localStorage() { throw new Error('SecurityError'); } };
    expect(loadSave3()).toEqual(defaultSave3());
    expect(() => writeSave3(defaultSave3())).not.toThrow();
    delete (globalThis as { window?: unknown }).window;
    _resetMem();
  });
});
