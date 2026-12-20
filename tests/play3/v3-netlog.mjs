// R1 A5: no request leaves the site. One full session on the release build - first launch, the practice played to its
// result, stage 1 played to its result, the stage select, the credits and back, pause / resume, the sound button -
// with every request of the page AND of its service worker logged; every URL must be on the page's own origin
// (data: / blob: allowed). Writes <outdir>/<browser>-netlog.json.
// node tests/play3/v3-netlog.mjs <outdir> [browser] [base=http://localhost:5196/gate-rush/]
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/netlog';
const br = process.argv[3] || 'chromium';
const base = process.argv[4] || 'http://localhost:5196/gate-rush/';
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 700 }, ...(br === 'chromium' ? { serviceWorkers: 'allow' } : {}) });
const reqs = [];
const origin = new URL(base).origin;
ctx.on('request', (r) => reqs.push({ url: r.url(), type: r.resourceType(), sw: !!(r.serviceWorker && r.serviceWorker()), frame: (() => { try { return r.frame() ? (r.frame().parentFrame() ? 'iframe' : 'page') : 'worker'; } catch { return 'worker'; } })() }));
const p = await ctx.newPage();
const errs = [];
p.on('pageerror', (e) => errs.push(String(e)));
// (the debug flag only speeds the session up - autoplay; it adds no requests of its own)
await p.goto(base + '?dbg=1', { waitUntil: 'load' });
await p.evaluate(() => localStorage.clear());
await p.goto(base + '?dbg=1', { waitUntil: 'load' });
await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
const steps = [];
const at = (s) => steps.push({ s, n: reqs.length });
at('title');
await p.click('#b-start'); await sleep(400);
await p.mouse.move(195, 520); await p.mouse.down(); await sleep(500);
await p.evaluate(() => window.__dbg.autoplay(true, 'plan'));
await p.mouse.up();
await p.waitForFunction(() => document.getElementById('scr-result').classList.contains('on'), null, { timeout: 150000 });
at('practice result');
await sleep(800);
await p.click('#r-next'); await sleep(600);
await p.mouse.move(195, 520); await p.mouse.down(); await sleep(400); await p.mouse.up();
await p.evaluate(() => window.__dbg.autoplay(true, 'plan'));
await sleep(3000);
await p.click('#snd').catch(() => {}); await sleep(300); await p.click('#snd').catch(() => {}); at('sound button x2');
await sleep(2000);
await p.click('#pause').catch(() => {}); await sleep(600); at('paused');
await p.click('#b-resume').catch(() => {}); await sleep(300);
await p.mouse.move(195, 520); await p.mouse.down(); await sleep(300); await p.mouse.up();
await p.waitForFunction(() => document.getElementById('scr-result').classList.contains('on'), null, { timeout: 180000 });
at('stage 1 result');
await sleep(800);
await p.click('#r-sel').catch(() => {}); await sleep(800); at('select');
await p.evaluate(() => window.__dbg.title()); await sleep(500);
await p.click('#b-credits'); await sleep(2500); at('credits');
await p.click('#b-credits-back'); await sleep(600); at('back to the title');
await p.screenshot({ path: `${out}/${br}-netlog-end.png` });
const foreign = reqs.filter((r) => !r.url.startsWith(origin) && !/^(data|blob):/.test(r.url));
const byType = {};
for (const r of reqs) byType[r.type] = (byType[r.type] || 0) + 1;
const rec = { browser: br, origin, requests: reqs.length, foreign, byType, steps, errors: errs, urls: [...new Set(reqs.map((r) => r.url.replace(origin, '')))].sort() };
fs.writeFileSync(`${out}/${br}-netlog.json`, JSON.stringify({ ...rec, log: reqs }, null, 1));
console.log(JSON.stringify({ browser: br, requests: reqs.length, foreign: foreign.length, byType, steps, errors: errs.length, urls: rec.urls }));
await browser.close();
process.exit(foreign.length || errs.length ? 1 : 0);
