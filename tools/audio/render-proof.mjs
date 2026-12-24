#!/usr/bin/env node
// Loudness / seam / SFX-peak proof through the REAL master chain (src/audio/core.ts) in headless browsers.
// Starts (or reuses) `vite --port 5183`, opens dev/audio.html, calls window.__audioProof (OfflineAudioContext renders),
// writes WAVs + logs to .scratch/gamebot-qa/v2/audio/ (OUT env overrides) and measures them with ffmpeg ebur128.
// usage: node tools/audio/render-proof.mjs [chromium|webkit|all]   (default all; webkit is skipped if it cannot decode AAC)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { decode, ebur128 } from './lib.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = process.env.OUT || (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/audio';
const PORT = 5183;
const URL_ = `http://localhost:${PORT}/dev/audio.html`;
const which = process.argv[2] || 'all';
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function up() { try { const r = await fetch(URL_); return r.ok; } catch { return false; } }

let server = null;
if (!(await up())) {
  server = spawn(path.join(ROOT, 'node_modules/.bin/vite'), ['--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', () => {});
  server.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 100 && !(await up()); i++) await sleep(200);
  if (!(await up())) throw new Error('vite did not start on ' + PORT);
}

const lines = [];
const log = (s) => { console.log(s); lines.push(s); };

function d2Spikes(wavFile, sr, centres, win = 0.6) {
  // second-difference outliers near crossfade times vs the whole file (click detector)
  const { ch } = decode(wavFile, sr, 2);
  const n = ch[0].length, d2 = new Float32Array(n);
  for (let i = 2; i < n; i++) d2[i] = Math.max(Math.abs(ch[0][i] - 2 * ch[0][i - 1] + ch[0][i - 2]), Math.abs(ch[1][i] - 2 * ch[1][i - 1] + ch[1][i - 2]));
  const sorted = Array.from(d2.filter((_, i) => i % 5 === 0)).sort((a, b) => a - b);
  const p999 = sorted[Math.floor(sorted.length * 0.999)], max = sorted[sorted.length - 1];
  return centres.map((c) => {
    let m = 0; const a = Math.max(2, Math.floor((c - 0.05) * sr)), b = Math.min(n, Math.floor((c + win) * sr));
    for (let i = a; i < b; i++) m = Math.max(m, d2[i]);
    return { at: +c.toFixed(3), maxD2: +m.toFixed(4), fileP999: +p999.toFixed(4), fileMax: +max.toFixed(4) };
  });
}

function xcorrOffset(a, b, maxLag = 4000) {
  // lag d maximising sum a[i+d]*b[i] over the overlap (a = browser, b = ffmpeg reference)
  let best = { d: 0, r: -2 };
  const W = Math.min(a.length, b.length) - maxLag - 1;
  for (let d = -maxLag; d <= maxLag; d++) {
    let s = 0, ea = 0, eb = 0;
    for (let i = maxLag; i < W; i += 2) { const x = a[i + d], y = b[i]; s += x * y; ea += x * x; eb += y * y; }
    const r = s / Math.sqrt(ea * eb + 1e-20);
    if (r > best.r) best = { d, r };
  }
  return best;
}

async function runBrowser(name, type) {
  log(`\n######## ${name} ########`);
  const browser = await type.launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const res = { browser: name, version: browser.version() };
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => log(`pageerror: ${e.message}`));
    await page.goto(URL_, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__audioProof, null, { timeout: 30000 });
    const call = (fn, ...a) => page.evaluate(([f, args]) => window.__audioProof[f](...args), [fn, a]);

    // decoder check first (if the engine cannot decode AAC, skip the rest)
    let dec;
    try { dec = await call('decodeInfo', 44100); } catch (e) { log(`decodeAudioData failed: ${e.message.split('\n')[0]}`); res.decodeFailed = true; return res; }
    res.decode = {};
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/audio/manifest.json'), 'utf8'));
    for (const id of Object.keys(dec)) {
      const ref = decode(path.join(ROOT, 'public/audio', manifest.tracks[id].file), 44100, 1).ch[0].subarray(0, 3 * 44100);
      const off = xcorrOffset(Float32Array.from(dec[id].head), ref);
      res.decode[id] = { duration: +dec[id].duration.toFixed(5), expected: dec[id].expected, offsetVsFfmpeg: off.d, r: +off.r.toFixed(4) };
      log(`decode ${id}: ${dec[id].duration.toFixed(4)} s (expected ${dec[id].expected}) offset vs ffmpeg ${off.d} samples (r ${off.r.toFixed(4)})`);
    }

    // seams
    res.seam = {};
    for (const sr of [48000, 44100]) {
      const s = await call('seam', sr);
      res.seam[sr] = s;
      for (const [id, v] of Object.entries(s)) log(`seam ${id} @${sr}: step ${v.seamStep} (p99 ${v.stepP99}, max ${v.stepMax}); 2nd-diff at seam ${v.seamD2} (p99.9 ${v.d2P999}); looped vs natural continuation ${v.loopVsNaturalDb} dB`);
    }

    // music loudness through the chain
    res.music = {};
    for (const track of ['normal', 'pinch']) {
      const r = await call('music', track, 60, 48000);
      const f = path.join(OUT, `${name}-music-${track}-60s.wav`);
      fs.writeFileSync(f, Buffer.from(r.wav, 'base64'));
      const m = ebur128(f);
      res.music[track] = { I: m.I, LRA: m.LRA, TP: m.TP, samplePeakDb: +r.peakDb.toFixed(2), file: f };
      log(`music ${track} 60 s through master chain: I ${m.I} LUFS, LRA ${m.LRA} LU, TP ${m.TP} dBTP (sample peak ${r.peakDb.toFixed(2)} dBFS) -> ${f}`);
    }

    // a game-like minute
    const g = await call('game', 60, 48000);
    const gf = path.join(OUT, `${name}-game-60s.wav`);
    fs.writeFileSync(gf, Buffer.from(g.wav, 'base64'));
    const gm = ebur128(gf);
    const spikes = d2Spikes(gf, 48000, g.xfades.map((x) => x.beat ?? x.at));
    res.game = { I: gm.I, LRA: gm.LRA, TP: gm.TP, samplePeakDb: +g.peakDb.toFixed(2), xfades: g.xfades, crossfadeClickCheck: spikes, file: gf };
    log(`game minute (music + SFX + stings): I ${gm.I} LUFS, LRA ${gm.LRA} LU, TP ${gm.TP} dBTP, sample peak ${g.peakDb.toFixed(2)} dBFS -> ${gf}`);
    for (const x of g.xfades) log(`  crossfade -> ${x.to ? 'pinch' : 'normal'} requested ${x.at.toFixed(3)} s, starts on beat ${x.beat?.toFixed(3)} s`);
    for (const s of spikes) log(`  click check @${s.at}s: max 2nd-diff ${s.maxD2} (file p99.9 ${s.fileP999}, file max ${s.fileMax})`);

    // music-only crossfade click check
    res.xfade = await call('xfade', 48000);
    for (const x of res.xfade) log(`crossfade -> ${x.to} (requested ${x.requestedAt} s, on beat ${x.beat} s): max 2nd-diff in window ${x.mixD2} vs normal-only ${x.normalOnlyD2} / pinch-only ${x.pinchOnlyD2} ${x.mixD2 <= 1.05 * Math.max(x.normalOnlyD2, x.pinchOnlyD2) ? 'OK (no added click)' : 'CHECK'}`);

    // SFX peaks
    const p = await call('sfxPeaks', 48000);
    res.sfxPeaks = p;
    log('SFX output peaks (dBFS, alone through the chain): ' + Object.entries(p).map(([k, v]) => `${k} ${v}`).join(', '));
    const typical = ['shot', 'gate', 'red_pop', 'snow_hit', 'front_push', 'ui_tap', 'gate_div', 'snow_crack'].map((k) => p[k]);
    res.typicalSfxPeak = +(typical.reduce((a, b) => a + b, 0) / typical.length).toFixed(2);
    log(`typical in-play SFX peak (mean of shot/gate/red_pop/snow_hit/front_push/ui_tap/gate_div/snow_crack): ${res.typicalSfxPeak} dBFS`);
    res.mix = await page.evaluate(() => window.__audioProof.MIX);
  } finally {
    await browser.close();
  }
  return res;
}

/** Real-time engine check on dev/audio.html: fresh profile, tap right after load, then crossfade / mute / hide / pause. */
async function liveCheck(name, type) {
  log(`\n######## live engine (${name}, real-time) ########`);
  const browser = await type.launch(name === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
  const out = { browser: name };
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const dbg = () => page.evaluate(() => window.__dbgAudio());
    await page.addInitScript(() => { window.__dbgAudio = () => JSON.parse(document.getElementById('debug').textContent || '{}'); });
    await page.goto(URL_, { waitUntil: 'domcontentloaded' });
    await page.click('#start'); // unlock + startMusic in one tap, as early as possible (decode may still be running)
    let d = {};
    for (let i = 0; i < 60; i++) { await sleep(250); d = await dbg(); if (d.trackStartMs && d.trackStartMs.normal !== undefined && d.status === 'on') break; }
    const audibleAt = Math.max(d.trackStartMs?.normal ?? NaN, d.runningAtMs ?? 0);
    out.tapToMusicMs = audibleAt - d.firstUnlockMs;
    out.afterTap = { status: d.status, state: d.state, playing: d.playing, buffers: d.buffers, sampleRate: d.sampleRate, silentAudio: d.silentAudio, audioSession: d.audioSession, errors: d.errors };
    log(`tap -> first music sample: ${out.tapToMusicMs} ms (unlock at ${d.firstUnlockMs} ms, context running at ${d.runningAtMs} ms, normal track starts at ${d.trackStartMs?.normal} ms after boot); status ${d.status}, state ${d.state}, ctx ${d.sampleRate} Hz, playing ${d.playing}, buffers ${d.buffers?.length}`);
    await sleep(1500);
    await page.click('#danger'); await sleep(1800); d = await dbg();
    out.danger = { mix: d.mix, track: d.track };
    await page.click('#danger'); await sleep(1500); const dCalm = await dbg(); await sleep(2600); d = await dbg();
    out.calm = { after1_5s: dCalm.mix, after4_1s: d.mix, track: d.track };
    log(`danger on -> mix ${out.danger.mix} (${out.danger.track}); danger off: mix after 1.5 s ${out.calm.after1_5s} (hysteresis holds), after 4.1 s ${out.calm.after4_1s} (${out.calm.track})`);
    await page.click('#mute'); await sleep(300); const m1 = (await dbg()).status;
    await page.click('#mute'); await sleep(300); const m2 = (await dbg()).status;
    await page.click('#hide'); await sleep(400); const h1 = await dbg();
    await page.click('#show'); await sleep(400); const h2 = await dbg();
    await page.click('#unlock'); await sleep(600); const h3 = await dbg();
    await page.click('#pause'); await sleep(300); const p1 = await dbg();
    await page.click('#pause'); await sleep(300);
    out.states = { muted: m1, unmuted: m2, hidden: [h1.status, h1.state], visibleBeforeTap: [h2.status, h2.state], afterTap: [h3.status, h3.state], paused: p1.paused };
    log(`mute -> ${m1}, unmute -> ${m2}; onHidden -> ${h1.status}/${h1.state}; onVisible -> ${h2.status}/${h2.state} (waits for a tap); unlock tap -> ${h3.status}/${h3.state}; pause -> paused=${p1.paused}`);
    out.credits = await page.evaluate(() => document.getElementById('credits').textContent);
    log(`credits line: ${out.credits}`);
    out.debugSample = await dbg();
  } finally {
    await browser.close();
  }
  return out;
}

/** Tap -> first music sample under throttled networks (Chromium CDP), tapping `tapAfterMs` after page load. */
async function netCheck() {
  log('\n######## tap -> music under throttled networks (chromium, fresh cache, tap 1.5 s after load) ########');
  const out = [];
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    for (const [label, mbps, rtt] of [['wifi 30 Mbps', 30, 20], ['4G 10 Mbps', 10, 50], ['slow 4G 4 Mbps', 4, 80], ['3G 1.6 Mbps', 1.6, 150]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: rtt, downloadThroughput: (mbps * 1e6) / 8, uploadThroughput: (mbps * 1e6) / 8 });
      await page.goto(URL_, { waitUntil: 'load', timeout: 120000 });
      await sleep(1500);
      await page.click('#start');
      let d = {};
      for (let i = 0; i < 160; i++) {
        await sleep(250);
        d = await page.evaluate(() => JSON.parse(document.getElementById('debug').textContent || '{}'));
        if (d.trackStartMs && d.trackStartMs.normal !== undefined) break;
      }
      const audible = Math.max(d.trackStartMs?.normal ?? NaN, d.runningAtMs ?? 0);
      const r = { network: label, tapAtMsAfterBoot: d.firstUnlockMs, musicAtMsAfterBoot: audible, tapToMusicMs: audible - d.firstUnlockMs, decodeMs: d.tracks?.normal?.decoded?.ms };
      out.push(r);
      log(`${label}: tap at ${r.tapAtMsAfterBoot} ms after engine boot, music at ${r.musicAtMsAfterBoot} ms -> tap-to-music ${r.tapToMusicMs} ms (normal decode ${r.decodeMs} ms)`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
  return out;
}

const results = [];
try {
  if (which === 'net') results.push({ net: await netCheck() });
  if (which === 'live' || which === 'all') {
    for (const [n, t] of [['chromium', chromium], ['webkit', webkit]]) {
      try { results.push({ live: await liveCheck(n, t) }); } catch (e) { log(`live ${n} failed: ${e.message.split('\n')[0]}`); }
    }
  }
  if (which === 'all' || which === 'chromium') results.push(await runBrowser('chromium', chromium));
  if (which === 'all' || which === 'webkit') {
    try { results.push(await runBrowser('webkit', webkit)); } catch (e) { log(`webkit run failed: ${e.message.split('\n')[0]}`); }
  }
} finally {
  if (server) server.kill('SIGTERM');
}
fs.writeFileSync(path.join(OUT, 'render-proof.json'), JSON.stringify(results, null, 2));
fs.writeFileSync(path.join(OUT, 'render-proof.txt'), lines.join('\n') + '\n');
console.log(`\nlogs -> ${path.join(OUT, 'render-proof.txt')} / render-proof.json`);
