# sim3 tuning log (Gate Rush v3 P1)

Every round below is reproducible: the config files are in `src/sim3/tuning/`, the commands are shown.
"plan" = the depth-2 planner, "script" = best reflex script of the grammar (5,824 scripts), "sched" = best open-loop
schedule (450), "oracle" = share of seeds that at least one script wins (the per-seed best script).
Seeds: probes use 30-60 seeds per cell (planner 20-30); the final numbers are in `last-ci-output.txt` (300 seeds).

## Round 0 - DIRECTION 2.3 start values as written
`node src/sim3/ci.js --quick --seeds 40 --pseeds 20 --scan 30` on the start values, with the first human model (reader v1, harsh slips); output in `tuning/round0-start-values-quick-output.txt` (that run predates the CI commit, so it is not exactly repeatable; `node src/sim3/tune.js --stages 1,2,3 --bots lazy,planner,human,abl` at 25c1e4a gives the same lazy and planner picture).
- Stages are short: planner median 25 s (S1), 35 s (S2), 44 s (S3). Human 60% / 30% / 15%.
- Lazy rows: reactive-rings 100% on all three, biggest-open 100% / 95% / 18%, hold-x20 57% on S2 (the swing hands x99 to the centre).
- The literal judge line (x20 -> FEVER -> x999) 0-7%: the two-gate meter closes it. The same line with x99 dug at 6 s: 100% on all stages.
- S3: never-x999-and-never-FEVER 60%, never-defend 40% (both fail).
- 29 PASS, 34 FAIL.

## Probe A - does any plan depend on the seed? (`gapscan.js tuning/g1.json`, `g2.json`)
17 configs (red mass x1-x3, frontage 180-450, FEVER fill 2500/5000, kb 0.12, squads 10-80, sortie gaps 6-20 s,
plug spread +-30%): in every config the per-seed oracle over all scripts equals the single best script (to within
one seed of 30-40). One plan wins every seed it can win. Result: under the 2.3 rules the seed changes how hard an
attempt is, never which plan is right.

## Probe B - planner vs best script (`pgap.js tuning/g3.json`, `pcfg.js`)
- First planner (2 sampled futures per decision, ~90 candidate plans): 43-77% where the best script wins 90% -
  it chased rollout noise. Fix: certainty-equivalent future (mean sortie gap and squad, no peeking), compact plan set,
  incumbent margin 150. Planner settings compared on V0 S3: samples 2 -> 57%, samples 0 -> 68%, samples 4 + margin
  1500 -> 43% (best script 57%). Kept: samples 0.
- After the fix the planner is the best script +0-10 points at matched difficulty (68 vs 57, 65 vs 55, 90 vs 90).

## Probe C - rule switches (`pgap.js tuning/g5.json`, `curve.js`)
Matched difficulty (Fr 250, FEVER fill 5000, R0 x1.6), planner vs best script:
V1 overrun stops gates 17/3 (S1), V2 overrun eats queues 63/43, V3 squads target the fullest ring 100/100 and 33/53,
V4 squads eat the queue 100/100 and 27/40, V5 defending fills FEVER 100/100 and 93/100, V6 = V1+V4+V5 7/3.
Big squads (60-160) with bleed scaled: planner = script along the whole curve (83/67, 23/17, 0/0).
No switch opens a gap; all stay off (DIRECTION 2.3 as written).

## Redesign attempt 1 - R1 "snowfall" (`K.REGROW = 6`, `curve.js`)
A partly dug plug refills 6 HP/s after 1 s without hits (the dig is a commitment that must fit between sorties).
The grammar gained "digQuiet" (only start a dig with no squad and no horn) and the planner a quiet route, for fairness.
S1 Fr 220-340: planner/script 100/100, 100/100, 83/90, 23/20. S3 Fr 140-280: 100/93, 100/100, 97/100, 67/50, 13/13.
No gap. Rejected.

## Redesign attempt 2 - R2 "seeded castle" (`plugTotal` + `plugSplit`, `sortie.firstModes`, `curve.js`)
One plug budget per stage split per attempt between x99 and x999 (visible cubes), and an early (9-11 s) or late
(24-28 s) first raid. The grammar gained a dig order (x999 first), the planner x999-first plans.
This is the first change that makes the best plan seed-dependent: oracle 87 / 77 / 57 vs best script 70 / 40 / 27
(S1, Fr 220/260/300, budget 150, split 0.12-0.65); planner 87 / 73 / 57. Tuned over budget 120/170 x split
0.08-0.72 / 0.2-0.6 x Fr 260-340 (12 points): best gap planner 87 vs script 53 (oracle 83); where the script is at
27-37% the planner is 47-67% and only 57-73% of seeds are winnable by any script. Two route types can at best halve
a fixed script; the gate needs <= 25% vs >= 90%. Not adopted (also changes stage difficulty per seed).

## Round 1 - time scale (`tune.js`, `grid.js tuning/r1.json`, `r2.json`)
- FEVER fill 7000, x999 plug 160: S1 never fills FEVER before the end (x999 unused, x20+x99 wins in 37 s).
- Frontage >= 450 (front speed 0.02): every bot loses at 25-30 s (the front falls 0.02/s from 0.5).
- Front speed 0.014: FV0.014 Fr350 R0 7000 gives planner 96% / 75 s, every lazy bot <= 15% - but human 0%.

## Round 2 - the human model (`grid.js tuning/r3.json` and inline runs, see REPORT)
- The first expert reader lost with perfect hands (brain only 7% vs planner 92%): its rules were mine, not good.
  Replaced by the plan a player learns (the stage-1 best script written as rules): brain only 100%.
- The slip as first written (always a wrong corridor or a lifted finger) removed ~40% of the stream. Aligned to the
  toy the DIRECTION took the model from: 0.5 slips/s, 0.5 s at a random corridor of three, no lifts.
  At Fr 200 / 250 / 300: brain 100/100/100, full human 93 / 62 / 18.

## Round 3 - stage 1 (`grid.js tuning/r4.json`, `r5.json`)
FEVER fill 5500 (global), front speed 0.014 (global), x999 plug 160, Fr 220, R0 6000:
planner 100% / 60 s, human 78% / 76 s, never-x99 0%, every single-idea bot 0%; reactive-rings and the repaired
FEVER line 100% (cannot be separated from the human, see REPORT).

## Round 4 - stage 3 (`grid.js tuning/r6-r9.json`, `autotune.js` -> `tuning/auto-s3-r1.txt`)
- Seize clock now runs only while a squad is left alone ("if left 9 s", DIRECTION 3.5): the noisy human was being
  seized while fighting 24-40 squads. Squad bleed 0.0004 -> 0.0003.
- Seeded search, 40 points (R0, rho, Fr, guard, Arm, plugs, sortie gap and size): every point with x999 required
  (never-x999/FEVER <= 20%) has the human at 0-30%; every point with the human >= 55% lets the planner win without
  x999 (55-100%) and the human's wins run past 90 s. Chosen: R0 5500, guard 2400, Arm 26000, Fr 215, plugs 44/150,
  sorties every 11-15 s, squads 18-34 (x999 and defence required; human 27%). Alternative kept in the report:
  R0 6500, guard 1800, Arm 30000 (human 53%, never-x999/FEVER 25%, human games past 90 s).

## Round 5 - stage 2 (`grid.js tuning/r10.json`)
R0 7000, Fr 230, x99 plug 40: planner 100% / 62 s, human 88% / 74 s, hold-x20 0% (was 57%), biggest-open 3%.

## Round 6 - confirm (quick CI, `tuning/main-quick-output.txt`; harder calibration `tuning/alt-hard.json`)
- Main data: 45 PASS, 17 FAIL. With the human winning, the open-loop schedule wins too (100% / 98% / 53%).
- alt-hard (Fr 330 / 340 / 245): 42 PASS, 17 FAIL. Schedules lose (15% / 0% / 17%), reactive-rings 23% / 5% / 38%,
  planner 97% / 97% / 93%, but the human 7% / 5% / 5% and the best reflex script 98% / 95% / 93%.

## Round 7 - final run and the window scan
- `npm run sim3:ci` (300 seeds, 991 s): 45 PASS, 18 FAIL; output `last-ci-output.txt`. Matches the quick run.
- `curve.js --knob P.Fr --human` (60 seeds; `tuning/window-s1.txt`, `window-s3.txt`): open-loop schedule vs human
  S1 at Fr 240-320: 95/77, 75/58, 58/40, 38/20, 23/12; S3 at Fr 195-230: 85/42, 73/35, 53/27, 33/10. The memorised
  schedule beats the human everywhere: no frontage passes both rows. Stopped tuning here (two redesigns done).

## Final constants (sim.js K0 and stages.js)
Global: S 6/s (FEVER 9), flight 0.6 s, switch 0.25/0.5 s, queues 12/10/8, tau 0.2/0.6/2.5 s, kb 0.2, kr 0.3,
F_MOUTH 90, F_ARMY 0.15, front speed 0.014 (start 0.02), start line 0.5, overrun 0.30 (tau x2), squad bleed 0.0003
(start 0.0004), seize 9 s left alone, seized x2, FEVER 6 s / Fb x2.5 / tau x0.5, FEVER fill 5500 (start 2500),
per-gate cap 0.6 (start 0.4), stomp 3%.
Per stage: see stages.js (R0 6000 / 7000 / 5500, Fr 220 / 230 / 215, x999 plug 160 / 160 / 150, S3 guard 2400 Arm 26000).
