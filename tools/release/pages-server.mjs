// R1: the swap-able "GitHub Pages" server for repeating the release rehearsal by hand (e.g. on the iOS simulators).
// Serves one of three builds under /gate-rush/ on one origin, with Pages' headers (Cache-Control: max-age=600):
//   live  a build of origin/main (the game players have installed today)
//   rel   the release build (npm run build -> dist/)
//   relb  optional: a later release (same files, another build id) for the "update arrives mid-stage" case
//
//   node tools/release/pages-server.mjs --live <dir> --rel <dir> [--relb <dir>] [--port 5190] [--start live]
//   open http://localhost:5190/gate-rush/ (the simulator's Safari reaches the Mac's localhost; a phone: the Mac's IP)
//   switch the served build:  curl http://localhost:5190/__swap?to=rel   (live | rel | relb)
//   which one is served:      curl http://localhost:5190/__which
//   a stalled network:        curl "http://localhost:5190/__stall?ms=12000"   (0 = off)
// A build of origin/main: git worktree add --detach <dir> origin/main && cd <dir> && npm ci && npx vite build
// (tests/sw/release-rehearsal.mjs does all of this itself, in Playwright, both engines.)
import { startSwapServer } from '../../tests/sw/swap-server.mjs';

const a = process.argv.slice(2);
const get = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const live = get('live'), rel = get('rel'), relb = get('relb');
const port = Number(get('port', 5190));
if (!live || !rel) { console.error('usage: pages-server.mjs --live <origin/main build> --rel <release build> [--relb <dir>] [--port N] [--start live|rel|relb]'); process.exit(2); }
await startSwapServer({ port, v1: live, v2: rel, ...(relb ? { v2b: relb } : {}), extra: { live, rel, ...(relb ? { relb } : {}) }, start: get('start', 'live'), log: (m) => console.log(m) });
console.log(`http://localhost:${port}/gate-rush/  serving: ${get('start', 'live')}  (swap: /__swap?to=live|rel${relb ? '|relb' : ''})`);
