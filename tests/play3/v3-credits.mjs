// P2f A3: the in-game credits cannot trap or go blank. Per engine at 375x549: open from the title; every text in the
// frame >= 16 px; every link opens OUTSIDE the frame (a new page) and the frame stays on the credits; the v2 back link
// is hidden; もどる returns to the title without leaving the game page; a second open loads a fresh credits page.
// node tests/play3/v3-credits.mjs [browsers]   (URL env)
import { chromium, webkit } from 'playwright';
const url = process.env.URL || 'http://127.0.0.1:5191/?dbg=1';
for (const br of (process.argv[2] || 'chromium,webkit').split(',')) {
  const b = await (br === 'webkit' ? webkit : chromium).launch();
  const ctx = await b.newContext({ viewport: { width: 375, height: 549 } });
  const p = await ctx.newPage();
  await p.goto(url); await p.waitForFunction(() => window.__dbg && window.__dbg.ready);
  const startPath = await p.evaluate(() => location.pathname);
  await p.click('#b-credits'); await p.waitForTimeout(1200);
  const frame = () => p.frames().find((f) => f !== p.mainFrame());
  const info = await frame().evaluate(() => {
    const els = [...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && getComputedStyle(e).display !== 'none');
    const links = [...document.querySelectorAll('a[href]')].filter((a) => getComputedStyle(a).display !== 'none');
    return { minFont: Math.min(...els.map((e) => parseFloat(getComputedStyle(e).fontSize))), links: links.length, outside: links.every((a) => a.target === '_blank'), backHidden: getComputedStyle(document.getElementById('back')).display === 'none' };
  });
  const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null), frame().click('a[href^="https"] >> nth=0').catch(() => null)]);
  await p.waitForTimeout(500);
  const frameStays = /credits\.html/.test(frame().url());
  await p.click('#b-credits-back'); await p.waitForTimeout(200);
  const back = await p.evaluate(() => ({ title: document.getElementById('scr-title').classList.contains('on'), path: location.pathname }));
  const firstSrc = frame().url();
  await p.click('#b-credits'); await p.waitForTimeout(1000);
  const fresh = frame().url() !== firstSrc;
  const ok = info.minFont >= 16 && info.outside && info.backHidden && !!popup && frameStays && back.title && back.path === startPath && fresh;
  console.log(JSON.stringify({ br, ok, ...info, popup: !!popup, frameStays, back, fresh }));
  await b.close();
}
