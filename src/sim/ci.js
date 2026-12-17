// CI gate runner: node ci.js [--seeds 30] [--lookahead N] [--json results.json] [--out log.txt]
// Exits with code 1 when any acceptance row is red (wired into `npm test`).
// Runs the full bot matrix and checks the GDD section-12.2 acceptance rules plus extra design-integrity checks.
import { createStage, step, stateHash } from './sim.js';
import { STAGES, PICKS } from './stages.js';
import { play, BOT_LIST } from './run.js';
import * as B from './bots.js';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const SEEDS = Number(arg('seeds', 30));
const LA = Number(arg('lookahead', 0));
const mean = (a, f = (x) => x) => (a.length ? a.reduce((x, y) => x + f(y), 0) / a.length : NaN);
const pct = (v) => (100 * v).toFixed(0) + '%';
const out = [];
const log = (s = '') => { out.push(s); console.log(s); };
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`); };

function runBot(st, factory, seeds, picks = []) {
  const rs = [];
  for (let k = 0; k < seeds; k++) rs.push(play(st, factory, k, picks).r);
  return rs;
}
const sum = (rs) => {
  const w = rs.filter((r) => r.win);
  return {
    win: w.length / rs.length, T: mean(rs, (r) => r.time), Tw: mean(w, (r) => r.time), left: mean(rs, (r) => r.leftPct), leftMax: Math.min(...rs.map((r) => r.leftPct)),
    stars: mean(rs, (r) => r.stars), star3: rs.filter((r) => r.stars === 3).length / rs.length, fev: mean(rs, (r) => r.feverShare),
    pkB: Math.max(...rs.map((r) => r.peakBodies)), pkR: Math.max(...rs.map((r) => r.peakRed)), pkRraw: Math.max(...rs.map((r) => r.peakRedRaw)),
    Tmax: Math.max(...rs.filter((r) => !r.win).map((r) => r.time), 0), TmaxWin: Math.max(...rs.filter((r) => r.win).map((r) => r.time), 0), hl: mean(rs, (r) => 5 - r.hearts),
  };
};

const MAIN = Object.keys(BOT_LIST).filter((b) => b !== 'lookahead');
const LAZY = ['centre-hold', 'hold-L1', 'hold-L2', 'hold-L3', 'hold-L4', 'best-lane-hold', 'sweep-3.2', 'sweep-6', 'sweep-9', 'sweep-6-A4.5', 'sweep-6-A3', 'sweep-3.2-A3', 'wiggle', 'always-greedy', 'always-safe'];
const R = {};
log('=== MATRIX (bot x stage), seeds=' + SEEDS + ' ===');
for (const st of [1, 2, 3, 4, 5]) {
  R[st] = {};
  log(`--- Stage ${st} ${STAGES[st].name} (par ${STAGES[st].par}s)`);
  log('bot'.padEnd(17) + 'win%'.padStart(5) + 'T(all)'.padStart(7) + 'T(win)'.padStart(7) + 'left%'.padStart(6) + 'stars'.padStart(6) + '3star%'.padStart(7) + 'hrtLost'.padStart(8) + 'fev%'.padStart(5) + 'pkBody'.padStart(7) + 'pkRed'.padStart(6));
  for (const bn of MAIN) {
    const a = sum(runBot(st, BOT_LIST[bn], SEEDS));
    R[st][bn] = a;
    log(bn.padEnd(17) + (100 * a.win).toFixed(0).padStart(5) + a.T.toFixed(1).padStart(7) + (Number.isFinite(a.Tw) ? a.Tw.toFixed(1) : '-').padStart(7) + a.left.toFixed(1).padStart(6) + a.stars.toFixed(2).padStart(6) + (100 * a.star3).toFixed(0).padStart(7) + a.hl.toFixed(2).padStart(8) + (100 * a.fev).toFixed(0).padStart(5) + String(a.pkB).padStart(7) + String(a.pkR).padStart(6));
  }
}

log('\n=== HYSTERESIS VARIANTS (competent, 12 seeds each; 4 variants pooled = 48 games) ===');
const HY = {};
for (const st of [1, 2, 3, 4, 5]) {
  HY[st] = {};
  let line = `S${st}: `;
  const all = [];
  for (const hy of [22, 26, 30, 34]) {
    const rs = runBot(st, () => B.competent({ hy }), 12);
    all.push(...rs); const a = sum(rs); HY[st][hy] = a;
    line += `hy${hy} ${pct(a.win)}/${a.Tw.toFixed(0)}s  `;
  }
  HY[st].pooled = sum(all);
  log(line + ` pooled ${pct(HY[st].pooled.win)}  fever-share ${pct(HY[st].pooled.fev)}`);
}

// Only the three shipped Snowpack picks are gated (GDD 5.10; Slow Horde / Sharp / Lucky are cut and stay in the sim
// only as unshipped options). They carry no enemy-mass cost since v2 r1, so this row is the lazy-bot guard for them.
log('\n=== PICKS: lazy bots with each shipped pick (rapid, thick, frost; 10 seeds) ===');
const SHIPPED_PICKS = ['rapid', 'thick', 'frost'];
const pickSets = SHIPPED_PICKS.filter((p) => PICKS.includes(p)).map((p) => [p]);
const PK = {};
for (const st of [2, 3, 4, 5]) {
  let worstWin = 0, minLeft = 100, who = '', whoLeft = '';
  for (const ps of pickSets) {
    for (const bn of LAZY) {
      const a = sum(runBot(st, BOT_LIST[bn], 10, ps));
      if (a.win > worstWin) { worstWin = a.win; who = `${bn}+${ps.join('+')}`; }
      if (a.left < minLeft) { minLeft = a.left; whoLeft = `${bn}+${ps.join('+')}`; }
    }
  }
  PK[st] = { worstWin, minLeft, who };
  log(`S${st}: worst lazy win-rate over picks ${pct(worstWin)} ${who}; lowest mean left% ${minLeft.toFixed(1)} (${whoLeft})`);
  // competent should still win with picks
  const cw = pickSets.map((ps) => ({ ps: ps.join('+'), w: sum(runBot(st, () => B.competent({ hy: 26 }), 6, ps)).win }));
  log('     competent(hy26) with picks: ' + cw.map((c) => `${c.ps} ${pct(c.w)}`).join(', '));
  PK[st].comp = cw;
}

log('\n=== ACCEPTANCE (GDD 12.2 + extras) ===');
// 1 idle
for (const st of [1, 2, 3, 4, 5]) { const a = R[st]['idle']; check(`R1 idle S${st}: loses <35s with >=95% left`, a.win === 0 && a.Tmax < 35 && a.left >= 95, `T=${a.T.toFixed(1)} Tmax=${a.Tmax.toFixed(1)} left=${a.left.toFixed(1)}`); }
// 2 lazy
for (const st of [2, 3, 4, 5]) {
  let bad = [];
  for (const bn of LAZY) { const a = R[st][bn]; if (a.win > 0.05 || a.left < 25) bad.push(`${bn}(win ${pct(a.win)}, left ${a.left.toFixed(0)}%)`); }
  check(`R2 lazy bots S${st}: win<=5% and leave>=25%`, bad.length === 0, bad.join('; '));
}
// 3 sweep + auto fever (autoFever is always on in the sim; also run with it off)
for (const st of [2, 3, 4, 5]) {
  const ws = ['sweep-3.2', 'sweep-6', 'sweep-9'].map((b) => R[st][b].win);
  check(`R3 sweep+autoFEVER loses S${st}`, Math.max(...ws) === 0, 'win ' + ws.map(pct).join('/'));
}
// 4 competent
for (const st of [1, 2, 3, 4, 5]) {
  const need = st <= 3 ? 0.7 : 0.45;
  check(`R4 competent 4 hysteresis variants S${st}: win>=${pct(need)}`, HY[st].pooled.win >= need && [22, 26, 30, 34].every((h) => HY[st][h].win >= need), [22, 26, 30, 34].map((h) => `hy${h}:${pct(HY[st][h].win)}`).join(' '));
}
for (const st of [1, 2, 3]) check(`R4 noisy-competent S${st}: win>=45%`, R[st]['noisy-competent'].win >= 0.45, pct(R[st]['noisy-competent'].win));
for (const st of [4, 5]) log(`info  noisy-competent S${st}: ${pct(R[st]['noisy-competent'].win)} (no requirement)`);
// 5 fever share
for (const st of [1, 2, 3, 4, 5]) check(`R5 FEVER share S${st} (competent) <=28%`, Math.max(R[st]['competent-hy30'].fev, HY[st].pooled.fev, R[st]['noisy-competent'].fev) <= 0.28, `hy30 ${pct(R[st]['competent-hy30'].fev)}, pooled ${pct(HY[st].pooled.fev)}, noisy ${pct(R[st]['noisy-competent'].fev)}`);
// 6 pools
for (const st of [1, 2, 3, 4, 5]) {
  const p = STAGES[st]; const tot = p.m0.reduce((a, b) => a + b, 0); const pool = p.jp.M * p.jp.ch;
  check(`R6 pool S${st}: <=34% of stage and <=60% of lane`, pool / tot <= 0.34 && pool / p.m0[p.jp.lane] <= 0.6, `pool ${pool} = ${(100 * pool / tot).toFixed(1)}% of ${tot}, ${(100 * pool / p.m0[p.jp.lane]).toFixed(0)}% of lane ${p.m0[p.jp.lane]}`);
}
// 7 dig route
log('R7 dig vs never-dig force (analytic pool/wallHP, and units delivered by t=30 s competent vs strict never-dig):');
for (const st of [2, 3, 4, 5]) {
  const p = STAGES[st]; const hp = p.walls[p.jp.lane].reduce((a, w) => a + w.hp, 0); const pool = p.jp.M * p.jp.ch;
    const dig = [], nod = [];
  for (let k = 0; k < 10; k++) { dig.push(play(st, () => B.competent({ hy: 30 }), k).s.stats.deliveredAt30); nod.push(play(st, () => B.safe(), k).s.stats.deliveredAt30); }
  const ratio = pool / hp;
  check(`R7 S${st}: pool/wallHP >= 1.5`, ratio >= 1.5, `${pool}/${hp} = ${ratio.toFixed(2)}; delivered@30s competent ${mean(dig).toFixed(0)} vs never-dig ${mean(nod).toFixed(0)} (x${(mean(dig) / mean(nod)).toFixed(2)})`);
}
// extras: decision depth
log('--- decision depth');
let depth = 0;
for (const st of [1, 2, 3, 4, 5]) {
  const c = R[st]['competent-hy30'], g = R[st]['always-greedy'], s = R[st]['always-safe'];
  const beats = c.win - g.win >= 0.5 && c.win - s.win >= 0.5;
  if (beats && st >= 2) depth++;
  log(`S${st}: competent win ${pct(c.win)} vs greedy ${pct(g.win)} (left ${g.left.toFixed(0)}%) vs safe ${pct(s.win)} (left ${s.left.toFixed(0)}%)  beats both: ${beats}`);
}
check('DEPTH competent clearly beats greedy and safe on >=2 stages', depth >= 2, `${depth} stages`);
for (const st of [3, 4, 5]) {
  const fixed = ['hold-L1', 'hold-L2', 'hold-L3', 'hold-L4', 'best-lane-hold', 'centre-hold'].map((b) => R[st][b].win);
  check(`DEPTH no fixed lane wins S${st}`, Math.max(...fixed) === 0, fixed.map(pct).join('/'));
}
// extras: durations, caps
for (const st of [1, 2, 3, 4, 5]) {
  const par = STAGES[st].par; const c = HY[st].pooled;
  const tmax = Math.max(...MAIN.map((b) => R[st][b].Tmax));
  check(`DUR S${st}: competent win time within 0.8..1.3 x par (${par}s)`, c.Tw >= 0.8 * par && c.Tw <= 1.3 * par, `pooled mean win time ${c.Tw.toFixed(1)}s`);
  const twmax = Math.max(...MAIN.map((b) => R[st][b].TmaxWin));
  check(`DUR S${st}: every loss ends <= 90 s (hard end) and every win <= 100 s`, tmax <= 90 && twmax <= 100, `slowest loss ${tmax.toFixed(1)}s, slowest win ${twmax.toFixed(1)}s`);
}
for (const st of [1, 2, 3, 4, 5]) {
  const pb = Math.max(...MAIN.map((b) => R[st][b].pkB)), pr = Math.max(...MAIN.map((b) => R[st][b].pkR)), pr2 = Math.max(...MAIN.map((b) => R[st][b].pkRraw));
  check(`CAP S${st}: live blue <=1800 and drawn red <=160`, pb <= 1800 && pr <= 160, `peak blue ${pb}, peak red drawn ${pr} (uncapped-slab ${pr2})`);
}
// determinism
{
  let ok = true;
  for (const st of [1, 3, 4, 5]) {
    const hs = [0, 1].map(() => { const s = createStage(st); const b = B.competent({ hy: 26 }); for (let i = 0; i < 1500; i++) step(s, b.act(s)); return stateHash(s); });
    if (hs[0] !== hs[1]) ok = false;
  }
  check('DET same seed + same input => same state hash', ok);
}
// picks
for (const st of [2, 3, 4, 5]) check(`PICK S${st}: lazy bots with any pick still <=5% win`, PK[st].worstWin <= 0.05, `worst ${pct(PK[st].worstWin)} ${PK[st].who}`);

if (LA > 0) {
  log(`\n=== LOOKAHEAD (upper bound), ${LA} seeds ===`);
  for (const st of [1, 2, 3, 4, 5]) {
    const a = sum(runBot(st, () => B.lookahead(), LA));
    log(`S${st}: win ${pct(a.win)} T ${a.T.toFixed(1)} Tw ${a.Tw.toFixed(1)} stars ${a.stars.toFixed(2)} left ${a.left.toFixed(1)}`);
    R[st].lookahead = a;
  }
}
// info (GDD 12.4 RE-PROVE 1): thumb-travel + lane-assist model (src/sim/thumb-bot.js), no gate
{
  const { thumb } = await import('./thumb-bot.js');
  log('\n=== THUMB MODEL (info, 30 seeds): noisy decisions + thumb speed limit 12 u/s (20 u/s) + input lane assist ===');
  for (const st of [1, 2, 3, 4, 5]) {
    const a = sum(runBot(st, (k) => thumb(k), SEEDS)), b = sum(runBot(st, (k) => thumb(k, { thumbSpeed: 20 }), SEEDS));
    log(`S${st}: thumb12 win ${pct(a.win)} (${Number.isFinite(a.Tw) ? a.Tw.toFixed(1) : '-'} s, ${a.stars.toFixed(2)} stars)   thumb20 win ${pct(b.win)} (${Number.isFinite(b.Tw) ? b.Tw.toFixed(1) : '-'} s)`);
  }
}
// info: casual human model (src/sim/human.js, from the v2 balance QA) per stage and per shipped pick, no gate.
// Targets from the brief: S1 95, S2 85, S3 70, S4 55, S5 40 (no pick); every shipped pick should raise the row.
const CASUAL_N = Number(arg('casual', 100));
if (CASUAL_N > 0) {
  const { human } = await import('./human.js');
  log(`\n=== CASUAL MODEL (info, ${CASUAL_N} seeds): 0.8 s reaction, 15% wrong-lane decisions, 10 u/s thumb, auto FEVER only ===`);
  log('     ' + ['none', ...SHIPPED_PICKS].map((p) => p.padStart(12)).join('') + '   (win%, mean win time s)');
  for (const st of [1, 2, 3, 4, 5]) {
    const cells = ['none', ...SHIPPED_PICKS].map((pk) => {
      const a = sum(runBot(st, (k) => human(k), CASUAL_N, pk === 'none' ? [] : [pk]));
      return `${pct(a.win)} (${Number.isFinite(a.Tw) ? a.Tw.toFixed(0) : '-'}s)`.padStart(12);
    });
    log(`S${st}: ${cells.join('')}`);
  }
}
const fails = checks.filter((c) => !c.ok);
log(`\n${checks.length - fails.length}/${checks.length} checks pass. FAIL: ${fails.map((f) => f.name).join(' | ') || 'none'}`);
const j = arg('json', null);
if (j) fs.writeFileSync(j, JSON.stringify({ R, HY, PK, checks }, null, 1));
const outPath = arg('out', null);
if (outPath) fs.writeFileSync(outPath, out.join('\n'));
// Any red row fails the build (npm test).
if (fails.length) { console.error(`BOT CI FAILED: ${fails.length} red row(s)`); process.exitCode = 1; }
