// Screenshot the stage gallery (dev/stages.html) at 375x549 (dsf 3) with Playwright.
// usage: node dev/stages.shoot.mjs [baseUrl] [outDir] [filter]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://localhost:5181/dev/stages.html';
const out = process.argv[3] || (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/render/phase2';
const filter = process.argv[4] || '';
fs.mkdirSync(out, { recursive: true });

const shots = [
  ['s1-mid', '?stage=1&scene=mid'],
  ['s2-mid', '?stage=2&scene=mid'],
  ['s3-mid', '?stage=3&scene=mid'],
  ['s4-mid', '?stage=4&scene=mid'],
  ['s5-mid', '?stage=5&scene=mid'],
  ['s5-x999', '?stage=5&scene=x999'],
  ['s1-fever', '?stage=1&scene=fever'],
  ['s1-stomp', '?stage=1&scene=stomp'],
  ['s1-lose', '?stage=1&scene=lose'],
  ['s1-win', '?stage=1&scene=win'],
  ['s1-intro-0', '?stage=1&scene=intro&at=0'],
  ['s1-intro-mid', '?stage=1&scene=intro&at=42'],
  ['s1-title', '?stage=1&scene=title&steps=30'],
  ['s2-rage', '?stage=2&scene=rage'],
  ['s4-surge', '?stage=4&scene=surge'],
  ['camtest', '?stage=1&scene=camtest&hud=0'],
  ['s4-intro', '?stage=4&scene=intro&at=0'],
  ['s5-intro', '?stage=5&scene=intro&at=0'],
  ['s2-intro', '?stage=2&scene=intro&at=0'],
  ['s3-intro', '?stage=3&scene=intro&at=0'],
  ['bench-x999', '?stage=5&scene=x999&bench=1'],
  ['bench-fever', '?stage=1&scene=fever&bench=1'],
].filter(([n]) => !filter || n.includes(filter));
const W = Number(process.env.W || 375), H = Number(process.env.H || 549);

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, qs] of shots) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(base + qs, { waitUntil: 'load' });
  try { await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 }); } catch { console.log(`${name}: NOT READY`); }
  await page.waitForTimeout(150);
  const file = path.join(out, `${name}${W !== 375 ? `-${W}x${H}` : ''}.png`);
  await page.screenshot({ path: file });
  const stats = await page.evaluate(() => window.__stats);
  console.log(`${name}: ${Math.round(fs.statSync(file).size / 1024)} KB ${JSON.stringify(stats)}`);
  for (const l of logs.slice(0, 6)) console.log('   ', l);
  await ctx.close();
}
await browser.close();
