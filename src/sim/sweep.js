// Parameter sweep helper: node sweep.js <stage> '<json of overrides, arrays of values>'
// e.g. node sweep.js 3 '{"scale":[1,1.1,1.2],"vr":[0.44,0.47]}'
import { STAGES } from './stages.js';
import { play } from './run.js';
import * as B from './bots.js';

const st = Number(process.argv[2]);
const grid = JSON.parse(process.argv[3] || '{}');
const seeds = Number(process.argv[4] || 4);
const bots = {
  c22: () => B.competent({ hy: 22 }), c30: () => B.competent({ hy: 30 }), c34: () => B.competent({ hy: 34 }), noisy: (k) => B.noisy(k),
  safe: () => B.safe(), greedy: () => B.greedy(), wig: (k) => B.wiggle(k), best: () => B.bestLaneHold(), sw: () => B.sweep(6), sw45: () => B.sweep(6, 4.5),
};
const chs = grid.ch || [STAGES[st].jp.ch];
const scales = grid.scale || [1], vrs = grid.vr || [STAGES[st].vr], trs = grid.tr || [STAGES[st].tr];
for (const ch of chs) for (const sc of scales) for (const vr of vrs) for (const tr of trs) {
  const params = JSON.parse(JSON.stringify(STAGES[st]));
  params.m0 = params.m0.map((v, i) => Math.round(v * ((grid.fix || []).includes(i) ? 1 : sc)));
  params.vr = vr; params.tr = tr; params.jp.ch = ch;
  if (grid.cap) params.cap = grid.cap[0];
  let line = `ch${ch} sc${sc} vr${vr} tr${tr} |`;
  for (const [n, f] of Object.entries(bots)) {
    const rs = [];
    for (let k = 0; k < seeds; k++) rs.push(play(st, f, k, [], { params }).r);
    const w = rs.filter((r) => r.win);
    const mean = (a, g) => a.reduce((x, y) => x + g(y), 0) / a.length;
    line += ` ${n}:${(100 * w.length / rs.length).toFixed(0)}%/${mean(rs, (r) => r.time).toFixed(0)}s/${mean(rs, (r) => r.leftPct).toFixed(0)}L`;
  }
  console.log(line);
}
