// Daily challenge (GDD 5.12): a date-selected configuration of the proven sim.
//   stage = 1 + (YYYYMMDD mod 5); forced pick = [none, rapid, thick, frost][floor(YYYYMMDD / 7) mod 4];
//   seed = YYYYMMDD (affects only spawn jitter). One best score per date, a streak, a share line.
// Dates are the player's LOCAL calendar day.
import type { SaveData } from './storage';

export type DailyPick = 'rapid' | 'thick' | 'frost';
export const DAILY_PICKS: readonly (DailyPick | null)[] = [null, 'rapid', 'thick', 'frost'];

export interface DailyConfig {
  /** YYYYMMDD as a number, e.g. 20261217 */
  key: number;
  /** "YYYY-MM-DD" */
  date: string;
  stage: 1 | 2 | 3 | 4 | 5;
  pick: DailyPick | null;
  /** sim seed (= key) */
  seed: number;
}

export function dateKey(d: Date = new Date()): number {
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}
export function keyToDate(key: number): Date {
  return new Date(Math.floor(key / 10000), (Math.floor(key / 100) % 100) - 1, key % 100);
}
export function dateLabel(key: number): string {
  const y = Math.floor(key / 10000), m = Math.floor(key / 100) % 100, d = key % 100;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
export function parseDateLabel(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]) : null;
}
/** Calendar arithmetic on keys (handles month / year ends and leap years). */
export function addDays(key: number, n: number): number {
  const d = keyToDate(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

export function dailyConfig(d: Date | number = new Date()): DailyConfig {
  const key = typeof d === 'number' ? d : dateKey(d);
  return {
    key,
    date: dateLabel(key),
    stage: (1 + (key % 5)) as DailyConfig['stage'],
    pick: DAILY_PICKS[Math.floor(key / 7) % 4],
    seed: key,
  };
}

/** Current streak shown on the title: alive if the last counted day is today or yesterday, else 0. */
export function dailyStreak(save: SaveData, today: number = dateKey()): number {
  const s = save.dailyStreak;
  if (!s) return 0;
  const k = parseDateLabel(s.date);
  if (k === today || k === addDays(today, -1)) return s.count;
  return 0;
}

/** Today's best Daily result, or null when today's Daily has not been finished. */
export function dailyBestToday(save: SaveData, today: number = dateKey()): { score: number; stars: number } | null {
  const b = save.dailyBest;
  if (!b || b.date !== dateLabel(today)) return null;
  return { score: b.score, stars: b.stars ?? 0 };
}

/**
 * Fold a finished Daily run (win or loss) into the save (mutates `save`). The first finished run of a day
 * extends the streak when the previous counted day was yesterday, otherwise restarts it at 1.
 */
export function recordDaily(save: SaveData, score: number, stars?: number, today?: number): { best: boolean; streak: number };
/** Same, with the run's date label first ("YYYY-MM-DD", e.g. DailyConfig.date). */
export function recordDaily(save: SaveData, date: string, score: number, stars?: number): { best: boolean; streak: number };
export function recordDaily(
  save: SaveData, a: number | string, a2?: number, a3?: number,
): { best: boolean; streak: number } {
  let score: number, stars: number, today: number;
  if (typeof a === 'string') {
    score = a2 ?? 0; stars = a3 ?? 0; today = parseDateLabel(a) ?? dateKey();
  } else {
    score = a; stars = a2 ?? 0; today = a3 ?? dateKey();
  }
  const label = dateLabel(today);
  let best = false;
  const b = save.dailyBest;
  const sc = Math.max(0, Math.round(score));
  if (!b || b.date !== label || sc > b.score) {
    save.dailyBest = { date: label, score: sc, stars: Math.max(0, Math.min(3, Math.round(stars))) };
    best = true;
  } else if (sc === b.score && (b.stars ?? 0) < stars) {
    b.stars = Math.round(stars);
  }
  const s = save.dailyStreak;
  const last = s ? parseDateLabel(s.date) : null;
  if (!s || last == null) save.dailyStreak = { date: label, count: 1 };
  else if (last === today) { /* already counted today */ }
  else if (last === addDays(today, -1)) save.dailyStreak = { date: label, count: s.count + 1 };
  else save.dailyStreak = { date: label, count: 1 };
  return { best, streak: save.dailyStreak!.count };
}

// ---- short aliases ----------------------------------------------------------------------------------------
/** today's Daily configuration */
export const todayConfig = (): DailyConfig => dailyConfig(new Date());
/** streak shown today (0 when broken) */
export const streakToday = (save: SaveData): number => dailyStreak(save, dateKey());
/** today's best Daily score, or null */
export const bestToday = (save: SaveData): number | null => dailyBestToday(save, dateKey())?.score ?? null;
/** copy the share line for a Daily run to the clipboard (call synchronously from the tap handler) */
export function share(date: string, stage: number, stars: number, score: number): Promise<boolean> {
  return copyText(shareText({ date, stage: Math.min(5, Math.max(1, Math.round(stage))) as DailyConfig['stage'] }, stars, score));
}

/** "ゆきのとりで YYYY-MM-DD ステージN ★★☆ SCORE" */
export function shareText(cfg: Pick<DailyConfig, 'date' | 'stage'>, stars: number, score: number): string {
  const s = Math.max(0, Math.min(3, Math.round(stars)));
  return `ゆきのとりで ${cfg.date} ステージ${cfg.stage} ${'★'.repeat(s)}${'☆'.repeat(3 - s)} ${Math.max(0, Math.round(score))}`;
}

/**
 * Copy text to the clipboard. Call it synchronously from a tap handler: the legacy execCommand path runs
 * first inside the gesture, the async Clipboard API is the second chance. Resolves true when either worked.
 */
export function copyText(text: string): Promise<boolean> {
  let legacy = false;
  try {
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;font-size:16px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      legacy = document.execCommand('copy');
      ta.remove();
    }
  } catch {
    legacy = false;
  }
  if (legacy) return Promise.resolve(true);
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    }
  } catch {
    /* fall through */
  }
  return Promise.resolve(false);
}
