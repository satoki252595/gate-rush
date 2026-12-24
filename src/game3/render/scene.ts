// Gate Rush v3: the picture of the real game. Everything on the field is drawn from the sim state of the current tick
// (src/sim3 via Session3) interpolated toward the next one; the per-tick events only start effects (fans, debris,
// flashes, banners). Built from the P0b diorama (camera solver, castle, gates, plugs, cart, crowds).
import * as THREE from 'three';
import { shared } from '../../render/materials';
import { Particles, PK, type Trails } from '../../render/particles';
import { Crowd } from '../../render/crowd';
import { buildSoldier } from '../../render/models/soldier';
import { PAL } from '../../render/palette';
import { disposeTree, keep } from '../../render/dispose';
import { paintedTexture } from './canvases';
import { FONT } from '../../render/textures';
import * as L from './layout';
import { PLUG_Z0 } from './layout';
import { solve, evaluate, CANNON_Z, CANNON_TRAVEL, CORR_X, CART_HW, CART_H, CART_HD, RING_R, BOARD_W, BOARD_H, BOARD_Y, BOARD_TILT, INNER_HALF, SHAKE_MAX, DIV_X, CORR_NEAR, POST_H, bottomBand, FLAG_TOP_C, FLAG_TOP_S, SIDE_TOWER_X, CASTLE_TOP, type Solution } from './layout';
import { buildFloor, buildSkyCard, buildScenery, buildWalls, buildCastle, buildFort, setTheme, THEME, LANTERNS, WALL_H_CORR, type Castle } from './art';
import { buildGates, buildTakenFlags, boardTextures, Plugs, GATE_COL, type Gates } from './gates';
import { Cart } from './cart';
import { RedHorde, BlueArmy, BLUE_SCALE, STREAM_SCALE, RED_SCALE, type Extra, type SquadView } from './crowds';
import { Ribbon, streamTrails } from './fx';
import { frontZ, drawnFrontZ, dangerOf, fortZ, redDepth, danger, glowPhase, goldOnArrival, queueRing, streamPos, fmt } from '../view';
import type { Session3, Ev } from '../session';
import { HZ, STAGES, type SimView } from '../sim3-bridge.js';

THREE.ColorManagement.enabled = false;
/** U1 A4: stage 2's swap is announced this long before it happens (session.ts emits swingWarn then) */
export const SWING_WARN_S = 3;

interface Env { amp: number; dur: number; t: number }
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function envK(e: Env): number {
  if (e.t >= e.dur) return 0;
  const u = e.t / e.dur;
  return u < 0.2 ? Math.sin((u / 0.2) * Math.PI * 0.5) : 1 - ease((u - 0.2) / 0.8);
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const R = Math.random;

interface World {
  e: number; pitch: number; theme: number;
  root: THREE.Group; castle: Castle; gates: Gates; plugs: Plugs; cart: Cart;
  red: RedHorde; blue: BlueArmy; parts: Particles; trails: Trails; ribbon: Ribbon; fort: THREE.Group; crew: Crowd;
  chips: THREE.InstancedMesh; giant: Crowd; reticle: THREE.Mesh; lanternGlow: THREE.InstancedMesh | null;
  /** P2b 8: a soft light on the floor of the corridor the cannon fires into (per corridor, faded in/out) */
  lanes: THREE.ShaderMaterial[];
  /** U1 A2: the enemy's flag on a taken gate's arch (per corridor) */
  flags: THREE.Group[];
}

interface Loose { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; kind: 'plink' | 'bounce'; hit: boolean; gold: boolean }

/** what the game tells the picture about this frame, besides the session */
export interface DrawOpts { firing: boolean; started: boolean; danger: number }

export class Scene3 {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(34, 0.68, 1, 220);
  readonly time = shared.uTime;
  w!: World;
  sol!: Solution;
  pageW = 0;
  pageH = 0;
  stageId = 1;
  readonly textFrac = Math.min(...boardTextures().map((b) => b.textFrac));
  // camera rig
  private basePos = new THREE.Vector3();
  private baseTgt = new THREE.Vector3();
  private baseFov = 34;
  private shakes: Env[] = [];
  private punch: Env = { amp: 0, dur: 1, t: 1 };
  private dollyE: Env = { amp: 0, dur: 1, t: 1 };
  private rigT = 0;
  shakeNow: [number, number] = [0, 0];
  // effects state
  /** real-time seconds the sim is frozen for (only the 2-3 biggest beats) */
  hitstop = 0;
  private castleShake = 0;
  private towerRock = 0;
  private glowK = 0;
  private flagFall = 0;
  /** P2e B5: the red total last frame (front-line puffs), and the puff accumulator */
  private lastRedTotal = -1;
  private puffAcc = 0;
  /** P2f B5: FEVER is running (the gate labels flash less often) */
  private feverNow = false;
  private doorT = -1;
  speedK = 0;
  private impacts: { t: number; power: number }[] = [];
  private clock = 0;
  private typeX: number[] = [CORR_X[0], CORR_X[1], CORR_X[2]];
  private typeFrom: number[] = [CORR_X[0], CORR_X[1], CORR_X[2]];
  private typeTo: number[] = [CORR_X[0], CORR_X[1], CORR_X[2]];
  private swingT = 1;
  private swingFlash = 0;
  private sqAt = [-99, -99, -99];
  /** U1 A2: the taken gate's flag: 0 down .. 1 planted (real time), per corridor */
  private flagK = [0, 0, 0];
  private hornAt = [-99, -99, -99];
  private emitAt = [-99, -99, -99];
  private giantT = -1;
  private loose: Loose[] = [];
  private flickWas = [false, false, false];
  private overT = -1;
  private winT = -1;
  /** chime requests for the director (telegraph flicker edges): corridor + progress 0..1 */
  readonly teleChimes: number[] = [];
  private readonly chipM = new THREE.Matrix4();
  /** U1.1 B5: the renderer's pixel ratio, shared by stage 3's snow flakes (their size is in drawing-buffer pixels) */
  private readonly snowScale = { value: Math.min(window.devicePixelRatio || 1, 2) };
  /** U1 A5: the gold chip of each corridor's stream: x, y, z (eased) and its fade 0..1 */
  private chipPos = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  private readonly crewModel = buildSoldier('blue');
  private readonly giantModel = buildSoldier('blue');
  // DOM labels
  private popAcc = [0, 0, 0];
  private popGold = [false, false, false];
  private popNext = [0, 0, 0];
  private popEl: (HTMLElement | null)[] = [null, null, null];
  private mouthEl: (HTMLElement | null)[] = [null, null, null];
  private seizedEl: (HTMLElement | null)[] = [null, null, null];
  quiet = false;
  /** P2d: corridors whose golden gate is NOT drawn (the practice: a glow on the only open gate teaches nothing and pins
   *  a glow-chaser there); the sim still pays its gold */
  glowHide: boolean[] = [false, false, false];
  /** R1.1: the FEVER aim ring drawn faint (the practice's FEVER step, until the first pop) */
  reticleCalm = false;
  /** what a gold body is worth (the sim's glow.mult), for the in-flight chip */
  goldMult = 3;
  /** courtyard floor z hidden behind the boards (solved per layout) */
  occZ = -3;
  /** the red edge as drawn this frame, and the danger it means (0..1, smoothed) */
  drawnZ = 0;
  dangerK = 0;
  private zHist: { t: number; z: number }[] = [];

  constructor(readonly canvas: HTMLCanvasElement, readonly labels: HTMLElement, readonly hudEl: HTMLElement, readonly stageEl: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.gl.setClearColor('#87BFE8');
    shared.uFogNear.value = 3;
    shared.uFogFar.value = 17;
  }

  // ------------------------------------------------------------------ world
  private buildWorld(e: number, pitch: number): World {
    // (a stage may borrow another stage's look: the practice stage 0 is drawn like stage 1)
    const look = (STAGES as Record<number, { look?: number }>)[this.stageId]?.look ?? this.stageId;
    const th = setTheme(look);
    this.gl.setClearColor(th.clear);
    shared.uFogColor.value.set(th.fog);
    shared.uFogMax.value = th.fogMax;
    shared.uDirColor.value.set(th.light);
    const root = new THREE.Group();
    root.add(buildSkyCard(pitch), buildFloor(), buildScenery(), buildWalls());
    const castle = buildCastle(pitch);
    root.add(castle.group);
    const gates = buildGates(this.time, pitch);
    root.add(gates.group);
    const plugs = new Plugs(root);
    const cart = new Cart(this.time, pitch);
    cart.group.position.set(0, 0, CANNON_Z);
    root.add(cart.group);
    const red = new RedHorde(this.gl, pitch, root, fortZ());
    const blue = new BlueArmy(this.gl, pitch, root, fortZ());
    const parts = new Particles(900);
    const trails = streamTrails();
    const ribbon = new Ribbon(this.time);
    const fort = buildFort();
    const crew = new Crowd(this.crewModel, 8, { outlineColor: PAL.navy, outlineWidth: 0.07, bob: { freq: 9, amp: 0.18, tilt: 0.14 }, shadow: false, tint: '#FFC93C' });
    const giant = new Crowd(this.giantModel, 1, { outlineColor: '#8A4B00', outlineWidth: 0.05, bob: { freq: 4, amp: 0.1, tilt: 0.05 }, shadow: { alpha: 0.35 }, tint: '#FFC93C' });
    // (U1 A5) ONE chip per gold stream (at most three), big enough to read (the text about 17 px at 375 px): the old one
    // per gold body was a cloud of 9 px "x4"s
    const chips = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.5, 1.45), new THREE.MeshBasicMaterial({ map: chipTexture(this.goldMult), transparent: true, depthWrite: false, depthTest: false }), 3);
    chips.count = 0; chips.frustumCulled = false; chips.renderOrder = 20;
    const reticle = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.ShaderMaterial({
      vertexShader: RET_VS, fragmentShader: RET_FS, transparent: true, depthWrite: false, depthTest: false, uniforms: { uTime: this.time, uOn: { value: 0 } },
    }));
    reticle.rotation.x = -Math.PI / 2;
    reticle.renderOrder = 19;
    reticle.frustumCulled = false;
    let lanternGlow: THREE.InstancedMesh | null = null;
    if (th.lanterns && LANTERNS.length) {
      lanternGlow = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.ShaderMaterial({
        vertexShader: RET_VS, fragmentShader: LANTERN_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: this.time },
      }), LANTERNS.length);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-(pitch * Math.PI) / 180, 0, 0)); // facing the camera
      LANTERNS.forEach((p, i) => lanternGlow!.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p[0], p[1], p[2]), q, new THREE.Vector3(1, 1, 1))));
      lanternGlow.renderOrder = 9;
      root.add(lanternGlow);
    }
    const lanes: THREE.ShaderMaterial[] = [];
    for (let c = 0; c < 3; c++) {
      const len = CORR_NEAR + 0.3 - (L.GATE_Z + 0.2);
      const g = new THREE.PlaneGeometry(3.5, len);
      g.rotateX(-Math.PI / 2);
      const uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); // uv.y 0 at the cannon end, 1 at the gate
      const m = new THREE.ShaderMaterial({
        vertexShader: RET_VS, fragmentShader: LANE_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: this.time, uOn: { value: 0 } },
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(CORR_X[c], 0.03, (CORR_NEAR + 0.3 + L.GATE_Z + 0.2) / 2);
      mesh.renderOrder = 0;
      root.add(mesh);
      lanes.push(m);
    }
    const flags = buildTakenFlags();
    root.add(...flags);
    // (U1 A4) the ice night: snow falls over the castle and the field (one draw call, moved by the shader)
    if (th.snowfall) root.add(snowfall(this.time, this.snowScale));
    root.add(parts.mesh, trails.mesh, ribbon.mesh, fort, crew.group, giant.group, chips, reticle);
    return { e, pitch, theme: this.stageId, root, castle, gates, plugs, cart, red, blue, parts, trails, ribbon, fort, crew, chips, giant, reticle, lanternGlow, lanes, flags };
  }

  /** (re)build the world for a stage attempt: fresh plugs, door, flags; effects cleared */
  setStage(stageId: number): void {
    this.stageId = stageId;
    if (this.w) { this.scene.remove(this.w.root); disposeTree(this.w.root); }
    this.w = this.buildWorld(this.sol.e, this.sol.pitch);
    this.scene.add(this.w.root);
    this.placeFort();
    this.resetFx();
  }

  resetFx(): void {
    this.hitstop = 0; this.castleShake = 0; this.towerRock = 0; this.glowK = 0; this.flagFall = 0; this.doorT = -1; this.speedK = 0; this.lastRedTotal = -1; this.puffAcc = 0;
    this.impacts.length = 0; this.loose.length = 0; this.giantT = -1; this.overT = -1; this.winT = -1;
    this.shakes = []; this.punch.t = this.punch.dur; this.dollyE.t = this.dollyE.dur;
    this.typeX = [CORR_X[0], CORR_X[1], CORR_X[2]]; this.typeFrom = this.typeX.slice(); this.typeTo = this.typeX.slice(); this.swingT = 1; this.swingFlash = 0;
    this.sqAt.fill(-99); this.flagK.fill(0); this.hornAt.fill(-99); this.emitAt.fill(-99); this.popAcc.fill(0); this.popNext.fill(0);
    this.flickWas.fill(false);
    for (const cp of this.chipPos) cp[3] = 0;
    this.feverAcc = 0; this.feverNext = 0; this.feverGold = false; this.feverWas = false; this.popHold = 0;
    this.dangerK = 0; this.zHist.length = 0;
    for (const el of Array.from(this.labels.children)) el.remove();
    this.mouthEl.fill(null); this.seizedEl.fill(null); this.popEl.fill(null); this.feverEl = null; this.swapEl = null;
    this.w.blue.reset();
  }

  // ------------------------------------------------------------------ page size + camera solve
  readViewport(): [number, number] {
    const vv = window.visualViewport;
    return [Math.round(vv ? vv.width : window.innerWidth), Math.round(vv ? vv.height : window.innerHeight)];
  }
  /** returns true when the world was rebuilt (depth / pitch changed) */
  layout(app: HTMLElement, force = false, onRebuild?: () => void): boolean {
    const [vw, vh] = this.readViewport();
    app.style.width = vw + 'px';
    app.style.height = vh + 'px';
    const W = Math.min(vw, 480), H = vh;
    if (!force && W === this.pageW && H === this.pageH) return false;
    this.pageW = W; this.pageH = H;
    // (P2g B2) the short-page CSS follows the solver's own rounded height, never a media query of its own
    app.classList.toggle('short', H < L.SHORT_H);
    this.sol = solve(W, H, this.textFrac);
    let rebuilt = false;
    if (!this.w || this.w.e !== this.sol.e || this.w.pitch !== this.sol.pitch) {
      if (this.w) { this.scene.remove(this.w.root); disposeTree(this.w.root); }
      this.w = this.buildWorld(this.sol.e, this.sol.pitch);
      this.scene.add(this.w.root);
      rebuilt = true;
    }
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.snowScale.value = this.gl.getPixelRatio(); // (U1.1 B5: stage 3's snow flakes)
    this.gl.setSize(W, H, false);
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
    this.camera.aspect = W / H;
    this.baseFov = this.sol.fov;
    const p = (this.sol.pitch * Math.PI) / 180;
    this.basePos.set(0, this.sol.D * Math.sin(p), this.sol.tz + this.sol.D * Math.cos(p));
    this.baseTgt.set(0, 0, this.sol.tz);
    this.applyRig(0);
    this.placeFort();
    this.solveOcclusion();
    if (rebuilt) { this.resetFx(); onRebuild?.(); }
    return rebuilt;
  }
  travelPerU(): number { return this.sol.sCannon; }

  /** the courtyard floor line hidden by the boards: the floor z whose screen y equals the boards' top edge (+6 px) */
  private solveOcclusion(): void {
    let yTop = 1e9;
    for (const gx of CORR_X) yTop = Math.min(yTop, this.projectPx(this.boardPt(gx, 0, BOARD_H / 2)).y);
    let z = L.GATE_Z;
    for (; z > L.CASTLE_Z + 2; z -= 0.05) if (this.projectPx(new THREE.Vector3(0, 0, z)).y <= yTop - 6) break;
    this.occZ = z;
  }
  /** the parapet sits in the thumb band: its top edge just above the FEVER gauge band */
  private placeFort(): void {
    const want = this.pageH - bottomBand(this.pageH) + 2;
    let best = CANNON_Z + 2.5, bd = 1e9;
    for (let z = CANNON_Z + 1.8; z < 16; z += 0.05) {
      const y = this.projectPx(new THREE.Vector3(0, 0.62, z)).y;
      const d = Math.abs(y - want);
      if (d < bd) { bd = d; best = z; }
    }
    this.w.fort.position.z = best;
  }

  // ------------------------------------------------------------------ camera rig (additive shake / FOV punch / dolly)
  /** finish every camera envelope at once (after a debug fast-forward) */
  settleRig(): void { this.shakes = []; this.punch.t = this.punch.dur; this.dollyE.t = this.dollyE.dur; this.applyRig(0); }
  shake(amp: number, dur: number): void { this.shakes.push({ amp: Math.min(amp, SHAKE_MAX), dur, t: 0 }); if (this.shakes.length > 5) this.shakes.shift(); }
  fovPunch(deg: number, dur: number): void { this.punch = { amp: Math.max(0, deg), dur, t: 0 }; }
  dolly(frac: number, dur: number): void { this.dollyE = { amp: Math.max(0, frac), dur, t: 0 }; }
  applyRig(dt: number): void {
    const cam = this.camera;
    this.rigT += dt;
    for (const s of this.shakes) s.t += dt;
    this.shakes = this.shakes.filter((s) => s.t < s.dur);
    this.punch.t += dt; this.dollyE.t += dt;
    const pos = this.basePos.clone(), tgt = this.baseTgt.clone();
    const dl = this.dollyE.amp * envK(this.dollyE);
    if (dl) pos.addScaledVector(pos.clone().sub(tgt), dl);
    let sx = 0, sy = 0;
    for (const s of this.shakes) {
      const a = s.amp * (1 - s.t / s.dur);
      const ph = this.rigT * 47 + s.dur * 13;
      sx += a * Math.sin(ph); sy += a * 0.75 * Math.sin(ph * 1.37 + 1.1);
    }
    sx = THREE.MathUtils.clamp(sx, -SHAKE_MAX, SHAKE_MAX);
    sy = THREE.MathUtils.clamp(sy, -SHAKE_MAX * 0.75, SHAKE_MAX * 0.75);
    this.shakeNow = [sx, sy];
    // (U1.1 A2) the same pose without the shake: the gate tags are FITTED from it (their size and form), only placed with
    // the shaken one - a hit, win or castle shake no longer re-fits them
    const calm = this.calmCam;
    calm.position.copy(pos);
    calm.up.set(0, 1, 0);
    calm.lookAt(tgt);
    pos.x += sx; tgt.x += sx; pos.y += sy; tgt.y += sy;
    cam.position.copy(pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(tgt);
    cam.fov = this.baseFov + this.punch.amp * envK(this.punch);
    cam.aspect = this.pageW / this.pageH;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    calm.fov = cam.fov; calm.aspect = cam.aspect;
    calm.updateProjectionMatrix();
    calm.updateMatrixWorld(true);
  }
  /** U1.1 A2: the camera's pose without the shake (dolly and FOV punch included) */
  private readonly calmCam = new THREE.PerspectiveCamera(34, 0.68, 1, 220);

  private tmpV = new THREE.Vector3();
  projectPx(v: THREE.Vector3, cam: THREE.Camera = this.camera): { x: number; y: number } {
    this.tmpV.copy(v).project(cam);
    return { x: ((this.tmpV.x + 1) / 2) * this.pageW, y: ((1 - this.tmpV.y) / 2) * this.pageH };
  }
  /** screen x of corridor c at the cannon's row (where a finger would steer to aim at it) */
  corridorPx(c: number): { x: number; y: number } { const p = this.projectPx(new THREE.Vector3(CORR_X[c], 0.3, CANNON_Z)); return { x: p.x, y: p.y }; }
  /** P2e A4: the thing a drag lesson points at - the front of the corridor's snow (where its plug faces the cannon) */
  /** R1: the top of a corridor's gate plate (CSS px): the squad pointer's arrow points down at it from above */
  gateTopPx(c: number): { x: number; y: number } { const p = this.projectPx(this.boardPt(CORR_X[c], 0, BOARD_H / 2)); return { x: p.x, y: p.y }; }
  corridorTargetPx(c: number): { x: number; y: number } { const p = this.projectPx(new THREE.Vector3(CORR_X[c], 0.7, PLUG_Z0 + 0.25)); return { x: p.x, y: p.y }; }
  /** the corridor the cart stands in (-1 over a wall band) */
  cannonCorridor(): number { const x = this.w ? this.w.cart.x : 0; return CORR_X.findIndex((cx) => Math.abs(x - cx) < 1.5); }
  cannonPx(): { x: number; y: number } { const p = this.projectPx(new THREE.Vector3(this.w ? this.w.cart.x : 0, 0.3, CANNON_Z)); return { x: p.x, y: p.y }; }

  // ------------------------------------------------------------------ DOM labels
  /** a gate pop with the real number (emissions of one gate inside 0.25 s are summed into one label) */
  private pop(c: number, n: number, gold: boolean, big: boolean): void {
    // (U1 A5) while FEVER runs every gate pays at once: one sum over the middle gate instead of three piled pops
    if (this.feverNow) { this.feverAcc += n; this.feverGold = this.feverGold || gold; return; }
    this.popAcc[c] += n;
    this.popGold[c] = this.popGold[c] || gold;
    if (big) this.popNext[c] = this.popHold; // (a jackpot shows at once - but never under FEVER's last sum)
  }
  /** U1 A5: FEVER's summed pop (bodies since the last one), when the next may show, whether gold was in it */
  private feverAcc = 0;
  private feverWas = false;
  /** U1 A5: the gates' own pops wait until then (FEVER's last summed pop is still up) */
  private popHold = 0;
  private feverNext = 0;
  private feverGold = false;
  /** U1 A5: the gate the game's gold arrow stands over (-1 none): its pop rises above the arrow, never under it */
  arrowC = -1;
  /** gate pops (P2b): each gate's pop rises above its own arch INSIDE its own column (half way to the neighbours),
   *  shrunk to fit at its peak scale; a new pop of a gate replaces the one still showing, so pops never stack */
  private flushPops(now: number): void {
    const ys = POST_H + 2.0;
    const gxs = CORR_X.map((gx) => this.projectPx(new THREE.Vector3(gx, ys, L.GATE_Z)).x);
    // (U1 A5) the hand-over: FEVER starting takes the gates' own pops off (what they had gathered goes into the sum);
    // FEVER ending lets the sum's last pop finish before the gates' own pops come back
    if (this.feverNow !== this.feverWas) {
      this.feverWas = this.feverNow;
      const tail = !this.feverNow && (!!this.feverEl || this.feverAcc > 0);
      if (!this.feverNow) this.feverNext = Math.min(this.feverNext, now); // (what FEVER still gathered shows now)
      for (let c = 0; c < 3; c++) {
        if (this.feverNow) { this.feverAcc += this.popAcc[c]; this.feverGold = this.feverGold || this.popGold[c]; this.popAcc[c] = 0; this.popGold[c] = false; this.popEl[c]?.remove(); this.popEl[c] = null; }
        else if (tail) this.popNext[c] = Math.max(this.popNext[c], now + 0.65);
      }
      this.popHold = tail ? now + 0.65 : 0;
    }
    if (this.feverAcc > 0 && now >= this.feverNext) this.feverPop(now, gxs);
    for (let c = 0; c < 3; c++) {
      if (this.popAcc[c] <= 0 || now < this.popNext[c]) continue;
      const n = this.popAcc[c], gold = this.popGold[c];
      this.popAcc[c] = 0; this.popGold[c] = false;
      const big = n >= 999;
      // (P2f B5) fewer label flashes while FEVER runs (three gates pay at once next to the FEVER banner)
      this.popNext[c] = now + (big ? 0.6 : this.feverNow ? 0.55 : 0.28);
      if (this.quiet) continue;
      this.popEl[c]?.remove();
      const el = document.createElement('div');
      el.className = 'pop ' + (gold ? 'gold' : big ? 'big' : 'g' + c);
      el.dataset.gate = String(c);
      el.textContent = '+' + fmt(n);
      this.labels.appendChild(el);
      this.popEl[c] = el;
      const colL = c === 0 ? 2 : (gxs[c - 1] + gxs[c]) / 2 + 2;
      const colR = c === 2 ? this.pageW - 2 : (gxs[c] + gxs[c + 1]) / 2 - 2;
      const peak = big ? 1.15 : 1.12;
      let wd = el.offsetWidth || 40;
      if (wd * peak > colR - colL) {
        const fs = parseFloat(getComputedStyle(el).fontSize) || 24;
        el.style.fontSize = Math.max(16, Math.floor((fs * (colR - colL)) / (wd * peak))) + 'px';
        wd = el.offsetWidth || wd;
      }
      const crown = this.projectPx(new THREE.Vector3(CORR_X[c], ys + 0.2, L.GATE_Z));
      const x0 = Math.max(colL + (wd * (peak - 1)) / 2, Math.min(colR - wd - (wd * (peak - 1)) / 2, gxs[c] - wd / 2));
      // (U1 A5) clear of the arch (6 px over its crown), and over the gold arrow when the arrow stands on this gate
      let y0 = Math.max(150, crown.y - el.offsetHeight - 6);
      if (this.arrowC === c) y0 = Math.max(56, Math.min(y0, this.gateTopPx(c).y - 52 - el.offsetHeight - 4));
      // (U1 A4) stage 2's swap arc over the left and centre arches: their pops rise above it
      if (this.swapTop !== null && c < 2) y0 = Math.max(56, Math.min(y0, this.swapTop - el.offsetHeight - 2));
      const dur = big ? 900 : 560;
      el.style.transformOrigin = '50% 100%';
      const anim = el.animate([
        { transform: `translate(${x0}px, ${y0 + 6}px) scale(0.6)`, opacity: 0 },
        { transform: `translate(${x0}px, ${y0 - 2}px) scale(${peak})`, opacity: 1, offset: 0.16 },
        { transform: `translate(${x0}px, ${y0 - 10}px) scale(1)`, opacity: 1, offset: 0.7 },
        { transform: `translate(${x0}px, ${y0 - 16}px) scale(1)`, opacity: 0 },
      ], { duration: dur, easing: 'ease-out' });
      anim.onfinish = () => { el.remove(); if (this.popEl[c] === el) this.popEl[c] = null; };
    }
  }
  /** U1 A5: FEVER's one summed pop, over the middle gate and higher than the gates' own pops (clear of every arch) */
  private feverPop(now: number, gxs: number[]): void {
    const n = this.feverAcc, gold = this.feverGold;
    this.feverAcc = 0; this.feverGold = false;
    this.feverNext = now + 0.5;
    if (this.quiet) return;
    this.feverEl?.remove();
    const el = document.createElement('div');
    el.className = 'pop fsum' + (gold ? ' gold' : '');
    el.dataset.gate = 'fever';
    el.textContent = '+' + fmt(n);
    this.labels.appendChild(el);
    this.feverEl = el;
    const wd = el.offsetWidth || 80, ht = el.offsetHeight || 40;
    let top = 1e9;
    for (const gx of CORR_X) top = Math.min(top, this.projectPx(new THREE.Vector3(gx, POST_H + 2.4, L.GATE_Z)).y);
    const x0 = Math.max(4, Math.min(this.pageW - wd - 4, gxs[1] - wd / 2));
    const y0 = Math.max(130, top - ht - 14);
    el.style.transformOrigin = '50% 100%';
    const anim = el.animate([
      { transform: `translate(${x0}px, ${y0 + 8}px) scale(0.6)`, opacity: 0 },
      { transform: `translate(${x0}px, ${y0}px) scale(1.12)`, opacity: 1, offset: 0.15 },
      { transform: `translate(${x0}px, ${y0 - 8}px) scale(1)`, opacity: 1, offset: 0.75 },
      { transform: `translate(${x0}px, ${y0 - 14}px) scale(1)`, opacity: 0 },
    ], { duration: 620, easing: 'ease-out' });
    anim.onfinish = () => { el.remove(); if (this.feverEl === el) this.feverEl = null; };
  }
  private feverEl: HTMLElement | null = null;
  /** U1 A4: stage 2's swap cue - an arc with an arrowhead at each end over the two arches that will trade places. It
   *  appears with the warning (SWING_WARN_S before the swap) and fills from both ends toward its top as the swap comes
   *  (full = now); at the swap it flashes and fades while the plates slide. */
  private swapEl: HTMLElement | null = null;
  private swapGo = -1;
  private swapGeo = '';
  private swapLen = 100;
  /** the swap arc's top on the page while it is up (null: not up) */
  private swapTop: number | null = null;
  private swapArc(s: Session3['s'], now: number): void {
    const left = s.p.swing && !s.over ? (s.swingNext - s.tick) / HZ : 99;
    const coming = left <= SWING_WARN_S;
    const going = this.swapGo >= 0 && now - this.swapGo < 0.9;
    if (!coming && !going) { this.swapTop = null; if (this.swapEl) { this.swapEl.remove(); this.swapEl = null; this.swapGeo = ''; } return; }
    let el = this.swapEl;
    if (!el) {
      el = document.createElement('div');
      el.className = 'swap';
      el.innerHTML = '<svg><path class="o"/><path class="t"/><path class="f"/><path class="h o"/><path class="h t"/></svg>';
      this.labels.appendChild(el);
      this.swapEl = el;
      this.swapGeo = '';
    }
    // the ends just over the two crowns (corridors 0 and 1: stage 2 swings the left and centre arches)
    const a0 = this.projectPx(new THREE.Vector3(CORR_X[0], POST_H + 2.35, L.GATE_Z)), a1 = this.projectPx(new THREE.Vector3(CORR_X[1], POST_H + 2.35, L.GATE_Z));
    const pad = 12, hgt = Math.max(26, Math.min(40, (a1.x - a0.x) * 0.32));
    const wpx = a1.x - a0.x + 2 * pad, x0 = a0.x - pad, y0 = Math.min(a0.y, a1.y) - hgt - 6;
    this.swapTop = y0 - 4;
    const geo = `${Math.round(wpx)}|${Math.round(hgt)}`;
    if (geo !== this.swapGeo) {
      this.swapGeo = geo;
      const svg = el.firstElementChild as SVGSVGElement;
      const W = Math.round(wpx), H = Math.round(hgt + 8);
      svg.setAttribute('width', String(W)); svg.setAttribute('height', String(H)); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const L0 = pad, R0 = W - pad, B = H - 4, T = 6;
      const arc = `M${L0} ${B} C ${L0} ${T}, ${R0} ${T}, ${R0} ${B}`;
      const heads = `M${L0 - 7} ${B - 9} L${L0} ${B} L${L0 + 7} ${B - 9} M${R0 - 7} ${B - 9} L${R0} ${B} L${R0 + 7} ${B - 9}`;
      const ps = svg.querySelectorAll('path');
      ps[0].setAttribute('d', arc); ps[1].setAttribute('d', arc); ps[2].setAttribute('d', arc); ps[3].setAttribute('d', heads); ps[4].setAttribute('d', heads);
      let len = wpx * 1.3;
      try { len = (ps[2] as SVGPathElement).getTotalLength() || len; } catch { /* not laid out */ }
      this.swapLen = len;
    }
    // filled from both ends toward the top as the swap comes (a dash from each end: the path is symmetric)
    const k = going ? 1 : Math.max(0, Math.min(1, 1 - left / SWING_WARN_S));
    const f = el.querySelector('path.f') as SVGPathElement;
    f.style.strokeDasharray = `${(this.swapLen * k / 2 + 0.01).toFixed(1)} ${(this.swapLen * (1 - k) + 0.01).toFixed(1)}`;
    el.classList.toggle('go', going);
    el.style.opacity = going ? Math.max(0, 1 - (now - this.swapGo) / 0.9).toFixed(2) : '1';
    el.style.transform = `translate(${x0.toFixed(0)}px, ${y0.toFixed(0)}px)`;
  }
  private typeOfCorridorX(c: number): number { return CORR_X[c]; }

  /** P2g A1: what the horn's tag says (the game sets it: "てきが くる!" at a run's first horn, "でたら うとう!" later; lessons.ts) */
  mouthText = 'てきが くる!';
  /** horn: a banner over the mouth the sortie will hit, with a bar that runs out when it strikes */
  private mouthBanner(c: number, inS: number): void {
    this.mouthEl[c]?.remove();
    const el = document.createElement('div');
    el.className = 'mouth';
    const sp = document.createElement('span');
    sp.textContent = this.mouthText;
    // (R1.1) the timer bar runs along the inside of the tag's lower edge (no extra height under the text)
    sp.insertAdjacentHTML('beforeend', '<i><b></b></i>');
    el.appendChild(sp);
    this.labels.appendChild(el);
    this.mouthEl[c] = el;
    const bar = el.querySelector('b') as HTMLElement;
    bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: inS * 1000, easing: 'linear', fill: 'forwards' });
    this.placeLabel(el, c, 0, true);
  }
  /** remove every gate tag (the horn's and the squad's) */
  clearTags(): void {
    this.swapEl?.remove(); this.swapEl = null; this.swapGeo = ''; this.swapTop = null;
    for (const el of [...this.mouthEl, ...this.seizedEl]) el?.remove();
    this.mouthEl.fill(null); this.seizedEl.fill(null);
    this.tagBox.clear(); this.tagRects = [];
  }
  /** R1.1: gate c's outline on the page (the outer edges of its posts and arch, as rects().gates) */
  gatePx(c: number, cam: THREE.Camera = this.camera): { l: number; r: number; cx: number; w: number } {
    const gx = CORR_X[c];
    const r = this.rect([new THREE.Vector3(gx - 1.9, 0, L.GATE_Z), new THREE.Vector3(gx + 1.9, 0, L.GATE_Z), new THREE.Vector3(gx - 1.9, POST_H + 1.9, L.GATE_Z), new THREE.Vector3(gx + 1.9, POST_H + 1.9, L.GATE_Z)], cam);
    return { l: r.x, r: r.right, cx: (r.x + r.right) / 2, w: r.right - r.x };
  }
  /** where each tag would sit on its own (set by placeLabel, stacked by stackTags) */
  private tagBox = new Map<HTMLElement, { c: number; x0: number; top: number; w: number; h: number; horn: boolean }>();
  /** a tag of gate c: centred on the gate (R1.1: at most 1.5 gate widths wide, and narrow enough that the page edge
   *  never pushes it off its gate - it wraps at a space, and its box hugs its longest line). Its own height: `arch` (the
   *  horn's tag) half way up the posts, else the corridor floor `dz` u in front of the arch (the mouth); never over the
   *  gate's plate. Measured every frame; stackTags() then moves a tag down below another it would touch. */
  /** R1.1: the drawn cart's box on the page (as rects().cannon, without the copy of the camera) */
  cartBoxPx(): { l: number; r: number; t: number; b: number } {
    let l = 1e9, r = -1e9, t = 1e9, b = -1e9;
    const x = this.w ? this.w.cart.x : 0;
    for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) {
      const p = this.projectPx(new THREE.Vector3(x + dx, y, CANNON_Z + dz));
      l = Math.min(l, p.x); r = Math.max(r, p.x); t = Math.min(t, p.y); b = Math.max(b, p.y);
    }
    return { l, r, t, b };
  }
  /** U1: the top of the cart (its barrel) on the page, the cart in the middle corridor (perspective moves it < 1 px) */
  private cartTopPx(cam: THREE.Camera = this.camera): number {
    let t = 1e9;
    for (const dx of [-CART_HW, CART_HW]) for (const dz of [-CART_HD, CART_HD]) t = Math.min(t, this.projectPx(new THREE.Vector3(CORR_X[1] + dx, CART_H, CANNON_Z + dz), cam).y);
    return t;
  }
  /** R1.1: where a drag hand rests to send the cart to corridor c: the spot the cart would take there, at half the
   *  cart's height (the hand moves along the cart's row, never over a gate tag) */
  dragRestPx(c: number): { x: number; y: number } {
    const cb = this.cartBoxPx();
    return { x: this.corridorPx(c).x, y: (cb.t + cb.b) / 2 };
  }
  /** R1.1: the cart's left / right edge on the page when it stands in corridor c (its box, as rects().cannon) */
  private cartSpanPx(c: number, cam: THREE.Camera = this.camera): { l: number; r: number } {
    let l = 1e9, r = -1e9;
    for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) {
      const p = this.projectPx(new THREE.Vector3(CORR_X[c] + dx, y, CANNON_Z + dz), cam);
      l = Math.min(l, p.x); r = Math.max(r, p.x);
    }
    return { l, r };
  }
  private placeLabel(el: HTMLElement, c: number, dz: number, arch = false): void {
    const g = this.gatePx(c);
    // (U1.1 A2) the fit (the cap, the room above the cart, the slim form) is measured with the shake-free camera; the tag
    // is placed with the shaken one, so it follows the picture
    const calm = this.calmCam, gc = this.gatePx(c, calm);
    // (the horn's tag bounces to 104 %: its cap leaves room for that) - and a tag stays clear of the cart's sides when
    // the cart stands in a neighbouring corridor (it may be stacked down to the cart's height there)
    let cap = Math.min((1.5 * gc.w) / 1.04, 2 * (gc.cx - 4), 2 * (this.pageW - 4 - gc.cx));
    for (const n of [c - 1, c + 1]) if (n >= 0 && n < 3) { const s = this.cartSpanPx(n, calm); cap = Math.min(cap, 2 * ((n < c ? gc.cx - s.r : s.l - gc.cx) - 4) / 1.04); }
    // (U1 B3: the floor is lower than any real gate's 1.5 widths, so it can never push a tag past its cap)
    cap = Math.max(28, Math.floor(cap));
    const sp = el.firstElementChild as HTMLElement | null;
    // (re-fitted when its text changes or its room changes by 3 px or more - not on every shake of the camera)
    const last = +(el.dataset.cap || 0);
    if (Math.abs(cap - last) < 3 && el.dataset.text0 === (sp?.firstChild?.textContent ?? '')) cap = last;
    // (U1) a page whose gates sit close above the cart (320 x 460): the tag's slimmer form (tighter lines and padding) so
    // it fits between the plate and the cart's barrel
    const boardBottom = this.projectPx(this.boardPt(CORR_X[c], 0, -BOARD_H / 2)).y;
    // (U1.1 A2) the room between the plate and the cart (shake-free, see above), held like the cap: a tag is re-fitted
    // only once it has moved 3 px or more from the value the tag was last fitted to (a FOV punch, the start dolly)
    const roomNow = this.cartTopPx(calm) - this.projectPx(this.boardPt(CORR_X[c], 0, -BOARD_H / 2), calm).y;
    const lastRoom = el.dataset.room !== undefined ? +el.dataset.room : NaN;
    const room = Number.isFinite(lastRoom) && Math.abs(roomNow - lastRoom) < 3 ? lastRoom : Math.round(roomNow);
    const fitKey = `${cap}|${sp ? sp.firstChild?.textContent ?? '' : ''}|${room}`;
    if (sp && el.dataset.fit !== fitKey) {
      el.dataset.fit = fitKey; el.dataset.cap = String(cap); el.dataset.text0 = sp.firstChild?.textContent ?? ''; el.dataset.room = String(room);
      el.style.width = ''; el.style.maxWidth = cap + 'px';
      el.classList.remove('tight'); sp.style.fontSize = '';
      // the widest line of the wrapped text (an absolute box that wraps keeps its full max-width otherwise)
      const txt = sp.firstChild;
      const fit = () => {
        if (!txt || txt.nodeType !== 3) return 0;
        const rg = document.createRange(); rg.selectNodeContents(txt);
        let line = 0; for (const r of rg.getClientRects()) line = Math.max(line, r.width);
        const cs = getComputedStyle(sp);
        const extra = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
        return line > 0 ? line + extra : 0;
      };
      let need = fit();
      if (arch && el.offsetHeight > room - 6) { el.classList.add('tight'); need = fit(); }
      // (U1 B3) a word that cannot wrap narrower than the cap (a short, wide window): the slim form, then smaller type
      // until the tag keeps its 1.5 gate widths (only on such a window: the text overflows the cap; phones keep 16 px)
      if (need > cap + 0.5) { el.classList.add('tight'); need = fit(); }
      for (let fs = 15; need > cap + 0.5 && fs >= 11; fs--) { sp.style.fontSize = fs + 'px'; need = fit(); }
      if (need > 0) el.style.width = Math.min(cap, Math.ceil(need + 2)) + 'px';
    }
    const wd = el.offsetWidth, ht = el.offsetHeight;
    if (!wd || !ht) { el.style.visibility = 'hidden'; this.tagBox.delete(el); return; } // not laid out yet: placed next frame
    el.style.visibility = '';
    const p = this.projectPx(arch ? new THREE.Vector3(CORR_X[c], 0.3 + POST_H * 0.5, L.GATE_Z) : new THREE.Vector3(CORR_X[c], 0.2, L.GATE_Z + dz));
    const x0 = Math.max(4, Math.min(this.pageW - wd - 4, g.cx - wd / 2));
    // never over the gate's board: the tag starts below the board's lower edge (on small pages the mouth is short)
    let top = Math.min(this.pageH - ht - 4, Math.max(56, p.y - ht / 2, boardBottom + 4));
    // (U1 A5) the horn's tag never comes down onto the cart (its barrel) when the cart is under it: it rises to the plate's
    // lower edge, 4 px clear of the cart's top
    if (arch) {
      const cb = this.cartBoxPx();
      if (cb.l < x0 + wd && x0 < cb.r && top + ht > cb.t - 4) top = Math.max(boardBottom + 2, Math.min(top, cb.t - 4 - ht));
    }
    this.tagBox.set(el, { c, x0, top, w: wd, h: ht, horn: arch });
    el.style.transform = `translate(${x0.toFixed(0)}px, ${top.toFixed(0)}px)`;
  }
  /** R1.1: two tags that would touch (neighbouring gates) are stacked: the tag over the cart's own corridor keeps the
   *  place nearest its gate (so it never comes down over the cart), then the horn's; the other goes below it - over a
   *  corridor the cart is not in, and narrow enough to stay clear of the cart's sides */
  /** R1.1: the gate tags on the page this frame (CSS px; the horn's bounce included) - a hand never goes over one */
  tagRects: { l: number; r: number; t: number; b: number }[] = [];
  /** U1 B3: the corridor the stacking order is ranked by - the cart's, with hysteresis: it changes when the cart is within
   *  1 u of another corridor's centre and lets go only beyond 2 u (the boundary is at 2.15), so the two tags do not swap
   *  places back and forth while the cart crosses or hovers at a corridor's edge */
  private stackC = -1;
  private stackTags(): void {
    const x = this.w ? this.w.cart.x : 0;
    const near = CORR_X.findIndex((cx) => Math.abs(x - cx) < 1.0);
    if (near >= 0) this.stackC = near;
    else if (this.stackC >= 0 && Math.abs(x - CORR_X[this.stackC]) > 2.0) this.stackC = -1;
    const cartC = this.stackC;
    const items: { el: HTMLElement; b: { c: number; x0: number; top: number; w: number; h: number; horn: boolean } }[] = [];
    for (const el of [...this.mouthEl, ...this.seizedEl]) { const b = el && el.style.visibility !== 'hidden' ? this.tagBox.get(el) : undefined; if (el && b) items.push({ el, b }); }
    const grow = (b: { x0: number; top: number; w: number; h: number; horn: boolean }, top: number) => { const d = b.horn ? 0.02 : 0; return { l: b.x0 - b.w * d, r: b.x0 + b.w * (1 + d), t: top - b.h * d, b: top + b.h * (1 + d) }; };
    if (items.length < 2) { this.tagRects = items.map(({ b }) => grow(b, b.top)); return; }
    this.tagRects = [];
    const rank = (b: { c: number; horn: boolean }) => (b.c === cartC ? 0 : 2) + (b.horn ? 0 : 1);
    items.sort((p, q) => rank(p.b) - rank(q.b));
    const placed: { x0: number; top: number; w: number; h: number }[] = [];
    const GAP = 3;
    for (const { el, b } of items) {
      let top = b.top;
      for (let again = true, n = 0; again && n < 6; n++) {
        again = false;
        for (const o of placed) {
          if (b.x0 < o.x0 + o.w + GAP && o.x0 < b.x0 + b.w + GAP && top < o.top + o.h + GAP && o.top < top + b.h + GAP) { top = o.top + o.h + GAP; again = true; }
        }
      }
      top = Math.min(this.pageH - b.h - 4, top);
      placed.push({ x0: b.x0, top, w: b.w, h: b.h });
      this.tagRects.push(grow(b, top));
      if (top !== b.top) el.style.transform = `translate(${b.x0.toFixed(0)}px, ${top.toFixed(0)}px)`;
    }
  }
  private seizedTag(c: number, on: boolean, text = 'とられた!'): void {
    if (on) {
      let el = this.seizedEl[c];
      if (!el) {
        el = document.createElement('div');
        el.className = 'seized';
        this.labels.appendChild(el);
        this.seizedEl[c] = el;
      }
      if (el.dataset.text !== text) { el.dataset.text = text; el.innerHTML = `<span>${text}</span>`; el.classList.toggle('stop', text !== 'とられた!'); }
      this.placeLabel(el, c, 2.5);
    } else if (this.seizedEl[c]) { this.tagBox.delete(this.seizedEl[c]!); this.seizedEl[c]!.remove(); this.seizedEl[c] = null; }
  }

  // ------------------------------------------------------------------ events -> effects
  onEvent(e: Ev, ses: Session3, v: SimView): void {
    const { w } = this;
    const now = this.clock;
    switch (e.type) {
      case 'shot':
        w.cart.shot();
        if (e.c < 0) {
          // over a wall band: the body flies to the wall top and plinks off it
          this.loose.push({ x: e.x, y: 1.4, z: CANNON_Z - 0.6, vx: 0, vy: 3.2, vz: -11, t: 0, kind: 'plink', hit: false, gold: false });
        } else if (!this.quiet) {
          const m = w.cart.muzzle;
          const sx = w.cart.x + m.x, sy = m.y, sz = CANNON_Z + m.z;
          if (R() < 0.5) w.parts.spawn({ x: sx, y: sy + 0.1, z: sz - 0.2, vx: 0, vy: 1.2, vz: -2, g: 0, drag: 2, life: 0.3, size: 0.6, grow: 1.8, color: '#FFFFFF', alpha: 0.85, kind: PK.Puff });
          w.parts.spawn({ x: sx, y: sy + 0.1, z: sz - 0.2, vx: (R() - 0.5) * 3, vy: 1 + R() * 2, vz: -2 - R() * 2, g: 3, life: 0.28, size: 0.28, color: '#FFE58A', kind: PK.Spark });
        }
        break;
      case 'arrive': {
        if (e.c < 0) break;
        const gx = CORR_X[e.c];
        if (e.did === 'dug') {
          const i = e.c === 0 ? 0 : 1;
          const c = w.plugs.hitAt(i, gx + (R() - 0.5) * 1.6);
          if (!this.quiet) {
            if (c) this.chunks(c.x, c.y + c.sy, c.z + c.sz / 2, e.gold ? 4 : 2, e.gold);
            const fz = w.plugs.face(i);
            for (let k = 0; k < 3; k++) w.parts.spawn({ x: gx + (R() - 0.5) * 1.2, y: 0.8, z: (fz ?? L.PLUG_Z0) + 0.1, vx: (R() - 0.5) * 3, vy: 2 + R() * 2, vz: 1 + R(), g: 9, drag: 1, life: 0.42, size: 0.34, grow: 1.4, color: e.gold ? '#FFE9A8' : '#FFFFFF', kind: PK.Puff });
          }
        } else if (e.did === 'traded') {
          if (!this.quiet) for (let k = 0; k < 3; k++) w.parts.spawn({ x: gx + (R() - 0.5) * 2, y: 0.7, z: L.GATE_Z + 1.1, vx: (R() - 0.5) * 3, vy: 2.4, vz: 0, g: 8, life: 0.4, size: 0.36, color: k ? '#FFFFFF' : e.gold ? '#FFD84A' : '#FF8A7A', kind: PK.Spark });
        } else if (e.did === 'bounced') {
          // the queue ring is full: the body bounces back off it toward the cannon
          this.loose.push({ x: gx + (R() - 0.5) * 1.4, y: 0.5, z: L.GATE_Z + 1.7, vx: (R() - 0.5) * 2.5, vy: 4.2, vz: 4.5, t: 0, kind: 'bounce', hit: true, gold: e.gold });
          w.gates.pulse[ses.s.type[e.c]] = Math.max(w.gates.pulse[ses.s.type[e.c]], 0.25);
        }
        break;
      }
      case 'emit': {
        const g = ses.s.type[e.c];
        w.gates.pulse[g] = 1;
        this.emitAt[e.c] = now;
        const target = Math.round(blueTarget(v.blue));
        const k = e.gate === 'x999' ? 0 : e.gate === 'x99' ? 9 : 4;
        if (e.gate === 'x999') {
          const first = now - this.lastBig > 2.5;
          this.lastBig = now;
          const n = first ? 220 : 70;
          const dur = w.blue.wave(e.gold ? Math.round(n * 1.3) : n, [e.c, e.c, e.c, 1], first ? 0.95 : 0.8, e.gold);
          this.impacts.push({ t: now + dur, power: first ? 1.2 : 0.55 });
          if (first) { this.shake(0.08, 0.3); this.speedK = Math.max(this.speedK, 0.5); }
        } else w.blue.fan(e.c, e.gold ? k * 2 : k, target, e.gold);
        this.pop(e.c, e.n, e.gold, e.gate === 'x999');
        if (!this.quiet) {
          const col = GATE_COL[g];
          for (let i = 0; i < (e.gate === 'x20' ? 2 : 5); i++) w.parts.spawn({ x: CORR_X[e.c] + (R() - 0.5) * 2.4, y: 1 + R() * 2.2, z: L.GATE_Z - 0.3, vx: (R() - 0.5) * 2, vy: 2 + R() * 2, vz: -1 - R() * 2, g: 3, life: 0.5, size: 0.32, color: e.gold ? '#FFD84A' : i % 2 ? col.glow : '#FFFFFF', kind: PK.Spark });
          if (e.gold) for (let i = 0; i < 10; i++) w.parts.spawn({ x: CORR_X[e.c] + (R() - 0.5) * 2.2, y: 0.3, z: L.GATE_Z + 0.6 + (R() - 0.5) * 1.2, vx: (R() - 0.5) * 3, vy: 3 + R() * 3, vz: (R() - 0.5) * 2, g: 6, life: 0.6, size: 0.36, color: i % 3 ? '#FFD84A' : '#FFFFFF', kind: PK.Spark });
        }
        break;
      }
      case 'crack': this.shake(0.05, 0.2); break;
      case 'plugBreak': this.breakPlug(e.c, e.by === 'fever'); break;
      case 'horn':
        this.hornAt[e.c] = now;
        this.mouthBanner(e.c, e.inS);
        break;
      case 'squadStand':
        this.sqAt[e.c] = now;
        this.mouthEl[e.c]?.remove(); this.mouthEl[e.c] = null;
        this.shake(0.06, 0.25);
        break;
      case 'seized':
        this.seizedTag(e.c, true);
        this.shake(0.08, 0.3);
        break;
      case 'squadClear':
        this.seizedTag(e.c, false);
        this.sqAt[e.c] = -99;
        if (!this.quiet) for (let k = 0; k < 16; k++) w.parts.spawn({ x: CORR_X[e.c] + (R() - 0.5) * 2.6, y: 0.5 + R(), z: L.GATE_Z + 0.8 + R() * 1.4, vx: (R() - 0.5) * 3, vy: 2.5 + R() * 2, vz: (R() - 0.5) * 2, g: 6, drag: 1, life: 0.5, size: 0.42, grow: 1.5, color: k % 2 ? '#FFE4E0' : '#FFFFFF', alpha: 0.9, kind: PK.Puff });
        break;
      case 'feverPop':
        this.fovPunch(2.6, 0.9); this.shake(0.08, 0.4);
        this.sparkle(w.cart.x, 2.4, CANNON_Z, 30);
        this.speedK = 1;
        if (e.blast >= 0) this.hitstop = Math.max(this.hitstop, 0.16);
        break;
      case 'stomp':
        this.giantT = 0;
        break;
      case 'swingWarn': this.swingFlash = SWING_WARN_S; this.swapGo = -1; break;
      case 'swing':
        this.swapGo = now;
        this.typeFrom = this.typeX.slice();
        for (let c = 0; c < 3; c++) this.typeTo[ses.s.type[c]] = CORR_X[c];
        this.swingT = 0;
        this.shake(0.07, 0.3);
        break;
      case 'overrun':
        if (e.on) { this.overT = now; this.shake(0.1, 0.4); }
        break;
      case 'win':
        this.winT = now;
        this.hitstop = Math.max(this.hitstop, 0.22);
        this.shake(0.12, 0.8); this.flagFall = 0.0001; this.towerRock = 1; this.glowK = 1;
        this.confetti();
        // (U1 A6) and a burst of confetti over the gunner (the player's own corner of the picture)
        if (!this.quiet) { const cols = ['#FFD84A', '#38BDF8', '#FFFFFF', '#FB7185', '#34D399']; for (let i = 0; i < 70; i++) w.parts.spawn({ x: w.cart.x + (R() - 0.5) * 1.2, y: 2.2 + R(), z: CANNON_Z + (R() - 0.5) * 0.8, vx: (R() - 0.5) * 7, vy: 5 + R() * 4, vz: (R() - 0.5) * 4, g: 6, drag: 1.4, life: 1.8 + R() * 0.8, size: 0.2, color: cols[i % cols.length], kind: PK.Confetti, rot: R() * 6, spin: (R() - 0.5) * 10, sway: 1 }); }
        break;
      case 'loss':
        this.shake(0.14, 0.7);
        break;
      default: break;
    }
  }
  private lastBig = -99;
  private wasSliding = false;

  private impact(power: number): void {
    const { w } = this;
    w.red.knock = 1.1 * power;
    w.red.fling(Math.round(26 * power), power);
    this.shake(0.13 * power, 0.5);
    this.castleShake = Math.max(this.castleShake, 0.5 * power);
    this.towerRock = Math.max(this.towerRock, 0.35 * power);
    this.glowK = Math.max(this.glowK, 0.9 * power);
    if (this.quiet) return;
    for (let i = 0; i < 18 * power; i++) {
      const x = -INNER_HALF + 0.3 + R() * (INNER_HALF * 2 - 0.6);
      const z = w.red.frontAt(x) + 0.2;
      w.parts.spawn({ x, y: 0.4 + R() * 0.6, z, vx: (R() - 0.5) * 3, vy: 2.5 + R() * 3, vz: (R() - 0.5) * 2, g: 5, drag: 1.2, life: 0.6, size: 0.5, grow: 1.6, color: R() < 0.7 ? '#FFFFFF' : '#CFE6FF', alpha: 0.9, kind: PK.Puff });
    }
  }

  private breakPlug(c: number, fever: boolean): void {
    const { w } = this;
    const i = c === 0 ? 0 : 1;
    const big = c === 2;
    const flying = w.plugs.blast(i, big || fever ? 1.35 : 1);
    if (big && !fever) this.hitstop = Math.max(this.hitstop, 0.2);
    this.shake(big ? SHAKE_MAX : 0.14, big ? 0.7 : 0.5);
    this.fovPunch(big ? 2.4 : 1.2, 0.6);
    w.gates.pulse[c] = 1;
    if (this.quiet) return;
    for (const k of flying) this.chunks(k.x, k.y + k.sy / 2, k.z, 4, false);
    for (let k = 0; k < (big ? 70 : 40); k++) {
      w.parts.spawn({ x: CORR_X[c] + (R() - 0.5) * 3.4, y: 0.4 + R() * 1.4, z: L.PLUG_Z1 + R() * (L.PLUG_Z0 - L.PLUG_Z1), vx: (R() - 0.5) * 7, vy: 3 + R() * 6, vz: (R() - 0.3) * 5, g: 14, drag: 0.6, life: 0.9 + R() * 0.5, size: 0.22 + R() * 0.25, color: k % 4 ? '#FFFFFF' : '#CFE0F7', kind: PK.Chunk, rot: R() * 6, spin: (R() - 0.5) * 10 });
    }
    this.powder(CORR_X[c], (L.PLUG_Z0 + L.PLUG_Z1) / 2, 26);
    this.sparkle(CORR_X[c], 2.2, L.GATE_Z, 26);
  }
  private chunks(x: number, y: number, z: number, n: number, gold: boolean): void {
    for (let k = 0; k < n; k++) this.w.parts.spawn({ x: x + (R() - 0.5) * 0.6, y, z, vx: (R() - 0.5) * 4, vy: 3 + R() * 3, vz: 1 + R() * 2, g: 14, drag: 0.5, life: 0.8, size: 0.2 + R() * 0.2, color: gold && k % 2 ? '#FFE08A' : k % 3 ? '#FFFFFF' : '#D3E2F7', kind: PK.Chunk, rot: R() * 6, spin: (R() - 0.5) * 12 });
  }
  private powder(x: number, z: number, n: number): void {
    for (let i = 0; i < n; i++) this.w.parts.spawn({ x: x + (R() - 0.5) * 3, y: 0.8 + R(), z: z + (R() - 0.5) * 2, vx: (R() - 0.5) * 3, vy: 2 + R() * 2, vz: (R() - 0.5) * 2, g: 6, drag: 1.5, life: 0.75, size: 0.55, grow: 1.7, color: '#FFFFFF', alpha: 0.9, kind: PK.Puff });
  }
  private sparkle(x: number, y: number, z: number, n: number): void {
    if (this.quiet) return;
    for (let i = 0; i < n; i++) this.w.parts.spawn({ x: x + (R() - 0.5) * 2.4, y: y + R() * 1.5, z: z + (R() - 0.5) * 2, vx: (R() - 0.5) * 3, vy: 2 + R() * 3, vz: (R() - 0.5) * 3, g: 4, life: 0.9, size: 0.38, color: '#FFD84A', kind: PK.Spark });
  }
  private confetti(): void {
    if (this.quiet) return;
    const cols = ['#FFD84A', '#38BDF8', '#A78BFA', '#FFFFFF', '#2563EB', '#FB7185'];
    for (let i = 0; i < 150; i++) this.w.parts.spawn({ x: (R() - 0.5) * 12, y: 4 + R() * 4, z: L.CASTLE_Z + 2 + R() * 7, vx: (R() - 0.5) * 2, vy: R() * 2, vz: (R() - 0.5) * 2, g: 3, drag: 1.2, life: 2.6 + R(), size: 0.22, color: cols[i % cols.length], kind: PK.Confetti, rot: R() * 6, spin: (R() - 0.5) * 8, sway: 1.2 });
  }
  private burstDoor(): void {
    const { w } = this;
    this.doorT = 0;
    w.blue.conquer = true;
    this.shake(0.15, 0.6);
    this.castleShake = 1;
    if (this.quiet) return;
    const z = w.castle.doorZ + 0.3;
    for (let i = 0; i < 26; i++) w.parts.spawn({ x: (R() - 0.5) * 1.8, y: 0.3 + R() * 1.4, z, vx: (R() - 0.5) * 6, vy: 3 + R() * 5, vz: 2 + R() * 4, g: 12, drag: 0.4, life: 1.1, size: 0.28, color: i % 3 ? '#B45309' : '#7C3A0A', kind: PK.Chunk, rot: R() * 6, spin: (R() - 0.5) * 12 });
  }

  // ------------------------------------------------------------------ per frame
  /** where a stream body bound for corridor c ends: the plug face, the squad, or the queue ring */
  private targetZ(c: number, v: SimView): number {
    const cv = v.corridors[c];
    if (cv.plug > 0 && c !== 1) { const f = this.w.plugs.face(c === 0 ? 0 : 1); if (f !== null) return f + 0.2; }
    if (cv.squad && (cv.squad.state === 'standing' || cv.squad.state === 'seized')) return L.GATE_Z + 1.5;
    return L.GATE_Z + 0.9;
  }

  /** draw the session at sub-tick alpha. dt = sim-time seconds this frame (0 while frozen), dtR = real seconds */
  draw(ses: Session3 | null, alpha: number, dt: number, dtR: number, o: DrawOpts): void {
    const { w } = this;
    this.clock += dt;
    this.time.value += dtR;
    const now = this.clock;
    for (let i = this.impacts.length - 1; i >= 0; i--) if (this.impacts[i].t <= now) { this.impact(this.impacts[i].power); this.impacts.splice(i, 1); }
    // (R1.1 B1) no session, no gate tags (whatever screen it left through: the stage list, a retry, the title)
    if (!ses) { if (this.mouthEl.some(Boolean) || this.seizedEl.some(Boolean)) this.clearTags(); this.drawIdle(dtR); return; }
    const s = ses.s, v = ses.view();
    const K = s.K;
    const glow = s.p.glow;
    // ---- cart
    const cx = lerp(ses.prevCx, s.cx, alpha);
    w.cart.x = cx;
    const ready = v.fever.ready;
    w.cart.update(dt || dtR * 0.2, { firing: o.firing && !s.over, meter: v.fever.meter, ready, fever: v.fever.active, feverK: v.fever.leftS / (K.FEVER_T / HZ), cheer: s.over && s.win, gold: v.fever.active ? 1.6 + 0.4 * Math.sin(this.rigT * 7) : 0 });
    // damping: a small snow puff when the cannon settles (the corridor assist snap) - RULES-v2 5
    if (this.wasSliding && !v.cannon.sliding && !this.quiet) for (let k = 0; k < 5; k++) w.parts.spawn({ x: cx + (R() - 0.5) * 1.6, y: 0.2, z: CANNON_Z + 0.6 + (R() - 0.5) * 0.6, vx: (R() - 0.5) * 2, vy: 1.2 + R(), vz: 0.5, g: 4, drag: 1.5, life: 0.35, size: 0.4, grow: 1.5, color: '#FFFFFF', alpha: 0.85, kind: PK.Puff });
    this.wasSliding = v.cannon.sliding;
    // ---- the stream: every body in flight, from where it was fired to where it will land
    const extras: Extra[] = [];
    const tickF = s.tick + alpha;
    const m = w.cart.muzzle;
    const z0 = CANNON_Z + m.z;
    const len = glow ? glow.len : 3, tele = glow ? glow.tele : 3;
    let nChip = 0;
    const gsum = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    w.trails.begin();
    const camQ = this.camera.quaternion;
    for (let i = 0; i < s.flT.length; i++) {
      const c = s.flC[i];
      const left = s.flT[i] - tickF;
      const u = 1 - left / K.FLIGHT;
      const p = streamPos(u, ses.flX[i] + m.x, CORR_X[c], z0, this.targetZ(c, v));
      const gold = !!glow && !this.glowHide[c] && goldOnArrival(left / HZ, v.corridors[c].glow, len) && u > 0.25;
      extras.push({ x: p.x, y: p.y + m.y * Math.max(0, 1 - u * 4), z: p.z, s: STREAM_SCALE, tint: gold ? 0.9 : 0, rate: 2.2 });
      w.trails.add(p.x, 0.08, p.z, Math.min(2.4, u * 8 + 0.4), 0.6);
      if (gold) gsum[c][3]++;
    }
    // (U1 A5) the stream's chip rides with its gold bodies (their middle, eased so it glides instead of hopping), above them
    for (let c = 0; c < 3; c++) {
      const gs = gsum[c], cp = this.chipPos[c];
      if (gs[3] > 0) {
        // (over the middle of the stream into that corridor: between the cart and the gate, clear of the plate and the
        // mouth's tags)
        const mid = streamPos(0.5, cx + m.x, CORR_X[c], z0, this.targetZ(c, v));
        const tx = mid.x, ty = mid.y + 1.2, tz = mid.z;
        if (cp[3] <= 0) { cp[0] = tx; cp[1] = ty; cp[2] = tz; }
        const k = Math.min(1, (dt || dtR) * 8);
        cp[0] += (tx - cp[0]) * k; cp[1] += (ty - cp[1]) * k; cp[2] += (tz - cp[2]) * k;
        cp[3] = Math.min(1, cp[3] + dtR * 6);
      } else cp[3] = Math.max(0, cp[3] - dtR * 4);
      if (cp[3] > 0.05) {
        const sc = 0.6 + 0.4 * cp[3];
        this.chipM.compose(new THREE.Vector3(cp[0], cp[1], cp[2]), camQ, new THREE.Vector3(sc, sc, sc));
        w.chips.setMatrixAt(nChip++, this.chipM);
      }
    }
    w.chips.count = nChip;
    w.chips.instanceMatrix.needsUpdate = true;
    // loose bodies: plinks off the wall tops, bounces off full rings
    let wl = 0;
    for (const b of this.loose) {
      b.t += dt;
      b.vy -= 16 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.kind === 'plink' && !b.hit && b.z < CORR_NEAR - 0.9) {
        b.hit = true; b.y = Math.max(b.y, WALL_H_CORR + 0.2); b.vz = 3.5; b.vy = 3.5; b.vx = (b.x > 0 ? 1 : -1) * (Math.abs(b.x) < DIV_X ? -1 : 1) * (1.5 + R() * 2);
        if (!this.quiet) for (let k = 0; k < 4; k++) w.parts.spawn({ x: b.x, y: b.y + 0.3, z: b.z, vx: (R() - 0.5) * 4, vy: 2 + R() * 2, vz: 1, g: 8, life: 0.3, size: 0.3, color: k % 2 ? '#FFFFFF' : '#9FB6E8', kind: PK.Spark });
      }
      if (b.y < 0 && b.vy < 0) {
        if (!this.quiet) w.parts.spawn({ x: b.x, y: 0.3, z: b.z, vx: 0, vy: 1.5, vz: 0, g: 2, drag: 1, life: 0.35, size: 0.45, grow: 1.5, color: '#FFFFFF', alpha: 0.85, kind: PK.Puff });
        continue;
      }
      this.loose[wl++] = b;
      extras.push({ x: b.x, y: Math.max(0, b.y), z: b.z, s: STREAM_SCALE * 0.95, tint: b.gold ? 0.9 : -0.25, rate: 3 });
      w.trails.add(b.x, 0.08, b.z, 0.6, 0.4);
    }
    this.loose.length = wl;
    // queued bodies: a ring of bodies in front of each arch (exact count; gold ones gold)
    for (let c = 0; c < 3; c++) {
      const q = s.q[c];
      if (q <= 0) continue;
      const gx = CORR_X[c];
      const pts = queueRing(q, s.gt[s.type[c]].cap, gx, L.GATE_Z + 0.35);
      const qg = s.qg[c];
      for (let k = 0; k < pts.length; k++) extras.push({ x: pts[k].x, y: 0, z: pts[k].z, s: BLUE_SCALE * 1.05, tint: qg[k] ? 0.9 : 0, rate: 1.6 });
    }
    // ---- red horde
    const f = lerp(ses.prevF, s.f, alpha);
    const Rc = s.Rn + s.Rg;
    const squads: SquadView[] = [];
    for (let c = 0; c < 3; c++) {
      const sq = v.corridors[c].squad;
      if (sq && sq.state !== 'announced' && sq.n) squads.push({ c, n: sq.n, seized: sq.state === 'seized', t: now - this.sqAt[c] });
      else if (sq && sq.state === 'announced') squads.push({ c, n: 0, seized: false, t: 0, announced: true, k: Math.max(0, 1 - sq.inS / (s.p.sortie ? s.p.sortie.warn : 3)) });
    }
    const dentK = Math.min(1, v.blue / 900) * Math.max(0, Math.min(1, (60000 - v.blue) / 30000));
    const dents = [0, 1, 2].map((c) => (now - this.emitAt[c] < 1.2 && Rc > 0 ? dentK : 0));
    // the red edge as drawn: the sim front, capped by what the reds left can fill (view.drawnFrontZ)
    const share = v.red.start > 0 ? Rc / v.red.start : 1;
    const fZ = drawnFrontZ(f, share, K.OVERRUN, this.occZ);
    this.drawnZ = fZ;
    // danger only while the drawn edge is in the corridors AND coming down (dz/dt over the last second)
    this.zHist.push({ t: now, z: fZ });
    while (this.zHist.length > 2 && this.zHist[0].t < now - 1) this.zHist.shift();
    const h0 = this.zHist[0], dzdt = now - h0.t > 0.3 ? (fZ - h0.z) / (now - h0.t) : 0;
    const dTarget = s.over && s.win ? 0 : dangerOf(fZ, dzdt);
    this.dangerK += (dTarget - this.dangerK) * Math.min(1, (dTarget > this.dangerK ? 6 : 1.2) * Math.max(dt, dtR * 0.5));
    const clip = [0, 1, 2].map((c) => (v.corridors[c].plug > 0 ? L.PLUG_Z1 - 0.15 : 99));
    const avail = fZ - L.CASTLE_Z;
    const depth = share < 0.5 ? Math.max(0.6, avail) : redDepth(Rc, v.red.start, avail);
    w.red.update({ R: Rc, Rg: s.Rg, frontZ: fZ, depth, time: this.rigT, dt, contact: v.blue > 0, dents, squads, reinforce: v.reinforcements.active ? 5 : 0, clip });
    this.feverNow = v.fever.active;
    // (P2e B5) snow puffs along the line where blue meets red, as many as what falls there
    const fell = this.lastRedTotal >= 0 ? this.lastRedTotal - v.red.total : 0;
    this.lastRedTotal = v.red.total;
    if (fell > 0 && v.blue > 0 && !this.quiet && dt > 0) {
      this.puffAcc += Math.min(6, fell / 260);
      while (this.puffAcc >= 1) {
        this.puffAcc -= 1;
        const px = -INNER_HALF + 0.6 + R() * (INNER_HALF * 2 - 1.2);
        w.parts.spawn({ x: px, y: 0.35, z: fZ + 0.15 + (R() - 0.5) * 0.5, vx: (R() - 0.5) * 1.6, vy: 1.4 + R() * 1.2, vz: (R() - 0.5) * 0.8, g: 5, drag: 1.4, life: 0.45, size: 0.5, grow: 1.6, color: R() < 0.5 ? '#FFFFFF' : '#FFE4E0', alpha: 0.85, kind: PK.Puff });
      }
    }
    if (!this.quiet) for (const p of w.red.poofs.slice(0, 4)) {
      w.parts.spawn({ x: p.x, y: 0.4, z: p.z, vx: (R() - 0.5) * 1.5, vy: 2.2, vz: -0.5, g: 5, drag: 1, life: 0.45, size: 0.42, grow: 1.5, color: '#FFE4E0', alpha: 0.85, kind: PK.Puff });
    }
    // ---- blue army (the persistent crowd A; in the corridors in front of the red line when overrun)
    // the army holds the corridors only while the drawn red edge is at or below the gate row
    // (or when the visible courtyard in front of the red edge is under ~0.5 u: no room to stand there)
    w.blue.overrun = fZ > this.occZ - 0.9;
    w.blue.occZ = this.occZ;
    for (let c = 0; c < 3; c++) w.blue.plugged[c] = v.corridors[c].plug > 0;
    w.blue.flood = v.fever.active || (s.over && s.win);
    if (v.fever.active && R() < dt * 7) w.blue.wallRun(1);
    w.blue.source = [0, 1, 2].map((c) => (v.corridors[c].plug === 0 ? (c === 2 ? 3 : 1) : 0));
    w.blue.update(dt, v.blue, (x) => w.red.frontAt(x), Rc > 0 && v.blue > 0 ? 14 : 0, this.rigT, Rc > 0 || v.red.squads > 0, extras);
    if (!this.quiet) {
      for (const l of w.blue.losses.slice(0, 3)) w.parts.spawn({ x: l.x, y: l.y + 0.5, z: l.z - 0.2, vx: (R() - 0.5) * 2, vy: 2, vz: -0.4, g: 6, life: 0.35, size: 0.34, color: R() < 0.5 ? '#FFFFFF' : '#BFE3FF', kind: PK.Spark });
      for (const c of w.blue.crest.slice(0, 5)) w.parts.spawn({ x: c.x, y: c.y + 0.4, z: c.z - 0.3, vx: (R() - 0.5) * 1.5, vy: 1.5 + R() * 2, vz: -1.5, g: 4, drag: 1.4, life: 0.4, size: 0.45, grow: 1.5, color: '#FFFFFF', alpha: 0.7, kind: PK.Puff });
      if (Rc > 0 && v.blue > 0 && R() < dt * 12) {
        const x = (R() - 0.5) * 11;
        w.parts.spawn({ x, y: 0.6 + R() * 0.4, z: w.red.frontAt(x) + 0.2, vx: (R() - 0.5) * 2, vy: 2.5, vz: 0, g: 8, life: 0.4, size: 0.45, color: '#FFFFFF', kind: PK.Spark });
      }
    }
    // ---- plugs chip with HP (blocks standing = HP share)
    for (const i of [0, 1]) {
      const c = i === 0 ? 0 : 2;
      if (s.plug0[c] > 0 && s.plug[c] > 0) {
        const broke = w.plugs.setHp(i, s.plug[c] / s.plug0[c]);
        if (!this.quiet) for (const k of broke) { this.chunks(k.x, k.y + k.sy * 0.6, k.z, 5, false); this.powder(k.x, k.z, 2); }
      }
    }
    w.plugs.update(dt || 0, this.rigT);
    // ---- FEVER aim: the plug the pop will blast (corridor under the cannon), while the meter is full
    const aimC = v.cannon.corridor;
    const aimOn = ready && aimC >= 0 && aimC !== 1 && v.corridors[aimC].plug > 0;
    // (R1.1) the practice's FEVER step keeps the ring faint until the first pop: the bar is the thing to look at
    (w.reticle.material as THREE.ShaderMaterial).uniforms.uOn.value = aimOn ? (this.reticleCalm ? 0.22 : 1) : 0;
    if (aimOn) { const fz = w.plugs.face(aimC === 0 ? 0 : 1) ?? L.PLUG_Z0; w.reticle.position.set(CORR_X[aimC], 1.35, fz - 1.1); }
    // ---- gates: types slide (stage 2 swing), live halo, halted / seized, the golden glow
    // (U1 A4) the swap takes 0.8 s (was 0.5) and lifts the arches higher: the player sees the two plates trade places
    if (this.swingT < 1) {
      this.swingT = Math.min(1, this.swingT + dtR / 0.8);
      const e = ease(this.swingT);
      for (let g = 0; g < 3; g++) this.typeX[g] = lerp(this.typeFrom[g], this.typeTo[g], e);
    }
    this.swingFlash = Math.max(0, this.swingFlash - dtR);
    for (let g = 0; g < 3; g++) {
      const lift = this.swingT < 1 && this.typeFrom[g] !== this.typeTo[g] ? Math.sin(this.swingT * Math.PI) * 1.2 : 0;
      for (const o2 of w.gates.movers[g]) { o2.position.x = this.typeX[g]; }
      // the stage 2 swing warning nudges the two swinging BOARDS toward each other (the glow lives on arch + halo)
      if (this.swingFlash > 0 && g !== 2 && ses) {
        const c = ses.s.type.indexOf(g);
        const dir = c === 0 ? 1 : c === 1 ? -1 : 0;
        w.gates.boards[g].position.x = this.typeX[g] + dir * 0.28 * Math.abs(Math.sin(this.swingFlash * 9));
      }
      w.gates.arches[g].position.y = lift;
    }
    const gp = [0, 1, 2].map((c) => glowPhase(this.glowHide[c] ? { state: 'none' } : v.corridors[c].glow, tele, len));
    for (let c = 0; c < 3; c++) {
      const g = s.type[c];
      const cv = v.corridors[c];
      w.gates.pulse[g] = Math.max(0, w.gates.pulse[g] - dtR * 3.2);
      const open = cv.plug === 0;
      const halted = !!cv.squad && cv.squad.state !== 'announced';
      const live = open && !halted && (cv.queue > 0 || cv.emittedRecently);
      const pu = w.gates.pulse[g];
      w.gates.portals[g].uniforms.uOn.value = open && !halted ? 1 : 0;
      w.gates.portals[g].uniforms.uPulse.value = pu;
      w.gates.halos[g].uniforms.uOn.value = live ? 1 : 0;
      w.gates.halos[g].uniforms.uPulse.value = pu;
      w.gates.rings[g].uniforms.uOn.value = live || cv.queue > 0 ? 1 : 0;
      const ann = cv.squad && cv.squad.state === 'announced';
      w.gates.rings[g].uniforms.uWarn.value = ann ? 0.6 + 0.4 * Math.sin(this.rigT * 12) : halted ? 0.85 : 0;
      const flash = this.swingFlash > 0 && g !== 2 ? 0.35 + 0.35 * Math.sin(this.swingFlash * 18) : 0;
      const dim = open ? 0 : 0.3;
      const seized = cv.squad && cv.squad.state === 'seized';
      // a squad in the mouth (any size) halts the gate: dark red arch, red bars across the mouth, a tag on the mouth
      const stopped = halted;
      const tintA = stopped ? (seized ? 0.62 : 0.5) : Math.max(dim, pu * 0.45, flash);
      // the golden gate tints the ARCH white-gold (never the board): solid while it burns, flickering before
      const gq = gp[c];
      const goldA = gq.burn ? 0.6 * gq.burnK : gq.tele ? 0.5 * gq.flicker * (0.3 + 0.7 * gq.teleK) : 0;
      // (R1) the gate a horn names: its arch pulses red while the horn is up ("which gate" is never a question);
      // (R1.1) on a gate that glows gold, red and gold take turns (about 0.7 s each): the gold is never dropped
      if (ann && !stopped && !s.over && goldA > 0.04 && Math.sin(this.rigT * 4.5) < 0) (w.gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(1, 0.93, 0.6, Math.max(goldA, 0.45));
      else if (ann && !stopped && !s.over) (w.gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(1, 0.18, 0.14, 0.42 + 0.22 * Math.sin(this.rigT * 9));
      else if (goldA > tintA && !stopped) (w.gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(1, 0.93, 0.6, goldA);
      else if (stopped) (w.gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(seized ? 0.55 : 0.7, 0.12, 0.14, tintA);
      else (w.gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(pu > dim || flash ? 1 : 0.6, pu > dim || flash ? 1 : 0.65, pu > dim || flash ? 1 : 0.8, tintA);
      w.gates.arches[g].scale.setScalar(1 + pu * 0.1);
      const b = w.gates.boards[g];
      // the plate pulses while its gate burns (size only: the board never changes colour for the glow); the stage 2
      // swing warning flashes the x sign itself (brightness), never the glow (RULES-v2 5)
      const burnPulse = gq.burn ? 0.05 * gq.burnK * (0.5 + 0.5 * Math.sin(this.rigT * 10)) : 0;
      b.scale.setScalar(1 + pu * 0.08 + flash * 0.1 + burnPulse);
      (b.material as THREE.MeshBasicMaterial).color.setScalar(1 + pu * 0.35 + flash * 0.7);
      w.gates.bars[c].uniforms.uOn.value = seized ? 1 : stopped ? 0.75 : 0;
      // (U1 A2) a taken gate looks taken: the enemy's flag is planted on its arch (a pop, then it flies) and its plate goes
      // dull - it pays nothing until the squad is beaten
      this.flagK[c] = seized && !(s.over && s.win) ? Math.min(1, this.flagK[c] + dtR / 0.35) : Math.max(0, this.flagK[c] - dtR / 0.25);
      const fl = w.flags[c];
      fl.visible = this.flagK[c] > 0.01;
      if (fl.visible) {
        const u = this.flagK[c];
        const pop = seized ? (u < 1 ? Math.sin(u * Math.PI * 0.5) * (1 + 0.25 * Math.sin(u * Math.PI)) : 1) : u;
        fl.scale.set(pop, pop, pop);
        (fl.userData.cloth as THREE.Object3D).rotation.y = Math.sin(this.rigT * 5 + c) * 0.18;
      }
      if (seized) (b.material as THREE.MeshBasicMaterial).color.setRGB(0.6, 0.52, 0.56);
      // golden gate (RULES-v2 5): white-gold halo + sparkles falling on the arch; the flicker speeds up toward the burn
      const p = gp[c];
      w.gates.gold[c].uniforms.uK.value = p.burnK;
      w.gates.gold[c].uniforms.uFlick.value = p.tele ? p.flicker * (0.35 + 0.65 * p.teleK) : 0;
      const on = p.tele && p.flicker > 0.5;
      if (on && !this.flickWas[c]) this.teleChimes.push(c + p.teleK); // integer part = corridor, fraction = progress
      this.flickWas[c] = on;
      if (!this.quiet) {
        const rate = p.burn ? 70 * p.burnK : on ? 18 : 0;
        if (rate > 0 && R() < dtR * rate) for (let k = 0; k < Math.ceil(dtR * rate); k++) {
          w.parts.spawn({ x: CORR_X[c] + (R() - 0.5) * 3.6, y: POST_H + 1.9 + R() * 1.2, z: L.GATE_Z + (R() - 0.5) * 0.6, vx: (R() - 0.5) * 0.6, vy: -0.6 - R(), vz: 0.2, g: 1.2, drag: 0.6, life: 1.1, size: 0.3 + R() * 0.15, color: R() < 0.5 ? '#FFF6C8' : '#FFD84A', kind: PK.Spark, sway: 0.4 });
        }
      }
      // horn banner / seized tag follow the arch
      // (R1) every tag goes when the stage is over (a horn still up at the end used to stay over the result card)
      if (this.mouthEl[c] && (!ann || s.over)) { this.tagBox.delete(this.mouthEl[c]!); this.mouthEl[c]!.remove(); this.mouthEl[c] = null; }
      if (this.mouthEl[c]) this.placeLabel(this.mouthEl[c]!, c, 0, true);
      // the mouth tag: "とまった!" while a squad stands, "とられた!" once seized
      const tag = s.over ? null : seized ? 'とられた!' : stopped ? 'とまった! うって!' : null;
      if (tag) this.seizedTag(c, true, tag); else if (this.seizedEl[c]) this.seizedTag(c, false);
    }
    // (R1.1) two red tags never sit on each other, and the lower one never comes down over the cart
    this.stackTags();
    this.swapArc(s, now);
    this.flushPops(now);
    // ---- castle: cracks as the horde falls, windows glow when hit, flags whip, the door bursts at the win
    const shareAll = v.red.start > 0 ? v.red.total / v.red.start : 1;
    const crackN = shareAll < 0.08 ? 8 : shareAll < 0.2 ? 6 : shareAll < 0.4 ? 4 : shareAll < 0.65 ? 2 : 0;
    for (let k = 0; k < crackN; k++) w.castle.cracks.setMatrixAt(k, w.castle.crackSlots[k]);
    w.castle.cracks.count = crackN;
    w.castle.cracks.instanceMatrix.needsUpdate = true;
    this.glowK = Math.max(s.over && s.win ? 0.7 : 0, this.glowK - dtR * 1.4);
    w.castle.glow.value = this.glowK;
    this.castleShake = Math.max(0, this.castleShake - dtR * 1.6);
    w.castle.group.position.x = Math.sin(this.rigT * 50) * 0.05 * this.castleShake;
    if (this.winT >= 0 && this.doorT < 0 && this.clock - this.winT > 0.35) this.burstDoor();
    if (this.flagFall > 0) this.flagFall = Math.min(1, this.flagFall + dtR * 1.2);
    this.towerRock = Math.max(0, this.towerRock - dtR * 0.6);
    w.castle.flags.forEach((fl, i) => {
      const u = this.flagFall;
      fl.rotation.z = (i % 2 ? -1 : 1) * Math.min(1, u * 1.4) * 1.45;
      fl.position.y = (fl.userData.y0 ??= fl.position.y) - Math.max(0, u - 0.5) * 2 * 1.2;
      fl.visible = u < 0.98;
    });
    w.castle.towers.forEach((tw, i) => { tw.rotation.z = Math.sin(this.rigT * 14 + i) * 0.05 * this.towerRock; });
    for (const mt of w.castle.flagMats) mt.uniforms.uFlapFreq.value = 7 + (1 - shareAll) * 9;
    if (this.doorT >= 0) {
      this.doorT += dtR;
      const u = this.doorT;
      for (const [leaf, sx] of [[w.castle.doorL, -1], [w.castle.doorR, 1]] as const) {
        leaf.position.set(sx * (0.86 + u * 2.2), Math.max(-0.3, 4.2 * u - 9 * u * u), w.castle.doorZ + 0.08 + u * 4);
        leaf.rotation.set(-u * 3, 0, sx * u * 4);
        leaf.visible = u < 1.4;
      }
      w.castle.portcullis.position.y = Math.min(1.6, u * 3);
    }
    // ---- the golden giant (last FEVER second): drops into the courtyard, stomps, the red line flies
    if (this.giantT >= 0) {
      this.giantT += dtR;
      const t = this.giantT;
      const gz = Math.min(L.GATE_Z - 1.6, w.red.front - 0.6);
      const y = t < 0.28 ? 7 * (1 - t / 0.28) * (1 - t / 0.28) : 0;
      const sc = BLUE_SCALE * 4.2 * (t > 1.1 ? Math.max(0, 1 - (t - 1.1) / 0.3) : 1);
      if (t >= 0.28 && t - dtR < 0.28) {
        this.shake(SHAKE_MAX, 0.6); this.fovPunch(1.8, 0.5);
        w.red.knock = 1.4; w.red.fling(40, 1.3);
        if (!this.quiet) for (let k = 0; k < 40; k++) { const a = (k / 40) * Math.PI * 2; w.parts.spawn({ x: Math.cos(a) * 1.2, y: 0.3, z: gz + Math.sin(a) * 0.8, vx: Math.cos(a) * 7, vy: 1.5, vz: Math.sin(a) * 4, g: 4, drag: 1.5, life: 0.6, size: 0.5, grow: 1.6, color: k % 2 ? '#FFF6C8' : '#FFFFFF', alpha: 0.9, kind: PK.Puff }); }
      }
      if (sc > 0.01) { w.giant.set(0, 0, y, gz, sc, this.rigT * 3, 0, 0.9, t > 0.28 && t < 0.4 ? 0.8 : 1, 0.6); w.giant.commit(1); } else { w.giant.commit(0); this.giantT = -1; }
    } else w.giant.commit(0);
    // ---- fort crew: cheer while firing, panic when the red line is close
    const fz = w.fort.position.z - 0.55;
    const crewX = [-5.6, -3.7, -1.9, 1.9, 3.7, 5.6];
    const dn = o.danger;
    // (P2g B3) in FEVER the crew keeps its own blue (a gold tint on blue read as grey under the FEVER light) and cheers faster
    // (U1 A6) the win: the crew jumps on the parapet with the gunner
    const won = s.over && s.win;
    crewX.forEach((x, i) => w.crew.set(i, x + (dn > 0.5 ? Math.sin(this.rigT * 20 + i) * 0.05 : 0), won ? Math.abs(Math.sin(this.rigT * 7 + i * 0.9)) * 0.45 : 0, fz, 0.78, i * 1.3, 0, v.fever.active ? 0 : dn > 0.5 ? -0.5 * dn : 0, 1, won ? 2.8 : v.fever.active ? 2.4 : o.firing ? 1.4 : dn > 0.3 ? 2.6 : 0.6));
    w.crew.commit(crewX.length);
    // ---- the ribbon under the stream and streaks behind the fan
    for (const fb of w.blue.flying) if (fb.v > 0.9) w.trails.add(fb.x, 0.06, fb.z, 1.1, 0.34);
    w.trails.end();
    const cc = v.cannon.corridor;
    for (let c = 0; c < 3; c++) {
      const want = o.firing && !s.over && cc === c ? 1 : 0;
      const u = w.lanes[c].uniforms.uOn;
      u.value += (want - u.value) * Math.min(1, dtR * (want ? 10 : 5));
    }
    const inBand = cc < 0;
    const zEnd = inBand ? CORR_NEAR + 0.3 : this.targetZ(cc, v);
    w.ribbon.set(inBand ? cx : THREE.MathUtils.clamp(cx, CORR_X[cc] - 1.3, CORR_X[cc] + 1.3), CANNON_Z - 0.9, zEnd, 1.4, o.firing && !s.over ? (inBand ? 0.45 : 1) : 0);
    this.speedK = Math.max(v.fever.active ? 0.55 : 0, this.speedK - dtR * 1.5);
    w.parts.update(dtR);
  }

  /** title / select / hold-to-start: the field at rest (stage start state is drawn by draw() with a fresh session) */
  private drawIdle(dtR: number): void {
    const { w } = this;
    w.cart.update(dtR, { firing: false, meter: 0, ready: false, fever: false, feverK: 0, cheer: false, gold: 0 });
    w.red.update({ R: 1000, Rg: 0, frontZ: frontZ(0.5), depth: 99, time: this.rigT, dt: dtR, contact: false, dents: [0, 0, 0], squads: [], reinforce: 0, clip: [99, 99, 99] });
    w.blue.update(dtR, 0, (x) => w.red.frontAt(x), 0, this.rigT, true, []);
    w.plugs.update(dtR, this.rigT);
    const fz = w.fort.position.z - 0.55;
    [-5.6, -3.7, -1.9, 1.9, 3.7, 5.6].forEach((x, i) => w.crew.set(i, x, 0, fz, 0.78, i * 1.3, 0, 0, 1, 0.5));
    w.crew.commit(6);
    w.trails.begin(); w.trails.end();
    w.chips.count = 0;
    // (U1 A2) no enemy flag on the title or the stage list (a stage lost with a taken gate left it planted)
    for (const f of w.flags) f.visible = false;
    this.flagK.fill(0);
    w.ribbon.set(0, CANNON_Z, CANNON_Z - 1, 1, 0);
    w.parts.update(dtR);
  }

  render(dtR: number, paused: boolean): void {
    this.applyRig(paused ? 0 : dtR);
    this.gl.render(this.scene, this.camera);
  }

  // ------------------------------------------------------------------ debug: projected rects (CSS px)
  private rect(pts: THREE.Vector3[], cam: THREE.Camera) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const p3 of pts) { const p = this.projectPx(p3, cam); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const r = (n: number) => Math.round(n * 10) / 10;
    return { x: r(x0), y: r(y0), w: r(x1 - x0), h: r(y1 - y0), right: r(x1), bottom: r(y1) };
  }
  private boardPt(gx: number, u: number, vv: number): THREE.Vector3 {
    const a = BOARD_TILT;
    return new THREE.Vector3(gx + u, BOARD_Y + vv * Math.cos(a), L.BOARD_Z - vv * Math.sin(a));
  }
  rects(opts: { cartX?: number; shake?: [number, number]; f?: number } = {}) {
    const cam = this.camera.clone();
    if (opts.shake) {
      const pos = this.basePos.clone(), tgt = this.baseTgt.clone();
      pos.x += opts.shake[0]; tgt.x += opts.shake[0]; pos.y += opts.shake[1]; tgt.y += opts.shake[1];
      cam.position.copy(pos); cam.lookAt(tgt); cam.fov = this.baseFov; cam.aspect = this.pageW / this.pageH; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    }
    const cx = opts.cartX ?? this.w.cart.x;
    const box: THREE.Vector3[] = [];
    for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) box.push(new THREE.Vector3(cx + dx, y, CANNON_Z + dz));
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < 48; k++) { const a = (k / 48) * Math.PI * 2; ring.push(new THREE.Vector3(cx + Math.cos(a) * RING_R, 0.03, CANNON_Z + Math.sin(a) * RING_R)); }
    const boards = [0, 1, 2].map((g) => {
      const gx = this.typeX[g];
      const r = this.rect([this.boardPt(gx, -BOARD_W / 2, BOARD_H / 2), this.boardPt(gx, BOARD_W / 2, BOARD_H / 2), this.boardPt(gx, -BOARD_W / 2, -BOARD_H / 2), this.boardPt(gx, BOARD_W / 2, -BOARD_H / 2)], cam);
      const tx = this.w.gates.text[g];
      const top = this.projectPx(this.boardPt(gx, 0, BOARD_H / 2 - tx.top * BOARD_H), cam), bot = this.projectPx(this.boardPt(gx, 0, BOARD_H / 2 - tx.bot * BOARD_H), cam);
      return { gate: ['x99', 'x20', 'x999'][g], ...r, textPx: Math.round((bot.y - top.y) * 10) / 10 };
    });
    const gates = CORR_X.map((gx) => this.rect([new THREE.Vector3(gx - 1.9, 0, L.GATE_Z), new THREE.Vector3(gx + 1.9, 0, L.GATE_Z), new THREE.Vector3(gx - 1.9, POST_H + 1.9, L.GATE_Z), new THREE.Vector3(gx + 1.9, POST_H + 1.9, L.GATE_Z)], cam));
    const plugs = [0, 2].map((c) => this.rect([new THREE.Vector3(CORR_X[c] - 1.8, 0, L.PLUG_Z0), new THREE.Vector3(CORR_X[c] + 1.8, 0, L.PLUG_Z0), new THREE.Vector3(CORR_X[c] - 1.8, 1.4, L.PLUG_Z1), new THREE.Vector3(CORR_X[c] + 1.8, 1.4, L.PLUG_Z1)], cam));
    const castleTop = [new THREE.Vector3(0, CASTLE_TOP, L.CASTLE_Z - 1.3), new THREE.Vector3(0, FLAG_TOP_C, L.CASTLE_Z - 1.3), new THREE.Vector3(-SIDE_TOWER_X, FLAG_TOP_S, L.CASTLE_Z - 0.75), new THREE.Vector3(SIDE_TOWER_X, FLAG_TOP_S, L.CASTLE_Z - 0.75)];
    const castleR = this.rect([...castleTop, new THREE.Vector3(-7.9, 0, L.CASTLE_Z), new THREE.Vector3(7.9, 0, L.CASTLE_Z)], cam);
    const fzz = opts.f != null ? frontZ(opts.f) : this.w.red.front;
    const frontY = Math.round(this.projectPx(new THREE.Vector3(0, 0, fzz), cam).y * 10) / 10;
    const stageR = this.stageEl.getBoundingClientRect();
    return {
      page: { W: this.pageW, H: this.pageH, pitch: this.sol.pitch, fov: this.sol.fov, depthE: this.sol.e, fallback: this.sol.fallback, dpr: this.gl.getPixelRatio() },
      cannon: { cartX: cx, ...this.rect(box, cam) },
      ring: this.rect(ring, cam),
      boards, gates, plugs,
      castle: castleR,
      front: { z: +fzz.toFixed(2), y: frontY },
      fort: { y: Math.round(this.projectPx(new THREE.Vector3(0, 0.62, this.w.fort.position.z), cam).y * 10) / 10 },
      hudBottom: Math.round((this.hudEl.getBoundingClientRect().bottom - stageR.top) * 10) / 10,
      shake: opts.shake ?? this.shakeNow,
    };
  }
  peakRects() {
    const out = [];
    for (const cx of [-CANNON_TRAVEL, CANNON_TRAVEL]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) out.push(this.rects({ cartX: cx, shake: [sx * SHAKE_MAX, sy * SHAKE_MAX * 0.75] }));
    return out;
  }
  solver() { return { textFrac: this.textFrac, sol: this.sol, ev: evaluate(this.sol.pitch, this.sol.fov, this.sol.D, this.sol.tz, this.pageW, this.pageH, this.textFrac) }; }
  bodies() {
    const { red, blue, parts } = this.w;
    return {
      red: { hero: red.heroDrawn, impostor: red.impDrawn, densityField: 1 },
      blue: { hero: blue.heroDrawn, mid: blue.midDrawn, impostor: blue.impDrawn, army: blue.armyDrawn },
      particles: parts.live,
      trisPerBody: { redHero: red.hero.model.tris + red.hero.model.hullTris, blueHero: blue.hero.model.tris + blue.hero.model.hullTris, blueMid: blue.mid.model.tris, impostor: 2 },
    };
  }
}

/** drawn army target for A (the same mapping BlueArmy uses) */
function blueTarget(A: number): number { return A <= 0 ? 0 : A <= 320 ? A : Math.min(3600, 320 + Math.sqrt(A - 320) * 18); }

const RET_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrixOr(vec4(position, 1.0)); }`
  .replace('instanceMatrixOr(vec4(position, 1.0))', '\n#ifdef USE_INSTANCING\ninstanceMatrix * vec4(position, 1.0)\n#else\nvec4(position, 1.0)\n#endif\n');
// FEVER aim: a pulsing gold-red reticle on the plug the pop will blast
const RET_FS = /* glsl */ `
uniform float uTime; uniform float uOn;
varying vec2 vUv;
void main(){
  if (uOn < 0.01) discard;
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float pulse = 0.5 + 0.5 * sin(uTime * 9.0);
  float ring = smoothstep(0.66, 0.72, r) * (1.0 - smoothstep(0.84, 0.9, r));
  float inner = smoothstep(0.24, 0.28, r) * (1.0 - smoothstep(0.36, 0.4, r));
  float ang = atan(q.y, q.x) + uTime * 1.5;
  float ticks = step(0.75, fract(ang / 6.2831853 * 4.0)) * smoothstep(0.86, 0.9, r) * (1.0 - smoothstep(0.98, 1.0, r));
  float cross = (1.0 - smoothstep(0.03, 0.06, abs(q.x))) * step(0.42, abs(q.y)) * step(abs(q.y), 0.64) + (1.0 - smoothstep(0.03, 0.06, abs(q.y))) * step(0.42, abs(q.x)) * step(abs(q.x), 0.64);
  float a = max(max(ring, inner), max(ticks, cross));
  if (a < 0.01) discard;
  vec3 c = mix(vec3(1.0, 0.85, 0.25), vec3(1.0, 0.3, 0.2), pulse * 0.6);
  gl_FragColor = vec4(c, a * (0.75 + 0.25 * pulse) * uOn);
}`;
// P2b 8: the lane light under the corridor the cannon fires into (soft, brighter toward the gate, flowing up-field)
const LANE_FS = /* glsl */ `
uniform float uTime; uniform float uOn;
varying vec2 vUv;
void main(){
  if (uOn < 0.01) discard;
  float ex = abs(vUv.x - 0.5) * 2.0;
  float side = 1.0 - smoothstep(0.55, 1.0, ex);
  float flow = 0.75 + 0.25 * sin(vUv.y * 24.0 - uTime * 6.0);
  float a = side * (0.10 + 0.16 * vUv.y) * flow * uOn;
  gl_FragColor = vec4(0.55, 0.8, 1.0, a);
}`;
const LANTERN_FS = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float a = (1.0 - smoothstep(0.0, 1.0, length(q))) * (0.42 + 0.06 * sin(uTime * 3.0 + vUv.x * 3.0));
  if (a < 0.004) discard;
  gl_FragColor = vec4(1.0, 0.72, 0.36, a);
}`;

/** U1 A4: falling snow (stage 3's ice night): 170 soft flakes in a box over the courtyard and the field, falling and
 *  drifting in the vertex shader (no per-frame work on the CPU); small and sparse so the field stays readable */
function snowfall(time: THREE.IUniform, scale: THREE.IUniform): THREE.Points {
  const N = 220, pos = new Float32Array(N * 3), ph = new Float32Array(N);
  let sd = 9;
  const rr = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
  for (let i = 0; i < N; i++) { pos[i * 3] = -9 + rr() * 18; pos[i * 3 + 1] = rr() * 9; pos[i * 3 + 2] = L.CASTLE_Z - 1 + rr() * (15 - L.CASTLE_Z); ph[i] = rr(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false,
    uniforms: { uTime: time, uScale: scale },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uScale; attribute float aPh; varying float vA;
      void main(){
        vec3 p = position;
        float sp = 0.55 + 0.5 * aPh;
        p.y = mod(p.y - uTime * sp, 9.0);
        // (U1.1 B5) a flake fades in at the top and out at the floor (no pop at the wrap)
        float fade = smoothstep(0.0, 0.9, p.y) * (1.0 - smoothstep(8.1, 9.0, p.y));
        p.x += sin(uTime * (0.5 + aPh) + aPh * 6.28) * 0.35;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        // (U1.1 B5) drawing-buffer pixels follow the renderer's pixel ratio (uScale, capped at 2 like the renderer): a 1x
        // screen gets the same size on screen as a 2x / 3x phone (where 1.5 * 2 = the U1 factor 3)
        gl_PointSize = (3.0 + 3.4 * aPh) * (34.0 / -mv.z) * 1.5 * uScale;
        vA = (0.6 + 0.35 * aPh) * fade;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = (1.0 - smoothstep(0.45, 1.0, d)) * vA;
        if (a < 0.02) discard;
        gl_FragColor = vec4(1.0, 1.0, 1.0, a);
      }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 18;
  return pts;
}

const chipTexs = new Map<number, THREE.Texture>();
/** the small xN chip a gold body carries in flight (N = what a gold body is worth in this build of the rules) */
function chipTexture(mult = 3): THREE.Texture {
  const hit = chipTexs.get(mult);
  if (hit) return hit;
  const label = '×' + mult;
  const c = document.createElement('canvas');
  // (U1: twice the pixels - the chip is drawn about 45 px wide now, 90 device px on a 2x screen)
  c.width = 256; c.height = 148;
  const paint = () => {
    const x = c.getContext('2d');
    if (x) {
      x.fillStyle = '#14234B';
      x.beginPath(); x.roundRect(8, 12, 240, 124, 52); x.fill();
      x.fillStyle = '#FFD84A';
      x.beginPath(); x.roundRect(20, 24, 216, 100, 40); x.fill();
      x.font = `900 92px ${FONT}`;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.lineWidth = 16; x.strokeStyle = '#8A4B00'; x.lineJoin = 'round'; x.strokeText(label, 128, 78);
      x.fillStyle = '#FFFFFF'; x.fillText(label, 128, 78);
    }
  };
  const t = keep(paintedTexture('chip' + mult, c, paint, [128, 40])); // (the probe: inside the gold plate)
  chipTexs.set(mult, t);
  return t;
}
void RED_SCALE; void danger; void fmt;
