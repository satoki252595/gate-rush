// R2 B6 / A3 result screens on the REAL built game in Chromium: a 10 fps frame sequence of the win card (stars popping
// one by one, score counting up, conditions under the stars) and of the lose card, plus assertions.
//   node tests/render/result-seq-check.mjs [--url http://localhost:4341/] [--out .scratch/gamebot-qa/v2/r2/show/result] [--size 375x549]
// Test setup only: the sim state is edited so the stage ends at once (all lanes cleared = win; hearts 0 = lose); the
// result screen, sounds, saving and the HUD hiding are the real code path.
// Asserts: win card shows 3 star conditions with a caption each; stars pop in order (is-popped appears left to right)
// and star_pop sfx rise 1,2,3; the score counts up and ends on the exact result; the HUD is hidden while the card is
// open (lose emblem never over the horde counter); a tap on the lose card (outside the buttons) retries; the next-star
// line shows on stage select and `grs3.starBits` is saved.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const URL = arg('url', 'http://localhost:4341/');
const OUT = arg('out', '.scratch/gamebot-qa/v2/r2/show/result');
const SIZE = arg('size', '375x549');
const [VW, VH] = SIZE.split('x').map(Number);
const FPS = 10, SPAN = 3.0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) fails.push(msg); };
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function sheet(ctx, frames, start, tag) {
  const pick = [];
  for (let k = 0; k <= SPAN * FPS; k++) {
    const want = start + k / FPS;
    let best = null;
    for (const f of frames) if (!best || Math.abs(f.t - want) < Math.abs(best.t - want)) best = f;
    if (best && Math.abs(best.t - want) < 0.09) pick.push({ dt: want - start, data: best.data });
  }
  const sp = await ctx.newPage();
  await sp.setContent('<html><body style="margin:0;background:#111"></body></html>');
  const res = await sp.evaluate(async ({ pick, tag, SIZE }) => {
    const imgs = await Promise.all(pick.map(async (p) => { const im = new Image(); im.src = 'data:image/jpeg;base64,' + p.data; await im.decode(); return im; }));
    const pngs = imgs.map((im) => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/png').split(',')[1]; });
    const cols = 8, cw = 200, ch = Math.round((cw * imgs[0].height) / imgs[0].width), pad = 4, head = 26;
    const rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas');
    c.width = cols * (cw + pad) + pad; c.height = head + rows * (ch + pad) + pad;
    const x = c.getContext('2d');
    x.fillStyle = '#111'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.font = 'bold 16px sans-serif';
    x.fillText(`${tag} ${SIZE}, 10 fps, t from the card opening`, 8, 18);
    imgs.forEach((im, i) => {
      const X = pad + (i % cols) * (cw + pad), Y = head + Math.floor(i / cols) * (ch + pad);
      x.drawImage(im, X, Y, cw, ch);
      x.fillStyle = 'rgba(0,0,0,.65)'; x.fillRect(X, Y, 52, 18);
      x.fillStyle = '#fff'; x.font = 'bold 13px sans-serif'; x.fillText(`${pick[i].dt >= 0 ? '+' : ''}${pick[i].dt.toFixed(1)}s`, X + 4, Y + 14);
    });
    return { pngs, sheet: c.toDataURL('image/jpeg', 0.9).split(',')[1] };
  }, { pick, tag, SIZE });
  const dir = path.join(OUT, `${tag}-${SIZE}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  res.pngs.forEach((b, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(2, '0')}_p${pick[i].dt.toFixed(1)}s.png`), Buffer.from(b, 'base64')));
  fs.writeFileSync(path.join(OUT, `${tag}-${SIZE}-sheet.jpg`), Buffer.from(res.sheet, 'base64'));
  console.log(`${tag}: ${pick.length} frames -> ${dir}/, sheet ${path.join(OUT, `${tag}-${SIZE}-sheet.jpg`)}`);
  await sp.close();
}

async function run(kind, edit) {
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL + '?result-seq=' + kind, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 15000 });
  // save: stage 1 cleared (stage 2 unlocked), stage 2 is the first clear under test
  await page.evaluate(() => { try { localStorage.setItem('grs3', JSON.stringify({ v: 3, stars: [1, 0, 0, 0, 0], bestTime: [50, null, null, null, null], bestScore: [1000, 0, 0, 0, 0], starBits: [1, 0, 0, 0, 0], audioHintSeen: true })); } catch { /* */ } });
  await page.evaluate((n) => window.__dbg.startStage(n), 2);
  await sleep(1500);
  // page-side probes: card opening time, star pop order, score text, sfx calls
  await page.evaluate(() => {
    const g = window.__game;
    window.__rs = { open: 0, pops: [], sfx: [], score: [], hudVisible: [] };
    const a = g.audio, orig = a.sfx.bind(a);
    a.sfx = (name, o) => { if (name === 'star_pop' || name === 'countup_tick') window.__rs.sfx.push([name, o && o.star, Date.now() / 1000]); return orig(name, o); };
    const seen = new Set();
    const tick = () => {
      const scr = document.querySelector('[data-screen="win"], [data-screen="lose"]');
      if (scr && !window.__rs.open) window.__rs.open = Date.now() / 1000;
      if (window.__rs.open) {
        document.querySelectorAll('.gr-star.is-popped').forEach((e) => { const n = e.getAttribute('data-star'); if (!seen.has(n)) { seen.add(n); window.__rs.pops.push([n, Date.now() / 1000 - window.__rs.open]); } });
        const sc = document.querySelector('.gr-score-num');
        if (sc) window.__rs.score.push([Date.now() / 1000 - window.__rs.open, sc.textContent]);
        const hud = document.querySelector('.gr-hud');
        window.__rs.hudVisible.push(!!hud && getComputedStyle(hud).visibility !== 'hidden' && Number(getComputedStyle(hud).opacity) > 0.05);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const frames = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, maxWidth: VW * 2, maxHeight: VH * 2 });
  await page.evaluate(edit);
  await page.waitForFunction(() => window.__rs.open > 0, null, { timeout: 15000 });
  const start = await page.evaluate(() => window.__rs.open);
  await sleep(SPAN * 1000 + 400);
  await cdp.send('Page.stopScreencast').catch(() => {});
  const rs = await page.evaluate(() => window.__rs);
  const info = await page.evaluate(() => {
    const res = window.__dbg.state().result;
    const caps = [...document.querySelectorAll('.gr-starcap')].map((c) => `${c.textContent}${c.classList.contains('is-ok') ? '(ok)' : '(miss)'}`);
    const earned = [...document.querySelectorAll('.gr-star')].map((s) => s.classList.contains('is-earned'));
    const col = document.querySelector('.gr-col'), cr = col && col.getBoundingClientRect();
    const capIn = [...document.querySelectorAll('.gr-starcap')].every((c) => { const r = c.getBoundingClientRect(); return !cr || (r.left >= cr.left - 1 && r.right <= cr.right + 1); });
    const emblem = document.querySelector('.gr-emblem-wrap--lose .gr-emblem'), horde = document.querySelector('[data-hud="horde"]');
    return { res, caps, earned, capIn, score: document.querySelector('.gr-score-num')?.textContent, save: JSON.parse(localStorage.getItem('grs3') || 'null'), emblem: !!emblem, hordeVisible: !!horde && getComputedStyle(horde.closest('.gr-hud')).visibility !== 'hidden' };
  });
  ok(rs.hudVisible.length > 0 && rs.hudVisible.every((v) => !v), `${kind}: the HUD stays hidden while the result card is open (${rs.hudVisible.length} frames)`);
  if (kind.startsWith('win')) {
    ok(info.caps.length === 3, `${kind}: three star conditions listed: ${info.caps.join(' | ')}`);
    ok(info.capIn, `${kind}: the star-condition lines are inside the card`);
    const want = info.res.starConds;
    ok(info.earned.join() === [want.clear, want.noDamage, want.inPar].join(), `${kind}: filled stars = met conditions (${info.earned.join(',')} vs ${[want.clear, want.noDamage, want.inPar].join(',')}, stars ${info.res.stars})`);
    const order = rs.pops.map((p) => Number(p[0]));
    ok(order.length === info.res.stars && order.join() === [...order].sort().join(), `${kind}: stars pop one by one, left to right: ${rs.pops.map((p) => `#${p[0]}@${p[1].toFixed(2)}s`).join(' ')}`);
    const sp = rs.sfx.filter((x) => x[0] === 'star_pop').map((x) => x[1]);
    ok(sp.join() === Array.from({ length: info.res.stars }, (_, i) => i + 1).join(), `${kind}: star_pop sfx rise 1..${info.res.stars} (${sp.join(',')})`);
    const ticks = rs.sfx.filter((x) => x[0] === 'countup_tick').length;
    ok(ticks >= 8, `${kind}: count-up ticks played (${ticks})`);
    const nums = rs.score.map((s) => Number(String(s[1]).replace(/,/g, '')));
    ok(nums[0] <= 50 && nums.at(-1) === Math.round(info.res.score) && nums.every((v, i) => i === 0 || v >= nums[i - 1] - 1), `${kind}: score counts up from ${nums[0]} to ${nums.at(-1)} (result ${Math.round(info.res.score)})`);
    const lastPop = rs.pops.length ? Math.max(...rs.pops.map((p) => p[1])) : 0;
    const settle = rs.score.find((s) => String(s[1]).replace(/,/g, '') === String(Math.round(info.res.score)));
    console.log(`${kind}: last star pop ${lastPop.toFixed(2)} s after the card opened, score settled at ${settle ? settle[0].toFixed(2) : '?'} s`);
    ok(info.save && info.save.starBits && info.save.starBits[1] === (want.clear ? 1 : 0) + (want.noDamage ? 2 : 0) + (want.inPar ? 4 : 0), `${kind}: grs3.starBits[1] saved = ${info.save && info.save.starBits && info.save.starBits[1]}`);
  } else {
    ok(info.emblem && !info.hordeVisible, `${kind}: lose emblem shown, horde counter hidden`);
  }
  ok(errors.length === 0, `${kind}: no page errors ${errors.join(' | ')}`);
  await sheet(ctx, frames, start, kind);
  if (kind === 'win-mixed') {
    // stage select: the next star to earn is on the card of stage 2 (no damage missed -> 「★ ノーダメージ」)
    await page.evaluate(() => window.__dbg.select());
    await sleep(500);
    const txt = await page.evaluate(() => [...document.querySelectorAll('.gr-stage-next')].map((e) => `${e.closest('.gr-stage').getAttribute('data-stage')}:${e.textContent}`));
    ok(txt.some((t) => t.startsWith('2:★ ')), `${kind}: stage select shows the next star: ${txt.join(' | ')} save ${JSON.stringify(await page.evaluate(() => localStorage.getItem('grs3')))}`);
    await page.screenshot({ path: path.join(OUT, `select-nextstar-${SIZE}.png`) });
  }
  if (kind === 'lose') {
    // one tap on the card (not on a button) retries
    const mode0 = await page.evaluate(() => window.__dbg.mode);
    await sleep(300);
    await page.touchscreen.tap(VW / 2, 70);
    await sleep(700);
    const mode1 = await page.evaluate(() => window.__dbg.mode);
    ok(mode0 === 'result' && mode1 === 'play', `${kind}: one tap on the card retries (${mode0} -> ${mode1})`);
  }
  await ctx.close();
}

await run('win-all', () => { const s = window.__dbg.sim; s.lanes.forEach((L) => { L.m = 0; L.cleared = true; }); });
await run('win-mixed', () => { const s = window.__dbg.sim; s.stats.heartsLost = 0.6; s.t = s.p.par + 7; s.lanes.forEach((L) => { L.m = 0; L.cleared = true; }); });
await run('lose', () => { const s = window.__dbg.sim; s.hearts = 0; s.lanes[1].f = 0; });
await browser.close();
console.log(`\n${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}`);
process.exitCode = fails.length ? 1 : 0;
