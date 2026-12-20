// Star report (info, R2 A3): how often each star condition is met per model and stage, and win-time percentiles,
// so par times can be set from measurement ("three stars must be a real goal for a skilled player").
// node src/sim/stars.js [--seeds 200] [--offset 0]
import { createStage, step, result } from './sim.js';
import { STAGES } from './stages.js';
import * as B from './bots.js';
import { human, MID } from './human.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const N = Number(arg('seeds', 200)), OFF = Number(arg('offset', 0));
const models = {
  'competent hy30': () => B.competent({ hy: 30 }),
  'skilled (mid)': (k) => human(k, MID),
  casual: (k) => human(k),
};
const q = (a, p) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const pc = (v) => (100 * v).toFixed(0).padStart(3) + '%';
for (const st of [1, 2, 3, 4, 5]) {
  console.log(`--- S${st} par ${STAGES[st].par} s`);
  for (const [name, f] of Object.entries(models)) {
    const rs = [];
    for (let k = OFF; k < OFF + N; k++) {
      const s = createStage(st, st * 1000 + 17 + k * 7919);
      const b = f(k);
      while (!s.over) step(s, b.act(s));
      rs.push(result(s));
    }
    const w = rs.filter((r) => r.win), t = w.map((r) => r.time);
    const nd = w.filter((r) => r.starConds.noDamage).length, ip = w.filter((r) => r.starConds.inPar).length, s3 = rs.filter((r) => r.stars === 3).length;
    console.log(`${name.padEnd(15)} win ${pc(w.length / N)}  noDamage ${pc(nd / N)}  inPar ${pc(ip / N)}  3 stars ${pc(s3 / N)}   win time p25 ${q(t, 0.25)?.toFixed(1)} p50 ${q(t, 0.5)?.toFixed(1)} p75 ${q(t, 0.75)?.toFixed(1)}   no-damage win time p50 ${q(w.filter((r) => r.starConds.noDamage).map((r) => r.time), 0.5)?.toFixed(1)}`);
  }
}
