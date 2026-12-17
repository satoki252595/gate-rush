# v2 deviations from GDD v4 (and why)

The balance contract (`src/sim/sim.js`, `src/sim/stages.js`) started as a byte-identical copy of the proven reference sim.
v2 r1 changed it on purpose (balance QA: the casual wall on S3/S4 and Snowpack picks that made the player weaker); every
change is listed under "Balance changes (v2 r1)" below. The bot CI (`npm run test:bots`) is 59/59 green on the new numbers.
R2 changed it again (tension: reading the board must beat fixed and random patterns); see "Balance changes (R2)". Since R2
`npm test` also runs the tension gates (`npm run test:tension`, GDD 12.2).

## R2.2 follow-ups (re-check of R2.1)
| Where | Before | R2.2 | Why |
|---|---|---|---|
| fort-band hints (`controller.ts`, `hud.ts`) | start line, dig bubble, silent-sound line and ghost hand placed independently | one fort-band message at a time: while the start / drag line or the ghost hand is shown the silent-sound line waits (the first tap that starts the stage also brings the sound back; the "?" badge stays); the dig hint starts at the first touch; field hints (dig, stand, regen, div) never drop into the fort band; a visible silent-sound line is reserved on the label slot board | on the SE the dig bubble sat on 「タッチで スタート」 and the ghost hand; with audio suspended the sound line covered 「スタート」. ui-layout now asserts no pairwise overlap (held and after the first touch, audio off, 3 phone sizes) |
| line-break caption | 「とっぱ!」 11 px under the heart, on the lane pill while it held | 16 px, above the heart; the heart starts above the lane's count pill and holds at 1.05x | the game's minimum text size is 16 px; the caption sat on the pill |
| pause / hidden-tab overlay during a held stage | a backdrop tap or Space / arrows / A / D counted as the first touch | the input is disabled while paused or hidden | after つづける the stage ran with no finger down |
| tests | hold-check probed a pulsing opacity with fixed waits; starcap guarded 11 px | hold-check waits on game state and covers stage cards, つぎへ, もういちど, the lose card, pause やりなおす, the pause backdrop and the Daily card in Chromium and WebKit; starcap guards 16 px | flaky under load; the guard did not match the claim |

## R2.1 follow-ups (director's re-check of R2)
| Where | Before | R2.1 | Why |
|---|---|---|---|
| `controller.ts` begin() | only stage 1 held the sim until the first touch | every stage, every attempt (retry, next, Daily): no ticks, no tempo clock, no auto-fire until the first touch; hand + 「タッチで スタート」 (S2-S5) while held; the opening-rush cue on the intro clock, so it also plays while held | on S2 the clock started 0.55 s after the stage tap and a player who looked first met a rushing lane at the line after ~7 s (late starters 3 s / 5 s: S2 60 / 44 % in the sim). The sim and its gates are unchanged (bots start at t = 0); `__dbg.startStage` keeps the old behaviour on S2-S5 for tests that run a stage untouched |
| `sim.js` line-crossing cost | 1 heart per lane crossing (8 s per lane) | additionally at most once per second across lanes (`K.LS_ENTRY_GAP`) | in RAGE several lanes crossed on the same tick and took up to 4 of 5 hearts at once. Tension gates all pass; competent S4 / S5 win 99 / 90 % and lose >= 1 heart in 81 / 73 % of runs |
| line break (`controller.ts` lineFly, `labels.ts` fly) | flying -1 heart only | the flying -1 heart holds ~0.6 s at the lane with a 「とっぱ!」 caption (clamped on the page), then flies to the hearts | a first-time player did not connect the lost heart with the line; a separate lane pop ran off the page on lane 4 or found no free slot next to the pill (Pro Max device runs) |
| lose card | tap anywhere retried after 150 ms | after the card's entrance (700 ms), and only for a press that began after that; もういちど button unchanged | a player still tapping when the card appeared restarted before reading it |
| stage select next star | pre-R2 saves read as "clear only" | a cleared stage without the clear bit (= its stars came from a save made before R2, other star meanings) shows no goal until replayed; stars never go down | an old 2-star stage showed 「★ ノーダメージ」 |
| silent-stage hint | only switched on by a later status change | also initialised from the state the HUD is built in | it never showed when audio was already off when the HUD was built |
| win-card star captions | (re-check: ~7 px) | unchanged: 16 CSS px measured at all four sizes (`tests/render/starcap-size.mjs`) | the 7 px was read off a downscaled contact sheet |

## Balance changes (R2)
| Where | Before | R2 | Why / evidence (100 seeds per cell, `src/sim/tension.js`; bot CI 59/59) |
|---|---|---|---|
| `sim.js` + `stages.js` S2-S5 | one march speed for every lane, identical board every run | per-run lane TEMPO waves (one lane x3.5 / x2.8, one asleep), announced 3 s early on the lane clock; LAST STAND line at 8 u (S5 7.5) with a hold-to-rally comeback (x3 shove); S4/S5: a front crossing the line costs 1 heart (GDD 5.13) | R1 review: a random lane every 0.5-2 s won S2 64-76 % / S3 18-59 %, fixed rotations won S3-S5 ~100 %, the competent player never lost a heart, the slower player won S3 21 % / S4 15 %. Now: hopper <= 12 % S2, <= 6 % S3-S5 (every pick); reviewer rotations <= 6 %; casual 87 / 81 / 87 / 74 % (was 83 / 69 / 61 / 49); slower S3 53 / S4 48 %; competent S4 99 % / S5 90-94 % with >= 1 heart lost in 81 / 73 % of runs. Chosen over two other prototypes by measurement (R2 evidence `proto/SELECTION.md`) |
| `controller.ts` | sim seed = stageId*1000+17 every attempt | a fresh seed per attempt (Daily: date seed; `__dbg.startStage` pins the old seed) | otherwise the tempo schedule would be the same every retry and could be memorised |
| `sim.js` K.FEVER_DUR | 7.0 s | 6.0 s | rallies made FEVER carry more damage: FEVER share 30 % on S3/S4 (> 28 % cap) |
| `stages.js` S5 tr | 72 s | 69 s | the S5 duration row (competent mean win time, slowest win) |
| `stages.js` par | 52 / 58 / 64 / 68 / 84 s | 56 / 60 / 68 / 65 / 80 s | = the skilled (MID) model's median win time, so the time star is a goal a skilled player meets about half the time (was 0-18 % on S1-S3); 3 stars for MID 67 / 56 / 40 / 6 / 13 % (S4/S5 need a no-damage run); casual 0-2 % (`src/sim/stars.js`, 200 seeds) |
| `sim.js` result() stars | 1 clear, 2 par, 3 par + no bleed + every jackpot charge | one star each for clear / no bleed / within par (`starConds`) | the same no-damage win gave 1 or 3 stars with no reason shown |
| Known gaps | | | hub-L4 rotation (not in the R1 review) wins S5 15-20 %; G6 S5 sits at 90 % on seeds 0-99 (94 % on 300 held-out seeds); "rand-urgent" (random weighted by the lane clock = reading the board) wins 93-98 % |

## Balance changes (v2 r1)
| Where | Before | v2 r1 | Why / evidence (casual = `src/sim/human.js`, 100 seeds; CI 59/59 after every change) |
|---|---|---|---|
| `stages.js` S3 | vr 0.47, tr 66 | vr 0.41, tr 70 | Casual S3 0% -> 69%, mid 74 -> 100%; a human-paced SE3 player could not get past S3/S4. Lazy rows unchanged (idle now loses at 32.0 s) |
| `stages.js` S4 | vr 0.47 | vr 0.42 | Casual S4 0% -> 61% (target 55), competent hy30 87 -> 100%; the SE3 player lost S4 8/8 |
| `sim.js` Thick Fort | +1 heart, enemy mass x pickMass | +3 hearts (`K.THICK_HEARTS`), RAGE starts 4 s later (`K.THICK_RAGE_DELAY`), no mass cost | +1 heart changed nothing and the mass cost made it a pure trap (casual S2 83 -> 35%). +3 hearts alone left S5 at 49% (= no pick: casual S5 losses end in RAGE); with the 4 s RAGE delay casual Thick is S2 91, S3 81, S4 76, S5 74 (no pick 83/69/61/49). A 6 s delay let the never-dig bot win S3 20% (PICK row red); 4 s keeps every lazy bot at 0% |
| `sim.js` Rapid Barrel | +0.5 shot/s, enemy mass x pickMass | +0.5 shot/s, no mass cost | With A9's pickMass 1.05 Rapid still lowered casual S2 83 -> 76 and S3 69 -> 67. Now S2 95, S3 77, S4 75, S5 86 |
| `sim.js` Frost Heart | FEVER meter starts at 30% of cap, enemy mass x pickMass | every FEVER lasts 11 s instead of 7 s (`K.FROST_FEVER_DUR`, state `feverDur`), meter starts at 0, no mass cost | The 30% start was a trap (casual S3 25%, S4 35% vs 69 / 61 without a pick; still 60 / 57 with no mass cost: an early READY makes a casual camp the heavy lane). Tested 9-12 s: 11 s is the best casual curve with noisy/thumb bots at parity on S5. Now S2 90, S3 83, S4 88, S5 80 |
| `stages.js` pickMass | S2 1.12, S3 1.12, S4 1.08, S5 1.02 | S2 1.05, S3 1.05, S4 1.04, S5 1.02 | Variant A9 numbers; they now apply only to the unshipped CI picks (Slow Horde, Sharp Shovel, Lucky) because the 3 shipped picks are free |
| `ci.js` PICK rows | 6 sim picks + Rapid+Slow | the 3 shipped picks | Slow Horde / Sharp / Lucky were cut (GDD 12.4-6); gating them failed rows that no player can reach. Lazy bots stay at 0% wins with every shipped pick on S2-S5 |
| `ci.js` INFO | - | casual curve per stage x {none, rapid, thick, frost} | So the next round sees the player-facing effect of a number change (`--casual 0` skips it) |

Known side effects for other owners: the HUD hearts row must fit 8 pips at 375 px (Thick Fort); the cannon's FEVER ring
drains as `feverT / 7` (`src/render/models/cannon.ts`), so with Frost Heart it stays full for the first 4 s; the win-screen
pick cards still print a hard-coded 「あいて ちょっと つよく」 (`src/ui/screens.ts`), which is now false for every card
(`PICK_INFO[p].caveat` is empty). Competent hy26 on S5 with Frost Heart wins 53% (other hysteresis variants 100%, mid human 100%):
a longer FEVER shifts its timeline into the S5 boss-lane trap (L3 front below the gate row, x1 shots cannot beat regen).

## Onboarding changes (v2 r1)
| GDD | v2 r1 | Why |
|---|---|---|
| 2 / 7: stage 1 sim starts at the title tap (auto-fire 0-1.5 s) | Every stage-1 attempt holds the sim (no ticks, no auto-fire) until the first touch of that attempt; intro camera, music, banner and the ghost thumb run meanwhile (`controller.ts` frame loop) | A first-timer who read the screen for ~25 s lost at 32 s with 94% left (SE3 report) |
| 7: 「ドラッグでねらう」 under the cannon until the first touch, on every stage-1 attempt | In the fort band left of the ghost thumb (ghost on the right half), until the first drag EVER (`seenHints.dragDone`) | It covered the snowman's face for as long as the player did not touch and came back on every retry |
| 14.5: first-launch sound line at 21% height, again after the tap | Shown once, on the first-launch title screen only (the toast style now sits in the fort band if ever used) | The post-tap repeat covered the fronts (QA); moved to the top it covered the HUD row |
| 7: FEVER ring pulse with 「したに はじく!」 once, above the cannon | On every READY until the player started FEVER by flick / ring tap 3 times (`seenHints.feverSelf1..3`), alternating 「したに はじく!」 / 「ゆきだるまを タップ!」 in the fort band under the snowman | Players did not discover the ring tap; the old bubble covered gate plates |

## Controls, readability, art and robustness (v2 r1)
| GDD | v2 r1 | Why |
|---|---|---|
| 3.3 3 px steering dead zone, assist when speed < 1 u/s for 120 ms | Every pointer sample steers 1:1 from the first pixel (coalesced events, pointerup applied); the assist acts only after a real rest (no >= 0.25 px move for 150 ms, stretched for creeping thumbs), never on a fresh touch, never against the finger | Real-finger drags below ~40 px/s moved the cannon 0.00 u and quick flicks lost their first event (「操作できない」). Pro Max, real touches: 58/58 drags within 0.03 u (0/58 before) |
| 3.3 travelPerU = max(1.25 px/u, 31) | capped at 0.6 x W / 9 (floor 22) | Lane 1 to lane 4 took 81 % of a 440 px page; now 60 % on every phone. The stage-3 good half drops to 32-38 px (was >= 40 px) |
| 3.3 FEVER flick only above 80 % height | Accepted anywhere | The thumb rests in the bottom 20 %: 0/6 -> 6/6 |
| 3.5 lane clock "L1..L4" segments | Slim numbered gauge 1-4 with the same tier glyphs; lose reason 「2ばんと 4ばんが とっぱされた」 | Developer speak; the chips looked like buttons |
| 3.4 labels above the gate row / over the front | Per-frame slot board: plates and the cannon are never covered, every label takes a free slot, banners <= 0.65 s outside the gate row (tests/render/label-overlap.mjs) | Pills and counters hid the x20 / x99 / x999 plates on all phones |
| - | Landscape: full-screen 「たてにしてね」 overlay + pause | Layouts collapsed in landscape |
| 6 / override 2 floods | Full-size soldiers stream from the jackpot into the horde (x99 about 99, x999 20 knights + >= 600) | The x99 read as a clump of specks |
| v1 key art, emblems, icons kept | All replaced by in-engine renders of v2's own world (dev/art.*) | v1 art did not match v2 and looked derivative |
| Status bar style black-translucent (draw under the status bar) | `default` | iOS 26 home-screen app: with black-translucent the web view ends one status-bar height above the bottom (Pro Max: page 894 of 956 pt; taps at y 905-950 never arrive; the band shows the manifest background). With `default` the page fills to the bottom and all those taps arrive. Safari tabs are unaffected. Icons added before this change keep the old style until re-added (WebKit 316008) |
| PWA activate navigates every client and deletes every cache | Deletes only gate-rush-v1/v2 and snowline-* caches; v2 pages in play are never reloaded (they reload themselves on title / result / stage select; pages that do not answer = v1 are navigated); HTML network-first with a 3 s fallback | The origin is shared with other projects; a mid-stage reload lost progress |

## Director overrides (implemented)
| GDD | v2 | Why |
|---|---|---|
| 14: 100 % procedural music | Two real, human-made loops: Kevin MacLeod "Adventures in Adventureland" (normal) and "Run Amok" (pinch/FEVER), CC BY 4.0, -16.1 / -16.2 LUFS, periodic-extension loops, `public/audio/manifest.json` | v1's procedural beeps were the owner's complaint ("音楽もなくて") |
| 6: x999 = 20 knights + text, <= 40 red per lane | Render-only floods (x99 ~ 99 visible, x999 = 20 knights + >= 600 followers) and a dense red horde drawn from each front past the rim (several hundred bodies); the sim stays mass-based | "allies never exceed ~130" was a core v1 complaint |
| PWA: manifest + network-first HTML | Same-URL `sw.js` that deletes every old cache, `skipWaiting` + `clients.claim` + navigates open clients | v1's cache-first worker would keep returning players on v1 |

## Presentation / input changes found necessary while playing
| GDD | v2 | Why |
|---|---|---|
| 3.5: lane number pill "centred over the front" | Pill sits on the floor just in front of the front rank; when that would cover a jackpot plate (front 0-3.5 u above it) it rides above the front rank | At t=0 on 375x549 a pill over the front sat under the lane-clock bar and covered the only visible ranks; over a jackpot it hid the x20/x99/x999 numeral |
| 13.1 gate numeral 0.55 u | Plates ~35 % larger (numeral ~19-20 px at 375 wide); stage 4 keeps smaller fixed plates | 0.55 u gave ~13 px numerals - too small on a phone; stage-4 swinging plates would overlap |
| 7 / 11: first frame = play camera | 1.4 s stage-intro camera move (additive offset) that starts pulled back on the massed army; the sim starts at the same moment (first shot still at tick 1), except stage 1, which waits for the first touch (v2 r1, above) | Director override: the horde must read as an army at t=0, but at 375x549 only ~33 px exist between the lane-clock bar and the rim |
| 11.1 gate pass "x4 pop" per pass (rate-limited 10/s) | Pop only when a chain starts in a lane (>1.2 s gap); the chain label carries the live rate (`+48/s`, `FEVER +108/s`) | Per-pass pops piled onto the chain label in FEVER and looked like noise on real phones; GDD 11.1 itself says a steady stream must not flicker |
| 11.3 "SOLD OUT" stamp / "20 x 50 = 999" text | Both anchored on the jackpot gate; SOLD OUT appears 1.4 s after the first charge (after the flood crashes in) | Full-screen banners covered the jackpot flood - the payoff the player had dug for |
| 11.3 jackpot camera: FOV +10 and 8 % pull-back | FOV +5 and 3 % pull-back (still with the 0.35x slow-mo) | On a 440x796 page the full punch shrank the field to ~0.65x and the flood became tiny (seen in the Pro Max stage-5 video) |
| 13.2 stage-5 red units #FF3B2B | #FF2D3C (crimson, still hot) | #FF3B2B is only 38.9 deg of hue from the jackpot gold, failing GDD 16-15 (> 40 deg); tests/palette.test.ts now asserts it for every stage |
| 5.10 / 13.5 pause menu credits | One line per composer + one line for sampled SFX | The full source list overflowed the pause buttons on the 375x549 page |
| 14.4 SFX all synthesised | Synth SFX layered with Kenney CC0 samples (boom, thud, snow crunch, jingles) and a CC BY 4.0 crowd cheer | Director override: "layer CC0 samples where a synth sounds weak" |

## Robustness (v2 r2)
| GDD | v2 r2 | Why |
|---|---|---|
| 3.3 extra touches ignored while a touch is down | Still ignored while the first touch is live; a new PRIMARY pointerdown takes over a stale pointer (no event for 1 s, or its `lostpointercapture`). A touch in the side margins of a wide window steers too | A lost pointerup/pointercancel left steering dead until the pause menu |
| 5.10 / 13.5 pause-menu credits link opens credits.html | Opens an in-game scrollable sheet inside the pause screen (generated from `audio/manifest.json` + the credits.html text); `credits.html` stays as a standalone page whose back link uses `history.back()` when opened from the game | A new tab's back link started a second game instance |
| 14.5 honest "?" badge | Plus a one-line hint 「タップで おとを もどす」 in the fort band while the stage runs silent (not when the player muted) | A drag is not an iOS user gesture; the player must know a tap brings the sound back |
| PWA: v2 pages never reloaded mid-stage; 500 ms ack window | Worker remembers v2 pages (hello + answers) and never navigates them, however late; unknown silent pages are navigated after 1.5 s (v1). Music (about 3 MB) is precached in its own cache named after the audio content, so a deploy without audio changes does not re-download it and the second visit works offline with sound. `cache.put` failures never fail a response | A busy page could answer late and be reloaded mid-stage; music was fetched again every session and was not available offline |
| Portrait only: 「たてにしてね」 overlay on every landscape touch device | Only when the window is shorter than 600 px (phones). Tablets (touch, landscape, height >= 600) play in the centred 480 px portrait column | The overlay also blocked an iPad held in landscape |

## R2 show (FEVER show, result screens, stars UI, jackpot labels)
| GDD | R2 | Why |
|---|---|---|
| 11.1 FEVER start: stinger on the next beat | Stinger + music lift on the flash frame; 0.2 s crossfade into the pinch track and a 700 Hz -> open low-pass sweep (`AudioEngine.feverLift`) | A start up to 0.47 s late felt like a lag; the owner wants an immediate lift |
| 11.1 FEVER golden bodies only for bodies that passed a gate | Every soldier is gold while FEVER lasts (eased in 0.12 s / out 0.45 s), the snowman gets rings, gold tint and a bigger barrel | FEVER did not read on the stream; now the whole field changes |
| 11.1 FEVER start: no screen wash | Gold edge wash + white-gold flash, 0.8 s, zero over the lanes after 0.8 s; reduced motion: no flash, no wash, no hit-stop, no FOV punch (gold look still fades in) | The moment players remember; hard rule: lanes and plates readable again by 0.8 s |
| 3.4 banners sit in the band between lane clock and first plate | A banner never leaves that band through its top edge and the FEVER banner hugs the top of the band (smaller, 46 px) | The FEVER banner covered the wall-HP numerals on 375x549; tests/ui-layout.mjs and tests/render/fever-show-check.mjs assert it never touches the sound / menu / horde / hearts items |
| 5.10 stars: clear / within par / par + no bleed + every jackpot charge | Three independent stars: clear, no damage, within par (sim ec0dd79); the win card names each condition, stage cards show the next star; `grs3.starBits` keeps the best run's bits | The same no-damage win gave 1 or 3 stars with no reason shown |
| 8 / 13.5 result screens drawn over the live HUD | Win and lose hide the HUD; lose card: one tap anywhere retries (the stage-select button and speaker excepted), bar shrinks to what is left, 「88% たおした」 | The lose emblem sat on the horde counter; the retry loop should be one tap |
| 11.3 jackpot counter / SOLD OUT after the lane pills | Placed on the slot board right after the plates, before pills and wall pills | Late in a burst the lane-3/4 pills took the spot under the plate, so +999 slid onto a pill and SOLD OUT hopped 0.8 lane widths sideways (R1 REPORT) |

## Things deliberately left as the GDD says, with evidence
- GDD 12.4-1 (steering not in the sim): a thumb-travel + lane-assist bot (`src/sim/thumb-bot.js`) is printed as an info block in the bot CI. Stage 3 is sensitive to thumb speed (50 % at 12 u/s, 83 % at 20 u/s). Real-touch play: the scripted player won S3 in Chromium (62.7 s) and on the SE3 simulator without a Snowpack pick (64.9 s), and lost it once on SE3 with the Rapid pick active (+12 % enemy mass) while its control loop was stalling for screenshots (near miss, 11 % left). Re-tuned in v2 r1 (S3/S4, above): thumb12 S3 50 -> 100 %, S4 77 -> 100 %.
- GDD 12.4-3 (RAGE overlaps par on S4/S5): unchanged; RAGE is telegraphed (horn, いかり! banner, red vignette).
- The title screen keeps v1's generated key art (director: reusable). It shows a wheeled cannon and armoured soldiers, which do not match v2's snowman-fort style; replacing it with an in-engine render is a possible follow-up.

## C8 look pass (camera solver contract, art)
| GDD | v2 | Why |
|---|---|---|
| 3.2 (a)/(b): cannon top 68-74 % everywhere, width = +-6.6 u at 2 %..98 % | Cannon top 74.5-78.5 % when H <= 600; new constraint: FEVER ring edge (+-7.2 u at z = 0) inside 0.5 %..99.5 %. Table updated (SE: D 37.5, zt 6.10, 25.8 px/u at the cannon, parapet 84 % so the fort band is 16 % not 21 %, rim 30 % not 23 %; every other row ~4 % smaller scale) | Reviewer evidence: the FEVER ring was clipped at x = +-5.6; the SE fort band wasted a fifth of the page. Measured with tests/camera.test.ts and render-check (cannon + ring fully visible at both extremes on 375x549 and 440x796) |
| 3.4: bottom 25 % thumb band | ~16 % on short pages (cannon mound still clears the 70 px thumb circle at 88 %) | Same |
| 13.1 blue soldier faces forward (-Z) | Blue faces tip up and look at the camera (+Z), cap pushed back | Seen from behind the eyes were never visible; 20-30 px soldiers need the eyes on the visible face |
| 13.1 gate = posts + beam | Posts + arch + lintel + snow crown, stone-tinted frame; floor glow becomes a threshold mat | The plate hid the posts; gates read as a sign row, not arches |
| 13.2 courtyard emblem (fort) | Removed (kept the brick deck) | It sat at the page bottom, half behind the Safari toolbar |

## R2 tension (M3) presentation
| Item | What the player sees / hears | Notes |
|---|---|---|
| Opening wave (controller) | S2-S5 open with one lane already rushing (the sim announces only later waves); 1.5 s in, after the intro camera, the same horn + 「はやいぞ!」 pop as an announced wave | A calm opening (every lane x1 until the first announced wave) was measured and rejected: casual S3/S4 81/87 -> 56/42 %, slower 53/48 -> 24/12 % (the sleeping lanes are what give a reader time for the rusher) |
| Tempo glyph (HUD) | Lane-clock segment: bold red double chevron (rush, tmAct >= 1.6) or "zzz" (sleep, < 0.6) above the bar; the UPCOMING wave blinks during the 3 s announcement | Thresholds in `events.ts` (RUSH_AT / SLEEP_AT); horn + drum roll `tempo_horn` once per wave if a lane newly rushes, `tempo_go` when it lands |
| Tempo in the world | Rushing slab: march bob ~2x, 2.2x dust, white speed streaks; sleeping: slow bob, drifting "z" particles; floor down-chevrons ahead of the lane that will rush (3 s) | Bob phase accumulated per lane on the CPU (`horde.ts lanePh`) so tempo changes never scramble the phase. Arrows are hidden when the front is within ~7 u of the gate row (clock, pill and 「はやいぞ!」 carry the cue instead) |
| 「はやいぞ!」 | First newly-rushing announcement of each stage, popped over that lane's front on the slot board | x clamped on screen (lane 4 sits at the edge) |
| LAST STAND line | Dashed floor decal at `ls.line` (blue idle, pulsing red in last stand, gold rallied, cracked/dim when broken) + curb posts only in the 0.1 u lane gaps | Floor decal, no depth write: walls, plates and soldiers always draw over it |
| Rally ring | Ring around the lane pill: empty red track in last stand, fills gold with held fire, solid gold + glint + 「はねかえせ!」 + chime when RALLIED | Not shown for a lane with un-dug walls (it cannot rally); the hint 「うちつづけて!」 is one-time (seenHints `stand`) |
| Entry cost (S4/S5) | Segment breaks (snow burst, shake, thud + alarm), red -1 heart flies from the break to the hearts; the existing heart-lost feedback plays on the same tick; segment stays cracked until the sim re-arms (front > line + 1). One-time hint 「せんを こえると ♥-1」 (`line`) | The flying heart is an icon-only transient, not a label slot, so it can cross plates for 0.9 s |
| Events / debug | `tempoAnnounce`, `tempoChange`, `lastStandEnter/Exit`, `rallied`, `lineBreak`; `__dbg.state()` lanes carry tempo, tempoShow, lastStand, rally, rallied, broken | tests/m3-presentation.test.ts; evidence: tests/render/m3-evidence.mjs |
| Reduced motion | No line-pulse, no arrow scroll/blink, no break shake | CSS animations already collapse under the media query |
