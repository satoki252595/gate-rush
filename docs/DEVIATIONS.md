# v2 deviations from GDD v4 (and why)

The balance contract (`src/sim/sim.js`, `src/sim/stages.js`) is a byte-identical copy of the proven reference sim.
No sim rule or number was changed; the bot CI (`npm run test:bots`) is 59/59 green.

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
| 7 / 11: first frame = play camera | 1.4 s stage-intro camera move (additive offset) that starts pulled back on the massed army; the sim starts at the same moment (first shot still at tick 1) | Director override: the horde must read as an army at t=0, but at 375x549 only ~33 px exist between the lane-clock bar and the rim |
| 11.1 gate pass "x4 pop" per pass (rate-limited 10/s) | Pop only when a chain starts in a lane (>1.2 s gap); the chain label carries the live rate (`+48/s`, `FEVER +108/s`) | Per-pass pops piled onto the chain label in FEVER and looked like noise on real phones; GDD 11.1 itself says a steady stream must not flicker |
| 11.3 "SOLD OUT" stamp / "20 x 50 = 999" text | Both anchored on the jackpot gate; SOLD OUT appears 1.4 s after the first charge (after the flood crashes in) | Full-screen banners covered the jackpot flood - the payoff the player had dug for |
| 11.3 jackpot camera: FOV +10 and 8 % pull-back | FOV +5 and 3 % pull-back (still with the 0.35x slow-mo) | On a 440x796 page the full punch shrank the field to ~0.65x and the flood became tiny (seen in the Pro Max stage-5 video) |
| 13.2 stage-5 red units #FF3B2B | #FF2D3C (crimson, still hot) | #FF3B2B is only 38.9 deg of hue from the jackpot gold, failing GDD 16-15 (> 40 deg); tests/palette.test.ts now asserts it for every stage |
| 5.10 / 13.5 pause menu credits | One line per composer + one line for sampled SFX | The full source list overflowed the pause buttons on the 375x549 page |
| 14.4 SFX all synthesised | Synth SFX layered with Kenney CC0 samples (boom, thud, snow crunch, jingles) and a CC BY 4.0 crowd cheer | Director override: "layer CC0 samples where a synth sounds weak" |

## Things deliberately left as the GDD says, with evidence
- GDD 12.4-1 (steering not in the sim): a thumb-travel + lane-assist bot (`src/sim/thumb-bot.js`) is printed as an info block in the bot CI. Stage 3 is sensitive to thumb speed (50 % at 12 u/s, 83 % at 20 u/s). Real-touch play: the scripted player won S3 in Chromium (62.7 s) and on the SE3 simulator without a Snowpack pick (64.9 s), and lost it once on SE3 with the Rapid pick active (+12 % enemy mass) while its control loop was stalling for screenshots (near miss, 11 % left). Not re-tuned: changing stages.js would need a new balance pass, and there is no human data yet.
- GDD 12.4-3 (RAGE overlaps par on S4/S5): unchanged; RAGE is telegraphed (horn, いかり! banner, red vignette).
- The title screen keeps v1's generated key art (director: reusable). It shows a wheeled cannon and armoured soldiers, which do not match v2's snowman-fort style; replacing it with an in-engine render is a possible follow-up.
