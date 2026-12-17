# sim3 renderer interface (Gate Rush v3, P1c)

The game imports `src/sim3/sim.js` (plain ES module, no DOM, no dependencies besides `stages.js`). This file is the
contract: the SHAPE below is settled; numbers (stage data, constants) may still change during tuning.

## 1. Create, step, clone, read
```js
import { createStage, step, view, result, cloneState, stateHash, HZ, CX, K0 } from './sim3/sim.js';

const s = createStage(stageId /* 0..3 */, seed /* int32, a fresh one per attempt */, { events: true });
// every 1/30 s (HZ = 30), exactly once per tick, in order:
step(s, { touch, x, pop });   // mutates s; returns s. Pure and deterministic: same seed + same inputs = same game.
for (const e of s.ev) { /* this tick's events, section 4 (a new array every step) */ }
const v = view(s);           // the per-frame read, section 3 (plain data, safe to keep)
if (s.over) { const r = result(s); }   // section 5
```
- `createStage(stageId, seed, opts)`: `opts.events` (default `true`) turns the event list on; `opts.params` replaces the
  stage table (tests, tuning), `opts.K` overrides constants. Bots and CI run with `events: false` (same game, see test).
- Stage ids: **0 is the practice stage "れんしゅう", the entry for a first-time player** (P1e): same rules, gates,
  `view()`, events and `result()` as the others; draw it like stage 1 (noon snow, `STAGES[0].look` = 1). A weak castle,
  a 3 s left plug, at most two small sorties after 25 s with a 6 s horn, a 4 s glow, a fast FEVER meter. `PRACTICE_STAGE`
  (= 0) is exported from `stages.js`; `STAGE_IDS` stays `[1, 2, 3]` (the campaign). Id 0 is falsy: test `stageId === 0`,
  not `!stageId`. Its own table: `npm run sim3:practice`.
- `cloneState(s)`: an independent copy (for replays, a "what if"); `stateHash(s)`: a 32-bit hex string of the state.
- Interpolate on the render side between two `view()`s if you draw at 60 Hz; the sim only runs at 30 Hz.
- Hold-to-start: the sim starts moving on the first `step`; do not call `step` before the player holds.

## 2. Input (what the game passes in every tick)
```js
{ touch: boolean,   // a finger is down. touch false = no fire and no steering (relative drag)
  x: number,        // the cannon target x in world units (-5.2 .. +5.2), i.e. the 1:1 relative-drag result
  pop: boolean }    // the FEVER gesture this tick (flick down / ring tap); ignored unless the meter is full
```
- The sim applies the damping itself: the cannon moves at most `K0.VMAX` = 34 u/s toward `x`, FIRES WHILE IT SLIDES
  (each body goes to the corridor under the cannon at that tick; over a wall band it plinks), and the CORRIDOR ASSIST:
  once `x` has rested for 4 ticks (within 0.05 u) the target becomes the nearest corridor centre. So the game must NOT
  add its own lane assist (v2's input.ts assist off), it passes the raw drag target.
- Geometry: corridor centres `CX = [-4.3, 0, 4.3]`; walls at x = +-2.15, a shot within +-0.5 u of a wall plinks.
- FEVER blasts the plug of the corridor the cannon is IN at the pop (none if it is over a wall): aim, then pop.

## 3. `view(s)`: the state, readable every frame
```js
{
  t, tick, stageId, over,                       // t in s (tick / 30)
  cannon: { x, targetX, corridor /* 0,1,2 or -1 over a wall band */, sliding /* x != targetX */ },
  corridors: [ /* 0 left, 1 centre, 2 right */ {
    gate: 'x99' | 'x20' | 'x999',               // the arch standing in this corridor NOW (stage 2 swings x20 / x99)
    mult: 99 | 20 | 999,
    queue, queueCap, queueGold,                 // bodies waiting at the arch, its cap, how many of them are gold
    plug, plugMax,                              // plug HP in bodies (0 = open); max = this attempt's start HP
    squad: null                                 // nothing announced or standing here
         | { state: 'announced', n: null, inS }       // horn blown: a squad stands in inS s (size unknown yet)
         | { state: 'standing', n, standS, seizeInS } // n reds hold the mouth; seized when seizeInS reaches 0
         | { state: 'seized', n, standS, seizeInS: 0 },  // clearing costs 2 bodies per red
    glow: { state: 'none' }
        | { state: 'flicker', toBurnS }          // the telegraph (3 s): speeds up as toBurnS -> 0. No number on screen.
        | { state: 'burning', leftS },           // bodies ARRIVING here now are gold (x3)
    emittedRecently,                            // the arch emitted within the last 0.3 s (fan / ladder sound)
  } ],
  blue,                                         // the blue army A, exact
  red: { courtyard, guard, squads, total, guardRevealed, start },
  front: { f /* 0 our fort .. 1 castle wall */, overrun /* f < K.OVERRUN (0.25 since P1d): gates at half speed */,
           edge: { zone: 'courtyard' | 'gateRow' | 'corridor', depth } },
           // courtyard: depth 0 at the gate row .. 1 at the castle wall; gateRow: the red edge on the arches;
           // corridor: depth 0 at the gate row .. 1 at our fort (loss)
  fever: { meter /* 0..1 */, ready, active, leftS, blast /* corridor blasted by the active FEVER, -1 none */ },
  reinforcements: { active, perS, leftS },       // reds per s from the castle door, for the first 60 s; since P1d the
                                                 // castle stops early (active false) once its courtyard is nearly empty
  stars: { noSeize, goldShare, goldStar },       // live: no gate seized so far; share of landed bodies that were gold
  inFlight,                                      // stream bodies in the air (draw the stream)
  result,                                        // null until over, then result(s)
}
```

## 4. Events (`s.ev` after each `step`; each has `type` and `t`)
| type | fields | when |
|---|---|---|
| `shot` | `c` (corridor, -1 wall), `x` | a stream body leaves the cannon (18 / s, 27 in FEVER) |
| `arrive` | `c`, `gold`, `did`: `queued` / `bounced` / `dug` / `traded` / `plinked`, (`kills` if traded, `x` if plinked) | a body reaches the gate row 0.6 s after its shot (`plinked` is reported at the shot, `c` -1) |
| `emit` | `c`, `gate` (name), `n` (bodies out: N, or N x 3 when gold), `gold` | a queued body passes the arch |
| `crack` | `c`, `level`: 66 / 33 | a plug falls to 66% / 33% of its HP |
| `plugBreak` | `c`, `by`: `stream` / `fever` | a plug is gone (for good) |
| `horn` | `c`, `inS` | a sortie is announced on corridor `c`, standing in `inS` s (3 s) |
| `squadStand` | `c`, `n` | the squad stands in the mouth (the arch halts) |
| `squadClear` | `c`, `by`: `stream` / `fever` / `army` | the mouth is free again |
| `seized` | `c` | a squad was left 9 s: the gate is seized (clearing costs x2) |
| `glowFlicker` | `c`, `inS` | the next golden gate starts its 3 s telegraph |
| `glowBurn` | `c`, `forS` | the gate burns white-gold (3 s); arrivals are gold |
| `glowEnd` | `c` | the burn ends |
| `feverReady` | | the FEVER meter is full |
| `feverPop` | `c` (aim corridor), `blast` (corridor whose plug is blasted, or -1) | FEVER starts (6 s) |
| `feverEnd` | | FEVER is over |
| `stomp` | `n` | the golden giant's stomp (last FEVER second) |
| `overrun` | `on` | the red edge passes the gate row (gates at half speed) or leaves it |
| `guard` | `n` | only the armoured guard is left (stage 3) |
| `swing` | `gates` (names per corridor) | stage 2: the x20 / x99 arches swap |
| `win` | | the last red falls |
| `loss` | `reason`: `front` / `timeout`, `margin` (reds left) | the red line reached the fort |

## 5. `result(s)` (when `s.over`)
```js
{ win, reason /* 'clear' | 'front' | 'timeout' */, time, margin /* reds left, 0 on a win */,
  stars /* 0..3 */, starConds: { clear, noSeize, goldRush, goldShare, goldStar, seized },
  A, peakA, first: { x20, x99, x999 } /* s of the first pass */, plugOpen, plugBlast, kills,
  // front telemetry (P1d, added): share of the run with the red edge below the gate row, the front at 30 s and 60 s
  // (null if the run ended before), at the end, a 2 Hz trace of f, and the red total at the start
  frontBelowShare, frontAt30, frontAt60, frontEnd, frontTrace, redStart, ... }
```
Stars (RULES-v2 2.1): 1 = clear; 2 = no gate seized; 3 = "gold rush": at least `goldStar` (0.60) of the landed bodies
were gold. Par time is not a star any more.

## 6. The gate row on the field
The red edge is at the gate row when `view().front.f` equals `K.OVERRUN` (read it from the state: `s.K.OVERRUN`;
0.25 since P1d, 0.30 before). Draw f in [OVERRUN, 1] across the courtyard and f in [0, OVERRUN] down the corridors.

## 7. Units and scale
Counts are bodies, exact integers (blue, reds, queues, plugs, squads). The stream is 18 bodies / s; every body count
is 3x the P1 6-bodies/s game (`K0.SCALE`), so per-second dynamics match P1. Stage data in `stages.js` is written in
P1 units and multiplied at `createStage` (do not read `STAGES` for counts; read `view()`).
