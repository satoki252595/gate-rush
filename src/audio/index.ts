// Gate Rush: Snow Line audio engine (docs/ARCHITECTURE.md "Audio" contract, GDD 14 + director's override).
//
// - Music: two human-made loops (public/audio/manifest.json), fetched + decoded at boot on a suspended
//   AudioContext, looped sample-accurately with AudioBufferSourceNode.loopStart/loopEnd. Both run continuously
//   once music starts; the inactive one sits at gain 0. Track 2 when fever || danger, back to Track 1 after 3 s of
//   calm; equal-power 0.5 s crossfade starting on the next beat of the playing track.
// - iOS: unlock() (call it synchronously in pointerup/click) resumes the context, sets
//   navigator.audioSession.type = 'playback' and plays a hidden looping silent <audio playsinline> so the ringer
//   switch does not mute Web Audio; the first unlock plays the game_start jingle. Hidden tab -> suspend;
//   back -> stays 'off' until the next unlock() tap. 'interrupted' and a rejected resume() are retried on the next
//   tap. Nothing here throws.
// - Load failures: if the manifest or a music track cannot be fetched/decoded, status is 'off' (the UI shows the
//   "?" speaker, never "ON") and the missing files are fetched again on the next unlock() and on visibility return.
import { AudioCore } from './core';
import { manifestCredits, TRACK_IDS, validateManifest, type AudioManifest, type Credit } from './manifest';
import { SilentKeeper } from './silent';
import type { AudioDebug, AudioEngine, SfxName, SfxOpts, SoundStatus } from './types';

export type { AudioDebug, AudioEngine, SfxName, SfxOpts, SoundStatus } from './types';
export { SFX_NAMES } from './types';
export type { AudioManifest, Credit, TrackInfo } from './manifest';

export interface AudioOptions {
  /** URL prefix of public/audio/ (default `${import.meta.env.BASE_URL}audio/`) */
  base?: string;
}

type Ctor = typeof AudioContext;

function defaultBase(): string {
  try { return `${import.meta.env.BASE_URL || './'}audio/`; } catch { return './audio/'; }
}

function setAudioSession(): void {
  try {
    const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (s && s.type !== 'playback') s.type = 'playback';
  } catch { /* Safari < 16.4 or other browsers */ }
}

function decode(ctx: BaseAudioContext, ab: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    try {
      const p = ctx.decodeAudioData(ab, resolve, reject) as Promise<AudioBuffer> | undefined; // old Safari: callback only
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    } catch (e) { reject(e); }
  });
}

class Engine implements AudioEngine {
  private ctx: AudioContext | null = null;
  private core: AudioCore | null = null;
  private manifest: AudioManifest | null = null;
  private readonly raw = new Map<string, ArrayBuffer>();
  private readonly decoding = new Set<string>();
  private readonly decodedInfo: Record<string, { duration: number; sampleRate: number; ms: number }> = {};
  private readonly listeners: ((s: SoundStatus) => void)[] = [];
  private readonly silent = new SilentKeeper();
  private readonly base: string;
  private readonly errors: string[] = [];
  private muted = false;
  private paused = false;
  private hidden = false;
  private wantMusic = false;
  private unlocks = 0;
  private resumeFails = 0;
  private lastStatus: SoundStatus | null = null;
  private loadStart = 0;
  /** load state: manifest failed / keys whose fetch or decode failed (cleared when a retry succeeds) */
  private manifestFailed = false;
  private readonly failed = new Set<string>();
  private loading = false;
  private loadAttempts = 0;
  private lastAttemptAt = -1e9;
  private firstUnlockMs: number | null = null;
  private runningAtMs: number | null = null;
  private trackStartMs: Record<string, number> = {};

  constructor(opts: AudioOptions = {}) {
    this.loadStart = now();
    this.base = opts.base ?? defaultBase();
    setAudioSession();
    this.ensureContext(); // suspended until the first tap; lets decodeAudioData run during boot
    void this.load();
  }

  // ---------------- boot: manifest + prefetch + decode ----------------
  private err(msg: string, e?: unknown) {
    const s = `${msg}${e ? ': ' + (e instanceof Error ? e.message : String(e)) : ''}`;
    this.errors.push(s);
    if (this.errors.length > 12) this.errors.shift();
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      const w = globalThis as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
      const C = w.AudioContext || w.webkitAudioContext;
      if (!C) { this.err('no Web Audio'); return null; }
      let ctx: AudioContext;
      try { ctx = new C({ latencyHint: 'interactive' }); } catch { ctx = new C(); }
      this.ctx = ctx;
      this.core = new AudioCore(ctx);
      this.core.onTrackStart = (id, at) => {
        // performance-clock time at which the first sample of this track is heard (context time -> wall time)
        if (this.trackStartMs[id] === undefined) this.trackStartMs[id] = Math.round(now() + Math.max(0, at - ctx.currentTime) * 1000 - this.loadStart);
      };
      if (this.manifest) this.core.setManifest(this.manifest);
      if (this.muted) this.core.setMuted(true);
      ctx.onstatechange = () => this.onState();
      this.onState();
      this.decodePending();
      return ctx;
    } catch (e) {
      this.err('AudioContext', e);
      return null;
    }
  }

  /** Fetch the manifest (unless already loaded) and every file that is not decoded / fetched / decoding yet.
   *  Runs at boot and again from retryLoad() after a failure. */
  private async load(): Promise<void> {
    this.loading = true;
    this.loadAttempts++;
    this.lastAttemptAt = now();
    try {
      if (!this.manifest) {
        try {
          const r = await fetch(this.base + 'manifest.json', { cache: 'no-cache' });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const m = (await r.json()) as AudioManifest;
          const errs = validateManifest(m);
          if (errs.length) this.err('manifest: ' + errs.join(', '));
          this.manifest = m;
          this.manifestFailed = false;
          this.core?.setManifest(m);
        } catch (e) {
          this.manifestFailed = true;
          this.err('manifest load', e);
          return;
        }
      }
      const m = this.manifest;
      const want = (key: string) => !this.has(key);
      // the normal track first (it is what the first tap must hear) with the small SFX samples alongside; pinch after
      const first: [string, string][] = m.tracks?.normal && want('normal') ? [['normal', m.tracks.normal.file]] : [];
      for (const [id, s] of Object.entries(m.sfx || {})) if (want('sfx:' + id)) first.push(['sfx:' + id, s.file]);
      await Promise.all(first.map(([key, file]) => this.fetchOne(key, file)));
      if (m.tracks?.pinch && want('pinch')) await this.fetchOne('pinch', m.tracks.pinch.file);
    } catch (e) {
      this.err('load', e);
    } finally {
      this.loading = false;
      this.emit();
    }
  }

  /** decoded, fetched (waiting for a context to decode on) or decoding right now */
  private has(key: string): boolean {
    return !!this.core?.buffer(key) || this.raw.has(key) || this.decoding.has(key);
  }

  private async fetchOne(key: string, file: string): Promise<void> {
    try {
      const r = await fetch(this.base + file);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      this.raw.set(key, await r.arrayBuffer());
      this.decodePending();
    } catch (e) {
      this.failed.add(key);
      this.err('fetch ' + file, e);
    }
  }

  /** the music cannot play: manifest or a track failed to load (SFX samples only degrade the synth layers) */
  private musicFailed(): boolean {
    return this.manifestFailed || this.failed.has('normal') || this.failed.has('pinch');
  }

  /** Fetch again whatever failed. Called from unlock() and onVisible(); one attempt in flight, >= 1.5 s apart. */
  private retryLoad(): void {
    if (this.loading || (!this.manifestFailed && this.failed.size === 0)) return;
    if (now() - this.lastAttemptAt < 1500) return;
    void this.load();
  }

  private decodePending(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const [key, ab] of [...this.raw]) {
      if (this.decoding.has(key)) continue;
      this.decoding.add(key);
      this.raw.delete(key);
      const t0 = now();
      decode(ctx, ab).then(
        (buf) => {
          this.decodedInfo[key] = { duration: +buf.duration.toFixed(4), sampleRate: buf.sampleRate, ms: Math.round(now() - t0) };
          this.core?.setBuffer(key, buf); // starts the music track if startMusic() is waiting for it
          this.failed.delete(key);
          this.emit();
        },
        (e) => {
          this.decoding.delete(key); // so a retry fetches it again
          this.failed.add(key);
          this.err('decode ' + key, e);
          this.emit();
        },
      );
    }
  }

  // ---------------- status ----------------
  get status(): SoundStatus {
    if (this.muted) return 'muted';
    if (!this.ctx || this.ctx.state !== 'running' || this.hidden) return 'off';
    return this.musicFailed() ? 'off' : 'on';
  }

  onStatus(cb: (s: SoundStatus) => void): void {
    this.listeners.push(cb);
    try { cb(this.status); } catch { /* ignore */ }
  }

  private emit(): void {
    const s = this.status;
    if (s === this.lastStatus) return;
    this.lastStatus = s;
    for (const cb of this.listeners) { try { cb(s); } catch { /* ignore */ } }
  }

  private onState(): void {
    if (this.runningAtMs === null && this.ctx?.state === 'running') this.runningAtMs = Math.round(now() - this.loadStart);
    this.emit();
  }

  // ---------------- gestures / visibility ----------------
  unlock(): void {
    try {
      setAudioSession();
      const ctx = this.ensureContext();
      if (!ctx) return;
      this.hidden = false;
      if (ctx.state !== 'running') {
        try {
          const p = ctx.resume();
          if (p && typeof p.then === 'function') {
            p.then(() => this.emit(), (e) => { this.resumeFails++; this.err('resume rejected', e); this.emit(); });
          }
        } catch (e) { this.resumeFails++; this.err('resume threw', e); }
      }
      this.silent.start();
      if (this.firstUnlockMs === null) this.firstUnlockMs = Math.round(now() - this.loadStart);
      if (this.unlocks++ === 0 && !this.muted) this.core?.sfx('game_start', undefined, true);
      this.decodePending();
      this.retryLoad();
      this.emit();
    } catch (e) {
      this.err('unlock', e);
    }
  }

  onHidden(): void {
    this.hidden = true;
    try { if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined); } catch { /* ignore */ }
    this.silent.stop();
    this.emit();
  }

  onVisible(): void {
    // iOS only resumes reliably inside a gesture: stay 'off' (UI shows "tap to resume") until unlock() runs again.
    this.hidden = false;
    this.retryLoad(); // fetching needs no gesture
    this.emit();
  }

  setMuted(m: boolean): void {
    this.muted = !!m;
    this.core?.setMuted(this.muted);
    this.emit();
  }

  // ---------------- music ----------------
  startMusic(fadeInS?: number): void {
    this.wantMusic = true;
    try { this.core?.startMusic(fadeInS); } catch (e) { this.err('startMusic', e); }
  }

  stopMusic(fadeS = 0.4): void {
    this.wantMusic = false;
    try { this.core?.stopMusic(fadeS); } catch (e) { this.err('stopMusic', e); }
  }

  update(dt: number, s: { fever: boolean; danger: boolean }): void {
    try { this.core?.update(dt, s); } catch (e) { this.err('update', e); }
  }

  sfx(name: SfxName, o?: SfxOpts): void {
    const ctx = this.ctx;
    if (!ctx || !this.core || this.muted || this.paused || this.hidden || ctx.state !== 'running') return;
    try { this.core.sfx(name, o); } catch (e) { this.err('sfx ' + name, e); }
  }

  feverLift(sweepS?: number): void {
    try { this.core?.feverLift(sweepS); } catch (e) { this.err('feverLift', e); }
  }

  duck(seconds = 1): void {
    try { this.core?.duck(seconds); } catch (e) { this.err('duck', e); }
  }

  hush(seconds = 0.22): void {
    try { this.core?.hush(seconds); } catch (e) { this.err('hush', e); }
  }

  lowpassDip(seconds = 0.5): void {
    try { this.core?.lowpassDip(seconds); } catch (e) { this.err('lowpassDip', e); }
  }

  setPaused(p: boolean): void {
    this.paused = !!p;
    try { this.core?.setPaused(this.paused); } catch (e) { this.err('setPaused', e); }
  }

  // ---------------- info ----------------
  debug(): AudioDebug {
    const ctx = this.ctx, core = this.core;
    const tracks: Record<string, unknown> = {};
    for (const id of TRACK_IDS) {
      const t = this.manifest?.tracks[id];
      tracks[id] = { file: t?.file, decoded: this.decodedInfo[id] ?? null, expectedDuration: t?.fileDuration ?? null };
    }
    return {
      state: ctx ? ctx.state : 'none',
      currentTime: ctx ? +ctx.currentTime.toFixed(3) : 0,
      track: core ? core.dominant() : 'none',
      buffers: core ? core.loaded() : [],
      playing: core ? core.playing : false,
      status: this.status,
      sampleRate: ctx?.sampleRate ?? 0,
      baseLatency: (ctx as AudioContext & { baseLatency?: number })?.baseLatency ?? null,
      wantMusic: this.wantMusic,
      mix: core ? +core.mixAt(core.now).toFixed(3) : 0,
      mixTarget: core?.mixTarget ?? 0,
      muted: this.muted,
      paused: this.paused,
      hidden: this.hidden,
      unlocks: this.unlocks,
      resumeFails: this.resumeFails,
      silentAudio: this.silent.playing,
      audioSession: (() => { try { return (navigator as Navigator & { audioSession?: { type: string } }).audioSession?.type ?? 'n/a'; } catch { return 'n/a'; } })(),
      pending: { fetched: [...this.raw.keys()], decoding: [...this.decoding].filter((k) => !core?.buffer(k)) },
      load: { manifestFailed: this.manifestFailed, failed: [...this.failed], musicFailed: this.musicFailed(), loading: this.loading, attempts: this.loadAttempts },
      tracks,
      sfx: core ? { voices: core.sfxSynth.activeVoices(), ...core.sfxSynth.stats } : null,
      sinceBootMs: Math.round(now() - this.loadStart),
      firstUnlockMs: this.firstUnlockMs,
      runningAtMs: this.runningAtMs,
      trackStartMs: { ...this.trackStartMs },
      errors: [...this.errors],
    };
  }

  credits(): Credit[] {
    return this.manifest ? manifestCredits(this.manifest) : [];
  }
}

function now(): number {
  try { return performance.now(); } catch { return Date.now(); }
}

/** Create the engine at boot (starts prefetch + decode immediately). */
export function createAudio(opts?: AudioOptions): AudioEngine {
  return new Engine(opts);
}

export default createAudio;
