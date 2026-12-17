// Gate Rush v3 - CI for DIRECTION 6.2 (stages 1-3). Exit code 1 when any gate row fails.
//   node src/sim3/ci.js                       full run (300 seeds per cell, the stage data in stages.js)
//   node src/sim3/ci.js --quick               tuning run (fewer seeds)
//   options: --seeds n --pseeds n --scan n (script-pick seeds) --config file.json ({K, P:{1:{..}}}) --out file --json file
//            --stages 1,2,3 --nosweep --noscan --table (print the bot tables only, no gate rows)
// Every number printed comes from this run; nothing is read from earlier runs.
import fs from 'node:fs';
import { runCells, runScan, closePool } from './pool.js';
import { allScripts, allSchedules } from './scripts.js';
import { STAGES } from './stages.js';
import { LAZY } from './bots.js';
import { agg, mean, median, quant } from './agg.js';
import { play } from './run.js';
import { factory } from './registry.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);
const QUICK = has('quick');
const SEEDS = Number(opt('seeds', QUICK ? 60 : 300));
const PSEEDS = Number(opt('pseeds', QUICK ? 30 : 300));
const SCAN = Number(opt('scan', QUICK ? 40 : 100));
const STAGE_LIST = opt('stages', '1,2,3').split(',').map(Number);
const cfg = opt('config', null) ? JSON.parse(fs.readFileSync(opt('config'), 'utf8')) : {};
const K = cfg.K || undefined;
const paramsOf = (st) => ({ ...STAGES[st], ...((cfg.P && cfg.P[st]) || {}) });
const FRESH = 1000; // validation seeds start here (picks are made on 0..SCAN-1)

const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
const rows = [];
const gate = (stage, name, value, ok, target) => { rows.push({ stage, name, value, ok, target }); log(`${ok ? 'PASS' : 'FAIL'}  S${stage} ${name}: ${value}  (target ${target})`); };
const info = (stage, name, value) => { rows.push({ stage, name, value, ok: null }); log(`INFO  S${stage} ${name}: ${value}`); };
const pc = (x) => (x == null ? '-' : (100 * x).toFixed(0) + '%');
const f1 = (x) => (x == null || !Number.isFinite(x) ? '-' : x.toFixed(1));
const t0 = Date.now();

const LAZY_ROWS = ['nothing', 'hold-x20', 'hold-biggest', 'dig-first', 'sweep-1', 'sweep-2', 'sweep-4', 'reactive', 'reactive-rings', 'biggest-open'];
const LINE_ROWS = ['x20-fever-x999', 'x20-x99-fever-x999'];
const lazyCap = (st) => (st === 1 ? 0.25 : 0.15);
const planTarget = (st) => (st === 3 ? 0.85 : 0.9);
const humanTarget = { 1: [0.75, 1], 2: [0.65, 1], 3: [0.55, 0.7] };

// ---------- 1. script scan: pick the best reflex script and the best open-loop schedule on SCAN seeds ----------
const scripts = allScripts(), scheds = allSchedules();
const picks = {};
async function pickScripts(st, over) {
  if (has('noscan')) return { best: scripts[0], top: [scripts[0].P], sched: scheds[0], pickWin: NaN, schedPickWin: NaN, oracle: NaN };
  const M = await runScan(st, scripts.map((s) => s.P), SCAN, over);
  const wins = M.map((row) => row.filter((x) => x > 0).length / SCAN);
  const order = wins.map((w, i) => i).sort((a, b) => wins[b] - wins[a]);
  let oracle = 0; for (let k = 0; k < SCAN; k++) if (M.some((row) => row[k] > 0)) oracle++;
  const MS = await runScan(st, scheds.map((s) => ({ sched: s.G })), SCAN, over);
  const sw = MS.map((row) => row.filter((x) => x > 0).length / SCAN);
  let bs = 0; for (let i = 1; i < sw.length; i++) if (sw[i] > sw[bs]) bs = i;
  // route classes among the picked scripts' wins (for the best-route vs worst-winning-route row)
  return { best: scripts[order[0]], top: order.slice(0, 3).map((i) => scripts[i].P), top10: order.slice(0, 10).map((i) => scripts[i]), sched: scheds[bs], pickWin: wins[order[0]], schedPickWin: sw[bs], oracle: oracle / SCAN };
}

// ---------- the battery for one stage at one red mass ----------
function battery(st, over, pk, full) {
  const cells = [];
  const add = (key, spec, seeds) => cells.push({ key, st, spec, over, seeds, k0: FRESH });
  for (const n of [...LAZY_ROWS, ...LINE_ROWS]) add(n, { kind: 'lazy', name: n }, SEEDS);
  add('best-script', { kind: 'brain', P: pk.best.P, name: 'best-script' }, SEEDS);
  add('best-schedule', { kind: 'sched', G: pk.sched.G, name: 'best-schedule' }, SEEDS);
  add('planner', { kind: 'planner', opts: { base: pk.top } }, PSEEDS);
  add('human-0.35', { kind: 'human', opts: { react: 0.35 } }, SEEDS);
  add('human-0.8', { kind: 'human', opts: { react: 0.8 } }, SEEDS);
  if (over.mass === 1) {
    add('planner-then-topup', { kind: 'planner', opts: { base: pk.top, endgame: 'topup' } }, PSEEDS);
    add('planner-no-seed', { kind: 'planner', opts: {} }, PSEEDS); // the planner without the scan's scripts as base plans
  }
  if (full) {
    add('never-x99', { kind: 'planner', opts: { base: pk.top, restrict: { ban: { 0: true } } } }, PSEEDS);
    add('never-x999-never-fever', { kind: 'planner', opts: { base: pk.top, restrict: { ban: { 2: true }, banPop: true } } }, PSEEDS);
    add('never-defend', { kind: 'planner', opts: { base: pk.top, restrict: { noDefend: true } } }, PSEEDS);
  }
  return cells;
}

const R = {}; // R[st][mass][key] = results[]
const PK = {};
for (const st of STAGE_LIST) {
  R[st] = {};
  for (const mass of has('nosweep') ? [1] : [1, 0.9, 1.1]) {
    const over = { K, params: paramsOf(st), mass };
    const pk = mass === 1 ? (PK[st] = await pickScripts(st, over)) : PK[st];
    const cells = battery(st, over, pk, true);
    const res = await runCells(cells);
    R[st][mass] = {};
    cells.forEach((c, i) => { R[st][mass][c.key] = res[i]; });
    // the sweep also re-picks the best script / schedule at that mass (a reviewer would)
    if (mass !== 1 && !has('noscan')) {
      const pm = await pickScripts(st, over);
      const r2 = await runCells([
        { st, spec: { kind: 'brain', P: pm.best.P }, over, seeds: SEEDS, k0: FRESH },
        { st, spec: { kind: 'sched', G: pm.sched.G }, over, seeds: SEEDS, k0: FRESH },
      ]);
      R[st][mass]['best-script'] = r2[0]; R[st][mass]['best-schedule'] = r2[1];
    }
    // extra robustness sweep (INFO): +-10% red FRONTAGE (Fr), the lever the win rates actually depend on
    if (mass === 1 && !has('nosweep')) {
      for (const fm of [0.9, 1.1]) {
        const p2 = paramsOf(st); const o2 = { K, params: { ...p2, Fr: Math.round((p2.Fr ?? 180) * fm) }, mass: 1 };
        const keys = ['planner', 'human-0.35', 'best-script', 'best-schedule', 'reactive-rings', 'biggest-open'];
        const specs = { planner: { kind: 'planner', opts: { base: pk.top } }, 'human-0.35': { kind: 'human', opts: { react: 0.35 } }, 'best-script': { kind: 'brain', P: pk.best.P }, 'best-schedule': { kind: 'sched', G: pk.sched.G }, 'reactive-rings': { kind: 'lazy', name: 'reactive-rings' }, 'biggest-open': { kind: 'lazy', name: 'biggest-open' } };
        const rr = await runCells(keys.map((k) => ({ st, spec: specs[k], over: o2, seeds: k === 'planner' ? PSEEDS : SEEDS, k0: FRESH })));
        (R[st].fr ||= {})[fm] = Object.fromEntries(keys.map((k, i) => [k, rr[i]]));
      }
    }
    console.error(`  stage ${st} mass ${mass} done (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
}

// ---------- report ----------
const A = (st, key, mass = 1) => agg(R[st][mass][key]);
const HEAD2 = 'bot'.padEnd(24) + ' win%  -10%  +10%  tWinMed  tMed lossMin  tMax  >90   A_end  gate%   x20   x99  x999 seiz pops';
for (const st of STAGE_LIST) {
  log(`\n=== STAGE ${st} "${STAGES[st].name}"  seeds ${SEEDS} (planner rows ${PSEEDS}), validation seeds ${FRESH}..; mass sweep x0.9 / x1.1`);
  log(`best reflex script (picked on ${SCAN} seeds, ${pc(PK[st].pickWin)} there): ${PK[st].best.id}`);
  log(`best open-loop schedule (picked on ${SCAN} seeds, ${pc(PK[st].schedPickWin)} there): ${PK[st].sched.id}`);
  log(`per-seed oracle over all ${scripts.length} reflex scripts (pick seeds): ${pc(PK[st].oracle)}`);
  log(HEAD2);
  for (const key of Object.keys(R[st][1])) {
    const a = A(st, key), lo = R[st][0.9] && R[st][0.9][key] ? A(st, key, 0.9) : null, hi = R[st][1.1] && R[st][1.1][key] ? A(st, key, 1.1) : null;
    log(key.padEnd(24) + pc(a.win).padStart(5) + pc(lo && lo.win).padStart(6) + pc(hi && hi.win).padStart(6) + f1(a.tWinMed).padStart(9) + f1(a.tMed).padStart(6) + f1(a.tLossMin).padStart(8) + f1(a.tMax).padStart(6) + String(a.over90).padStart(5) +
      String(Math.round(a.A ?? 0)).padStart(8) + pc(a.gateShare).padStart(7) + f1(a.x20).padStart(6) + f1(a.x99).padStart(6) + f1(a.x999).padStart(6) + (a.seized ?? 0).toFixed(2).padStart(5) + (a.pops ?? 0).toFixed(2).padStart(5));
  }
}

if (has('table')) { closePool(); process.exit(0); }

log('\n=== GATE ROWS (DIRECTION 6.2) ===');
for (const st of STAGE_LIST) {
  const w = (k, m = 1) => A(st, k, m).win;
  // lazy rows
  for (const n of ['nothing', 'hold-x20', 'hold-biggest', 'dig-first']) gate(st, `lazy ${n}`, pc(w(n)), w(n) <= lazyCap(st), `<= ${pc(lazyCap(st))}`);
  const sw = Math.max(w('sweep-1'), w('sweep-2'), w('sweep-4'));
  gate(st, 'lazy sweep (best of 1/2/4 s dwell)', pc(sw), sw <= lazyCap(st), `<= ${pc(lazyCap(st))}`);
  const re = Math.max(w('reactive'), w('reactive-rings'));
  gate(st, 'lazy nearest-front reactive (best of 2 variants)', pc(re), re <= lazyCap(st), `<= ${pc(lazyCap(st))}`);
  gate(st, 'lazy biggest-open', pc(w('biggest-open')), w('biggest-open') <= lazyCap(st), `<= ${pc(lazyCap(st))}`);
  // fixed scripts
  gate(st, 'best fixed script, reflex grammar (strict reading)', `${pc(w('best-script'))} fresh seeds`, w('best-script') <= 0.25, '<= 25%');
  gate(st, 'best fixed script, open-loop schedule (memorised-script reading)', `${pc(w('best-schedule'))} fresh seeds`, w('best-schedule') <= 0.25, '<= 25%');
  gate(st, 'FEVER-blast row: x20 -> FEVER -> x999 (the judge line, literal)', pc(w('x20-fever-x999')), w('x20-fever-x999') <= 0.25, '<= 25% else fallback 3.8');
  info(st, 'the same line repaired for the two-gate meter (x20, dig x99 at 6 s, top up, answer horns, FEVER at x999) - a fixed reflex script', pc(w('x20-x99-fever-x999')));
  if (R[st][1]['never-x99']) {
    if (st === 1) gate(st, 'planner never digs x99', pc(w('never-x99')), w('never-x99') <= 0.25, '<= 25%'); else info(st, 'planner never digs x99', pc(w('never-x99')));
    if (st === 3) gate(st, 'planner never digs x999 and never pops FEVER', pc(w('never-x999-never-fever')), w('never-x999-never-fever') <= 0.2, '<= 20%'); else info(st, 'planner never digs x999 and never pops FEVER', pc(w('never-x999-never-fever')));
    if (st === 3) gate(st, 'planner never defends sorties', pc(w('never-defend')), w('never-defend') <= 0.2, '<= 20%'); else info(st, 'planner never defends sorties', pc(w('never-defend')));
  }
  gate(st, 'planner (best response)', pc(w('planner')), w('planner') >= planTarget(st), `>= ${pc(planTarget(st))}`);
  const [hl, hh] = humanTarget[st];
  gate(st, 'human model (0.35 s reader, 0.2 s lag, 25% slips)', pc(w('human-0.35')), w('human-0.35') >= hl && w('human-0.35') <= hh, `${pc(hl)}${hh < 1 ? '-' + pc(hh) : '+'}`);
  const dr = Math.abs(w('human-0.35') - w('human-0.8'));
  if (st === 1) gate(st, 'readers 0.35 s vs 0.8 s', `${pc(w('human-0.35'))} vs ${pc(w('human-0.8'))} (${(100 * dr).toFixed(0)} pts)`, dr <= 0.25, 'within 25 points'); else info(st, 'readers 0.35 s vs 0.8 s', `${pc(w('human-0.35'))} vs ${pc(w('human-0.8'))}`);
  const gap = w('planner') - w('human-0.35');
  gate(st, 'planner minus human', `${(100 * gap).toFixed(0)} pts`, gap <= 0.35, '<= 35 points');
  // durations
  const ap = A(st, 'planner'), ah = A(st, 'human-0.35');
  gate(st, 'planner median stage time', `${f1(ap.tMed)} s`, ap.tMed >= 60 && ap.tMed <= 75, '60-75 s');
  gate(st, 'human median stage time', `${f1(ah.tMed)} s`, ah.tMed >= 65 && ah.tMed <= 90, '65-90 s');
  let minLoss = Infinity, over90 = 0, n90 = 0;
  for (const k of Object.keys(R[st][1])) { const a = A(st, k); if (a.tLossMin != null) minLoss = Math.min(minLoss, a.tLossMin); }
  for (const k of ['planner', 'human-0.35', 'human-0.8']) { const a = A(st, k); over90 += a.over90; n90 += a.n; }
  gate(st, 'no loss before 20 s (every bot, every seed)', `earliest loss ${f1(minLoss)} s`, minLoss >= 20, '>= 20 s');
  gate(st, 'stage never above 90 s (planner + humans)', `${over90} of ${n90} games`, over90 === 0, '0');
  let o90all = 0, nall = 0; for (const k of Object.keys(R[st][1])) { const a = A(st, k); o90all += a.over90; nall += a.n; }
  info(st, 'games above 90 s, all bots', `${o90all} of ${nall}`);
  // sweep
  if (R[st][0.9]) {
    let worst = 0, wk = '';
    for (const k of Object.keys(R[st][0.9])) {
      const d = Math.max(Math.abs(A(st, k, 0.9).win - A(st, k).win), Math.abs(A(st, k, 1.1).win - A(st, k).win));
      if (d > worst) { worst = d; wk = k; }
    }
    gate(st, '+-10% red mass: largest row move', `${(100 * worst).toFixed(0)} pts (${wk})`, worst <= 0.2, '<= 20 points');
  }
  if (R[st].fr) info(st, 'extra sweep +-10% red frontage Fr (win% at x0.9 / x1 / x1.1)', Object.keys(R[st].fr[0.9]).map((k) => `${k} ${pc(agg(R[st].fr[0.9][k]).win)}/${pc(A(st, k).win)}/${pc(agg(R[st].fr[1.1][k]).win)}`).join(', '));
  info(st, 'planner without the scripts as base plans (generic plans only)', `${pc(w('planner-no-seed'))}, median ${f1(A(st, 'planner-no-seed').tMed)} s`);
  // par star (stage 1): reachable only by plans that open x99
  if (st === 1 && R[st][1]['never-x99']) {
    const pp = mean(R[st][1].planner, (r) => (r.inPar ? 1 : 0)), pn = mean(R[st][1]['never-x99'], (r) => (r.inPar ? 1 : 0));
    gate(st, 'par star only with x99 (planner / never-x99 reach par)', `${pc(pp)} / ${pc(pn)}`, pn === 0 && pp > 0.5, 'never-x99 0%, planner > 50%');
  }
  // best route vs worst winning route (final A), routes = which gates were opened and how, among planner + script wins
  const wins = [...R[st][1].planner, ...R[st][1]['best-script'], ...R[st][1]['human-0.35'], ...(R[st][1]['never-x99'] || []), ...(R[st][1]['never-x999-never-fever'] || [])].filter((r) => r.win);
  const route = (r) => (r.plugOpen[0] == null && r.plugOpen[2] == null ? 'x20 only' : r.plugOpen[2] == null ? 'x20+x99' : r.plugOpen[0] == null ? 'x20+x999' : (r.plugBlast[2] ? 'x99, FEVER x999' : 'x99, dug x999'));
  const byR = {};
  for (const r of wins) (byR[route(r)] ||= []).push(r.A);
  const rm = Object.entries(byR).filter(([, a]) => a.length >= 5).map(([k, a]) => [k, median(a), a.length]).sort((x, y) => y[1] - x[1]);
  if (rm.length >= 2) {
    const ratio = rm[0][1] / rm[rm.length - 1][1];
    gate(st, 'best route final A vs worst winning route', `${rm.map(([k, m, n]) => `${k} ${Math.round(m)} (n${n})`).join(', ')}: x${ratio.toFixed(1)}`, ratio >= 2, '>= 2x');
  } else info(st, 'best route final A vs worst winning route', rm.length ? `only one winning route: ${rm[0][0]} A ${Math.round(rm[0][1])}` : 'no wins');
  info(st, 'first-attempt win (human model 0.35 s on fresh seeds)', pc(w('human-0.35')));
}

// ---------- determinism: same seed, same hash ----------
{
  const specs = [{ kind: 'lazy', name: 'biggest-open' }, { kind: 'human', opts: { react: 0.35 } }, { kind: 'planner', opts: { base: PK[STAGE_LIST[0]].top } }];
  let ok = true; const det = [];
  for (const st of STAGE_LIST) for (const sp of specs) for (const k of [3, 11]) {
    const over = { K, params: paramsOf(st) };
    const h1 = play(st, factory(sp), k, over).hash, h2 = play(st, factory(sp), k, over).hash;
    if (h1 !== h2) ok = false;
    det.push(h1);
  }
  // and the pooled (worker) run equals the in-process run
  const st = STAGE_LIST[0];
  const pooled = R[st][1]['biggest-open'][0].hash, local = play(st, factory({ kind: 'lazy', name: 'biggest-open' }), FRESH, { K, params: paramsOf(st), mass: 1 }).hash;
  if (pooled !== local) ok = false;
  gate(0, 'determinism (same seed, same hash; worker == in-process)', `${det.length} replays, pooled ${pooled} vs local ${local}`, ok, 'all equal');
}

// ---------- extra measurements ----------
log('\n=== MEASUREMENTS ===');
for (const st of STAGE_LIST) {
  const P = R[st][1].planner, H = R[st][1]['human-0.35'];
  const ag = P.flatMap((r) => (r.bot ? r.bot.actGaps : [])), mg = P.flatMap((r) => (r.bot ? r.bot.modeGaps : [])), eg = P.flatMap((r) => (r.bot ? r.bot.endGaps : []));
  const pg = P.flatMap((r) => (r.bot ? r.bot.gaps : []));
  log(`S${st} planner: seconds between changes of what it does (dig/defend/feed which gate/pop): median ${f1(median(ag))} (p25 ${f1(quant(ag, 0.25))}, p75 ${f1(quant(ag, 0.75))}); between changes of mode (dig/defend/feed/pop): median ${f1(median(mg))}; between changes of plan (depth-2 choice): median ${f1(median(pg))}, ${f1(mean(P, (r) => (r.bot ? r.bot.changes : 0)))} per game`);
  const et = { feed20: 0, feed99: 0, feed999: 0, defend: 0, dig: 0, other: 0 };
  for (const r of P) if (r.bot) for (const k of Object.keys(et)) et[k] += r.bot.endTicks[k];
  const etot = Object.values(et).reduce((a, b) => a + b, 0) || 1;
  const endLen = P.filter((r) => r.bot && r.bot.endT0 != null).map((r) => r.time - r.bot.endT0);
  const sw = agg(R[st][1]['planner-then-topup']);
  log(`S${st} once all gates are open (planner; median ${f1(median(endLen))} s of play left, in ${pc(P.filter((r) => r.bot && r.bot.endT0 != null).length / P.length)} of games): time feeding x20 ${pc(et.feed20 / etot)}, x99 ${pc(et.feed99 / etot)}, x999 ${pc(et.feed999 / etot)}, defending ${pc(et.defend / etot)}, other ${pc(et.other / etot)}; activity changes every ${f1(median(eg))} s (median)`);
  log(`S${st} endgame hand-over test: planner until both plugs are open, then plain ring-topping (defend all, pop when full): ${pc(sw.win)} vs planner ${pc(agg(P).win)}; median time ${f1(sw.tMed)} vs ${f1(agg(P).tMed)} s`);
  log(`S${st} final army A (median, wins): planner ${Math.round(median(P.filter((r) => r.win).map((r) => r.A)) ?? 0)}, human ${Math.round(median(H.filter((r) => r.win).map((r) => r.A)) ?? 0)}; peak A planner ${Math.round(median(P.map((r) => r.peakA)))}`);
  const fx = (arr, g) => f1(median(arr.map((r) => r.first[g])));
  log(`S${st} first x20 / x99 / x999 (median s): planner ${fx(P, 'x20')} / ${fx(P, 'x99')} / ${fx(P, 'x999')}; human ${fx(H, 'x20')} / ${fx(H, 'x99')} / ${fx(H, 'x999')}`);
  log(`S${st} share of kills by gate bodies (army): planner ${pc(mean(P, (r) => r.gateShare))}, human ${pc(mean(H, (r) => r.gateShare))}`);
  log(`S${st} x999 opened by FEVER blast (planner): ${pc(mean(P.filter((r) => r.plugOpen[2] != null), (r) => (r.plugBlast[2] ? 1 : 0)))}; seized gates per game ${f1(mean(P, (r) => r.seized))}; FEVER pops ${f1(mean(P, (r) => r.pops))}`);
  const kinds = {}; for (const r of P) if (r.bot) for (const [k, v] of Object.entries(r.bot.kinds)) kinds[k] = (kinds[k] || 0) + v;
  const tot = Object.values(kinds).reduce((a, b) => a + b, 0);
  log(`S${st} planner decision mix: ${Object.entries(kinds).map(([k, v]) => `${k} ${pc(v / tot)}`).join(', ')}`);
}

const fails = rows.filter((r) => r.ok === false);
log(`\n${rows.filter((r) => r.ok === true).length} PASS, ${fails.length} FAIL  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
if (fails.length) log('FAILED: ' + fails.map((r) => `S${r.stage} ${r.name}`).join('; '));
if (opt('out', null)) fs.writeFileSync(opt('out'), lines.join('\n') + '\n');
if (opt('json', null)) fs.writeFileSync(opt('json'), JSON.stringify({ rows, picks: Object.fromEntries(Object.entries(PK).map(([k, v]) => [k, { best: v.best.id, sched: v.sched.id, oracle: v.oracle }])) }, null, 1));
closePool();
process.exitCode = fails.length ? 1 : 0;
