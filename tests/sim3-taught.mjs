// P2f A0 / P2g A1: scripted players at human pace, straight on the simulation (no browser).
// The "taught" player does what the practice teaches:
//   - a standing squad in a gate: go there and stay until it is cleared ("てきを うちかえそう")
//   - a full meter: go to the big snow (while it stands) and pop there; with the big snow open, pop 2 s after full
//   - a glowing open gate: go there ("ひかる ゲートへ いこう")
//   - otherwise feed: dig the left snow first ("ひだりの ゆきを ほろう"), then stay in a gate until its part of the
//     meter has stood at its cap 2 s, then go to another open gate ("いっぱい! ほかの ゲートへ")
// Human pace: a decision every 0.25 s; a new target is taken only after it has been wanted for REACT s (0.9).
// Personas (P2g A1; PERSONAS env, comma list):
//   taught     the above
//   horn       the taught player that ALSO goes to the announced corridor at the HORN (3 s before the squad stands),
//              on every sortie, and stays until the squad is cleared - a new horn wins over a squad still standing
//              elsewhere (the code review's player: what "てきが くる!" over a corridor asks for)
//   hornSlow   horn with a 1.5 s reaction
//   hornFirst  horn on the first sortie only (the stage-1 line "てきを うちかえそう" with the ghost), later like taught
//   hornStay   horn, but a squad already standing is cleared first (a new horn waits)
//   centre     holds the centre corridor only: never digs, never follows a squad or a glow, never pops
//   plan       the game's scripted plan (HUMAN_PLAN on the s30 route)
//   lazy:<name> a single-idea bot of the CI (src/sim3/bots.js: biggest-open, hold-x20, dig-first, sweep-4, ...);
//   human25 / newcomer / neverDefend   the CI's reading human at 25% slips, its newcomer, its planner that never defends
//   (these run through src/sim3/run.js play() on the CI's own seeds)
// node tests/sim3-taught.mjs [stages=1,2,3] [seeds=200] [seed0=1]   -> one JSON line per stage and persona
// env: REACT (taught/horn reaction, s), PERSONAS, PARAMS (JSON { "1": { stage overrides } } for trials), K (JSON
// constant overrides for every stage), TRACE=1 (one persona, one seed: a 2 s trace on stderr)
import { createStage, step, result, meterFull, CX, HZ } from '../src/sim3/sim.js';
import { STAGES } from '../src/sim3/stages.js';
import { brainAct, newMem, DEFAULT } from '../src/sim3/brain.js';
import { HUMAN_PLAN, NEWCOMER } from '../src/sim3/human.js';
import { play } from '../src/sim3/run.js';
import { factory } from '../src/sim3/registry.js';

const stages = (process.argv[2] || '1,2,3').split(',').map(Number);
const N = +(process.argv[3] || 200);
const SEED0 = +(process.argv[4] || 1);
const REACT = +(process.env.REACT || 0.9);
const PERSONAS = (process.env.PERSONAS || 'taught,horn,hornSlow,plan').split(',');
const PARAMS = process.env.PARAMS ? JSON.parse(process.env.PARAMS) : null;
const KO = process.env.K ? JSON.parse(process.env.K) : null;
const PLAN = { ...DEFAULT, ...HUMAN_PLAN, digAt: { 0: 0, 2: 30 } };

function params(id) {
  const base = STAGES[id];
  const o = PARAMS && PARAMS[id];
  if (!o) return null;
  return { ...base, ...o, sortie: { ...base.sortie, ...(o.sortie || {}) } };
}
function make(id, seed) {
  const pp = params(id);
  const opts = { events: false };
  if (pp) opts.params = pp;
  if (KO) opts.K = KO;
  return createStage(id, seed, opts);
}

const PERSONA = {
  taught: { horn: null, react: () => REACT },
  horn: { horn: 'all', react: () => REACT },
  hornSlow: { horn: 'all', react: () => 1.5 },
  hornFirst: { horn: 'first', react: () => REACT },
  hornStay: { horn: 'stay', react: () => REACT },
  centre: { centre: true, react: () => REACT },
};

function player(id, seed, P) {
  const s = make(id, seed);
  const react = P.react();
  const corr = () => { const x = s.cx; return Math.abs(x - CX[0]) < 1.6 ? 0 : Math.abs(x - CX[2]) < 1.6 ? 2 : Math.abs(x) < 1.6 ? 1 : -1; };
  const cap = Math.round(s.K.FEVER_GATE_CAP * s.FILL);
  let target = 1, want = 1, wantSince = 0, capSince = -1, fullSince = -1, nextDecide = 0;
  let squadTicks30 = 0, noEmitTicks30 = 0, firstSortie = null, hornWait = 0, hornDig = 0, capTicks = 0, warnBounce = 0;
  let popNow = false;
  const decide = () => {
    const c = corr();
    const full = meterFull(s);
    if (full) { if (fullSince < 0) fullSince = s.t; } else fullSince = -1;
    // the gate in use at its cap (meter not full) for 2 s
    const g = c >= 0 ? s.type[c] : -1;
    if (g >= 0 && !full && s.feverT === 0 && s.mg[g] >= cap) { if (capSince < 0) capSince = s.t; } else capSince = -1;
    let w = target;
    const stand = [0, 1, 2].find((k) => s.sq[k] > 0 && s.plug[k] === 0);
    // the horn: the announced corridor (the squad stands there in `warn` s)
    const hornC = s.annC >= 0 && (P.horn === 'all' || P.horn === 'stay' || (P.horn === 'first' && s.st.sorties === 0)) ? s.annC : -1;
    let sq = stand;
    if (hornC >= 0 && (P.horn !== 'stay' || stand === undefined)) sq = hornC;
    // (the game draws no glow on the ONLY open gate - P2d practice, P2f every stage - so it is not followed there)
    const openN = [0, 1, 2].filter((k) => s.plug[k] === 0 && !s.seized[k]).length;
    let glow = s.glC >= 0 && s.plug[s.glC] === 0 ? s.glC : (s.glNC >= 0 && s.glFlk && s.plug[s.glNC] === 0 ? s.glNC : -1);
    if (openN < 2) glow = -1;
    if (P.centre) w = 1;
    else if (sq !== undefined) w = sq;
    else if (full && s.plug[2] > 0) w = 2;
    else if (glow >= 0) w = glow;
    else if (s.plug[0] > 0) w = 0;
    else if (capSince >= 0 && s.t - capSince >= 2) {
      const cand = [0, 1, 2].filter((k) => k !== c && s.plug[k] === 0 && !s.seized[k] && s.mg[s.type[k]] < cap);
      if (cand.length) w = cand.sort((a, b) => Math.abs(a - c) - Math.abs(b - c))[0];
    }
    if (w !== want) { want = w; wantSince = s.t; }
    if (want !== target && s.t - wantSince >= react) target = want;
    // the pop: at the big snow once there, or 2 s after full with the big snow open (reacting too)
    popNow = !P.centre && full && fullSince >= 0 && s.t - fullSince >= react && ((s.plug[2] > 0 && c === 2) || (s.plug[2] === 0 && s.t - fullSince >= 2));
  };
  let lastTr = -1;
  while (!s.over) {
    if (s.t >= nextDecide) { decide(); nextDecide = s.t + 0.25; }
    if (process.env.TRACE && Math.floor(s.t) !== lastTr) { lastTr = Math.floor(s.t); if (lastTr % 2 === 0) console.error(lastTr, 'tgt', target, 'want', want, 'c', corr(), 'plug', s.plug.map(Math.round).join('/'), 'sq', s.sq.join('/'), 'ann', s.annC, 'A', Math.round(s.A), 'Rn', s.Rn, 'f', s.f.toFixed(3), 'q', s.q.join('/'), 'mg', s.mg.map((m) => (m / s.FILL).toFixed(2)).join('/'), 'glC', s.glC, 'pops', s.st.pops); }
    const b0 = s.st.bounced, warnNow = s.annC >= 0;
    step(s, { touch: true, x: CX[target], pop: popNow });
    if (warnNow) warnBounce += s.st.bounced - b0;
    if (popNow) popNow = false;
    // what the 3 s between horn and stand cost: ticks waiting in the announced corridor, and of those, digging a plug
    if (s.annC >= 0 && corr() === s.annC) { hornWait++; if (s.plug[s.annC] > 0) hornDig++; }
    { const cc = corr(); if (cc >= 0 && s.feverT === 0 && !meterFull(s) && s.plug[cc] === 0 && s.sq[cc] === 0 && s.mg[s.type[cc]] >= cap) capTicks++; }
    if (s.t <= 30) {
      if ([0, 1, 2].some((k) => s.sq[k] > 0) && s.sq[target] > 0) squadTicks30++;
      if ([0, 1, 2].every((k) => s.tick - s.lastEmit[k] > HZ)) noEmitTicks30++;
    }
    if (!firstSortie && s.st.sortieLog.length) firstSortie = { t: +s.st.sortieLog[0][0].toFixed(1), n: s.st.sortieLog[0][2] };
  }
  const r = result(s);
  return { win: r.win, time: +r.time.toFixed(1), stars: r.stars, squad30: +(squadTicks30 / HZ / 30).toFixed(3), dry30: +(noEmitTicks30 / HZ).toFixed(1), pops: r.pops, firstSortie, sorties: r.sorties, seized: r.seized, hornWait: +(hornWait / HZ).toFixed(1), hornDig: +(hornDig / HZ).toFixed(1), reason: s.reason, capS: +(capTicks / HZ).toFixed(1), warnBounce, bounced: s.st.bounced, pop1: s.st.popT.length ? +s.st.popT[0].toFixed(1) : null, tradeS: +(s.st.defended / (s.K.S * s.sc)).toFixed(1) };
}

function ciBot(id, k, name) {
  const spec = name.startsWith('lazy:') ? { kind: 'lazy', name: name.slice(5) } : name === 'human25' ? { kind: 'human', opts: { slip: 0.25 } } : name === 'newcomer' ? { kind: 'human', opts: { ...NEWCOMER } } : { kind: 'planner', opts: { restrict: { noDefend: true } } };
  const r = play(id, factory(spec), k, { params: params(id) || undefined, K: KO || undefined });
  return { win: r.win, time: +r.time.toFixed(1), stars: r.stars, sorties: r.sorties, seized: r.seized, reason: r.reason };
}

function plan(id, seed) {
  const s = make(id, seed);
  const m = newMem();
  while (!s.over) step(s, brainAct(s, m, PLAN));
  const r = result(s);
  return { win: r.win, time: +r.time.toFixed(1), stars: r.stars, sorties: r.sorties, seized: r.seized, reason: s.reason };
}

const q = (a, k) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * k))] : null; };
const mean = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null);
for (const id of stages) {
  for (const name of PERSONAS) {
    const T = [];
    for (let k = 0; k < N; k++) T.push(name === 'plan' ? plan(id, SEED0 + k) : PERSONA[name] ? player(id, SEED0 + k, PERSONA[name]) : ciBot(id, SEED0 + k, name));
    const wins = T.filter((x) => x.win);
    const out = {
      stage: id, persona: name, seeds: N,
      winRate: +(wins.length / N).toFixed(3), time: { p10: q(wins.map((x) => x.time), 0.1), median: q(wins.map((x) => x.time), 0.5), p90: q(wins.map((x) => x.time), 0.9) },
      in45to75: +(wins.filter((x) => x.time >= 45 && x.time <= 75).length / N).toFixed(3),
      in45to80: +(wins.filter((x) => x.time >= 45 && x.time <= 80).length / N).toFixed(3),
      stars: [0, 1, 2, 3].map((st) => T.filter((x) => x.win && x.stars === st).length), meanStars: +(T.reduce((a, x) => a + (x.win ? x.stars : 0), 0) / N).toFixed(2),
      sorties: mean(T.map((x) => x.sorties)), seizedRuns: T.filter((x) => x.seized > 0).length,
      lossBy: T.filter((x) => !x.win).reduce((m, x) => ((m[x.reason] = (m[x.reason] || 0) + 1), m), {}),
    };
    if (PERSONA[name]) {
      Object.assign(out, {
        squadShare30: { median: q(T.map((x) => x.squad30), 0.5), p90: q(T.map((x) => x.squad30), 0.9) }, dry30: { median: q(T.map((x) => x.dry30), 0.5), p90: q(T.map((x) => x.dry30), 0.9) },
        firstSortie: { t: q(T.filter((x) => x.firstSortie).map((x) => x.firstSortie.t), 0.5), n: q(T.filter((x) => x.firstSortie).map((x) => x.firstSortie.n), 0.5) },
        hornWait: mean(T.map((x) => x.hornWait)), hornDig: mean(T.map((x) => x.hornDig)),
        pop1: { median: q(T.map((x) => (x.pop1 == null ? 999 : x.pop1)), 0.5), none: T.filter((x) => x.pop1 == null).length }, tradeS: mean(T.map((x) => x.tradeS)), capS: mean(T.map((x) => x.capS)), warnBounce: mean(T.map((x) => x.warnBounce)), bounced: mean(T.map((x) => x.bounced)),
      });
    }
    out.losses = T.map((x, i) => (x.win ? null : SEED0 + i)).filter((x) => x !== null).slice(0, 10);
    console.log(JSON.stringify(out));
  }
}
