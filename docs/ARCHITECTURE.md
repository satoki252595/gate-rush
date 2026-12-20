# Gate Rush: Snow Line (v2) - architecture and module contracts

Design authority: `docs/GDD.md` (v4) plus the director's overrides below. UI language: Japanese.

## Director's overrides (take precedence over the GDD)
1. **Music = two real, human-made CC0/CC-BY loop files** (normal + pinch/fever) normalised to about -16 LUFS,
   decoded to AudioBuffers and looped sample-accurately, swappable via `public/audio/manifest.json`.
   Everything else in GDD 14 stays (crossfade with hysteresis, ducking, compressor/limiter, SFX list, 14.5 unlock rules).
2. **Crowds look like crowds (render-only; the sim stays untouched).** x20 = 20 visible soldiers; x99 = about 99 visible;
   x999 = 20 golden knights leading a flood of >= 600 little cosmetic soldiers pouring out over about 1.5 s and crashing
   into the red line as it is slammed back. The red horde reads as an army at every moment: several hundred red bodies
   visible once fronts are mid-field, and the massed horde visible waiting beyond the rim at t = 0.
   60 fps: instancing, no per-unit shadows/lights, DPR cap 2, automatic count degradation (safety valve).
3. **Look**: GDD 13 art bible, cute / bright / toy-like / readable; better than a hobby web game.
4. **Returning v1 players get v2**: `public/sw.js` at the same URL/scope as v1, deletes every old cache on activate,
   `skipWaiting` + `clients.claim` + `client.navigate(client.url)`; HTML network-first, hashed assets.

## Layout
```
src/sim/        sim.js + stages.js = byte-identical copies of the proven reference sim (balance contract).
                bots.js / run.js / ci.js = bot CI (npm run test:bots). sim.d.ts / stages.d.ts = typings.
src/render/     Three.js renderer. camera.ts = GDD 3.2 solver (pure; CI fixture in tests/camera.test.ts).
src/audio/      audio engine (music files + synthesised/sampled SFX, iOS unlock).
src/ui/         DOM: HUD, world labels, screens, toasts, styles.css.
src/game/       controller (fixed-step loop), events (sim-state diff), director (juice), storage, daily.
src/input/      relative-drag steering, flick / ring-tap FEVER, page hardening.
src/pwa/        service-worker registration.
public/         sw.js, manifest, icons, art (title key art, emblems), audio/ (manifest.json + loops + samples).
dev/            stand-alone harness pages for working on one module (not shipped).
design/         (not in git, U1) the 13.3 reference frame PNGs: made by dev/ref-frame.shoot.mjs, kept outside the repository.
tests/          vitest unit tests (*.test.ts); tests/render/ = headless render/occlusion checks; tests/sw/ = SW migration proof.
```

## Coordinates (everyone)
- SIM units: x lateral, lanes L1..L4 = [-6,-3],[-3,0],[0,3],[3,6], centres -4.5/-1.5/1.5/4.5. z up-field: cannon 0,
  muzzle 1.2, BREACH 2.0, gate row 3.8, SPRINT 6.0, walls 7.2/7.6/8.2, jackpot 9.0/9.4, RIM 16.5.
- Three.js world ("display"): `X = sim x`, `Y = up`, `Z = -0.7 * sim z` (ZK = 0.7 depth compression; up-field is -Z).
  Bodies are upright meshes (no squash). Heights (Y) are true units.
- Camera: perspective FOV 34, pitch 64, solved per viewport by `solveCamera(W, H, safeTop)` in `src/render/camera.ts`;
  `cameraPose(sol)` gives position/target. W = min(visualViewport width, 480) (the column), H = visualViewport height.
  Shake / FOV punch / dolly are additive offsets on the stored base pose, decayed to 0, cleared every frame.
- Sizes (GDD 3.5): at 375x549 the cannon row is 26.8 px/u, the rim 23.3 px/u.

## Module contracts

### Game events (`src/game/events.ts`, produced by diffing sim state every tick)
```ts
type GameEvent =
  | { type: 'shot'; n: number; x: number }
  | { type: 'gate'; lane: number; N: number; k: number; fever: boolean; x: number }     // k bodies out
  | { type: 'div'; lane: number; x: number }                                             // a /2 half ate/halved a body
  | { type: 'wallHit'; lane: number; wall: number; hp: number; hp0: number; dmg: number }
  | { type: 'wallCrack'; lane: number; wall: number; level: 1 | 2 }                      // crossed 66% / 33%
  | { type: 'wallBreak'; lane: number; wall: number }
  | { type: 'jackpotOpen'; lane: number; M: number }                                     // first charge consumed
  | { type: 'jackpotUse'; lane: number; M: number; used: number; ch: number; ch0: number; units: number }
  | { type: 'soldOut'; lane: number; M: number }
  | { type: 'redPop'; lane: number; d: number; x: number }                              // d = units removed
  | { type: 'frontPush'; lane: number; from: number; to: number }
  | { type: 'laneTier'; lane: number; tier: 0 | 1 | 2; prev: 0 | 1 | 2 }                // SAFE / WARN / DANGER
  | { type: 'breachStart' | 'breachEnd'; lane: number }
  | { type: 'heartLost'; hearts: number }
  | { type: 'surge' } | { type: 'rage'; mult: number }
  | { type: 'feverReady' } | { type: 'feverStart' } | { type: 'feverEnd' } | { type: 'stomp'; lane: number; dmg: number }
  | { type: 'laneCleared'; lane: number }
  | { type: 'win' | 'lose'; result: SimResult };
```

### Audio (`src/audio/index.ts`, default export or named `createAudio()`)
```ts
interface AudioEngine {
  /** Call synchronously inside the pointerup/click handler of a real user gesture (title tap, resume tap, speaker tap). */
  unlock(): void;
  readonly status: 'on' | 'muted' | 'off';            // 'off' = AudioContext not running
  onStatus(cb: (s: 'on' | 'muted' | 'off') => void): void;
  setMuted(m: boolean): void;                         // persisted by the caller in grs3.mute
  startMusic(): void; stopMusic(fadeS?: number): void;
  /** every frame during play; the engine owns the 3 s hysteresis and beat-aligned crossfade */
  update(dt: number, s: { fever: boolean; danger: boolean }): void;
  sfx(name: SfxName, o?: { n?: number; tier?: number; frac?: number; pitch?: number; star?: 1 | 2 | 3 }): void;
  duck(seconds?: number): void;                       // -6 dB music for 1 s on stings
  lowpassDip(seconds?: number): void;
  setPaused(p: boolean): void;                        // pause menu: music ducked to 30 %, SFX off
  onHidden(): void; onVisible(): void;                // visibilitychange handling (14.5)
  debug(): { state: string; currentTime: number; track: string; buffers: string[]; playing: boolean };
  credits(): { title: string; author: string; url: string; licence: string }[];
}
type SfxName = 'ui_tap' | 'game_start' | 'shot' | 'gate' | 'gate_div' | 'jackpot_x20' | 'jackpot_x99' | 'jackpot_x999'
  | 'snow_hit' | 'snow_crack' | 'snow_break' | 'red_pop' | 'front_push' | 'sprint_warn' | 'siren' | 'breach'
  | 'heart_lost' | 'surge_horn' | 'rage_horn' | 'fever_ready' | 'fever_start' | 'giant_stomp' | 'boss_roar'
  | 'boss_regen' | 'lane_clear' | 'win_sting' | 'lose_sting' | 'star_pop' | 'upgrade_pick' | 'countup_tick';
```

### Renderer (`src/render/renderer.ts`)
```ts
class GameRenderer {
  constructor(canvas: HTMLCanvasElement);
  resize(cssW: number, cssH: number, safeTop: number): void;   // runs solveCamera, DPR cap 2
  setStage(stageId: 1|2|3|4|5, params: StageParams, hat: number /* -1 none, 0..4 */): void;
  render(v: RenderView, dtReal: number): void;
  project(x: number, y: number, simZ: number): { x: number; y: number; s: number };  // CSS px in the canvas
  drawnFront(lane: number): number;          // eased front sim-z actually drawn (labels follow it)
  fx: { shake(amp: number, dur: number): void; fovPunch(deg: number, dur: number): void; dolly(frac: number, dur: number): void;
        flash(color: string, dur: number): void; event(e: GameEvent): void /* particles, floods, pops in 3D */ };
  stats(): { fps: number; instances: Record<string, number>; quality: number };
}
interface RenderView {
  t: number; stageId: number; cannonX: number; firing: boolean; touch: boolean; face: 'normal'|'fire'|'worried'|'hurt'|'cheer'|'sad';
  meter: number; meterCap: number; ready: boolean; fever: boolean; feverT: number;
  activeLane: number;                         // lane under the cannon (lit stripe + beam)
  bodies: { n: number; id: Uint32Array; x: Float32Array; z: Float32Array; w: Uint16Array; fev: Uint8Array };  // interpolated
  lanes: { m: number; m0: number; f: number; cleared: boolean; tier: 0|1|2; breached: boolean;
           walls: { hp: number; hp0: number; z: number; live: boolean }[];
           jp: { M: number; ch: number; ch0: number; z: number; live: boolean; open: boolean } | null;
           gateX: number; gateHW: number; N: number; split: number /* 0 or +-1 good side */ }[];
  surge: boolean; rage: number;               // rage multiplier or 0
  timeScale: number;                          // presentation slow-mo (1 = normal)
  over: null | 'win' | 'lose';
}
```

### UI (`src/ui/index.ts`)
DOM layers inside `#app`: `<canvas id="game">`, `<div id="labels">` (world-space labels), `<div id="hud">`, `<div id="screens">`.
```ts
interface UI {
  hud: { update(h: HudState): void; show(on: boolean): void };
  labels: {                                   // world-space DOM labels, positioned by the controller each frame (CSS px)
    lanePill(i: number, o: { x: number; y: number; value: number; visible: boolean; flash?: boolean; regen?: boolean }): void;
    chain(i: number, o: { x: number; y: number; text: string; visible: boolean; hot?: boolean }): void;
    wall(i: number, o: { x: number; y: number; hp: number; hp0: number; visible: boolean; overrun?: boolean }): void;
    jackpot(i: number, o: { x: number; y: number; text: string; visible: boolean }): void;
    pop(text: string, x: number, y: number, style: 'gate'|'div'|'plus'|'big'|'gold'|'red'): void;
    banner(text: string, style: 'fever'|'surge'|'rage'|'soldout'|'x999'|'stage'|'hint', dur?: number): void;
    hint(id: string, o: { x: number; y: number; text?: string; icon?: string; visible: boolean }): void;
    ghostThumb(o: { mode: 'off'|'press-drag'|'drag-to'; fromX?: number; toX?: number; y?: number }): void;
  };
  screens: { title(...); stageSelect(...); pause(...); win(...); lose(...); resume(...); toast(text: string, ms?: number): void; };
}
interface HudState {
  hearts: number; heartsMax: number; horde: number; hordeMax: number;
  lanes: { tier: 0|1|2; frac: number /* front distance: 1 = rim, 0 = breach */; cleared: boolean }[];
  marker: number /* cannon x in sim units, -6..6 */; sound: 'on'|'muted'|'off';
}
```
Screen callbacks are invoked SYNCHRONOUSLY from inside the DOM pointerup/click listener so the controller can unlock audio.

### Persistence (`src/game/storage.ts`)
localStorage key `grs3` = `{v:3, stars[5], bestTime[5], bestScore[5], mute, seenHints{}, hats[5], hat, dailyBest{date,score}, dailyStreak{date,count}, audioHintSeen}`, try/catch, in-memory fallback.

## Rules for every contributor
- Do not edit `src/sim/sim.js` or `src/sim/stages.js`. Any change needs the full bot CI (`npm test`) green afterwards.
- Do not commit (the integrator commits). Stay inside your owned paths; ask before touching others.
- No secrets, no personal data, no large binaries in git. QA evidence goes to `$GR_QA_DIR` (default `.scratch/gamebot-qa/v2/`,
  git-ignored); never to `/tmp`.
- Third-party assets only with a verified CC0 / CC-BY licence, credited in `CREDITS.md`.
- Never run `xcrun`, `xcodebuild`, `sudo`, `safaridriver`; never use shell heredocs (use files); there is no `timeout` binary.
  The iOS Simulator is used only by the integrator.
