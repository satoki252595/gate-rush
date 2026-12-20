// U1: one picture per item of the judges' list (A1-A6), the same states on any build (the live one = "before", this
// branch = "after"), driven through the debug API (?dbg=1). Serves the build itself under /gate-rush/ (Pages layout).
//   node tests/play3/u1-shots.mjs --dist <build dir> --out <dir> [--tag before|after] [--sizes 375x549,402x714,440x796]
//        [--port 5321] [--browser chromium|webkit] [--only a1,a2,...]
// Writes <out>/<tag>-<size>-<item>.png and <out>/<tag>-<size>.json (what each state measured).
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { startSwapServer } from '../sw/swap-server.mjs';

const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const DIST = resolve(opt('dist', 'dist'));
const OUT = resolve(opt('out', '.scratch/u1-shots'));
const TAG = opt('tag', 'after');
const SIZES = opt('sizes', '375x549,402x714,440x796').split(',');
const PORT = Number(opt('port', 5321));
const BR = opt('browser', 'chromium');
const ONLY = opt('only', '') ? opt('only').split(',') : null;
const URL0 = `http://localhost:${PORT}/gate-rush/?dbg=1`;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (k) => !ONLY || ONLY.includes(k);

// a player who knows the game (practice done, every first-time tip seen, three squads answered)
const SEEN = Object.fromEntries(['aim', 'dug', 'goldHit', 'ghostRun', 'glow', 'horn', 'hornLine', 'fever', 'swTip1', 'swTip2',
  'l_aim', 'l_dig', 'l_glow', 'l_squad', 'l_aimFever', 'l_fever', 'l_stall'].map((k) => [k, true]));
const VETERAN = { v: 1, stars: [3, 2, 1, 0, 0], bestTime: [52.4, 61.2, 70.9, null, null], mute: false, seen: SEEN, practice: 2, answered: 5 };
// a player who skipped the practice (left it for the stage list): nothing seen, no FEVER fired yet
const SKIPPER = { v: 1, stars: [0, 0, 0, 0, 0], bestTime: [null, null, null, null, null], mute: false, seen: { aim: true }, practice: 0, answered: 0 };

const server = await startSwapServer({ port: PORT, v1: DIST, v2: DIST, start: 'v1' });
const browser = await (BR === 'webkit' ? webkit : chromium).launch(BR === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function shot(page, size, item, rec, extra) {
  const path = join(OUT, `${TAG}-${size}-${item}.png`);
  await page.screenshot({ path });
  rec.shots.push({ item, path, ...(extra || {}) });
}
async function fresh(page, save) {
  await page.goto(URL0);
  await page.evaluate((s) => { localStorage.clear(); if (s) localStorage.setItem('gr-v3-save', JSON.stringify(s)); }, save);
  await page.goto(URL0);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  await sleep(300);
}
const S = (page, fn, arg) => page.evaluate(fn, arg);
async function until(page, fn, ms, arg) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await page.evaluate(fn, arg)) return Date.now() - t0; await sleep(50); }
  return -1;
}
/** fast-forward in chunks until cond (in the page) is true; returns false when the stage ended first */
async function ffUntil(page, step, mode, cond, maxS) {
  for (let t = 0; t < maxS; t += step) {
    const r = await page.evaluate(([st, m, c]) => { const d = window.__dbg; d.ff(st, m); const g = d.game; if (!g.ses || g.ses.over) return 'over'; return (0, eval)(c)(g, g.ses.s, g.ses.view()) ? 'ok' : ''; }, [step, mode, cond]);
    if (r === 'ok') return true;
    if (r === 'over') return false;
  }
  return false;
}

for (const size of SIZES) {
  const [W, H] = size.split('x').map(Number);
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: false });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  const rec = { size, tag: TAG, dist: DIST, shots: [], notes: {} };
  try {
    // ---- A3: the title (a returning player, and a first launch)
    if (want('a3')) {
      await fresh(page, VETERAN); await sleep(1200);
      await shot(page, size, 'a3-title', rec);
      await fresh(page, null); await sleep(1200);
      await shot(page, size, 'a3-title-first', rec);
    }
    // ---- A5: the hold hint ("タッチで スタート")
    if (want('a5')) {
      await fresh(page, VETERAN);
      await S(page, () => window.__dbg.startStage(1, 1203, true)); await sleep(900);
      await shot(page, size, 'a5-hold-hint', rec);
    }
    // ---- A1: the FEVER step for a player who skipped the practice (real time from just before the meter fills)
    if (want('a1')) {
      await fresh(page, SKIPPER);
      await S(page, () => window.__dbg.startStage(1, 1203, false));
      await ffUntil(page, 0.5, 'calm', '(g, s, v) => v.fever.meter >= 0.8 || v.fever.ready', 120);
      await ffUntil(page, 0.1, 'calm', '(g, s, v) => v.fever.meter >= 0.94 || v.fever.ready', 30);
      await S(page, () => window.__dbg.autoplay(true, 'newcomer'));
      const r = await until(page, () => { const v = window.__dbg.game.ses.view(); return v.fever.ready; }, 15000);
      await S(page, () => window.__dbg.autoplay(false));
      rec.notes.a1 = { readyAfterMs: r };
      await sleep(1000);
      await shot(page, size, 'a1-fever-ready-1s', rec, { tip: await S(page, () => document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null) });
      await sleep(4300);
      await shot(page, size, 'a1-fever-ready-5s', rec, { tip: await S(page, () => document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null) });
    }
    // ---- A2: the first gate taken (a squad left standing; nobody touches the screen)
    if (want('a2')) {
      await fresh(page, VETERAN);
      await S(page, () => window.__dbg.startStage(1, 1203, false));
      const ok = await ffUntil(page, 0.25, 'nodefend', '(g, s, v) => v.corridors.some((c) => c.squad && c.squad.state === "standing")', 120);
      const t = await until(page, () => window.__dbg.game.ses.view().corridors.some((c) => c.squad && c.squad.state === 'seized'), 12000);
      rec.notes.a2 = { standing: ok, seizedAfterMs: t };
      await sleep(700);
      await shot(page, size, 'a2-taken-0.7s', rec, { tip: await S(page, () => document.getElementById('tip').classList.contains('on') ? document.getElementById('tip').textContent : null) });
      await sleep(1800);
      await shot(page, size, 'a2-taken-2.5s', rec);
    }
    // ---- A4: each stage's face (the same moment of each stage), stage 2's swap coming and happening
    if (want('a4')) {
      await fresh(page, VETERAN);
      for (const st of [1, 2, 3]) {
        await S(page, (id) => { window.__dbg.startStage(id, 1203, false); window.__dbg.ff(18, 'plan'); }, st);
        await sleep(700);
        await shot(page, size, `a4-stage${st}`, rec);
      }
      await S(page, () => window.__dbg.startStage(2, 1207, false));
      await ffUntil(page, 0.25, 'plan', '(g, s) => s.t > 14 && (s.swingNext - s.tick) / 30 <= 4.2', 60);
      await S(page, () => window.__dbg.autoplay(true, 'plan'));
      const n0 = await S(page, () => window.__dbg.game.ses.s.swingNext);
      await until(page, () => { const s = window.__dbg.game.ses.s; return (s.swingNext - s.tick) / 30 <= 1.3; }, 6000);
      await shot(page, size, 'a4-swap-coming', rec);
      await until(page, (n) => window.__dbg.game.ses.s.swingNext !== n, 5000, n0);
      await sleep(180);
      await shot(page, size, 'a4-swap-happening', rec);
      await sleep(350);
      await shot(page, size, 'a4-swap-happening-2', rec);
      await S(page, () => window.__dbg.autoplay(false));
    }
    if (want('a5')) {
      // MAX on a part at its cap
      await fresh(page, VETERAN);
      await S(page, () => window.__dbg.startStage(1, 1203, false));
      const capped = await ffUntil(page, 0.25, 'hold', '(g) => document.getElementById("gmax").classList.contains("on")', 60);
      await sleep(400);
      const gb = await S(page, () => { const r = document.getElementById('gauge').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
      rec.notes.max = { capped };
      await shot(page, size, 'a5-max', rec);
      await page.screenshot({ path: join(OUT, `${TAG}-${size}-a5-max-zoom.png`), clip: { x: Math.max(0, gb.x - 12), y: Math.max(0, gb.y - 12), width: gb.width + 24, height: gb.height + 24 } });
      // the wide "できた!" (the squad the line pointed at is cleared)
      await S(page, () => { const d = window.__dbg; d.startStage(1, 1203, false); d.ff(20, 'plan'); });
      await S(page, () => { const g = window.__dbg.game; g.hornLineRun = true; g.sentBack = false; g.direct({ type: 'squadClear', by: 'stream', c: 0, t: g.ses.s.t }, g.ses, g.ses.view()); });
      await sleep(350);
      await shot(page, size, 'a5-dekita', rec);
      await sleep(1600);
      // the gold arrow over a gate that pays (its "+N")
      await S(page, () => { const d = window.__dbg; d.startStage(1, 1203, false); d.ff(24, 'plan'); d.autoplay(true, 'plan'); window.__arrowHold = setInterval(() => { window.__dbg.game.arrowC = 0; }, 16); });
      const pop0 = await until(page, () => !!document.querySelector('#labels .pop[data-gate="0"]') && document.getElementById('target').classList.contains('on'), 8000);
      await sleep(120);
      rec.notes.arrowPop = { ms: pop0 };
      await shot(page, size, 'a5-arrow-over-pop', rec);
      await S(page, () => { clearInterval(window.__arrowHold); window.__dbg.game.arrowC = -1; window.__dbg.autoplay(false); });
      // the gold bodies' chips
      await S(page, () => { const d = window.__dbg; d.startStage(1, 1211, false); d.ff(10, 'plan'); d.autoplay(true, 'plan'); });
      const ch = await until(page, () => { const g = window.__dbg.game; return g.scene.w.chips.count >= 1 || document.querySelectorAll('#labels .gx.on').length > 0; }, 25000);
      await sleep(150);
      rec.notes.chips = { ms: ch };
      await shot(page, size, 'a5-gold-chips', rec);
      await S(page, () => window.__dbg.autoplay(false));
      // peak FEVER: three gates paying at once
      await S(page, () => window.__dbg.startStage(1, 1203, false));
      const rdy = await ffUntil(page, 0.5, 'nopop', '(g, s, v) => s.plug[0] === 0 && s.plug[2] === 0 && v.fever.ready', 120);
      await S(page, () => window.__dbg.autoplay(true, 'plan'));
      const fv = await until(page, () => window.__dbg.game.ses.view().fever.active, 6000);
      rec.notes.fever = { ready: rdy, activeMs: fv };
      for (const k of [1, 2, 3]) { await sleep(k === 1 ? 900 : 380); await shot(page, size, `a5-fever-peak-${k}`, rec, { pops: await S(page, () => [...document.querySelectorAll('#labels .pop')].map((e) => e.textContent)) }); }
      await S(page, () => window.__dbg.autoplay(false));
    }
    // ---- A6: the win moment (stage 1), and the end of stage 3
    if (want('a6')) {
      for (const st of [1, 3]) {
        await fresh(page, VETERAN);
        let won = false;
        for (const seed of [1203, 1301, 1409, 1511]) {
          await S(page, ([id, sd]) => window.__dbg.startStage(id, sd, false), [st, seed]);
          const near = await ffUntil(page, 1, 'plan', '(g, s, v) => v.red.total / v.red.start < 0.05', 200);
          if (!near) continue;
          await S(page, () => window.__dbg.autoplay(true, 'plan'));
          const w = await until(page, () => { const g = window.__dbg.game; return g.ses && g.ses.over; }, 30000);
          if (w < 0 || !(await S(page, () => window.__dbg.game.ses.s.win))) continue;
          won = true; break;
        }
        rec.notes['win' + st] = won;
        if (!won) continue;
        await sleep(350); await shot(page, size, `a6-s${st}-win-0.35s`, rec);
        await sleep(700); await shot(page, size, `a6-s${st}-win-1.05s`, rec);
        await sleep(700); await shot(page, size, `a6-s${st}-win-1.75s`, rec);
        await sleep(800); await shot(page, size, `a6-s${st}-win-2.55s`, rec);
        await sleep(1700); await shot(page, size, `a6-s${st}-card`, rec, { buttons: await S(page, () => [...document.querySelectorAll('#rcard button')].map((b) => b.textContent)) });
        if (st === 1) {
          // tap-through: a tap during the castle beat brings the card at once; a tap on the card lands every star
          await S(page, () => window.__dbg.startStage(1, 1203, false));
          await ffUntil(page, 1, 'plan', '(g, s, v) => v.red.total / v.red.start < 0.05', 200);
          await S(page, () => window.__dbg.autoplay(true, 'plan'));
          await until(page, () => { const g = window.__dbg.game; return g.ses && g.ses.over; }, 30000);
          await S(page, () => window.__dbg.autoplay(false));
          await sleep(400);
          const t0 = Date.now();
          await page.mouse.click(W / 2, H * 0.45);
          const cardMs = await until(page, () => document.getElementById('scr-result').classList.contains('on'), 3000);
          await sleep(120);
          await page.mouse.click(W / 2, 30);
          await sleep(120);
          const landed = await S(page, () => ({ skip: document.getElementById('rcard').classList.contains('skip'), rows: [...document.querySelectorAll('#rcard .star')].map((e) => +getComputedStyle(e).opacity) }));
          rec.notes.tapThrough = { cardAfterTapMs: cardMs, sinceWinMs: 400 + (Date.now() - t0), ...landed };
          await shot(page, size, 'a6-s1-tap-through', rec);
        }
      }
    }
  } catch (e) {
    rec.error = String(e && e.stack || e).slice(0, 600);
    console.error(size, rec.error);
  }
  rec.pageErrors = errs;
  fs.writeFileSync(join(OUT, `${TAG}-${size}.json`), JSON.stringify(rec, null, 1));
  console.log(size, rec.shots.length, 'shots', errs.length ? `${errs.length} page errors` : '', JSON.stringify(rec.notes));
  await ctx.close();
}

// ---- A5: the horn tag at 320 px (the cart in the horn's corridor, a squad tag next door)
if (want('a5') || want('h320')) {
  const size = '320x460';
  const ctx = await browser.newContext({ viewport: { width: 320, height: 460 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await fresh(page, VETERAN);
  const rec = { size, tag: TAG, cases: [], shots: [] };
  for (const k of [0, 1, 2]) for (const [hc, qc] of [[k, -1], [k, (k + 1) % 3], [k, (k + 2) % 3], [(k + 1) % 3, k]]) {
    await S(page, ([h, q, k]) => {
      const d = window.__dbg, g = d.game;
      d.startStage(1, 1203, false); d.freeze(true);
      const s = g.ses.s; s.plug[0] = 0; s.plug[2] = 0;
      const X = [-4.3, 0, 4.3];
      s.cx = X[k]; s.tx = X[k]; s.inX = X[k]; g.ses.prevCx = X[k]; g.input.targetX = X[k];
      if (q >= 0) { s.sq[q] = 40; s.sqN[q] = 40; }
      s.annC = h; s.annT = s.tick + 99999; g.scene.mouthText = 'でたら うとう!'; g.scene.mouthBanner(h, 3);
      g.ses.v = null;
    }, [hc, qc, k]);
    await S(page, () => window.__dbg.freeze(false)); await sleep(100); await S(page, () => { window.__dbg.freeze(true); window.__dbg.game.ses.v = null; });
    await sleep(500);
    const m = await S(page, () => {
      const g = window.__dbg.game, rc = g.scene.rects();
      const cart = { l: rc.cannon.x, r: rc.cannon.right, t: rc.cannon.y, b: rc.cannon.bottom };
      const tags = [...document.querySelectorAll('#labels .mouth, #labels .seized')].map((e) => { const r = e.getBoundingClientRect(); return { kind: e.classList.contains('mouth') ? 'horn' : 'squad', l: r.left, r: r.right, t: r.top, b: r.bottom }; });
      const over = (t) => t.l < cart.r && cart.l < t.r;
      const gaps = tags.filter(over).map((t) => cart.t - t.b);
      return { cartBox: cart, tags, minGap: gaps.length ? Math.min(...gaps) : null };
    });
    const c = { horn: hc, squad: qc, cart: k, ...m };
    rec.cases.push(c);
  }
  const worst = rec.cases.filter((c) => c.minGap !== null).sort((p, q) => p.minGap - q.minGap)[0];
  if (worst) {
    await S(page, ([h, q, k]) => {
      const d = window.__dbg, g = d.game;
      d.startStage(1, 1203, false); d.freeze(true);
      const s = g.ses.s; s.plug[0] = 0; s.plug[2] = 0;
      const X = [-4.3, 0, 4.3];
      s.cx = X[k]; s.tx = X[k]; s.inX = X[k]; g.ses.prevCx = X[k]; g.input.targetX = X[k];
      if (q >= 0) { s.sq[q] = 40; s.sqN[q] = 40; }
      s.annC = h; s.annT = s.tick + 99999; g.scene.mouthText = 'でたら うとう!'; g.scene.mouthBanner(h, 3);
      g.ses.v = null;
    }, [worst.horn, worst.squad, worst.cart]);
    await S(page, () => window.__dbg.freeze(false)); await sleep(100); await S(page, () => { window.__dbg.freeze(true); window.__dbg.game.ses.v = null; });
    await sleep(500);
    await shot(page, size, `a5-horn320-h${worst.horn}-q${worst.squad}-cart${worst.cart}`, rec, { minGap: worst.minGap });
  }
  fs.writeFileSync(join(OUT, `${TAG}-${size}.json`), JSON.stringify(rec, null, 1));
  console.log(size, 'worst gap tag->cart', worst && worst.minGap);
  await ctx.close();
}
await browser.close();
server.close();
