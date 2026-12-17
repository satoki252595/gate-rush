# ゆきのとりで - Gate Rush: Snow Line (v2)

A cute 3D snow-fort crowd-cannon game for iPhone Safari. Hold a thumb down to fire soldiers up one of four lanes,
multiply them through gates (x3..x6, FEVER x9), dig snow walls to reach x20 / x99 / x999 jackpots, and shove four
marching red fronts back before they breach your fort. One thumb, relative drag, Japanese UI.

- Design: [`docs/GDD.md`](docs/GDD.md) (v4), module contracts: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md),
  deviations from the GDD: [`docs/DEVIATIONS.md`](docs/DEVIATIONS.md), third-party audio: [`CREDITS.md`](CREDITS.md)
- Stack: Vite + TypeScript + Three.js. The simulation (`src/sim/sim.js`, `src/sim/stages.js`) is the proven balance
  contract and is never edited without the full bot CI.

## Run
```
npm install
npm run dev            # http://localhost:5173/
npm test               # unit tests (camera fixture, session/events, audio, storage, UI) + bot CI (fails on any red row)
npm run build          # tsc --noEmit + vite build -> dist/ (sw.js stamped with a build id)
npm run preview        # serve dist/ on :4173
npm run test:render    # GDD 3.2 render / 3.4 thumb-occlusion checks (needs preview running)
npm run test:play -- --url http://localhost:4173/   # idle / wiggle / sweep / deliberate sessions on the real build
npm run test:sw        # proves returning v1 players land on v2 (mirrors production v1, swaps on one origin)
```
Harness pages (not shipped): `dev/ref-frame.html`, `dev/stages.html`, `dev/ui.html`, `dev/audio.html`, `dev/flow.html`.

## Swapping the music
Drop a new loop into `public/audio/` and edit its entry in `public/audio/manifest.json` (see `public/audio/README.md`;
`tools/audio/build-music.mjs` cuts, loops and normalises to about -16 LUFS). Update `CREDITS.md`.

## Deploy
GitHub Pages deploys only from `main` (`.github/workflows/deploy.yml`). Feature branches never deploy.
