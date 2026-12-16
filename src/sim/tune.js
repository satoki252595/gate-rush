// Quick tuning view: node tune.js [stages] [seeds]
import { play } from './run.js';
import * as B from './bots.js';

const stages = (process.argv[2] || '1,2,3,4,5').split(',').map(Number);
const seeds = Number(process.argv[3] || 6);
const bots = {
  'comp22': () => B.competent({ hy: 22 }), 'comp26': () => B.competent({ hy: 26 }),
  'comp30': () => B.competent({ hy: 30 }), 'comp34': () => B.competent({ hy: 34 }),
  'noisy': (k) => B.noisy(k), 'nodig': () => B.competent({ hy: 30, dig: false }),
  safe: () => B.safe(), greedy: () => B.greedy(), wiggle: (k) => B.wiggle(k), bestHold: () => B.bestLaneHold(),
  sw6: () => B.sweep(6), sw3: () => B.sweep(3.2), sw9: () => B.sweep(9), sw45: () => B.sweep(6, 4.5), hold2: () => B.holdLane(1), hold3: () => B.holdLane(2),
};
for (const st of stages) {
  console.log(`--- S${st}`);
  for (const [n, f] of Object.entries(bots)) {
    const rs = [];
    for (let k = 0; k < seeds; k++) rs.push(play(st, f, k).r);
    const w = rs.filter((r) => r.win);
    const m = (a, g) => (a.length ? a.reduce((x, y) => x + g(y), 0) / a.length : NaN);
    console.log(n.padEnd(9), 'win', (100 * w.length / rs.length).toFixed(0).padStart(3), 'T', m(rs, (r) => r.time).toFixed(1).padStart(5), 'Tw', m(w, (r) => r.time).toFixed(1).padStart(5),
      'left', m(rs, (r) => r.leftPct).toFixed(1).padStart(5), 'st', m(rs, (r) => r.stars).toFixed(2), 'fev', (100 * m(rs, (r) => r.feverShare)).toFixed(0), 'hl', m(rs, (r) => 5 - r.hearts).toFixed(2));
  }
}
