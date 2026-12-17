// public/audio/manifest.json schema + validation. No DOM use: also imported by tests/audio.test.ts (node).
// Swapping a track = drop a new file into public/audio/ and edit its entry here (see public/audio/README.md).

export type TrackId = 'normal' | 'pinch';
export const TRACK_IDS: readonly TrackId[] = ['normal', 'pinch'];

export interface Credit {
  title: string;
  author: string;
  url: string;
  licence: string;
  licenceUrl?: string;
}

export interface TrackInfo extends Credit {
  /** file name relative to the manifest (public/audio/) */
  file: string;
  /** loop window in seconds of the file timeline (the file is a periodic extension around this window) */
  loopStart: number;
  loopEnd: number;
  /** where playback begins the first time (inside the loop window); defaults to loopStart */
  startAt?: number;
  bpm: number;
  /** file time (s) of a beat; beats fall on beatOffset + k * 60 / bpm */
  beatOffset: number;
  beatsPerBar?: number;
  bars?: number;
  /** tonic of the track (C, C#, D ... B); tonal in-play SFX are transposed to it */
  key?: string;
  /** per-track trim on top of the master mix */
  gainDb: number;
  sampleRate?: number;
  fileDuration?: number;
  lufs?: number;
  truePeak?: number;
  lra?: number;
}

export interface SampleInfo extends Credit {
  file: string;
  duration?: number;
  use?: string;
}

export interface AudioManifest {
  version: number;
  tracks: Record<TrackId, TrackInfo>;
  sfx: Record<string, SampleInfo>;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Returns a list of problems (empty = valid). */
export function validateManifest(m: unknown): string[] {
  const errs: string[] = [];
  const o = m as Partial<AudioManifest> | null;
  if (!o || typeof o !== 'object') return ['manifest is not an object'];
  if (!o.tracks || typeof o.tracks !== 'object') errs.push('tracks missing');
  else {
    for (const id of TRACK_IDS) {
      const t = (o.tracks as Record<string, TrackInfo>)[id];
      if (!t) { errs.push(`track ${id} missing`); continue; }
      if (!isStr(t.file)) errs.push(`${id}.file`);
      if (!isNum(t.loopStart) || t.loopStart < 0) errs.push(`${id}.loopStart`);
      if (!isNum(t.loopEnd) || !(t.loopEnd > t.loopStart + 1)) errs.push(`${id}.loopEnd`);
      if (t.startAt !== undefined && (!isNum(t.startAt) || t.startAt < t.loopStart || t.startAt >= t.loopEnd)) errs.push(`${id}.startAt outside loop`);
      if (!isNum(t.bpm) || t.bpm < 40 || t.bpm > 300) errs.push(`${id}.bpm`);
      if (!isNum(t.beatOffset) || t.beatOffset < 0) errs.push(`${id}.beatOffset`);
      if (!isNum(t.gainDb) || Math.abs(t.gainDb) > 24) errs.push(`${id}.gainDb`);
      if (t.fileDuration !== undefined && isNum(t.loopEnd) && t.loopEnd > t.fileDuration + 1e-6) errs.push(`${id}.loopEnd beyond fileDuration`);
      for (const k of ['title', 'author', 'url', 'licence'] as const) if (!isStr(t[k])) errs.push(`${id}.${k}`);
    }
  }
  if (o.sfx && typeof o.sfx === 'object') {
    for (const [id, s] of Object.entries(o.sfx as Record<string, SampleInfo>)) {
      if (!isStr(s.file)) errs.push(`sfx.${id}.file`);
      for (const k of ['title', 'author', 'url', 'licence'] as const) if (!isStr(s[k])) errs.push(`sfx.${id}.${k}`);
    }
  }
  return errs;
}

/** Credits for the pause-menu line: music first, then one line per sample pack (file suffixes stripped, deduplicated). */
export function manifestCredits(m: AudioManifest): Credit[] {
  const out: Credit[] = [];
  const seen = new Set<string>();
  const push = (c: Credit) => {
    const title = c.title.replace(/\s*\([^)]*\)\s*$/, '');
    const key = `${title}|${c.author}|${c.url}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ title, author: c.author, url: c.url, licence: c.licence, licenceUrl: c.licenceUrl });
  };
  for (const id of TRACK_IDS) if (m.tracks?.[id]) push(m.tracks[id]);
  for (const s of Object.values(m.sfx || {})) push(s);
  return out;
}

const NOTE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/** Semitone shift from C to `key` ("A", "F#", "Bb", "A minor" ...), folded to -5..+6 (A -> -3, D -> +2). */
export function keyShift(key: string | undefined): number {
  const m = key ? /^\s*([A-Ga-g])([#b]?)/.exec(key) : null;
  if (!m) return 0;
  const i = (NOTE[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  return i > 6 ? i - 12 : i;
}
