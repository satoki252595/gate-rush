// dev/audio.html: audition every SFX, both tracks, crossfade, duck, dip, mute, pause, visibility.
// Also exposes window.__audioProof (used by tools/audio/render-proof.mjs): offline renders of the real master chain
// (src/audio/core.ts) for the loudness, seam and SFX-peak proofs.
import { createAudio, SFX_NAMES, type SfxName, type SfxOpts } from '../src/audio/index';
import { AudioCore, MIX } from '../src/audio/core';
import { TRACK_IDS, type AudioManifest } from '../src/audio/manifest';

const BASE = '/audio/';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---------------- interactive harness ----------------
const audio = createAudio({ base: BASE });
const state = { fever: false, danger: false, muted: false, paused: false, stream: false };
audio.onStatus((s) => { $('status').textContent = `status: ${s}`; });

const bind = (id: string, fn: (b: HTMLButtonElement) => void) => {
  const b = $<HTMLButtonElement>(id);
  b.addEventListener('click', () => fn(b));
};
bind('unlock', () => audio.unlock());
bind('start', () => { audio.unlock(); audio.startMusic(); });
bind('stop', () => audio.stopMusic(0.4));
bind('mute', (b) => { audio.unlock(); state.muted = !state.muted; audio.setMuted(state.muted); b.classList.toggle('on', state.muted); });
bind('pause', (b) => { state.paused = !state.paused; audio.setPaused(state.paused); b.classList.toggle('on', state.paused); });
bind('hide', () => audio.onHidden());
bind('show', () => audio.onVisible());
bind('fever', (b) => { state.fever = !state.fever; b.textContent = `fever: ${state.fever ? 'ON' : 'off'}`; b.classList.toggle('warn', state.fever); });
bind('danger', (b) => { state.danger = !state.danger; b.textContent = `danger: ${state.danger ? 'ON' : 'off'}`; b.classList.toggle('warn', state.danger); });
bind('duck', () => audio.duck(1));
bind('dip', () => audio.lowpassDip(0.5));
bind('stream', (b) => { state.stream = !state.stream; b.textContent = `gate stream 10/s: ${state.stream ? 'ON' : 'off'}`; b.classList.toggle('on', state.stream); });
const gateN = $<HTMLInputElement>('gateN'), frac = $<HTMLInputElement>('frac');
gateN.oninput = () => { $('gateNv').textContent = gateN.value; };
frac.oninput = () => { $('fracv').textContent = (+frac.value / 100).toFixed(2); };

const opts = (_name: SfxName): SfxOpts => ({
  n: +gateN.value,
  frac: +frac.value / 100,
  tier: +($<HTMLSelectElement>('tier').value),
  star: +($<HTMLSelectElement>('star').value) as 1 | 2 | 3,
});
for (const name of SFX_NAMES) {
  const b = document.createElement('button');
  b.textContent = name;
  b.addEventListener('click', () => { audio.unlock(); audio.sfx(name, opts(name)); });
  $('sfx').appendChild(b);
}

let last = performance.now(), streamAcc = 0, dbgAcc = 0;
const frame = (t: number) => {
  const dt = Math.min(0.25, (t - last) / 1000);
  last = t;
  audio.update(dt, { fever: state.fever, danger: state.danger });
  if (state.stream) {
    streamAcc += dt;
    while (streamAcc > 0.1) { streamAcc -= 0.1; audio.sfx('gate', { n: +gateN.value }); audio.sfx('shot'); }
  }
  dbgAcc += dt;
  if (dbgAcc > 0.25) {
    dbgAcc = 0;
    $('debug').textContent = JSON.stringify(audio.debug(), null, 1);
    const c = audio.credits();
    if (c.length && !$('credits').textContent) $('credits').textContent = 'Credits: ' + c.map((x) => `"${x.title}" ${x.author} (${x.licence})`).join(' / ');
  }
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);

// ---------------- offline proofs (tools/audio/render-proof.mjs) ----------------
type Bufs = Map<string, AudioBuffer>;
const cache = new Map<number, Promise<{ m: AudioManifest; bufs: Bufs }>>();

function loadAt(sr: number) {
  if (!cache.has(sr)) {
    cache.set(sr, (async () => {
      const m = (await (await fetch(BASE + 'manifest.json')).json()) as AudioManifest;
      const dec = new OfflineAudioContext(2, 128, sr);
      const bufs: Bufs = new Map();
      const jobs: [string, string][] = TRACK_IDS.map((id) => [id, m.tracks[id].file]);
      for (const [id, s] of Object.entries(m.sfx)) jobs.push(['sfx:' + id, s.file]);
      await Promise.all(jobs.map(async ([k, f]) => bufs.set(k, await dec.decodeAudioData(await (await fetch(BASE + f)).arrayBuffer()))));
      return { m, bufs };
    })());
  }
  return cache.get(sr)!;
}

function wavBase64(b: AudioBuffer): string {
  const nc = b.numberOfChannels, n = b.length, out = new DataView(new ArrayBuffer(44 + n * nc * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * nc * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, nc, true); out.setUint32(24, b.sampleRate, true);
  out.setUint32(28, b.sampleRate * nc * 2, true); out.setUint16(32, nc * 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, n * nc * 2, true);
  const ch = Array.from({ length: nc }, (_, c) => b.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) { const v = Math.max(-1, Math.min(1, ch[c][i])); out.setInt16(o, v < 0 ? v * 32768 : v * 32767, true); o += 2; }
  const bytes = new Uint8Array(out.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function peakDb(b: AudioBuffer, from = 0, to = b.length): number {
  let p = 0;
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = from; i < to; i++) p = Math.max(p, Math.abs(d[i])); }
  return 20 * Math.log10(p || 1e-9);
}

interface Ev { t: number; fn: (core: AudioCore) => void }

/** Render `seconds` of the master output with the real chain; `events` run at their times (25 ms grid of update()). */
async function renderScenario(seconds: number, sr: number, scenario: (t: number) => { fever: boolean; danger: boolean }, events: Ev[], music = true) {
  const { m, bufs } = await loadAt(sr);
  const ctx = new OfflineAudioContext(2, Math.round(seconds * sr), sr);
  const core = new AudioCore(ctx);
  core.setManifest(m);
  for (const [k, b] of bufs) core.setBuffer(k, b);
  if (music) core.startMusic();
  const step = 0.025;
  const evs = [...events].sort((a, b) => a.t - b.t);
  let ei = 0;
  for (let t = step; t < seconds - step; t += step) {
    const tt = t;
    ctx.suspend(tt).then(() => {
      core.update(step, scenario(tt));
      while (ei < evs.length && evs[ei].t <= tt + 1e-9) { evs[ei].fn(core); ei++; }
      void ctx.resume();
    });
  }
  core.update(0, scenario(0));
  const out = await ctx.startRendering();
  return { out, core };
}

(window as unknown as { __audioProof: unknown }).__audioProof = {
  MIX,
  /** music bus only (no SFX), steady state of one track; returns WAV base64 + crossfade log */
  async music(track: 'normal' | 'pinch', seconds = 60, sr = 48000) {
    const want = track === 'pinch';
    const { out, core } = await renderScenario(seconds, sr, () => ({ fever: want, danger: false }), []);
    return { wav: wavBase64(out), peakDb: peakDb(out), xfades: core.xfadeLog };
  },
  /** game-like minute: crossfades both ways, stings, ducks, dips, SFX streams */
  async game(seconds = 60, sr = 48000) {
    const ev: Ev[] = [];
    const sfx = (t: number, name: SfxName, o?: SfxOpts) => ev.push({ t, fn: (c) => { c.sfx(name, o); } });
    for (let t = 2; t < 12; t += 0.05) sfx(t, 'shot');
    for (let t = 2; t < 12; t += 0.1) sfx(t, 'gate', { n: 4 });
    for (let t = 5; t < 9; t += 0.1) sfx(t, 'snow_hit', { frac: (t - 5) / 4 });
    sfx(9.2, 'snow_break');
    for (let t = 12; t < 20; t += 0.08) sfx(t, 'red_pop');
    sfx(14, 'sprint_warn', { tier: 2 });
    for (let t = 15; t < 30; t += 0.5) sfx(t, 'siren');
    sfx(22, 'breach'); sfx(24, 'heart_lost');
    sfx(36, 'jackpot_x99'); sfx(40, 'fever_start'); sfx(44, 'giant_stomp'); sfx(50, 'lane_clear');
    ev.push({ t: 55, fn: (c) => c.stopMusic(0.4) });
    sfx(55.4, 'win_sting');
    [56.6, 56.95, 57.3].forEach((t, i) => sfx(t, 'star_pop', { star: (i + 1) as 1 | 2 | 3 }));
    for (let t = 57.6; t < 58.8; t += 0.05) sfx(t, 'countup_tick');
    const scen = (t: number) => ({ danger: t >= 15 && t < 30, fever: t >= 40 && t < 47 });
    const { out, core } = await renderScenario(seconds, sr, scen, ev);
    return { wav: wavBase64(out), peakDb: peakDb(out), xfades: core.xfadeLog };
  },
  /** music-only crossfade click check: max 2nd difference inside each crossfade window of a normal->pinch->normal
   *  render, vs the same window of time-aligned normal-only and pinch-only renders (a click would exceed both) */
  async xfade(sr = 48000) {
    const seconds = 36;
    const a = await renderScenario(seconds, sr, (t) => ({ fever: false, danger: t >= 8 && t < 20 }), []);
    const b = await renderScenario(seconds, sr, () => ({ fever: false, danger: false }), []);
    const c = await renderScenario(seconds, sr, () => ({ fever: true, danger: false }), []);
    const d2max = (buf: AudioBuffer, t0: number, t1: number) => {
      let m = 0;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        const y = buf.getChannelData(ch);
        for (let i = Math.max(2, Math.floor(t0 * sr)); i < Math.min(y.length, Math.floor(t1 * sr)); i++) m = Math.max(m, Math.abs(y[i] - 2 * y[i - 1] + y[i - 2]));
      }
      return +m.toFixed(5);
    };
    return a.core.xfadeLog.map((x) => {
      const t0 = (x.beat ?? x.at) - 0.02, t1 = (x.beat ?? x.at) + MIX.xfadeS + 0.05;
      return { to: x.to ? 'pinch' : 'normal', requestedAt: +x.at.toFixed(3), beat: x.beat && +x.beat.toFixed(3), mixD2: d2max(a.out, t0, t1), normalOnlyD2: d2max(b.out, t0, t1), pinchOnlyD2: d2max(c.out, t0, t1) };
    });
  },
  /** each SFX alone through the chain (no music): output peak in dBFS */
  async sfxPeaks(sr = 48000) {
    const res: Record<string, number> = {};
    for (const name of SFX_NAMES) {
      const o: SfxOpts = name === 'gate' ? { n: 4 } : name === 'sprint_warn' ? { tier: 1 } : name === 'star_pop' ? { star: 2 } : {};
      const { out } = await renderScenario(3.6, sr, () => ({ fever: false, danger: false }), [{ t: 0.05, fn: (c) => { c.sfx(name as SfxName, o); } }], false);
      res[name] = +peakDb(out).toFixed(2);
    }
    return res;
  },
  /** loop seam: render across loopEnd -> loopStart with the real looping source, vs the natural continuation */
  async seam(sr = 48000) {
    const { m, bufs } = await loadAt(sr);
    const res: Record<string, unknown> = {};
    for (const id of TRACK_IDS) {
      const info = m.tracks[id], buf = bufs.get(id)!;
      const pre = 1.5, len = 3.0;
      const render = async (loop: boolean) => {
        const ctx = new OfflineAudioContext(2, Math.round(len * sr), sr);
        const s = ctx.createBufferSource();
        s.buffer = buf; s.loop = loop; s.loopStart = info.loopStart; s.loopEnd = info.loopEnd;
        s.connect(ctx.destination);
        s.start(0, info.loopEnd - pre);
        return ctx.startRendering();
      };
      const looped = await render(true), natural = await render(false);
      const S = Math.round(pre * sr), W = Math.round(0.5 * sr);
      let jump = 0, maxStep = 0, d2seam = 0, errE = 0, sigE = 0;
      const steps: number[] = [], d2s: number[] = [];
      for (let c = 0; c < 2; c++) {
        const y = looped.getChannelData(c), z = natural.getChannelData(c);
        jump = Math.max(jump, Math.abs(y[S] - y[S - 1]));
        for (let i = S - W; i < S + W; i++) {
          const st = Math.abs(y[i] - y[i - 1]), d2 = Math.abs(y[i] - 2 * y[i - 1] + y[i - 2]);
          if (Math.abs(i - S) <= 2) d2seam = Math.max(d2seam, d2);
          else { steps.push(st); d2s.push(d2); maxStep = Math.max(maxStep, st); }
        }
        for (let i = S; i < S + W; i++) { errE += (y[i] - z[i]) ** 2; sigE += z[i] ** 2; }
      }
      steps.sort((a, b) => a - b); d2s.sort((a, b) => a - b);
      res[id] = {
        sampleRate: sr, bufferDuration: +buf.duration.toFixed(5), expectedDuration: info.fileDuration,
        seamStep: +jump.toFixed(5), stepP99: +steps[Math.floor(steps.length * 0.99)].toFixed(5), stepMax: +maxStep.toFixed(5),
        seamD2: +d2seam.toFixed(5), d2P999: +d2s[Math.floor(d2s.length * 0.999)].toFixed(5),
        loopVsNaturalDb: +(10 * Math.log10(errE / (sigE || 1e-12))).toFixed(1),
      };
    }
    return res;
  },
  /** decoded buffers: duration + first 3 s mono (to measure the decoder offset against ffmpeg) */
  async decodeInfo(sr = 44100) {
    const { m, bufs } = await loadAt(sr);
    const res: Record<string, unknown> = {};
    for (const id of TRACK_IDS) {
      const b = bufs.get(id)!, n = Math.min(b.length, 3 * sr), l = b.getChannelData(0), r = b.getChannelData(1), mono: number[] = [];
      for (let i = 0; i < n; i++) mono.push(+(0.5 * (l[i] + r[i])).toFixed(6));
      res[id] = { duration: b.duration, length: b.length, sampleRate: b.sampleRate, expected: m.tracks[id].fileDuration, head: mono };
    }
    return res;
  },
};
