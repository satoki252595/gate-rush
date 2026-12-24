// Screenshot the GDD 13.3 reference frame with Playwright (Chromium).
// usage: node dev/ref-frame.shoot.mjs [baseUrl] [outDir] [tag]
//   baseUrl default http://localhost:5181/dev/ref-frame.html, outDir default .scratch/gamebot-qa/v2/render
// Writes ref-frame-375x549.png, ref-frame-402x714.png, ref-frame-t0-375x549.png (+ QA extras) to outDir.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:5181/dev/ref-frame.html';
const out = process.argv[3] || (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/render';
const tag = process.argv[4] || '';
const extras = process.argv.includes('--extras');
fs.mkdirSync(out, { recursive: true });

const shots = [
  { name: 'ref-frame-375x549', w: 375, h: 549, qs: '' },
  { name: 'ref-frame-402x714', w: 402, h: 714, qs: '' },
  { name: 'ref-frame-t0-375x549', w: 375, h: 549, qs: '?t=0' },
];
if (extras) {
  shots.push(
    { name: 'qa-walls-375x549', w: 375, h: 549, qs: '?walls=1&hud=0' },
    { name: 'qa-nohud-375x549', w: 375, h: 549, qs: '?hud=0&thumb=1' },
    { name: 'qa-ready-375x549', w: 375, h: 549, qs: '?ready=1&face=cheer' },
    { name: 'qa-t0-402x714', w: 402, h: 714, qs: '?t=0' },
    { name: 'qa-430x932', w: 430, h: 932, qs: '' },
  );
}

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(base + s.qs, { waitUntil: 'load' });
  try {
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 20000 });
  } catch {
    console.log(`${s.name}: NOT READY`);
  }
  await page.waitForTimeout(300);
  const file = path.join(out, `${s.name}${tag}.png`);
  await page.screenshot({ path: file });
  if (process.argv.includes('--crop') && s.name === 'ref-frame-375x549') {
    // detail crops at full device resolution: cannon + gate row, and the far field / horde
    await page.screenshot({ path: path.join(out, `crop-cannon${tag}.png`), clip: { x: 60, y: 250, width: 200, height: 190 } });
    await page.screenshot({ path: path.join(out, `crop-horde${tag}.png`), clip: { x: 30, y: 90, width: 320, height: 160 } });
    await page.screenshot({ path: path.join(out, `crop-fort${tag}.png`), clip: { x: 0, y: 400, width: 375, height: 149 } });
  }
  const stats = await page.evaluate(() => window.__stats);
  // keep each PNG under ~1.5 MB: re-encode smaller through a canvas (high-quality smoothing) until it fits
  const orig = fs.readFileSync(file).toString('base64');
  for (let k = 0.92; fs.statSync(file).size > 1.5e6 && k > 0.4; k -= 0.04) {
    const b64 = orig;
    const shrunk = await page.evaluate(async ({ b64, k }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/png').split(',')[1];
    }, { b64, k });
    fs.writeFileSync(file, Buffer.from(shrunk, 'base64'));
  }
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(`${s.name}: ${file} (${kb} KB) stats=${JSON.stringify(stats)}`);
  for (const l of logs) if (!l.includes('ref-frame stats')) console.log('   ', l);
  await ctx.close();
}
await browser.close();
