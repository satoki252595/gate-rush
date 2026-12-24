// v3 saves: a NEW key (the live v2 save `grs3` is never touched), tolerant parsing, unlocks, best stars / times.
import { describe, it, expect } from 'vitest';
import { SAVE_KEY_V3, TELEMETRY_KEY_V3, SAVE_KEY_V2, defaultSave3, parseSave3, unlocked, recordResult, loadSave3, writeSave3, v2Mute, popsOf, _resetMem } from '../src/game3/storage3';
import { readFileSync } from 'node:fs';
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

describe('U1: the saves on live phones (build 2037494cd37b) keep working', () => {
  // the fixture is what the live build itself wrote to localStorage (tests/sw/capture-save.mjs on the live build: the
  // practice and stage 1 won by its scripted player, the speaker muted through the real button)
  const fx = JSON.parse(readFileSync(new URL('./fixtures/save-2037494cd37b.json', import.meta.url), 'utf8')) as Record<string, string>;
  const raw = fx['gr-v3-save'];
  const live = JSON.parse(raw) as Record<string, unknown>;
  function fakeWindow(init: Record<string, string>) {
    _resetMem();
    const data: Record<string, string> = { ...init };
    const ls = { getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => { data[k] = v; }, removeItem: (k: string) => { delete data[k]; } };
    (globalThis as unknown as { window: unknown }).window = { localStorage: ls };
    return data;
  }
  it('the fixture is a save of the live build', () => {
    expect(fx.build).toBe('2037494cd37b');
    expect(live.v).toBe(1);
    expect('pops' in live).toBe(false); // (the live build has no FEVER count)
  });
  it('loads with nothing lost: stars, times, the practice, mute, every seen tip, the answered squads', () => {
    const data = fakeWindow({ [SAVE_KEY_V3]: raw, [TELEMETRY_KEY_V3]: fx['gr-v3-telemetry'] });
    const d = loadSave3();
    expect(d.v).toBe(1);
    expect(d.stars).toEqual(live.stars);
    expect(d.bestTime).toEqual(live.bestTime);
    expect(d.mute).toBe(true);
    expect(d.practice).toBe(live.practice);
    expect(d.answered).toBe(live.answered);
    expect(d.seen).toEqual(live.seen);
    // a player who fired FEVER (the practice's FEVER lesson is in the save) counts at least one pop
    expect(d.pops).toBeGreaterThanOrEqual(1);
    expect(unlocked(d, 2)).toBe(true); // stage 2 stays open
    expect(data[SAVE_KEY_V3]).toBe(raw); // loading writes nothing
    delete (globalThis as { window?: unknown }).window;
  });
  it('written back by this build, it keeps every field the live build reads (a rollback loads it as it is)', () => {
    fakeWindow({ [SAVE_KEY_V3]: raw });
    const d = loadSave3();
    d.stars[1] = 2; // (a stage 2 win in this build)
    writeSave3(d);
    const back = JSON.parse((globalThis as unknown as { window: { localStorage: { getItem(k: string): string } } }).window.localStorage.getItem(SAVE_KEY_V3)) as Record<string, unknown>;
    expect(back.v).toBe(1);
    for (const k of Object.keys(live)) expect(typeof back[k], k).toBe(typeof live[k]);
    // the live build's parser is this one without `pops`: what it reads back is the same save
    const again = parseSave3(JSON.stringify({ ...back, pops: undefined }));
    expect({ ...again, pops: 0 }).toEqual({ ...d, pops: 0 });
    delete (globalThis as { window?: unknown }).window;
    _resetMem();
  });
  it('the FEVER count of an old save comes from what it holds: the kept runs\' pops, at least one after a FEVER lesson', () => {
    expect(popsOf({})).toBe(0);
    expect(popsOf({ l_fever: true })).toBe(1);
    expect(popsOf({ fever: true }, 7)).toBe(7);
    expect(popsOf({}, 250)).toBe(99);
    const tele = JSON.stringify([{ pops: [{ t: 20, aim: 2, blasted: 1 }, { t: 41, aim: 0, blasted: -1 }] }, { pops: [{ t: 33, aim: 2, blasted: 2 }] }, { pops: [] }]);
    fakeWindow({ [SAVE_KEY_V3]: raw, [TELEMETRY_KEY_V3]: tele });
    expect(loadSave3().pops).toBe(3);
    // a save that has the field keeps it as it is
    fakeWindow({ [SAVE_KEY_V3]: JSON.stringify({ ...live, pops: 1 }), [TELEMETRY_KEY_V3]: tele });
    expect(loadSave3().pops).toBe(1);
    expect(parseSave3(JSON.stringify({ ...live, pops: 'x' })).pops).toBe(1); // (a broken field: derived again)
    delete (globalThis as { window?: unknown }).window;
    _resetMem();
  });
});
