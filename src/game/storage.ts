// Persistence (ARCHITECTURE.md "Persistence", GDD 5.10 / 5.11 / 5.12).
// localStorage key `grs3`, versioned, every access wrapped in try/catch, in-memory fallback when storage is
// unavailable (private mode, quota, disabled cookies). Never stores secrets or personal data.

export const SAVE_KEY = 'grs3';
export const SAVE_VERSION = 3;
const STAGES = 5;

export interface SaveData {
  v: 3;
  /** best stars per stage (index 0 = stage 1), 0..3 */
  stars: number[];
  /** best clear time per stage in seconds, null = never cleared */
  bestTime: (number | null)[];
  /** best score per stage, 0 = none */
  bestScore: number[];
  /** sound muted by the player (speaker button) */
  mute: boolean;
  /** one-time onboarding hints already shown (GDD 7), keyed by hint id */
  seenHints: Record<string, boolean>;
  /** condition bits of the best run per stage (R2 stars): bit0 clear, bit1 no damage, bit2 within par; absent in old saves */
  starBits?: number[];
  /** hats unlocked (index i = 3-star clear of stage i+1) */
  hats: boolean[];
  /** selected hat, -1 = none, 0..4 */
  hat: number;
  /** best Daily result of `date` (YYYY-MM-DD); stars added so the share line can be rebuilt */
  dailyBest: { date: string; score: number; stars?: number } | null;
  /** consecutive days with a finished Daily run; `date` = last day counted (YYYY-MM-DD) */
  dailyStreak: { date: string; count: number } | null;
  /** the first-launch sound line (GDD 14.5) has been shown */
  audioHintSeen: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export function defaultSave(): SaveData {
  return {
    v: 3,
    stars: [0, 0, 0, 0, 0],
    bestTime: [null, null, null, null, null],
    bestScore: [0, 0, 0, 0, 0],
    mute: false,
    seenHints: {},
    hats: [false, false, false, false, false],
    hat: -1,
    dailyBest: null,
    dailyStreak: null,
    audioHintSeen: false,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, dflt: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Coerce anything (old versions, hand-edited JSON, garbage) into a valid SaveData. Never throws. */
export function sanitizeSave(raw: unknown): SaveData {
  const d = defaultSave();
  if (!isObj(raw)) return d;
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  for (let i = 0; i < STAGES; i++) {
    d.stars[i] = Math.round(num(arr(raw.stars)[i], 0, 3, 0));
    const t = arr(raw.bestTime)[i];
    d.bestTime[i] = typeof t === 'number' && Number.isFinite(t) && t > 0 ? t : null;
    d.bestScore[i] = Math.round(num(arr(raw.bestScore)[i], 0, 1e9, 0));
    const hv = arr(raw.hats)[i];
    d.hats[i] = hv === true || hv === 1;
  }
  if (Array.isArray(raw.starBits)) {
    const sb = raw.starBits;
    d.starBits = [0, 1, 2, 3, 4].map((i) => Math.round(num(sb[i], 0, 7, 0)));
    // bits never contradict the stars: a stage with no star has no bits. R2.1: a cleared stage WITHOUT bit0 keeps 0 =
    // "unknown" (stars from an old save, or garbage): every run recorded since R2 stores bit0, so only those lack it
    for (let i = 0; i < STAGES; i++) d.starBits[i] = d.stars[i] > 0 && d.starBits[i] & 1 ? d.starBits[i] : 0;
  }
  d.mute = raw.mute === true;
  if (isObj(raw.seenHints)) {
    for (const [k, v] of Object.entries(raw.seenHints)) if (v === true && k.length <= 40) d.seenHints[k] = true;
  }
  const hat = Math.round(num(raw.hat, -1, 4, -1));
  d.hat = hat >= 0 && d.hats[hat] ? hat : -1;
  if (isObj(raw.dailyBest) && isDate(raw.dailyBest.date)) {
    const b: SaveData['dailyBest'] = { date: raw.dailyBest.date, score: Math.round(num(raw.dailyBest.score, 0, 1e9, 0)) };
    if (typeof raw.dailyBest.stars === 'number') b.stars = Math.round(num(raw.dailyBest.stars, 0, 3, 0));
    d.dailyBest = b;
  }
  if (isObj(raw.dailyStreak) && isDate(raw.dailyStreak.date)) {
    d.dailyStreak = { date: raw.dailyStreak.date, count: Math.round(num(raw.dailyStreak.count, 0, 100000, 0)) };
  }
  d.audioHintSeen = raw.audioHintSeen === true;
  return d;
}

export interface SaveStore {
  /** read + sanitise (never throws); a fresh copy every call */
  load(): SaveData;
  /** write (never throws); returns true when it reached persistent storage, false when kept in memory only */
  save(d: SaveData): boolean;
  /** load, mutate, save; returns the saved data */
  update(fn: (d: SaveData) => void): SaveData;
  /** wipe progress (dev / settings) */
  reset(): SaveData;
  /** false after any storage failure (private mode etc.): progress lives in memory for this session */
  readonly persistent: boolean;
}

/** Create a store over any Storage-like backend; `null` = memory only. */
export function createSaveStore(backend: StorageLike | null): SaveStore {
  let mem: string | null = null;
  let persistent = backend !== null;
  const read = (): string | null => {
    if (backend) {
      try {
        const s = backend.getItem(SAVE_KEY);
        if (s !== null) return s;
      } catch {
        persistent = false;
      }
    }
    return mem;
  };
  const store: SaveStore = {
    load() {
      const s = read();
      if (s == null) return defaultSave();
      try {
        return sanitizeSave(JSON.parse(s));
      } catch {
        return defaultSave();
      }
    },
    save(d) {
      let s: string;
      try {
        s = JSON.stringify(sanitizeSave(d));
      } catch {
        return false;
      }
      mem = s;
      if (!backend) return false;
      try {
        backend.setItem(SAVE_KEY, s);
        persistent = true;
        return true;
      } catch {
        persistent = false;
        return false;
      }
    },
    update(fn) {
      const d = store.load();
      fn(d);
      store.save(d);
      return sanitizeSave(d);
    },
    reset() {
      const d = defaultSave();
      store.save(d);
      return d;
    },
    get persistent() {
      return persistent;
    },
  };
  return store;
}

function browserStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null; // SecurityError when storage is blocked
  }
}

let defaultStore: SaveStore | null = null;
/** The app-wide store over window.localStorage (memory fallback). */
export function saveStore(): SaveStore {
  if (!defaultStore) defaultStore = createSaveStore(browserStorage());
  return defaultStore;
}
export const loadSave = (): SaveData => saveStore().load();
export const writeSave = (d: SaveData): boolean => saveStore().save(d);
export const updateSave = (fn: (d: SaveData) => void): SaveData => saveStore().update(fn);
/** short aliases (`import * as store from './storage'; store.load(); store.update(d => ...)`) */
export const load = loadSave;
export const save = writeSave;
export const update = updateSave;

// ---- rules on top of the schema --------------------------------------------------------------------------

/** GDD 4: stage n+1 unlocks after clearing n. */
export function isStageUnlocked(d: SaveData, stageId: number): boolean {
  if (stageId <= 1) return true;
  return (d.stars[stageId - 2] ?? 0) > 0;
}
/** GDD 4: the Daily unlocks after stage 1. */
export function isDailyUnlocked(d: SaveData): boolean {
  return (d.stars[0] ?? 0) > 0;
}

export interface StageRecordResult {
  newStars: boolean; newBestTime: boolean; newBestScore: boolean;
  /** hat index unlocked by this result (3 stars, first time), or -1 */
  hatUnlocked: number;
}

export const STAR_CLEAR = 1, STAR_NODAMAGE = 2, STAR_INPAR = 4;
/** condition bits of a finished run (sim result `starConds`) */
export function starBitsOf(c: { clear?: boolean; noDamage?: boolean; inPar?: boolean } | null | undefined): number {
  return c ? (c.clear ? STAR_CLEAR : 0) | (c.noDamage ? STAR_NODAMAGE : 0) | (c.inPar ? STAR_INPAR : 0) : 0;
}
/** condition bits of a stage's best run; null = unknown: the stage's stars come from a save made before R2 (other
 *  star meanings, no bits), so no "next star" goal can be named until the stage is replayed (R2.1). Stars stay as they are. */
export const bestStarBits = (d: SaveData, stageId: number): number | null => {
  if ((d.stars[stageId - 1] ?? 0) <= 0) return 0;
  const b = d.starBits?.[stageId - 1] ?? 0;
  return b & STAR_CLEAR ? b : null;
};

/** Fold a finished stage run into the save (mutates `d`). Losses change nothing. */
export function recordStageResult(
  d: SaveData, stageId: number, r: { win: boolean; stars: number; time: number; score: number; bits?: number },
): StageRecordResult {
  const out: StageRecordResult = { newStars: false, newBestTime: false, newBestScore: false, hatUnlocked: -1 };
  const i = stageId - 1;
  if (!r.win || i < 0 || i >= STAGES) return out;
  const stars = Math.max(1, Math.min(3, Math.round(r.stars)));
  if (stars > d.stars[i]) { d.stars[i] = stars; out.newStars = true; }
  // the stored bits belong to the best run: replaced when the run earned more stars, or when none are stored yet
  if (r.bits !== undefined) {
    const sb = d.starBits ?? (d.starBits = [0, 0, 0, 0, 0]);
    const nb = Math.round(r.bits) & 7;
    if (out.newStars || sb[i] === 0) sb[i] = nb | STAR_CLEAR;
  }
  const bt = d.bestTime[i];
  if (Number.isFinite(r.time) && r.time > 0 && (bt == null || r.time < bt)) { d.bestTime[i] = r.time; out.newBestTime = true; }
  if (r.score > d.bestScore[i]) { d.bestScore[i] = Math.round(r.score); out.newBestScore = true; }
  if (stars === 3 && !d.hats[i]) { d.hats[i] = true; out.hatUnlocked = i; }
  return out;
}

export const hasSeenHint = (d: SaveData, id: string): boolean => d.seenHints[id] === true;
export function markHint(d: SaveData, id: string): void { d.seenHints[id] = true; }
export const totalStars = (d: SaveData): number => d.stars.reduce((a, b) => a + b, 0);
