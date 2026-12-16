// Runner: node run.js [--stages 1,2] [--seeds 30] [--bots a,b] [--json out.json] [--quick]
import { createStage, step, result, stateHash } from './sim.js';
import * as B from './bots.js';
import fs from 'node:fs';

export function play(stageId, botFactory, seed, picks = [], opts = {}) {
  const s = createStage(stageId, stageId * 1000 + 17 + seed * 7919, picks, opts);
  const bot = botFactory(seed);
  while (!s.over) step(s, bot.act(s));
  return { s, r: result(s), name: bot.name };
}

export const BOT_LIST = {
  idle: () => B.idle(),
  'centre-hold': () => B.centreHold(),
  'hold-L1': () => B.holdLane(0), 'hold-L2': () => B.holdLane(1), 'hold-L3': () => B.holdLane(2), 'hold-L4': () => B.holdLane(3),
  'best-lane-hold': () => B.bestLaneHold(),
  'sweep-3.2': () => B.sweep(3.2), 'sweep-6': () => B.sweep(6), 'sweep-9': () => B.sweep(9),
  'sweep-6-A4.5': () => B.sweep(6, 4.5), 'sweep-6-A3': () => B.sweep(6, 3.0), 'sweep-3.2-A3': () => B.sweep(3.2, 3.0),
  wiggle: (seed) => B.wiggle(seed),
  'always-greedy': () => B.greedy(),
  'always-safe': () => B.safe(),
  'competent-hy30': () => B.competent({ hy: 30 }),
  'competent-nodig': () => B.competent({ hy: 30, dig: false }),
  'noisy-competent': (seed) => B.noisy(seed),
  lookahead: () => B.lookahead(),
};

function agg(rs) {
  const n = rs.length, w = rs.filter((r) => r.win);
  const mean = (a, f) => (a.length ? a.reduce((x, y) => x + f(y), 0) / a.length : NaN);
  return {
    n, winRate: w.length / n,
    meanT: mean(rs, (r) => r.time), meanTwin: mean(w, (r) => r.time),
    left: mean(rs, (r) => r.leftPct), stars: mean(rs, (r) => r.stars),
    peakBodies: Math.max(...rs.map((r) => r.peakBodies)), peakRed: Math.max(...rs.map((r) => r.peakRed)),
    feverShare: mean(rs, (r) => r.feverShare),
  };
}

export function runMatrix(stages, botNames, seeds, picks = []) {
  const out = {};
  for (const st of stages) {
    out[st] = {};
    for (const bn of botNames) {
      const rs = [];
      for (let k = 0; k < seeds; k++) rs.push(play(st, BOT_LIST[bn], k, picks).r);
      out[st][bn] = agg(rs);
    }
  }
  return out;
}

const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '-');
export function table(res) {
  const lines = [];
  for (const st of Object.keys(res)) {
    lines.push(`--- Stage ${st}`);
    lines.push('bot'.padEnd(18) + 'win%'.padStart(6) + 'T(all)'.padStart(8) + 'T(win)'.padStart(8) + 'left%'.padStart(7) + 'stars'.padStart(6) + 'pkBod'.padStart(7) + 'pkRed'.padStart(6) + 'fev%'.padStart(6));
    for (const [bn, a] of Object.entries(res[st])) {
      lines.push(bn.padEnd(18) + f1(a.winRate * 100).padStart(6) + f1(a.meanT).padStart(8) + f1(a.meanTwin).padStart(8) + f1(a.left).padStart(7) + a.stars.toFixed(2).padStart(6) + String(a.peakBodies).padStart(7) + String(a.peakRed).padStart(6) + f1(a.feverShare * 100).padStart(6));
    }
  }
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
  const stages = arg('stages', '1,2,3,4,5').split(',').map(Number);
  const seeds = Number(arg('seeds', 30));
  const bots = arg('bots', Object.keys(BOT_LIST).filter((b) => b !== 'lookahead').join(',')).split(',');
  const picks = arg('picks', '') ? arg('picks', '').split('+') : [];
  const res = runMatrix(stages, bots, seeds, picks);
  console.log(table(res));
  const j = arg('json', null);
  if (j) fs.writeFileSync(j, JSON.stringify(res, null, 1));
}
