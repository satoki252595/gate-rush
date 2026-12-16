# Gate Rush: Snow Line - headless sim, bots, tuning

Plain Node 22 ES modules, no dependencies. The core (`sim.js` + `stages.js`) has no DOM/Three.js and can be dropped into the game as its logic module.

## Run

```
node ci.js --seeds 30 --lookahead 30 --json results.json   # full matrix + all acceptance gates (about 10 s); writes last-ci-output.txt
node run.js --stages 2,3 --seeds 30 --bots idle,always-safe,competent-hy30    # ad-hoc matrix
node tune.js 1,2,3,4,5 6        # compact bot view while tuning
node sweep.js 3 '{"scale":[1,1.1],"vr":[0.47,0.5],"ch":[9]}' 4   # parameter sweep on one stage
```

## Files
- `stages.js` - per-stage data tables (all tuned numbers; comments show the GDD value where changed).
- `sim.js` - deterministic 30 Hz core. mulberry32, seed = stageId*1000+17 (`run.js` offsets it per seed index to vary body-spawn jitter).
- `bots.js` - idle, centre-hold, hold-L1..L4, best-lane-hold, sweeps (periods 3.2/6/9, amplitudes 5.6/4.5/3.0), wiggle, always-greedy, always-safe (strict never-dig), competent heuristic (hysteresis variants, dig/line-holder variant), noisy-competent, lookahead search.
- `run.js` - `play(stage, botFactory, seed, picks, opts)` + matrix runner. `ci.js` - acceptance gates. `last-ci-output.txt` - last full output.

## API
```js
import { createStage, step, isOver, result, snapshot, stateHash, cloneState, tbOf, redMult } from './sim.js';
const s = createStage(stageId /*1..5*/, seed /*default stageId*1000+17*/, picks /*['rapid','thick','frost','slow','sharp','lucky']*/, opts /*{autoFever:true, params:<override stage table>}*/);
step(s, { touch: bool, x: targetX, flick: bool });   // one 1/30 s tick; mutates and returns s
isOver(s); result(s) // {win,time,reason,hearts,leftPct,stars,score,units,feverShare,peakBodies,peakRed,breached,jpCashed}
```
`touch=false` means the cannon cannot be steered (relative drag needs a finger) but fire continues for the 6-tick grace. Stage 1 auto-fires for the first 1.5 s.

## Results (30 seeds, final tuned numbers; full table in `last-ci-output.txt`)
Seeds only change body-spawn jitter and bot RNG, so variance is small: most cells are 0% or 100%.

| bot | S1 | S2 | S3 | S4 | S5 |
|---|---|---|---|---|---|
| idle | L 31.7s 96% left | L 28s 100% | L 28s 100% | L 28s 100% | L 31s 100% |
| centre-hold | L 33s 71% | L 30s 87% | L 30s 94% | L 30s 91% | L 32s 100% |
| best-lane-hold | L 32s 65% | L 29s 49% | L 29s 52% | L 29s 52% | L 31s 48% |
| sweep P6 / A4.5 | W 0% / W 100% (1 star, 65s) | L 34s / 39s, 63%/55% | L 34s 87% | L 34s 81% | L 37s 77% |
| wiggle | W 13% (1 star) | L 48s 35% | L 34s 86% | L 35s 79% | L 42s 80% |
| always-greedy | L 38s 23% | L 30s 34% | L 30s 38% | L 30s 47% | L 32s 44% |
| always-safe (strict never-dig) | W 100% 51s (no wall in S1) | L 43s 50% | L 50s 44% | L 46s 44% | L 51s 63% |
| competent hy30 | W 100% 51s 3 stars | W 100% 57s 3 stars | W 100% 60s 3 stars | W 87% 63s 2.6 stars | W 100% 78s 3 stars |
| competent, 4 hysteresis variants pooled (48 games) | 100% 51-53s | 100% 55-57s | 100% 60-64s | ~87-100% ~63s | 100% 77-78s |
| noisy-competent | W 100% 54s (1.1 stars) | W 100% 57s | W 87% 63s | W 90% 65s | W 83% 79s |
| lookahead (rollout search) | 100% 51s | 100% 52s | 97% 60s | 60% 67s | 100% 72s |

Peak entities over every bot/seed: live blue bodies 497 (S2, competent; cap 1800), red drawn (slab, <=40/lane) 113 max (S1) (cap 160). FEVER-attributed damage share for competent bots: 16-24% (cap 28%).
Acceptance: `ci.js` runs 59 checks (GDD 12.2 rules 1-7, picks, caps, durations, determinism, decision depth); all 59 pass on the final numbers.

## What I changed vs GDD v3 and why
Rules (minimal):
1. Strict "never dig" is modelled as "never fire into a walled lane when pushing would bring the front within 1 u of the wall". The loose version (skip the lane while the wall is live) still digs by accident (see problems).
2. `touch=false` locks the cannon target (relative drag): the GDD had no explicit rule. Bots therefore cannot teleport while not firing.
3. Per-stage `pickMass` (Snowpack mass compensation) instead of a flat 1.08: S2 1.12, S3 1.12, S4 1.08, S5 1.02. Flat 1.08 pushed S5 past RAGE (competent with Slow Horde won 0%).
4. Red-body quantum q is per stage so that the biggest lane is <=40 drawn bodies (S1 18, S2 28, S3 39, S4 40, S5 43), instead of q=10/12/16/16/24 which exceeds the 40-per-lane / 160 total cap (S1 had 200 drawn).

Numbers (all in `stages.js`):
| | GDD | tuned |
|---|---|---|
| S1 meter cap | 120 | 140 (competent FEVER share was 34% > 28%) |
| S2 lane masses | 330/400/1100/330 | 363/440/1210/363; vr 0.44 -> 0.47; x20 pool 12 ch -> 28 ch (560 = 46% of lane, 23.6% of stage) |
| S3 lane masses | 500/900/550/500 | 540/1560/600/540; vr 0.44 -> 0.47; x99 pool 6 -> 9 ch (891 = 57% of lane) |
| S4 lane masses | 400/650/850/400 | 479/756/1575/479; vr 0.45 -> 0.47; walls 180+180 -> 150+150; x99 pool 4 -> 8 ch (792 = 53% of lane); moving gate amp 0.65 -> 0.8, width 1.6 -> 1.4 |
| S5 lane masses | 450/1000/1000/450 | 384/1700/768/384; vr 0.45 -> 0.43 |

Why: (a) pools: GDD S3 (594 of 900 = 66%) and S5 (999 of 1000 = 100% of lane, 34.4% of stage) violate its own rule 6; the heavy boss lane had to grow to 1700 so the x999 charge is <=60% of it. (b) The wall lane had to become the heaviest lane (about half of stage mass, like GDD S2) and the pool a large multiple of the wall HP, otherwise never-dig wins (see problems). (c) Moving gate: with +-0.65 sway and a 1.6 gate, centre-aim cost only 2.5 s, so "lead the gate" was nearly dead; amp 0.8 / width 1.4 makes a centre-aiming competent bot lose 0/16 while the leading one wins 16/16. (d) vr up and masses up together keep competent win times near par while making lazy bots die by 30-50 s.

## Problems found in the design as written
- **Overrun makes walls porous.** A wall only blocks while the front is above it; once the front walks below it the lane is a plain lane, and a "never-dig" bot that simply holds the front at the wall line also digs the wall by accident (pushes carry the front above the wall, bodies get eaten) and then cashes the jackpot. With the GDD numbers this loop (a loose never-dig bot) won S3-S5 at least as fast as the competent bot, and the dig was worth only 5-8 s of fire. Fix was numeric (heavy wall lane, big pool, ratio pool/wallHP 2.5-4.7) and a strict never-dig definition; the line-holder (`competent-nodig`) still wins S2-S5 at 87-100% but 3-10 s later and with fewer stars, so dig is a clear gain, not mandatory.
- Rule 7 ("dig route >= 1.5x never-dig force") needed a definition. Used (a) pool/wallHP (analytic, 2.5-4.7) and (b) units delivered by t=30 s, competent vs strict never-dig: x1.4 (S4) to x1.8 (S5). S4's x1.42 is just under 1.5 on the empirical measure; the analytic gate passes.
- GDD S1 is the only stage a lazy bot can win: sweep (A4.5, any period 6) and wiggle win at 1 star, 65-78 s (by design: "forgiving"). Not a CI failure (rules 2-3 apply to S2-S5).
- S5 with the GDD masses was fast (competent 61 s vs par 84) and the loose never-dig bot won it at 88 s, past the "hard end <85 s" claim.
- Boss regen punishes leaving a half-dead boss lane; the competent bot needs an explicit "finish the boss lane" rule or it loses S5.
- Competent is brittle near thresholds: +10% mass on S4 flipped the "finish each lane" variants (hy30/34) from 100% to 0% while hy22 still won. Margins above are chosen away from those cliffs, but the stages are balance-sensitive.

## Still weak / honest caveats
- The competent bot wins 100% on S1-S3,S5 with 3 stars; the only graded difficulty is the noisy bot (83-100%, 1.1-2.9 stars). A human is worse than the noisy bot, but there is no human data here.
- Lookahead is not a true upper bound: it is a rollout over one heuristic and does worse than competent on S4 (60%).
- Picks: never-dig+Slow Horde leaves only 9.7% (S2) and 16.8% (S3); no lazy bot wins with any pick, but that is a near-miss (rule 2's 25% floor is checked without picks only).
- Sweep with auto-FEVER disabled was not separately run (auto-FEVER is on in all runs, so that variant is strictly weaker).
- Hysteresis values 30/34 collapse to "finish the lane" (front at RIM gives tb 28.4 < 30); they pass but are not distinct policies.
- Everything uses full-information, instant-retarget bots; no thumb-travel time or lane-assist model.
