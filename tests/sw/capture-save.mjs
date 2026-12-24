// U1: play a build for real (debug fast-forward of the scripted player, real clicks for the menus) and keep what it wrote
// to localStorage - the practice and stage 1 won, the sound muted. Used once on the live build 2037494cd37b to make the
// unit-test fixture tests/fixtures/save-2037494cd37b.json (the save a phone of today holds).
//   node tests/sw/capture-save.mjs --dist <build> --out <file.json> [--port 5323]
import { chromium } from 'playwright';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { startSwapServer } from './swap-server.mjs';

const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const DIST = resolve(opt('dist')), OUT = resolve(opt('out')), PORT = Number(opt('port', 5323));
const server = await startSwapServer({ port: PORT, v1: DIST, v2: DIST, start: 'v1' });
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 390, height: 700 } })).newPage();
const url = `http://localhost:${PORT}/gate-rush/?dbg=1`;
await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.goto(url);
await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
const build = await page.evaluate(() => document.querySelector('meta[name="gr-build"]').content);
const play = async (stage, seed) => page.evaluate(([st, sd]) => { const d = window.__dbg; d.startStage(st, sd, false); for (let i = 0; i < 60 && !d.state().over; i++) d.ff(5, 'plan'); return { over: d.state().over, win: d.game.ses.s.win }; }, [stage, seed]);
const r0 = await play(0, 1203);
await page.waitForTimeout(1800);
const r1 = await play(1, 1203);
await page.waitForTimeout(1800);
await page.evaluate(() => window.__dbg.title());
await page.waitForTimeout(300);
// the speaker button lives on the HUD (in a stage): mute it there for real
await page.evaluate(() => window.__dbg.startStage(2, 5, true));
await page.click('#snd');
await page.evaluate(() => window.__dbg.title());
const ls = await page.evaluate(() => ({ save: localStorage.getItem('gr-v3-save'), telemetry: localStorage.getItem('gr-v3-telemetry') }));
fs.writeFileSync(OUT, JSON.stringify({ build, written: new Date().toISOString(), runs: { practice: r0, stage1: r1 }, 'gr-v3-save': ls.save, 'gr-v3-telemetry': ls.telemetry }, null, 1) + '\n');
console.log(build, r0, r1, ls.save);
await browser.close();
server.close();
