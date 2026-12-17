// Gate Rush v3 P1e - the practice stage (id 0) table: its required lines, on fresh seeds 1000.. .
//   SIM3_WORKERS=4 node src/sim3/practice.js [--seeds 300] [--pseeds 100] [--noplan] [--config cfg.json] [--out file] [--json file]
// cfg.json (tuning): [{ "label", "P": { stage-0 overrides, "K": {...} } }, ...]; without it the committed stage 0 runs.
// Exit code 1 when a required line fails.
import fs from 'node:fs';
import { runCells, closePool } from './pool.js';
import { STAGES } from './stages.js';
import { agg, median, quant } from './agg.js';
import { HUMAN_PLAN, NEWCOMER } from './human.js';
import { frontMetrics, frontLines } from './frontfeel.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes('--' + k);
const SEEDS = Number(opt('seeds', 300)), PSEEDS = has('noplan') ? 0 : Number(opt('pseeds', 100));
const FRESH = 1000, ST = 0;
const configs = opt('config', null) ? JSON.parse(fs.readFileSync(opt('config'), 'utf8')) : [{ label: 'committed', P: {} }];
const LAZY = ['nothing', 'hold-x20', 'hold-biggest', 'dig-first', 'sweep-1', 'sweep-2', 'sweep-4', 'biggest-open',
  'reactive', 'reactive-rings', 'x20-fever-x999', 'x20-x99-fever-x999', 'glow-chaser'];
const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
const pc = (x) => (x == null || !Number.isFinite(x) ? '-' : (100 * x).toFixed(0) + '%');
const f1 = (x) => (x == null || !Number.isFinite(x) ? '-' : x.toFixed(1));
const killsOf = (r) => r.kField + r.kStream + r.kFever + r.kStomp;
const defeated = (r) => { const k = killsOf(r); return k / Math.max(1, k + r.redLeft); };
const t0 = Date.now();
const out = [];
let nFail = 0, nReq = 0;

for (const cf of configs) {
  const base = STAGES[ST], ps = cf.P || {};
  const P = { ...base, ...ps, K: { ...(base.K || {}), ...(ps.K || {}) } };
  const over = { params: P };
  const rows = [];
  const gate = (name, value, ok, target) => { rows.push({ name, value, ok, target }); nReq++; if (!ok) nFail++; log(`${ok ? 'PASS' : 'FAIL'}  S0 ${name}: ${value}  [required ${target}]`); };
  const info = (name, value) => { rows.push({ name, value, ok: null }); log(`INFO  S0 ${name}: ${value}`); };
  log(`\n=== STAGE 0 "${P.name}" [${cf.label}]  R0 ${P.R0} rho ${P.rho}/${P.rhoT} s Fr ${P.Fr} plug ${JSON.stringify(P.plug)} sortie ${JSON.stringify(P.sortie)} glow len ${P.glow.len} K ${JSON.stringify(P.K)}  seeds ${SEEDS} planner ${PSEEDS}`);
  const cells = [];
  const add = (key, spec, seeds) => { if (seeds > 0) cells.push({ key, st: ST, spec, over, seeds, k0: FRESH }); };
  const H = (slip, react = 0.35) => ({ kind: 'human', opts: { react, slip, plan: HUMAN_PLAN } });
  add('newcomer', { kind: 'human', opts: { ...NEWCOMER } }, SEEDS);
  add('newcomer-weak', { kind: 'human', opts: { ...NEWCOMER, slip: 0.4, react: 1.2, popDelay: 8 } }, SEEDS); // reported only
  add('h25', H(0.25), SEEDS); add('h10', H(0.1), SEEDS); add('h25-slow', H(0.25, 0.8), SEEDS);
  for (const n of LAZY) add(n, { kind: 'lazy', name: n }, SEEDS);
  add('planner', { kind: 'planner', opts: {} }, PSEEDS);
  const res = await runCells(cells);
  const X = {}; cells.forEach((c, i) => { X[c.key] = res[i]; });
  const W = (k) => agg(X[k]).win;
  log('row'.padEnd(22) + '   n  win%  tMed  tWin tWinMin lossMin  1st pop  x99 open  x999 open  sorties  def%L');
  for (const k of Object.keys(X)) {
    const v = X[k], a = agg(v), w = v.filter((r) => r.win), l = v.filter((r) => !r.win);
    const pop1 = median(v.map((r) => (r.popT.length ? r.popT[0] : null)));
    log(k.padEnd(22) + String(v.length).padStart(4) + pc(a.win).padStart(6) + f1(a.tMed).padStart(6) + f1(a.tWinMed).padStart(6) +
      f1(w.length ? Math.min(...w.map((r) => r.time)) : null).padStart(8) + f1(a.tLossMin).padStart(8) + f1(pop1).padStart(9) +
      f1(median(v.map((r) => r.plugOpen[0]))).padStart(10) + f1(median(v.map((r) => r.plugOpen[2]))).padStart(11) +
      f1(median(v.map((r) => r.sorties))).padStart(9) + pc(median(l.map(defeated))).padStart(7));
  }
  // ---- required lines (P1e task) ----
  const nc = X.newcomer, ncA = agg(nc), ncL = nc.filter((r) => !r.win);
  gate('newcomer wins', pc(ncA.win), ncA.win >= 0.85, '>= 85%');
  gate('newcomer median time', `${f1(ncA.tMed)} s`, ncA.tMed >= 45 && ncA.tMed <= 70, '45-70 s');
  const ncDef = median(ncL.map(defeated));
  gate('newcomer losses: share of the reds defeated (median)', ncL.length ? `${pc(ncDef)} (${ncL.length} losses)` : 'no losses', !ncL.length || ncDef >= 0.5, '>= 50%');
  const no = agg(X.nothing);
  gate('"nothing" loses, not before 40 s', `wins ${pc(no.win)}, earliest loss ${f1(no.tLossMin)} s`, no.win === 0 && no.tLossMin >= 40, 'wins 0%, loss >= 40 s');
  const hx = X['hold-x20'].filter((r) => r.win);
  const hxMin = hx.length ? Math.min(...hx.map((r) => r.time)) : null;
  gate('"hold x20 only" wins take at least 80 s', hx.length ? `wins ${pc(W('hold-x20'))}, fastest ${f1(hxMin)} s` : `wins 0%`, !hx.length || hxMin >= 80, 'every win >= 80 s');
  gate('human model wins (25% / 10% slips)', `${pc(W('h25'))} / ${pc(W('h10'))}`, W('h25') >= 0.97 && W('h10') >= 0.97, '>= 97%');
  let lossMin = Infinity, who = '-';
  for (const [k, v] of Object.entries(X)) for (const r of v) if (!r.win && r.time < lossMin) { lossMin = r.time; who = k; }
  gate('earliest loss, any bot', Number.isFinite(lossMin) ? `${f1(lossMin)} s (${who})` : 'no losses', !(lossMin < 40), '>= 40 s');
  const ovr = P.K.OVERRUN ?? 0.25;
  const fm = frontMetrics([...X.h25, ...X.h10], ovr);
  const fl = frontMetrics(Object.values(X).flat(), ovr);
  for (const [name, value, ok, target] of frontLines(fm, fl)) gate(`(front, human 25% + 10%) ${name}`, value, ok, target);
  // ---- reported ----
  const fn = frontMetrics(nc, ovr);
  info('newcomer front (as the lines): below / belowEnd / after x99 / after 10 s / at end / still p90',
    `${pc(fn.below)} / ${pc(fn.belowEnd)} / ${f1(fn.afterX99 * 100)}% / ${f1(fn.after10 * 100)}% / ${f1(fn.atEnd * 100)}% / ${f1(fn.stillP90)} s`);
  info('front at 30 s / 60 s, median: human / newcomer', `${fm.at30?.toFixed(2)} / ${fm.at60?.toFixed(2)}; ${fn.at30?.toFixed(2)} / ${fn.at60?.toFixed(2)}`);
  const firstPop = (v) => v.filter((r) => r.plugOpen[0] != null && r.popT.length).map((r) => r.popT[0]);
  info('first FEVER pop, median (p10-p90), runs with x99 open: newcomer / human 25%', ['newcomer', 'h25'].map((k) => { const a = firstPop(X[k]); return `${f1(median(a))} s (${f1(quant(a, 0.1))}-${f1(quant(a, 0.9))})`; }).join(' / '));
  info('newcomer: left plug open (median, s) / x999 open by its FEVER / sorties stood / gates seized (mean)',
    `${f1(median(nc.map((r) => r.plugOpen[0])))} / ${pc(nc.filter((r) => r.plugBlast[2]).length / nc.length)} / ${f1(agg(nc).seized >= 0 ? nc.reduce((x, r) => x + r.sorties, 0) / nc.length : null)} / ${agg(nc).seized.toFixed(2)}`);
  const nw = X['newcomer-weak'], nwL = nw.filter((r) => !r.win);
  info('weaker newcomer (40% slips, 1.2 s reaction, FEVER found after 8 s full): wins / median time / reds defeated in losses', `${pc(W('newcomer-weak'))} / ${f1(agg(nw).tMed)} s / ${nwL.length ? pc(median(nwL.map(defeated))) : 'no losses'}`);
  info('human 25%: median time / >95 s / slow reader (0.8 s) wins', `${f1(agg(X.h25).tMed)} s / ${pc(X.h25.filter((r) => r.time > 95).length / X.h25.length)} / ${pc(W('h25-slow'))}`);
  info('single and small rules (win%, median time)', LAZY.filter((n) => n !== 'nothing').map((n) => `${n} ${pc(W(n))} ${f1(agg(X[n]).tMed)}`).join(', '));
  if (X.planner) info('planner wins / median time', `${pc(W('planner'))} / ${f1(agg(X.planner).tMed)} s`);
  const gm = (v) => pc(median(v.filter((r) => r.win).map((r) => r.goldShare)));
  info('gold share of wins (median): human 10% / newcomer; third star share of wins human 10%', `${gm(X.h10)} / ${gm(nc)}; ${pc(X.h10.filter((r) => r.stars === 3).length / Math.max(1, X.h10.filter((r) => r.win).length))}`);
  out.push({ label: cf.label, P, rows });
}
log(`\n${nReq - nFail} PASS, ${nFail} FAIL of the stage 0 lines  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
if (opt('out', null)) fs.writeFileSync(opt('out'), lines.join('\n') + '\n');
if (opt('json', null)) fs.writeFileSync(opt('json'), JSON.stringify(out, null, 1));
closePool();
process.exitCode = nFail ? 1 : 0;
