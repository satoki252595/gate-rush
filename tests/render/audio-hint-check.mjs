// D11: sound interrupted mid-stage (iOS: a drag is not a user gesture, so the AudioContext cannot resume by itself).
// The sound button keeps the honest "?" badge and a one-line hint 「タップで おとを もどす」 shows near it while the stage
// runs silent; a tap anywhere (pointerup) calls unlock() again and the hint disappears once audio runs.
//   node tests/render/audio-hint-check.mjs --url http://localhost:4173/ [--out <dir>]
// Chromium only: the AudioContext is suspended with ctx.suspend() (what an interruption does) and the tap is a real
// touch (page.touchscreen). Chromium is launched with --autoplay-policy=no-user-gesture-required, so this proves the
// wiring (status -> badge + hint, tap -> unlock() -> hint gone, muted -> no hint) but NOT iOS's gesture rule: only a
// real iPhone can show that a tap (and not a drag) is what lets resume() succeed.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4173/');
const OUT = arg('out', path.join(process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2', 'audio-hint'));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails.push(m); };

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
for (const [w, h] of [[375, 549], [440, 796]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?audio-hint-check', { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  await page.evaluate(() => { window.__game.audio.unlock(); window.__dbg.startStage(2); });
  await sleep(2500);
  const hint = () => page.evaluate(() => {
    const e = document.querySelector('[data-hud="sound-hint"]');
    if (!e) return { present: false };
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return { present: true, shown: !e.hasAttribute('hidden') && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05, text: e.textContent, x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const sound = () => page.evaluate(() => ({ status: window.__game.audio.status, state: window.__dbg.audio().state, btn: document.querySelector('[data-hud="sound"]')?.getAttribute('data-sound'), mode: window.__dbg.mode }));
  let s = await sound();
  ok(s.status === 'on' && s.btn === 'on' && !(await hint()).shown, `${w}x${h}: sound running, no hint (${JSON.stringify(s)})`);
  await page.evaluate(() => window.__game.audio.ctx?.suspend?.() ?? window.__game.audio.core?.ctx?.suspend?.());
  await sleep(500);
  s = await sound();
  const hs = await hint();
  ok(s.mode === 'play' && s.btn === 'off', `${w}x${h}: context suspended mid-stage -> "?" badge on the sound button, stage still playing (${JSON.stringify(s)})`);
  ok(hs.shown && hs.text.includes('タップで おとを もどす'), `${w}x${h}: one-line hint shown (${JSON.stringify(hs)})`);
  // the hint must not cover lanes / HUD numbers: compare with the HUD elements
  const clash = await page.evaluate(() => {
    const hr = document.querySelector('[data-hud="sound-hint"]').getBoundingClientRect();
    const hit = [];
    for (const sel of ['[data-hud="hearts"]', '[data-hud="horde"]', '[data-hud="laneclock"]', '[data-hud="sound"]', '[data-hud="menu"]']) {
      const n = document.querySelector(sel);
      if (!n) continue;
      const r = n.getBoundingClientRect();
      if (r.width && r.height && hr.left < r.right && hr.right > r.left && hr.top < r.bottom && hr.bottom > r.top) hit.push(sel);
    }
    return { hit, right: hr.right, vw: innerWidth, h: hr.height };
  });
  ok(clash.hit.length === 0 && clash.right <= clash.vw, `${w}x${h}: hint overlaps no HUD element and stays on screen (${JSON.stringify(clash)})`);
  await page.screenshot({ path: path.join(OUT, `hint-${w}x${h}.png`) });
  // a tap anywhere on the playfield (touch -> pointerup) resumes the context and removes the hint
  await page.touchscreen.tap(Math.round(w / 2), Math.round(h * 0.7));
  await sleep(700);
  s = await sound();
  ok(s.status === 'on' && s.btn === 'on' && !(await hint()).shown, `${w}x${h}: a tap resumed the audio, hint gone (${JSON.stringify(s)})`);
  ok(s.mode === 'play', `${w}x${h}: still playing after the tap`);
  // muted (the player's own choice): no hint
  await page.evaluate(() => { window.__game.audio.setMuted(true); window.__game.audio.ctx?.suspend?.(); });
  await sleep(400);
  ok(!(await hint()).shown, `${w}x${h}: muted by the player -> no hint`);
  ok(errors.length === 0, `${w}x${h}: no page errors ${errors.join('|')}`);
  await ctx.close();
}
await browser.close();
console.log(fails.length ? `\n${fails.length} FAILED` : '\nall passed');
process.exit(fails.length ? 1 : 0);
