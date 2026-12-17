// Design-space probe: for each config in a JSON list, the best fixed script vs the per-seed oracle over all scripts.
// node src/sim3/gapscan.js <configs.json> [--stages 1,3] [--seeds 30]
// configs.json: [{ "label": "...", "K": {...}, "P": { "1": {...}, "3": {...} } }, ...]
import fs from 'node:fs';
import { runScan, closePool } from './pool.js';
import { allScripts } from './scripts.js';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const stages = opt('stages', '1,3').split(',').map(Number);
const seeds = Number(opt('seeds', 30));
const configs = JSON.parse(fs.readFileSync(argv[0], 'utf8'));
const scripts = allScripts();
for (const cf of configs) {
  const parts = [];
  for (const st of stages) {
    const M = await runScan(st, scripts.map((s) => s.P), seeds, { K: cf.K, params: cf.P && cf.P[st] ? { ...(await import('./stages.js')).STAGES[st], ...cf.P[st] } : undefined, mass: cf.mass || 1 });
    const wins = M.map((row) => row.filter((x) => x > 0).length / seeds);
    let best = 0; for (let i = 1; i < wins.length; i++) if (wins[i] > wins[best]) best = i;
    let oracle = 0; for (let k = 0; k < seeds; k++) if (M.some((row) => row[k] > 0)) oracle++;
    const bt = M[best].filter((x) => x > 0).sort((a, b) => a - b);
    // oracle median time: per seed the fastest win
    const ot = []; for (let k = 0; k < seeds; k++) { let m = Infinity; for (const row of M) if (row[k] > 0 && row[k] < m) m = row[k]; if (m < Infinity) ot.push(m); }
    ot.sort((a, b) => a - b);
    parts.push(`S${st} best ${(100 * wins[best]).toFixed(0)}%/${(bt[bt.length >> 1] || 0).toFixed(0)}s oracle ${(100 * oracle / seeds).toFixed(0)}%/${(ot[ot.length >> 1] || 0).toFixed(0)}s [${scripts[best].id}]`);
  }
  console.log(`${cf.label.padEnd(28)} ${parts.join('  ')}`);
}
closePool();
