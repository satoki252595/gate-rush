---
name: gate-rush-qa
description: Full verification of Gate Rush: Snow Line before a release - bot CI (balance contract), unit tests, build, render/occlusion checks, real-build play sessions, service-worker migration proof, and real-touch play in the iOS Simulator's Safari. Use after any change to the sim, renderer, UI, audio or PWA, and before telling anyone the game is ready.
---

# Gate Rush QA

The sim (`src/sim/sim.js`, `src/sim/stages.js`) is the balance contract. Never edit it without the full bot CI green.
Emulation-only sign-off is how v1 failed: always finish with the real-Safari simulator pass.

## 1. Automated (all must be green)
```
npm test                      # vitest + bot CI (59 rows) + R2 tension gates (146 cells: random hopper, rotations, lazy bots, casual / slower humans,
                              # competent heart loss; exits 1 on any red row). `node src/sim/tension.js --offset 100 --seeds 300` re-checks on unseen seeds;
                              # `node src/sim/stars.js` prints how often each star condition is met per player model (set par times from it)
npm run build                 # tsc --noEmit + vite build; dist/sw.js gets a build id
npx vite preview --port 4173 --host 0.0.0.0 &
npm run test:render           # GDD 3.2 render test + 3.4 thumb occlusion + pause buttons at 375x549 / 375x667 / 402x714 (+PWA safeTop) / 440x796
npm run test:play -- --url http://localhost:4173/   # idle / wiggle / sweep must lose S2-S5, deliberate must win (real touch events, real build)
npm run test:sw               # mirrors production v1, swaps to the new build on one origin, asserts the takeover
node tests/ui-layout.mjs      # every screen at 4 viewports: button sizes, 80 % line, overlaps, text sizes
for sz in 375x549 402x714 440x796; do node tests/render/label-overlap.mjs --url http://localhost:4173/ --size $sz; done   # no label / hint / ring over a plate
node tests/render/rotate-check.mjs, flood-check.mjs, leak-check.mjs --url ...      # landscape overlay / tablet letterbox, jackpot floods, GPU leaks
node tests/render/fever-show-check.mjs --size 375x549 / 402x714 --url ...         # 0.8 s FEVER show: lanes readable by 0.8 s, never over the HUD buttons
node tests/render/result-seq-check.mjs, audio-hint-check.mjs, credits-sheet-check.mjs --url ...   # win/lose cards, silent-stage hint, credits sheet
node tests/render/m3-evidence.mjs --url ...  # 10 fps frames of a tempo rush, a rally and an S4 line break (forced states are flagged)
node tests/render/hold-check.mjs --url ...  # R2.1: every stage holds until the first touch (stage-select tap, retry), lose-card arming
node tests/render/starcap-size.mjs --url ... # win-card star captions >= 11 px and inside the card at 4 sizes
```
Evidence goes to `$GR_QA_DIR` (default `.scratch/gamebot-qa/v2/`; never into git). Every script also takes `--out`.
`npm run test:sw -- --skip-build --dist <dir> --skip-mirror --v1 <v1 mirror> --out <dir> --port <port>` re-runs the
service-worker proof against an existing build (v1 -> v2 takeover, other-project caches kept, no reload mid-stage).

## 2. Real Safari in the iOS Simulator
Follow the machine's `ios-sim-web-qa` skill (absolute simctl path, `GameQA-*` devices only, no xcrun/xcodebuild/sudo/safaridriver, no heredocs).
The real-touch driver is a local tool outside this repo; its directory is `$GR_SIM_DRIVER_DIR` (ask the owner):
```
node "$GR_SIM_DRIVER_DIR/play.mjs" --dev se3|i17|pm --url http://localhost:4173/ --stage N --policy deliberate|idle|wiggle|sweep \
     --open --shots 2,10,30 --video 40 --out "$GR_QA_DIR/sim/<dev>"
```
- It taps the title for real (audio unlock), drives one held finger through `axe serve`, reads `window.__dbg` through the Web Inspector, saves screenshots, an optional video and a JSON with the result and `__dbg.audio()`.
- Do not edit sources while a dev server run is in progress (HMR reloads the page and the run is void) - prefer `vite preview` of a build.
- Look at every screenshot yourself. Check: nothing cut off on SE (375x549), cannon visible at both drag extremes and during shakes, music state `running` with `currentTime` advancing after the real tap.
- Say plainly that the ringer switch and actual audibility can only be checked on a real iPhone.
- Win counts with a human-paced player: `human-wins.mjs --dev <d> --url <rc> --stage N --runs 10` in the driver directory (R2 targets S1 9, S2 8, S3 7, S4 6, S5 4 of 10).
  The touch tool drops a touch-down that follows a lift within about 1 s, and after a drop it treats a further `--down` as a move of the
  finger it believes is still down: recover with a real lift + 1.4 s wait + down, count drops per run, and report tool drops separately.
  If real taps stop reaching the page (HID channel stall), move the set to another GameQA device instead of counting losses.
- AXe quarantines a simulator after an interrupted touch and then refuses every input (`didError` / `rejectedBeforeInput`);
  the driver's Finger class swallows that reply. Recovery: delete ONLY the `*.quarantine.json` under `$TMPDIR/axe-hid-501/` whose
  `simulatorUDID` is that simulator. Never run `axe doctor --restart-simulator-service` (it shuts down every simulator on the Mac).
- Service worker on a device: `sw-device.mjs --dev <d> --v1 <v1 mirror> --v2 <rc dist> --port <p>` (v1 -> v2, then v2 -> v2b while a stage is played).
  Since R2 a music cache (`snowline-audio-<hash>`) and the v2 page registry (`grmeta-v2-clients`) legitimately survive an update.

## 3. Report
Bot CI table, test/build output, per-device evidence paths, the GDD 16 checklist with pass/fail per item, and what is still unverified.
