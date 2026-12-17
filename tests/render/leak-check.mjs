// E15 GPU leak check on the REAL built game in Chromium: renderer.info.memory (geometries / textures) must stay
// flat over repeated stage starts (every retry / next stage / daily calls GameRenderer.setStage).
//   npx vite build --outDir <dir> && npx vite preview --outDir <dir> --port 4194 &
//   node tests/render/leak-check.mjs [--url http://localhost:4194/] [--n 10]
// Exits 1 when the same stage, started again 5 starts later, holds more than a small constant of extra
// geometries / textures, or when the last start holds more than the first start of the same stage.
import { chromium } from 'playwright';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4194/');
const N = Math.max(10, +arg('n', 10));
const TOL_GEO = 2, TOL_TEX = 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails.push(msg); };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL + '?leak-check', { waitUntil: 'load' });
await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });

const mem = () => page.evaluate(() => {
  const r = window.__dbg.state().render;
  const m = r && r.memory ? r.memory : window.__game.r.gl.info.memory; // fallback for builds without stats().memory
  return { geometries: m.geometries, textures: m.textures, exposed: !!(r && r.memory) };
});

const rows = [];
// stage sequence 1..5, 1..5 (+ more cycles with --n): each start renders ~0.5 s so every resource is uploaded
for (let k = 0; k < N; k++) {
  const id = (k % 5) + 1;
  await page.evaluate((n) => window.__dbg.startStage(n), id);
  await sleep(550);
  const m = await mem();
  rows.push({ k, id, ...m });
  console.log(`start ${String(k + 1).padStart(2)}  stage ${id}  geometries ${String(m.geometries).padStart(4)}  textures ${String(m.textures).padStart(3)}`);
}
ok(rows[0].exposed, 'GameRenderer.stats().memory is exposed through __dbg.state().render');
for (let k = 5; k < rows.length; k++) {
  const a = rows[k - 5], b = rows[k];
  ok(b.geometries - a.geometries <= TOL_GEO && b.textures - a.textures <= TOL_TEX,
    `stage ${b.id}: start ${k + 1} vs start ${k - 4}: geometries ${a.geometries} -> ${b.geometries}, textures ${a.textures} -> ${b.textures} (tolerance +${TOL_GEO} / +${TOL_TEX})`);
}
const g = rows.map((r) => r.geometries), t = rows.map((r) => r.textures);
console.log(`range over ${rows.length} starts: geometries ${Math.min(...g)}..${Math.max(...g)}, textures ${Math.min(...t)}..${Math.max(...t)}`);
ok(Math.max(...t) - Math.min(...t) <= 2, `textures flat over all starts (spread ${Math.max(...t) - Math.min(...t)} <= 2)`);
ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
await browser.close();
console.log(`\n${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}`);
process.exitCode = fails.length ? 1 : 0;
