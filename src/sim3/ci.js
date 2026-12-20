// Gate Rush v3 - P1c CI: the director's REQUIRED lines (a-f) and the REPORTED attacker rows, stages 1-3.
//   SIM3_WORKERS=4 node src/sim3/ci.js                 full run (300 seeds per required cell)
//   SIM3_WORKERS=4 node src/sim3/ci.js --quick         tuning run (fewer seeds)
//   options: --seeds n (humans, lazy, scripts) --pseeds n (planner rows) --ipseeds n (INFO planner rows) --scan n (pick seeds)
//            --stages 1,2,3 --config file.json ({P:{1:{..}}, K:{..}}) --out file --json file --nosweep
// Picks (best schedule, best small rule, best glow-ignoring human plan) are made on seeds 0.. and replayed on fresh
// seeds 1000.. (FRESH). Every number printed comes from this run. Exit code 1 when a required line fails.
import fs from 'node:fs';
import { runCells, runScan, closePool } from './pool.js';
import { allSchedules } from './scripts.js';
import { sampleClock, typeScheds, TINY } from './attack.js';
import { STAGES } from './stages.js';
import { agg, median } from './agg.js';
import { HUMAN_PLAN, NEWCOMER } from './human.js';
import { frontMetrics, frontLines } from './frontfeel.js';
import { play } from './run.js';
import { factory } from './registry.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);
const QUICK = has('quick');
const SEEDS = Number(opt('seeds', QUICK ? 100 : 300));
const PSEEDS = Number(opt('pseeds', QUICK ? 30 : 300));
const IPSEEDS = Number(opt('ipseeds', QUICK ? 30 : 100));
const SCAN = Number(opt('scan', QUICK ? 60 : 100));
const NCLOCK = Number(opt('nclock', QUICK ? 200 : 400));
const STAGE_LIST = opt('stages', '1,2,3').split(',').map(Number);
const cfg = opt('config', null) ? JSON.parse(fs.readFileSync(opt('config'), 'utf8')) : {};
const K = cfg.K || undefined;
const paramsOf = (st) => ({ ...STAGES[st], ...((cfg.P && cfg.P[st]) || {}) });
const FRESH = 1000;

const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
const rows = [];
// R1.1 (director, 2026-12-19): the lines decided to be lived with for the release. A failing line listed here prints
// KNOWN with its reason and the date of the decision: it keeps its bound and its value, and it does not fail the run.
// (A KNOWN line that passes prints PASS.) Matched by stage and the start of the line's name.
// U1 B1: every KNOWN line has a CEILING - its value in the release run (src/sim3/last-ci.json of R1.1, 300 seeds), `rec`,
// with the direction it must not move in (`dir` 'min': the metric may not fall below rec; 'max': not rise above it),
// compared at `d` decimals. A KNOWN line that got worse FAILS. The metric is the number behind the printed value (see
// the gate calls). Checked only on the full run (the default seeds, no --config): fewer seeds give other numbers.
const KNOWN = [
  ...[[1, -0.7], [2, 6.7], [3, 13.7]].map(([stage, rec]) => ({ stage, rec, dir: 'min', d: 1, unit: 'points', name: 'glow matters', why: 'a plan that ignores the glow wins about as often; the glow pays the third star (gold rush), it is not needed to win - to be looked at again after the release' })),
  { stage: 1, rec: 5.3, dir: 'max', d: 1, unit: '% (ignoring plan; the reading human inside 20-40%)', name: 'gold-rush star, share of wins', why: 'follows from goldStar 0.27 on stage 1 (the on-ramp): the glow-ignoring plan earns the gold star in just over 5 % of its wins, on the bound - to be looked at again with "glow matters" after the release' },
  ...[[1, 15], [2, 9.5]].map(([stage, rec]) => ({ stage, rec, dir: 'max', d: 2, unit: 's (p90)', name: 'longest still stretch', why: 'in the slowest tenth of runs the front holds still longer than 8 s (a stand-off while a squad stands or a gate is capped); accepted for the release' })),
  { stage: 1, rec: 16, dir: 'min', d: 0, unit: '%', name: 'newcomer losses', why: 'a newcomer who loses stage 1 has defeated few reds; the practice, the line pill and the loss tip carry the way in; accepted for the release' },
  ...[[2, 0.8], [3, 1.1]].map(([stage, rec]) => ({ stage, rec, dir: 'max', d: 1, unit: 's outside 55-75 s', name: 'planner median time', why: 'the perfect planner is about a second under the 55 s floor; human-model wins take longer; accepted for the release' })),
  { stage: 2, rec: 51, dir: 'max', d: 1, unit: '% (worst rule)', name: 'single-idea rules', why: 'hold-centre-pop wins about 51 %, a point over 50 %, on the stage that is the step; accepted for the release' },
  { stage: 3, rec: 15.3, dir: 'max', d: 1, unit: '% (worst rule)', name: 'single-idea rules', why: 'sweep-4 wins just over 15 %, on the bound; accepted for the release' },
  ...[[2, 1.1], [3, 2.1]].map(([stage, rec]) => ({ stage, rec, dir: 'max', d: 1, unit: '% of wins', name: 'wins with the line below the gate row in their last 10 s', why: '1-2 % of wins come back late with the red line below the gate row; accepted for the release' })),
  ...[[2, 0.597], [3, 0.568]].map(([stage, rec]) => ({ stage, rec, dir: 'min', d: 3, unit: '(median front)', name: 'highest front within 10 s of x999 opening', why: 'the push after x999 or a pop peaks at about the 0.6 line (S2 0.60, S3 0.57), on the bound; accepted for the release' })),
].map((k) => ({ ...k, date: '2026-12-19' }));
const knownOf = (stage, name) => KNOWN.find((k) => k.stage === stage && name.startsWith(k.name));
/** U1 B1: the ceilings are checked on the full run only (the default seeds, no --config; a stage subset or --nosweep is fine) */
const FULL_RUN = !QUICK && !opt('seeds', null) && !opt('pseeds', null) && !opt('ipseeds', null) && !opt('scan', null) && !opt('nclock', null) && !opt('config', null);
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const gate = (stage, id, name, value, ok, target, metric) => {
  let k = ok ? null : knownOf(stage, name);
  let ceil = '';
  let worse = false;
  if (k) {
    if (!FULL_RUN) ceil = `  (ceiling ${k.rec} not checked: not the full run)`;
    else if (metric === undefined || metric === null || Number.isNaN(metric)) { worse = true; ceil = `  (no value to hold against the ceiling ${k.rec})`; }
    else {
      const m = Number.isFinite(metric) ? round(metric, k.d) : metric;
      worse = k.dir === 'min' ? !(m >= k.rec) : !(m <= k.rec);
      ceil = `  [ceiling: ${k.dir === 'min' ? '>=' : '<='} ${k.rec} ${k.unit}, now ${Number.isFinite(m) ? m : 'out of band'}${worse ? ' - WORSE than recorded' : ''}]`;
    }
  }
  if (worse) { rows.push({ stage, id, name, value, ok: false, target, worse: true, ceiling: k.rec, metric }); log(`FAIL  S${stage} (${id}) ${name}: ${value}  [required ${target}]${ceil}  (a KNOWN line since ${k.date} that got worse)`); return; }
  rows.push({ stage, id, name, value, ok, target, known: k ? `${k.why} (${k.date})` : undefined, ...(k ? { ceiling: k.rec, dir: k.dir, metric } : {}) });
  log(`${ok ? 'PASS' : k ? 'KNOWN' : 'FAIL'}  S${stage} (${id}) ${name}: ${value}  [required ${target}]${ceil}${k ? `  KNOWN since ${k.date}: ${k.why}` : ''}`);
};
const info = (stage, name, value) => { rows.push({ stage, name, value, ok: null }); log(`INFO  S${stage} ${name}: ${value}`); };
const pc = (x) => (x == null || !Number.isFinite(x) ? '-' : (100 * x).toFixed(0) + '%');
const pc1 = (x) => (x == null || !Number.isFinite(x) ? '-' : (100 * x).toFixed(1) + '%');
const f1 = (x) => (x == null || !Number.isFinite(x) ? '-' : x.toFixed(1));
const t0 = Date.now();
const winRate = (rs) => rs.filter((r) => r.win).length / rs.length;
const star3 = (rs) => { const w = rs.filter((r) => r.win); return w.length ? w.filter((r) => r.stars === 3).length / w.length : NaN; };
const over95 = (rs) => rs.filter((r) => r.time > 95).length / rs.length;

const REQ = {
  plan: { 1: 0.9, 2: 0.9, 3: 0.85 },
  h25: { 1: 0.6, 2: 0.55, 3: 0.5 },
  h10: { 1: 0.85, 2: 0.75, 3: 0.65 },
  h10max: { 3: 0.97 },
  // P2g (director, after A1): stage 1 is the on-ramp - its single-idea line is "centre-only <= 5% and no single idea
  // averages more than 1.5 stars"; stage 2 is the step - the worst single idea <= 50% and centre-only <= 5%
  single: { 2: 0.5, 3: 0.15 },
  centre: { 1: 0.05, 2: 0.05 },
  // R1 (director): a player who never defends never gets three stars on stage 1. R1.1 (director): stage 1 single ideas
  // average UNDER 2.0 stars; and a squad cleared by a FEVER pop counts as defended, so the line is "a player who never
  // clears a squad by any means never gets three stars on stage 1" (noClearThree, below)
  singleStars: { 1: 2.0 },
  noClearThree: { 1: true },
  plannerTime: { 1: [45, 60], 2: [55, 75], 3: [55, 75] },
  newcomer: { 1: [0.6, 0.8], 2: [0.45, 0.65] },
};
const SINGLE = ['nothing', 'hold-x20', 'hold-centre', 'hold-centre-pop', 'hold-biggest', 'dig-first', 'sweep-1', 'sweep-2', 'sweep-4', 'biggest-open'];
const SMALL_NOGLOW = ['reactive', 'reactive-rings', 'x20-fever-x999', 'x20-x99-fever-x999'];

// human plans that ignore the glow: a genuine search (route x defend x feeder x pop aim), picked by the human model
function ignoreCandidates() {
  const c = [];
  for (const route of ['s20', 's30', 'fever', 's0']) for (const defend of ['always', 'big']) for (const feeder of ['topup', 'rotate']) for (const popAim of ['plug', 'here']) {
    const P = { ...HUMAN_PLAN, glow: 'ignore', defend, feeder, popAim };
    if (route === 'fever') { P.x999 = 'fever'; P.digOrder = [0]; }
    if (route === 's0') { P.digAt = { 0: 0, 2: 0 }; P.digMinF = 0; }
    if (route === 's30') P.digAt = { 0: 0, 2: 30 };
    c.push({ id: `ignore|${route}|def:${defend}|${feeder}|pop:${popAim}`, P });
  }
  return c;
}
// read ablations of the human's plan: one read swapped off at a time
const ABL = {
  'glow read off (ignore)': { glow: 'ignore' },
  'squad read off (never defend)': { defend: 'never', defMinF: 0 },
  'ring read off (rotate feeder)': { feeder: 'rotate' },
  'FEVER read off (never pop)': { pop: 'never' },
  'FEVER aim off (pop where it is)': { popAim: 'here' },
  'front read off (x999 dig at 20 s whatever the line)': { digMinF: 0 },
};

const top = (M, n) => M.map((row, i) => ({ i, w: row.filter((x) => x > 0).length / row.length })).sort((a, b) => b.w - a.w).slice(0, n);
const OUT = {};

for (const st of STAGE_LIST) {
  const P = paramsOf(st);
  const over = { params: P, K };
  const O = (OUT[st] = {});
  log(`\n=== STAGE ${st} "${P.name}"  Fr ${P.Fr} R0 ${P.R0} glow ${JSON.stringify(P.glow)} goldStar ${P.goldStar}  seeds ${SEEDS} planner ${PSEEDS} pick ${SCAN}`);
  // ---- picks on seeds 0.. ----
  const clocks = sampleClock(NCLOCK, 11 + st);
  const MC = await runScan(st, clocks.map((g) => ({ atk: { name: 'clock', G: g } })), SCAN, over, 0);
  const c4 = top(MC, 4);
  const MC2 = await runScan(st, c4.map((x) => ({ atk: { name: 'clock', G: clocks[x.i] } })), SCAN, over, SCAN);
  const cBest = c4.map((x, j) => ({ ...x, w2: (x.w + MC2[j].filter((v) => v > 0).length / SCAN) / 2 })).sort((a, b) => b.w2 - a.w2)[0];
  const scheds = allSchedules();
  const MS = await runScan(st, scheds.map((s) => ({ sched: s.G })), SCAN, over, 0);
  const sBest = top(MS, 1)[0];
  let tBest = null; let TS = null;
  if (P.swing) { TS = typeScheds(); const MT = await runScan(st, TS.map((g) => ({ atk: { name: 'typesched', G: g } })), SCAN, over, 0); tBest = top(MT, 1)[0]; }
  const tinyNo = TINY.filter((o) => o.glow === 'no');
  const MTi = await runScan(st, tinyNo.map((o) => ({ atk: { name: 'tiny', o } })), SCAN, over, 0);
  const tiBest = top(MTi, 1)[0];
  const ign = ignoreCandidates();
  const HI = await runCells(ign.map((c) => ({ st, spec: { kind: 'human', opts: { react: 0.35, slip: 0.25, plan: c.P } }, over, seeds: SCAN, k0: 0 })));
  const iBest = HI.map((rs, i) => ({ i, w: winRate(rs) })).sort((a, b) => b.w - a.w)[0];
  log(`picks (seeds 0..${SCAN - 1}): clock schedule ${pc(cBest.w2)} (of ${NCLOCK}, 2x${SCAN} seeds) ${JSON.stringify(clocks[cBest.i])}`);
  log(`  author schedule ${pc(sBest.w)} [${scheds[sBest.i].id}]${tBest ? `; type-aware schedule ${pc(tBest.w)} ${JSON.stringify(TS[tBest.i])}` : ''}`);
  log(`  small no-glow rule ${pc(tiBest.w)} ${JSON.stringify(tinyNo[tiBest.i])}; glow-ignoring human plan ${pc(iBest.w)} [${ign[iBest.i].id}]`);
  // ---- fresh-seed battery ----
  const cells = [];
  const add = (key, spec, seeds, ov = over) => cells.push({ key, st, spec, over: ov, seeds, k0: FRESH });
  const H = (slip, plan = HUMAN_PLAN, react = 0.35) => ({ kind: 'human', opts: { react, slip, plan } });
  add('planner', { kind: 'planner', opts: {} }, PSEEDS);
  add('never-defend', { kind: 'planner', opts: { restrict: { noDefend: true } } }, PSEEDS);
  // (R1.1) the planner that never clears a squad: it never fires into one and never pops while one is announced or standing
  if (REQ.noClearThree[st]) add('never-clears', { kind: 'planner', opts: { restrict: { noDefend: true, noSquadPop: true } } }, PSEEDS);
  add('never-x99', { kind: 'planner', opts: { restrict: { ban: { 0: true } } } }, st === 1 ? PSEEDS : IPSEEDS);
  add('planner-no-glow', { kind: 'planner', opts: { restrict: { glow: ['ignore'] } } }, IPSEEDS);
  add('never-x999-never-fever', { kind: 'planner', opts: { restrict: { ban: { 2: true }, banPop: true } } }, IPSEEDS);
  add('newcomer', { kind: 'human', opts: { ...NEWCOMER } }, SEEDS);
  add('h25', H(0.25), SEEDS); add('h10', H(0.1), SEEDS); add('h25-slow', H(0.25, HUMAN_PLAN, 0.8), SEEDS); add('h10-slow', H(0.1, HUMAN_PLAN, 0.8), SEEDS);
  add('ign25', H(0.25, ign[iBest.i].P), SEEDS); add('ign10', H(0.1, ign[iBest.i].P), SEEDS);
  for (const [n, o] of Object.entries(ABL)) { add('abl25:' + n, H(0.25, { ...HUMAN_PLAN, ...o }), SEEDS); add('ablP:' + n, { kind: 'brain', P: { ...HUMAN_PLAN, ...o } }, SEEDS); }
  add('plan-perfect', { kind: 'brain', P: HUMAN_PLAN }, SEEDS);
  for (const n of [...SINGLE, ...SMALL_NOGLOW, 'glow-chaser']) add(n, { kind: 'lazy', name: n }, SEEDS);
  add('clock', { kind: 'atk', name: 'clock', G: clocks[cBest.i] }, SEEDS);
  add('author-schedule', { kind: 'sched', G: scheds[sBest.i].G }, SEEDS);
  if (tBest) add('type-schedule', { kind: 'atk', name: 'typesched', G: TS[tBest.i] }, SEEDS);
  add('tiny-noglow', { kind: 'atk', name: 'tiny', o: tinyNo[tiBest.i] }, SEEDS);
  for (const n of ['chase-dig-pop-def', 'chase-dig-pop-def-rings']) add(n, { kind: 'atk', name: n }, SEEDS);
  if (!has('nosweep')) for (const fm of [0.9, 1.1]) {
    const o2 = { params: P, K, fr: fm };
    add('h25@' + fm, H(0.25), SEEDS, o2); add('h10@' + fm, H(0.1), SEEDS, o2);
    add('planner@' + fm, { kind: 'planner', opts: {} }, IPSEEDS, o2);
    add('clock@' + fm, { kind: 'atk', name: 'clock', G: clocks[cBest.i] }, SEEDS, o2);
    add('tiny-noglow@' + fm, { kind: 'atk', name: 'tiny', o: tinyNo[tiBest.i] }, SEEDS, o2);
  }
  const res = await runCells(cells);
  const X = {}; cells.forEach((c, i) => { X[c.key] = res[i]; });
  O.X = Object.fromEntries(Object.entries(X).map(([k, v]) => [k, { n: v.length, win: winRate(v), tMed: agg(v).tMed, star3: star3(v), over95: over95(v) }]));
  const A = (k) => agg(X[k]);
  const W = (k) => winRate(X[k]);
  // ---- table ----
  log('row'.padEnd(52) + '   n  win%  tMed  tWin lossMin  >95s star3/win gold%(med win)');
  for (const k of Object.keys(X)) {
    const a = A(k), w = X[k].filter((r) => r.win);
    log(k.padEnd(52) + String(X[k].length).padStart(4) + pc(a.win).padStart(6) + f1(a.tMed).padStart(6) + f1(a.tWinMed).padStart(6) + f1(a.tLossMin).padStart(8) + pc(over95(X[k])).padStart(6) + pc(star3(X[k])).padStart(10) + f1(100 * median(w.map((r) => r.goldShare))).padStart(8));
  }
  // ---- required lines ----
  gate(st, 'a', 'planner wins', pc(W('planner')), W('planner') >= REQ.plan[st], `>= ${pc(REQ.plan[st])}`);
  gate(st, 'b', 'human 25% slips wins', pc(W('h25')), W('h25') >= REQ.h25[st], `>= ${pc(REQ.h25[st])}`);
  const h10ok = W('h10') >= REQ.h10[st] && (!REQ.h10max[st] || W('h10') <= REQ.h10max[st]);
  gate(st, 'b', 'human 10% slips wins', pc(W('h10')), h10ok, `>= ${pc(REQ.h10[st])}${REQ.h10max[st] ? ', <= ' + pc(REQ.h10max[st]) : ''}`);
  const pm = A('planner').tMed;
  const [pt0, pt1] = REQ.plannerTime[st];
  const pm1 = round(pm, 1);
  gate(st, 'c', 'planner median time', `${f1(pm)} s`, pm >= pt0 && pm <= pt1, `${pt0}-${pt1} s`, Math.max(0, pt0 - pm1, pm1 - pt1));
  const hm25 = A('h25').tMed, hm10 = A('h10').tMed;
  gate(st, 'c', 'human median time (25% / 10%)', `${f1(hm25)} / ${f1(hm10)} s`, hm25 >= 60 && hm25 <= 90 && hm10 >= 60 && hm10 <= 90, '60-90 s');
  const o95 = Math.max(over95(X.h25), over95(X.h10));
  gate(st, 'c', 'human games above 95 s (25% / 10%)', `${pc(over95(X.h25))} / ${pc(over95(X.h10))}`, o95 <= 0.05, '<= 5%');
  let lossMin = Infinity; for (const v of Object.values(X)) for (const r of v) if (!r.win && r.time < lossMin) lossMin = r.time;
  gate(st, 'c', 'earliest loss, any bot (P1d: 25 s)', `${f1(lossMin)} s`, lossMin >= 25, '>= 25 s');
  if (!has('nosweep')) {
    const d25 = Math.max(Math.abs(W('h25@0.9') - W('h25')), Math.abs(W('h25@1.1') - W('h25')));
    const d10 = Math.max(Math.abs(W('h10@0.9') - W('h10')), Math.abs(W('h10@1.1') - W('h10')));
    gate(st, 'd', '+-10% frontage, human rows (x0.9 / x1 / x1.1)', `25%: ${pc(W('h25@0.9'))}/${pc(W('h25'))}/${pc(W('h25@1.1'))}; 10%: ${pc(W('h10@0.9'))}/${pc(W('h10'))}/${pc(W('h10@1.1'))}`, d25 <= 0.2 && d10 <= 0.2, 'each move <= 20 points');
  }
  const singles = [...SINGLE.map((n) => [n, W(n)]), ['planner never defends', W('never-defend')]];
  if (st === 1) singles.push(['planner never digs x99', W('never-x99')]);
  const sw = singles.sort((a, b) => b[1] - a[1]);
  const swText = `${sw[0][0]} ${pc(sw[0][1])}; ${sw.slice(1, 4).map(([n, w]) => n + ' ' + pc(w)).join(', ')}`;
  if (REQ.single[st] != null) gate(st, 'e', 'single-idea rules (worst first)', swText, sw[0][1] <= REQ.single[st], `each <= ${pc(REQ.single[st])}`, 100 * sw[0][1]);
  else info(st, 'single-idea rules (worst first)', swText);
  if (REQ.centre[st] != null) gate(st, 'e', 'centre-only (hold-centre) wins', pc(W('hold-centre')), W('hold-centre') <= REQ.centre[st], `<= ${pc(REQ.centre[st])}`);
  if (REQ.singleStars[st] != null) {
    // mean stars over ALL runs (a loss is 0) and the 0/1/2/3 distribution: a seized gate costs the second star
    const keyOf = { 'planner never defends': 'never-defend', 'planner never digs x99': 'never-x99' };
    const ms = singles.map(([n]) => { const rs = X[keyOf[n] || n]; const d = [0, 1, 2, 3].map((k) => rs.filter((r) => (r.win ? r.stars : 0) === k).length); return [n, d.reduce((a, c, k) => a + c * k, 0) / rs.length, d]; }).sort((a, b) => b[1] - a[1]);
    gate(st, 'e', 'single-idea mean stars (worst first; runs with 0/1/2/3 stars)', ms.slice(0, 4).map(([n, m, d]) => `${n} ${m.toFixed(2)} [${d.join('/')}]`).join('; '), ms[0][1] < REQ.singleStars[st], `each < ${REQ.singleStars[st].toFixed(1)}`);
  }
  if (REQ.noClearThree[st]) {
    // (R1.1) the players that never clear a squad by any means: biggest-open (it never fires into a halted gate) and the
    // planner that neither fires into a squad nor pops FEVER while one is announced or standing. The planner that only
    // never defends left this line: it pops FEVER whenever the meter is full, and a pop clears every standing squad -
    // a squad cleared by a pop counts as defended (the director's decision), so that planner does clear squads.
    const three = (k) => X[k].filter((r) => r.win && r.stars === 3).length;
    gate(st, 'e', 'players who never clear a squad by any means: runs with three stars (biggest-open / planner that never fires into a squad nor pops near one)', `${three('biggest-open')} of ${X['biggest-open'].length} / ${three('never-clears')} of ${X['never-clears'].length}`, three('biggest-open') === 0 && three('never-clears') === 0, 'none');
    info(st, 'planner never defends (but pops): runs with three stars', `${three('never-defend')} of ${X['never-defend'].length}`);
  }
  const gap = W('h25') - W('ign25');
  gate(st, 'f', 'glow matters: reading plan vs best glow-ignoring plan, 25% slips', `${pc(W('h25'))} vs ${pc(W('ign25'))} (${(100 * gap).toFixed(0)} points)`, gap >= 0.25, '>= 25 points', 100 * gap);
  const sr = star3(X.h10), si = star3(X.ign10);
  gate(st, 'f', 'gold-rush star, share of wins: reading human 10% / glow-ignoring plan 10%', `${pc1(sr)} / ${pc1(si)}`, sr >= 0.2 && sr <= 0.4 && !(si > 0.05), 'reading 20-40%, ignoring <= 5%', sr >= 0.2 && sr <= 0.4 ? 100 * si : Infinity);
  // ---- P1d: the front tells the story (human model 25% and 10% slips; losses of every bot for the slide) ----
  const ovr = (P.K && P.K.OVERRUN) ?? (K && K.OVERRUN) ?? 0.25;
  const fm = frontMetrics([...X.h25, ...X.h10], ovr);
  const allLoss = Object.entries(X).filter(([k]) => !k.includes('@')).flatMap(([, v]) => v);
  const fl = frontMetrics(allLoss, ovr);
  O.front = { human: fm, losses: { slideP10: fl.slideP10, slideMin: fl.slideMin, slide: fl.slide } };
  for (const [name, value, ok, target, metric] of frontLines(fm, fl)) gate(st, 'front', name, value, ok, target, metric);
  info(st, 'front at 30 s / 60 s, median (human 25% and 10%)', `${fm.at30?.toFixed(2)} / ${fm.at60?.toFixed(2)}`);
  // ---- P1d: a way in (stage 1) ----
  const killsOf = (r) => r.kField + r.kStream + r.kFever + r.kStomp;
  const ncLoss = X.newcomer.filter((r) => !r.win).map((r) => { const k = killsOf(r); return k / Math.max(1, k + r.redLeft); });
  const ncDef = median(ncLoss);
  if (REQ.newcomer[st]) {
    const [n0, n1] = REQ.newcomer[st];
    gate(st, 'way in', 'newcomer wins', pc(W('newcomer')), W('newcomer') >= n0 && W('newcomer') <= n1, `${pc(n0)}-${pc(n1)}`);
  } else info(st, 'newcomer wins', pc(W('newcomer')));
  if (st === 1) gate(st, 'way in', 'newcomer losses: share of the reds defeated (median)', pc(ncDef), !(ncDef < 0.35), '>= 35%', 100 * ncDef);
  else info(st, 'newcomer: reds defeated in its losses (median)', pc(ncDef));
  // ---- reported ----
  const sch = [['clock schedule', W('clock')], ['author schedule', W('author-schedule')]];
  if (tBest) sch.push(['type-aware schedule', W('type-schedule')]);
  sch.sort((a, b) => b[1] - a[1]);
  info(st, 'REPORTED best clock-aware memorised schedule (fresh seeds)', `${pc(sch[0][1])} (${sch.map(([n, w]) => n + ' ' + pc(w)).join(', ')})`);
  const sm = [['TINY no-glow best', W('tiny-noglow')], ...SMALL_NOGLOW.map((n) => [n, W(n)])].sort((a, b) => b[1] - a[1]);
  info(st, 'REPORTED best small rule that does not read the glow', `${sm[0][0]} ${pc(sm[0][1])} (${sm.slice(1).map(([n, w]) => n + ' ' + pc(w)).join(', ')})`);
  info(st, 'small glow-reading rules (reference)', ['glow-chaser', 'chase-dig-pop-def', 'chase-dig-pop-def-rings'].map((n) => n + ' ' + pc(W(n))).join(', '));
  if (!has('nosweep')) info(st, 'frontage sweep, other rows (x0.9 / x1 / x1.1)', ['planner', 'clock', 'tiny-noglow'].map((k) => `${k} ${pc(W(k + '@0.9'))}/${pc(W(k))}/${pc(W(k + '@1.1'))}`).join(', '));
  info(st, 'planner with the glow banned / never x999 and never FEVER / never digs x99', `${pc(W('planner-no-glow'))} (median ${f1(A('planner-no-glow').tMed)} s) / ${pc(W('never-x999-never-fever'))} / ${pc(W('never-x99'))}`);
  info(st, 'readers 0.35 s vs 0.8 s (25% / 10% slips)', `${pc(W('h25'))} vs ${pc(W('h25-slow'))} / ${pc(W('h10'))} vs ${pc(W('h10-slow'))}`);
  info(st, 'read ablations, human 25% slips (win, points lost vs the full plan)', Object.keys(ABL).map((n) => `${n} ${pc(W('abl25:' + n))} (${(100 * (W('h25') - W('abl25:' + n))).toFixed(0)})`).join('; '));
  info(st, `read ablations, perfect hands (full plan ${pc(W('plan-perfect'))})`, Object.keys(ABL).map((n) => `${n} ${pc(W('ablP:' + n))}`).join('; '));
  const gm = (rs) => f1(100 * median(rs.filter((r) => r.win).map((r) => r.goldShare)));
  info(st, 'gold share of wins, median (reading 10% / ignoring 10% / planner)', `${gm(X.h10)}% / ${gm(X.ign10)}% / ${gm(X.planner)}%`);
  info(st, 'gold-rush star share of wins, planner / human 25%', `${pc(star3(X.planner))} / ${pc(star3(X.h25))}`);
  const P_ = X.planner;
  const ag = P_.flatMap((r) => (r.bot ? r.bot.actGaps || [] : [])), mg = P_.flatMap((r) => (r.bot ? r.bot.modeGaps || [] : []));
  info(st, 'planner: s between changes of what it does / of mode (median)', `${f1(median(ag))} / ${f1(median(mg))}`);
  const fx = (arr, g) => f1(median(arr.map((r) => r.first[g])));
  info(st, 'first x20 / x99 / x999 (median s): planner; human 25%', `${fx(P_, 'x20')} / ${fx(P_, 'x99')} / ${fx(P_, 'x999')}; ${fx(X.h25, 'x20')} / ${fx(X.h25, 'x99')} / ${fx(X.h25, 'x999')}`);
  info(st, 'final army (median of wins): planner / human 25%', `${Math.round(median(P_.filter((r) => r.win).map((r) => r.A)) ?? 0)} / ${Math.round(median(X.h25.filter((r) => r.win).map((r) => r.A)) ?? 0)}`);
  log(`(stage ${st} done, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}

// ---------- determinism ----------
{
  const st = STAGE_LIST[0];
  const over = { params: paramsOf(st), K };
  let ok = true; const det = [];
  for (const sp of [{ kind: 'human', opts: { slip: 0.25 } }, { kind: 'lazy', name: 'biggest-open' }, { kind: 'atk', name: 'tiny', o: TINY[0] }]) for (const k of [3, 11]) {
    const h1 = play(st, factory(sp), k, over).hash, h2 = play(st, factory(sp), k, over).hash;
    if (h1 !== h2) ok = false; det.push(h1);
  }
  const pooled = (await runCells([{ st, spec: { kind: 'lazy', name: 'biggest-open' }, over, seeds: 1, k0: FRESH }]))[0][0].hash;
  const local = play(st, factory({ kind: 'lazy', name: 'biggest-open' }), FRESH, over).hash;
  if (pooled !== local) ok = false;
  gate(0, '-', 'determinism (same seed, same hash; worker == in-process)', `${det.length} replays; pooled ${pooled} vs local ${local}`, ok, 'all equal');
}

const req = rows.filter((r) => r.ok !== null);
const fails = req.filter((r) => !r.ok && !r.known);
const knowns = req.filter((r) => !r.ok && r.known);
if (FULL_RUN) log(`(U1 B1) KNOWN ceilings checked: ${knowns.length} held${fails.some((r) => r.worse) ? `, ${fails.filter((r) => r.worse).length} got worse` : ''}`);
log(`\n${req.length - fails.length - knowns.length} PASS, ${fails.length} FAIL, ${knowns.length} KNOWN of the required lines  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
if (knowns.length) log('KNOWN: ' + knowns.map((r) => `S${r.stage} (${r.id}) ${r.name}`).join('; '));
if (fails.length) log('FAILED: ' + fails.map((r) => `S${r.stage} (${r.id}) ${r.name}`).join('; '));
if (opt('out', null)) fs.writeFileSync(opt('out'), lines.join('\n') + '\n');
if (opt('json', null)) fs.writeFileSync(opt('json'), JSON.stringify({ rows, out: OUT }, null, 1));
closePool();
process.exitCode = fails.length ? 1 : 0;
