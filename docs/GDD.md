# GATE RUSH: SNOW LINE (ゆきのとりで) - FINAL GDD v4

Status: authoritative. Supersedes synthesized v3. Where this document and any earlier text disagree, this document wins.
Reference implementation of the simulation: the design-phase reference sim (`sim.js`, `stages.js`, `bots.js`, `ci.js`), now kept in this repository under `src/sim/`. Copy `sim.js` and `stages.js` into the game unchanged as its logic module. Section 5 states every rule as arithmetic so the code can be checked against this text, and the numbers in section 5.9 are identical to `stages.js`.

How to read the "proven / unproven" labels used below:
- PROVEN = played by the bots in the reference sim; 59 of 59 CI checks pass on these numbers.
- RE-PROVE = a design decision that was not played by bots, or a number that failed or was only borderline. It must be re-run through the bots (section 12) before it ships. Each such item is listed again in section 12.4.

---------------------------------------------------------------
## 0. What changed from v3 (read this first)

1. All tuned numbers from the headless sim replaced the v3 numbers (masses, vr, pools, walls, gate widths, meter caps, q). See 5.9.
2. Camera was re-derived on paper and by code (section 3.2). The v3 camera could not satisfy its own constraints. The fix is a render-only depth compression (ZK = 0.7), a per-viewport solver and a published table. The sim is untouched.
3. Steering gain was wrong in v3 (the 1.4 factor). Now finger travel = 1.25 x on-screen movement, with a floor, and the finger-travel table is computed (3.3).
4. Thumb zone: a 5th HUD item (screen-space lane-clock bar at the top), readouts moved above the gate row, cannon at 69-74% height, thumb parked in the bottom decoration band by design and by onboarding (3.4).
5. Audio is 100% generated in code (Web Audio lookahead scheduler, two tracks, procedural SFX). No audio files, no decode, no loop-point problem. A permanent speaker button sits next to the menu button. A manual real-iPhone audio gate is a release blocker (section 13, 14).
6. Scope cut: no endless mode, no cosmetic mini-cuties, no stems, no per-stage BGM filters, 3 Snowpack picks instead of 6 (all 3 are a proven subset), 6 required bot families (the sim has more; keep them), PWA = manifest + network-first HTML only, no update toast. Daily is kept as a seed-and-stage rotation on the proven sim (5.12).
7. Jackpot payoff is a presentation timeline decoupled from the 0.2-1 s sim burst (section 11.3).
8. First 10 seconds rewritten: ghost thumb presses AND drags, cannon starts on L2 centre, nudge is an animation not a toast (section 7).
9. Lane clock is shape-coded as well as colour-coded (chevrons, skull), with a different sound pitch per tier.
10. Tried and REJECTED with real sim runs (details in 12.4): staggered starting fronts, per-lane vr, and a later RAGE clock. Each broke 1-5 CI rows. They are not in this design. Par vs RAGE overlap is therefore a known, disclosed risk.

---------------------------------------------------------------
## 1. Overview and pillars

You are a cute snow-fort cannon at the bottom of the screen. A red horde stands in four lanes (L1..L4 in design docs; the player sees them numbered 1-4) at the top. Each lane is its own mass with its own front line marching down at your fort. Hold a thumb down and the cannon fires 8 blue soldiers per second straight up the lane you steer into. A gate in that lane turns each soldier into x3..x6 soldiers (that many literal bodies). Soldiers that reach the red front kill 1 red unit per unit of weight AND shove that lane's front back up the field. You can be in one lane at a time, so the other three fronts keep marching. Jackpot gates (x20 / x99 / x999) sit behind snow walls: dig the wall (soldiers shot at a wall dig it and hit nothing else), then the jackpot swallows soldiers and the lane front is slammed back. The decisions: which lane is about to breach, when to leave a lane, when to dig, when to cash a jackpot, when to FEVER. Idle, sweeping, holding one lane, or always doing one thing all lose on a hard clock (section 9).

Pillars:
1. The player is the cause. No auto-fire except the first 1.5 s of stage 1.
2. Every risk has a visible state (lane clock, front position, wall HP, pool charges).
3. The payoff is shown (bodies, shove), then told (counter).
4. One thumb. No second finger. Nothing requires reaching.

Platform: iPhone Safari, portrait, minimum visible page 375x549 (iPhone SE class with toolbar expanded), typical 402x714. Desktop shows a centred portrait column max 480 px wide.

---------------------------------------------------------------
## 2. Core loop

Loop (every 4-8 s): read the lane clock -> choose a lane -> stream soldiers through its gate -> watch its front shove back and its red number fall -> another lane clock turns amber -> switch. Medium loop (30-80 s): dig a wall, cash a jackpot, fill the FEVER meter, answer the SURGE horn. Meta loop: stars, Snowpack pick, hats, Daily.

Second by second (stage 1; sim time t starts at the player's first touch):
- title tap: audio unlock (13.4), BGM starts, title fades 0.25 s over the already-rendered stage, 1.4 s intro camera. Cannon stands on L2 centre. v2 r1: stage 1 then HOLDS (no sim ticks, no auto-fire, every stage-1 attempt) until the first touch; the ghost thumb invites it. A player who reads first no longer loses at 32 s. R2.1: EVERY stage (retry, next, Daily included) holds the same way; stages 2-5 show the hand and 「タッチで スタート」 while held, and the opening-rush cue plays after the intro camera even while held.
- t=0.033 (tick 1 = first touch): first soldier leaves the muzzle (stage 1 auto-fire window 0-1.5 s after that touch).
- t=0.27 (8 ticks later): the soldier reaches the gate row z=3.8 on L2 (x6 gate): 1 becomes 6 bodies, chime. This is before 1.0 s. No text.
- before the first touch: ghost thumb (press and drag) on the right half of the fort band; the line "ドラッグでねらう" sits in the fort band left of it (never on the cannon) and stays until the player's first drag EVER (`seenHints.dragDone`). The ghost thumb fades on the first touch.
- t=1.5: auto-fire ends; fire continues while the finger is down: first flood (a ribbon of 48 bodies/s on the x6 lane) reaches the red slab within about 1.5 s; red ranks pop, the lane number falls. The front is still near the RIM (it starts at 16.5), so the early shove is small; the readable feedback in the first seconds is ranks vanishing and the number falling, not the front moving (see 7, 12.4).
- t=4-8: lane clock bar and strips readable; L3 open gold x20 glows with a bouncing arrow once.
- t=10-16: first amber lane clocks. Unattended from the RIM, stage 1 (vr 0.42) takes (16.5-6)/0.42 + 4/0.84 = 29.8 s to breach, so every unattended lane turns amber (tb < 14 s) at about 16 s and red (tb < 7 s) at about 23 s. If the player has stayed in one lane over 10 s, an animated ghost thumb drags to the amber lane (no toast).
- t~20: FEVER ring fills: ring pulse; a hint in the fort band right under the snowman alternates "したに はじく!" and "ゆきだるまを タップ!" (both FEVER inputs) while READY. It repeats on every READY until the player has started FEVER themselves 3 times (`seenHints.feverSelf1..3`).
- t=30 SURGE horn (all fronts x1.8 for 5 s). t=45-55 last lane dies: slow-mo last pop, confetti, result. Par 52 s.

---------------------------------------------------------------
## 3. Controls, arena, camera

### 3.1 Coordinates (SIM units, "u")
x lateral, z up-field. Four lanes each 3.0 wide: L1 [-6,-3], L2 [-3,0], L3 [0,3], L4 [3,6]. Lane of a body = clamp(floor((x+6)/3), 0, 3). Lane centres -4.5, -1.5, 1.5, 4.5. Gate half-width 1.3 (2.6 wide, 0.4 u curb margin each side). Cannon x clamp +-5.6.

| z (sim) | thing |
|---|---|
| 0 | cannon |
| 1.2 | body spawn / muzzle |
| 2.0 | BREACH line (front at or below this bleeds hearts) |
| 3.8 | gate row (all ordinary gates) |
| 6.0 | SPRINT line (front moves at 2x speed at or below this) |
| 7.2 / 7.6 / 8.2 | walls (single wall 7.6; double walls 7.2 and 8.2) |
| 9.0 / 9.4 | jackpot gate (9.4 for double-wall stages 4 and 5) |
| 16.5 | RIM: start line; fronts never exceed it |

### 3.2 Camera (re-derived; the v3 camera was infeasible)
v3 asked for (a) +-6.6 u width in 2%..98% at z=-1.8, (b) rim visible below the HUD, (c) cannon at 72-75%, with one 62 deg pitch and a 27 px/u scale. These cannot all hold: the field is 18.3 u deep and 13.2 u wide, but a 375x549 page is only 0.68 as wide as it is tall, so a 1:1 depth mapping leaves either a tiny scale (about 14-18 px/u) or the rim under the HUD.

Resolution (RENDER ONLY, the sim is untouched): the renderer draws world depth compressed by **ZK = 0.7**: display z = 0.7 x sim z (x unchanged, y unchanged). Bodies are upright billboards/meshes so they do not squash. A body moving 11 sim u/s is drawn moving 7.7 display u/s. Every z in this document is SIM z; "display z" only appears in the camera code. Lateral scale stays true, so lane widths and aim are exact.

Camera: perspective, vertical FOV 34 deg, pitch 64 deg (camera looks down), look-at (0, 0, zt) in display units, camera distance D along the view axis.
Per-viewport solver (run at load and on every resize / orientationchange / visualViewport resize+scroll; never use 100vh; read `visualViewport`, subtract safe-area insets; column width = min(viewport width, 480)):
- Search D in [20, 90] step 0.25 and zt in [2, 10] step 0.05.
- Accept only if all hold: (a) the points (+-6.6, 0, -1.26 display) project to x in 2%..98% of the column and y <= 94%, AND the FEVER ring at the clamp (+-(5.6 + 1.6) = +-7.2 u, z = 0) projects to x in 0.5%..99.5% (C8: the ring was clipped at x = +-5.6); (b) the cannon top (0, 0.5, 0) projects to y in 68%..74% of page height, or 74.5%..78.5% on SHORT pages (H <= 600, iPhone SE Safari: the cannon sits lower so the fort band is ~16% instead of ~21% and the army above the rim gets the room); (c) the rim corner (-6, 0, 11.55 display) projects to y >= max(20% of page height, safeTop + 17% of page height).
- Among accepted pairs take the one with the largest px/u at the cannon.
- Shake, FOV punch and dolly are additive offsets from the stored base camera, decayed to 0 within 0.4 s and cleared each frame. Nothing writes the base except the solver.

Solver output (computed, pitch 64, FOV 34, ZK 0.7); this table is a CI fixture. The unit test must reproduce it within +-0.5 px/u and +-1 %:

| viewport (safeTop) | D | zt | px/u z=0 | z=3.8 | z=7.6 | rim 16.5 | y%: cannon | breach z2 | gate z3.8 | sprint z6 | jackpot z9 | rim |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 375x549 | 37.5 | 6.10 | 25.8 | 24.9 | 24.2 | 22.5 | 76 | 69 | 64 | 58 | 49 | 30 |
| 375x667 | 45.25 | 6.70 | 25.8 | 25.1 | 24.4 | 23.0 | 73 | 68 | 64 | 58 | 51 | 35 |
| 402x714 | 44.75 | 5.70 | 27.6 | 26.9 | 26.2 | 24.7 | 70 | 65 | 60 | 55 | 48 | 32 |
| 402x714 (safeTop 59, PWA) | 44.75 | 5.70 | 27.6 | 26.9 | 26.2 | 24.7 | 70 | 65 | 60 | 55 | 48 | 32 |
| 430x932 | 54.5 | 6.70 | 29.6 | 28.9 | 28.3 | 26.9 | 69 | 65 | 61 | 57 | 51 | 37 |
| 480x720 / 1280x720 column | 38.25 | 5.85 | 33.0 | 32.0 | 31.0 | 28.9 | 74 | 68 | 63 | 56 | 48 | 29 |

At 375x549 the width is the binding constraint (now the FEVER ring edge at +-7.2 u lands at x = 0.5% / 99.5%), which is why the scale is the same width-bound ~26-30 px/u everywhere (-4 % vs the pre-C8 table). SE page: parapet at 84 % (fort band 16 %, was 79 % / 21 %), cannon top 75 %, rim 30 % (was 23 %: the waiting army now has 13 % of the page between the lane clock and the rim instead of 6 %).

CI render test (not just the formula): load the real scene in a headless browser at each row's size, read projected pixel coordinates of the cannon, the rim, each lane label and the lane-clock bar from a debug hook (`window.__dbg.project(name)`), and assert: cannon inside 68-74% height; rim label y >= max(20%H, safeTop+17%H); no lane number pill overlaps a neighbour pill (rects must not intersect); every HUD element inside the visible bounds.

### 3.3 Steering (relative drag, one thumb, no second finger, no double tap)
- Drag anywhere on the page except the menu/sound buttons, and ignore for STEERING any touch that starts within 16 px of the screen's left or right edge (it can only fire). This avoids the iOS back-swipe.
- `targetX += dx_px / travelPerU` for EVERY pointer sample (coalesced events included, the pointerup position applied as a final move), from the first pixel: 1:1 tracking at every speed (release R1). `travelPerU = clamp(max(1.25 x pxPerU_at_cannon_row, 31), 22, 0.6 x W / 9)` so lane-1-centre to lane-4-centre takes at most 60% of the page width (R1 reach fix; the old rule needed 81% on a 440 px page).
- Finger travel (px, R1): 375 wide: 25.0 px/u => lane 75 px, stage-3 good half 32.5 px, lane 1 to 4 = 225 px; 402: 26.8 px/u => lane 80, half 34.8, span 241; 440: 29.3 px/u => lane 88, half 38.1, span 264. (The old >= 40 px good-half rule is traded for one-hand reach.)
- No steering dead zone (the 3 px threshold only classifies taps / the FEVER ring tap). Cannon follows with 60 ms smoothing (a = 1 - exp(-dt/0.06)), max 22 u/s, clamp [-5.6, +5.6]. With no finger down the cannon cannot be steered (the sim locks the target when `touch` is false).
- Lane assist (input-side only; the sim sees a plain target x): acts only after the touch has moved, the finger has RESTED (no pointermove with |dx| >= 0.25 px for 150 ms; the window stretches up to 1 s while the finger creeps under 50 px/s so a very slow drag is never mistaken for rest), and only toward the direction of the last ~100 ms of finger motion: then the target eases to the lane centre if within 0.6 u. Stage 3: eases to the centre of the nearest GOOD half instead. Stage 4: assist is OFF. Never on a fresh touch that has not moved; no snap on lift.
- Fire: while a finger is down plus a 6-tick (0.2 s) grace after lift. Rate 8 bodies/s. The first body spawns on the touch tick only if the previous grace has expired (stops tap-spam gaining shots). Stage 1 only: free auto-fire for the first 1.5 s.
- FEVER trigger, two ways, both allowed: (1) flick the same thumb DOWN: vertical travel >= 48 px within 250 ms, |dy| > 2|dx|, from anywhere on the page (R1: the old 80 %-height rule excluded the thumb's resting zone). (2) When READY, a 64x64 px ring-button around the cannon appears; a fresh touch that starts within 44 px of the cannon and lifts within 250 ms with < 10 px travel fires FEVER instead of steering. (3) If READY is unused for 8 s it fires automatically (sim rule). Firing and steering are not interrupted by (1).
- Page hardening (checklist 24): `touch-action:none`, `overscroll-behavior:none`, `position:fixed` body, `user-select:none`, `-webkit-touch-callout:none`, `-webkit-user-select:none`, `-webkit-tap-highlight-color:transparent`, `gesturestart/gesturechange/gestureend` preventDefault, `contextmenu` preventDefault, Pointer Events, `pointercancel` ends the touch, extra touches ignored, `visibilitychange` pauses the sim and shows "tap to resume" (the tap also resumes audio).
- Buttons: menu 48x48 top-right, sound 48x48 immediately left of it, both 16 px from the edge/safe area. Result buttons >= 56 px high and fully above the bottom 20% of the page.

### 3.4 Thumb zone and readability under the thumb (checklist 3)
Steering is relative, so the thumb can rest anywhere. The design puts it in the bottom band (fort wall, lane flags, decoration, no information: bottom ~25% on tall pages, ~16% on short pages, where the thumb circle at 88% still clears the cannon mound). The ghost thumb in onboarding is drawn there (y = 88%). A 70 px circle centred at 88% of page height must not cover: the cannon (69-74%), the lane-clock bar, any reticle, any lane number or chain label. This is asserted in the screenshot test with the occlusion overlay.
Rules that follow:
- The lane clock is the screen-space bar at y 11-17% (5th HUD item, 3.5); the in-world danger strips are decoration/reinforcement only.
- Chain labels (live rate, e.g. "+48/s", "FEVER +108/s") sit beside the cannon between the gate row and the cannon (R1: above the gate row they covered the numerals). Every DOM label takes a reserved slot on a per-frame slot board: gate numeral plates, jackpot plates and the cannon are never covered; pills avoid plates and each other; banners stay in the band between the lane clock and the first plate and clear within ~0.6 s (tests/render/label-overlap.mjs).
- The aim ray starts at the muzzle but its readout (reticle text) is at its end.
- A small mirrored cannon-lane marker (blue triangle) sits on the lane-clock bar so the player knows which lane they are in without seeing the cannon.
- Cannon at 69-74% height (75-78% on short pages). If a finger does rest on the cannon, the lit floor stripe, the beam to the gate and the bar marker still tell the lane.

### 3.5 HUD (exactly 5 items)
1. Hearts, top-left (5 pips, 8 with Thick Fort since v2 r1; the row must fit 8 pips without touching the HORDE pill). 2. HORDE total, top-centre: red total on a dark pill + thin bar. 3. Menu + sound buttons, top-right (a button cluster counted as one item). 4. Lane-clock bar (below the HUD row, y 11-17%, four segments aligned to the four lane columns). 5. FEVER ring around the cannon (diegetic).
Everything else is world-space: per-lane red mass number at the front, gate numerals, wall HP + bar, jackpot charge pips, "+N" pops, the front dust line.

Lane-clock bar segment (per lane, from sim `tb` in 5.5):
- tb > 14 s: SAFE: green (#46C46A), 1 small chevron, still.
- 7 <= tb <= 14 s: WARN: amber (#FFB020), 2 chevrons, slow pulse (1 Hz), lane flag tick at pitch A4.
- tb < 7 s: DANGER: red (#E5352B), skull icon, fast pulse (3 Hz), thick white outline, lane flag tick at pitch E5 and a siren tick; the lane's floor edge also outlines red in the world.
- Cleared lane: segment shows a check, dim.
- Colour is never the only signal (chevron count, skull, pulse rate, pitch).
- Segment fill width also shows the front's distance (full = at RIM, empty = at BREACH), so the bar doubles as a mini-map.

Sizes at 375x549 (from the table): cannon row 26.8 px/u, rim 23.3 px/u. Blue soldier body 0.85 u x 1.1 u, head 0.8 u => about 23x30 px near, 20x26 px far. Red soldier = 0.75 scale of that (about 17x22 px at the rim) but they stand in 4-wide ranks, and the lane numbers carry the information (below). Lane number: bold >= 20 px on a dark rounded pill 1.5 lanes high and wide enough for 4 chars, centred over the front; numbers over 999 print as "1.2k" (>= 10,000 as "1.2万"). Pills may never overlap (CI-asserted).

---------------------------------------------------------------
## 4. Stages overview

| # | Name | Look | New mechanic | Par |
|---|---|---|---|---|
| 1 | Meadow (まきば) | sunny, green-white | lane gates and marching fronts; open x20 | 56 s (R2; was 52) |
| 2 | Pine Forest (もりのみち) | dusk, orange lights | snow digging + jackpot | 60 s (R2; was 58) |
| 3 | Ice Cave (こおりのどうくつ) | teal crystals | split gates (good half / ÷2 half) | 68 s (R2; was 64) |
| 4 | Aurora Night (オーロラのよる) | rails, night | moving gates (lead the gate) | 65 s (R2; was 68) |
| 5 | Red Fortress (あかいとりで) | lava | boss: Red Giant (L2+L3 regenerate) | 80 s (R2; was 84) |

Unlock: stage n+1 after clearing n. Daily is unlocked after stage 1.

---------------------------------------------------------------
## 5. SIMULATION SPEC (deterministic, no DOM, no Three.js)

This section matches `sim.js` / `stages.js` exactly (PROVEN).

### 5.1 Time and RNG
Fixed dt = 1/30 s, integer tick counter, `t = tick * dt` (t is incremented first, then used). Rendering interpolates between ticks. Hit-stop and slow-mo change only how many sim ticks run per real second (presentation); sim state never depends on them. PRNG mulberry32, seed = stageId*1000 + 17 (the Daily uses its own seed, 5.12). The ONLY sim randomness is the +-0.25 u x jitter of a spawned body, drawn once per spawned body in id order. Cosmetics use a separate generator. Input record per tick: `{touch:bool, x:float (target x), flick:bool}`. API: `createStage(stageId, seed, picks, opts)`, `step(state,input)`, `isOver`, `result`, `snapshot`, `stateHash`, `cloneState`, `tbOf`. The state hash must match across runs.

### 5.2 State
cannon{x, tx}; fireAcc; sinceLift (ticks); prevTouch; bodies[] {id, x, z, w (int weight), r (fever attribution), gp (gate passed), dead} (cap 1800 live); lanes[4] each {m (mass, float), m0, f (front z, float), cleared, par (÷2 parity counter), walls[] {hp, hp0, z}, jp {M, ch, ch0, z} or null}; hearts (float); meter (int) + readyT; fever {active, t}; t, tick.

### 5.3 Constants
RIM 16.5; BREACH 2.0; SPRINT 6.0; GATE_Z 3.8; GATE_HW 1.3; PUSH 30; BODY_SPEED 11 u/s; SPAWN_Z 1.2; FIRE_RATE 8/s (FEVER x1.5 = 12/s; Rapid pick +0.5); GRACE_TICKS 6; hearts 5 (Thick Fort +3 = THICK_HEARTS); bleed 1 heart per 1.2 s per breached lane (several lanes add); FEVER_DUR 6.0 s (R2; was 7.0, see 5.13) (Frost Heart: FROST_FEVER_DUR 11.0 s); FEVER_AUTO 8.0 s after READY; FEVER stomp = 3% of the stage's starting total mass, +4 u front push; OVERKILL_SPILL 0.5, SPILL_CAP 300; CAP_BODIES 1800; X_MAX 5.6; CANNON_VMAX 22 u/s; SMOOTH 0.06 s; SURGE x1.8 for 5 s starting at ts; RAGE after tr: mult = 1.8 + (t - tr)/10, unbounded, replaces the surge multiplier; HARD_END 200 s (timeout loss).

### 5.4 Tick order
1 input (target x updates only while `touch`) -> 2 cannon (x += clamp((tx-x)*a, +-22*dt), a = 1 - exp(-dt/0.06)) -> 3 fire -> 4 bodies in id order -> 5 FEVER (timers; stomp at the end) -> 6 boss regen -> 7 red advance -> 8 breach / hearts -> 9 win / lose.

Fire (step 3): `down = touch || (stage 1 and t <= 1.5)`. If `down`: when the previous tick was not down and sinceLift > 6, `fireAcc = max(fireAcc, 1)`; sinceLift = 0. Else sinceLift++. `firing = down || sinceLift <= 6`. When firing: `fireAcc += rate*dt` (rate x1.5 in FEVER), n = floor(fireAcc), fireAcc -= n, spawn n bodies {x = cannon.x + (rnd*0.5 - 0.25), z = 1.2, w = 1} (stop at the 1800 cap). When not firing, fireAcc = 0.

Bodies (step 4): iterate bodies in id order; each body advances 11*dt; within that advance the events at its crossing z are processed in ascending z: gate row -> walls -> jackpot -> front. A body consumed by any event is removed. Bodies created this tick (gate/jackpot outputs) start at the gate z, do not move this tick, and are appended after the loop. A body in a cleared lane is removed at its next move.

### 5.5 Red lanes
- Advance (step 7), each uncleared lane: `f -= vr * mult * (f <= 6 ? 2 : 1) * dt`, then clamp to [0, RIM]. `vr` is the stage vr (Slow Horde x0.92). All lanes start at f = RIM. The sim does not stagger them (see 12.4).
- Time to breach (drives the lane-clock bar, siren, music pinch): v = vr*mult; `tb = (f <= 2) ? 0 : (f > 6 ? (f-6)/v + 4/(2v) : (f-2)/(2v))`. Unattended from the RIM at vr 0.47: (16.5-6)/0.47 + 4/0.94 = 26.6 s.
- Damage: a body reaching z >= f in its lane is consumed: `d = min(w, m); m -= d; f = min(RIM, f + 30*d/m0)`. OVERKILL = w - d: 50% of it (cap 300 per event) is spread equally as damage over all other living lanes (it ignores walls and also pushes those fronts by the same formula, attribution factor 1). The rest is lost.
- Walls and jackpots are only live while `z < f` (the front is above them). A wall or jackpot with z >= f is OVERRUN: drawn dimmed with a red X, ignored, not destroyed; if the front is pushed back above it, it is live again. The red never destroys a wall, gate or pool.
- The gate row is ignored (bypass at x1) when f <= 3.8.
- A lane with m <= 1e-6 is CLEARED: its slab dissolves to confetti; gate, wall, pool inert; its front removed.
- Breach: an uncleared lane with f <= 2.0 drains `dt/1.2` hearts per tick. Lose: hearts <= 0. Win: all four lanes cleared. (Stage 5: the Red Giant boss is L2+L3, its HP bar = m_L2 + m_L3; clearing all four lanes is still the win.)
- Boss lanes (stage 5, L2 and L3): each tick `if 0 < m < m0: m = min(m0, m + 12*dt)`. A lane at full mass does not regenerate.
- Horde rendering (not simulated): per lane a slab 4 bodies wide (spacing 0.65 u, body scale 0.65) in ranks of 0.5 u drawn from the front upward, at most 10 ranks = 40 bodies per lane, total <= 160. One red body stands for q units: S1 18, S2 28, S3 39, S4 40, S5 43 (so the biggest lane draws <= 40). Drawn count = sum over lanes of min(40, ceil(m/q)). Each blue body that hits the front plays a white pop and removes ceil(d/q) red bodies in the same frame; heavy bodies bowl visible holes. The front's retreat is eased over 0.25 s and shown with a dust line and a green flash on the lane number. Red march animation: 2-step bob at 3 Hz with a dust puff every second step, speed-synced; in the sprint zone the bob doubles.

### 5.6 Gates (row z = 3.8)
- A body crossing z=3.8 (only if f > 3.8, only once: `gp` flag) with |x - gateCentre| <= half-width is transformed; otherwise it passes at x1 (curb bypass).
- Multiplier xN: total W = w*N; k = min(W, 20) bodies (k = min(k, 8) if the 1800 cap would be exceeded) fanned evenly across the gate, weights floor(W/k) with the remainder +1 on the first bodies. So x3/x4/x6 = exactly 3/4/6 bodies of weight 1. Total weight is conserved exactly.
- Stage 3 split gates: each lane's 2.6 gate is two 1.3 halves (good half and a ÷2 half). The good side zig-zags per lane: L1 right, L2 left, L3 right, L4 left. Good half centre = c + side*0.65, half-width 0.65; fans spread over the good half only. A body in the ÷2 half: weight 1 -> destroyed on every other pass per lane (parity counter starts so the first one is destroyed); heavier -> ceil(w/2).
- Stage 4 moving gates: gate centre `x_g(t) = c + 0.8*sin(2*pi*(t + phase)/period)`, half-width 0.7 (1.4 wide), periods 4.5/4.0/5.0/4.5 s, phases 0/1/2/3 s for L1..L4. A body is judged at x_g at the sim time of the tick in which it crosses z=3.8. Bodies take (3.8-1.2)/11 = 0.236 s (8 ticks) from the muzzle to the gate.
- FEVER: every ordinary multiplier gate becomes ceil(1.5*N) (x3->5, x4->6, x5->8, x6->9). Jackpots and ÷ unchanged.
- Meter: +1 per body entering an ordinary good gate while FEVER is off and meter < cap (÷ halves and bypasses do not count). At cap it is READY. Caps: S1 140, S2 140, S3 150, S4 170, S5 190. FEVER start sets meter to 0; no accumulation during FEVER.

### 5.7 Snow walls and jackpots
- Wall {hp, z}: a body within |x - lane centre| <= 1.3 reaching z while hp > 0 and z < f is consumed and `hp -= w * digMul` (digMul 1; Sharp Shovel is cut). No regrowth; progress persists. While a live wall exists in a lane no damage reaches the red in that lane (the wall eats every body) - digging is mandatory there and costs lane time.
- Jackpot {M, ch, z}: reachable only when `ch > 0`, `z < f`, within |dx| <= 1.3 and NO live wall in the lane. Each body passing uses `use = min(w, ch)` charges; output weight `W = use*M + (w - use)`; `ch -= use`; output is a fan of k = min(W, 20) bodies across the full gate width at the jackpot z. Pools are finite; at ch = 0 the gate is SOLD OUT.
- x20 = 20 small soldiers (weight 1). x99 = 20 bodies of weight 5 (19x5 + 1x4). x999 = 20 golden knights of weight 50 (19x50 + 1x49).
- Pool = ch x M units. Pools never exceed 60% of their lane or 34% of the stage total (CI rule 6).

### 5.8 FEVER and the Giant Snowman stomp
READY when meter == cap. Flick, ring-tap or 8 s auto-fire starts FEVER: 7.0 s (11.0 s with Frost Heart), fire x1.5 (12/s), gates +50%. Presentation: 0.25 s hit-stop, FOV +8, golden bodies with trails, speed lines, BGM crossfade to the pinch track on the next beat, "FEVER!". During the last 1.5 s a giant shadow marker follows the cannon's lane; at the end the Giant Snowman (4 u tall, cute) drops in the lane the cannon occupies on that tick: damage = min(m, 0.03 x stageTotalMass), lane front += 4 u (cap RIM), ignores walls; shockwave ring, shake. FEVER-attributed damage share is measured as the extra damage over what the same bodies would have done unboosted (fever-fired bodies carry factor 8/12, gates N/ceil(1.5N), the stomp counts fully). CI gate: <= 28% for competent bots. Proven range 16-24% (S1 24-27% worst variant).

### 5.9 Per-stage data (PROVEN; identical to `stages.js`)
Lane order L1..L4. Total = sum of lane masses. All lanes start at f = 16.5. startX = -1.5 (L2 centre).

| # | Lane mass m0 | total | Row gate N (good) | Walls (z) | Jackpot (lane, M x ch, z) | pool | vr | surge ts / rage tr | meter cap | par | q |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 420 / 700 / 460 / 420 | 2000 | 3 / 6 / 4 / 3 | none | L3 OPEN x20 x 6 ch @9.0 | 120 (6.0%) | 0.42 | 30 / 62 | 140 | 56 (R2; was 52) | 18 |
| 2 | 363 / 440 / 1210 / 363 | 2376 | 3 / 4 / 4 / 3 | L3: 120 @7.6 | L3 x20 x 28 ch @9.0 | 560 (23.6%, 46% of lane) | 0.47 | 34 / 64 | 140 | 60 (R2; was 58) | 28 |
| 3 | 540 / 1560 / 600 / 540 | 3240 | split good halves 4 / 5 / 4 / 4 | L2: 240 @7.6 | L2 x99 x 9 ch @9.0 | 891 (27.5%, 57% of lane) | 0.41 (v2 r1; was 0.47) | 36 / 70 (was 66) | 150 | 68 (R2; was 64) | 39 |
| 4 | 479 / 756 / 1575 / 479 | 3289 | moving 4 / 6 / 5 / 4 | L3: 150 @7.2 + 150 @8.2 | L3 x99 x 8 ch @9.4 | 792 (24.1%, 50% of lane) | 0.42 (v2 r1; was 0.47) | 38 / 70 | 170 | 65 (R2; was 68) | 40 |
| 5 | 384 / 1700 / 768 / 384 | 3236 | 4 / 6 / 5 / 4 | L2: 200 @7.2 + 200 @8.2 | L2 x999 x 1 ch @9.4 | 999 (30.9%, 59% of lane) | 0.43 | 40 / 69 (R2; was 72) | 190 | 80 (R2; was 84) | 43 |

Stage 5 boss: L2 and L3 regenerate 12/s while 0 < m < m0. Lane masses shown are the no-pick values.

v2 r1 casual-wall fix (balance QA 5.1): S3 vr 0.47 -> 0.41 and RAGE 66 -> 70 s, S4 vr 0.47 -> 0.42. The casual human model (`src/sim/human.js`: 0.8 s reaction, 15% wrong-lane decisions, 10 u/s thumb, auto FEVER only; 100 seeds) went from S3 0% / S4 0% to S3 69% / S4 61% (targets 70 / 55); S1 100, S2 83, S5 49 unchanged; competent and every lazy bot row unchanged in verdict (CI 59/59).

Snowpack mass compensation: the three SHIPPED picks (Rapid Barrel, Thick Fort, Frost Heart) carry NO enemy-mass cost since v2 r1: with any cost they lowered the casual win rate (a pick was a trap). `pickMass` = S2 1.05, S3 1.05, S4 1.04, S5 1.02, S1 1.0 (was 1.12 / 1.12 / 1.08 / 1.02) now applies only to the unshipped CI picks (Slow Horde, Sharp Shovel, Lucky). No pick card may say "あいて ちょっと つよく".

Stage notes (correct play vs wrong):
1. Meadow: forgiving by design. Serve the lane whose lane-clock goes amber; start on the L2 x6 (700 = 14.6 s of plain fire); cash the free x20 in L3 when that front is deep (30 x 120/460 = 7.8 u shove); flick FEVER around 20-25 s; answer the horn. Wrong: parking.
2. Pine: L3 is 1,210 behind x4 and a 120 wall that blocks all damage. Dig it early (120 HP at 32/s = 3.8 s), then the x20 x 28 pool lands (560 = 46% of the lane). Wrong: never digging; digging late (front reaches z=9 in (16.5-9)/0.47 = 16 s if unattended); staying on L3 while the three small lanes breach at about 28 s.
3. Ice Cave: aim at the good half (44 px of finger travel at 375 wide); wall 240 at x5 = 40/s = 6 s; pool 891 into a 1560 lane. Crossing lanes passes a ÷2 half: lift (stop firing 0.2 s) while crossing, or accept the loss.
4. Aurora: lead the moving gate (reticle on the ghost); the L3 walls are 300 total at x5 = 7.5 s of fire while the front keeps marching; break wall 1 early; other lanes' clocks decide when to leave.
5. Fortress: L2/L3 regen 12/s: x5 (40/s) nets +28/s, but unmultiplied shots net -4/s. Dig L2 (400 at x6 = 48/s = 8.3 s), spend the single x999 charge (1 soldier in -> 999 out as 20 golden knights; the avalanche spill carries overkill to L3), FEVER on L3 (x5 -> x8 at 12/s = 96/s, net +84), keep L1/L4 from breaching. Wrong: x999 on a small lane; digging while L1/L4 are in the sprint zone; ignoring the horn.

### 5.10 Stars, picks, score, saves
- Stars (R2): three independent conditions, one star each: クリア (win), ノーダメージ (no heart bleed at all), within par (the stage table's par; never typed into the UI). The sim result carries `starConds = { clear, noDamage, inPar, par, time, heartsLost }`; `stars` = number met. The win card shows the three stars with one short line under each (met = gold line, missed = dim line with the reason: 「ダメージ あり」, 「あと ◯びょう」); the stage cards show 「★ つぎ」 (クリア / ノーダメージ / ◯びょうまで). The condition bits of the best run are saved (`starBits`).
- Score = stars*1000 + units delivered + 200*max(0, hearts) + max(0, par - time)*20. Loss scores 0.
- Snowpack pick between stages (1 of 3 random from the 3 cut-down picks) applies to the NEXT stage only; never stacks. v2 r1 (pure gifts, no mass cost): Rapid Barrel (+0.5 shot/s, card 「はやく うつ」), Thick Fort (+3 hearts = 8 and RAGE starts 4 s later = THICK_RAGE_DELAY, card 「ハート+3 いかり おそく」), Frost Heart (every FEVER lasts 11 s instead of 7 s, card 「FEVER ながい」; was "meter starts at 30% of cap", which lowered the casual win rate on S3/S4 to 25/35%). The bot CI gates lazy bots with each of these three (PICK rows) and prints the casual curve per pick (INFO block). Casual win % (100 seeds) none / Rapid / Thick / Frost: S2 83/95/91/90, S3 69/77/81/83, S4 61/75/76/88, S5 49/86/74/80 (every pick raises every stage; Thick needed the RAGE delay because casual S5 losses end in RAGE).
- localStorage `grs3` = {v:3, stars[5], bestTime[5], bestScore[5], mute, seenHints{}, hats[5], dailyBest{date,score}, dailyStreak{date,count}, audioHintSeen, starBits[5] (optional; bit0 clear, bit1 no damage, bit2 within par of the best run)}. Wrapped in try/catch (private mode = in-memory only). Never store secrets.

### 5.11 Hats (cheap collection)
Clearing a stage with 3 stars unlocks that stage's cannon hat (5 hats: leaf, pine cone, ice crown, aurora ribbon, ember helm: tint + one small mesh on the cannon's head). Chosen on stage select. Cosmetic only.

### 5.12 Daily (cuttable last; Endless is CUT)
Daily uses the proven sim with a date-selected configuration: stage = 1 + (YYYYMMDD mod 5); forced pick = [none, rapid, thick, frost][floor(YYYYMMDD/7) mod 4]; seed = YYYYMMDD (affects only spawn jitter). One best score per date, a streak counter shown on the title, and the share action copies one text line to the clipboard ("ゆきのとりで YYYY-MM-DD ステージN ★★★ SCORE"). Lane permutation and procedural floors are NOT adopted (not proven, 12.4). R2: the Daily seed also fixes the day's tempo waves (5.13), so every player gets the same Daily board.

### 5.13 R2 tension: uneven lane tempo and LAST STAND (mechanism "M3", chosen by measurement)
Why: with one march speed for all lanes and an identical board every run, even time-sharing held every front. A random
lane every 0.5-2 s with FEVER won S2 64-76 % and S3 18-59 %, fixed rotations won S3-S5 ~100 % on the stage they fitted,
the competent player never lost a heart, and a slower player won S3 21 % / S4 15 %. Three mechanism families were
prototyped and measured (lane raids, lane-specific enemies, this one; `.scratch/gamebot-qa/v2/r2/proto/SELECTION.md` in the
R2 evidence); only this one met every R2 gate without breaking the 59 CI rows.
Every attempt gets a fresh sim seed (controller), so the schedule below cannot be memorised; the Daily keeps its date seed.
- TEMPO WAVES (S2-S5, `p.tempo`): a separate mulberry32 stream (seed ^ 0x5bd1e995; the body-jitter stream is untouched)
  draws wave 0 for t = 0 and the next waves at T = t0 (22 s on S2, 8 s on S3-S5), then every 12-18 s. A wave assigns the stage vector
  (S2 2.8 / 1.0 / 0.5 / 0.15, S3-S5 3.5 / 1.0 / 0.45 / 0.1) to the four lanes in a shuffled order whose demand-weighted
  mean (demand_i = m0_i / N_i) lies in 0.85-1.15 (80 tries, else the closest); never the same vector twice in a row.
  On S2 wave 0 keeps the walled lane (and boss lanes, none on S2) at >= 1.0 (`wall0`), so the dig lesson is not skipped.
  The front advance becomes `f -= vr * mult * tm_i * (f <= 6 ? 2 : 1) * dt`; tm ramps linearly from the old to the new
  value over 1 s after T. ANNOUNCE: from T - 3 s the lane clock shows the next wave (`tmShow`, used by `tbOf`, so the
  bar, tiers, siren, music pinch and every bot read the announced speed); `tmNext` = s until the change. In the 8 s
  before RAGE (tr) every multiplier fades linearly to 1 (the horde marches as one in RAGE, nothing can be waited out).
- LAST STAND (S2-S5, `p.ls`): a front at or below the line (8.0 u; S5 7.5 u) is in last stand. `rally_i` += dt while the
  cannon's lane is i and it is firing, else rally_i -= 2 dt (floor 0, cap need + 1). A lane in last stand with
  rally >= need (0.75 s; S3 0.6 s) and every wall of the lane broken (`dug`) is RALLIED: a body hitting it removes
  min(w * dmg, m) mass (dmg 1.5; S3 2.0) and pushes the front by 30 * d * push / (m0 * dmg) with push 3 (i.e. x3 shove per
  unit of weight), and the front marches at x0.3. The first 2 s of a breach bleed at 0.4 x (grace).
- ENTRY COST (S4, S5: `ls.entry` = 1): a front crossing the line costs 1 heart at once, at most once per lane per 8 s
  and (R2.1) at most once per second ACROSS lanes (`K.LS_ENTRY_GAP` = 1.0): in RAGE several fronts crossed on the same tick
  and took up to 4 of 5 hearts at once; a lane crossing inside the gap pays nothing for the crossing (it bleeds if it breaches)
  (it must be pushed back above line + 1 to re-arm). This is the close call that makes a competent player lose hearts.
- FEVER 7 -> 6 s (FEVER share stayed <= 28 % with the faster rallies), S5 RAGE 72 -> 69 s (S5 duration row), par
  S1-S5 56 / 60 / 68 / 65 / 80 s = the skilled (MID) human model's median win time (5.10 stars; `src/sim/stars.js`).
Measured (100 seeds, `npm run test:tension`; the same on 300 held-out seeds): random hopper with FEVER <= 12 % on S2 and
<= 6 % on S3-S5 with every pick; every reviewer rotation <= 6 % on S3-S5; idle / sweeps / single lane 0 %; casual
87 / 81 / 87 / 74 % on S2-S5 (was 83 / 69 / 61 / 49); slower (1.0 s, 25 %) S3 53 %, S4 48 % (was 21 / 15); competent
S4 99 % / S5 90-94 % wins with >= 1 heart lost in 81 / 73 % of runs; the QA device player 100 / 100 / 97 / 98 / 90 %.
Player-facing presentation of 5.13: see DEVIATIONS "R2 tension (M3) presentation".

---------------------------------------------------------------
## 6. How x20 / x99 / x999 stay literal inside the unit cap
- Sim cap 1,800 live blue bodies (proven peak 586 in S2, 241 in S3, 189 in S4, 164 in S1, 140 in S5). Red drawn <= 160 (proven peak 113).
- Plain gates are fully literal: x3 = 3 bodies, x6 = 6, FEVER x9 = 9 bodies. At 8 shots/s through x6 that is 48 bodies/s (about 40 live); FEVER x9 at 12/s = 108/s.
- x20: 20 small soldiers. x99: 20 helmeted bodies (weight 5, scale 1.15x). x999: ONE soldier enters and 20 golden crowned knights (weight 50, scale 2.0x, gold trail) pour out. The text on screen: "20 x 50 = 999". Body scale tiers: w1 1.0x, 2-9 1.15x, 10-49 1.4x, 50-199 1.8x, 200+ 2.3x.
- Counters are exact: "+999" counts up over 0.6 s; HORDE total ticks down; the lane number shrinks. Safety valve: if live bodies would exceed 1,800 new bursts use k=8; if frame time > 20 ms for 30 frames, particle counts halve, then the instance cap halves.
- Render: 3 InstancedMeshes (blue tiers, gold knights, red) + 1 particle instanced mesh, toon/flat materials, one blob-shadow decal, DPR cap 2.

---------------------------------------------------------------
## 7. Onboarding (first 10 s, no walls of text)

| time | event |
|---|---|
| before the first touch | tap title; cannon stands at L2 centre; audio + intro camera start. Every stage HOLDS (stage 1 since v2 r1, all stages since R2.1, every attempt): no sim ticks, no tempo clock, no auto-fire, until the player's first touch of the attempt. First launch only: the sound line 「おと: ON ♪ / マナーモードなら OFF にしてね」 shows 3 s over the top HUD row (never over the fronts or the cannon) |
| before the first touch | ghost thumb in the fort band (right half): PRESS then DRAG left-right. The line "ドラッグでねらう" sits in the fort band left of it (never on the cannon) and stays until the player's first drag EVER (`seenHints.dragDone`); later attempts show the ghost thumb only |
| tick 1 = first touch | first shot (stage 1 auto-fire window 0-1.5 s of sim time) |
| 0.27 s later | first multiplication on L2 x6; chime; no text |
| on first touch | ghost thumb fades; gate numerals brighten; the lit floor stripe and beam appear (they are always on after this) |
| about 4 s | bouncing arrow on the open x20 (L3), once |
| about 10-16 s | if the player has stayed in one lane > 10 s, an animated ghost thumb drags from the current lane to the amber lane; no text |
| every FEVER READY | ring pulse; in the fort band right under the snowman (not on its face, not on the gate plates) a hint alternates 「したに はじく!」 (down arrow) and 「ゆきだるまを タップ!」 (hand) every 1.6 s until FEVER starts. Repeats on every READY (any stage) until the player has started FEVER by flick / ring tap 3 times (`seenHints.feverSelf1..3`; an auto-fired FEVER does not count) |

Stage-specific one-time hints (icon first, 4 words max, all keyed in `seenHints`): S2 wall HP flashes with a shovel icon "ほって あけよう"; S3 the first ÷2 half flashes red; S4 the ghost outlines and a reticle-to-ghost arrow; S5 boss number shows a green regen pulse "かいふく中".

Honesty note: all lane fronts start at the RIM (a PROVEN sim fact). The first flood therefore removes red ranks and drops the number, but the visible shove is small until the fronts have advanced (about 4-8 s in). Staggering the start fronts was tried and rejected (12.4). The teaching rests on ranks vanishing, the number falling, and the lane clock turning amber by about 14 s.

---------------------------------------------------------------
## 8. Fair failure and consequences
- Telegraphs: lane-clock bar tiers (5.5 / 3.5), floor-edge outline, siren tick, a lane inside the sprint line visibly doubles its march. A single breach gives about 6 s (5 hearts x 1.2 s) to push back; pushing a breached lane back above z=2.0 stops its bleed. Four breached lanes at once end the game in 1.5 s.
- Visible consequences within 3 s: ÷2 poofs with a red "÷2!" pop; curb hits trickle x1; leaving a lane lets its front advance and its bar segment tier up.
- Front reaches the BREACH line: fort takes hits: snow chips fly, fort shake 0.06 u at 4 Hz continuous while breached, a heart pops every 1.2 s with an alarm hit, edge red pulse; stops when pushed back.
- Defeat sequence (presentation, 1.6 s): reds flood across the fort over 1.2 s (their fronts surge past z=0), fort topples with snow chunks, low-pass dip, red wash vignette, breached lane outlined; result at 1.6 s. Result shows ONE reason line ("3ばんが とっぱされた"), "あと 12%" (remaining mass % of stage total) with a bar that shrinks to what is left and 「88% たおした」, and a 64 px "もういちど" button; the HUD is hidden behind the card and a tap anywhere on the card except the stage-select button retries (R2). Retry starts with the stage pre-built (first shot within 1 s of the tap; the title is not shown again). Near miss (< 15% left): "おしい!". 
- Win: slow-mo last pop (0.35x for 0.6 s), confetti, two cheering blue soldiers hop beside the score, earned stars pop one by one with a pitch rise (each pop lights its condition line), score counts up over 1.2 s with tick sounds, "つぎへ" button (R2).
- Cannon face states: normal; fire (mouth open); worried (hearts <= 2 or any DANGER lane); hurt (heart lost, 0.4 s); cheer (win, lane cleared); sad (lose).

---------------------------------------------------------------
## 9. Why each lazy or always-same policy fails (PROVEN by bots)
Lane clock: unattended from the RIM a front takes (16.5-6)/vr + 4/(2vr) = 26.6 s at vr 0.47 (about 28-31 s at the 0.41-0.47 stage values; S3 0.41 = 30.5 s, S4 0.42 = 29.8 s) to breach, then 5 hearts drain in 1.5 s with four breached lanes. Hard ceiling for any policy that leaves a lane unattended: loss at about 28-33 s unless pushback holds it.

Every row below is the 30-seed bot result (sim README / `last-ci-output.txt`): see section 12.3 for the full table.
- IDLE: loses at 28-32 s with 96-100% of the horde left on every stage.
- CENTRE-HOLD (x=0 between L2 and L3): all bodies x1 and one lane only; loses at 30-33 s with 71-100% left.
- HOLD one lane (any of four) / best-lane-hold: damages one lane only; loses at about 29-32 s with 48-88% left.
- SINE SWEEP / WIGGLE: each lane gets about 0.22 of the fire time; it neither digs the wall nor holds the heavy lane. Loses stages 2-5 (34-48 s, 35-87% left). Holding a heavy lane needs a fire share f = vr*d/PUSH where d = clear time; every heavy lane needs > 0.22 from stage 2. Stage 1 is intentionally forgiving: sweep amplitude 4.5 wins stage 1 at 65 s for 1 star; wiggle wins 13%.
- ALWAYS-GREEDY (dig/cash first, then the heaviest lane): the other three lanes breach at 30-32 s; loses with 34-47% left (S2-S5), 23% on S1.
- ALWAYS-SAFE (strict never-dig: never fires into a walled lane if pushing would bring the front within 1 u of the wall): loses S2-S5 at 43-51 s with 44-63% left; on S1 (no wall) it wins by design.
- Digging pays: pool/wallHP ratios 4.67 (S2), 3.71 (S3), 2.64 (S4), 2.50 (S5); units delivered by t=30 s competent vs strict never-dig x1.62 / x1.65 / x1.42 / x1.82. A loose line-holder that never deliberately digs still wins S2-S5 87-100% but 3-10 s later with fewer stars: digging is a clear gain, not mandatory. S4's empirical ratio of 1.42 is under the 1.5 aim (RE-PROVE, 12.4).
- ALWAYS THE SAME ORDER: the right order depends on visible state; picks change masses; only the Daily rotates the setup. No single fixed lane wins stages 3-5.
- Mass budget: plain best-lane play plus switching covers about 55-60% of stage mass; jackpots are 6 / 23.6 / 27.5 / 24.1 / 30.9% of stage mass; FEVER <= 28%.

---------------------------------------------------------------
## 10. Decision map (every 5-8 s, the answer depends on visible state)
- S1: which lane first (L2 x6 biggest vs L3 x4 + the open x20); cash the x20 when L3's front is deepest; leave a lane when another bar goes amber; when to FEVER (before the 30 s horn or in it).
- S2: dig L3 now (3.8 s) vs keep small lanes safe; after the pool (23.6% of stage) leave L3 or finish; FEVER on L3 vs a rescue.
- S3: aim the 44 px good half; wall 240 (6 s) now vs when the clocks allow; cross lanes via a ÷2 half: lift or pay; cash the x99 pool (891 of L2's 1560) early to turn L2 into a mop-up.
- S4: lead a moving gate vs stay on a steadier lane; break wall 1 (150 HP = 3.75 s at x5, then wall 2 another 3.75 s) while fronts are above z=10; commit to the 300 HP only if no other lane has tb < 10 s.
- S5: dig L2 (8.3 s) in the first 12 s; x999 timing (best when L2 is near full so little overkill; the spill sends the rest to L3); FEVER on L3 to beat regen; L1/L4 breach management; finish before RAGE.

---------------------------------------------------------------
## 11. FEEL: events -> responses (visual / camera / audio / haptic)
Notation: sh = screen-shake amplitude in display u (decays linearly to 0 over the stated time); "hs" = hit-stop (sim ticks paused, presentation only); "slow" = sim time scale. iOS Safari has no vibration API: haptics are no-ops there; Android `navigator.vibrate` may mirror the marked events.

### 11.1 Event table

| Event | Visual / camera | Audio | Duration, easing, max shake |
|---|---|---|---|
| Shot | muzzle flash + snow puff, 40 ms recoil (cannon scales y 0.9 then back, easeOutBack), mouth opens | `shot` tick, pitch random +-3 semitones, 8 voices max | 40-80 ms, sh 0 |
| Steady stream (48 bodies/s) | gate does NOT flicker per body: glow stays on while the lane is fed, numeral "x6" stays lit, a counter ticks "+N/s" on the floor chain label; per-body punches are rate limited to 10/s | gate chime ladder at most 10/s, pentatonic step up per consecutive pass, reset after 1.2 s | continuous |
| Gate pass | 90 ms scale punch (easeOutBack), burst fan, "x4" pop, chain label flash | `gate_x2..x9` pitch ladder | 90 ms |
| ÷2 | red flash, poof, "÷2!" | `gate_div` bonk | 200 ms |
| Snow hit | chips, HP number ticks, bar shortens | `snow_hit` thud, pitch rises with damage | 60 ms |
| Wall crack 66%, 33% | mesh swap, chips | `snow_crack` | 120 ms |
| WALL BURST (Moment A) | below 25% HP gold light leaks through; at 0: hs 120 ms, slow 0.35x for 0.4 s, 40 chunks + snowflakes, 80 ms white flash, sh 0.25 u over 0.4 s, jackpot gate revealed | `snow_break` deep boom; riser release; music ducks 1 s | about 1.6 s total |
| JACKPOT SWALLOW (Moment B) | see 11.3 | arpeggio + crowd roar; x999 adds golden flash and a choir hit | about 3 s presentation |
| Red pop | white puff, ranks removed | `red_pop` tick, 12/s cap | 80 ms |
| Front pushed | dust line sweeps up, lane number flashes green, eased 0.25 s (easeOutCubic) | `front_push` whoosh | 250 ms |
| Red march | 2-step bob 3 Hz, dust puff every 2nd step | none (quiet on purpose) | continuous |
| Lane enters WARN / DANGER | bar tier change, floor edge outline, pulse | `sprint_warn` tick at A4 / E5; music tempo feel +4% via pinch crossfade | 250 ms |
| Breach / heart lost | heart pops, edge red pulse 0.4 s, lane outlined, fort shake continuous sh 0.06 u at 4 Hz while breached | `breach` alarm hit on entry; `heart_lost` low-pass dip 0.5 s | continuous |
| SURGE horn | horn glyph, edge pulse, fronts glow | `surge_horn` | 1.2 s |
| RAGE | red vignette grows with the multiplier; "いかり!" icon | horn each +0.5x step | continuous |
| FEVER ready | gold ring pulse every 0.8 s, down-arrow glyph | `fever_ready` looping chime | until used |
| FEVER start (R2 show, 0.8 s) | hs 200 ms, FOV +8 over 0.15 s; white-gold flash 0.3 s + gold edge wash gone by 0.8 s; the snowman turns gold (two golden rings, bigger glowing barrel, entry kick), ground shockwave ring + sparkle burst; every soldier is gold for the whole FEVER; speed lines, "FEVER!" in the banner band (never over the HUD) | boom + bright chord on the flash frame, rising bell run; music lifts NOW (0.2 s crossfade into the pinch track + low-pass sweep open), not on the next beat | show 0.8 s, FEVER 7.0 s |
| Giant stomp | marker for 1.5 s, drop (easeInQuad 0.25 s), shockwave ring 0.4 s, sh 0.3 u over 0.4 s | `giant_stomp` boom + cheer | 0.8 s |
| Lane cleared | slab dissolves to confetti 0.6 s; wall/gate fade | `lane_clear` resolve chord | 0.6 s |
| Boss regen (S5) | green pulse + "+" particles on the boss number | `boss_regen` soft hum, quiet | continuous while regenerating |
| Win | slow 0.35x for 0.6 s, confetti, stars pop one by one (0.35 s apart, easeOutBack) | `win_sting` 2 s fanfare; `star_pop` 1/2/3 rising pitch; `countup_tick` | 3 s |
| Lose | see 8 | `lose_sting`, low-pass dip | 1.6 s |

### 11.2 Presentation clock
Presentation time scale applies to render and presentation effects only (and to the sim's tick rate for hit-stop/slow-mo). Audio runs in real time; effects that must stay in sync (riser, boom) are scheduled by event, not by sim time.

### 11.3 Jackpot Moment B (decoupled from the sim burst)
A pool opens and empties in 0.2-1 s of sim time (S2: 28 charges at about 32 bodies/s = about 0.9 s; S5: 1 charge). The cinematic therefore does not follow sim time. Trigger: the first charge consumed (`jp.ch` first decreases). Timeline on presentation time:
- t0: slow 0.35x for 1.0 s; the jackpot gate flashes gold, its numeral grows (x20 / x99 / x999); camera FOV +10 and a pull-back of 8% over 0.5 s (additive offsets).
- t0 to t0+1.0: golden fan of bodies (knights for x999), gold trail; "+N" counter counts up 0.6 s.
- t0+0.15: the front slam: the sim push is applied instantly to the state but rendered by easing the front's drawn z over 0.6 s (easeOutCubic) with a dust line, red numbers spinning down.
- When `ch` reaches 0 (or one beat later at t0+0.4 at the earliest): "SOLD OUT" stamp, confetti; the camera returns over 0.5 s.
- x999 adds: 200 ms extra slow-mo, golden flash, choir hit, and the text "20 x 50 = 999".
- Teaser: on the stage 3 and 4 result screens a dim golden gate silhouette with "x999 ???" appears behind the star row (scripted, non-sim), so a first-session player knows the headline jackpot exists.

---------------------------------------------------------------
## 12. Bots, CI gates, proven results

### 12.1 Bot suite (Node, runs the real sim)
idle; centre-hold; hold-L1..L4; best-lane-hold; sine sweep (periods 3.2/6/9, amplitudes 5.6/4.5/3.0, auto-FEVER on); random wiggle; always-greedy; always-safe (strict never-dig); competent EDF (hysteresis 22/26/30/34 variants and a no-deliberate-dig "line-holder"); noisy-competent (0.25 u aim noise, 0.3-0.7 s reaction, 25% lapses); lookahead search. Each lazy bot also re-run with each of the 3 shipped picks (Rapid, Thick, Frost; v2 r1 - the cut Slow Horde / Sharp / Lucky and Rapid+Slow are no longer gated). INFO blocks (no gate): lookahead, thumb model (`thumb-bot.js`), and since v2 r1 the casual human model per stage x {none, Rapid, Thick, Frost} (`human.js`, 100 seeds, `--casual N`). Run: `npm run test:bots` (`node src/sim/ci.js --seeds 30 --lookahead 30`, about 15 s).

### 12.2 CI gates (all 59 pass on the shipped numbers)
1. Idle loses < 35 s with >= 95% left. 2. Centre-hold, hold-lane, sweep, wiggle, greedy, strict never-dig: win <= 5% on S2-S5 and leave >= 25%. 3. Sweep + auto-FEVER loses S2-S5. 4. Competent wins >= 70% on S1-S3 and >= 45% on S4-S5 across 4 hysteresis variants x 12 seeds; noisy-competent >= 45% on S1-S3. 5. FEVER share <= 28%. 6. Pool <= 34% of the stage and <= 60% of its lane. 7. Dig route: pool/wallHP >= 1.5 (analytic) and units delivered at 30 s. Plus unit caps (blue <= 1800, red drawn <= 160), durations (competent mean win time 0.8-1.3x par, every loss ends <= 90 s), determinism (same seed + same input = same hash), decision depth (competent beats greedy and safe on S2-S5; no fixed lane wins S3-S5), picks (lazy bots still <= 5% with any pick).
R2 tension gates (`npm run test:tension`, `src/sim/tension.js`, part of `npm test`, 146 gated cells x 100 seeds, about 4 s on 12 threads): G1 random lane hopping (new lane every 0.5-2 s, FEVER flicked at READY; instant aim and a 10 u/s thumb; no pick and each shipped pick) <= 40 % on S2 and <= 10 % on S3-S5; G2 every rotation of the R1 review (1-2-3-4 at 2-5 s per lane in three input models, ping-pong, hub L2, hub L3) <= 15 % on S3-S5; G3 idle, sweeps, single-lane and centre holds <= 5 % on S2-S5; G4 casual human >= 80 / 65 / 60 / 45 % on S2-S5; G5 slower human (1.0 s, 25 % wrong lanes) >= 45 % on S3 and S4; G6 competent hy30 wins >= 90 % on S4 and S5 and loses >= 1 whole heart in >= 50 % of those runs. Info rows: picks, the skilled (MID) model, the QA device player, closed-loop one-liners, untuned rotations (overfit check). `--offset N` re-measures on unseen seeds.

### 12.3 BOT ACCEPTANCE TABLE (30 seeds, final tuned numbers; W = win rate, L = loss with mean end time and mean % of stage mass left)

| bot | S1 | S2 | S3 | S4 | S5 | verdict |
|---|---|---|---|---|---|---|
| idle | L 31.7 s, 96% | L 28 s, 100% | L 28 s, 100% | L 28 s, 100% | L 31 s, 100% | PASS (rule 1) |
| centre-hold | L 33 s, 71% | L 30 s, 87% | L 30 s, 94% | L 30 s, 91% | L 32 s, 100% | PASS |
| best-lane-hold | L 32 s, 65% | L 29 s, 49% | L 29 s, 52% | L 29 s, 52% | L 31 s, 48% | PASS |
| hold L1..L4 | L 65-79% left | L 49-85% | L 52-83% | L 52-85% | L 48-88% | PASS |
| sweep P3.2 / P6 / P9 (amp 5.6, auto-FEVER) | W 33% / 0% / 0% (1 star) | L 35 s, 59-63% | L 34 s, 86-87% | L 34 s, 78-81% | L 37 s, 76-77% | PASS (S2-S5) |
| sweep P6, amp 4.5 | W 100%, 65 s, 1 star | L 39 s, 55% | L 34 s, 79% | L 34 s, 79% | L 38 s, 80% | PASS (S1 forgiving by design) |
| wiggle | W 13% (1 star) | L 48 s, 35% | L 34 s, 86% | L 35 s, 79% | L 42 s, 80% | PASS |
| always-greedy | L 38 s, 23% | L 30 s, 34% | L 30 s, 38% | L 30 s, 47% | L 32 s, 44% | PASS |
| always-safe (strict never-dig) | W 100%, 51 s, 3 stars (no wall in S1) | L 43 s, 50% | L 50 s, 44% | L 46 s, 44% | L 51 s, 63% | PASS |
| competent hy30 | W 100%, 51 s, 3 stars | W 100%, 57 s, 3 stars | W 100%, 60 s, 3 stars | W 87%, 63 s, 2.6 stars | W 100%, 78 s, 3 stars | PASS |
| competent hy22/26/30/34 x 12 seeds | 100%, 51-53 s | 100%, 55-57 s | 100%, 60-64 s | 87-100%, 63 s | 100%, 77-78 s | PASS |
| competent line-holder (no deliberate dig) | W 100%, 51 s | W 100%, 55 s | W 87%, 68 s | W 87%, 69 s | W 100%, 76 s | info |
| noisy-competent | W 100%, 54 s, 1.1 stars | W 100%, 57 s, 2.7 stars | W 87%, 63 s, 1.9 stars | W 90%, 65 s, 2.7 stars | W 83%, 79 s, 2.0 stars | PASS (rule 4) |
| lookahead search | W 100%, 51 s | W 100%, 52 s | W 97%, 60 s | W 60%, 67 s | W 100%, 72 s | info (not an upper bound) |

v2 r1 (S3 vr 0.41 / tr 70, S4 vr 0.42; the table above is the v4 baseline): rows that moved: idle S3 L 32.0 s, S4 L 31.3 s (still < 35 s, 100% left); wiggle S3/S4 L 39 s, 84% / 79%; always-safe S3 L 50 s, 45%, S4 L 48 s, 42%; competent hy30 S3 W 100% 63 s, S4 W 100% 63 s 3 stars (was 87%); hysteresis variants S3 61-63 s, S4 63-64 s, all 100%; noisy-competent S3 W 100% 64 s, S4 W 100% 64 s; slowest loss S3 79.4 s, S4 78.9 s; lookahead S3 83%, S4 77%; thumb model thumb12 S3 100% (was 50%), S4 100% (was 77%). Every lazy row is still 0% wins with >= 25% left; 59/59 checks pass. Full output: `npm run test:bots` (`.scratch/gate-rush-bot-ci.txt`).

Peak entities (max over all bots and seeds): live blue 586 (S2) / 241 (S3) / 189 (S4) / 164 (S1) / 140 (S5), cap 1800; red drawn 113 (S1) / 84 / 83 / 82 / 76, cap 160. FEVER share (competent) 16-27%, cap 28%. Slowest loss 83.7 s (S4), slowest win 93.9 s (noisy, S5).

Extra measurements taken for this GDD (6 seeds, units delivered by t=30 s, competent hy30 / sweep P6 / wiggle / best-lane-hold / always-safe / greedy): S2 1618 / 640 / 955 / 1214 / 998 / 1559; S3 2082 / 365 / 401 / 1560 / 1261 / 2002; S4 1949 / 527 / 551 / 1579 / 1369 / 1752; S5 2135 / 793 / 762 / 1940 / 1171 / 1947. Competent vs sweep/wiggle is 2.0-5.7x (checklist 10 met against lazy play; against strict never-dig it is only 1.4-1.8x).
Comeback test (competent hysteresis 26 that does nothing for the first N seconds, 12 seeds): after 5 s idle S1 100%, S2 100%, S3 83%, S4 42%, S5 100% wins; after 8 s idle S1 100%, S2 100%, S3 92%, S4 83%, S5 100%. All >= 40% (checklist 19 met; S4 at 42% is the margin).

### 12.4 Rows that are not clean: RE-PROVE list
1. **Steering and assist are not in the sim.** All bots are full-information with instant retargeting. A thumb-travel and lane-assist model (finger travel 1.25x, 60 ms smoothing, 22 u/s) must be added to a bot and the noisy-competent rows rerun. Stage 4 in particular: assist is OFF and the gate half-width is 0.7 u (+-0.45 u after body jitter, about +-15 finger px at 375 wide). The sim shows a centre-aiming bot loses 0/16 and a leading bot wins 16/16, but no human has played it. If humans cannot track it, widen the half-width (a re-run is mandatory) rather than turning assist on.
2. **S4 empirical dig ratio = 1.42 (< 1.5 aim)** for units delivered at 30 s; the analytic pool/wallHP gate (2.64) passes. Accept or re-tune with `sweep.js`.
3. **Par vs RAGE overlap.** RAGE starts at 62 / 64 / 66 / 70 / 72 s against par 52 / 58 / 64 / 68 / 84 s. S5 competent wins at 77-78 s are inside RAGE (mult about 2.4). Tried: moving tr to par+14 on all stages: failed 5 CI rows (lazy always-safe wins S2, S4 hy34 0%, S5 duration 100.5 s, picks S2 and S5). Tried: moving only S1's tr to 64-75 s: fails the "every loss <= 90 s" duration row (a lazy sweep stalls to 90.2 s) while everything else passes. Not adopted. A first-timer on S4/S5 will often meet RAGE; the presentation (11.1) warns them. Any change needs a full CI re-run.
4. **Staggered starting fronts and per-lane vr** (so the first flood visibly shoves and lane clocks differ). Tried with the real sim: per-lane vr factors [0.88, 1.0, 1.12, 1.0] with fronts [14.0, 15.5, 13.0, 15.0] failed 4 rows; stagger alone ([15.5, 14.5, 15.0, 16.0]) passed 58/59 but flipped S4 hy30/34 to 25% (the "finish the lane" variants); three smaller staggers each failed 1-3 rows. The balance sits on a cliff (the sim README already notes +10% mass on S4 flips results). Not adopted; RE-PROVE if wanted with `sweep.js` per stage.
5. **Competent wins at or near 100%**; difficulty grading comes only from the noisy bot (83-100%). First-attempt win rate for humans is unmeasured (checklist 9): the noisy proxy is 100/100/87/90/83% for S1..S5, average 92%, not under 90% on S1, S2. Ship, then measure with real players.
6. Never-dig + Slow Horde leaves only 9.7% (S2) and 16.8% (S3): lazy bots still lose, but narrowly; Slow Horde is cut from the shipped picks.
7. Lookahead is a rollout over the same heuristic, not a true upper bound (60% on S4).
8. Hysteresis 30 and 34 collapse to "finish the lane" (a front at RIM has tb 26-28). They are not distinct policies.
9. Endless mode and lane permutation are cut because they would need a full re-run.

---------------------------------------------------------------
## 13. LOOK: art bible (no more "capsules on a grey floor")

### 13.1 Style rules (all stages)
- Low-poly toy diorama, chunky and soft. Flat/toon shading with 3 tones + a rim light (white, strength 0.35, from the back-left) and a soft round blob shadow (alpha 0.35, radius 0.6x body width) under every unit.
- Every character and gate has a thick inverted-hull outline: 0.06 u display, colour #14234B (dark blue). Red units' outline #4A0F14.
- Palette rule, one colour per meaning everywhere: blue = mine (#2F7DFF body, #8FC1FF highlight, #1B3E9E shade); red = horde (#E5352B body, #FF8A7A highlight, #8E1A22 shade); gold arch under white snow = jackpot (#FFC93C, #FFF1B0); purple-black spiked = trap/÷ (#3B1A55 with #7A3BC2 glow); green-gold = hot multiplier (#9BE564 to #FFD84A). Red is never used on traps; purple never on soldiers.
- Soldiers (C8: blue faces are tipped up ~48 deg and the knit cap is worn pushed back so the two eyes read from the 64 deg camera; helmet = back half dome; red faces get bolder horns/brows/fangs): blue 0.85 x 1.1 u body + 0.8 u head, two big white eye dots (0.18 u, pupils #14234B), tiny scarf (#FFFFFF with a #FF5A5A stripe on blue units only), round mitten hands. Red: same silhouette, smaller head (0.7 u), tiny horns (#FFE0A0), angry slanted brows, small fangs. Digit-tier bodies (w >= 5) wear a helmet; w >= 50 golden armour and crown, gold emissive #FFC93C.
- Animation: all soldiers have a 2-frame vertex bob via an instance attribute (bob = sin(time*14 + id) * 0.06 u vertical and a 4 deg tilt); squash on landing at gate exits (scale y 0.8 for 70 ms, easeOutBack); red marches with a 3 Hz alternate-leg bob and a small dust puff. Blue bodies leave the muzzle with scale 0 -> 1 over 80 ms.
- Cannon = a snowman-fort hero: a round snow body 1.6 u wide with a stone brick base, a bright red scarf (#E5352B) that flaps (vertex wave 2 Hz, faster when firing), a big dark-blue barrel (0.5 u wide) on its head like a hat, big eyes that blink every 3-5 s, a mouth that opens on each shot, a tiny hat from the hat collection (5.11). Face states in section 8. It sits on a snow mound with a glowing blue ring when FEVER is READY (gold when active).
- Gate model, 3 parts (C8 build: stone feet, posts with big snow caps, a semicircular arch + lintel with a snow crown, stone-tinted so it reads against the white floor; the glow quad is a rounded threshold mat with up-field chevrons): two chunky posts (#E9F3FF snow-capped, outline), an arch beam with a big numeral plate (rounded rectangle 2.0 x 0.8 u, #14234B plate, numeral in white 0.55 u tall, hot gates in #9BE564 -> #FFD84A gradient), and a glow quad on the floor (additive, alpha 0.4, lane colour). ÷ halves: purple-black board with spikes and a purple "÷2". Moving gates: same model on a visible rail (#8FA3C8) with two end blocks. Jackpot gate: gold arch #FFC93C under a white snow cap, numeral plate gold, charge pips in a row above (pip = lit gold coin).
- Snow wall: a lumpy white block (#F4FAFF, shade #BBD2EE) with an HP number on a dark pill and a bar; crack mesh swaps at 66% and 33%; gold glow (#FFC93C) leaking through below 15%.
- Particles: white snow puffs, blue spark fan at gates, gold sparkles for jackpots/FEVER, green "+" for regen, red confetti and white confetti on lane clear, snowflakes drifting at 6 per second. All instanced, <= 600 live.
- Floor: lane tiles with a subtle checker (two tones per stage, alpha 0.15) and a 0.4 u snow curb on both sides. The active lane gets a lit stripe (white, alpha 0.25) and the beam from the muzzle to its gate.
- Lighting: one directional (warm, per-stage colour) + one hemisphere ambient + the rim light. No shadow maps (blob decals only).

### 13.2 Per-stage palette and environment (12 colours each)

| | S1 Meadow | S2 Pine Forest | S3 Ice Cave | S4 Aurora Night | S5 Red Fortress |
|---|---|---|---|---|---|
| sky top | #8FD3FF | #FF9A5C | #0F2A44 | #0B1033 | #2B0B0B |
| sky bottom | #E8F7FF | #FFD7A8 | #1B5E7A | #243B7A | #7A1E10 |
| floor A | #F3FAFF | #E8EEF8 | #D6F2F5 | #CFE0FF | #D9C7C0 |
| floor B | #D8EBC8 | #CFD9E8 | #B5E3EA | #B3C8F0 | #BFA9A3 |
| curb | #FFFFFF | #F5F8FF | #E8FFFF | #EAF1FF | #F2E4DE |
| accent / lights | #FFE066 | #FF8A2B | #3EE6D8 | #5CFFB0 | #FF5A1F |
| fog | #E8F7FF | #FFC9A0 | #1B5E7A | #243B7A | #7A1E10 |
| blue units (all) | #2F7DFF | same | same | same | same |
| red units | #E5352B | same | same | same | #FF3B2B (slightly hotter) |
| gate frame | #E9F3FF | #E9F3FF | #D6F8FF | #D8E6FF | #F0DCD2 |
| wall | #F4FAFF | #F4FAFF | #E6FBFF | #EAF2FF | #F0E6E0 |
| directional | #FFF6E0 | #FFB070 | #9FE8FF | #A0C0FF | #FF8A50 |

Environment (above the rim and beside the arena; the arena fills the width so scenery lives in the sky band and the fort band): S1 green hills and round cotton clouds with a few sheep-like snow lumps on the horizon; S2 layered pine silhouettes with warm lantern dots (flicker 1 Hz) and falling needles; S3 teal crystal columns glowing at the top edge, ice floor reflections (a stretched gradient), drips; S4 aurora bands (two additive ribbon meshes, scrolling 0.02 u/s, #5CFFB0 and #7A8CFF), stars, rail glints; S5 lava glow gradient behind a jagged red fortress wall, embers rising (red/orange sparks 8 per second), the boss lane has a dark crest and horned banner. C8: only ~40 % of the backdrop card clears the horde, so stages 2-5 lower the card and paint their character in its middle rows (S4 aurora curtains + snowy peaks, S5 red towers with lit windows). The fort band carries per-stage props and a courtyard wash (S1 daisy pots + sheep, S2 lantern posts + warm spill, S3 crystals + ice sheen, S4 star lamps + aurora wash, S5 braziers + merlon spikes + lava underglow); the old courtyard snowflake emblem (half behind the Safari toolbar) is removed. The bottom ~16-25% of every stage is the fort wall (snow bricks) with four lane flags (blue pennants; flags tint with the lane clock tier) - decoration only, no information, the thumb parking band.
Lane-clock bar styling: rounded 4-segment bar in the stage's fog colour at alpha 0.55 with a dark outline.

### 13.3 Reference mock-up (build the title and stage-1 play frames first)
Before coding the full renderer, produce a static 375x549 frame (PNG in `design/`; since U1 kept outside git, made by `dev/ref-frame.shoot.mjs`) of stage 1 at t=14 s using this bible and attach it to the repo. It must show: HUD row, lane-clock bar with one amber segment, four lanes with red slabs and numbers, gates with numerals, cannon with scarf and face, lit lane stripe and beam, fort band. This is the art contract; the engineer matches it.

### 13.4 ASCII layout, 375x549 minimum page (px from top; % in brackets)

```
  x: 0                                           375
y=0   +----------------------------------------------+ safe top
      | [♥♥♥♥♥]     [ HORDE 2,000 ]    [🔊][≡]       |  HUD row 0-11% (0-60)
y=60  +----------------------------------------------+
      | 1 ━━⌄  2 ━━⌄⌄  3 ━━⌄  4 ━━💀  slim lane clock |  11-17% (60-93) bar, marker ▲
y=93  +----------------------------------------------+
      |  .   .   .   .   .   .   .   .   . (sky/fog) |  93-126 sky band, scenery
y=129 |  ====== RIM z=16.5 (23%) : red slabs, 4 wide ==|  red numbers on pills
      |  [ 700 ]  [ 460 ]   [ 420 ]   [ 420 ]        |
      |   red     red       red       red            |  fronts march down
y=237 |  - - jackpot gold arch z=9.0 (43%) ----------- |
y=258 |  [wall z=7.6 (47%)]  HP 120  ###---            |
y=284 |  - - - - SPRINT z=6 (52%) - - - - - - - - - - -|
y=300 |   chain label "x4"  aim reticle text (above gate)|  readouts above the gate row
y=320 |  [x3 ]    [x6 ]     [x4 ]     [x3 ]          |  gate row z=3.8 (58%)
y=350 |  ///// BREACH z=2.0 (64%) fort chips here //// |
y=385 |             (  cannon  ) 70%                 |  cannon row z=0, muzzle z=1.2
y=418 +----------------------------------------------+
      | fort wall + 4 lane flags (decoration)        |  bottom 25%: thumb parking band
y=549 |    (ghost thumb at 88% = y 483)               |  buttons never below y=439 (80%)
```
All row y values are from the solver table above. Row y positions scale with the viewport; the percentages are the contract.

### 13.5 Screens (layout rules for the 375x549 minimum)
General: every screen uses safe-area insets; touch targets >= 48x48 (primary >= 56 px high), all buttons fully above y = 80% of the page height, min text 16 px (Japanese), titles >= 28 px; max one short sentence of text per element.
- Title: key art fills the page; centre-bottom (y 60-70%) a pulsing "タップ ではじめる" and a sound line (see 14.5); whole screen is the tap target; best stars/hat row at y 78%; Daily streak chip top-left. While audio starts: no loading needed (procedural); the button is disabled for 150 ms to avoid double-tap.
- Play: HUD (3.5); no other chrome.
- Pause (menu button, 48x48): dimmed play field; three buttons stacked, each 56 px high, 12 px gap, centred between y 35% and 70%: つづける / やりなおす / ステージえらび; a sound toggle row with the same speaker icon and label "おと ON/OFF". Sim is paused; audio ducked to 30%.
- Win: stars row (3 stars 56 px each) at y 25-35%; score count-up at 40%; one line (best time/newly unlocked hat) at 48%; Snowpack choice: three cards 100x120 px each in a row at y 52-72% (only when a next stage exists); "つぎへ" 64 px button at y 74-79%.
- Lose: red-washed field with the breached lane outlined; one reason line at 30%; "あと 12%" at 40%; 64 px "もういちど" at 62-69%; "ステージえらび" 48 px text button below at 74%.
- Stage select: five cards stacked vertically if height >= 600, else a 2-column grid (each card >= 160x96 px): thumbnail in the stage palette, name, stars (0-3), best time; locked = padlock and dim. Daily card top, full width, 72 px high. All reachable without scrolling at 375x549 via the 2-column grid; a vertical scroll is allowed only on stage select.

---------------------------------------------------------------
## 14. AUDIO (generated in code; no audio files)

### 14.1 Why procedural
v3 planned two authored AAC loops with hand-measured encoder delay and a decode step. That is the exact asset-dependent failure that burned the project before. Everything is now synthesised with the Web Audio API from note arrays by a lookahead scheduler: no downloads, no decode wait, no loop-point error, tracks are sample-aligned by construction, crossfades land on beats. Audio start is therefore synchronous with the title tap.

### 14.2 Scheduler
`AudioContext` (latencyHint 'interactive'). A 25 ms timer schedules every 16th-note step that falls within the next 100 ms (`ctx.currentTime` based). 128 BPM: beat 0.46875 s, 16th 0.1171875 s, bar 1.875 s, loop 16 bars = 30 s. Both tracks are scheduled in lockstep (identical step clock); the inactive track's bus gain is 0, so a crossfade is only a gain move (equal-power cos/sin ramp over 0.5 s starting on the next beat boundary). Master chain: track buses + sfx bus -> compressor (threshold -20 dB, knee 24, ratio 6, attack 3 ms, release 250 ms) -> makeup gain 0.9 -> destination. A duck bus drops the music bus by 6 dB for 1 s on stings (wall burst, jackpot, win). SFX polyphony cap 8 voices (drop oldest). Hidden page: scheduler stops; on return it resumes at the next bar line.

### 14.3 Two tracks, same key and chords
Key C major. Chords (one per bar, repeated every 4 bars for 16 bars): C | Am | F | G. Roots (MIDI): C2 36, A1 33, F1 29, G1 31. Triads for pads: C (60 64 67), Am (57 60 64), F (53 57 60), G (55 59 62).

Track 1 "ゆきのマーチ" (normal): bright march.
- Bass: triangle, one note per bar quarter pattern on steps 0, 4, 8, 12 = root, root, root+12, root (gain 0.5, decay 0.25 s).
- Drums: kick on steps 0 and 8 (sine 150 -> 45 Hz exp over 0.12 s, gain 0.8); light snare on steps 4 and 12 (bandpass noise 1.8 kHz 0.12 s + triangle 190 Hz, gain 0.3).
- Bell pad: sine + 2x partial arpeggio of the chord triad on every 8th (steps 0,2,4,...): gain 0.12, decay 0.35 s.
- Lead (pluck, triangle + square at -12 dB, attack 5 ms, decay 0.22 s, gain 0.2), enters at bar 2 (after about 4 s) so the first seconds are lighter. 4-bar phrase on 8th steps (steps 0,2,...,14), MIDI (dot = rest): bar C: 76 . 79 . 76 79 84 . ; bar Am: 84 . 83 . 81 . 76 . ; bar F: 81 . 84 . 81 77 81 . ; bar G: 79 . 83 . 86 . 83 79. Repeat for the whole loop; bar 15 plays an up-octave fill.
Track 2 "あかい きょうふ / フィーバー" (pinch + fever): same chords and tempo, driving.
- Bass: sawtooth through lowpass 600 Hz, 8th notes on the root (steps 0,2,4,...), gain 0.55.
- Drums: kick on every beat (0,4,8,12) gain 0.9; snare on steps 4 and 12 at 0.5; closed hat on every 16th (noise highpass 7 kHz, 0.04 s, gain 0.12 with accents 0.2 on off-beats).
- Lead: sawtooth lowpass 2.4 kHz, gain 0.18, the same phrase played as doubled 16ths (each note repeated), transposed +12 semitones in bars 12-15 (rising).
- Fever choir: two detuned triangle voices on the chord's top note + octave under a 900 Hz lowpass, gain 0.14, only audible when FEVER is active (gain follows `fever.active`, 0.3 s ramp).
- Crossfade to Track 2 when FEVER is active, OR hearts <= 2, OR any lane has tb < 6 s; back to Track 1 only after the condition has been false for 3 s (hysteresis). Win/lose: Track 1/2 fade out over 0.4 s then the stinger.

### 14.4 SFX (all synthesised; peak targets are per-voice peak gains before the SFX bus; the bus is set so a typical SFX peaks at -10 to -12 dBFS)

| event | recipe | dur |
|---|---|---|
| ui_tap | sine 880 Hz, 40 ms, exp decay | 0.05 s |
| game_start | 3-note arpeggio C5 E5 G5 sine+triangle, 0.5 s jingle (first tap proves sound works) | 0.5 s |
| shot x3 | triangle 520/600/680 Hz pitch-randomised, 30 ms click + noise burst | 0.04 s |
| gate_x2..x9 | pentatonic ladder: note = C5 pentatonic [C D E G A] step index = min(N, 9) mapped up an octave per 5; sine+triangle, 120 ms; consecutive passes inside 1.2 s step up one scale degree | 0.12 s |
| gate_div | square 220 -> 110 Hz glide, 150 ms | 0.15 s |
| jackpot_x20 / x99 / x999 | rising arpeggio 5/7/9 notes (C major) + noise sparkle; x999 adds a 3-voice choir chord and a sub boom | 1.0 / 1.4 / 2.0 s |
| snow_hit | noise lowpass 600 Hz thud + sine 120 Hz, pitch rises 4 semitones over the wall's HP | 0.1 s |
| snow_crack | highpass noise crackle 80 ms | 0.1 s |
| snow_break | sine 70 Hz boom 0.5 s + noise 0.4 s + riser release | 0.6 s |
| red_pop | triangle 900 -> 600 Hz, 30 ms (12/s cap) | 0.03 s |
| front_push | noise bandpass sweep 400 -> 1600 Hz, 200 ms | 0.2 s |
| sprint_warn | lane flag tick: sine A4 (WARN) / E5 (DANGER), 50 ms; siren: two-tone 600/800 Hz every 0.5 s while any lane is DANGER | 0.05 s |
| breach | square 110 Hz thump + alarm 2 beeps | 0.4 s |
| heart_lost | low-pass dip on the music bus (cutoff 6 kHz -> 400 Hz -> 6 kHz over 0.5 s) + sine 200 -> 80 Hz | 0.5 s |
| surge_horn | sawtooth 110 Hz + 165 Hz, 1.2 s, envelope swell | 1.2 s |
| fever_ready | loop: sine 1320 Hz bell every 0.8 s, soft | loop |
| fever_start | stinger: chord C-E-G-C, noise whoosh up, on the next beat | 0.6 s |
| fever_loop | choir gain (14.3) | loop |
| giant_stomp | sine 55 Hz boom 0.6 s + noise burst + crowd cheer (bandpass noise swell 1 s) | 1.0 s |
| boss_roar | sawtooth 70 Hz with vibrato, 1.0 s, lowpass 500 Hz | 1.0 s |
| boss_regen | sine 330 Hz soft hum, 0.3 s every 1 s while regenerating, gain 0.06 | 0.3 s |
| lane_clear | resolve chord G-C-E, 0.4 s | 0.4 s |
| win_sting / lose_sting | fanfare: C-E-G-C-E-G rising in 2 s / minor descending 3 notes + low-pass dip | 2.0 / 1.2 s |
| star_pop 1/2/3 | bell at C5 / E5 / G5 | 0.3 s |
| upgrade_pick | pluck chord + tick | 0.3 s |
| countup_tick | triangle 1200 Hz, 15 ms, rate-limited to 20/s | 0.015 s |

### 14.5 iPhone silent switch, unlock and visible state (blocker fixes)
- Silent switch cannot be detected by any API: `AudioContext.state` stays `running`. So the design never relies on detection. It relies on (a) preventing the mute where possible and (b) always telling the player.
- (a) On the title tap handler (use `pointerup`/`click`, not `touchstart`): call `ctx.resume()`, `navigator.audioSession.type = 'playback'` (Safari 16.4+, in try/catch), and start a hidden `<audio>` element playing a silent 1 s WAV (generated at runtime into a Blob URL) with `loop = true`, `playsinline`; this routes Web Audio as media audio so the ringer switch no longer mutes it on iOS. Play the 0.5 s `game_start` jingle immediately.
- (b) A visible speaker button (48x48) sits permanently next to the menu button on every screen except pause (where it is also in the menu); tap toggles mute; icon states: speaker with waves = ON, speaker with a slash = MUTED, speaker with "?" ring (pulsing) = context not running. Mute persists in `grs3.mute`. Because the silent switch cannot be read, on the very first launch always show for 3 s: "おと: ON ♪ / マナーモードなら OFF にしてね" with the speaker icon. If after the tap `ctx.state !== 'running'`, show the toast "タップで おとを ON" and keep the "?" icon until the next tap succeeds.
- `visibilitychange` -> suspend; on return show "tap to resume" which also resumes the context and the silent `<audio>`. Tab hidden mid-FEVER: the sim is paused, the scheduler stops.
- Loudness: music about -16 LUFS integrated (music bus gain tuned so a 60 s offline render of Track 1 measures -17..-15 LUFS; assert in CI using OfflineAudioContext and ITU-R BS.1770 weighting in a small test utility), SFX peaks -10 to -12 dBFS, master compressor + limiter, ducking 1 s on stings, polyphony cap 8.
- Manual RELEASE GATE (not optional): on a real iPhone (SE-class and one Pro), ringer switch ON and OFF, Safari tab and home-screen app: screen-record with audio; pass = music and SFX audible with the ringer on, silent switch OFF audio plays after the `<audio>` unlock (or the first-launch line is shown and the speaker icon is visible), no clicks on crossfade. Archive the recordings under `qa/audio/`.

---------------------------------------------------------------
## 15. Build notes (one session; reserve 30% of the time for on-device QA)
Order: copy `sim.js`/`stages.js`; port `bots.js`/`ci.js` into the repo's test script and make CI fail on any red row -> camera solver + fixture test -> renderer (3 instanced meshes, lane slabs, gates, walls) -> input + HUD (lane-clock bar before anything pretty) -> audio scheduler and the two tracks -> juice table -> stage looks -> screens -> Daily -> PWA (manifest + network-first HTML + hashed assets; no update toast; `skipWaiting` + `clients.claim`).
Cut order if time runs out (earliest first): Daily and hats -> stage-specific environment extras -> boss presentation extras -> win/lose sequence polish. NEVER cut: sim + bots + CI, camera solver, aim ray/beam, lane-clock bar, wall burst + jackpot sequence, both BGM tracks, audio unlock + speaker button, the device gate.

Device release gate (checklist 1, 2, 4, 14; named artefacts):
1. Boot in the iOS Simulator Safari (ios-sim-web-qa skill) and on a real iPhone. Screenshots at 375x549 and 375x667 with the toolbar expanded and collapsed, and at 402x714; read `window.__dbg` projected coordinates; assert cannon, rim and lane numbers on screen; save to `qa/screens/`.
2. Thumb-occlusion overlay screenshot (70 px circle at 88% height) shows no information hidden.
3. Frame-time trace at peak load (stage 2 competent bot replay, FEVER active) with 4x CPU throttle: >= 55 fps sustained on an SE-class device or a 20 ms frame budget met with the safety valve; save the trace to `qa/perf/`.
4. Real iPhone audio check (14.5).

---------------------------------------------------------------
## 16. The 24-item acceptance checklist mapped to this design

Note: item numbers 1, 2, 3, 4, 6, 9, 10, 11, 14, 15, 19, 20, 21, 23 and 24 are confirmed by the red-team review's references. The other rows are my best reading of the owner's list; reconcile the wording with the owner's original checklist before sign-off.

| # | Item | How this design meets it | Status |
|---|---|---|---|
| 1 | Nothing cut off at 375x549 and 375x667 | per-viewport camera solver and fixture table (3.2); render test asserting projected coordinates | by design; device gate |
| 2 | Safe on all viewports and toolbar states | visualViewport + safe-area, column cap 480, resize/orientation/visualViewport listeners | device gate |
| 3 | Cannon never under the thumb | thumb parking band, lane-clock bar at top, readouts above the gate row, occlusion test (3.4) | by design; test |
| 4 | Real audio on iPhone, visible sound state, mute | procedural audio, `<audio>` + audioSession unlock, permanent speaker button, first-launch line (14.5) | MANUAL RELEASE GATE |
| 5 | One-thumb controls | 3.3 | pass |
| 6 | First-timer can win stage 1 | forgiving S1, sweep 4.5 wins 100% at 1 star; RAGE at 62 s vs competent 51 s (RAGE overlap risk 12.4-3) | partly: disclosed risk |
| 7 | First shot and first multiplication under 1 s | tick 1 shot, 0.27 s gate (2, 7) | pass |
| 8 | Fair, telegraphed failure | 8 and lane-clock tiers | pass |
| 9 | First-attempt win rate under 90% | noisy proxy 100/100/87/90/83% (12.4-5); human data unmeasured | RE-PROVE with players |
| 10 | Best vs worst force at least 2x | competent vs sweep/wiggle 2.0-5.7x (12.3); vs never-dig 1.4-1.8x | partly met |
| 11 | Readable from 2 s | one-colour-per-meaning, numerals >= 20 px, screenshot test at t=2 s for numerals and bar | by design; test |
| 12 | Meaningful decisions every 5-8 s | section 10; competent beats greedy/safe on S2-S5 | pass |
| 13 | Satisfying payoff | 11.3, wall burst, stars | pass |
| 14 | 55 fps on an SE-class device | 3 instanced meshes, DPR cap 2, safety valve (6), trace in the device gate | device gate |
| 15 | Blue/red clearly separated, gold distinct | colour rules (13.1); screenshot hue test: mean hue distance between blue units, red units, gold knights > 40 degrees in the 375x549 frames | by design; test |
| 16 | Two music tracks | 14.3 | pass |
| 17 | Music reacts to state | crossfade on FEVER / hearts <= 2 / tb < 6 s | pass |
| 18 | Progress saves | `grs3` (5.10) | pass |
| 19 | Comeback after a poor start | measured >= 42% on all stages (12.3) | pass |
| 20 | HUD at most 5 items | 3.5 | pass |
| 21 | Five visually distinct stages | per-stage palette and environment (13.2) | by design; screenshot compare |
| 22 | Fast retry | stage pre-built, first shot in under 1 s | pass |
| 23 | Daily or endless mode | Daily (5.12); Endless cut | pass (Daily) |
| 24 | iOS hardening | 3.3 page hardening list (gesturestart, callout, selection, edge guard) | by design; device gate |

---------------------------------------------------------------
## 17. Open risks (honest list)
1. S4 moving gate tracking has no human data and no assist (12.4-1). 2. RAGE overlaps par on S4/S5 (12.4-3). 3. First flood shove is small because fronts start at the RIM (7, 12.4-4). 4. Every stage was balanced on a knife edge; any sim number change needs a full 59-check re-run. 5. Cannon at 69-74% height means a thumb that lands on the cannon hides it; mitigated, not eliminated. 6. Procedural music must still sound good: allow a session for tuning the mix by ear on a phone. 7. The per-viewport solver relies on ZK = 0.7 depth compression; if the art team dislikes the look, ZK can rise only by re-solving and re-running the camera fixture test (the sim is unaffected).
