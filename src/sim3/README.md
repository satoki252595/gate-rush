# Gate Rush v3 ("Tsunami") - headless sim, bots, planner, CI (P1 / P1c)

Plain Node 22 ES modules, no dependencies, no DOM. Fixed 30 Hz step, mulberry32 seeded per attempt (`run.js seedOf`),
integer counts, pure `step(state, input)`, `cloneState`, `stateHash`, `result()`. The v2 game (`src/sim`, renderer, UI)
is untouched. **The renderer contract is [API.md](API.md)** (createStage, step, view, events, result).

Rules: DIRECTION 2.3 as implemented in P1, plus the P1c decisions: golden gate on every stage (irregular glow clock),
execution damping always on (fire while sliding, VMAX 34, corridor assist), stream 18 bodies/s (every body count x3).

## Commands (use at most 4 worker threads on the shared Mac)
```
npm run sim3:ci       # the whole P1c CI: required lines a-f + reported attacker rows, stages 1-3, 300 seeds per
                      # required cell, +-10% frontage sweep; writes last-ci-output.txt / last-ci.json; exit 1 on a fail
npm run sim3:table    # the same table without the sweep
npm run sim3:quick    # fewer seeds (~4 min), for tuning
npm run sim3:rescale -- --seeds 300 --pseeds 100     # x3 rescale check: SCALE 1 vs 3 at the same seeds
SIM3_WORKERS=4 node src/sim3/ci.js --quick --config src/sim3/tuning/p1c/cand1.json   # any candidate config
npx vitest run tests/sim3.test.ts                    # rules, interface and determinism unit tests
```
`SIM3_WORKERS=n` (default 4, max 16). Results do not depend on it.

## Files
- `sim.js` - the rules and `view()`. `stages.js` - stage data 1-3 (P1 units, scaled at createStage). `API.md`.
- `brain.js` - the parametrised player (dig order/timing, x999 route, defend rule, feeder, FEVER rule, glow read).
- `human.js` - the human model (HUMAN_PLAN played with 0.35/0.8 s reaction, 0.2 s lag, 25% or 10% slips).
- `planner.js` - depth-2 rollout planner (plan x macro, certainty-equivalent future, never reads the seed's future).
- `bots.js` - single-idea bots; `attack.js` - the attackers' clock schedules, TINY rules, chase rules;
  `scripts.js` - the reflex-script grammar and the author's open-loop schedules.
- `pool.js` worker threads, `run.js` one attempt, `agg.js`, `registry.js` bot specs.
- `ci.js` the CI. Tuning tools: `cgrid.js` (quick required rows per config), `hplans.js` (human plan search by glow
  read), `starcal.js` (gold-rush threshold calibration on pick seeds), `rescale.js` (the x3 check).
- `TUNING.md` - the tuning log (P1 rounds, then P1c). P1's probes (gapscan, pgap, curve, ...) and rule switches live at
  commit 96e9507, where the P1 report's numbers are reproducible.
