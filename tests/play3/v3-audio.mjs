// Gate Rush v3 P2: the sound path in a real browser (Chromium, autoplay allowed only after the first click as on a
// phone): title tap unlocks and starts the music, play fires cues, FEVER / danger cross to the second track, pause
// lowers, a loss plays its cadence. Reads __dbg.audio() (the live engine's debug()). Cannot judge loudness by ear.
// node tests/play3/v3-audio.mjs   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium } from 'playwright';

const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
const WIN0 = JSON.parse(process.env.WIN_PARAMS || '{}');
const WIN = Object.keys(WIN0).length ? WIN0 : undefined;
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 402, height: 714 } })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
const A = () => page.evaluate(() => { const a = window.__dbg.audio(); return { state: a.state, track: a.track, playing: a.playing, status: a.status, mix: a.mix, mixTarget: a.mixTarget, paused: a.paused, sfx: a.sfx, buffers: a.buffers, errors: a.errors }; });
const out = { beforeTap: await A() };
await page.click('#b-start');
await page.waitForTimeout(1500);
out.afterTitleTap = await A();
await page.evaluate((p) => window.__dbg.startStage(1, 1203, true, p), WIN);
await page.mouse.move(201, 520); await page.mouse.down();
await page.waitForTimeout(3000);
out.playing3s = await A();
// fast-forward to FEVER (no audio during ff), then watch the music cross to the second track
for (let i = 0; i < 300; i++) { const s = await page.evaluate(() => window.__dbg.ff(0.2)); if (s.sim.fever.active || s.over) break; }
await page.waitForTimeout(1500);
out.inFever = await A();
await page.mouse.up();
await page.click('#pause');
await page.waitForTimeout(400);
out.paused = await A();
await page.click('#b-resume');
// a loss (a novice holding the centre gate): pinch when the red line is low, then the lose cadence
await page.evaluate(() => window.__dbg.startStage(1, 2202, false));
for (let i = 0; i < 120; i++) { const s = await page.evaluate(() => window.__dbg.ff(0.5, 'hold')); if (s.over || s.sim.front.f < 0.2) break; }
await page.waitForTimeout(800);
out.nearLoss = await A();
await page.evaluate(() => window.__dbg.ff(80, 'hold'));
await page.waitForTimeout(1200);
out.afterLoss = await A();
out.errors = errs;
console.log(JSON.stringify(out, null, 1));
await browser.close();
