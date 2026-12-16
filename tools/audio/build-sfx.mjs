#!/usr/bin/env node
// Cut, clean and encode the SFX sample layers listed in tools/audio/sfx.config.json into public/audio/sfx/*.m4a and
// record them (with credits) in public/audio/manifest.json -> sfx. Mono, short, peak-normalised, AAC.
// usage: node tools/audio/build-sfx.mjs [config.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decode, writeWavF32, run, FFMPEG } from './lib.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const cfgPath = process.argv[2] || path.join(ROOT, 'tools/audio/sfx.config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const srcDir = process.env.AUDIO_SRC_DIR || cfg.srcDir;
const SR = cfg.sampleRate;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'grs-sfx-'));
const outDir = path.join(ROOT, cfg.outDir);
fs.mkdirSync(outDir, { recursive: true });
const manifestPath = path.join(ROOT, cfg.manifest);
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { version: 1, tracks: {}, sfx: {} };
manifest.sfx = {};

let total = 0;
for (const s of cfg.samples) {
  const src = path.isAbsolute(s.src) ? s.src : path.join(srcDir, s.src);
  const { ch } = decode(src, SR, 2);
  const n = ch[0].length;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = 0.5 * (ch[0][i] + ch[1][i]);
  let a = Math.round(s.start * SR), b = Math.min(n, a + Math.round(s.dur * SR));
  // trim leading silence (below -50 dBFS relative to the section peak) so the sound starts on the hit
  let pk = 0; for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(x[i]));
  const thr = pk * Math.pow(10, -50 / 20);
  while (a < b && Math.abs(x[a]) < thr) a++;
  a = Math.max(0, a - 32);
  const y = x.slice(a, b);
  const fi = Math.round(s.fadeIn * SR), fo = Math.round(s.fadeOut * SR);
  for (let i = 0; i < y.length; i++) {
    let g = 1;
    if (fi > 0 && i < fi) g *= i / fi;
    if (fo > 0 && i > y.length - fo) g *= Math.max(0, (y.length - i) / fo);
    y[i] *= g;
  }
  let p = 0; for (const v of y) p = Math.max(p, Math.abs(v));
  const g = Math.pow(10, cfg.peakDb / 20) / (p || 1);
  for (let i = 0; i < y.length; i++) y[i] *= g;
  const wav = path.join(tmp, `${s.id}.wav`);
  writeWavF32(wav, [y], SR);
  const out = path.join(outDir, `${s.id}.m4a`);
  try {
    run(FFMPEG, ['-v', 'error', '-y', '-i', wav, '-c:a', 'aac_at', '-b:a', cfg.bitrate, '-ac', '1', out]);
  } catch {
    run(FFMPEG, ['-v', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', cfg.bitrate, '-ac', '1', out]);
  }
  const size = fs.statSync(out).size;
  total += size;
  console.log(`${s.id.padEnd(12)} ${(y.length / SR).toFixed(3)} s  gain ${(20 * Math.log10(g)).toFixed(1)} dB  ${(size / 1024).toFixed(1)} KiB  <- ${path.basename(src)}`);
  manifest.sfx[s.id] = {
    file: `sfx/${s.id}.m4a`, duration: +(y.length / SR).toFixed(4), use: s.use,
    title: s.title, author: s.author, url: s.url, licence: s.licence, licenceUrl: s.licenceUrl,
  };
}
console.log(`total ${(total / 1024).toFixed(1)} KiB`);
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });
