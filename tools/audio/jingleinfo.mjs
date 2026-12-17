#!/usr/bin/env node
// Summarise short jingles/stings: duration, peak/RMS, estimated key + mode, pitch-class contour (dominant pitch class
// per 1/8 of the file) and whether the contour rises. Used to pick a win fanfare / lose sting without listening.
// usage: node tools/audio/jingleinfo.mjs <file>...
import { decode, features } from './lib.mjs';

const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const corr = (a, b) => {
  const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return n / Math.sqrt(da * db || 1);
};
for (const file of process.argv.slice(2)) {
  const SR = 22050;
  const { ch } = decode(file, SR, 1);
  const x = ch[0];
  let pk = 0, e = 0; for (const v of x) { pk = Math.max(pk, Math.abs(v)); e += v * v; }
  const F = features(x, SR, 2048, 256);
  const c = new Array(12).fill(0);
  for (let f = 0; f < F.nF; f++) for (let k = 0; k < 12; k++) c[k] += F.chroma[f][k];
  let best = { k: '', r: -2 };
  for (let r = 0; r < 12; r++) {
    const rot = (p) => p.map((_, i) => p[(i - r + 12) % 12]);
    const a = corr(c, rot(MAJ)), b = corr(c, rot(MIN));
    if (a > best.r) best = { k: NAMES[r] + ' maj', r: a };
    if (b > best.r) best = { k: NAMES[r] + ' min', r: b };
  }
  // contour: spectral centroid per segment of energetic frames (rising = getting brighter / higher)
  const seg = 8, per = Math.max(1, Math.floor(F.nF / seg)), cont = [];
  for (let s = 0; s < seg; s++) {
    const cc = new Array(12).fill(0);
    for (let f = s * per; f < Math.min(F.nF, (s + 1) * per); f++) for (let k = 0; k < 12; k++) cc[k] += F.chroma[f][k];
    const m = cc.indexOf(Math.max(...cc));
    cont.push(Math.max(...cc) > 1e-6 ? NAMES[m] : '-');
  }
  console.log(`${file.split('/').pop().padEnd(22)} ${(x.length / SR).toFixed(2)}s peak ${(20 * Math.log10(pk)).toFixed(1)} dBFS rms ${(10 * Math.log10(e / x.length)).toFixed(1)} key ${best.k} (${best.r.toFixed(2)}) contour ${cont.join(' ')}`);
}
