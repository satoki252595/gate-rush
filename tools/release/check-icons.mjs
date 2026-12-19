// R1.2: the shipped icons are edge to edge and at full colour depth. For each icon PNG: its size; its PNG header is
// 8-bit truecolour RGB (colour type 2: no palette, no alpha); no row or column is a flat fill (a padding strip: every
// pixel of the line within 2 levels of each other in all three channels, or the whole line in 4 colours or fewer - two
// fills meeting at a step, as the R1.1 icon's side strips were); more than 16 levels in each channel and not
// all of them multiples of 17 (a 4-bit reduction). Exits 1 on any failure.
//   node tools/release/check-icons.mjs [dir=public]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] || 'public';
const FILES = [['icons/icon-512.png', 512], ['icons/icon-maskable-512.png', 512], ['icons/icon-192.png', 192], ['icons/apple-touch-icon.png', 180], ['icons/favicon.png', 64]];
let bad = 0;
for (const [f, n] of FILES) {
  const p = join(dir, f);
  const head = fs.readFileSync(p).subarray(0, 33);
  const w = head.readUInt32BE(16), h = head.readUInt32BE(20), depth = head[24], ctype = head[25];
  const px = execFileSync('magick', [p, '-depth', '8', 'rgb:-'], { maxBuffer: 64 << 20 });
  const at = (x, y, c) => px[(y * w + x) * 3 + c];
  const flat = (line) => {
    const cols = new Set(); for (const [x, y] of line) { cols.add((at(x, y, 0) << 16) | (at(x, y, 1) << 8) | at(x, y, 2)); if (cols.size > 4) break; }
    return cols.size <= 4 || [0, 1, 2].every((c) => { let lo = 255, hi = 0; for (const [x, y] of line) { const v = at(x, y, c); if (v < lo) lo = v; if (v > hi) hi = v; } return hi - lo <= 2; });
  };
  const flatCols = [], flatRows = [];
  for (let x = 0; x < w; x++) if (flat(Array.from({ length: h }, (_, y) => [x, y]))) flatCols.push(x);
  for (let y = 0; y < h; y++) if (flat(Array.from({ length: w }, (_, x) => [x, y]))) flatRows.push(y);
  const levels = [0, 1, 2].map((c) => { const s = new Set(); for (let i = c; i < px.length; i += 3) s.add(px[i]); return s; });
  const all17 = levels.every((s) => [...s].every((v) => v % 17 === 0));
  const ok = w === n && h === n && depth === 8 && ctype === 2 && !flatCols.length && !flatRows.length && levels.every((s) => s.size > 16) && !all17;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${f}: ${w}x${h}, ${depth}-bit, colour type ${ctype}${ctype === 2 ? ' (RGB)' : ''}; flat columns ${flatCols.length}${flatCols.length ? ' [' + flatCols.slice(0, 8).join(',') + ']' : ''}, flat rows ${flatRows.length}${flatRows.length ? ' [' + flatRows.slice(0, 8).join(',') + ']' : ''}; levels R/G/B ${levels.map((s) => s.size).join('/')}${all17 ? ' (all multiples of 17)' : ''}`);
}
process.exitCode = bad ? 1 : 0;
