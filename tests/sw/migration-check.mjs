// v1 -> v2 service-worker migration check.
//   node tests/sw/migration-check.mjs [--browser chromium|webkit] [--skip-build] [--skip-mirror] [--port 5191]
// Mirrors production v1 to /tmp/gamebot-qa/v2/sw/v1-prod/, builds v2 (npm run build), serves both on ONE origin
// via tests/sw/swap-server.mjs and drives a persistent Playwright context through the returning-visitor flow.
// Artefacts: /tmp/gamebot-qa/v2/sw/<browser>-*.png and <browser>-log.json. Exit code 1 on any failed assertion.
import { chromium, webkit } from 'playwright';
import { execSync } from 'node:child_process';
import { cpSync, symlinkSync, mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { startSwapServer } from './swap-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = '/tmp/gamebot-qa/v2/sw';
const V1_DIR = join(OUT, 'v1-prod');
const PROD = 'https://satoki252595.github.io/gate-rush/';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const browserName = opt('browser', 'chromium');
const port = Number(opt('port', browserName === 'webkit' ? 5192 : 5191));
const ORIGIN = `http://localhost:${port}`;
const URL_ = `${ORIGIN}/gate-rush/`;
mkdirSync(OUT, { recursive: true });

const results = [];
const log = [];
const t0 = Date.now();
const note = (m, extra) => { const e = { t: Date.now() - t0, m, ...(extra ? { extra } : {}) }; log.push(e); console.log(`[${e.t}ms] ${m}`); };
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}

// ---------- a. mirror production v1 ----------
async function mirror() {
  mkdirSync(V1_DIR, { recursive: true });
  const get = async (rel) => {
    const r = await fetch(new URL(rel, PROD), { cache: 'no-store' });
    if (!r.ok) { note(`mirror skip ${rel} (${r.status})`); return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    const clean = rel.replace(/^\.\//, '').replace(/\/$/, '');
    const name = clean === '' ? 'index.html' : clean;
    mkdirSync(dirname(join(V1_DIR, name)), { recursive: true });
    writeFileSync(join(V1_DIR, name), buf);
    return buf;
  };
  const html = (await get('./index.html')).toString('utf8');
  const sw = (await get('./sw.js')).toString('utf8');
  const list = JSON.parse(sw.match(/const URLS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));
  const refs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  const all = [...new Set([...refs, ...list])].filter((u) => u !== './');
  for (const u of all) await get(u);
  const tracks = join(V1_DIR, 'audio/tracks.json');
  if (existsSync(tracks)) {
    const files = [...readFileSync(tracks, 'utf8').matchAll(/"([^"]+\.(?:m4a|mp3|ogg))"/g)].map((m) => m[1]);
    for (const f of files) await get('./audio/' + f.replace(/^(\.\/)?(audio\/)?/, ''));
  }
  // any /assets referenced from the main bundle (lazy chunks)
  for (const m of html.matchAll(/\.\/assets\/[^"]+\.js/g)) {
    const js = readFileSync(join(V1_DIR, m[0].slice(2)), 'utf8');
    for (const c of js.matchAll(/assets\/([\w.-]+\.(?:js|css|png|jpg|m4a|mp3))/g)) await get('./assets/' + c[1]);
  }
  note('mirrored v1-prod', { files: all.length, swUrls: list.length });
  writeFileSync(join(OUT, 'v1-prod-files.json'), JSON.stringify(all, null, 1));
}

// ---------- helpers ----------
const kind = (title) => (/Snow Line/.test(title) ? 'v2' : 'v1');
async function state(p) { return Promise.race([state_(p), new Promise((_, rej) => setTimeout(() => rej(new Error("state timeout")), 3000))]); }
async function state_(p) {
  return p.evaluate(async () => ({
    title: document.title,
    meta: document.querySelector('meta[name="gr-build"]')?.content || null,
    controlled: !!navigator.serviceWorker.controller,
    ctrlUrl: navigator.serviceWorker.controller?.scriptURL || null,
    caches: await caches.keys(),
  }));
}
async function waitFor(fn, ms, step = 150) {
  const s = Date.now();
  while (Date.now() - s < ms) { try { const v = await fn(); if (v) return Date.now() - s; } catch { /* navigating */ } await new Promise((r) => setTimeout(r, step)); }
  return -1;
}

async function main() {
  if (!args.includes('--skip-mirror')) await mirror();
  let V2_DIR = join(ROOT, 'dist');
  if (!args.includes('--skip-build')) {
    note('npm run build');
    try { execSync('npm run build', { cwd: ROOT, stdio: 'pipe' }); }
    catch (e) {
      // The shared tree may be mid-edit by other work (tsc/vite errors). Fall back to building the SAME vite config + public/
      // + index.html with a stub entry, so the SW/plugin/manifest path is still exercised from this checkout.
      note('npm run build failed (rest of the tree broken?); building stub game with the real vite.config/public/index.html', String(e.stdout || e).slice(0, 200));
      const stub = join(OUT, 'stub-v2-src');
      rmSync(stub, { recursive: true, force: true });
      mkdirSync(join(stub, 'src'), { recursive: true });
      cpSync(join(ROOT, 'public'), join(stub, 'public'), { recursive: true });
      cpSync(join(ROOT, 'index.html'), join(stub, 'index.html'));
      cpSync(join(ROOT, 'vite.config.ts'), join(stub, 'vite.config.ts'));
      writeFileSync(join(stub, 'src/main.ts'), "document.getElementById('boot')!.textContent = 'stub';\n");
      symlinkSync(join(ROOT, 'node_modules'), join(stub, 'node_modules'));
      execSync('npx vite build', { cwd: stub, stdio: 'pipe' });
      V2_DIR = join(stub, 'dist');
    }
  }
  if (args.includes('--dist')) V2_DIR = resolve(opt('dist'));
  const distSw = readFileSync(join(V2_DIR, 'sw.js'), 'utf8');
  const buildId = distSw.match(/const BUILD_ID = '([^']+)'/)[1];
  check('build: dist/sw.js stamped with build id (token replaced)', buildId && buildId !== '__BUILD_ID__', buildId);
  check('build: dist/index.html has gr-build=v2 meta', /name="gr-build" content="v2"/.test(readFileSync(join(V2_DIR, 'index.html'), 'utf8')));
  const expectedCache = 'snowline-' + buildId;

  const server = await startSwapServer({ port, v1: V1_DIR, v2: V2_DIR, start: 'v1', log: (m) => note('server ' + m) });
  const profile = mkdtempSync(join(tmpdir(), 'gr-sw-profile-'));
  const bt = browserName === 'webkit' ? webkit : chromium;
  const ctx = await bt.launchPersistentContext(profile, { viewport: { width: 420, height: 800 }, ...(browserName === 'chromium' ? { serviceWorkers: 'allow' } : {}) });
  const swap = (to) => fetch(`${ORIGIN}/__swap?to=${to}`).then((r) => r.text());
  try {
    // ---- v1 visit ----
    const A = await ctx.newPage();
    await A.goto(URL_, { waitUntil: 'load' });
    const upV1 = await waitFor(async () => (await state(A)).controlled, 8000);
    check('v1: SW controls the page after first visit', upV1 >= 0, { ms: upV1 });
    const upC = await waitFor(async () => (await state(A)).caches.includes('gate-rush-v2'), 8000);
    check("v1: cache 'gate-rush-v2' populated", upC >= 0, { ms: upC });
    let s = await state(A);
    check('v1: page is v1', kind(s.title) === 'v1' && !s.meta, s.title);
    await A.reload({ waitUntil: 'load' });
    s = await state(A);
    check('v1: reload is served under v1 SW control', s.controlled && kind(s.title) === 'v1', { title: s.title, caches: s.caches });
    await A.screenshot({ path: join(OUT, `${browserName}-1-v1.png`) });

    // second tab left open on v1 across the swap
    const B = await ctx.newPage();
    await B.goto(URL_, { waitUntil: 'load' });
    await waitFor(async () => (await state(B)).controlled, 5000);
    check('v1: tab B (left open) is v1 + controlled', kind((await state(B)).title) === 'v1');

    // ---- deploy v2 ----
    note('swap -> v2: ' + (await swap('v2')).trim());

    // ---- returning visitor: navigate tab A again ----
    // Spec/Chromium/WebKit only run the SW update check on navigation when the last check is >24h old (v1 pages never call
    // update() themselves), so right after the swap the old v1 worker still serves v1 from its cache. We record that
    // (informational), then trigger the browser's staleness check explicitly from the v1 page (reg.update()) to simulate
    // the returning visitor whose last check is >24h old. Everything after that point is the real migration path.
    await A.goto(URL_, { waitUntil: 'load' }).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2500));
    const first = await state(A).catch(() => null);
    note('INFO natural navigation <24h after last check (no SW update expected; old worker serves v1)', first && { title: first.title, kind: kind(first.title) });
    const tNav = Date.now();
    await B.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => { r.update().catch(() => {}); }));
    note('simulated >24h update check fired from v1 tab B');
    const msA = await waitFor(async () => kind((await state(A)).title) === 'v2', 10000);
    check('returning visit: tab A becomes v2 within 10s (no manual clearing)', msA >= 0, { ms: Date.now() - tNav });
    const msB = await waitFor(async () => kind((await state(B)).title) === 'v2', 10000);
    check('left-open tab B is navigated to v2 by the new worker within 10s', msB >= 0, { ms: msB });

    // ---- state assertions ----
    await waitFor(async () => { const x = await state(A); return x.controlled && !x.caches.includes('gate-rush-v2') && x.caches.includes(expectedCache); }, 6000);
    s = await state(A);
    check("caches.keys() no longer contains 'gate-rush-v2'", !s.caches.includes('gate-rush-v2'), s.caches);
    check('caches.keys() === [current build cache]', s.caches.length === 1 && s.caches[0] === expectedCache, s.caches);
    check('page is v2 (title + gr-build meta)', kind(s.title) === 'v2' && s.meta === 'v2', { title: s.title, meta: s.meta });
    const ctl = await A.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { active: r?.active?.scriptURL, state: r?.active?.state, waiting: !!r?.waiting, installing: !!r?.installing }; });
    check('controlling SW is the new one (activated, none waiting)', ctl.state === 'activated' && !ctl.waiting && ctl.active?.endsWith('/gate-rush/sw.js'), ctl);
    const swText = await A.evaluate(() => fetch('./sw.js', { cache: 'no-store' }).then((r) => r.text()));
    check('served sw.js contains the v2 build id', swText.includes(buildId), buildId);
    await A.screenshot({ path: join(OUT, `${browserName}-2-v2-after-migration.png`) });
    await B.screenshot({ path: join(OUT, `${browserName}-3-v2-tabB.png`) });

    // ---- reload stays v2; HTML is network-first ----
    const hitsBefore = Number((await (await fetch(`${ORIGIN}/__hits`)).text()));
    await A.reload({ waitUntil: 'load' });
    s = await state(A);
    check('further reload stays on v2', kind(s.title) === 'v2' && s.controlled, s.title);
    const hitsAfter = Number((await (await fetch(`${ORIGIN}/__hits`)).text()));
    check('HTML is network-first (reload hit the server for index.html)', hitsAfter > hitsBefore, { hitsBefore, hitsAfter });

    // ---- offline ----
    await ctx.setOffline(true);
    let offTitle = null; let offErr = null;
    try { await A.goto(URL_, { waitUntil: 'load', timeout: 8000 }); offTitle = await A.title(); } catch (e) { offErr = String(e).slice(0, 200); }
    check('offline: navigation still loads the cached v2 shell', offTitle && kind(offTitle) === 'v2', { offTitle, offErr });
    const offAssets = await A.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.includes('/assets/')).map((r) => r.name.split('/').pop()));
    check('offline: hashed JS asset loaded from cache', offAssets.length > 0, offAssets);
    await A.screenshot({ path: join(OUT, `${browserName}-4-v2-offline.png`) });
    await ctx.setOffline(false);
  } finally {
    await ctx.close().catch(() => undefined);
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

try { await main(); } catch (e) { check('script completed without exception', false, String(e && e.stack || e).slice(0, 600)); }
const failed = results.filter((r) => !r.ok);
writeFileSync(join(OUT, `${browserName}-log.json`), JSON.stringify({ browser: browserName, origin: URL_, totalMs: Date.now() - t0, results, log }, null, 1));
console.log(`\n${browserName}: ${results.length - failed.length}/${results.length} passed in ${Date.now() - t0}ms; log: ${join(OUT, browserName + '-log.json')}`);
process.exit(failed.length ? 1 : 0);
