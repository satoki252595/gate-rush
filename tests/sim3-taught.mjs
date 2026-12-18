// P2f A0: the "taught" player at human pace, straight on the simulation (no browser). What the practice teaches:
//   - a standing squad in a gate: go there and stay until it is cleared ("てきを うちかえそう")
//   - a full meter: go to the big snow (while it stands) and pop there; with the big snow open, pop 2 s after full
//   - a glowing open gate: go there ("ひかる ゲートへ いこう")
//   - otherwise feed: dig the left snow first ("ひだりの ゆきを ほろう"), then stay in a gate until its part of the
//     meter has stood at its cap 2 s, then go to another open gate ("いっぱい! ほかの ゲートへ")
// Human pace: a decision every 0.25 s; a new target is taken only after it has been wanted for REACT s (0.9).
// node tests/sim3-taught.mjs [stages=1,2,3] [seeds=200] [seed0=1]   -> one JSON line per stage + a summary
import { createStage, step, result, meterFull, CX, HZ } from '../src/sim3/sim.js';
import { STAGES } from '../src/sim3/stages.js';
import { brainAct, newMem, DEFAULT } from '../src/sim3/brain.js';
import { HUMAN_PLAN } from '../src/sim3/human.js';

const stages = (process.argv[2] || '1,2,3').split(',').map(Number);
const N = +(process.argv[3] || 200);
const SEED0 = +(process.argv[4] || 1);
const REACT = +(process.env.REACT || 0.9);
const PARAMS = process.env.PARAMS ? JSON.parse(process.env.PARAMS) : null; // { "1": { stage overrides } } for trials
const PLAN = { ...DEFAULT, ...HUMAN_PLAN, digAt: { 0: 0, 2: 30 } };

function params(id) {
  const base = STAGES[id];
  const o = PARAMS && PARAMS[id];
  if (!o) return null;
  return { ...base, ...o, sortie: { ...base.sortie, ...(o.sortie || {}) } };
}

function taught(id, seed) {
  const pp = params(id);
  const s = createStage(id, seed, pp ? { params: pp, events: false } : { events: false });
  const corr = () => { const x = s.cx; return Math.abs(x - CX[0]) < 1.6 ? 0 : Math.abs(x - CX[2]) < 1.6 ? 2 : Math.abs(x) < 1.6 ? 1 : -1; };
  const cap = Math.round(s.K.FEVER_GATE_CAP * s.FILL);
  let target = 1, want = 1, wantSince = 0, capSince = -1, fullSince = -1, nextDecide = 0;
  let squadTicks30 = 0, noEmitTicks30 = 0, firstSortie = null;
  let popNow = false;
  const decide = () => {
    const c = corr();
    const full = meterFull(s);
    if (full) { if (fullSince < 0) fullSince = s.t; } else fullSince = -1;
    // the gate in use at its cap (meter not full) for 2 s
    const g = c >= 0 ? s.type[c] : -1;
    if (g >= 0 && !full && s.feverT === 0 && s.mg[g] >= cap) { if (capSince < 0) capSince = s.t; } else capSince = -1;
    let w = target;
    const sq = [0, 1, 2].find((k) => s.sq[k] > 0 && s.plug[k] === 0);
    // (the game draws no glow on the ONLY open gate - P2d practice, P2f every stage - so it is not followed there)
    const openN = [0, 1, 2].filter((k) => s.plug[k] === 0 && !s.seized[k]).length;
    let glow = s.glC >= 0 && s.plug[s.glC] === 0 ? s.glC : (s.glNC >= 0 && s.glFlk && s.plug[s.glNC] === 0 ? s.glNC : -1);
    if (openN < 2) glow = -1;
    if (sq !== undefined) w = sq;
    else if (full && s.plug[2] > 0) w = 2;
    else if (glow >= 0) w = glow;
    else if (s.plug[0] > 0) w = 0;
    else if (capSince >= 0 && s.t - capSince >= 2) {
      const cand = [0, 1, 2].filter((k) => k !== c && s.plug[k] === 0 && !s.seized[k] && s.mg[s.type[k]] < cap);
      if (cand.length) w = cand.sort((a, b) => Math.abs(a - c) - Math.abs(b - c))[0];
    }
    if (w !== want) { want = w; wantSince = s.t; }
    if (want !== target && s.t - wantSince >= REACT) target = want;
    // the pop: at the big snow once there, or 2 s after full with the big snow open (reacting too)
    popNow = full && fullSince >= 0 && s.t - fullSince >= REACT && ((s.plug[2] > 0 && c === 2) || (s.plug[2] === 0 && s.t - fullSince >= 2));
  };
  let lastTr = -1;
  while (!s.over) {
    if (s.t >= nextDecide) { decide(); nextDecide = s.t + 0.25; }
    if (process.env.TRACE && Math.floor(s.t) !== lastTr) { lastTr = Math.floor(s.t); if (lastTr % 2 === 0) console.error(lastTr, 'tgt', target, 'want', want, 'c', corr(), 'plug', s.plug.map(Math.round).join('/'), 'sq', s.sq.join('/'), 'A', Math.round(s.A), 'f', s.f.toFixed(3), 'mg', s.mg.map((m) => (m / s.FILL).toFixed(2)).join('/'), 'glC', s.glC, 'pops', s.st.pops); }
    step(s, { touch: true, x: CX[target], pop: popNow });
    if (popNow) popNow = false;
    if (s.t <= 30) {
      if ([0, 1, 2].some((k) => s.sq[k] > 0) && s.sq[target] > 0) squadTicks30++;
      if ([0, 1, 2].every((k) => s.tick - s.lastEmit[k] > HZ)) noEmitTicks30++;
    }
    if (!firstSortie && s.st.sortieLog.length) firstSortie = { t: +s.st.sortieLog[0][0].toFixed(1), n: s.st.sortieLog[0][2] };
  }
  const r = result(s);
  return { win: r.win, time: +r.time.toFixed(1), stars: r.stars, squad30: +(squadTicks30 / HZ / 30).toFixed(3), dry30: +(noEmitTicks30 / HZ).toFixed(1), pops: r.pops, firstSortie, sorties: r.sorties, seized: r.seized };
}

function plan(id, seed) {
  const pp = params(id);
  const s = createStage(id, seed, pp ? { params: pp, events: false } : { events: false });
  const m = newMem();
  while (!s.over) step(s, brainAct(s, m, PLAN));
  const r = result(s);
  return { win: r.win, time: +r.time.toFixed(1), stars: r.stars };
}

const q = (a, k) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * k))] : null; };
for (const id of stages) {
  const T = [], P = [];
  for (let k = 0; k < N; k++) { T.push(taught(id, SEED0 + k)); P.push(plan(id, SEED0 + k)); }
  const wins = T.filter((x) => x.win), pw = P.filter((x) => x.win);
  const sum = {
    stage: id, seeds: N,
    taught: {
      winRate: +(wins.length / N).toFixed(3), time: { p10: q(wins.map((x) => x.time), 0.1), median: q(wins.map((x) => x.time), 0.5), p90: q(wins.map((x) => x.time), 0.9) },
      in45to75: +(wins.filter((x) => x.time >= 45 && x.time <= 75).length / N).toFixed(3),
      squadShare30: { median: q(T.map((x) => x.squad30), 0.5), p90: q(T.map((x) => x.squad30), 0.9) }, dry30: { median: q(T.map((x) => x.dry30), 0.5), p90: q(T.map((x) => x.dry30), 0.9) },
      stars: [0, 1, 2, 3].map((st) => T.filter((x) => x.win && x.stars === st).length), firstSortie: { t: q(T.filter((x) => x.firstSortie).map((x) => x.firstSortie.t), 0.5), n: q(T.filter((x) => x.firstSortie).map((x) => x.firstSortie.n), 0.5) },
      losses: T.map((x, i) => (x.win ? null : SEED0 + i)).filter((x) => x !== null).slice(0, 12),
    },
    plan: { winRate: +(pw.length / N).toFixed(3), time: { p10: q(pw.map((x) => x.time), 0.1), median: q(pw.map((x) => x.time), 0.5), p90: q(pw.map((x) => x.time), 0.9) }, stars: [0, 1, 2, 3].map((st) => P.filter((x) => x.win && x.stars === st).length) },
  };
  console.log(JSON.stringify(sum));
}
