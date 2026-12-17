// Persistence (grs3) and Daily (GDD 5.10 - 5.12) unit tests.
import { describe, expect, it } from 'vitest';
import {
  SAVE_KEY, createSaveStore, defaultSave, isDailyUnlocked, isStageUnlocked, recordStageResult, sanitizeSave,
  hasSeenHint, markHint, totalStars, bestStarBits, starBitsOf, type StorageLike,
} from '../src/game/storage';
import {
  addDays, copyText, dailyBestToday, dailyConfig, dailyStreak, dateKey, dateLabel, keyToDate, parseDateLabel,
  recordDaily, shareText,
} from '../src/game/daily';

class MapStorage implements StorageLike {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? (this.m.get(k) as string) : null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}
class BrokenStorage implements StorageLike {
  getItem(): string | null { throw new Error('SecurityError'); }
  setItem(): void { throw new Error('QuotaExceededError'); }
}

describe('storage: starBits (R2 stars)', () => {
  it('old saves without starBits load; a cleared stage has UNKNOWN bits (null: no next-star goal) until replayed (R2.1)', () => {
    const d = sanitizeSave({ v: 3, stars: [2, 0, 0, 0, 0] });
    expect(d.starBits).toBeUndefined();
    expect(bestStarBits(d, 1)).toBeNull();
    expect(bestStarBits(d, 2)).toBe(0);
    expect(d.stars).toEqual([2, 0, 0, 0, 0]); // stars never change
  });
  it('a live (pre-R2) save: replaying one stage keeps the others unknown and the stars never go down (R2.1)', () => {
    const d = sanitizeSave({ v: 3, stars: [3, 2, 1, 0, 0], bestTime: [50, 60, 70, null, null] });
    recordStageResult(d, 3, { win: true, stars: 1, time: 75, score: 1200, bits: 1 });
    const again = sanitizeSave(JSON.parse(JSON.stringify(d)));
    expect(again.stars).toEqual([3, 2, 1, 0, 0]);
    expect(bestStarBits(again, 2)).toBeNull(); // old 2 stars: other meanings, no goal shown
    expect(bestStarBits(again, 3)).toBe(1); // replayed in R2: clear only -> next goal ノーダメージ
    recordStageResult(again, 2, { win: true, stars: 1, time: 65, score: 900, bits: 1 });
    expect(again.stars[1]).toBe(2); // a 1-star replay never lowers the old 2 stars
    expect(bestStarBits(again, 2)).toBe(1); // but the stage now has known bits from that replay
  });
  it('sanitises: 5 ints 0..7, never contradicts the stars, garbage -> 0 (unknown)', () => {
    const d = sanitizeSave({ v: 3, stars: [3, 1, 0, 0, 0], starBits: [7, 99, 5, 'x', null, 7, 7] });
    expect(d.starBits).toEqual([7, 7, 0, 0, 0]);
    expect(sanitizeSave({ stars: [1, 0, 0, 0, 0], starBits: 'no' }).starBits).toBeUndefined();
    // a cleared stage whose bits lack bit0 is unknown (0); every R2 record stores bit0
    expect(sanitizeSave({ stars: [1, 1, 1, 1, 1], starBits: [-3, 2.4, 0, 1, 5] }).starBits).toEqual([0, 0, 0, 1, 5]);
  });
  it('starBitsOf maps sim starConds to bit0 clear / bit1 noDamage / bit2 inPar', () => {
    expect(starBitsOf({ clear: true, noDamage: false, inPar: true })).toBe(5);
    expect(starBitsOf({ clear: true, noDamage: true, inPar: true })).toBe(7);
    expect(starBitsOf(undefined)).toBe(0);
  });
  it('records the bits of the best run and survives a save round trip', () => {
    const be = new MapStorage();
    const st = createSaveStore(be);
    const d = st.load();
    recordStageResult(d, 3, { win: true, stars: 2, time: 70, score: 2500, bits: 3 });
    expect(d.starBits?.[2]).toBe(3);
    recordStageResult(d, 3, { win: true, stars: 1, time: 80, score: 1500, bits: 1 }); // worse run: bits stay
    expect(d.starBits?.[2]).toBe(3);
    recordStageResult(d, 3, { win: true, stars: 3, time: 60, score: 3500, bits: 7 });
    expect(d.starBits?.[2]).toBe(7);
    st.save(d);
    const again = createSaveStore(be).load();
    expect(again.starBits).toEqual([0, 0, 7, 0, 0]);
    expect(bestStarBits(again, 3)).toBe(7);
  });
});

describe('storage: grs3 schema', () => {
  it('defaults match the documented schema', () => {
    const d = defaultSave();
    expect(d).toEqual({
      v: 3, stars: [0, 0, 0, 0, 0], bestTime: [null, null, null, null, null], bestScore: [0, 0, 0, 0, 0], mute: false,
      seenHints: {}, hats: [false, false, false, false, false], hat: -1, dailyBest: null, dailyStreak: null, audioHintSeen: false,
    });
  });

  it('round-trips through a Storage backend under the key grs3', () => {
    const be = new MapStorage();
    const st = createSaveStore(be);
    const d = st.load();
    d.stars[0] = 3; d.bestTime[0] = 48.2; d.bestScore[0] = 5230; d.mute = true; d.hats[0] = true; d.hat = 0;
    d.seenHints.drag = true; d.audioHintSeen = true;
    expect(st.save(d)).toBe(true);
    expect(st.persistent).toBe(true);
    const raw = JSON.parse(be.getItem(SAVE_KEY) as string);
    expect(SAVE_KEY).toBe('grs3');
    expect(raw.v).toBe(3);
    const again = createSaveStore(be).load();
    expect(again).toEqual(sanitizeSave(d));
    expect(again.hat).toBe(0);
    expect(hasSeenHint(again, 'drag')).toBe(true);
  });

  it('never throws when storage is blocked and keeps progress in memory (private mode)', () => {
    const st = createSaveStore(new BrokenStorage());
    expect(() => st.load()).not.toThrow();
    const d = st.load();
    d.stars[1] = 2;
    expect(st.save(d)).toBe(false);
    expect(st.persistent).toBe(false);
    expect(st.load().stars[1]).toBe(2);
  });

  it('memory-only store (null backend) works for a session', () => {
    const st = createSaveStore(null);
    const after = st.update((d) => { d.mute = true; markHint(d, 'dig'); });
    expect(after.mute).toBe(true);
    expect(st.load().seenHints.dig).toBe(true);
    expect(st.persistent).toBe(false);
  });

  it('corrupt JSON and garbage fall back to defaults', () => {
    const be = new MapStorage();
    be.setItem(SAVE_KEY, '{not json');
    expect(createSaveStore(be).load()).toEqual(defaultSave());
    be.setItem(SAVE_KEY, '"a string"');
    expect(createSaveStore(be).load()).toEqual(defaultSave());
    be.setItem(SAVE_KEY, '[1,2,3]');
    expect(createSaveStore(be).load()).toEqual(defaultSave());
  });

  it('sanitises out-of-range and foreign values, migrates older versions', () => {
    const d = sanitizeSave({
      v: 2, stars: [5, -1, 2.6, 'x'], bestTime: [50, -3, 'fast', Infinity, 61], bestScore: [1e12, 3.7],
      mute: 'yes', seenHints: { drag: true, dig: 'true', ['x'.repeat(50)]: true }, hats: [1, true, 0, 'y'],
      hat: 3, dailyBest: { date: '2026-12-17', score: 4210.6, stars: 9 }, dailyStreak: { date: 'bad', count: 3 },
      audioHintSeen: true, extra: 'dropped',
    });
    expect(d.v).toBe(3);
    expect(d.stars).toEqual([3, 0, 3, 0, 0]);
    expect(d.bestTime).toEqual([50, null, null, null, 61]);
    expect(d.bestScore).toEqual([1e9, 4, 0, 0, 0]);
    expect(d.mute).toBe(false);
    expect(d.seenHints).toEqual({ drag: true });
    expect(d.hats).toEqual([true, true, false, false, false]);
    expect(d.hat).toBe(-1); // hat 3 is not unlocked
    expect(d.dailyBest).toEqual({ date: '2026-12-17', score: 4211, stars: 3 });
    expect(d.dailyStreak).toBeNull();
    expect(d.audioHintSeen).toBe(true);
    expect('extra' in d).toBe(false);
  });

  it('unlock rules: stage n+1 after clearing n, Daily after stage 1 (GDD 4)', () => {
    const d = defaultSave();
    expect(isStageUnlocked(d, 1)).toBe(true);
    expect(isStageUnlocked(d, 2)).toBe(false);
    expect(isDailyUnlocked(d)).toBe(false);
    d.stars[0] = 1;
    expect(isStageUnlocked(d, 2)).toBe(true);
    expect(isStageUnlocked(d, 3)).toBe(false);
    expect(isDailyUnlocked(d)).toBe(true);
  });

  it('recordStageResult keeps bests, unlocks the stage hat on 3 stars, ignores losses', () => {
    const d = defaultSave();
    expect(recordStageResult(d, 2, { win: false, stars: 0, time: 30, score: 0 })).toEqual({ newStars: false, newBestTime: false, newBestScore: false, hatUnlocked: -1 });
    let r = recordStageResult(d, 2, { win: true, stars: 2, time: 61.5, score: 3890 });
    expect(r).toEqual({ newStars: true, newBestTime: true, newBestScore: true, hatUnlocked: -1 });
    r = recordStageResult(d, 2, { win: true, stars: 3, time: 64, score: 3000 });
    expect(r).toEqual({ newStars: true, newBestTime: false, newBestScore: false, hatUnlocked: 1 });
    expect(d.stars[1]).toBe(3);
    expect(d.bestTime[1]).toBe(61.5);
    expect(d.bestScore[1]).toBe(3890);
    expect(d.hats[1]).toBe(true);
    r = recordStageResult(d, 2, { win: true, stars: 3, time: 55, score: 4100 });
    expect(r.hatUnlocked).toBe(-1); // only the first time
    expect(totalStars(d)).toBe(3);
  });
});

describe('daily (GDD 5.12)', () => {
  it('date keys and labels use the local calendar', () => {
    expect(dateKey(new Date(2026, 11, 17, 23, 59))).toBe(20261217);
    expect(dateLabel(20260105)).toBe('2026-01-05');
    expect(parseDateLabel('2026-01-05')).toBe(20260105);
    expect(parseDateLabel('nope')).toBeNull();
    expect(dateKey(keyToDate(20240229))).toBe(20240229);
  });

  it('addDays crosses month, year and leap-day boundaries', () => {
    expect(addDays(20240228, 1)).toBe(20240229);
    expect(addDays(20240229, 1)).toBe(20240301);
    expect(addDays(20230228, 1)).toBe(20230301);
    expect(addDays(20241231, 1)).toBe(20250101);
    expect(addDays(20250101, -1)).toBe(20241231);
  });

  it('stage = 1 + (YYYYMMDD mod 5), pick = [none, rapid, thick, frost][floor(YYYYMMDD/7) mod 4], seed = YYYYMMDD', () => {
    const c = dailyConfig(20261217);
    expect(c).toEqual({ key: 20261217, date: '2026-12-17', stage: 3, pick: 'frost', seed: 20261217 });
    const picks = [null, 'rapid', 'thick', 'frost'];
    let k = 20260101;
    const seenStages = new Set<number>(), seenPicks = new Set<unknown>();
    for (let i = 0; i < 60; i++, k = addDays(k, 1)) {
      const d = dailyConfig(k);
      expect(d.stage).toBe(1 + (k % 5));
      expect(d.pick).toBe(picks[Math.floor(k / 7) % 4]);
      expect(d.seed).toBe(k);
      seenStages.add(d.stage); seenPicks.add(d.pick);
    }
    expect(seenStages.size).toBe(5);
    expect(seenPicks.size).toBe(4);
    expect(dailyConfig(new Date(2026, 11, 17)).key).toBe(20261217);
  });

  it('one best per date, streak grows on consecutive days and resets after a gap', () => {
    const d = defaultSave();
    let r = recordDaily(d, 3000, 2, 20261215);
    expect(r).toEqual({ best: true, streak: 1 });
    r = recordDaily(d, 2500, 1, 20261215); // same day, lower score
    expect(r).toEqual({ best: false, streak: 1 });
    expect(d.dailyBest).toEqual({ date: '2026-12-15', score: 3000, stars: 2 });
    r = recordDaily(d, 1000, 1, 20261216); // next day: a new date always becomes the best of that date
    expect(r).toEqual({ best: true, streak: 2 });
    r = recordDaily(d, '2026-12-17', 4210, 2); // date-label overload
    expect(r).toEqual({ best: true, streak: 3 });
    expect(dailyStreak(d, 20261217)).toBe(3);
    expect(dailyStreak(d, 20261218)).toBe(3); // still alive the next day
    expect(dailyStreak(d, 20261219)).toBe(0); // broken
    expect(dailyBestToday(d, 20261217)).toEqual({ score: 4210, stars: 2 });
    expect(dailyBestToday(d, 20261218)).toBeNull();
    r = recordDaily(d, 500, 0, 20261220);
    expect(r.streak).toBe(1);
  });

  it('share line format', () => {
    expect(shareText({ date: '2026-12-17', stage: 3 }, 2, 4210)).toBe('ゆきのとりで 2026-12-17 ステージ3 ★★☆ 4210');
    expect(shareText({ date: '2026-01-02', stage: 5 }, 3, 12345.4)).toBe('ゆきのとりで 2026-01-02 ステージ5 ★★★ 12345');
    expect(shareText({ date: '2026-01-02', stage: 1 }, 0, 0)).toBe('ゆきのとりで 2026-01-02 ステージ1 ☆☆☆ 0');
  });

  it('copyText never throws without a DOM / clipboard', async () => {
    await expect(copyText('x')).resolves.toBe(false);
  });
});
