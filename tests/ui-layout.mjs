// UI layout + behaviour check (run: `node tests/ui-layout.mjs`). Starts Vite on :5182 (or uses UI_QA_URL),
// renders every dev/ui.html state at 375x549, 375x667, 402x714 and 440x796 (DPR 2, touch, mobile) in Chromium,
// writes PNGs + one contact sheet per state to .scratch/gamebot-qa/v2/ui/ (UI_QA_OUT), and asserts:
//   - every visible button >= 48x48 (primary >= 56 high), fully inside the page and fully above y = 80%
//   - buttons do not overlap each other; key layout blocks do not overlap each other
//   - every visible text >= 16 px (credits line excepted), titles >= 28 px, text not clipped by its card/button
//   - lane-clock segments do not overlap; lane pills do not overlap; HUD items do not overlap
//   - R2: a banner never covers a HUD item, result cards hide the HUD, star-condition lines stay inside the card,
//     one tap on the lose card retries
//   - callbacks fire synchronously inside the pointerup listener; the 150 ms double-tap guard holds
// Exit code 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const OUT = process.env.UI_QA_OUT || (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/ui';
const PORT = 5182;
const VIEWPORTS = [[375, 549], [375, 667], [402, 714], [440, 796]];
const ONLY = process.env.UI_QA_ONLY ? process.env.UI_QA_ONLY.split(',') : null;
const STATES = [
  { id: 'title', q: 's=title&p=1', wait: 900 },
  { id: 'title-first', q: 's=title&line=1&p=0', wait: 1000 },
  { id: 'select', q: 's=select&p=1' },
  { id: 'select-fresh', q: 's=select&p=0' },
  { id: 'select-all', q: 's=select&p=2&back=1' },
  { id: 'pause', q: 's=pause' },
  { id: 'win-next', q: 's=win&stars=3&next=1&stage=3&best=1', wait: 1900 },
  { id: 'win-final', q: 's=win&stars=3&stage=5&hat=4', wait: 1900 },
  { id: 'win-daily', q: 's=win&stars=2&daily=1&stage=2', wait: 1900 },
  { id: 'win-1star', q: 's=win&stars=1&next=1&stage=1', wait: 1900 },
  // R2 A3: independent star conditions (clear / no damage / within par) with the reason under a missed star
  { id: 'win-miss-dmg', q: 's=win&next=1&stage=3&cond=1,0,1&time=60', wait: 2300 },
  { id: 'win-miss-par', q: 's=win&next=1&stage=2&cond=1,1,0&time=71.4', wait: 2300 },
  { id: 'win-only-clear', q: 's=win&next=1&stage=5&cond=1,0,0&time=95', wait: 2300 },
  { id: 'win-3-teaser', q: 's=win&next=1&stage=4&cond=1,1,1&time=60', wait: 2300 },
  { id: 'lose-near', q: 's=lose&left=12&lane=2' },
  { id: 'lose-all', q: 's=lose&left=46&lane=-1&stage=4' },
  // R2 B6: the HUD (horde counter, hearts, buttons) is on when the lose card opens; the card must hide it
  { id: 'lose-hud', q: 's=lose&left=9&lane=1&hud=1&stage=5', wait: 1200 },
  { id: 'resume', q: 's=resume' },
  { id: 'hud', q: 's=hud&tiers=0,1,2,3&fracs=1,.6,.3,0&hearts=3.5&max=6&horde=1234&sound=off' },
  { id: 'hud-8hearts', q: 's=hud&tiers=0,0,1,2&hearts=7.5&max=8&horde=12345' },
  { id: 'labels', q: 's=labels&stage=5', wait: 280 },
  { id: 'banner-fever', q: 's=banner&b=fever', wait: 420 },
  { id: 'banner-surge', q: 's=banner&b=surge&stage=2', wait: 420 },
  { id: 'banner-rage', q: 's=banner&b=rage&stage=5', wait: 420 },
  { id: 'banner-soldout', q: 's=banner&b=soldout&stage=3', wait: 420 },
  { id: 'banner-x999', q: 's=banner&b=x999&stage=5', wait: 420 },
  { id: 'banner-stage', q: 's=banner&b=stage&stage=3', wait: 420 },
  { id: 'play-fever', q: 's=play&fever=1&stage=4&tiers=1,2,0,1&marker=1.5' },
  { id: 'hints', q: 's=hints', wait: 900 },
  { id: 'hints2', q: 's=hints2&stage=2', wait: 600 },
  { id: 'toast', q: 's=toast&stage=4' },
  { id: 'soundline', q: 's=soundline&stage=4' },
].filter((s) => !ONLY || ONLY.includes(s.id));

const BLOCKS = [
  '.gr-logo', '.gr-title-tap-in', '.gr-soundline', '.gr-title-row', '.gr-streak', '.gr-scr-snd',
  '.gr-sel-head', '.gr-daily-row', '.gr-sel-list', '.gr-hatrow',
  '.gr-pause-title', '.gr-pause-btns', '.gr-soundrow', '.gr-credits',
  '.gr-col .gr-emblem', '.gr-win-title', '.gr-stars', '.gr-starcaps', '.gr-scorerow', '.gr-score', '.gr-win-line', '.gr-picks-wrap', '.gr-btnrow',
  '.gr-emblem-wrap--lose .gr-emblem', '.gr-lose-title', '.gr-reason span', '.gr-left', '.gr-left-bar', '.gr-beaten', '.gr-lose-btns',
  '.gr-resume-play', '.gr-resume-t', '.gr-toast',
  '.gr-hearts', '.gr-horde', '.gr-corner', '[data-hud="laneclock"]',
];

/** R2.2: on the REAL game (index.html of the same server), stages 2-5 held for the first touch with audio off (no user
 *  gesture yet, so the AudioContext is suspended), then just after the first touch: the start / drag line, the dig hint,
 *  the silent-sound line and the ghost hand never overlap each other, and none of them covers the cannon, a gate plate
 *  or the lane clock, at 375x549 / 402x714 / 440x796. The ghost box is the union of its press-and-drag path. */
async function fortBand(browser, url) {
  const fails = [];
  for (const [w, h] of [[375, 549], [402, 714], [440, 796]]) {
    const ctx = await browser.newContext({ deviceScaleFactor: 2, hasTouch: true, isMobile: true, viewport: { width: w, height: h } });
    const page = await ctx.newPage();
    await page.goto(`${url}/?fort-band`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__dbg && window.__dbg.mode === 'title', null, { timeout: 30000 });
    await page.evaluate(() => localStorage.setItem('grs3', JSON.stringify({ v: 3, stars: [1, 1, 1, 1, 0], audioHintSeen: true, seenHints: {} })));
    for (const id of [2, 3, 4, 5]) {
      for (const phase of ['held', 'touched']) {
        if (phase === 'held') {
          await page.evaluate((n) => { localStorage.setItem('grs3', JSON.stringify({ v: 3, stars: [1, 1, 1, 1, 0], audioHintSeen: true, seenHints: {} })); window.__dbg.startStage(n, [], undefined, true); }, id);
          await page.waitForTimeout(1800); // past the 1.4 s intro camera, the hint bubbles laid out
        } else {
          await page.keyboard.down(' '); await page.waitForTimeout(80); await page.keyboard.up(' ');
          await page.waitForFunction(() => window.__dbg.state().t > 0.2, null, { timeout: 10000 }).catch(() => {});
          // the key press was a user gesture (audio may run now): force the silent state, so the sound line is in the check
          await page.evaluate(() => window.__game.audio.onHidden());
          await page.waitForTimeout(900);
        }
        const boxes = {};
        for (let k = 0; k < 6; k++) { // sample over the 2.6 s ghost cycle: hints are static, the ghost box grows to its path
          const r = await page.evaluate(() => {
            const vis = (e) => !!e && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none' && Number(getComputedStyle(e).opacity) > 0.05;
            const rect = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 ? [b.left, b.top, b.right, b.bottom] : null; };
            const o = {};
            for (const id2 of ['start', 'drag', 'dig']) { const e = document.querySelector(`[data-hint="${id2}"] .gr-hint-in`) || document.querySelector(`[data-hint="${id2}"]`); const p = e && e.closest('[data-hint]'); if (p && vis(p)) o[id2] = rect(e); }
            const s = document.querySelector('[data-hud="sound-hint"]'); if (s && s.classList.contains('is-on')) o.sound = rect(s);
            const g = document.querySelector('.gr-ghost'); const gh = g && g.querySelector('.gr-ghost-hand');
            if (g && getComputedStyle(g).display !== 'none' && gh) o.ghost = rect(gh);
            const c = window.__dbg.project('cannon'), cb = window.__dbg.project('cannonBase');
            o.cannon = [c.x - 26, c.y - 10, c.x + 26, cb.y + 8];
            const clock = document.querySelector('[data-hud="laneclock"]'); if (clock) o.clock = rect(clock);
            for (let i = 0; i < 4; i++) { const q = window.__dbg.project('gate' + i); o['gate' + i] = [q.x - 30, q.y - 14, q.x + 30, q.y + 14]; }
            return o;
          });
          for (const [k2, v] of Object.entries(r)) {
            if (!v) continue;
            if (!boxes[k2]) boxes[k2] = v.slice();
            else if (k2 === 'ghost') boxes[k2] = [Math.min(boxes[k2][0], v[0]), Math.min(boxes[k2][1], v[1]), Math.max(boxes[k2][2], v[2]), Math.max(boxes[k2][3], v[3])];
            else boxes[k2] = v;
          }
          await page.waitForTimeout(450);
        }
        const hit = (a, b) => a[0] < b[2] - 1 && b[0] < a[2] - 1 && a[1] < b[3] - 1 && b[1] < a[3] - 1;
        const hints = ['start', 'drag', 'dig', 'sound', 'ghost'].filter((k2) => boxes[k2]);
        for (let i = 0; i < hints.length; i++) for (let j = i + 1; j < hints.length; j++) {
          if (hit(boxes[hints[i]], boxes[hints[j]])) fails.push(`${w}x${h} S${id} ${phase}: ${hints[i]} overlaps ${hints[j]} (${boxes[hints[i]].map(Math.round)} / ${boxes[hints[j]].map(Math.round)})`);
        }
        for (const k2 of hints.filter((x) => x !== 'ghost')) {
          for (const o of ['cannon', 'clock', 'gate0', 'gate1', 'gate2', 'gate3']) if (boxes[o] && hit(boxes[k2], boxes[o])) fails.push(`${w}x${h} S${id} ${phase}: ${k2} covers ${o}`);
        }
        await page.screenshot({ path: path.join(OUT, `fortband-${w}x${h}-s${id}-${phase}.png`) });
        console.log(`fort band ${w}x${h} S${id} ${phase}: ${hints.join(', ') || '-'}`);
      }
    }
    await ctx.close();
  }
  return fails;
}

async function startServer() {
  if (process.env.UI_QA_URL) return { url: process.env.UI_QA_URL.replace(/\/$/, ''), close: async () => {} };
  const { createServer } = await import('vite');
  const server = await createServer({ server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  return { url: `http://127.0.0.1:${PORT}`, close: () => server.close() };
}

/** Runs inside the page: returns a list of failure strings. */
function audit(blocks) {
  const W = innerWidth, H = innerHeight, fails = [];
  const SINGLE = '.gr-btn, .gr-ibtn, .gr-title-text, .gr-resume-t, .gr-title-tap-in, .gr-reason, .gr-left, .gr-score, .gr-win-line, '
    + '.gr-picks-lbl, .gr-pick-name, .gr-stage-name, .gr-stage-next, .gr-starcap, .gr-beaten, .gr-stage-meta, .gr-daily-txt, .gr-daily-side, .gr-hatcell, .gr-hatrow-lbl, '
    + '.gr-toast, .gr-streak, .gr-title-row, .gr-logo-en, .gr-hud, .gr-lab-in, .gr-banner-in, .gr-pop, .gr-soundrow';
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) return null;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) return null;
      if (e.classList.contains('is-leaving')) return null;
    }
    return r;
  };
  const name = (el) => el.getAttribute('data-action') || el.getAttribute('data-hud') || el.getAttribute('data-stage') && `stage${el.getAttribute('data-stage')}`
    || el.getAttribute('data-pick') || (el.hasAttribute('data-daily') ? 'daily' : '') || el.getAttribute('data-hat') && `hat${el.getAttribute('data-hat')}`
    || el.className.toString().split(' ')[0];
  const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const f = (n) => Math.round(n * 10) / 10;

  // buttons
  const btns = [];
  document.querySelectorAll('[data-ui-button]').forEach((b) => {
    const r = vis(b);
    if (!r) return;
    btns.push({ b, r, n: name(b) });
    if (r.width < 48 - 0.01 || r.height < 48 - 0.01) fails.push(`button ${name(b)} too small ${f(r.width)}x${f(r.height)}`);
    if (b.classList.contains('gr-btn--primary') && r.height < 56 - 0.01) fails.push(`primary ${name(b)} height ${f(r.height)} < 56`);
    if (r.bottom > 0.8 * H + 0.5) fails.push(`button ${name(b)} bottom ${f(r.bottom)} > 80% (${f(0.8 * H)})`);
    if (r.left < -0.5 || r.right > W + 0.5 || r.top < -0.5) fails.push(`button ${name(b)} outside page ${f(r.left)},${f(r.top)},${f(r.right)}`);
  });
  for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) {
    if (inter(btns[i].r, btns[j].r) > 1) fails.push(`buttons overlap: ${btns[i].n} / ${btns[j].n}`);
  }

  // text sizes + clipping
  const walker = document.createTreeWalker(document.getElementById('stage'), NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.textContent.trim()) continue;
    const el = t.parentElement;
    if (!el || el.closest('#field, svg')) continue;
    const r0 = vis(el);
    if (!r0) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    const r = range.getBoundingClientRect();
    if (r.width < 0.5) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    const small = el.closest('.gr-credits');
    if (!small && fs < 16 - 0.01) fails.push(`text "${t.textContent.trim().slice(0, 16)}" ${fs}px < 16`);
    if (el.closest('.gr-title-text') && fs < 28) fails.push(`title "${t.textContent.trim()}" ${fs}px < 28`);
    if (!el.closest('#labels') && (r.left < -0.5 || r.right > W + 0.5 || r.top < -0.5 || r.bottom > H + 0.5)) {
      fails.push(`text cut off: "${t.textContent.trim().slice(0, 20)}" ${f(r.left)},${f(r.top)}-${f(r.right)},${f(r.bottom)}`);
    }
    const box = el.closest('.gr-card, .gr-pick, .gr-btn, .gr-seg, .gr-soundrow, .gr-toast, .gr-reason span, .gr-win-line, .gr-horde, .gr-pill-in, .gr-hint-in, .gr-daily-txt');
    if (box) {
      const br = box.getBoundingClientRect();
      if (r.left < br.left - 1 || r.right > br.right + 1 || r.top < br.top - 2 || r.bottom > br.bottom + 2) {
        fails.push(`text clipped/overflowing its box: "${t.textContent.trim().slice(0, 20)}" in ${box.className.toString().split(' ')[0]}`);
      }
    }
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible') {
      fails.push(`text truncated: "${t.textContent.trim().slice(0, 20)}"`);
    }
    // texts that must stay on one line (titles, buttons, labels, banners, HUD)
    if (el.closest(SINGLE) && !el.closest('.gr-pick-cav, .gr-credits, .gr-toast--sound, .gr-soundline-t')) {
      const lines = new Set(Array.from(range.getClientRects()).filter((q) => q.width > 1).map((q) => Math.round(q.top)));
      if (lines.size > 1) fails.push(`text wraps onto ${lines.size} lines: "${t.textContent.trim().slice(0, 20)}"`);
    }
  }

  // lane-clock segments, pills
  const pairs = (sel, label) => {
    const rs = Array.from(document.querySelectorAll(sel)).map((e) => vis(e)).filter(Boolean);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) if (inter(rs[i], rs[j]) > 0.5) fails.push(`${label} ${i}/${j} overlap`);
    return rs;
  };
  const segs = pairs('[data-seg]', 'lane-clock segments');
  for (const r of segs) if (r.left < 0 || r.right > W) fails.push('lane-clock segment outside page');
  // QA C11: the lane clock is a slim read-only gauge numbered 1-4 (no "L1", no button chrome), the lose reason
  // names lanes by those numbers
  document.querySelectorAll('[data-seg]').forEach((s, i) => {
    const n = s.querySelector('.gr-seg-num');
    if (!n || n.textContent.trim() !== String(i + 1)) fails.push(`lane clock ${i + 1}: label "${n ? n.textContent : '(none)'}" is not "${i + 1}"`);
    const cs = getComputedStyle(s);
    if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.boxShadow !== 'none') fails.push(`lane clock ${i + 1}: segment has button chrome`);
    const tr = s.querySelector('.gr-seg-track');
    if (!tr || tr.getBoundingClientRect().height > 12) fails.push(`lane clock ${i + 1}: track missing or thicker than 12 px`);
  });
  // R2 rules: (1) a banner (FEVER! etc.) never covers a HUD item (sound / menu buttons, horde counter, hearts);
  // (2) a result card hides the HUD completely (the lose emblem used to sit on the horde counter);
  // (3) the star-condition lines are inside the card column and the page, one line each
  const hudItems = ['sound', 'menu', 'horde', 'hearts'].map((n) => [n, document.querySelector('[data-hud="' + n + '"]')]);
  document.querySelectorAll('[data-banner]').forEach((b) => {
    const bi = b.querySelector('.gr-banner-in');
    const br = bi && vis(bi);
    if (!br) return;
    for (const [n, e] of hudItems) { const hr = e && vis(e); if (hr && inter(br, hr) > 1) fails.push('banner covers the HUD ' + n); }
  });
  if (document.querySelector('[data-screen="win"], [data-screen="lose"]')) {
    for (const [n, e] of hudItems) { const hr = e && vis(e); if (hr) fails.push('result screen open but HUD ' + n + ' is visible'); }
    const hud = document.querySelector('.gr-hud');
    if (hud && vis(hud)) fails.push('result screen open but the HUD layer is visible');
  }
  document.querySelectorAll('.gr-starcap').forEach((c) => {
    const r = vis(c), col = c.closest('.gr-col');
    if (!r || !col) return;
    const cr = col.getBoundingClientRect();
    if (r.left < cr.left - 1 || r.right > cr.right + 1 || r.left < 0 || r.right > W || r.bottom > 0.8 * H) fails.push('star caption outside the card: ' + c.textContent);
  });
  const reason = document.querySelector('.gr-reason span');
  if (reason && vis(reason) && /L\d/.test(reason.textContent)) fails.push(`lose reason uses lane codes: "${reason.textContent}"`);
  pairs('[data-pill] .gr-lab-in', 'lane pills');

  // layout blocks
  const bl = [];
  for (const sel of blocks) document.querySelectorAll(sel).forEach((e) => { const r = vis(e); if (r) bl.push({ e, r, sel }); });
  for (let i = 0; i < bl.length; i++) for (let j = i + 1; j < bl.length; j++) {
    const a = bl[i], b = bl[j];
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    if (inter(a.r, b.r) > 2) fails.push(`blocks overlap: ${a.sel} / ${b.sel}`);
  }
  for (const { r, sel } of bl) {
    if (r.left < -0.5 || r.right > W + 0.5 || r.top < -0.5 || r.bottom > H + 0.5) fails.push(`block cut off: ${sel} ${f(r.left)},${f(r.top)}-${f(r.right)},${f(r.bottom)}`);
  }
  return fails;
}

async function shoot(page, url, state, w, h) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${url}/dev/ui.html?${state.q}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(state.wait ?? 450);
  await page.evaluate(() => document.getAnimations().forEach((a) => { try { a.pause(); } catch { /* */ } }));
  const file = path.join(OUT, `${state.id}-${w}x${h}.png`);
  await page.screenshot({ path: file });
  const fails = await page.evaluate(audit, BLOCKS);
  return { file, fails };
}

async function contactSheet(browser, state, files) {
  const page = await browser.newPage({ viewport: { width: 1700, height: 860 }, deviceScaleFactor: 1 });
  const imgs = files.map(({ file, w, h }) =>
    `<figure><img src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}" width="${w}" height="${h}"><figcaption>${w}x${h}</figcaption></figure>`).join('');
  await page.setContent(`<style>body{margin:0;background:#334;display:flex;gap:12px;padding:10px;align-items:flex-start;font:12px monospace;color:#ccd}
figure{margin:0;position:relative}img{display:block;outline:1px solid #556}
figure::after{content:'';position:absolute;left:0;right:0;top:80%;border-top:1px dashed rgba(255,0,255,.7)}</style>${imgs}`);
  const out = path.join(OUT, `sheet-${state.id}.png`);
  await page.screenshot({ path: out, fullPage: true });
  await page.close();
  return out;
}

async function behaviour(page, url) {
  const fails = [];
  const last = () => page.evaluate(() => window.__log[window.__log.length - 1] || null);
  const center = async (sel) => {
    const r = await page.locator(sel).first().boundingBox();
    if (!r) throw new Error(`no ${sel}`);
    return [r.x + r.width / 2, r.y + r.height / 2];
  };
  const tap = async (sel) => { const [x, y] = await center(sel); await page.touchscreen.tap(x, y); };
  await page.setViewportSize({ width: 375, height: 549 });

  // title: whole screen tap, synchronous in pointerup, armed after 150 ms
  await page.goto(`${url}/dev/ui.html?s=title&p=1`);
  await page.touchscreen.tap(187, 470);
  let e = await last();
  if (e) fails.push('title fired within the first 150 ms (double-tap guard)');
  await page.waitForTimeout(250);
  await page.touchscreen.tap(187, 470);
  e = await last();
  if (!e || e.name !== 'start' || e.ev !== 'pointerup') fails.push(`title tap: expected start@pointerup, got ${JSON.stringify(e)}`);
  // the sound button on the title must not start the game
  await page.goto(`${url}/dev/ui.html?s=title&p=1`);
  await page.waitForTimeout(250);
  await tap('[data-screen="title"] [data-action="sound-toggle"]');
  e = await last();
  if (!e || e.name !== 'sound') fails.push(`title speaker: expected sound, got ${JSON.stringify(e)}`);
  if ((await page.evaluate(() => window.__ui.screens.current)) !== 'title') fails.push('title speaker tap closed the title');

  // select: stage card + locked card + hat
  await page.goto(`${url}/dev/ui.html?s=select&p=1`);
  await page.waitForTimeout(250);
  await tap('[data-stage="5"]');
  e = await last();
  if (e) fails.push(`locked stage 5 fired ${JSON.stringify(e)}`);
  await page.waitForTimeout(200);
  await tap('[data-stage="2"]');
  e = await last();
  if (!e || e.name !== 'stage2' || e.ev !== 'pointerup') fails.push(`stage card: expected stage2@pointerup, got ${JSON.stringify(e)}`);

  // win: pick then next
  await page.goto(`${url}/dev/ui.html?s=win&stars=3&next=1&stage=2`);
  await page.waitForTimeout(300);
  await tap('[data-pick="thick"]');
  await page.waitForTimeout(200);
  await tap('[data-action="next"]');
  e = await last();
  if (!e || e.name !== 'next:thick' || e.ev !== 'pointerup') fails.push(`win: expected next:thick@pointerup, got ${JSON.stringify(e)}`);

  // HUD: double tap within 150 ms on the speaker counts once
  await page.goto(`${url}/dev/ui.html?s=hud`);
  await page.waitForTimeout(200);
  const [sx, sy] = await center('[data-hud="sound"]');
  await page.touchscreen.tap(sx, sy);
  await page.touchscreen.tap(sx, sy);
  const n = await page.evaluate(() => window.__log.filter((l) => l.name === 'sound').length);
  if (n !== 1) fails.push(`speaker double tap fired ${n} times (expected 1)`);
  await page.waitForTimeout(200);
  await tap('[data-hud="menu"]');
  e = await last();
  if (!e || e.name !== 'menu') fails.push(`menu: got ${JSON.stringify(e)}`);
  await page.waitForTimeout(250);
  await tap('[data-action="resume"]');
  e = await last();
  if (!e || e.name !== 'resume' || e.ev !== 'pointerup') fails.push(`pause resume: got ${JSON.stringify(e)}`);

  // lose: tapping the card (not a button) retries - R2.1: only after the card's entrance (700 ms); an earlier tap is
  // ignored. The stage-select button does not retry
  await page.goto(`${url}/dev/ui.html?s=lose&left=8`);
  await page.waitForTimeout(250);
  await page.touchscreen.tap(187, 60);
  e = await last();
  if (e && e.name === 'retry') fails.push(`lose card tap at 250 ms: expected nothing (not armed yet), got ${JSON.stringify(e)}`);
  await page.waitForTimeout(700);
  await page.touchscreen.tap(187, 60);
  e = await last();
  if (!e || e.name !== 'retry' || e.ev !== 'pointerup') fails.push(`lose card tap after the entrance: expected retry@pointerup, got ${JSON.stringify(e)}`);
  await page.goto(`${url}/dev/ui.html?s=lose&left=8`);
  await page.waitForTimeout(250);
  await tap('[data-screen="lose"] [data-action="select"]');
  e = await last();
  if (!e || e.name !== 'select') fails.push(`lose select button: expected select, got ${JSON.stringify(e)}`);
  // lose retry, resume overlay
  await page.goto(`${url}/dev/ui.html?s=lose&left=8`);
  await page.waitForTimeout(250);
  await tap('[data-action="retry"]');
  e = await last();
  if (!e || e.name !== 'retry' || e.ev !== 'pointerup') fails.push(`lose retry: got ${JSON.stringify(e)}`);
  await page.goto(`${url}/dev/ui.html?s=resume`);
  await page.waitForTimeout(250);
  await page.touchscreen.tap(100, 300);
  e = await last();
  if (!e || e.name !== 'resume') fails.push(`resume overlay: got ${JSON.stringify(e)}`);

  // keyboard activation (click without pointer) still works
  await page.goto(`${url}/dev/ui.html?s=lose&left=8`);
  await page.waitForTimeout(250);
  await page.focus('[data-action="select"]');
  await page.keyboard.press('Enter');
  e = await last();
  if (!e || e.name !== 'select') fails.push(`keyboard select: got ${JSON.stringify(e)}`);
  return fails;
}

const srv = await startServer();
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ deviceScaleFactor: 2, hasTouch: true, isMobile: true, viewport: { width: 375, height: 549 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
let failCount = 0;
const report = [];
try {
  for (const st of STATES) {
    const files = [];
    for (const [w, h] of VIEWPORTS) {
      const { file, fails } = await shoot(page, srv.url, st, w, h);
      files.push({ file, w, h });
      for (const fl of fails) { report.push(`${st.id} ${w}x${h}: ${fl}`); failCount++; }
    }
    await contactSheet(browser, st, files);
  }
  if (!ONLY) {
    const bf = await behaviour(page, srv.url);
    for (const fl of bf) { report.push(`behaviour: ${fl}`); failCount++; }
    const ff = await fortBand(browser, srv.url);
    for (const fl of ff) { report.push(`fort band: ${fl}`); failCount++; }
  }
} finally {
  await browser.close();
  await srv.close();
}
for (const e of errors) { report.push(`page error: ${e}`); failCount++; }
console.log(report.join('\n'));
console.log(`\nui-layout: ${STATES.length} states x ${VIEWPORTS.length} viewports, ${failCount} failure(s). Screens in ${OUT}`);
process.exit(failCount ? 1 : 0);
