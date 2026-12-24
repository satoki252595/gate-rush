// U1.1 B5: stage 3's snow at the same moment on two builds, at 2x (a phone: must look as in U1) and at 1x (flakes no longer
// double size). Crops of the field. node tests/play3/u11-snow.mjs --a <build> --b <build> --out <dir> [--port 5347]
import { chromium } from 'playwright';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { startSwapServer } from '../sw/swap-server.mjs';
const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const OUT = resolve(opt('out', '.scratch/u11-snow')); fs.mkdirSync(OUT, { recursive: true });
const PORT = Number(opt('port', 5347));
const server = await startSwapServer({ port: PORT, v1: resolve(opt('a')), v2: resolve(opt('b')), start: 'v1' });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const rec = {};
for (const [tag, which] of [['u1', 'v1'], ['u1-1', 'v2']]) {
  await fetch(`http://localhost:${PORT}/__swap?to=${which}`);
  for (const dsf of [2, 1]) {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 549 }, deviceScaleFactor: dsf });
    const p = await ctx.newPage();
    await p.goto(`http://localhost:${PORT}/gate-rush/?dbg=1&b=${tag}`);
    await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
    await p.evaluate(() => { const d = window.__dbg; d.startStage(3, 1203, false); d.ff(18, 'plan'); d.freeze(true); });
    await p.waitForTimeout(1500);
    rec[`${tag}-${dsf}x`] = await p.evaluate(() => ({ build: document.querySelector('meta[name="gr-build"]').content, dpr: window.__dbg.game.scene.gl.getPixelRatio() }));
    await p.screenshot({ path: join(OUT, `snow-${tag}-${dsf}x.png`) });
    await ctx.close();
  }
}
fs.writeFileSync(join(OUT, 'snow.json'), JSON.stringify(rec, null, 1));
console.log(JSON.stringify(rec));
await browser.close(); server.close();
