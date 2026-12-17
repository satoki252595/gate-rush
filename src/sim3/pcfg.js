// Planner-settings probe: node src/sim3/pcfg.js <configs.json> --only label --stage 3 --seeds 40 --pseeds 40 --sets '[{"samples":0},{"samples":4,"margin":1500}]'
import fs from 'node:fs';
import { runScan, runCells, closePool } from './pool.js';
import { allScripts } from './scripts.js';
import { STAGES } from './stages.js';
import { agg } from './agg.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const st = Number(opt('stage', 3)), seeds = Number(opt('seeds', 40)), pseeds = Number(opt('pseeds', 40));
const cf = JSON.parse(fs.readFileSync(argv[0], 'utf8')).find((c) => c.label.includes(opt('only', '')));
const sets = JSON.parse(opt('sets', '[{}]'));
const scripts = allScripts();
const over = { K: cf.K, params: cf.P && cf.P[st] ? { ...STAGES[st], ...cf.P[st] } : undefined, mass: cf.mass || 1 };
const M = await runScan(st, scripts.map((s) => s.P), seeds, over);
const wins = M.map((row) => row.filter((x) => x > 0).length / seeds);
const order = wins.map((w, i) => i).sort((a, b) => wins[b] - wins[a]);
const base = order.slice(0, 3).map((i) => scripts[i].P);
const cells = [{ st, spec: { kind: 'brain', P: base[0] }, over, seeds: pseeds, k0: 1000 }, ...sets.map((o) => ({ st, spec: { kind: 'planner', opts: { base, ...o } }, over, seeds: pseeds, k0: 1000 }))];
const t0 = Date.now();
const res = (await runCells(cells)).map(agg);
console.log(`${cf.label} S${st}: best script (fresh) ${(100 * res[0].win).toFixed(0)}% [${scripts[order[0]].id}]`);
sets.forEach((o, i) => console.log(`  planner ${JSON.stringify(o)}: ${(100 * res[i + 1].win).toFixed(0)}% tWin ${(res[i + 1].tWinMed || 0).toFixed(1)}`));
console.log(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
closePool();
