// Shared helpers for the audio tools (Node >= 20, ffmpeg on PATH or FFMPEG env).
// Everything here only shells out to ffmpeg/ffprobe with argument arrays (no shell), and does maths in JS.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

export const FFMPEG = process.env.FFMPEG || (fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
export const FFPROBE = process.env.FFPROBE || (fs.existsSync('/opt/homebrew/bin/ffprobe') ? '/opt/homebrew/bin/ffprobe' : 'ffprobe');

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) {
    const err = r.stderr ? r.stderr.toString().slice(-2000) : '';
    throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}): ${err}`);
  }
  return r;
}

/** Decode any audio file to interleaved-free Float32 channels at `sr` (ffmpeg). */
export function decode(file, sr = 44100, channels = 2) {
  const r = run(FFMPEG, ['-v', 'error', '-i', file, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ac', String(channels), '-ar', String(sr), '-']);
  const buf = r.stdout;
  const all = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const n = Math.floor(all.length / channels);
  const ch = [];
  for (let c = 0; c < channels; c++) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = all[i * channels + c];
    ch.push(a);
  }
  return { sr, ch, n };
}

/** Write a 32-bit float WAV (stereo or mono). */
export function writeWavF32(file, ch, sr) {
  const nc = ch.length, n = ch[0].length;
  const data = Buffer.alloc(n * nc * 4);
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) data.writeFloatLE(ch[c][i], (i * nc + c) * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(nc, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * nc * 4, 28); h.writeUInt16LE(nc * 4, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

/** ffmpeg ebur128 summary: { I, LRA, TP, threshold } (TP = true peak dBTP, max over channels). */
export function ebur128(file, extraFilter = '') {
  const af = (extraFilter ? extraFilter + ',' : '') + 'ebur128=peak=true';
  const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-af', af, '-f', 'null', '-'], { maxBuffer: 1 << 28 });
  const s = r.stderr.toString();
  const tail = s.slice(s.lastIndexOf('Summary:'));
  const num = (re) => { const m = tail.match(re); return m ? parseFloat(m[1]) : NaN; };
  return {
    I: num(/I:\s+(-?[\d.]+|-inf)\s+LUFS/),
    LRA: num(/LRA:\s+(-?[\d.]+)\s+LU/),
    TP: num(/True peak:\s+Peak:\s+(-?[\d.]+|-inf)\s+dBFS/),
    log: tail.trim(),
  };
}

export function probeDuration(file) {
  const r = run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return parseFloat(r.stdout.toString());
}

// ---------- small DSP ----------
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/**
 * Frame features of a mono signal: onset envelope (log spectral flux), per-frame chroma (12) and 6 log band energies.
 * hop in samples. Returns arrays indexed by frame; frame time = f * hop / sr (frame centre = start + win/2 ignored).
 */
export function features(x, sr, win = 2048, hop = 256) {
  const nF = Math.max(0, Math.floor((x.length - win) / hop));
  const onset = new Float32Array(nF);
  const chroma = Array.from({ length: nF }, () => new Float32Array(12));
  const bands = Array.from({ length: nF }, () => new Float32Array(6));
  const edges = [20, 150, 400, 1000, 2500, 6000, 16000];
  const hann = new Float32Array(win).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win));
  const re = new Float64Array(win), im = new Float64Array(win);
  let prev = new Float32Array(win / 2);
  const binHz = sr / win;
  const pc = new Int8Array(win / 2).map((_, k) => {
    const f = k * binHz; if (f < 80 || f > 5000) return -1;
    return ((Math.round(12 * Math.log2(f / 440)) % 12) + 12 + 9) % 12; // 0 = C
  });
  const bandOf = new Int8Array(win / 2).map((_, k) => { const f = k * binHz; for (let b = 0; b < 6; b++) if (f >= edges[b] && f < edges[b + 1]) return b; return -1; });
  for (let f = 0; f < nF; f++) {
    const o = f * hop;
    for (let i = 0; i < win; i++) { re[i] = x[o + i] * hann[i]; im[i] = 0; }
    fft(re, im);
    const mag = new Float32Array(win / 2);
    let flux = 0;
    for (let k = 1; k < win / 2; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const lm = Math.log1p(100 * m);
      mag[k] = lm;
      const d = lm - prev[k]; if (d > 0) flux += d;
      if (pc[k] >= 0) chroma[f][pc[k]] += m * m;
      if (bandOf[k] >= 0) bands[f][bandOf[k]] += m * m;
    }
    for (let b = 0; b < 6; b++) bands[f][b] = 10 * Math.log10(bands[f][b] + 1e-9);
    onset[f] = flux;
    prev = mag;
  }
  // de-trend onset (subtract local mean) and half-wave rectify
  const out = new Float32Array(nF), w = 16;
  for (let f = 0; f < nF; f++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, f - w); j < Math.min(nF, f + w); j++) { s += onset[j]; c++; }
    out[f] = Math.max(0, onset[f] - s / c);
  }
  return { onset: out, chroma, bands, hop, sr, nF };
}

/** Score a beat grid (bpm, offset seconds) against the onset envelope (mean onset at predicted beats, linear interp). */
export function gridScore(F, bpm, offset, from = 0, to = Infinity) {
  const fps = F.sr / F.hop, beat = 60 / bpm;
  let s = 0, c = 0;
  for (let t = offset; t < Math.min(to, F.nF / fps - 0.1); t += beat) {
    if (t < from) continue;
    const fi = t * fps, i0 = Math.floor(fi), a = fi - i0;
    if (i0 + 1 >= F.nF) break;
    s += F.onset[i0] * (1 - a) + F.onset[i0 + 1] * a; c++;
  }
  return c ? s / c : 0;
}

/** Find the best (bpm, offset) near a BPM hint. Offset is the phase of beats in [0, beat). */
export function fitGrid(F, bpmHint, span = 1.5) {
  let best = { bpm: bpmHint, offset: 0, score: -1 };
  for (let bpm = bpmHint - span; bpm <= bpmHint + span + 1e-9; bpm += 0.01) {
    const beat = 60 / bpm;
    for (let off = 0; off < beat; off += 0.002) {
      const sc = gridScore(F, bpm, off);
      if (sc > best.score) best = { bpm, offset: off, score: sc };
    }
  }
  // refine offset finely
  const beat = 60 / best.bpm;
  for (let off = best.offset - 0.004; off <= best.offset + 0.004; off += 0.0002) {
    const o = ((off % beat) + beat) % beat, sc = gridScore(F, best.bpm, o);
    if (sc > best.score) best = { ...best, offset: o, score: sc };
  }
  return best;
}

export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => 20 * Math.log10(Math.max(1e-12, g));
