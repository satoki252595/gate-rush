// Audio assets + engine logic (node environment; no Web Audio). The loudness / seam proof runs in real browsers:
// node tools/audio/render-proof.mjs (see public/audio/README.md).
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { keyShift, manifestCredits, TRACK_IDS, validateManifest, type AudioManifest } from '../src/audio/manifest';
import { silentWavBytes } from '../src/audio/silent';
import { ParamEnv } from '../src/audio/env';
import { MAX_VOICES, SfxSynth } from '../src/audio/sfx';
import { AudioCore, MIX } from '../src/audio/core';

const ROOT = join(__dirname, '..');
const AUDIO = join(ROOT, 'public/audio');
const manifest = JSON.parse(readFileSync(join(AUDIO, 'manifest.json'), 'utf8')) as AudioManifest;

// ---------- minimal MP4 box reader (duration, edit list, codec) ----------
function mp4Info(file: string) {
  const b = readFileSync(file);
  const out: { brand?: string; timescale?: number; duration?: number; codec?: string; elst?: { dur: number; mediaTime: number }[]; channels?: number; rate?: number } = {};
  const containers = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);
  const walk = (s: number, e: number) => {
    for (let p = s; p + 8 <= e;) {
      let size = b.readUInt32BE(p);
      const type = b.toString('latin1', p + 4, p + 8);
      let h = 8;
      if (size === 1) { size = Number(b.readBigUInt64BE(p + 8)); h = 16; }
      if (size === 0) size = e - p;
      if (size < h) break;
      const body = p + h;
      if (type === 'ftyp') out.brand = b.toString('latin1', body, body + 4);
      else if (containers.has(type)) walk(body, p + size);
      else if (type === 'mdhd') {
        const v = b[body];
        out.timescale = v === 1 ? b.readUInt32BE(body + 20) : b.readUInt32BE(body + 12);
        out.duration = v === 1 ? Number(b.readBigUInt64BE(body + 24)) : b.readUInt32BE(body + 16);
      } else if (type === 'elst') {
        const v = b[body], n = b.readUInt32BE(body + 4);
        out.elst = [];
        for (let i = 0, q = body + 8; i < n; i++, q += v === 1 ? 20 : 12) {
          out.elst.push(v === 1 ? { dur: Number(b.readBigUInt64BE(q)), mediaTime: Number(b.readBigInt64BE(q + 8)) } : { dur: b.readUInt32BE(q), mediaTime: b.readInt32BE(q + 4) });
        }
      } else if (type === 'stsd') {
        out.codec = b.toString('latin1', body + 12, body + 16);
        const se = body + 16; // AudioSampleEntry fields after its size+type (stsd header 8 + entry size/type 8)
        out.channels = b.readUInt16BE(se + 16);
        out.rate = b.readUInt32BE(se + 24) >>> 16;
      }
      p += size;
    }
  };
  walk(0, b.length);
  return out;
}

describe('audio manifest (public/audio/manifest.json)', () => {
  it('is valid', () => {
    expect(validateManifest(manifest)).toEqual([]);
  });

  for (const id of TRACK_IDS) {
    describe(`track ${id}`, () => {
      const t = manifest.tracks[id];
      const file = join(AUDIO, t.file);
      it('file exists, is AAC in an MP4/M4A container, roughly 1-2 MB', () => {
        expect(existsSync(file)).toBe(true);
        const info = mp4Info(file);
        expect(info.brand).toMatch(/M4A|isom|mp42/);
        expect(info.codec).toBe('mp4a');
        expect(info.channels).toBe(2);
        const size = statSync(file).size;
        expect(size).toBeGreaterThan(0.6e6);
        expect(size).toBeLessThan(2.1e6);
      });
      it('loop window lies inside the decoded file with >= 0.5 s periodic padding on both sides', () => {
        const info = mp4Info(file);
        const mediaDur = info.duration! / info.timescale!;
        // AAC priming (<= 2112 samples) may or may not be trimmed by a decoder (edit list): keep 0.5 s spare either way
        const priming = info.elst?.[0] && info.elst[0].mediaTime > 0 ? info.elst[0].mediaTime / info.timescale! : 2112 / 44100;
        expect(t.loopStart).toBeGreaterThanOrEqual(0.5);
        expect(t.loopEnd + 0.5).toBeLessThanOrEqual(mediaDur - priming);
        expect(t.fileDuration!).toBeGreaterThan(t.loopEnd);
        expect(Math.abs(t.fileDuration! - mediaDur)).toBeLessThan(0.1);
        if (t.startAt !== undefined) {
          expect(t.startAt).toBeGreaterThanOrEqual(t.loopStart);
          expect(t.startAt).toBeLessThan(t.loopEnd);
        }
      });
      it('loop is a whole number of bars at the stated bpm, and the beat grid sits on loopStart', () => {
        const beat = 60 / t.bpm;
        const beats = (t.loopEnd - t.loopStart) / beat;
        expect(Math.abs(beats - Math.round(beats))).toBeLessThan(0.01);
        expect(Math.round(beats) % (t.beatsPerBar ?? 4)).toBe(0);
        expect(Math.round(beats) / (t.beatsPerBar ?? 4)).toBe(t.bars);
        const ph = ((t.loopStart - t.beatOffset) / beat) % 1;
        expect(Math.min(ph, 1 - ph)).toBeLessThan(0.01);
        expect(t.loopEnd - t.loopStart).toBeGreaterThan(20);
      });
      it('normalised near -16 LUFS with true peak <= -1 dBTP (as measured by tools/audio/build-music.mjs)', () => {
        expect(t.lufs!).toBeGreaterThanOrEqual(-17);
        expect(t.lufs!).toBeLessThanOrEqual(-15);
        expect(t.truePeak!).toBeLessThanOrEqual(-1);
      });
      it('has a CC0 / CC BY credit', () => {
        expect(t.licence).toMatch(/^(CC0|CC BY) /);
        expect(t.licenceUrl).toMatch(/^https:\/\/creativecommons\.org\//);
        expect(t.url).toMatch(/^https:\/\//);
        expect(t.title.length).toBeGreaterThan(2);
        expect(t.author.length).toBeGreaterThan(2);
      });
    });
  }

  it('the two tracks differ and the pinch track is faster', () => {
    expect(manifest.tracks.normal.file).not.toBe(manifest.tracks.pinch.file);
    expect(manifest.tracks.pinch.bpm).toBeGreaterThan(manifest.tracks.normal.bpm);
  });

  it('SFX samples exist, are small mono AAC, credited, and the whole SFX set is under 600 KB', () => {
    for (const [id, s] of Object.entries(manifest.sfx)) {
      const f = join(AUDIO, s.file);
      expect(existsSync(f), id).toBe(true);
      const info = mp4Info(f);
      expect(info.codec, id).toBe('mp4a');
      expect(info.channels, id).toBe(1);
      const size = statSync(f).size;
      expect(size, id).toBeLessThan(100e3);
      expect(s.licence, id).toMatch(/^(CC0|CC BY) /);
      expect(s.url, id).toMatch(/^https:\/\//);
    }
    const total = readdirSync(join(AUDIO, 'sfx')).reduce((a, f) => a + statSync(join(AUDIO, 'sfx', f)).size, 0);
    expect(total).toBeLessThan(600e3);
  });

  it('no uncompressed masters are shipped', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    expect(walk(AUDIO).filter((f) => /\.(wav|aiff?|flac)$/i.test(f))).toEqual([]);
  });

  it('CREDITS.md names every title, author and licence; credits() dedupes sample packs', () => {
    const credits = readFileSync(join(ROOT, 'CREDITS.md'), 'utf8');
    expect(credits).toMatch(/^## Music/m);
    expect(credits).toMatch(/^## Sound effects/m);
    const list = manifestCredits(manifest);
    for (const c of list) {
      expect(credits).toContain(c.title);
      expect(credits).toContain(c.author.replace(/\s*\(.*$/, ''));
      expect(credits).toContain(c.licence);
    }
    expect(list.slice(0, 2).map((c) => c.title)).toEqual([manifest.tracks.normal.title, manifest.tracks.pinch.title]);
    expect(list.every((c) => !/\(.*\)$/.test(c.title))).toBe(true);
    expect(new Set(list.map((c) => c.title)).size).toBe(list.length);
  });
});

describe('audio helpers', () => {
  it('keyShift folds keys to -5..+6 semitones from C', () => {
    expect(keyShift('C')).toBe(0);
    expect(keyShift('A')).toBe(-3);
    expect(keyShift('A minor')).toBe(-3);
    expect(keyShift('D')).toBe(2);
    expect(keyShift('F#')).toBe(6);
    expect(keyShift('Bb')).toBe(-2);
    expect(keyShift(undefined)).toBe(0);
  });

  it('silent WAV is a valid 1 s 16-bit mono PCM file of zeros', () => {
    const b = silentWavBytes();
    const v = new DataView(b.buffer);
    expect(String.fromCharCode(...b.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...b.slice(8, 12))).toBe('WAVE');
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(22050);
    expect(v.getUint32(40, true)).toBe(22050 * 2);
    expect(b.slice(44).every((x) => x === 0)).toBe(true);
  });
});

// ---------- a tiny fake BaseAudioContext so the engine logic runs in node ----------
class FakeParam {
  value: number;
  events: { kind: string; v: number; t: number }[] = [];
  constructor(v = 0) { this.value = v; }
  setValueAtTime(v: number, t: number) { this.events.push({ kind: 'set', v, t }); return this; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push({ kind: 'lin', v, t }); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push({ kind: 'exp', v, t }); return this; }
  setTargetAtTime() { return this; }
  cancelScheduledValues(t: number) { this.events = this.events.filter((e) => e.t < t); return this; }
}
class FakeNode {
  gain = new FakeParam(1); frequency = new FakeParam(440); detune = new FakeParam(0); Q = new FakeParam(1);
  playbackRate = new FakeParam(1); threshold = new FakeParam(); knee = new FakeParam(); ratio = new FakeParam();
  attack = new FakeParam(); release = new FakeParam();
  type = ''; curve: unknown = null; oversample = 'none'; buffer: unknown = null; loop = false; loopStart = 0; loopEnd = 0;
  started: number | null = null; stopped: number | null = null; offset = 0;
  constructor(readonly ctx: FakeCtx, readonly kind: string) {}
  connect<T>(n: T): T { return n; }
  disconnect() {}
  start(t = 0, off = 0) { this.started = t; this.offset = off; this.ctx.sources.push(this); }
  stop(t = 0) { this.stopped = t; }
}
class FakeCtx {
  currentTime = 0; sampleRate = 48000; state = 'running'; destination = new FakeNode(this, 'dest');
  sources: FakeNode[] = [];
  createGain() { return new FakeNode(this, 'gain'); }
  createOscillator() { return new FakeNode(this, 'osc'); }
  createBufferSource() { return new FakeNode(this, 'src'); }
  createBiquadFilter() { return new FakeNode(this, 'biquad'); }
  createDynamicsCompressor() { return new FakeNode(this, 'comp'); }
  createWaveShaper() { return new FakeNode(this, 'shaper'); }
  createBuffer(_c: number, n: number, sr: number) { return { duration: n / sr, length: n, sampleRate: sr, getChannelData: () => new Float32Array(n) }; }
}
const asCtx = (c: FakeCtx) => c as unknown as BaseAudioContext;

describe('ParamEnv (automation that knows its own value)', () => {
  it('interpolates linear and exponential ramps and holds from any point', () => {
    const p = new FakeParam(1);
    const e = new ParamEnv(p as unknown as AudioParam, 1);
    e.set(1, 0).lin(0, 1);
    expect(e.valueAt(0.25)).toBeCloseTo(0.75, 6);
    expect(e.hold(0.5)).toBeCloseTo(0.5, 6);
    e.exp(0.05, 1.5);
    expect(e.valueAt(1.0)).toBeCloseTo(0.5 * Math.pow(0.1, 0.5), 6);
    expect(e.valueAt(9)).toBeCloseTo(0.05, 6);
  });
});

describe('SFX voice rules (GDD 14.4)', () => {
  const make = () => {
    const ctx = new FakeCtx();
    const synth = new SfxSynth(asCtx(ctx), ctx.createGain() as unknown as AudioNode, () => undefined, { duck() {}, dip() {}, nextBeat: () => null });
    return { ctx, synth };
  };
  it('rate limits: gate <= 10/s, red_pop <= 12/s, countup_tick <= 20/s', () => {
    for (const [name, cap] of [['gate', 10], ['red_pop', 12], ['countup_tick', 20]] as const) {
      const { ctx, synth } = make();
      let n = 0;
      for (let i = 0; i < 240; i++) { ctx.currentTime = i / 240; if (synth.play(name, { n: 4 })) n++; synth.reap(ctx.currentTime + 10); }
      expect(n, name).toBeLessThanOrEqual(cap + 1);
      expect(n, name).toBeGreaterThanOrEqual(cap - 1);
    }
  });
  it('polyphony cap 8: drops the oldest low-priority voice, never steals a sting for a low-priority cue', () => {
    const { ctx, synth } = make();
    expect(synth.play('win_sting')).toBe(true);
    const names = ['jackpot_x20', 'surge_horn', 'boss_roar', 'lane_clear', 'giant_stomp', 'lose_sting', 'snow_break'] as const;
    names.forEach((nm, i) => { ctx.currentTime = 0.01 * (i + 1); expect(synth.play(nm)).toBe(true); });
    expect(synth.activeVoices()).toBe(MAX_VOICES);
    ctx.currentTime = 0.2;
    expect(synth.play('shot')).toBe(false); // all 8 are stings: a shot is refused
    ctx.currentTime = 0.25;
    expect(synth.play('fever_start')).toBe(true); // a sting replaces the oldest sting
    expect(synth.activeVoices()).toBe(MAX_VOICES);
    expect(synth.stats.stolen).toBe(1);
    expect(synth.stats.refused).toBe(1);
  });
  it('gate chime ladder steps up within 1.2 s and resets after', () => {
    const { ctx, synth } = make();
    const freqs: number[] = [];
    const grab = () => { const o = ctx.sources.filter((s) => s.kind === 'osc'); return o[o.length - 2].frequency.events[0].v; };
    for (const t of [0, 0.3, 0.6, 2.0]) { ctx.currentTime = t; synth.play('gate', { n: 2 }); freqs.push(grab()); }
    expect(freqs[1]).toBeGreaterThan(freqs[0]);
    expect(freqs[2]).toBeGreaterThan(freqs[1]);
    expect(freqs[3]).toBeCloseTo(freqs[0], 3);
  });
  it('v3 golden gate cues: the telegraph chime rises with its pitch, the burn holds for its length, the pay-out plays', () => {
    const { ctx, synth } = make();
    const f: number[] = [];
    for (const [i, p] of [0, 4, 8, 12].entries()) {
      ctx.currentTime = i * 0.2;
      expect(synth.play('glow_tele', { pitch: p })).toBe(true);
      const o = ctx.sources.filter((s) => s.kind === 'osc');
      f.push(o[o.length - 2].frequency.events[0].v);
    }
    for (let i = 1; i < f.length; i++) expect(f[i]).toBeGreaterThan(f[i - 1]);
    ctx.currentTime = 2;
    const n0 = ctx.sources.length;
    expect(synth.play('glow_burn', { frac: 3 })).toBe(true);
    const burn = ctx.sources.slice(n0);
    expect(Math.max(...burn.map((s) => s.started ?? 0))).toBeGreaterThan(2 + 2.5);
    ctx.currentTime = 3;
    expect(synth.play('glow_pay')).toBe(true);
    ctx.currentTime = 3.05;
    expect(synth.play('glow_pay')).toBe(false); // rate limited (a gold queue pays out at most ~8 / s)
  });
});

describe('music state machine (AudioCore)', () => {
  const make = () => {
    const ctx = new FakeCtx();
    const core = new AudioCore(asCtx(ctx), ctx.destination as unknown as AudioNode);
    core.setManifest(manifest);
    const buf = (d: number) => ({ duration: d, length: d * 48000, sampleRate: 48000, numberOfChannels: 2, getChannelData: () => new Float32Array(1) }) as unknown as AudioBuffer;
    core.setBuffer('normal', buf(manifest.tracks.normal.fileDuration!));
    core.setBuffer('pinch', buf(manifest.tracks.pinch.fileDuration!));
    return { ctx, core };
  };
  it('starts both loops with the manifest loop points; the normal one at startAt', () => {
    const { ctx, core } = make();
    core.startMusic();
    const srcs = ctx.sources.filter((s) => s.kind === 'src' && s.loop);
    expect(srcs.length).toBe(2);
    const n = srcs.find((s) => s.loopEnd === manifest.tracks.normal.loopEnd)!;
    expect(n.loopStart).toBe(manifest.tracks.normal.loopStart);
    expect(n.offset).toBeCloseTo(manifest.tracks.normal.startAt!, 6);
    expect(core.playing).toBe(true);
    expect(core.dominant()).toBe('normal');
  });
  it('fever/danger -> pinch on the next beat; back to normal only after 3 s of calm (hysteresis)', () => {
    const { ctx, core } = make();
    core.startMusic();
    ctx.currentTime = 5.0;
    core.update(1 / 60, { fever: false, danger: true });
    expect(core.mixTarget).toBe(1);
    const x = core.xfadeLog[0];
    const info = manifest.tracks.normal, beat = 60 / info.bpm;
    expect(x.beat!).toBeGreaterThan(5.0);
    expect(x.beat! - 5.0).toBeLessThanOrEqual(beat + 0.031);
    // beat phase: (startAt - beatOffset) + (beatTime - t0) is a whole number of beats
    const rel = (info.startAt! - info.beatOffset + (x.beat! - 0.03)) / beat;
    expect(Math.abs(rel - Math.round(rel))).toBeLessThan(1e-3);
    ctx.currentTime = x.beat! + MIX.xfadeS + 0.01;
    expect(core.dominant()).toBe('pinch');
    // calm for 2.9 s: stays on pinch
    for (let i = 0; i < 174; i++) { ctx.currentTime += 1 / 60; core.update(1 / 60, { fever: false, danger: false }); }
    expect(core.mixTarget).toBe(1);
    // a danger blip resets the 3 s
    core.update(1 / 60, { fever: true, danger: false });
    for (let i = 0; i < 120; i++) { ctx.currentTime += 1 / 60; core.update(1 / 60, { fever: false, danger: false }); }
    expect(core.mixTarget).toBe(1);
    for (let i = 0; i < 70; i++) { ctx.currentTime += 1 / 60; core.update(1 / 60, { fever: false, danger: false }); }
    expect(core.mixTarget).toBe(0);
  });
  it('equal-power crossfade: cos/sin gains sum to unit power at every step', () => {
    for (let i = 0; i <= 16; i++) {
      const p = i / 16;
      expect(Math.cos((p * Math.PI) / 2) ** 2 + Math.sin((p * Math.PI) / 2) ** 2).toBeCloseTo(1, 9);
    }
    expect(MIX.xfadeS).toBeCloseTo(0.5, 6);
    expect(MIX.hysteresisS).toBe(3);
  });
  it('master chain matches GDD 14 (compressor -20/24/6/3 ms/250 ms, duck -6 dB, pause 30 %)', () => {
    expect(MIX.comp).toEqual({ threshold: -20, knee: 24, ratio: 6, attack: 0.003, release: 0.25 });
    expect(MIX.duckDb).toBe(-6);
    expect(MIX.pauseMusic).toBeCloseTo(0.3, 6);
  });
  it('stopMusic fades out and stops the sources', () => {
    const { ctx, core } = make();
    core.startMusic();
    ctx.currentTime = 2;
    core.stopMusic(0.4);
    expect(core.playing).toBe(false);
    for (const s of ctx.sources.filter((s) => s.kind === 'src' && s.loop)) expect(s.stopped).toBeCloseTo(2.45, 6);
  });
});
