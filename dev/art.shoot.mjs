// Renders the game's visual assets in-engine (dev/art.ts) with Playwright + Chromium and writes them to public/.
// Reproducible: the scenes are deterministic (seeded noise, fixed time).
//   npx vite --port 5195 &            (any server that serves dev/art.html with TS: the vite dev server)
//   node dev/art.shoot.mjs [--url http://localhost:5195/dev/art.html] [--out public] [--preview .scratch/dir] [--only title]
// Outputs (relative to --out):
//   art/title-diorama.jpg   1080x1920 portrait title diorama (cover-cropped by the title screen), <= 300 KB
//   art/emblem-win.jpg      400x400 cheering snowman (win screen emblem)
//   art/emblem-lose.jpg     400x400 sad snowman (lose screen emblem)
//   icons/icon-512.png, icons/icon-192.png, icons/apple-touch-icon.png (180), icons/favicon.png (64, face close-up)
//   icons/icon-maskable-512.png (content inside the 80 % safe circle)
// --preview DIR writes the same files into DIR instead (and leaves public/ alone).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:5195/dev/art.html');
const OUT = arg('preview', arg('out', 'public'));
const ONLY = arg('only', '');
const EXTRA = arg('qs', '');

const jobs = [
  { name: 'title', qs: 'scene=title', vw: 360, vh: 640, dpr: 3, files: [{ f: 'art/title-diorama.jpg', mime: 'image/jpeg', w: 1080, h: 1920, maxKB: 300 }] },
  { name: 'win', qs: 'scene=win', vw: 400, vh: 400, dpr: 2, files: [{ f: 'art/emblem-win.jpg', mime: 'image/jpeg', w: 400, h: 400, q: 0.88 }] },
  { name: 'lose', qs: 'scene=lose', vw: 400, vh: 400, dpr: 2, files: [{ f: 'art/emblem-lose.jpg', mime: 'image/jpeg', w: 400, h: 400, q: 0.88 }] },
  {
    name: 'icon', qs: 'scene=icon', vw: 512, vh: 512, dpr: 2,
    files: [
      { f: 'icons/icon-512.png', mime: 'image/png', w: 512, h: 512 },
      { f: 'icons/icon-192.png', mime: 'image/png', w: 192, h: 192 },
      { f: 'icons/apple-touch-icon.png', mime: 'image/png', w: 180, h: 180 },
    ],
  },
  { name: 'favicon', qs: 'scene=icon&fav=1', vw: 256, vh: 256, dpr: 2, files: [{ f: 'icons/favicon.png', mime: 'image/png', w: 64, h: 64 }] },
  { name: 'maskable', qs: 'scene=icon&pad=1', vw: 512, vh: 512, dpr: 2, files: [{ f: 'icons/icon-maskable-512.png', mime: 'image/png', w: 512, h: 512 }] },
];

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
for (const j of jobs) {
  if (ONLY && !ONLY.split(',').includes(j.name)) continue;
  const ctx = await browser.newContext({ viewport: { width: j.vw, height: j.vh }, deviceScaleFactor: j.dpr });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(`${URL}?${j.qs}${EXTRA ? '&' + EXTRA : ''}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  for (const f of j.files) {
    let q = f.q ?? 0.9;
    let data, bytes;
    for (;;) {
      data = await page.evaluate(({ mime, q, w, h }) => window.__capture(mime, q, w, h), { mime: f.mime, q, w: f.w, h: f.h });
      bytes = Buffer.from(data.split(',')[1], 'base64');
      if (!f.maxKB || bytes.length <= f.maxKB * 1024 || q <= 0.5) break;
      q = +(q - 0.04).toFixed(2);
    }
    const file = path.join(OUT, f.f);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    console.log(`${j.name}: ${file} ${f.w}x${f.h} ${Math.round(bytes.length / 1024)} KB${f.mime === 'image/jpeg' ? ` (q ${q})` : ''}`);
  }
  for (const l of logs) console.log('   ', l);
  await ctx.close();
}
await browser.close();
