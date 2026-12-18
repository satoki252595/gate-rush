// Gate Rush v3 P2e A1: the world heals itself when its 2D canvases are lost. Per engine (375x549): the debug call
// __dbg.blankCanvases() empties every canvas texture (what WebKit's drop does: black sky, floor, corridors); then each
// path the game uses must repaint them: (1) the check half a second after begin(), (2) the return from the hidden
// screen, (3) a real tap (every audio unlock schedules the check - a rejected resume() is the device trigger); and
// (0, P2f A2) blanked 1.2 s after a begin() - after its first look - with no touch: the fixed later looks repair it.
// Each frame is measured in a real screenshot (ImageMagick: the share of near-black pixels - a blanked world is about
// half black, a normal one none), and the canvases are probed through __dbg.canvases().
// P2g A2, first: BORN BLANK - the page loads with window.__blankBirth set (every canvas built is empty from birth, as when
// the GPU process dies while the world is built): every canvas must still carry its probe, count as lost, and the world
// behind the title must be repaired within 2 s with no touch; then a stage is built born blank (a new look rebuilds the
// floor, sky and castle): repaired within 2 s with no touch. Then the page reloads normally for the rest.
// node tests/play3/v3-canvas-heal.mjs <outdir> [browsers]   (URL env, default http://127.0.0.1:5191/v3.html)
import { chromium, webkit } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const out = process.argv[2] || '.scratch/heal';
const brs = (process.argv[3] || 'chromium,webkit').split(',');
const url = process.env.URL || 'http://127.0.0.1:5191/v3.html';
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 375, H = 549, DPR = 2;
const all = [];

for (const br of brs) {
  const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR })).newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(url); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.context().addInitScript(() => { if (!sessionStorage.getItem('bbOff')) window.__blankBirth = true; });
  const t0 = Date.now();
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready);
  const rec = { br, steps: [] };
  const look = async (name) => {
    const f = `${out}/${br}-${name}.png`;
    await page.screenshot({ path: f });
    const dark = +execFileSync('magick', [f, '-colorspace', 'Gray', '-threshold', '6%', '-format', '%[fx:1-mean]', 'info:'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const c = await page.evaluate(() => window.__dbg.canvases());
    const step = { name, dark: +dark.toFixed(3), lost: c.lost, heals: c.heals, count: c.count };
    rec.steps.push(step);
    return step;
  };
  // (B) born blank: at boot (the world behind the title), then a stage built born blank
  const born = await page.evaluate(() => { const c = window.__dbg.canvases(); return { at: performance.now(), count: c.count, lost: c.lost.length, looks: c.looks, list: c.list }; });
  const bb0 = await look('B0a-born-blank-boot');
  await sleep(Math.max(0, 2000 - (Date.now() - t0)));
  const bh0 = await look('B0b-boot-healed-within-2s-no-touch');
  const rebuilt = await page.evaluate(() => { const before = window.__dbg.canvases().list.map((x) => x.name); window.__dbg.startStage(3, 3301, true); const c = window.__dbg.canvases(); return { count: c.count, lost: c.lost.length, list: c.list, before }; });
  await sleep(150);
  const bb1 = await look('B1a-stage-built-born-blank');
  await sleep(1850);
  const bh1 = await look('B1b-stage-healed-within-2s-no-touch');
  // back to a normal page (a first launch again) for the rest
  await page.evaluate(() => { window.__blankBirth = false; localStorage.clear(); sessionStorage.setItem('bbOff', '1'); });
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg && window.__dbg.ready && !window.__blankBirth);
  await sleep(300);
  // the practice from the title, thumb down
  await page.click('#b-start'); await sleep(300);
  await page.mouse.move(W / 2, H * 0.8); await page.mouse.down(); await sleep(1200);
  const ok0 = await look('0-normal');
  const list = await page.evaluate(() => window.__dbg.canvases().list);
  // (every blank must empty every probed canvas at once; the screenshots after it may already show a look's repair)
  const blankLost = [];
  // (0) P2f A2: blanked 1.2 s AFTER a begin() (after the first look) with no touch at all: repaired within 2 s
  await page.mouse.up();
  await page.evaluate(() => window.__dbg.startStage(2, 2201, true));
  await sleep(1200);
  blankLost.push(await page.evaluate(() => { window.__dbg.blankCanvases(); return window.__dbg.canvases().lost.length; }));
  await sleep(120);
  const b0 = await look('0a-blank-1.2s-after-begin');
  await sleep(1880);
  const h0 = await look('0b-healed-within-2s-no-touch');
  // (1) blanked right after a begin(): the check 0.5 s later repaints
  await page.mouse.up();
  blankLost.push(await page.evaluate(() => { window.__dbg.startStage(1, 1203, true); window.__dbg.blankCanvases(); return window.__dbg.canvases().lost.length; }));
  await sleep(150);
  const b1 = await look('1a-blank-after-begin');
  await sleep(900);
  const h1 = await look('1b-healed-by-begin-check');
  // (2) blanked while playing; the page goes hidden and comes back: repainted
  await page.mouse.move(W / 2, H * 0.8); await page.mouse.down(); await sleep(600); await page.mouse.up();
  await sleep(900); // (the check a tap schedules has run)
  blankLost.push(await page.evaluate(() => { window.__dbg.blankCanvases(); return window.__dbg.canvases().lost.length; }));
  await sleep(200);
  const b2 = await look('2a-blank-in-play');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(300);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(900);
  const h2 = await look('2b-healed-on-return');
  await page.mouse.click(W / 2, H / 2); await sleep(1200); // the hidden overlay: tap to resume (its check runs too)
  // (3) blanked; a real tap (the audio unlock schedules the check)
  blankLost.push(await page.evaluate(() => { window.__dbg.blankCanvases(); return window.__dbg.canvases().lost.length; }));
  await sleep(200);
  const b3 = await look('3a-blank-before-tap');
  await page.mouse.move(W / 2, H * 0.8); await page.mouse.down(); await sleep(100); await page.mouse.up();
  await sleep(1000);
  const h3 = await look('3b-healed-after-tap');
  // (4) P2g A2: a late drop with no event at all (every scheduled look has run): the slow look while playing repairs it
  await sleep(5600);
  const pend = await page.evaluate(() => window.__dbg.state().mode);
  blankLost.push(await page.evaluate(() => { window.__dbg.blankCanvases(); return window.__dbg.canvases().lost.length; }));
  await sleep(200);
  const b4 = await look('4a-late-blank-no-event');
  await sleep(8400);
  const h4 = await look('4b-healed-by-slow-look');
  rec.lateMode = pend;
  const dark = (s) => s.dark > 0.25;
  const bright = (s) => s.dark < 0.02 && s.lost.length === 0;
  rec.born = { boot: { count: born.count, lostAtFirstRead: born.lost, looksBefore: born.looks, probed: born.list.filter((x) => !!x.probe).length }, rebuilt: { count: rebuilt.count, lostRightAfter: rebuilt.lost, probed: rebuilt.list.filter((x) => !!x.probe).length } };
  rec.ok = {
    bornBlankProbed: born.list.every((x) => !!x.probe) && rebuilt.list.every((x) => !!x.probe),
    bornBlankSeenLost: born.lost > 0 && rebuilt.lost > 0,
    bootHealedNoTouch: bright(bh0),
    rebuiltHealedNoTouch: bright(bh1),
    normal: ok0.lost.length === 0 && ok0.dark < 0.02,
    blanksEmptyAll: blankLost.length === 5 && blankLost.every((n) => n === list.length),
    blankBlackSeen: [b0, b1, b2, b3, b4].some(dark),
    healedLateBySlowLook: bright(h4),
    healedLateNoTouch: bright(h0),
    allProbed: list.every((x) => !!x.probe),
    healedByBegin: bright(h1), healedOnReturn: bright(h2), healedByTap: bright(h3),
  };
  rec.errors = errs.length;
  all.push(rec);
  console.log(JSON.stringify({ br, ok: rec.ok, born: rec.born, bornDark: [bb0.dark, bb1.dark], steps: rec.steps.map((s) => `${s.name}:dark${s.dark}:lost${s.lost.length}:heals${s.heals}`), canvases: ok0.count, list: list.map((x) => x.name + (x.probe ? '' : '(no probe)')).join(','), errors: errs.length }));
  await browser.close();
}
fs.writeFileSync(`${out}/canvas-heal.json`, JSON.stringify(all, null, 1));
