---
name: gate-rush-qa
description: Full verification of Gate Rush: Snow Line before a release - bot CI (balance contract), unit tests, build, render/occlusion checks, real-build play sessions, service-worker migration proof, and real-touch play in the iOS Simulator's Safari. Use after any change to the sim, renderer, UI, audio or PWA, and before telling anyone the game is ready.
---

# Gate Rush QA

The sim (`src/sim/sim.js`, `src/sim/stages.js`) is the balance contract. Never edit it without the full bot CI green.
Emulation-only sign-off is how v1 failed: always finish with the real-Safari simulator pass.

## 1. Automated (all must be green)
```
npm test                      # vitest (camera fixture, session/events, audio, storage, UI format) + bot CI (59 rows, exits 1 on any red row)
npm run build                 # tsc --noEmit + vite build; dist/sw.js gets a build id
npx vite preview --port 4173 --host 0.0.0.0 &
npm run test:render           # GDD 3.2 render test + 3.4 thumb occlusion + pause buttons at 375x549 / 375x667 / 402x714 (+PWA safeTop) / 440x796
npm run test:play -- --url http://localhost:4173/   # idle / wiggle / sweep must lose S2-S5, deliberate must win (real touch events, real build)
npm run test:sw               # mirrors production v1, swaps to the new build on one origin, asserts the takeover
node tests/ui-layout.mjs      # every screen at 4 viewports: button sizes, 80 % line, overlaps, text sizes
```
Evidence goes to `$GR_QA_DIR` (default `/tmp/gamebot-qa/v2/`; never into git). Every script also takes `--out`.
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

## 3. Report
Bot CI table, test/build output, per-device evidence paths, the GDD 16 checklist with pass/fail per item, and what is still unverified.
