// Compose PNGs into one contact sheet (rendered by Chromium): node contact-sheet.mjs out.png img1.png img2.png ...
import { chromium } from 'playwright';
import fs from 'node:fs';

const [out, ...imgs] = process.argv.slice(2);
const b64 = imgs.map((f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.setContent(`<body style="margin:0;background:#222;display:flex;gap:8px;padding:8px;align-items:flex-start">${b64.map((s) => `<img src="${s}" style="height:880px">`).join('')}</body>`);
await page.waitForTimeout(300);
const w = await page.evaluate(() => document.body.scrollWidth);
await page.setViewportSize({ width: w, height: 900 });
await page.screenshot({ path: out });
await browser.close();
