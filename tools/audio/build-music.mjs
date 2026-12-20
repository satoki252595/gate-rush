#!/usr/bin/env node
// Build the two BGM loops from the source files listed in tools/audio/music.config.json and write
// public/audio/<out>.m4a + public/audio/manifest.json (tracks section). Requires ffmpeg (aac_at on macOS, else aac).
//
// Per track:
//  1. decode the source at cfg.sampleRate (stereo float)
//  2. loop start A = firstBeat + loopStartBeat beats; nominal period P0 = loopBeats beats. P is refined to the sample by
//     maximising the cross-correlation between the music at A and at A+P (a DAW render repeats to the sample).
//  3. fold: the first `xfadeBeats` of the loop are a crossfade FROM the music right after the loop end (A+P...) TO the
//     music at A, with correlation-adaptive gains. So loop[0] == source[A+P] continues source[A+P-1] (= loop[last])
//     exactly, and the reverb tail that rings past the loop end is carried into the restart instead of being cut.
//  4. normalise to targetLufs (measured on the loop played twice); back off if the encoded true peak > maxTruePeak
//  5. store as a periodic extension: [last pad s of loop] + loop + [first pad s of loop], so any decoder offset
//     (AAC priming handled or not) still leaves one seamless period inside [loopStart, loopEnd)
//  6. encode AAC .m4a, decode it again and verify: decoder offset, seam step, loudness (ebur128 peak=true)
//
// usage: node tools/audio/build-music.mjs [config.json] [trackId]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decode, writeWavF32, ebur128, run, FFMPEG, dbToGain } from './lib.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cfgPath = process.argv[2] || path.join(ROOT, 'tools/audio/music.config.json');
const only = process.argv[3] || '';
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const srcDir = process.env.AUDIO_SRC_DIR || cfg.srcDir;
const SR = cfg.sampleRate;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grs-music-'));
const keepDir = process.env.AUDIO_KEEP_DIR || (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/audio/build';
fs.mkdirSync(keepDir, { recursive: true });

const mono = (ch) => { const n = ch[0].length, m = new Float32Array(n); for (let i = 0; i < n; i++) m[i] = 0.5 * (ch[0][i] + (ch[1] ? ch[1][i] : ch[0][i])); return m; };

function xcorr(m, a0, b0, W) {
  let s = 0, ea = 0, eb = 0;
  for (let i = 0; i < W; i++) { const a = m[a0 + i], b = m[b0 + i]; s += a * b; ea += a * a; eb += b * b; }
  return s / Math.sqrt(ea * eb + 1e-20);
}

function refinePeriod(m, A, P0, span, W) {
  const a0 = A - Math.round(0.5 * SR);
  let best = { P: P0, r: -2 };
  // coarse (step 8) then fine
  for (let P = P0 - span; P <= P0 + span; P += 8) { const r = xcorr(m, a0, a0 + P, W); if (r > best.r) best = { P, r }; }
  const c = best.P;
  for (let P = c - 8; P <= c + 8; P++) { const r = xcorr(m, a0, a0 + P, W); if (r > best.r) best = { P, r }; }
  return best;
}

function encode(wav, out, bitrate) {
  try {
    run(FFMPEG, ['-v', 'error', '-y', '-i', wav, '-c:a', 'aac_at', '-aac_at_mode', 'cvbr', '-b:a', bitrate, '-movflags', '+faststart', out]);
    return 'aac_at (AudioToolbox) cvbr ' + bitrate;
  } catch {
    run(FFMPEG, ['-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', bitrate, '-movflags', '+faststart', out]);
    return 'ffmpeg aac ' + bitrate;
  }
}

/**
 * Transparent look-ahead peak limiter that keeps the loop periodic: it runs over [L L L] and returns the middle copy,
 * so the gain state at the loop start equals the state at the loop end. Linked stereo, sample-peak ceiling `ceilDb`.
 * Attack is a 1.5 ms backward exponential ramp ending exactly at each peak, release 120 ms.
 */
function limitPeriodic(L, gain, ceilDb) {
  const P = L[0].length, N = 3 * P, ceil = Math.pow(10, ceilDb / 20);
  const g = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let pk = 0; for (const c of L) pk = Math.max(pk, Math.abs(c[i % P] * gain));
    g[i] = pk > ceil ? ceil / pk : 1;
  }
  const rel = Math.exp(-1 / (0.12 * SR)), att = Math.exp(-1 / (0.0015 * SR));
  for (let i = 1; i < N; i++) g[i] = Math.min(g[i], 1 - (1 - g[i - 1]) * rel);          // release (forward)
  for (let i = N - 2; i >= 0; i--) g[i] = Math.min(g[i], 1 - (1 - g[i + 1]) * att);      // attack (backward)
  let reduced = 0, minG = 1;
  const out = L.map((c) => {
    const o = new Float32Array(P);
    for (let i = 0; i < P; i++) o[i] = c[i] * gain * g[P + i];
    return o;
  });
  for (let i = P; i < 2 * P; i++) { if (g[i] < 0.999) reduced++; minG = Math.min(minG, g[i]); }
  return { out, reducedPct: (100 * reduced) / P, maxGrDb: -20 * Math.log10(minG) };
}

function stepStats(y) {
  // distribution of |y[i]-y[i-1]| (channel 0) -> median, p99, max
  const n = y.length, d = new Float32Array(n - 1);
  for (let i = 1; i < n; i++) d[i - 1] = Math.abs(y[i] - y[i - 1]);
  const s = Array.from(d.filter((_, i) => i % 7 === 0)).sort((a, b) => a - b);
  return { median: s[Math.floor(s.length * 0.5)], p99: s[Math.floor(s.length * 0.99)], max: s[s.length - 1] };
}

const manifestPath = path.join(ROOT, cfg.manifest);
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { version: 1, tracks: {}, sfx: {} };
manifest.tracks = manifest.tracks || {};

for (const t of cfg.tracks) {
  if (only && t.id !== only) continue;
  const srcFile = path.isAbsolute(t.src) ? t.src : path.join(srcDir, t.src);
  console.log(`\n=== ${t.id}: ${t.title} (${srcFile})`);
  const { ch } = decode(srcFile, SR, 2);
  const m = mono(ch);
  const beat = 60 / t.bpm;
  const A = Math.round((t.firstBeat + t.loopStartBeat * beat) * SR);
  const P0 = Math.round(t.loopBeats * beat * SR);
  if (t.loopBeats % t.beatsPerBar !== 0) throw new Error('loopBeats must be whole bars');
  const ref = refinePeriod(m, A, P0, Math.round(0.03 * SR), Math.round(3 * SR));
  const P = ref.P;
  if (A + P + SR * 4 > m.length) throw new Error('loop runs past the end of the source');
  const bpm = (t.loopBeats * 60 * SR) / P;
  console.log(`loop start ${(A / SR).toFixed(4)} s (sample ${A}), nominal period ${P0} -> refined ${P} samples (${(P / SR).toFixed(4)} s, ${t.loopBeats / t.beatsPerBar} bars, bpm ${bpm.toFixed(4)}), repeat correlation ${ref.r.toFixed(4)}`);
  // sampled orchestras use round-robin samples, so a musical repeat correlates ~0.7-0.95, not 1.0
  if (ref.r < 0.5) console.warn('  WARNING: the music at A and A+P is not a repeat (r < 0.5); pick another loopStartBeat (see analyze.mjs)');

  // fold
  const X = Math.round(t.xfadeBeats * beat * SR);
  let rho = xcorr(m, A, A + P, X);
  rho = Math.max(0, Math.min(1, rho));
  const L = ch.map((c) => {
    const o = new Float32Array(P);
    for (let i = 0; i < P; i++) {
      if (i < X) {
        const s = (i + 0.5) / X, b = 0.5 - 0.5 * Math.cos(Math.PI * s), a = 1 - b;
        const g = 1 / Math.sqrt(a * a + b * b + 2 * rho * a * b);
        o[i] = g * (a * c[A + P + i] + b * c[A + i]);
      } else o[i] = c[A + i];
    }
    return o;
  });
  console.log(`fold: ${t.xfadeBeats} beat(s) = ${X} samples, crossfade-region correlation ${rho.toFixed(3)}`);

  // loudness (loop played twice so the gate sees a steady state)
  const loudOf = (Lx, name) => {
    const w = path.join(tmp, `${t.id}-${name}.wav`);
    writeWavF32(w, Lx.map((c) => { const o = new Float32Array(2 * P); o.set(c, 0); o.set(c, P); return o; }), SR);
    return ebur128(w);
  };
  const raw = loudOf(L, 'raw');
  let gainDb = cfg.targetLufs - raw.I;
  let ceilDb = cfg.maxTruePeak - 0.5; // sample-peak ceiling; AAC + inter-sample overs add a little
  console.log(`raw loop: I ${raw.I} LUFS, LRA ${raw.LRA} LU, TP ${raw.TP} dBTP -> gain ${gainDb.toFixed(2)} dB`);

  const pad = Math.round(cfg.padSeconds * SR);
  const outFile = path.join(ROOT, cfg.outDir, t.out);
  let meas, enc, y, lim;
  for (let pass = 0; pass < 5; pass++) {
    // gain + periodic limiter, re-trimmed until the limited loop measures targetLufs
    for (let it = 0; it < 4; it++) {
      lim = limitPeriodic(L, dbToGain(gainDb), ceilDb);
      const lm = loudOf(lim.out, 'lim');
      const err = cfg.targetLufs - lm.I;
      if (Math.abs(err) < 0.05) break;
      gainDb += err;
    }
    console.log(`pass ${pass}: gain ${gainDb.toFixed(2)} dB, limiter ceiling ${ceilDb.toFixed(2)} dBFS, gain reduction on ${lim.reducedPct.toFixed(2)} % of samples (max ${lim.maxGrDb.toFixed(2)} dB)`);
    const Lg = lim.out;
    const E = Lg.map((c) => {
      const o = new Float32Array(P + 2 * pad);
      for (let i = 0; i < pad; i++) o[i] = c[P - pad + i];
      o.set(c, pad);
      for (let i = 0; i < pad; i++) o[pad + P + i] = c[i];
      return o;
    });
    const eWav = path.join(keepDir, `${t.id}-extended.wav`);
    writeWavF32(eWav, E, SR);
    enc = encode(eWav, outFile, t.bitrate);
    meas = ebur128(outFile);
    console.log(`        encoded: I ${meas.I} LUFS, LRA ${meas.LRA} LU, TP ${meas.TP} dBTP`);
    if (!(meas.TP > cfg.maxTruePeak)) {
      // decoder offset + seam check on the encoded file
      y = decode(outFile, SR, 2);
      const ym = mono(y.ch), em = mono(E);
      let off = { d: 0, r: -2 };
      for (let d = -3000; d <= 3000; d++) {
        const r = xcorr(ym, pad + 4410 + d, pad + 4410, 8820);
        if (r > off.r) off = { d, r };
      }
      const s = pad, e = pad + P, st = stepStats(y.ch[0].subarray(s, e));
      const seamStep = Math.max(...y.ch.map((c) => Math.abs(c[s] - c[e - 1])));
      const seamVsNatural = Math.max(...y.ch.map((c) => Math.abs(c[s] - c[e])));
      console.log(`decoded: ${y.n} frames (${(y.n / SR).toFixed(4)} s; expected ${E[0].length}), decoder offset ${off.d} samples (r ${off.r.toFixed(4)})`);
      console.log(`seam: step across loopEnd->loopStart ${seamStep.toFixed(5)} (typical step median ${st.median.toFixed(5)}, p99 ${st.p99.toFixed(5)}, max ${st.max.toFixed(5)}); |played - natural continuation| ${seamVsNatural.toFixed(5)}`);
      void em;
      break;
    }
    ceilDb -= meas.TP - cfg.maxTruePeak + 0.1;
  }
  const size = fs.statSync(outFile).size;
  console.log(`wrote ${path.relative(ROOT, outFile)} ${(size / 1024).toFixed(0)} KiB with ${enc}`);
  const loopStart = pad / SR, loopEnd = (pad + P) / SR;
  const beatSec = 60 / bpm;
  manifest.tracks[t.id] = {
    file: t.out,
    loopStart: +loopStart.toFixed(6),
    loopEnd: +loopEnd.toFixed(6),
    startAt: +(loopStart + (t.startOffsetBeats || 0) * beatSec).toFixed(6),
    bpm: +bpm.toFixed(4),
    beatOffset: +(loopStart - Math.floor(loopStart / beatSec) * beatSec).toFixed(6),
    beatsPerBar: t.beatsPerBar,
    bars: t.loopBeats / t.beatsPerBar,
    key: t.key || 'C',
    gainDb: t.gainDb ?? 0,
    sampleRate: SR,
    fileDuration: +((P + 2 * pad) / SR).toFixed(6),
    lufs: meas.I,
    truePeak: meas.TP,
    lra: meas.LRA,
    title: t.title,
    author: t.author,
    url: t.url,
    licence: t.licence,
    licenceUrl: t.licenceUrl,
  };
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(`\nmanifest -> ${path.relative(ROOT, manifestPath)}`);
fs.rmSync(tmp, { recursive: true, force: true });
