// v3 saves (the live pattern of src/game/storage.ts: one versioned JSON key, every access in try/catch, an in-memory
// fallback when storage is unavailable). NEW key so the live v2 save (`grs3`) is never read or written.
// Telemetry of the last runs is kept under its own key (capped), never anything personal.

export const SAVE_KEY_V3 = 'gr-v3-save';
export const TELEMETRY_KEY_V3 = 'gr-v3-telemetry';
const STAGES = 5;

export interface Save3 {
  v: 1;
  /** best stars per stage (index 0 = stage 1) */
  stars: number[];
  /** best clear time per stage (s), null = never cleared */
  bestTime: (number | null)[];
  mute: boolean;
  /** one-time hints already shown */
  seen: Record<string, boolean>;
  /** P2c: best stars on the practice stage (id 0, out of 2: clear + gates, no gold-rush star); 0 = never cleared (the
   *  title then goes straight into it) */
  practice: number;
  /** R1: squads the player has answered with the stream (in any stage, capped): the squad pointer stays until three */
  answered: number;
  /** U1: FEVER pops in total (any stage, the practice too; capped at 99): the real stages show the FEVER step (the hand,
   *  the big arrow on the bar, the line) at a full meter until FEVER_STEP_UNTIL. A save written before U1 (build
   *  2037494cd37b) has no such field: it is derived (popsOf) - never reset, never lower than what the player did. */
  pops: number;
}

export function defaultSave3(): Save3 {
  return { v: 1, stars: new Array(STAGES).fill(0), bestTime: new Array(STAGES).fill(null), mute: false, seen: {}, practice: 0, answered: 0, pops: 0 };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** U1: the FEVER pops of a save written before U1 (no `pops` field), from what it does hold: a player who fired FEVER
 *  while the practice's FEVER line was up (seen.l_fever) or on a real stage (seen.fever) has popped at least once, and
 *  `telemetryPops` (the pops of the runs kept under TELEMETRY_KEY_V3, the last 40) counts the rest */
export function popsOf(seen: Record<string, boolean>, telemetryPops = 0): number {
  return Math.min(99, Math.max(seen.fever || seen.l_fever ? 1 : 0, Math.floor(telemetryPops) || 0));
}

/** `telemetryPops`: only for a save without a `pops` field (written before U1), see popsOf */
export function parseSave3(raw: string | null, telemetryPops = 0): Save3 {
  const d = defaultSave3();
  if (!raw) return d;
  try {
    const o = JSON.parse(raw) as unknown;
    if (!isObj(o) || o.v !== 1) return d;
    if (Array.isArray(o.stars)) for (let i = 0; i < STAGES; i++) { const s = o.stars[i]; d.stars[i] = typeof s === 'number' && s >= 0 && s <= 3 ? Math.floor(s) : 0; }
    if (Array.isArray(o.bestTime)) for (let i = 0; i < STAGES; i++) { const t = o.bestTime[i]; d.bestTime[i] = typeof t === 'number' && t > 0 && t < 1e4 ? t : null; }
    d.mute = o.mute === true;
    d.practice = typeof o.practice === 'number' && o.practice >= 0 && o.practice <= 3 ? Math.floor(o.practice) : 0;
    d.answered = typeof o.answered === 'number' && o.answered >= 0 ? Math.min(99, Math.floor(o.answered)) : 0;
    if (isObj(o.seen)) for (const [k, v] of Object.entries(o.seen)) if (v === true && k.length < 40) d.seen[k] = true;
    d.pops = typeof o.pops === 'number' && o.pops >= 0 ? Math.min(99, Math.floor(o.pops)) : popsOf(d.seen, telemetryPops);
  } catch { /* corrupt save: defaults */ }
  return d;
}

/** (R1.1 B5) reads go straight to localStorage (no test write on every call); only a write that throws (quota, a
 *  private mode, storage switched off) keeps its value in memory, for the rest of this page's life - and a read of that
 *  key sees the kept value. A page that cannot read storage at all reads nothing (the defaults). */
let mem: Record<string, string> = {};
function readKey(k: string): string | null {
  if (k in mem) return mem[k];
  try { return window.localStorage.getItem(k); } catch { return null; }
}
function writeKey(k: string, v: string): void {
  try { window.localStorage.setItem(k, v); delete mem[k]; } catch { mem[k] = v; }
}

/** the live v2 game's save (src/game/storage.ts). R1: never written or deleted by v3; read once, for the mute setting. */
export const SAVE_KEY_V2 = 'grs3';

/** R1: the mute setting of the live v2 save, carried over on the very first v3 run (no v3 save yet); false otherwise */
export function v2Mute(raw: string | null): boolean {
  if (!raw) return false;
  try { const o = JSON.parse(raw) as unknown; return isObj(o) && o.mute === true; } catch { return false; }
}

export function loadSave3(): Save3 {
  try {
    const raw = readKey(SAVE_KEY_V3);
    if (raw) return parseSave3(raw, telemetryPops());
    // first run of the new game: only the player's mute choice comes over from the live game (its stars do not)
    const d = defaultSave3();
    d.mute = v2Mute(readKey(SAVE_KEY_V2));
    return d;
  } catch { return defaultSave3(); }
}
export function writeSave3(d: Save3): void {
  try { writeKey(SAVE_KEY_V3, JSON.stringify(d)); } catch { /* (JSON) keep playing */ }
}
/** a stage is open when the one before it has been cleared (stage 1 always) */
export function unlocked(d: Save3, stageId: number): boolean { return stageId <= 1 || d.stars[stageId - 2] > 0; }

/** record a finished attempt; returns the updated save */
export function recordResult(d: Save3, stageId: number, win: boolean, stars: number, time: number): Save3 {
  if (stageId === 0) { // the practice stage keeps its own record (it never unlocks or counts as a stage)
    if (win) d.practice = Math.max(d.practice, Math.max(1, Math.min(2, stars)));
    writeSave3(d);
    return d;
  }
  const i = stageId - 1;
  if (win) {
    d.stars[i] = Math.max(d.stars[i], stars);
    d.bestTime[i] = d.bestTime[i] == null ? time : Math.min(d.bestTime[i] as number, time);
  }
  writeSave3(d);
  return d;
}

export interface RunTelemetry {
  stage: number; seed: number; at: string;
  result: 'win' | 'loss' | 'quit'; reason: string | null; duration: number; stars: number; margin: number;
  goldShare: number;
  /** seconds the stream was fired into a wall band (plinks) */
  wallBandS: number;
  /** seconds the stream was fired into a corridor whose ring was full (bounces) */
  fullQueueS: number;
  corridorSwitches: number;
  /** per horn: corridor, time, seconds to the first body fired into that corridor (null = never answered) */
  horns: { c: number; t: number; answerS: number | null }[];
  pops: { t: number; aim: number; blasted: number }[];
  sorties: number; seized: number; peakA: number; glows: number;
  /** P2b: share of the attempt the red line was below the gate row; the sim front at 30 s, 60 s and the end */
  overrunShare?: number; front30?: number | null; front60?: number | null; frontEnd?: number;
  /** flick-shaped strokes not accepted (FEVER not ready or already used) */
  rejectedFlicks?: number;
  /** P2d: strokes meant as a flick that were not one while FEVER was ready; the longest FEVER-cap stall (s) */
  missedFlicks?: number; maxCapS?: number;
  /** the tip the loss card showed */
  lossTip?: string | null;
}

export function pushTelemetry(r: RunTelemetry): void {
  try {
    let list: RunTelemetry[] = [];
    try { const o = JSON.parse(readKey(TELEMETRY_KEY_V3) || '[]'); if (Array.isArray(o)) list = o as RunTelemetry[]; } catch { list = []; }
    list.push(r);
    while (list.length > 40) list.shift();
    writeKey(TELEMETRY_KEY_V3, JSON.stringify(list));
  } catch { /* ignore */ }
}
/** U1: FEVER pops recorded in the kept runs (for a save written before U1, see popsOf) */
export function telemetryPops(): number {
  let n = 0;
  for (const r of readTelemetry()) if (r && Array.isArray(r.pops)) n += r.pops.length;
  return n;
}
export function readTelemetry(): RunTelemetry[] {
  try { const o = JSON.parse(readKey(TELEMETRY_KEY_V3) || '[]'); return Array.isArray(o) ? (o as RunTelemetry[]) : []; } catch { return []; }
}
export function _resetMem(): void { mem = {}; }
