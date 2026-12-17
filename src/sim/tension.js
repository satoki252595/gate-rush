// R2 tension gates: "reading the board must beat any fixed or random pattern" (balance targets of round R2).
// node src/sim/tension.js [--seeds 100] [--offset 0] [--workers N] [--json out.json] [--out log.txt] [--only G1,G4] [--quiet]
// Exits 1 when any gate row is red. Runs the cells in parallel worker threads (the sim is deterministic, so the
// result does not depend on the worker count). Seeds: createStage seed = stage*1000 + 17 + k*7919 (run.js play),
// bot seed k, for k = 0..seeds-1, exactly as in ci.js.
//
// Gates (100 seeds each unless --seeds):
//  G1 random lane hopping (new random lane every 0.5-2 s, FEVER flicked at READY), instant aim and a 10 u/s thumb,
//     with no pick and with each shipped pick: S2 <= 40 %, S3-S5 <= 10 %
//  G2 every fixed rotation the R1 reviewer used (1-2-3-4 at 2-5 s per lane in three input models, ping-pong, hub L2,
//     hub L3): S3-S5 <= 15 %
//  G3 idle, sweeps, single-lane holds, centre hold: S2-S5 <= 5 %
//  G4 casual human (src/sim/human.js: 0.8 s reaction, 15 % wrong lanes, 10 u/s thumb): S2 >= 80, S3 >= 65, S4 >= 60, S5 >= 45 %
//  G5 slower human (1.0 s reaction, 25 % wrong lanes): S3 >= 45 %, S4 >= 45 %
//  G6 competent bot (hy30): S4 and S5 win >= 90 % AND loses at least one whole heart in >= 50 % of its runs
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import fs from 'node:fs';

const PICKS4 = [[], ['rapid'], ['thick'], ['frost']];
const pk = (p) => (p.length ? p.join('+') : 'none');

// ---------------------------------------------------------------- cell list
function buildCells() {
  const C = [];
  const add = (group, label, stage, spec, picks = [], gate = null) => C.push({ id: C.length, group, label, stage, spec, picks, gate });
  // G1 random hopper
  for (const [lab, io] of [['instant+flick', {}], ['thumb10+flick', { thumb: 10 }]]) {
    for (const st of [2, 3, 4, 5]) for (const p of PICKS4) add('G1', `rand0.5-2 ${lab} ${pk(p)}`, st, { k: 'rand', lo: 0.5, hi: 2, ...io }, p, { max: st === 2 ? 0.4 : 0.1 });
  }
  // G2 rotations (the reviewer's set)
  const rv = [];
  for (const d of [2, 3, 4, 5]) for (const [lab, io] of [['instant+flick', {}], ['thumb10+flick', { thumb: 10 }], ['thumb10 noflick', { thumb: 10, noflick: true }]]) rv.push([`rot1234 d${d} ${lab}`, { k: 'rot', order: 'rot1234', dwell: d, ...io }]);
  for (const o of ['pingpong', 'hubL2', 'hubL3']) for (const d of [2, 4]) rv.push([`${o} d${d} thumb10+flick`, { k: 'rot', order: o, dwell: d, thumb: 10 }]);
  for (const [lab, spec] of rv) for (const st of [2, 3, 4, 5]) add('G2', lab, st, spec, [], st >= 3 ? { max: 0.15 } : null);
  // G3 lazy
  for (const b of ['idle', 'centre-hold', 'hold-L1', 'hold-L2', 'hold-L3', 'hold-L4', 'best-lane-hold', 'sweep-3.2', 'sweep-6', 'sweep-9', 'sweep-6-A4.5', 'sweep-6-A3', 'sweep-3.2-A3']) {
    for (const st of [2, 3, 4, 5]) add('G3', b, st, { k: 'bot', name: b }, [], { max: 0.05 });
  }
  // G4 casual, G5 slower, G6 competent
  const casMin = { 2: 0.8, 3: 0.65, 4: 0.6, 5: 0.45 };
  for (const st of [1, 2, 3, 4, 5]) add('G4', 'casual', st, { k: 'human', o: {} }, [], st >= 2 ? { min: casMin[st] } : null);
  for (const st of [1, 2, 3, 4, 5]) add('G5', 'slower 1.0s/25%', st, { k: 'human', o: { react: 1.0, err: 0.25 } }, [], st === 3 || st === 4 ? { min: 0.45 } : null);
  for (const st of [1, 2, 3, 4, 5]) add('G6', 'competent hy30', st, { k: 'competent', hy: 30 }, [], st >= 4 ? { min: 0.9, heartMin: 0.5 } : null);
  // INFO
  for (const st of [2, 3, 4, 5]) for (const p of PICKS4.slice(1)) add('I-casual-picks', `casual ${pk(p)}`, st, { k: 'human', o: {} }, p);
  for (const st of [3, 4, 5]) for (const p of PICKS4.slice(1)) add('I-slower-picks', `slower ${pk(p)}`, st, { k: 'human', o: { react: 1.0, err: 0.25 } }, p);
  for (const st of [1, 2, 3, 4, 5]) add('I-mid', 'mid human (0.5s/5%/15u/s, flicks)', st, { k: 'human', o: { react: 0.5, err: 0.05, thumb: 15, errMode: 'lapse', manualFever: true } });
  for (const st of [1, 2, 3, 4, 5]) add('I-device', 'device player (competentCore no-anticipate hy26, 0.7 s decisions, 300 px/s)', st, { k: 'device' });
  for (const st of [2, 3, 4, 5]) {
    add('I-closed', 'edf-lite thumb10 noflick (= reading the lane clock)', st, { k: 'edf', thumb: 10, noflick: true });
    add('I-closed', 'heaviest-first instant+flick', st, { k: 'heaviest' });
    add('I-closed', 'heaviest-first thumb10 noflick', st, { k: 'heaviest', thumb: 10, noflick: true });
    add('I-closed', 'rand-mass 0.5-2 thumb10+flick', st, { k: 'rand', lo: 0.5, hi: 2, w: 'mass', thumb: 10 });
    add('I-closed', 'rand-urgent 0.5-2 thumb10+flick', st, { k: 'rand', lo: 0.5, hi: 2, w: 'urgent', thumb: 10 });
    add('I-closed', 'rand0.5-2 thumb10 noflick', st, { k: 'rand', lo: 0.5, hi: 2, thumb: 10, noflick: true });
    add('I-closed', 'rand1-3 thumb10+flick', st, { k: 'rand', lo: 1, hi: 3, thumb: 10 });
    add('I-closed', 'wiggle', st, { k: 'bot', name: 'wiggle' });
  }
  // R2 re-check patterns (verify-r2 bots_balance, not gated yet): pair 3+4 4 s won S3 28-46 %, pair 1+4 1.5-2 s S5 34-43 %
  for (const [lab, spec, picks] of [
    ['pair34 d4 instant+flick', { k: 'rot', order: 'pair34', dwell: 4 }, []],
    ['pair14 d1.5 instant+flick', { k: 'rot', order: 'pair14', dwell: 1.5 }, []],
    ['pair14 d2 thumb10+flick', { k: 'rot', order: 'pair14', dwell: 2, thumb: 10 }, []],
    ['pair14 d2 thumb10+flick rapid', { k: 'rot', order: 'pair14', dwell: 2, thumb: 10 }, ['rapid']],
    ['tri124 d2 instant+flick', { k: 'rot', order: 'tri124', dwell: 2 }, []],
  ]) for (const st of [3, 4, 5]) add('I-pairs', lab, st, spec, picks);
  // overfit check: rotations the reviewer did NOT use
  for (const o of ['rot4321', 'rot2143', 'rot1324', 'pingpongR', 'hubL1', 'hubL4']) for (const d of [2, 3, 4, 5]) for (const st of [3, 4, 5]) add('I-rot-extra', `${o} d${d} thumb10+flick`, st, { k: 'rot', order: o, dwell: d, thumb: 10 });
  return C;
}

// ---------------------------------------------------------------- worker
async function workerMain() {
  const dir = workerData.dir;
  const sim = await import(dir + '/sim.js');
  const B = await import(dir + '/bots.js');
  const P = await import(dir + '/policies.js');
  const { human } = await import(dir + '/human.js');
  const { BOT_LIST } = await import(dir + '/run.js');
  const mk = (spec, k) => {
    const io = { thumb: spec.thumb || 0, noflick: !!spec.noflick };
    switch (spec.k) {
      case 'rand': return P.wrap(P.randLane(k, spec.lo, spec.hi, spec.w || null), io);
      case 'rot': return P.wrap(P.rot(P.ORDERS[spec.order], spec.dwell), io);
      case 'heaviest': return P.wrap(P.heaviest(), io);
      case 'edf': return P.wrap(P.edfLite(), io);
      case 'bot': return BOT_LIST[spec.name](k);
      case 'human': return human(k, spec.o);
      case 'competent': return B.competent({ hy: spec.hy });
      case 'device': return deviceBot(sim, B, k);
      default: throw new Error('spec ' + spec.k);
    }
  };
  parentPort.on('message', (cell) => {
    if (cell === null) { process.exit(0); }
    const runs = [];
    for (let k = cell.offset || 0; k < (cell.offset || 0) + cell.seeds; k++) {
      const s = sim.createStage(cell.stage, cell.stage * 1000 + 17 + k * 7919, cell.picks);
      const bot = mk(cell.spec, k);
      while (!s.over) sim.step(s, bot.act(s));
      const r = sim.result(s);
      runs.push({ win: r.win, t: +r.time.toFixed(2), hl: +(s.hearts0 - Math.max(0, s.hearts)).toFixed(3), left: +r.leftPct.toFixed(1), stars: r.stars });
    }
    parentPort.postMessage({ id: cell.id, runs });
  });
}

// the QA device player (v2qa/human-wins.mjs) in the sim: competentCore without surge anticipation, hy 26, a lane decision
// every 0.7 s, thumb at most 300 px/s (12 u/s at 25 px/u), FEVER by flick when the core says so, one held finger
function deviceBot(sim, B, k) {
  const core = B.competentCore({ anticipate: false, hy: 26, urgent: 8, slack: 5, finish: 3, dig: true, feverMin: 450, digAbort: 3.5, readyTb: 5 });
  let x = null, lane = 1, next = 0, flick = false;
  return {
    name: 'device',
    act: (s) => {
      if (x === null) x = s.cannon.tx;
      if (s.t >= next) { next = s.t + 0.7; const d = core(s); lane = d.lane; if (d.flick) flick = true; }
      const want = B.aimX(s, lane, 0.45), st = 12 / 30;
      x += Math.max(-st, Math.min(st, want - x));
      const f = flick; flick = false;
      return { touch: true, x, flick: f };
    },
  };
}

// ---------------------------------------------------------------- main
async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
  const SEEDS = Number(arg('seeds', 100));
  const OFFSET = Number(arg('offset', 0)); // seed index offset: re-measure on seeds nobody tuned against
  const NW = Number(arg('workers', Math.max(2, Math.min(12, os.cpus().length - 2))));
  const only = arg('only', null);
  const dir = new URL('.', import.meta.url).pathname.replace(/\/$/, '');
  let cells = buildCells();
  if (only) { const g = only.split(','); cells = cells.filter((c) => g.some((x) => c.group.startsWith(x))); }
  for (const c of cells) { c.seeds = SEEDS; c.offset = OFFSET; }
  const res = new Map();
  const t0 = Date.now();
  await new Promise((resolve, reject) => {
    let next = 0, done = 0;
    const order = [...cells].sort((a, b) => cost(b) - cost(a));
    const ws = [];
    const feed = (w) => { if (next < order.length) w.postMessage(order[next++]); else w.postMessage(null); };
    for (let i = 0; i < Math.min(NW, cells.length); i++) {
      const w = new Worker(new URL(import.meta.url), { workerData: { dir } });
      w.on('message', (m) => { res.set(m.id, m.runs); done++; if (done === cells.length) resolve(); feed(w); });
      w.on('error', reject);
      ws.push(w); feed(w);
    }
  });
  const lines = [];
  const log = (s = '') => { lines.push(s); if (!process.argv.includes('--quiet')) console.log(s); };
  const fails = [];
  const pct = (v) => (100 * v).toFixed(0).padStart(3) + '%';
  const med = (a) => { if (!a.length) return NaN; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
  const stat = (runs) => {
    const w = runs.filter((r) => r.win);
    return { win: w.length / runs.length, heart: runs.filter((r) => r.hl >= 0.999).length / runs.length, anyBleed: runs.filter((r) => r.hl > 1e-6).length / runs.length,
      tw: med(w.map((r) => r.t)), hl: runs.reduce((a, r) => a + r.hl, 0) / runs.length, star3: runs.filter((r) => r.stars === 3).length / runs.length };
  };
  log(`R2 tension gates, ${SEEDS} seeds/cell (offset ${OFFSET}), ${cells.length} cells, ${NW} workers, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const groups = [...new Set(cells.map((c) => c.group))];
  const out = {};
  for (const g of groups) {
    log(`\n=== ${g} ===`);
    const gc = cells.filter((c) => c.group === g);
    const labels = [...new Set(gc.map((c) => c.label))];
    for (const lab of labels) {
      const row = gc.filter((c) => c.label === lab);
      let line = lab.padEnd(44);
      for (const c of row) {
        const a = stat(res.get(c.id));
        out[`${g}|${lab}|S${c.stage}`] = a;
        let bad = false;
        if (c.gate) {
          if (c.gate.max != null && a.win > c.gate.max + 1e-9) bad = true;
          if (c.gate.min != null && a.win < c.gate.min - 1e-9) bad = true;
          if (c.gate.heartMin != null && a.heart < c.gate.heartMin - 1e-9) bad = true;
          if (bad) fails.push(`${g} ${lab} S${c.stage}: win ${pct(a.win)}${c.gate.heartMin != null ? ` heart>=1 in ${pct(a.heart)}` : ''} (gate ${c.gate.max != null ? '<=' + pct(c.gate.max) : '>=' + pct(c.gate.min)}${c.gate.heartMin != null ? ', heart>=' + pct(c.gate.heartMin) : ''})`);
        }
        const extra = g === 'G6' || g === 'I-mid' || g === 'I-device' ? ` h${pct(a.heart)}` : '';
        const tw = g === 'G4' || g === 'G5' || g === 'G6' || g === 'I-mid' || g === 'I-device' ? ` ${Number.isFinite(a.tw) ? a.tw.toFixed(0) : '-'}s` : '';
        line += `  S${c.stage}${bad ? '!' : c.gate ? ' ' : '~'}${pct(a.win)}${extra}${tw}`;
      }
      log(line);
    }
  }
  log(`\nlegend: S<n>' ' = gated cell, '!' = FAILED gate, '~' = info only; h = runs that lost >= 1 whole heart; s = median win time`);
  log(fails.length ? `\nTENSION GATES: ${fails.length} red\n  ${fails.join('\n  ')}` : `\nTENSION GATES: all ${cells.filter((c) => c.gate).length} gated cells pass`);
  const j = arg('json', null); if (j) fs.writeFileSync(j, JSON.stringify(out, null, 1));
  const o = arg('out', null); if (o) fs.writeFileSync(o, lines.join('\n'));
  if (fails.length) process.exitCode = 1;
  if (process.argv.includes('--quiet')) console.log(lines.slice(-1 - fails.length).join('\n'));
}
function cost(c) { return c.spec.k === 'human' || c.spec.k === 'device' ? 3 : c.spec.k === 'competent' ? 2 : 1; }

if (isMainThread) await main(); else await workerMain();
