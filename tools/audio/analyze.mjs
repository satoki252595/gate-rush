#!/usr/bin/env node
// Analyse a music file to choose a clean loop: fits the beat grid near a BPM hint, guesses the downbeat,
// prints a per-bar energy table and ranks bar-aligned loop windows by how similar the music right after the loop end
// is to the music right after the loop start (that is what the seam crossfade has to hide).
//
// usage: node tools/audio/analyze.mjs <file> <bpmHint> [--bars 16,24,32,48] [--from s] [--to s] [--top 15] [--beatsPerBar 4]
import { decode, features, fitGrid, gridScore } from './lib.mjs';

const args = process.argv.slice(2);
if (args.length < 2) { console.error('usage: analyze.mjs <file> <bpmHint> [--bars 16,32] [--from s] [--to s]'); process.exit(1); }
const file = args[0], hint = parseFloat(args[1]);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const barsList = opt('bars', '16,24,32,40,48').split(',').map(Number);
const from = parseFloat(opt('from', '0')), to = parseFloat(opt('to', '1e9'));
const top = parseInt(opt('top', '15'), 10);
const bpb = parseInt(opt('beatsPerBar', '4'), 10);

const SR = 22050;
const { ch } = decode(file, SR, 1);
const x = ch[0];
const F = features(x, SR, 2048, 128);
const fps = SR / F.hop;
const g = fitGrid(F, hint, 1.0);
const beat = 60 / g.bpm;
console.log(`file ${file}\nfitted bpm ${g.bpm.toFixed(2)} (hint ${hint}), first-beat offset ${g.offset.toFixed(4)} s, grid score ${g.score.toFixed(3)} (exact-hint score ${gridScore(F, hint, g.offset).toFixed(3)})`);

// per-beat features
const nBeats = Math.floor((x.length / SR - g.offset) / beat);
const beatFeat = [];
for (let b = 0; b < nBeats; b++) {
  const t0 = g.offset + b * beat, f0 = Math.floor(t0 * fps), f1 = Math.min(F.nF, Math.floor((t0 + beat) * fps));
  const c = new Float32Array(12), bd = new Float32Array(6); let on = 0, n = 0;
  for (let f = f0; f < f1; f++) { for (let k = 0; k < 12; k++) c[k] += F.chroma[f][k]; for (let k = 0; k < 6; k++) bd[k] += F.bands[f][k]; on += F.onset[f]; n++; }
  const cs = Math.sqrt(c.reduce((s, v) => s + v * v, 0)) || 1;
  for (let k = 0; k < 12; k++) c[k] /= cs;
  for (let k = 0; k < 6; k++) bd[k] /= Math.max(1, n);
  // rms
  let e = 0; const s0 = Math.floor(t0 * SR), s1 = Math.min(x.length, Math.floor((t0 + beat) * SR));
  for (let i = s0; i < s1; i++) e += x[i] * x[i];
  beatFeat.push({ t: t0, chroma: c, bands: bd, onset: on / Math.max(1, n), rms: 10 * Math.log10(e / Math.max(1, s1 - s0) + 1e-12) });
}
// downbeat phase: chroma novelty + low-band onset at candidate bar lines
const cdist = (a, b) => { let s = 0; for (let k = 0; k < 12; k++) s += a[k] * b[k]; return 1 - s; };
const phaseScore = [];
for (let p = 0; p < bpb; p++) {
  let s = 0, n = 0;
  for (let b = p + 1; b < nBeats; b += bpb) { s += cdist(beatFeat[b - 1].chroma, beatFeat[b].chroma) + 0.02 * beatFeat[b].onset; n++; }
  phaseScore.push(s / Math.max(1, n));
}
const phase = phaseScore.indexOf(Math.max(...phaseScore));
console.log(`downbeat phase scores ${phaseScore.map((v) => v.toFixed(3)).join(' ')} -> phase ${phase} (bar 0 starts at ${(g.offset + phase * beat).toFixed(4)} s)`);
const bar0 = g.offset + phase * beat, barLen = beat * bpb;
const nBars = Math.floor((x.length / SR - bar0) / barLen);

// per-bar table
const barFeat = [];
for (let k = 0; k < nBars; k++) {
  const bs = beatFeat.slice(phase + k * bpb, phase + (k + 1) * bpb);
  const rms = 10 * Math.log10(bs.reduce((s, v) => s + Math.pow(10, v.rms / 10), 0) / bs.length);
  const low = bs.reduce((s, v) => s + v.bands[0] + v.bands[1], 0) / (2 * bs.length);
  const hi = bs.reduce((s, v) => s + v.bands[4] + v.bands[5], 0) / (2 * bs.length);
  const on = bs.reduce((s, v) => s + v.onset, 0) / bs.length;
  barFeat.push({ k, t: bar0 + k * barLen, rms, low, hi, on, beats: bs });
}
const maxRms = Math.max(...barFeat.map((b) => b.rms));
console.log('\nbar  time    rms(dB) low  high onset  ' );
for (const b of barFeat) {
  const bar = '#'.repeat(Math.max(0, Math.round((b.rms - maxRms + 30) / 1.0)));
  console.log(`${String(b.k).padStart(3)} ${b.t.toFixed(2).padStart(7)} ${b.rms.toFixed(1).padStart(6)} ${b.low.toFixed(0).padStart(4)} ${b.hi.toFixed(0).padStart(4)} ${b.on.toFixed(2).padStart(5)}  ${bar}`);
}

// loop candidates
const bdist = (a, b) => {
  let d = 0;
  for (let i = 0; i < a.beats.length && i < b.beats.length; i++) {
    d += cdist(a.beats[i].chroma, b.beats[i].chroma);
    let e = 0; for (let k = 0; k < 6; k++) e += Math.abs(a.beats[i].bands[k] - b.beats[i].bands[k]); d += e / 60;
  }
  return d / a.beats.length;
};
const cands = [];
for (const N of barsList) {
  for (let A = 0; A + N + 1 < nBars; A++) {
    const B = A + N;
    if (barFeat[A].t < from || barFeat[B + 1].t > to) continue;
    // similarity of the bar after the seam (A vs B) and of the bar before it (A-1 vs B-1)
    const after = bdist(barFeat[A], barFeat[B]);
    const before = A > 0 ? bdist(barFeat[A - 1], barFeat[B - 1]) : 1;
    // the loop body should be loud and steady: penalise quiet bars inside
    let minR = 99, meanR = 0;
    for (let k = A; k < B; k++) { minR = Math.min(minR, barFeat[k].rms); meanR += barFeat[k].rms / N; }
    const quiet = Math.max(0, maxRms - 6 - minR) / 6;
    const score = after + 0.5 * before + 0.3 * quiet;
    cands.push({ N, A, B, tA: barFeat[A].t, tB: barFeat[B].t, after, before, minR, meanR, score });
  }
}
cands.sort((a, b) => a.score - b.score);

// optional bar self-similarity matrix: --ssm a,b prints bars a..b (digit = distance bucket, '.' = near-identical)
const ssm = opt('ssm', '');
if (ssm) {
  const [s0, s1] = ssm.split(',').map(Number);
  console.log(`\nself-similarity bars ${s0}..${s1} ('.' < 0.06 < ':' < 0.12 < '+' < 0.2 < '-' < 0.3 < ' ')`);
  for (let i = s0; i <= Math.min(s1, nBars - 1); i++) {
    let row = '';
    for (let j = s0; j <= Math.min(s1, nBars - 1); j++) {
      const d = bdist(barFeat[i], barFeat[j]);
      row += d < 0.06 ? '.' : d < 0.12 ? ':' : d < 0.2 ? '+' : d < 0.3 ? '-' : ' ';
    }
    console.log(`${String(i).padStart(3)} ${row}`);
  }
}
console.log(`\nbest loop windows (bar length ${barLen.toFixed(4)} s):`);
for (const c of cands.slice(0, top)) {
  console.log(`N=${String(c.N).padStart(2)} bars  A=bar ${String(c.A).padStart(3)} @ ${c.tA.toFixed(3)} s  B=bar ${String(c.B).padStart(3)} @ ${c.tB.toFixed(3)} s  len ${(c.tB - c.tA).toFixed(2)} s  after ${c.after.toFixed(3)} before ${c.before.toFixed(3)}  minRms ${c.minR.toFixed(1)} meanRms ${c.meanR.toFixed(1)}  score ${c.score.toFixed(3)}`);
}
