// R1 A2: the debug API is off by default and the page behaves the same with and without it. Two fresh first launches
// on the release build, one with ?dbg=1 and one without, driven only by real pointer input: the title, the start
// button, a still thumb for 16 s on the practice (the first lessons, the dig line, the hold hint), the pause screen.
// Every 0.25 s the visible state is read from the DOM only (the line in the pill, the screens on show, the HUD,
// the target arrow, the hand); the two sequences (consecutive duplicates collapsed) must be identical, and
// window.__dbg / window.__grSw must exist only with the flag. Static part: the bundle assigns window.__dbg in one place,
// behind the flag. Writes <outdir>/<browser>-dbg-flag.json.
// node tests/play3/v3-dbg-flag.mjs <outdir> [browser] [base=http://localhost:5196/gate-rush/] [dist=dist]
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] || '.scratch/dbg-flag';
const br = process.argv[3] || 'chromium';
const base = process.argv[4] || 'http://localhost:5196/gate-rush/';
const dist = process.argv[5] || 'dist';
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await (br === 'webkit' ? webkit : chromium).launch(br === 'webkit' ? {} : { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });

async function run(q) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 549 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto(base + q, { waitUntil: 'load' });
  await sleep(2500);
  const globals = await p.evaluate(() => ({ dbg: typeof window.__dbg, grSw: typeof window.__grSw }));
  const seq = [];
  const look = async (phase) => {
    const s = await p.evaluate(() => {
      const on = (id) => { const e = document.getElementById(id); return !!e && e.classList.contains('on'); };
      const tip = document.getElementById('tip');
      return [on('scr-title') ? 'title' : '', on('scr-pause') ? 'pause' : '', on('hint') ? 'hint' : '', tip.classList.contains('on') ? 'line:' + tip.textContent : '', document.getElementById('hud').classList.contains('off') ? '' : 'hud', document.getElementById('target').classList.contains('on') ? 'arrow' : '', document.getElementById('ghost').classList.contains('on') ? 'hand' : ''].filter(Boolean).join('|');
    });
    const k = phase + ' ' + s;
    if (seq[seq.length - 1] !== k) seq.push(k);
  };
  await look('title');
  await p.click('#b-start'); await sleep(500);
  for (let k = 0; k < 4; k++) { await look('hold-hint'); await sleep(250); }
  await p.mouse.move(187, 330); await p.mouse.down();
  for (let k = 0; k < 64; k++) { await look('still-thumb'); await sleep(250); }
  await p.mouse.up();
  await p.click('#pause'); await sleep(500);
  await look('paused');
  await ctx.close();
  return { q, globals, seq, errors: errs.length };
}
const a = await run('');
const b = await run('?dbg=1');
// static: where the built bundle touches __dbg
const js = fs.readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(join(dist, 'assets', f), 'utf8')).join('\n');
const assigns = (js.match(/__dbg\s*=/g) || []).length, reads = (js.match(/__dbg\b/g) || []).length;
const same = JSON.stringify(a.seq) === JSON.stringify(b.seq);
const rec = { browser: br, without: a, with: b, sameSequence: same, bundle: { assignments: assigns, mentions: reads }, ok: same && a.globals.dbg === 'undefined' && a.globals.grSw === 'undefined' && b.globals.dbg === 'object' && b.globals.grSw === 'function' && assigns === 1 && !a.errors && !b.errors };
fs.writeFileSync(`${out}/${br}-dbg-flag.json`, JSON.stringify(rec, null, 1));
console.log(JSON.stringify({ browser: br, ok: rec.ok, sameSequence: same, without: a.globals, with: b.globals, steps: a.seq.length, bundle: rec.bundle, firstDiff: same ? null : a.seq.findIndex((x, i) => x !== b.seq[i]) }));
await browser.close();
process.exit(rec.ok ? 0 : 1);
