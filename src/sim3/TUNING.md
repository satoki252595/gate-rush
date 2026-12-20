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

## P1 final constants (commit 96e9507; superseded by P1c below)
Global: S 6/s (FEVER 9), flight 0.6 s, switch 0.25/0.5 s, queues 12/10/8, tau 0.2/0.6/2.5 s, kb 0.2, kr 0.3,
F_MOUTH 90, F_ARMY 0.15, front speed 0.014 (start 0.02), start line 0.5, overrun 0.30 (tau x2), squad bleed 0.0003
(start 0.0004), seize 9 s left alone, seized x2, FEVER 6 s / Fb x2.5 / tau x0.5, FEVER fill 5500 (start 2500),
per-gate cap 0.6 (start 0.4), stomp 3%.
Per stage: R0 6000 / 7000 / 5500, Fr 220 / 230 / 215, x999 plug 160 / 160 / 150, S3 guard 2400 Arm 26000.

# P1c (golden gate + damping + x3 stream) - tuning log

All runs SIM3_WORKERS=4, quick seeds (humans and lazy 100, planner 24-30) unless noted. Configs and outputs are in
`tuning/p1c/`. Human = HUMAN_PLAN (one learned plan for all stages) at 0.35 s reaction, 0.2 s lag, 25% / 10% slips.

## Port and rescale (commit c08976a)
- Ported: golden gate (gg copy), damping FIRE_MOVE + VMAX 34 (damping copy) plus a corridor assist in the sim (new: no
  copy had it as a rule), the attackers' bots (attack copy; the clock sampler widened to periods 4-7 s and first burns
  3-8 s for the irregular clock), the human FEVER fix (surges copy). Start values: the golden-gate author's cfg-final2
  (Fr 755 / 790 / 750, R0 28000 / 24000 / 20000, rho 16, FEVER fill 6200 / 6000 / 5800, swing 8 s) with the irregular
  clock of RULES-v2 2.1 (burn 3 s, flicker 3 s, gap 1.5-4 s, first 3-8 s, mult 3).
- Rescale check (`rescale.js`, 300 seeds, planner 60): planner and both human rows at SCALE 1 vs 3 within |z| < 1 on all
  stages at Fr x0.8 (`rescale-fr0.8-quick.txt`); at Fr x1 within |z| < 1.4 except the S3 planner, 82 vs 95 (z 2.27,
  60 seeds) (`rescale-fr1-quick.txt`). biggest-open on S2 differs, 13% vs 3% (a coarse-grain effect at its margin).
- At the author's frontage the irregular clock makes every stage too hard: human 3-15%, planner 82-95%.

## Round g1 (`g1.json`, `g1.txt`): mult 3 / 4 x Fr x0.6-0.8, plan glow 'follow'
- The glow-FOLLOWING plan lost to the same plan ignoring the glow (S1 Fr x0.6: 65 vs 83), and no plan reached the 0.6
  gold-rush star. mult 4 is needed for the human rows (mult 3: S3 human 9-32%).
## Human plan search (`hplans.js`, S1 mult 4 Fr x0.7, 80 seeds)
- The 'idle' and 'late' reads (glow only instead of feeding, never instead of a dig or a horn) are best: 99% / 98-99% at
  25% / 10% slips; 'ignore' 85% / 94%; 'follow' 73-96%. Gold share of wins: reading 0.26-0.38, ignoring 0.18-0.19.
  HUMAN_PLAN.glow set to 'idle'.
## Round g2 (`g2.json`, `g2.txt`): mult 4, Fr x0.75-0.9, plan 'idle'
- S1 and S3 near every line (S1 x0.85: planner 100% / 71 s, human 89 / 97, ignore 56; S3 x0.9: 80 / 90, ignore 43).
- S2 fails: biggest-open 23-60%, reading-vs-ignoring gap 6-9 points.
## Rounds g3-g6: stage 2 only
- g3: a 12 s swing gives the glow gap (30-42 points) but the planner that never defends wins 33-46% (a swing carries
  the arch away from a standing squad); an 8 s swing: gap 6-9, biggest-open 23-45%.
- g4: a 10 s swing: gap 8; bigger squads hurt the human as much as the never-defender.
- g5: a stronger squad bleed (0.0005 / 0.0008) drops the human to 5-42%: rejected.
- g6: frequent normal squads (every 6-9 s, 20-36, first 12-15 s) with the 12 s swing: human 72-77, ignore 44-54,
  never-defend 0, single ideas <= 5. Kept.
## Candidates (quick CI, `ci-cand*-quick.txt`)
- cand1 (Fr x0.85 / x0.75 / x0.9; R0 trimmed to 26000 / 21600 / 18000 for the >95 s tail): 30 PASS, 4 FAIL (the gold
  star was still 0.6 on every stage; S3 frontage sweep 90 / 79 / 54).
- cand2 (+ goldStar 0.30, S3 Fr 650): every required line PASS on all stages at 100 seeds.
- cand3 (S1 Fr 665, S2 Fr 610, S2 goldStar 0.31): S1 glow gap 39 but star share 16%; S2 gap 23. S2 back to 592.
- Star thresholds from `starcal.js` on 300 PICK seeds (cand4: S1 665, S2 592, S3 650), aiming at about 30% of the
  reading human's wins at 10% slips with glow-ignoring <= 5%: S1 0.29 (33% / 3%), S2 0.31 (29% / 2%), S3 0.30 (31% / 3%).
- Glow tuning rounds used: one (mult 3 -> 4). The clock stayed as RULES-v2 2.1 wrote it.

## P1c final constants (sim.js K0, stages.js)
Global (base units, x3 at createStage): stream 6 (x3 = 18) / FEVER 9 (27), VMAX 34, fire while sliding, assist after 4
ticks at rest, queues 10 / 12 / 8 (x3), tau 0.6 / 0.2 / 2.5 s per base body, kb 0.2, kr 0.3, F_MOUTH 90 (x3), F_ARMY
0.15, front speed 0.014, overrun 0.30, squad bleed 0.0003 per base member, seize 9 s left alone, x2, FEVER 6 s, fill per
stage, per-gate cap 0.6, stomp 3%. Glow: first 3-8 s, burn 3 s, flicker 3 s, gap 1.5-4 s, mult 4, open gates only.
Per stage: S1 Fr 665 R0 26000 rho 16 goldStar 0.29; S2 Fr 592 R0 21600 rho 16, swing 12 s, sorties every 6-9 s
(squads 20-36, first 12-15 s), goldStar 0.31; S3 Fr 650 R0 18000 rho 16 guard 2400 Arm 26000 goldStar 0.30.

# P1d (front feel, no waiting, a way in) - tuning log

Tools: `ffeel.js` (front-feel + main rows per config, quick seeds), `fsearch.js` (seeded random search, penalty over
all lines of one stage), `frontfeel.js` (the metric definitions), the CI. Outputs and configs in `tuning/p1d/`.
All runs SIM3_WORKERS=4; probes 60-100 seeds, planner 12-30.

## Baseline (`f0.txt`): the P1c numbers, measured with the new front metrics
Human wins sit below the gate row 76-79% of the run (median), median front after x99 0.21-0.24, at the last red
0.24-0.32, still stretches 22-23 s (p90). Newcomer 0-8%, its losses defeat about 0% of the reds. Stopping the
reinforcements early changes almost nothing by itself: the waiting came from the ORDER (reinforcements added after the
kills each tick, so the courtyard never emptied while the door was open); fixed in the same change.

## Round 1 - front forms (`f1`-`f4`, `s1-search1/2`)
- Kill push (each red destroyed moves the line) + faster advance than retreat (`f1`): every front-feel line passes
  except "still" (the line reaches 1.00 early and parks), but difficulty collapses (glow-ignoring 82-100%, dig-first up
  to 98%, never-defend 50-71%). Raising the frontage does not restore it (`f2`): the push lifts anyone who kills.
- No kill push (`f3`): the line never climbs enough (end 0.62-0.81, still 11-18 s), newcomer 0-14%.
- The ratio pressure (Kb - Kr) / (Kb + Kr) is -1 whenever the army is near zero, so every opening drags at full speed.
  New 'diff' mode: the kill-rate gap against the red's full kill rate, with the red frontage ramping in (`fsearch`).
- The newcomer was first written to dig both plugs; it starved its gates digging the 480-HP right plug by hand. Narrowed
  to the task's "tries the nearest plug" (left only).
- Trade-off on S1 (`f4`): newcomer 0% -> 31% -> 90% as the frontage goes x0.9 -> x0.75 -> x0.6; at x0.75 sweep-4 ~40%,
  glow-ignoring ~80% (gap 17-19), never-defend 90%.
## Round 2 - weighted searches and probes (`s1-search3/4/5`, `f5`-`f10`, `s2-search1`, `s3-search1`, CI quick runs)
- `f5`: a long soft ramp and gate row 0.25 lift the newcomer to 53-81% but single ideas then win 55-82%, never-defend
  65-75%, the glow gap falls to 12-14, and a losing newcomer has defeated only 10-14% of the reds.
- Ignored squads stopped costing (never-defend ~40%): the kill push keeps the line out of the overrun spiral that used to
  punish them. Squad bleed x6-7 (0.0017-0.0021) brought never-defend back to 0-13%.
- "Still" stretches were the line parked at the castle wall while the last reds died: cap the line by the reds still
  standing (`RED_CAP_D` 0.3); losses collapsing in 3-4 s under a standing squad: cap the fall speed (0.03 / s).
- `s1-search5` best (fixed: diff, OVERRUN 0.25, fall cap, red cap) passes every stage-1 line in the search except the
  newcomer (19-30%, 5-7% defeated). Its glow gap used a weak proxy (HUMAN_PLAN with the glow off); the CI's fair search
  finds a glow-ignoring plan that wins 69-74%: quick CI 41 PASS / 16 FAIL, glow gap 9-10 points on every stage.
- Harder S1 to restore the gap (`ci-s1-fr650/710`): the gap peaks near 21 (75 vs 54) and falls again (60 vs 43) while the
  newcomer drops to 0-6%. Two rounds done: the front-feel lines and the glow line do not hold together here.
## Compromise committed (92c8ccc)
Front (sim.js K0): diff mode, F0 0.64, FRONT_UP 0.026, FRONT_DOWN 0.014, FRONT_KILL 0.37, OVERRUN 0.25, SQ_BLEED
0.0021, FRONT_FALL_MAX 0.03, RED_CAP_D 0.3 (G 0.5), RED_RAMP 15 s from 0.26, REIN_STOP 0.03.
Stages (P1d; the current ones are in the P2f / P2g sections below and in stages.js): S1 Fr 588 R0 32000 sorties
first 11-14 s squad 23-39; S2 Fr 690 R0 30000 sorties every 8-12 s; S3 Fr 630 R0 26500 sorties first 13-16 s squad 27-43; goldStar 0.31 on all (`starcal-1.txt`, 300 pick seeds).

## Final table (`npm run sim3:ci`, 300 seeds, 954 s): 41 PASS, 16 FAIL (`last-ci-output.txt`)
Glow, best against best (`glowfair.js`, `tuning/p1d/glowfair.txt`): 16 / 20 / 20 points (the CI line, fixed reading plan vs
searched ignoring plan: 9 / 7 / 14). See REPORT-d.md for the trade-off and the compromise.

# P1e - the practice stage 0 (`practice.js`, outputs in `tuning/p1e/`)
Tool: `practice.js` (stage 0 lines on fresh seeds 1000..; `--config` takes a list of stage-0 overrides). Stages 1-3 untouched.
- Draft (R0 9000, Fr 330, FRONT_DOWN 0.008): far too easy (human wins in 26 s, hold-x20 in 53 s, the line still 11-15 s).
- `g1` (Fr 330-430 x R0 14000-23000): R0 sets the clock for everyone; hold-x20 needs R0 >= ~20000 to take 80 s, which
  pushes the newcomer toward 65 s. The human's line sits still 13-15 s.
- `g2` (F0, FRONT_DOWN, FRONT_UP): no help. The human's line rides the red cap (it cannot pass the reds still standing)
  and the cap creeps while the reds die slowly; in the opening blue and red are even, so the pressure is ~0.
- `g3` / `g4` (Fr 430-850): a strong red frontage fixes both. The horde presses first (the newcomer's x20-only opening
  dips to ~0.4 by 30 s), x99 pushes back, and x20 alone can no longer feed the field (hold-x20 loses late or wins after
  100 s). Fr 850 starts to cost the newcomer games. Fr 760 / 790 / 820 with R0 13000 pass every line at 300 seeds
  (`c2.txt`); `c1.txt` is the same with FRONT_DOWN left at the draft 0.008 (fails "still").
- Committed (eb0d94b): R0 13000, rho 6 for 40 s, Fr 790, plugs 18 / 0 / 48, sorties first 25-30 s every 14-18 s squad
  8-12 warn 6 s max 2, glow len 4, K FEVER_FILL 3000, F0 0.6, FRONT_FALL_MAX 0.013 (FRONT_DOWN default 0.014).

# P2f - stage 1 cannot spiral for a player who answers the first squad (game round P2f)
Tool: `tests/sim3-taught.mjs` (scripted players on the sim at human pace). The "taught" player (answers a STANDING
squad, digs the left snow, follows the drawn glow, moves at a capped gate, pops at the big snow) won stage 1 92%.
- New optional `sortie.squad1`: the FIRST squad only. S1 first 14-17 s (was 11-14), squad1 12-18; S2 squad1 12-18;
  S3 first 15-18 s (was 13-16), squad1 14-20. Taught 100 / 99 / 99%.
- Not run through the CI in P2f. The quick CI (P2g) showed what it cost: S1 single ideas 25% -> 36-37% (sweep-4,
  dig-first; never-defend 3% -> 27%), S3 never-defend 13% -> 33%: a small first squad helps players who never answer.

# P2g - a player who answers every HORN still wins stages 1 and 2; stage 3 at full cost (the director's decision)
The code review's horn-goer goes to the ANNOUNCED corridor at the horn (3 s before the squad stands) and stays until it
is cleared (`tests/sim3-taught.mjs` persona `horn`; `hornSlow` reacts in 1.5 s): 68 / 59 / 79% on P2f's numbers.
Why: a sortie strikes the gate with the most output in the last 8 s, i.e. the gate the horn-goer already feeds. Waiting
there pins it to a gate whose FEVER share is already full (5.5 s a run at a capped share; taught 0.65 s) and whose queue
then freezes behind the squad, while the taught player banks a slow gate's queue first and that queue keeps paying into
the meter during the trade. FEVER comes 9 s later (34 vs 25 s on S1). The horn never names a plugged corridor.
- Rules tried and dropped (trial constants, 100 seeds, CI quick runs; none kept): the horn's 3 s meet the squad (horn
  99/98/94% but biggest-open 49/77/54%, newcomer 79%); stream trades x1.5 / x2, or x2-x3 for a fresh squad (horn up to
  98/94/96% but dig-first up to 73%, never-defend 74-85%, newcomer 86-91%); the gate keeps flowing while answered; the
  waiting queue drains past a new squad; answered squads charge FEVER; warn 2 s; FEVER_GATE_CAP 0.7 / 0.8. Every lever
  that lifts the horn-goer to 95/90/90 makes squads cheap for every player ("anything wins").
- Decision (director): stage numbers only; the game teaches the stand (the squad line comes when the squad stands, later
  horns say "てきが でたら うとう", a loss tip for long waits at an announced gate).
  - S1, the on-ramp: later sorties every 17-22 s (was 10-14), `K.SEIZE` 150 ticks (5 s, was 9 s: a squad left standing
    costs the second star sooner). Targets: horn-goer >= 95%, slow >= 90%, newcomer 60-80%, centre-only <= 5%, no single
    idea above 1.5 mean stars (never-defend and dig-first may win often).
  - S2, the step: later sorties every 13-17 s (was 8-12), Fr 840 (was 690; the slow centre-only hold won 19-20% at
    about 130 s). Targets: horn-goer >= 85%, newcomer 45-65%, single ideas <= 50%, centre-only <= 5%.
  - S3: the P1 numbers back (first 13-16 s, no squad1): single ideas <= 15% again; the taught player 99% -> 95%.
- Tried on the way (100-300 seeds): S1 every 14-18 / 16-20 (newcomer 50-51%), 18-22 (never-defend 1.55 stars), 17-21
  (newcomer 61%), 17-22 + seize 5 s (kept); S2 every 10-14 / 12-16 alone (centre-only 37-45%), rhoT 90 / 110 (no
  effect), bigger later squads, R0 33000, seize 5 s (no effect on centre-only), Fr 760-900: Fr is the lever (the wider
  red front hurts a slow, centre-bound army most); Fr 860 / 870 put the horn-goer at 84%. S3: first 14-17 without
  squad1 (taught 97%, never-defend 22%), squad1 18-26 / 24-34 (never-defend 13-32%).
- New lazy bots: `hold-centre` (fires into the centre corridor, never pops: the review's centre-only) and
  `hold-centre-pop` (the same, popping FEVER when full). hold-centre-pop wins S2 72% on P2f's numbers and 52% now (the
  one target that gave: 2 points over the S2 single-idea line, kept to hold the horn-goer's 85%).
- CI lines changed (ci.js REQ): S1 (e) is now "centre-only (hold-centre) <= 5%" + "single-idea mean stars <= 1.5" (with
  the 0/1/2/3 distribution); S1 newcomer 60-80%; S1 planner median 45-60 s; S2 (e) single ideas <= 50% + centre-only
  <= 5%; S2 newcomer 45-65% (was a reported row). Final run: `last-ci-output.txt` (see p2/REPORT-g.md for the table).
