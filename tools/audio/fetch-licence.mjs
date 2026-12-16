#!/usr/bin/env node
// Render a (possibly JS-driven) track page in headless Chromium and print the lines that mention a licence,
// so the licence statement can be quoted in CREDITS.md. Nothing from the page is executed outside the browser sandbox.
// usage: node tools/audio/fetch-licence.mjs <url> [more urls...]
import { chromium } from 'playwright';

const urls = process.argv.slice(2);
if (!urls.length) { console.error('usage: fetch-licence.mjs <url>...'); process.exit(1); }
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const url of urls) {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const text = await page.evaluate(() => document.body.innerText);
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    const title = lines.find((l) => /^".*"/.test(l)) || (await page.title());
    console.log(`== ${url}\n   page: ${title}`);
    lines.forEach((l, i) => {
      if (/licen[cs]e|creative ?commons|CC0|CC-BY|CC BY|public domain|attribution/i.test(l)) console.log(`   ${i}: ${l}`);
    });
  }
} finally {
  await browser.close();
}
