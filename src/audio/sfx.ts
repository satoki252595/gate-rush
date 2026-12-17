// SFX: GDD 14.4 recipes synthesised with Web Audio, with CC0 / CC-BY sample layers (public/audio/sfx/) where a pure
// synth sounds weak (snow crunch, wall boom, crowd cheer, win / lose jingles).
// Voice management: polyphony cap 8 (drop the oldest of the lowest priority; a low-priority sound never steals a
// sting), per-name rate limits (gate 10/s, red_pop 12/s, countup_tick 20/s ...). Loop-type cues (fever_ready,
// siren, boss_regen) are one-shots whose minimum interval equals their GDD cadence, so calling them every frame
// while the condition holds produces the loop.
import type { SfxName, SfxOpts } from './types';

const PENTA = [0, 2, 4, 7, 9];
export const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
export const MAX_VOICES = 8;

/** minimum seconds between two starts of the same cue */
export const MIN_INTERVAL: Partial<Record<SfxName, number>> = {
  shot: 0.05, gate: 0.1, red_pop: 1 / 12, countup_tick: 0.05, snow_hit: 0.06, snow_crack: 0.08, front_push: 0.12,
  sprint_warn: 0.1, ui_tap: 0.03, fever_ready: 0.8, siren: 0.5, boss_regen: 1.0, heart_lost: 0.3, breach: 0.3,
  star_pop: 0.05, gate_div: 0.06, upgrade_pick: 0.1, surge_horn: 0.5, rage_horn: 0.3,
  tempo_horn: 1.5, tempo_go: 1.0, ls_warn: 0.4, rally: 0.5, line_break: 0.5,
  glow_tele: 0.07, glow_burn: 1.0, glow_pay: 0.12,
};

/** per-cue output trim (dB), calibrated with tools/audio/render-proof.mjs: typical in-play cues peak -10..-12 dBFS
 *  at the output, frequent ones a little lower, stings -4..-6 dBFS (the compressor / limiter catch the rest). */
export const TRIM_DB: Partial<Record<SfxName, number>> = {
  red_pop: 3, snow_hit: -3, snow_crack: -4, front_push: 8, ui_tap: -3, gate_div: -2, countup_tick: 6, fever_ready: 3,
  heart_lost: -1, breach: -3, game_start: -3, jackpot_x20: -3, jackpot_x99: -4, jackpot_x999: -6, snow_break: -6,
  fever_start: -3, giant_stomp: -6, boss_roar: -2, lane_clear: -4, win_sting: -4, lose_sting: -5, star_pop: -1,
  tempo_horn: -3, tempo_go: -4, ls_warn: -3, rally: -2, line_break: -4,
  glow_tele: -4, glow_burn: -5, glow_pay: -3,
};

const LOW: ReadonlySet<SfxName> = new Set<SfxName>(['shot', 'gate', 'gate_div', 'red_pop', 'countup_tick', 'snow_hit', 'snow_crack',
  'front_push', 'sprint_warn', 'ui_tap', 'fever_ready', 'siren', 'boss_regen', 'glow_tele', 'glow_pay']);

export interface SfxHooks {
  duck(seconds: number, at: number): void;
  dip(seconds: number, at: number): void;
  /** next beat boundary of the playing music after t, or null when no music plays */
  nextBeat(t: number): number | null;
}

interface Voice { name: SfxName; start: number; end: number; prio: number; trim: number; out: GainNode; srcs: AudioScheduledSourceNode[] }

export class SfxSynth {
  /** semitones applied to tonal in-play cues so they sit in the key of the playing track */
  keyShift = 0;
  enabled = true;
  stats = { played: 0, rateLimited: 0, stolen: 0, refused: 0 };
  private voices: Voice[] = [];
  private last = new Map<SfxName, number>();
  private gateStep = 0;
  private gateLast = -9;
  private readonly noiseBuf: AudioBuffer;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly sample: (id: string) => AudioBuffer | undefined,
    private readonly hooks: SfxHooks,
  ) {
    const n = Math.floor(ctx.sampleRate);
    this.noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let s = 0x2468ace;
    for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; }
  }

  activeVoices(now = this.ctx.currentTime): number { this.reap(now); return this.voices.length; }

  /** Play a cue at `when` (default now). Returns false when rate-limited / refused. Never throws. */
  play(name: SfxName, o: SfxOpts = {}, when?: number): boolean {
    try {
      const now = this.ctx.currentTime;
      const t = Math.max(now, when ?? now);
      const lt = this.last.get(name);
      if (lt !== undefined && t - lt < (MIN_INTERVAL[name] ?? 0.02) - 1e-6) { this.stats.rateLimited++; return false; }
      const prio = LOW.has(name) ? 0 : 1;
      this.reap(now);
      if (this.voices.length >= MAX_VOICES) {
        let victim: Voice | null = null;
        for (const v of this.voices) if (v.prio <= prio && (!victim || v.prio < victim.prio || (v.prio === victim.prio && v.start < victim.start))) victim = v;
        if (!victim) { this.stats.refused++; return false; }
        this.kill(victim, now);
        this.stats.stolen++;
      }
      this.last.set(name, t);
      const out = this.ctx.createGain();
      const trim = Math.pow(10, (TRIM_DB[name] ?? 0) / 20);
      out.gain.value = trim;
      out.connect(this.out);
      const v: Voice = { name, start: t, end: t + 0.05, prio, trim, out, srcs: [] };
      this.voices.push(v);
      this.render(name, o, v, t);
      this.stats.played++;
      return true;
    } catch {
      return false;
    }
  }

  reap(now: number): void {
    if (!this.voices.length) return;
    const keep: Voice[] = [];
    for (const v of this.voices) {
      if (v.end + 0.15 < now) { try { v.out.disconnect(); } catch { /* ignore */ } } else keep.push(v);
    }
    this.voices = keep;
  }

  stopAll(): void {
    const now = this.ctx.currentTime;
    for (const v of this.voices) this.kill(v, now);
    this.voices = [];
  }

  private kill(v: Voice, now: number) {
    try {
      v.out.gain.cancelScheduledValues(now);
      v.out.gain.setValueAtTime(v.trim, now);
      v.out.gain.linearRampToValueAtTime(0, now + 0.012);
      for (const s of v.srcs) { try { s.stop(now + 0.02); } catch { /* already stopped */ } }
    } catch { /* ignore */ }
    v.end = now + 0.02;
    this.voices = this.voices.filter((x) => x !== v);
    setTimeoutSafe(() => { try { v.out.disconnect(); } catch { /* ignore */ } }, 100);
  }

  // ---------- building blocks ----------
  private envGain(v: Voice, t: number, peak: number, attack: number, dur: number, shape: 'exp' | 'lin' = 'exp'): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.max(0.001, attack));
    if (shape === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.005, dur));
    else g.gain.linearRampToValueAtTime(0, t + Math.max(attack + 0.005, dur));
    g.connect(v.out);
    v.end = Math.max(v.end, t + dur + 0.03);
    return g;
  }

  private osc(v: Voice, type: OscillatorType, f0: number, t: number, dur: number, peak: number,
    o: { f1?: number; glide?: number; attack?: number; detune?: number; lp?: number; lp1?: number; vib?: [number, number]; shape?: 'exp' | 'lin' } = {}): void {
    const s = this.ctx.createOscillator();
    s.type = type;
    s.frequency.setValueAtTime(f0, t);
    if (o.f1) s.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide ?? dur));
    if (o.detune) s.detune.value = o.detune;
    const g = this.envGain(v, t, peak, o.attack ?? 0.003, dur, o.shape);
    let head: AudioNode = s;
    if (o.lp) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(o.lp, t);
      if (o.lp1) f.frequency.exponentialRampToValueAtTime(o.lp1, t + dur);
      f.Q.value = 0.5;
      s.connect(f);
      head = f;
    }
    head.connect(g);
    if (o.vib) {
      const l = this.ctx.createOscillator(), lg = this.ctx.createGain();
      l.frequency.value = o.vib[0];
      lg.gain.value = o.vib[1];
      l.connect(lg).connect(s.frequency);
      l.start(t); l.stop(t + dur + 0.05);
      v.srcs.push(l);
    }
    s.start(t);
    s.stop(t + dur + 0.05);
    v.srcs.push(s);
  }

  private noise(v: Voice, t: number, dur: number, peak: number, type: BiquadFilterType, f0: number,
    o: { f1?: number; q?: number; attack?: number; shape?: 'exp' | 'lin' } = {}): void {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    f.Q.value = o.q ?? 0.8;
    const g = this.envGain(v, t, peak, o.attack ?? 0.002, dur, o.shape);
    s.connect(f).connect(g);
    s.start(t, Math.random() * 0.9);
    s.stop(t + dur + 0.05);
    v.srcs.push(s);
  }

  /** sample layer; returns false when the sample is not (yet) decoded */
  private smp(v: Voice, id: string, t: number, gain: number, rate = 1): boolean {
    const b = this.sample(id);
    if (!b) return false;
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    s.connect(g).connect(v.out);
    s.start(t);
    v.srcs.push(s);
    v.end = Math.max(v.end, t + b.duration / rate + 0.03);
    return true;
  }

  private bell(v: Voice, midi: number, t: number, peak: number, dur = 0.35) {
    const f = hz(midi);
    this.osc(v, 'sine', f, t, dur, peak, { attack: 0.002 });
    this.osc(v, 'sine', 2 * f, t, dur * 0.6, peak * 0.35, { attack: 0.002 });
    this.osc(v, 'triangle', 4 * f, t, dur * 0.25, peak * 0.06, { attack: 0.001 });
  }

  private pluck(v: Voice, midi: number, t: number, peak: number, dur = 0.22) {
    const f = hz(midi);
    this.osc(v, 'triangle', f, t, dur, peak, { attack: 0.005 });
    this.osc(v, 'square', f, t, dur * 0.7, peak * 0.25, { attack: 0.005, lp: 3000 });
  }

  private brass(v: Voice, midi: number, t: number, peak: number, dur: number) {
    const f = hz(midi);
    this.osc(v, 'sawtooth', f, t, dur, peak, { attack: 0.04, lp: 900, lp1: 2400, detune: -6, shape: 'lin' });
    this.osc(v, 'sawtooth', f, t, dur, peak * 0.7, { attack: 0.05, lp: 900, lp1: 2400, detune: 7, shape: 'lin' });
    this.osc(v, 'triangle', f, t, dur, peak * 0.8, { attack: 0.02, shape: 'lin' });
  }

  private snow(v: Voice, t: number, gain: number, rate: number) {
    this.smp(v, `snow${1 + Math.floor(Math.random() * 3)}`, t, gain, rate);
  }

  // ---------- recipes (GDD 14.4) ----------
  private render(name: SfxName, o: SfxOpts, v: Voice, t: number): void {
    const ks = this.keyShift + (o.pitch ?? 0);
    const r = Math.random;
    switch (name) {
      case 'ui_tap':
        this.osc(v, 'sine', 880, t, 0.05, 0.45, { attack: 0.002 });
        this.osc(v, 'triangle', 1760, t, 0.03, 0.08, { attack: 0.001 });
        break;
      case 'game_start': // C5 E5 G5 arpeggio, 0.5 s (first tap proves sound works)
        [72, 76, 79].forEach((m, i) => {
          this.osc(v, 'sine', hz(m), t + i * 0.09, i === 2 ? 0.42 : 0.2, 0.32, { attack: 0.004 });
          this.osc(v, 'triangle', hz(m + 12), t + i * 0.09, i === 2 ? 0.3 : 0.14, 0.1, { attack: 0.003 });
        });
        this.noise(v, t + 0.18, 0.3, 0.03, 'highpass', 7000);
        break;
      case 'shot': {
        const f = [520, 600, 680][Math.floor(r() * 3)] * Math.pow(2, (r() * 6 - 3) / 12);
        this.osc(v, 'triangle', f, t, 0.035, 0.26, { attack: 0.001, f1: f * 0.72 });
        this.noise(v, t, 0.03, 0.12, 'bandpass', 1900, { q: 0.9, attack: 0.001 });
        break;
      }
      case 'gate': {
        const N = Math.max(2, Math.round(o.n ?? 2));
        if (t - this.gateLast <= 1.2) this.gateStep = Math.min(this.gateStep + 1, 8); else this.gateStep = 0;
        this.gateLast = t;
        const idx = Math.min(10, Math.min(N, 9) - 2 + this.gateStep);
        const m = 72 + 12 * Math.floor(idx / 5) + PENTA[idx % 5] + ks;
        this.osc(v, 'sine', hz(m), t, 0.12, 0.34, { attack: 0.002 });
        this.osc(v, 'triangle', hz(m + 12), t, 0.07, 0.07, { attack: 0.001 });
        break;
      }
      case 'gate_div':
        this.osc(v, 'square', 220, t, 0.15, 0.2, { f1: 110, lp: 1400, attack: 0.002 });
        this.osc(v, 'sine', 140, t, 0.12, 0.25, { f1: 70, attack: 0.002 });
        break;
      case 'jackpot_x20':
      case 'jackpot_x99':
      case 'jackpot_x999': {
        const big = name === 'jackpot_x999', mid = name === 'jackpot_x99';
        const n = big ? 9 : mid ? 7 : 5, step = big ? 0.055 : mid ? 0.065 : 0.075, len = big ? 2.0 : mid ? 1.4 : 1.0;
        const triad = [0, 4, 7];
        for (let i = 0; i < n; i++) this.bell(v, 72 + 12 * Math.floor(i / 3) + triad[i % 3] + ks, t + i * step, 0.24, i === n - 1 ? 0.7 : 0.4);
        this.noise(v, t + n * step * 0.5, 0.8, 0.07, 'highpass', 6000, { attack: 0.05 });
        this.smp(v, 'cheer', t + 0.04, big ? 0.8 : mid ? 0.65 : 0.5);
        if (big) {
          for (const m of [60, 64, 67, 72]) { // 3-voice choir chord + octave
            this.osc(v, 'triangle', hz(m + ks), t + 0.1, 1.8, 0.07, { attack: 0.15, lp: 1500, detune: -8, shape: 'lin' });
            this.osc(v, 'sawtooth', hz(m + ks), t + 0.1, 1.8, 0.03, { attack: 0.2, lp: 1200, detune: 8, shape: 'lin' });
          }
          this.osc(v, 'sine', 60, t, 0.8, 0.5, { f1: 36, attack: 0.004 });
          this.smp(v, 'boom', t, 0.7);
        }
        this.hooks.duck(len, t);
        break;
      }
      case 'snow_hit': {
        // frac = damage done to the wall (0 fresh .. 1 broken, the director passes 1 - hp/hp0): pitch rises 4 semitones
        const dmg = Math.max(0, Math.min(1, o.frac ?? 0));
        const f = 120 * Math.pow(2, (dmg * 4) / 12);
        this.noise(v, t, 0.1, 0.28, 'lowpass', 600, { attack: 0.002 });
        this.osc(v, 'sine', f, t, 0.1, 0.32, { f1: f * 0.7, attack: 0.002 });
        this.snow(v, t, 0.35, 0.95 + 0.25 * r());
        break;
      }
      case 'snow_crack':
        [0, 0.022, 0.047].forEach((d, i) => this.noise(v, t + d, 0.05, 0.22 - i * 0.05, 'highpass', 2500, { q: 0.7, attack: 0.001 }));
        this.snow(v, t, 0.5, 1.35);
        break;
      case 'snow_break': // deep boom + snow burst + riser release; music ducks 1 s
        this.osc(v, 'sine', 90, t, 0.55, 0.55, { f1: 42, attack: 0.004 });
        this.noise(v, t, 0.4, 0.3, 'lowpass', 1200, { f1: 300 });
        this.noise(v, t, 0.6, 0.12, 'bandpass', 3000, { f1: 250, q: 1.2, attack: 0.01 });
        this.smp(v, 'boom', t, 0.8);
        this.smp(v, 'thud', t, 0.6, 0.8);
        this.smp(v, 'snow1', t, 0.7, 0.7);
        this.smp(v, 'snow3', t + 0.06, 0.5, 0.85);
        this.hooks.duck(1.0, t);
        break;
      case 'red_pop':
        this.osc(v, 'triangle', 900, t, 0.03, 0.2, { f1: 600, attack: 0.001 });
        break;
      case 'front_push':
        this.noise(v, t, 0.2, 0.22, 'bandpass', 400, { f1: 1600, q: 1.5, attack: 0.06, shape: 'lin' });
        break;
      case 'sprint_warn': {
        const m = (o.tier ?? 1) >= 2 ? 76 : 69; // E5 DANGER / A4 WARN
        this.osc(v, 'sine', hz(m), t, 0.05, 0.28, { attack: 0.002 });
        this.osc(v, 'triangle', hz(m + 12), t, 0.03, 0.06, { attack: 0.001 });
        break;
      }
      case 'siren':
        this.osc(v, 'triangle', 600, t, 0.2, 0.13, { attack: 0.01, shape: 'lin' });
        this.osc(v, 'triangle', 800, t + 0.2, 0.2, 0.13, { attack: 0.01, shape: 'lin' });
        break;
      case 'breach':
        this.osc(v, 'square', 110, t, 0.15, 0.3, { f1: 80, lp: 700, attack: 0.002 });
        this.osc(v, 'square', 880, t + 0.1, 0.07, 0.1, { lp: 3000, attack: 0.002, shape: 'lin' });
        this.osc(v, 'square', 880, t + 0.25, 0.07, 0.1, { lp: 3000, attack: 0.002, shape: 'lin' });
        this.smp(v, 'thud', t, 0.5);
        break;
      case 'heart_lost':
        this.hooks.dip(0.5, t);
        this.osc(v, 'sine', 200, t, 0.5, 0.45, { f1: 80, attack: 0.005 });
        this.osc(v, 'triangle', 400, t, 0.25, 0.1, { f1: 160, attack: 0.005 });
        break;
      case 'surge_horn':
        this.osc(v, 'sawtooth', 110, t, 1.2, 0.13, { attack: 0.35, lp: 900, lp1: 1600, vib: [5, 3], shape: 'lin' });
        this.osc(v, 'sawtooth', 165, t, 1.2, 0.11, { attack: 0.4, lp: 900, lp1: 1600, vib: [5, 4], shape: 'lin' });
        break;
      case 'rage_horn':
        this.osc(v, 'sawtooth', 147, t, 0.7, 0.13, { attack: 0.15, lp: 1400, vib: [6, 4], shape: 'lin' });
        this.osc(v, 'sawtooth', 220, t, 0.7, 0.11, { attack: 0.15, lp: 1400, vib: [6, 5], shape: 'lin' });
        break;
      case 'tempo_horn': // R2 M3: the next wave is announced: drum roll (6 hits, rising) under a short low double horn
        for (let k = 0; k < 6; k++) {
          const tk = t + k * 0.075;
          this.osc(v, 'sine', 150 - k * 4, tk, 0.07, 0.3, { f1: 70, attack: 0.002 });
          this.noise(v, tk, 0.04, 0.09, 'bandpass', 1200, { q: 0.8, attack: 0.001 });
        }
        this.osc(v, 'sawtooth', 123, t + 0.42, 0.5, 0.11, { attack: 0.06, lp: 900, lp1: 1300, vib: [5, 3], shape: 'lin' });
        this.osc(v, 'sawtooth', 185, t + 0.42, 0.5, 0.09, { attack: 0.06, lp: 900, lp1: 1300, vib: [5, 4], shape: 'lin' });
        break;
      case 'tempo_go': // the wave takes effect: one hard drum hit
        this.osc(v, 'sine', 130, t, 0.22, 0.42, { f1: 55, attack: 0.002 });
        this.noise(v, t, 0.06, 0.15, 'bandpass', 900, { q: 0.7, attack: 0.001 });
        break;
      case 'ls_warn': // a front crossed into LAST STAND: two quick alert notes (soft, low priority feel)
        this.osc(v, 'triangle', hz(81 + ks), t, 0.07, 0.2, { attack: 0.002 });
        this.osc(v, 'triangle', hz(76 + ks), t + 0.09, 0.1, 0.2, { attack: 0.002 });
        break;
      case 'rally': // RALLIED: bright rising chime (C6 E6 G6 C7) + a warm push underneath
        [84, 88, 91, 96].forEach((m, i) => {
          this.osc(v, 'sine', hz(m + ks), t + i * 0.06, 0.28 + i * 0.05, 0.3, { attack: 0.003 });
          this.osc(v, 'triangle', hz(m + 12 + ks), t + i * 0.06, 0.16, 0.06, { attack: 0.002 });
        });
        this.osc(v, 'sine', 110, t, 0.3, 0.3, { f1: 220, attack: 0.01 });
        break;
      case 'line_break': // the line gives way: crack + low thud + two alarm blips
        this.noise(v, t, 0.16, 0.3, 'highpass', 2500, { f1: 900, attack: 0.001 });
        this.osc(v, 'sine', 120, t, 0.3, 0.5, { f1: 45, attack: 0.003 });
        this.osc(v, 'square', 760, t + 0.1, 0.08, 0.1, { lp: 2800, attack: 0.002, shape: 'lin' });
        this.osc(v, 'square', 560, t + 0.22, 0.08, 0.1, { lp: 2800, attack: 0.002, shape: 'lin' });
        break;
      case 'fever_ready':
        this.osc(v, 'sine', 1320, t, 0.4, 0.13, { attack: 0.002 });
        this.osc(v, 'sine', 2640, t, 0.2, 0.03, { attack: 0.002 });
        break;
      case 'fever_start': { // R2 show: sub boom + bright chord ON the flash frame, rising bell run + air sweep (0.8 s)
        const tb = t + 0.02;
        this.osc(v, 'sine', 90, tb, 0.5, 0.5, { f1: 40, attack: 0.004 });
        this.noise(v, tb, 0.6, 0.15, 'bandpass', 500, { f1: 7000, q: 1, attack: 0.5, shape: 'lin' });
        for (const m of [60, 64, 67, 72]) {
          this.osc(v, 'sawtooth', hz(m + ks), tb, 0.7, 0.06, { lp: 900, lp1: 5000, attack: 0.01 });
          this.osc(v, 'triangle', hz(m + ks), tb, 0.7, 0.08, { attack: 0.005 });
        }
        [72, 76, 79, 84, 88].forEach((m, i) => this.bell(v, m + ks, tb + 0.12 + i * 0.1, 0.14, 0.5));
        this.noise(v, tb + 0.1, 0.5, 0.05, 'highpass', 8000, { attack: 0.2, shape: 'lin' });
        break;
      }
      case 'giant_stomp':
        this.osc(v, 'sine', 80, t, 0.6, 0.6, { f1: 38, attack: 0.004 });
        this.noise(v, t, 0.2, 0.3, 'lowpass', 900);
        this.smp(v, 'boom', t, 0.9);
        if (!this.smp(v, 'cheer', t + 0.12, 0.7)) this.noise(v, t + 0.1, 1.0, 0.1, 'bandpass', 1200, { q: 0.6, attack: 0.4, shape: 'lin' });
        break;
      case 'boss_roar':
        this.osc(v, 'sawtooth', 70, t, 1.0, 0.22, { lp: 500, lp1: 350, attack: 0.08, vib: [6, 6], shape: 'lin' });
        this.osc(v, 'sawtooth', 104, t, 1.0, 0.15, { lp: 500, lp1: 350, attack: 0.1, vib: [6.5, 8], shape: 'lin' });
        this.noise(v, t, 1.0, 0.08, 'lowpass', 300, { attack: 0.1, shape: 'lin' });
        break;
      case 'boss_regen':
        this.osc(v, 'sine', 330, t, 0.3, 0.07, { attack: 0.08, shape: 'lin' });
        break;
      case 'lane_clear':
        [67, 72, 76].forEach((m, i) => this.bell(v, m + ks, t + i * 0.035, 0.24, 0.45));
        this.noise(v, t, 0.3, 0.04, 'highpass', 7000);
        break;
      case 'win_sting': { // pizzicato rise (D major sample played in C) -> brass chord + bells + crowd, 2 s
        const hasJingle = this.smp(v, 'jingle_win', t, 0.7, Math.pow(2, -2 / 12));
        if (!hasJingle) [60, 64, 67, 72, 76].forEach((m, i) => this.pluck(v, m, t + i * 0.13, 0.22));
        const tc = t + 0.72;
        for (const m of [60, 64, 67, 72]) this.brass(v, m, tc, 0.05, 1.3);
        [84, 88, 91, 96].forEach((m, i) => this.bell(v, m, tc + i * 0.06, 0.1, 0.6));
        this.osc(v, 'sine', hz(36), tc, 0.6, 0.35, { attack: 0.004 });
        this.smp(v, 'cheer', t + 0.6, 0.5);
        this.hooks.duck(2.0, t);
        break;
      }
      case 'lose_sting':
        this.hooks.dip(1.2, t);
        if (!this.smp(v, 'jingle_lose', t, 0.75)) [74, 70, 67].forEach((m, i) => this.pluck(v, m, t + i * 0.3, 0.2, 0.35));
        this.osc(v, 'sine', hz(38), t + 0.1, 1.0, 0.22, { attack: 0.02 });
        break;
      case 'star_pop': {
        const m = [72, 76, 79][Math.max(1, Math.min(3, o.star ?? 1)) - 1] + (o.pitch ?? 0);
        this.bell(v, m, t, 0.34, 0.3);
        this.noise(v, t, 0.15, 0.04, 'highpass', 8000);
        break;
      }
      case 'upgrade_pick':
        [60, 64, 67].forEach((m) => this.pluck(v, m + ks, t, 0.12, 0.25));
        this.noise(v, t, 0.012, 0.14, 'highpass', 4000, { attack: 0.001 });
        break;
      case 'glow_tele': { // golden gate telegraph: one short bright chime per flicker; pitch (0..12) rises toward the burn
        const m = 84 + Math.round(o.pitch ?? 0) + this.keyShift;
        this.osc(v, 'sine', hz(m), t, 0.09, 0.2, { attack: 0.002 });
        this.osc(v, 'triangle', hz(m + 12), t, 0.05, 0.05, { attack: 0.001 });
        break;
      }
      case 'glow_burn': { // the gate burns white-gold: a held shimmer (len s) of random high bells over an air pad
        const len = Math.max(0.5, Math.min(4, o.frac ?? 3));
        const n = Math.round(len * 9);
        for (let i = 0; i < n; i++) this.bell(v, 88 + PENTA[Math.floor(r() * 5)] + 12 * Math.floor(r() * 2) + ks, t + (i / n) * len, 0.05, 0.3);
        this.noise(v, t, len, 0.05, 'highpass', 7500, { attack: 0.25, shape: 'lin' });
        for (const m of [79, 84, 88]) this.osc(v, 'sine', hz(m + ks), t, len, 0.035, { attack: 0.3, shape: 'lin' });
        break;
      }
      case 'glow_pay': // stored gold bodies pay out at the arch: a quick gold tinkle (3 notes up)
        [84, 88, 91].forEach((m, i) => this.bell(v, m + ks, t + i * 0.04, 0.12, 0.25));
        this.noise(v, t, 0.12, 0.04, 'highpass', 9000);
        break;
      case 'countup_tick':
        this.osc(v, 'triangle', 1200, t, 0.015, 0.1, { attack: 0.001 });
        break;
    }
  }
}

function setTimeoutSafe(fn: () => void, ms: number) {
  try { (globalThis.setTimeout as (f: () => void, m: number) => unknown)(fn, ms); } catch { fn(); }
}
