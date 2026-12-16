#!/usr/bin/env node
// Rough key / mode estimate (Krumhansl-Kessler profiles on the mean chroma) and spectral balance for a file section.
// usage: node tools/audio/keyinfo.mjs <file> [fromS] [toS]
import { decode, features } from './lib.mjs';

const [file, fromS = '0', toS = '1e9'] = process.argv.slice(2);
const SR = 22050;
const { ch } = decode(file, SR, 1);
const x = ch[0].subarray(Math.floor(parseFloat(fromS) * SR), Math.min(ch[0].length, Math.floor(parseFloat(toS) * SR)));
const F = features(x, SR, 4096, 1024);
const c = new Float64Array(12);
const bands = new Float64Array(6);
for (let f = 0; f < F.nF; f++) {
  const s = F.chroma[f].reduce((a, v) => a + v, 0) || 1;
  for (let k = 0; k < 12; k++) c[k] += F.chroma[f][k] / s;
  for (let k = 0; k < 6; k++) bands[k] += Math.pow(10, F.bands[f][k] / 10);
}
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const corr = (a, b) => {
  const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return n / Math.sqrt(da * db);
};
const res = [];
for (let r = 0; r < 12; r++) {
  const rot = (p) => p.map((_, i) => p[(i - r + 12) % 12]);
  res.push({ key: names[r] + ' major', r: corr(Array.from(c), rot(MAJ)) });
  res.push({ key: names[r] + ' minor', r: corr(Array.from(c), rot(MIN)) });
}
res.sort((a, b) => b.r - a.r);
const tot = bands.reduce((a, v) => a + v, 0);
const labels = ['<150', '150-400', '400-1k', '1-2.5k', '2.5-6k', '>6k'];
console.log(`${file.split('/').pop()} [${fromS}-${toS}s]  key: ${res.slice(0, 3).map((k) => `${k.key} ${k.r.toFixed(2)}`).join(', ')}`);
console.log('  energy share: ' + labels.map((l, i) => `${l} ${(100 * bands[i] / tot).toFixed(1)}%`).join('  '));
