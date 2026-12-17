# Gate Rush v3 ("Tsunami") - headless sim, bots, planner, CI (P1)

Plain Node 22 ES modules, no dependencies, no DOM. Same form as `src/sim`: fixed 30 Hz step, mulberry32 seeded per
attempt (`run.js seedOf`), integer counts, pure `step(state, input)`, `cloneState`, `stateHash`, `result()`.
The v2 game (`src/sim`, renderer, UI) is untouched.

## Commands
```
npm run sim3:ci      # the whole CI: DIRECTION 6.2 rows for stages 1-3, 300 seeds per cell, +-10% sweep (991 s on 16 workers on this Mac)
                     # writes src/sim3/last-ci-output.txt and last-ci.json; exit code 1 when a gate row fails
npm run sim3:table   # the bot tables only (300 seeds, no sweep, no gate rows)
npm run sim3:quick   # the same CI on fewer seeds (~2 min), for tuning
node src/sim3/ci.js --quick --nosweep --config src/sim3/tuning/alt-hard.json   # the harder calibration of the report
npx vitest run tests/sim3.test.ts                                                 # rule + determinism unit tests
```
Worker count: `SIM3_WORKERS=n` (default cores - 2, max 16). Results do not depend on it.

## Files
- `sim.js` - the rules (DIRECTION 2.3; differences in REPORT). `stages.js` - stage data 1-3. `TUNING.md` - tuning log.
- `brain.js` - the parametrised player (dig order/timing, x999 route, defend rule, feeder, FEVER rule).
- `bots.js` - the single-idea bots of 6.2 and the judge's FEVER line. `scripts.js` - the fixed-script grammar
  (5,824 reflex scripts) and the open-loop schedules (450).
- `planner.js` - depth-2 rollout planner (plan x macro, certainty-equivalent future, no peeking at the seed).
- `human.js` - the human model (the learned plan, HUMAN_PLAN, with 0.35/0.8 s reaction, 0.2 s lag, 25% slips).
- `pool.js` - worker threads. `run.js` - play one attempt. `agg.js` - aggregation. `registry.js` - bot specs.
- `ci.js` - the CI. Probes used while tuning: `tune.js`, `grid.js`, `autotune.js`, `gapscan.js`, `pgap.js`,
  `curve.js`, `pcfg.js`, `explore.js`, `probe.js` (configs and outputs in `tuning/`).

## API
```js
import { createStage, step, result, stateHash, cloneState, resampleHidden } from './sim.js';
const s = createStage(stageId, seed, { params /* stage override */, K /* constant override */ });
step(s, { touch: true, x: -4.3 /* cannon target */, pop: false /* FEVER */ });
result(s); // { win, reason, time, stars, starConds, A, first: {x20,x99,x999}, kills, gateShare, ... }
```
