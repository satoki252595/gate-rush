// Audio graph + music logic, independent of how the context was created (AudioContext in the game,
// OfflineAudioContext in dev/audio.ts for the loudness / seam proof).
//
//  track source (looping AudioBufferSource, loopStart/loopEnd from the manifest)
//    -> session gain (start fade-in / stop fade-out) -> trim (manifest gainDb) -> xfade gain (equal power)
//    -> music low-pass (heart-lost dip) -> duck (-6 dB stings) -> pause (30 %) -> music bus ----+
//  sfx voices -> sfx bus -> sfx pause --------------------------------------------------------+
//    -> compressor (thr -20, knee 24, ratio 6, 3 ms / 250 ms) -> makeup -> limiter (thr -4, ratio 20, 1 ms; with the
//    engine-applied auto make-up its ceiling is about -1.4 dBFS) -> soft clip (linear below -2.5 dBFS, max -1.1 dBFS)
//    -> master (mute) -> destination
import { ParamEnv } from './env';
import { keyShift, TRACK_IDS, type AudioManifest, type TrackId, type TrackInfo } from './manifest';
import { SfxSynth } from './sfx';
import type { SfxName, SfxOpts } from './types';

/** Mix constants. musicDb / sfxDb are calibrated with tools/audio/render-proof.mjs (music -16 LUFS out, SFX peaks -10..-12 dBFS). */
export const MIX = {
  musicDb: -6.2,
  sfxDb: -1.1,
  makeupDb: 0,
  comp: { threshold: -20, knee: 24, ratio: 6, attack: 0.003, release: 0.25 },
  limiter: { threshold: -4, knee: 0, ratio: 20, attack: 0.001, release: 0.06 },
  duckDb: -6,
  duckAttack: 0.04,
  duckRelease: 0.35,
  pauseMusic: 0.3,
  xfadeS: 0.5,
  hysteresisS: 3,
  lpOpen: 20000,
};

export const dbToGain = (db: number) => Math.pow(10, db / 20);

/** safety clipper after the limiter: linear below 0.75 (-2.5 dBFS), tanh knee above, never beyond 0.882 (-1.09 dBFS). */
function softClipCurve(n = 4097): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const k = 0.75, h = 0.14;
  for (let i = 0; i < n; i++) {
    const x = (2 * i) / (n - 1) - 1, a = Math.abs(x);
    c[i] = a <= k ? x : Math.sign(x) * (k + h * Math.tanh((a - k) / h));
  }
  return c;
}

interface Playing { src: AudioBufferSourceNode; gain: GainNode; env: ParamEnv; t0: number; off0: number }

export class AudioCore {
  readonly sfxSynth: SfxSynth;
  manifest: AudioManifest | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly trim: Record<TrackId, GainNode>;
  private readonly xfGain: Record<TrackId, GainNode>;
  private readonly xf: Record<TrackId, ParamEnv>;
  private readonly lp: BiquadFilterNode;
  private readonly lpEnv: ParamEnv;
  private readonly duckEnv: ParamEnv;
  private readonly pauseEnv: ParamEnv;
  private readonly sfxPauseEnv: ParamEnv;
  private readonly masterEnv: ParamEnv;
  readonly musicBus: GainNode;
  readonly sfxBus: GainNode;
  readonly output: GainNode;
  private duckUntil = -1;
  private session: Partial<Record<TrackId, Playing>> | null = null;
  private wantMusic = false;
  /** mix position 0 = normal, 1 = pinch; target and running crossfade */
  private target: 0 | 1 = 0;
  private xs = { from: 0, to: 0, t0: 0, dur: 0 };
  private calm = 99;
  private paused = false;
  private muted = false;
  xfadeLog: { at: number; to: 0 | 1; beat: number | null }[] = [];
  /** called when a music track source starts (context time of its first sample) */
  onTrackStart: ((id: TrackId, at: number) => void) | null = null;

  constructor(readonly ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    this.trim = { normal: g(), pinch: g() };
    this.xfGain = { normal: g(1), pinch: g(0) };
    this.xf = { normal: new ParamEnv(this.xfGain.normal.gain, 1), pinch: new ParamEnv(this.xfGain.pinch.gain, 0) };
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.Q.value = -3.01; // Butterworth (Q in dB for Web Audio low-pass)
    this.lpEnv = new ParamEnv(this.lp.frequency, Math.min(MIX.lpOpen, ctx.sampleRate * 0.45));
    const duck = g(), pause = g(), sfxPause = g();
    this.duckEnv = new ParamEnv(duck.gain, 1);
    this.pauseEnv = new ParamEnv(pause.gain, 1);
    this.sfxPauseEnv = new ParamEnv(sfxPause.gain, 1);
    this.musicBus = g(dbToGain(MIX.musicDb));
    this.sfxBus = g(dbToGain(MIX.sfxDb));
    for (const id of TRACK_IDS) this.trim[id].connect(this.xfGain[id]).connect(this.lp);
    this.lp.connect(duck).connect(pause).connect(this.musicBus);
    this.sfxBus.connect(sfxPause);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = MIX.comp.threshold;
    comp.knee.value = MIX.comp.knee;
    comp.ratio.value = MIX.comp.ratio;
    comp.attack.value = MIX.comp.attack;
    comp.release.value = MIX.comp.release;
    const makeup = g(dbToGain(MIX.makeupDb));
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = MIX.limiter.threshold;
    lim.knee.value = MIX.limiter.knee;
    lim.ratio.value = MIX.limiter.ratio;
    lim.attack.value = MIX.limiter.attack;
    lim.release.value = MIX.limiter.release;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = 'none';
    this.output = g(1);
    this.masterEnv = new ParamEnv(this.output.gain, 1);
    this.musicBus.connect(comp);
    sfxPause.connect(comp);
    comp.connect(makeup).connect(lim).connect(clip).connect(this.output).connect(destination);

    this.sfxSynth = new SfxSynth(ctx, this.sfxBus, (id) => this.buffers.get('sfx:' + id), {
      duck: (s, at) => this.duck(s, at),
      dip: (s, at) => this.lowpassDip(s, at),
      nextBeat: (t) => this.nextBeat(t),
    });
  }

  get now(): number { return this.ctx.currentTime; }
  get playing(): boolean { return !!this.session && Object.keys(this.session).length > 0; }
  loaded(): string[] { return [...this.buffers.keys()]; }
  buffer(key: string): AudioBuffer | undefined { return this.buffers.get(key); }

  setManifest(m: AudioManifest): void {
    this.manifest = m;
    for (const id of TRACK_IDS) this.trim[id].gain.value = dbToGain(m.tracks[id]?.gainDb || 0);
  }

  /** key = 'normal' | 'pinch' | 'sfx:<id>' */
  setBuffer(key: string, b: AudioBuffer): void {
    this.buffers.set(key, b);
    if ((key === 'normal' || key === 'pinch') && this.wantMusic) this.startTrack(key, this.now + 0.03, this.session && Object.keys(this.session).length ? 0.3 : 0.06);
  }

  // ---------------- music ----------------
  /** fadeInS: 0.06 s at a stage start; longer when music comes back under a result screen */
  startMusic(fadeInS = 0.06): void {
    this.wantMusic = true;
    if (this.session && Object.keys(this.session).length) return;
    this.session = {};
    this.target = 0;
    this.calm = 99;
    const t = this.now;
    this.xs = { from: 0, to: 0, t0: t, dur: 0 };
    this.xf.normal.hold(t); this.xf.normal.set(1, t);
    this.xf.pinch.hold(t); this.xf.pinch.set(0, t);
    const at = t + 0.03;
    for (const id of TRACK_IDS) if (this.buffers.has(id)) this.startTrack(id, at, Math.max(0.01, fadeInS));
  }

  private startTrack(id: TrackId, at: number, fadeIn: number): void {
    const info = this.manifest?.tracks[id];
    const buf = this.buffers.get(id);
    if (!info || !buf || !this.session || this.session[id]) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = info.loopStart;
    src.loopEnd = Math.min(info.loopEnd, buf.duration);
    const gain = this.ctx.createGain();
    const env = new ParamEnv(gain.gain, 0);
    env.set(0, at).lin(1, at + fadeIn);
    src.connect(gain).connect(this.trim[id]);
    const off0 = Math.min(Math.max(info.startAt ?? info.loopStart, info.loopStart), src.loopEnd - 0.01);
    src.start(at, off0);
    this.session[id] = { src, gain, env, t0: at, off0 };
    try { this.onTrackStart?.(id, at); } catch { /* ignore */ }
    if (id === 'pinch' && this.target === 1) this.scheduleMix(1, this.now);
  }

  stopMusic(fadeS = 0.4): void {
    this.wantMusic = false;
    const s = this.session;
    this.session = null;
    if (!s) return;
    const t = this.now, f = Math.max(0.01, fadeS);
    for (const p of Object.values(s)) {
      if (!p) continue;
      p.env.hold(t);
      p.env.lin(0, t + f);
      try { p.src.stop(t + f + 0.05); } catch { /* ignore */ }
    }
    this.sfxSynth.keyShift = 0;
  }

  private info(id: TrackId): TrackInfo | undefined { return this.manifest?.tracks[id]; }

  mixAt(t: number): number {
    const x = this.xs;
    if (x.dur <= 0 || t >= x.t0 + x.dur) return t < x.t0 ? x.from : x.to;
    if (t <= x.t0) return x.from;
    return x.from + ((x.to - x.from) * (t - x.t0)) / x.dur;
  }

  /** dominant track now ('none' without music) */
  dominant(): TrackId | 'none' {
    if (!this.session || !Object.keys(this.session).length) return 'none';
    return this.mixAt(this.now) >= 0.5 ? 'pinch' : 'normal';
  }

  /** next beat boundary (context time) of the dominant playing track after t (+30 ms lead), or null */
  nextBeat(t: number): number | null {
    const d = this.dominant();
    if (d === 'none' || !this.session) return null;
    const id: TrackId = this.session[d] ? d : this.session.normal ? 'normal' : 'pinch';
    const p = this.session[id], info = this.info(id);
    if (!p || !info) return null;
    const loopLen = info.loopEnd - info.loopStart;
    const nominal = 60 / info.bpm;
    const beat = loopLen / Math.max(1, Math.round(loopLen / nominal));
    const rel = p.off0 - info.beatOffset + (t - p.t0);
    let nb = t + (beat - (((rel % beat) + beat) % beat)) % beat;
    if (nb - t < 0.03) nb += beat;
    return nb;
  }

  private scheduleMix(to: 0 | 1, at: number, xfadeS = MIX.xfadeS): void {
    const now = this.now;
    const p0 = this.mixAt(now);
    this.xf.normal.hold(now);
    this.xf.pinch.hold(now);
    if (Math.abs(p0 - to) < 1e-4) { this.xs = { from: to, to, t0: now, dur: 0 }; return; }
    const start = Math.max(at, now + 0.005);
    const dur = xfadeS * Math.abs(to - p0);
    this.xf.normal.set(Math.cos((p0 * Math.PI) / 2), start);
    this.xf.pinch.set(Math.sin((p0 * Math.PI) / 2), start);
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const x = i / steps, p = p0 + (to - p0) * x, tt = start + dur * x;
      this.xf.normal.lin(Math.cos((p * Math.PI) / 2), tt);
      this.xf.pinch.lin(Math.sin((p * Math.PI) / 2), tt);
    }
    this.xs = { from: p0, to, t0: start, dur };
  }

  private toMix(to: 0 | 1): void {
    this.target = to;
    if (!this.session || !Object.keys(this.session).length) return;
    if (to === 1 && !this.session.pinch) return; // pinch not decoded yet: startTrack() fades it in when it arrives
    const nb = this.nextBeat(this.now);
    this.xfadeLog.push({ at: this.now, to, beat: nb });
    if (this.xfadeLog.length > 20) this.xfadeLog.shift();
    this.scheduleMix(to, nb ?? this.now);
  }

  update(dt: number, s: { fever: boolean; danger: boolean }): void {
    const want = !!(s.fever || s.danger);
    if (want) {
      this.calm = 0;
      if (this.target !== 1) this.toMix(1);
    } else {
      this.calm += Math.min(0.25, Math.max(0, dt || 0));
      if (this.target === 1 && this.calm >= MIX.hysteresisS) this.toMix(0);
    }
    const d = this.dominant();
    this.sfxSynth.keyShift = d === 'none' ? 0 : keyShift(this.info(d)?.key);
    this.sfxSynth.reap(this.now);
  }

  /**
   * R2 FEVER show: lift the music NOW (not on the next beat): a quick 0.2 s crossfade into the pinch track and a
   * low-pass sweep from 700 Hz back to open over `sweepS`, so the drop into FEVER is heard on the flash frame.
   */
  feverLift(sweepS = 0.7): void {
    if (this.muted || this.paused) return;
    const t = this.now;
    this.calm = 0;
    if (this.target !== 1 && this.session && this.session.pinch) {
      this.target = 1;
      this.xfadeLog.push({ at: t, to: 1, beat: null });
      if (this.xfadeLog.length > 20) this.xfadeLog.shift();
      this.scheduleMix(1, t, 0.2);
    }
    const open = Math.min(MIX.lpOpen, this.ctx.sampleRate * 0.45);
    this.lpEnv.hold(t);
    this.lpEnv.set(700, t + 0.005);
    this.lpEnv.exp(open, t + Math.max(0.2, sweepS));
  }

  get mixTarget(): 0 | 1 { return this.target; }

  // ---------------- buses ----------------
  duck(seconds = 1, at = this.now): void {
    const t = Math.max(this.now, at), lo = dbToGain(MIX.duckDb);
    const until = Math.max(this.duckUntil, t + Math.max(0.05, seconds));
    const v = this.duckEnv.hold(t);
    if (v > lo + 1e-3) this.duckEnv.lin(lo, t + MIX.duckAttack);
    this.duckEnv.set(lo, Math.max(t + MIX.duckAttack, until));
    this.duckEnv.lin(1, Math.max(t + MIX.duckAttack, until) + MIX.duckRelease);
    this.duckUntil = until;
  }

  /** v3: a short near-silence of the music (the beat before an x999 release): down in 30 ms, held, back in 80 ms */
  hush(seconds = 0.22, at = this.now): void {
    const t = Math.max(this.now, at), lo = 0.04, d = Math.max(0.05, seconds);
    this.duckEnv.hold(t);
    this.duckEnv.lin(lo, t + 0.03);
    this.duckEnv.set(lo, t + 0.03 + d);
    this.duckEnv.lin(1, t + 0.03 + d + 0.08);
    this.duckUntil = Math.max(this.duckUntil, t + d);
  }

  /** music low-pass dip: open -> 6 kHz -> 400 Hz -> 6 kHz -> open over `seconds` */
  lowpassDip(seconds = 0.5, at = this.now): void {
    const t = Math.max(this.now, at), d = Math.max(0.25, seconds);
    const open = Math.min(MIX.lpOpen, this.ctx.sampleRate * 0.45);
    this.lpEnv.hold(t);
    this.lpEnv.exp(6000, t + 0.01);
    this.lpEnv.exp(400, t + 0.35 * d);
    this.lpEnv.set(400, t + 0.45 * d);
    this.lpEnv.exp(6000, t + d);
    this.lpEnv.exp(open, t + d + 0.1);
  }

  setPaused(p: boolean): void {
    this.paused = p;
    const t = this.now;
    this.pauseEnv.hold(t);
    this.pauseEnv.lin(p ? MIX.pauseMusic : 1, t + (p ? 0.15 : 0.25));
    this.sfxPauseEnv.hold(t);
    this.sfxPauseEnv.lin(p ? 0 : 1, t + 0.1);
    if (p) this.sfxSynth.stopAll();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    const t = this.now;
    this.masterEnv.hold(t);
    this.masterEnv.lin(m ? 0 : 1, t + 0.05);
    if (m) this.sfxSynth.stopAll();
  }

  sfx(name: SfxName, o?: SfxOpts, force = false): boolean {
    if (!force && (this.muted || this.paused)) return false;
    return this.sfxSynth.play(name, o);
  }
}
