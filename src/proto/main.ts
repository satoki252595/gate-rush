// Gate Rush v3 P0b: one-screen visual prototype of the v1 diorama (throwaway). Not the game: no rules, a scripted
// 70 s loop over the stage-1 picture. See DIRECTION 2.2 / 2.5 / 2.7 / 7 (P0) and the P0b brief (judges' fixes).
import * as THREE from 'three';
import { shared } from '../render/materials';
import { Particles, PK } from '../render/particles';
import { Crowd } from '../render/crowd';
import { buildSoldier } from '../render/models/soldier';
import { PAL } from '../render/palette';
import { disposeTree } from '../render/dispose';
import { InputController } from '../input/input';
import * as L from './layout';
import { solve, evaluate, CANNON_Z, CANNON_TRAVEL, CORR_X, CART_HW, CART_H, CART_HD, RING_R, BOARD_W, BOARD_H, BOARD_Y, BOARD_TILT, INNER_HALF, SHAKE_MAX, DIV_X, CORR_NEAR, POST_H, GAUGE_H, FLAG_TOP_C, FLAG_TOP_S, SIDE_TOWER_X, CASTLE_TOP, type Solution } from './layout';
import { buildFloor, buildSkyCard, buildScenery, buildWalls, buildCastle, buildFort, COL, type Castle } from './art';
import { buildGates, boardTextures, Plugs, GATE_COL, type Gates } from './gates';
import { Cart } from './cart';
import { RedHorde, BlueArmy, BLUE_SCALE } from './crowds';
import { Ribbon, streamTrails } from './fx';
import { stateAt, BEATS, LOOP, fmt, type ScriptState } from './script';
import type { Trails } from '../render/particles';

THREE.ColorManagement.enabled = false;

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const app = $('app'), stageEl = $('stage'), canvas = $('game') as HTMLCanvasElement, labels = $('labels');
const rcEl = $('rc'), bcEl = $('bc'), hint = $('hint');
const flashEl = $('flash'), redGlowEl = $('redglow'), feverEdgeEl = $('feverEdge'), speedEl = $('speed');
const gaugeEl = $('gauge'), gaugeFill = $('gfill'), gaugeTxt = $('gtxt');

// visual stream rate (bodies per second while firing). The design fires 6/s; ?stream=N previews another rate.
const params = new URLSearchParams(location.search);
let STREAM = Math.max(1, Math.min(40, Number(params.get('stream')) || 6));

const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
gl.outputColorSpace = THREE.LinearSRGBColorSpace;
gl.setClearColor(COL.sky);
const DPR_CAP = 2;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 0.68, 1, 220);
const time = shared.uTime;
shared.uFogColor.value.set('#D7EAF8');
shared.uFogNear.value = 3;
shared.uFogFar.value = 17;
shared.uFogMax.value = 0.14;
shared.uDirColor.value.set('#FFF6E0');

// ---------------------------------------------------------------------------------------------------
// camera rig: base pose written ONLY by layout() (the solver); shake / FOV punch / dolly are additive and decay
const basePos = new THREE.Vector3(), baseTgt = new THREE.Vector3();
let baseFov = 34;
interface Env { amp: number; dur: number; t: number }
let shakes: Env[] = [];
let punch: Env = { amp: 0, dur: 1, t: 1 };
let dollyE: Env = { amp: 0, dur: 1, t: 1 };
let rigT = 0;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function envK(e: Env): number {
  if (e.t >= e.dur) return 0;
  const u = e.t / e.dur;
  return u < 0.2 ? Math.sin((u / 0.2) * Math.PI * 0.5) : 1 - ease((u - 0.2) / 0.8);
}
function shake(amp: number, dur: number) { shakes.push({ amp: Math.min(amp, SHAKE_MAX), dur, t: 0 }); if (shakes.length > 5) shakes.shift(); }
function fovPunch(deg: number, dur: number) { punch = { amp: Math.max(0, deg), dur, t: 0 }; }
function dolly(frac: number, dur: number) { dollyE = { amp: Math.max(0, frac), dur, t: 0 }; }
let shakeNow: [number, number] = [0, 0];
function applyRig(dt: number, cam: THREE.PerspectiveCamera) {
  rigT += dt;
  for (const s of shakes) s.t += dt;
  shakes = shakes.filter((s) => s.t < s.dur);
  punch.t += dt; dollyE.t += dt;
  const pos = basePos.clone(), tgt = baseTgt.clone();
  const dl = dollyE.amp * envK(dollyE);
  if (dl) pos.addScaledVector(pos.clone().sub(tgt), dl);
  let sx = 0, sy = 0;
  for (const s of shakes) {
    const a = s.amp * (1 - s.t / s.dur);
    const ph = rigT * 47 + s.dur * 13;
    sx += a * Math.sin(ph); sy += a * 0.75 * Math.sin(ph * 1.37 + 1.1);
  }
  sx = THREE.MathUtils.clamp(sx, -SHAKE_MAX, SHAKE_MAX);
  sy = THREE.MathUtils.clamp(sy, -SHAKE_MAX * 0.75, SHAKE_MAX * 0.75);
  shakeNow = [sx, sy];
  pos.x += sx; tgt.x += sx; pos.y += sy; tgt.y += sy;
  cam.position.copy(pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(tgt);
  cam.fov = baseFov + punch.amp * envK(punch);
  cam.aspect = pageW / pageH;
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
}

// ---------------------------------------------------------------------------------------------------
// world (rebuilt when the solver changes the field depth or the pitch)
interface World {
  e: number; pitch: number;
  root: THREE.Group; sky: THREE.Mesh; castle: Castle; gates: Gates; plugs: Plugs; cart: Cart;
  red: RedHorde; blue: BlueArmy; parts: Particles; trails: Trails; ribbon: Ribbon; fort: THREE.Group; crew: Crowd;
}
let w: World;
const textFrac = Math.min(...boardTextures().map((b) => b.textFrac));
const crewModel = buildSoldier('blue');

function buildWorld(e: number, pitch: number): World {
  const root = new THREE.Group();
  const sky = buildSkyCard(pitch);
  root.add(sky, buildFloor(), buildScenery(), buildWalls());
  const castle = buildCastle(pitch);
  root.add(castle.group);
  const gates = buildGates(time, pitch);
  root.add(gates.group);
  const plugs = new Plugs(root);
  const cart = new Cart(time, pitch);
  cart.group.position.set(0, 0, CANNON_Z);
  root.add(cart.group);
  const red = new RedHorde(gl, pitch, root);
  const blue = new BlueArmy(gl, pitch, root);
  const parts = new Particles(900);
  const trails = streamTrails();
  const ribbon = new Ribbon(time);
  const fort = buildFort();
  const crew = new Crowd(crewModel, 8, { outlineColor: PAL.navy, outlineWidth: 0.07, bob: { freq: 9, amp: 0.18, tilt: 0.14 }, shadow: false });
  root.add(parts.mesh, trails.mesh, ribbon.mesh, fort, crew.group);
  return { e, pitch, root, sky, castle, gates, plugs, cart, red, blue, parts, trails, ribbon, fort, crew };
}

// ---------------------------------------------------------------------------------------------------
// page size + camera solve (visualViewport, never 100vh)
let sol: Solution;
let pageW = 0, pageH = 0;
function readViewport(): [number, number] {
  const vv = window.visualViewport;
  return [Math.round(vv ? vv.width : window.innerWidth), Math.round(vv ? vv.height : window.innerHeight)];
}
function layout(force = false): void {
  const [vw, vh] = readViewport();
  app.style.width = vw + 'px';
  app.style.height = vh + 'px';
  const W = Math.min(vw, 480), H = vh;
  if (!force && W === pageW && H === pageH) return;
  pageW = W; pageH = H;
  sol = solve(W, H, textFrac);
  if (!w || w.e !== sol.e || w.pitch !== sol.pitch) {
    const keepT = tS, wasStarted = started;
    if (w) { scene.remove(w.root); disposeTree(w.root); }
    w = buildWorld(sol.e, sol.pitch);
    scene.add(w.root);
    if (wasStarted) seek(keepT);
  }
  gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
  gl.setSize(W, H, false);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  camera.aspect = W / H;
  baseFov = sol.fov;
  const p = (sol.pitch * Math.PI) / 180;
  basePos.set(0, sol.D * Math.sin(p), sol.tz + sol.D * Math.cos(p));
  baseTgt.set(0, 0, sol.tz);
  applyRig(0, camera);
  placeFort();
  input.setTravel(sol.sCannon);
}
/** the parapet sits in the thumb band: its top edge just above the FEVER gauge band */
function placeFort(): void {
  const want = pageH - GAUGE_H + 2;
  let best = CANNON_Z + 2.5, bd = 1e9;
  for (let z = CANNON_Z + 1.8; z < 16; z += 0.05) {
    const y = projectPx(new THREE.Vector3(0, 0.62, z)).y;
    const d = Math.abs(y - want);
    if (d < bd) { bd = d; best = z; }
  }
  w.fort.position.z = best;
}
let resizeT = 0;
const onResize = () => { clearTimeout(resizeT); resizeT = window.setTimeout(() => layout(), 60); };
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);
window.visualViewport?.addEventListener('resize', onResize);
window.visualViewport?.addEventListener('scroll', onResize);

// ---------------------------------------------------------------------------------------------------
// input: R2.2 input.ts unchanged. stageId 4 = no lane assist (its assist snaps to the 4 v2 lanes).
const input = new InputController(stageEl);
const cannonPx = () => { const p = projectPx(new THREE.Vector3(w ? w.cart.x : 0, 0.3, CANNON_Z)); return { x: p.x, y: p.y }; };
input.configure({ travelPerU: 22, stageId: 4, cannonPx, ready: () => false, pageH: () => pageH, pageW: () => pageW }, 0);
input.enabled = true;

// ---------------------------------------------------------------------------------------------------
// state
let started = false;
let paused = false;
let tS = 0;
let hitstop = 0;
let lastTouchT = -99;
let manual = false;
let fireAcc = 0;
let cartX = 0;
let st: ScriptState = stateAt(0);
let flagFall = 0, towerRock = 0, doorT = -1, castleShake = 0, glowK = 0, speedK = 0;
let fastForward = false;
const lastFeed = [-9, -9, -9];
const fanT = [0, 0, 0];
let wallAcc = 0;
const impacts: { t: number; power: number }[] = [];
const rcScale = { v: 1 }, bcScale = { v: 1 };

input.onFirstTouch = () => { if (!started) start(); };
function start() {
  started = true;
  hint.style.display = 'none';
  dolly(0.2, 1.4);
}

$('pause').addEventListener('click', () => { paused = !paused; });
$('snd').addEventListener('click', (e) => { const b = e.currentTarget as HTMLElement; b.style.opacity = b.style.opacity === '0.5' ? '1' : '0.5'; });

function resetWorld() {
  // a fresh plug set / door / flags: rebuild the scene objects that a loop consumes
  scene.remove(w.root); disposeTree(w.root);
  w = buildWorld(sol.e, sol.pitch);
  scene.add(w.root);
  placeFort();
  flagFall = towerRock = castleShake = glowK = speedK = 0;
  doorT = -1;
  hitstop = 0; fireAcc = 0; wallAcc = 0;
  lastFeed.fill(-9); fanT.fill(0);
  impacts.length = 0;
  shakes = []; punch.t = punch.dur; dollyE.t = dollyE.dur;
  for (const el of Array.from(labels.children)) el.remove();
  popLive.fill(0);
}

// ---------------------------------------------------------------------------------------------------
// projection helpers
const tmpV = new THREE.Vector3();
function projectPx(v: THREE.Vector3, cam: THREE.Camera = camera): { x: number; y: number } {
  tmpV.copy(v).project(cam);
  return { x: (tmpV.x + 1) / 2 * pageW, y: (1 - tmpV.y) / 2 * pageH };
}

// ---------------------------------------------------------------------------------------------------
// DOM labels (pops, banners)
const popLive = [0, 0, 0];
function pop(gate: number, text: string, big = false) {
  if (fastForward) return;
  const nowMs = performance.now();
  if (nowMs < popLive[gate]) return;
  popLive[gate] = nowMs + (big ? 900 : 520);
  const el = document.createElement('div');
  el.className = 'pop g' + gate;
  el.textContent = text;
  labels.appendChild(el);
  // starts just above the arch crown (never over the board) and floats up
  const p = projectPx(new THREE.Vector3(CORR_X[gate] + (Math.random() - 0.5) * 0.6, POST_H + 2.5, L.GATE_Z - 0.3));
  const wd = el.offsetWidth || 40;
  const x0 = Math.max(4, Math.min(pageW - wd - 4, p.x - wd / 2));
  const y0 = p.y - el.offsetHeight;
  el.style.transform = `translate(${x0}px, ${y0}px)`;
  const s = big ? 1.1 : 1;
  el.animate([
    { transform: `translate(${x0}px, ${y0 + 6}px) scale(${0.5 * s})`, opacity: 0 },
    { transform: `translate(${x0}px, ${y0 - 4}px) scale(${1.3 * s})`, opacity: 1, offset: 0.16 },
    { transform: `translate(${x0}px, ${y0 - 14}px) scale(${s})`, opacity: 1, offset: 0.7 },
    { transform: `translate(${x0}px, ${y0 - 22}px) scale(${s})`, opacity: 0 },
  ], { duration: big ? 900 : 520, easing: 'ease-out' }).onfinish = () => el.remove();
}
function banner(kind: string, text: string, dur: number) {
  if (fastForward) return;
  const el = document.createElement('div');
  el.className = 'banner ' + kind;
  el.innerHTML = `<span>${text}</span>`;
  labels.appendChild(el);
  el.animate([
    { transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.12 },
    { transform: 'scale(1)', opacity: 1, offset: 0.2 }, { transform: 'scale(1)', opacity: 1, offset: 0.85 }, { transform: 'scale(0.9)', opacity: 0 },
  ], { duration: dur, easing: 'ease-out' }).onfinish = () => el.remove();
}

// ---------------------------------------------------------------------------------------------------
// beats
function beat(type: string, g = 1, n = 0) {
  switch (type) {
    case 'firstFlood': pop(1, '+20', true); fovPunch(1.6, 0.5); bcScale.v = 1.2; gatePass(1, 22); break;
    case 'pop':
      if (g === 2) { surge('big'); pop(2, '+999', true); bcScale.v = 1.22; }
      else { pop(g, '+' + n, g === 0); bcScale.v = 1.12; }
      break;
    case 'secondFlood': pop(0, '+99', true); gatePass(0, 28); break;
    case 'crack1': case 'crack2': shake(0.05, 0.2); break;
    case 'break': breakPlug(g === 0 ? 0 : 1); break;
    case 'horn': banner('horn', 'てきの とつげき!', 2600); break;
    case 'feverPop': banner('fever', 'FEVER!', 1500); fovPunch(2.6, 0.9); shake(0.08, 0.4); sparkle(w.cart.x, 2.4, CANNON_Z, 30); speedK = 1; break;
    case 'win': banner('win', 'しょうり!', 5200); shake(0.12, 0.8); flagFall = 0.0001; towerRock = 1; confetti(); glowK = 1; break;
    case 'doorBurst': burstDoor(); break;
    case 'surgeMini': surge('mini'); break;
    default: break;
  }
}

/** one gate pass: the gate pulses, k bodies burst out of it in a fan */
function gatePass(g: number, k: number) {
  w.gates.pulse[g] = 1;
  w.blue.fan(g, k, BlueArmy.drawnFor(st.A));
  if (fastForward) return;
  const c = GATE_COL[g];
  for (let i = 0; i < 6; i++) w.parts.spawn({ x: CORR_X[g] + (Math.random() - 0.5) * 2.4, y: 1 + Math.random() * 2.2, z: L.GATE_Z - 0.3, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 2, vz: -1 - Math.random() * 2, g: 3, life: 0.5, size: 0.32, color: i % 2 ? c.glow : '#FFFFFF', kind: PK.Spark });
}

/** the x999 surge: a rolling crest out of the live mouths that hits the red front together */
function surge(kind: 'first' | 'big' | 'mini') {
  const gates = kind === 'mini' ? [0, 1, 0, 1, 2] : st.fever ? [2, 2, 2, 1, 0] : [2, 2, 2, 2, 1, 0];
  const dur = w.blue.wave(kind === 'first' ? 260 : kind === 'big' ? 190 : 110, gates, kind === 'mini' ? 0.8 : 0.95);
  impacts.push({ t: tS + dur, power: kind === 'first' ? 1.25 : kind === 'big' ? 1 : 0.7 });
  w.gates.pulse[2] = 1; w.gates.pulse[1] = Math.max(w.gates.pulse[1], 0.6); w.gates.pulse[0] = Math.max(w.gates.pulse[0], 0.6);
  shake(0.07, 0.3);
  speedK = Math.max(speedK, 0.5);
}
function impact(power: number) {
  w.red.knock = 1.1 * power;
  w.red.fling(Math.round(26 * power), power);
  shake(0.13 * power, 0.5);
  castleShake = Math.max(castleShake, 0.5);
  towerRock = Math.max(towerRock, 0.35);
  glowK = Math.max(glowK, 0.9);
  hitstop = Math.max(hitstop, power > 1.1 ? 0.12 : 0.05);
  if (fastForward) return;
  for (let i = 0; i < 22; i++) {
    const x = -INNER_HALF + 0.3 + Math.random() * (INNER_HALF * 2 - 0.6);
    const z = w.red.frontAt(x) + 0.2;
    w.parts.spawn({ x, y: 0.4 + Math.random() * 0.6, z, vx: (Math.random() - 0.5) * 3, vy: 2.5 + Math.random() * 3, vz: (Math.random() - 0.5) * 2, g: 5, drag: 1.2, life: 0.6, size: 0.5, grow: 1.6, color: Math.random() < 0.7 ? '#FFFFFF' : '#CFE6FF', alpha: 0.9, kind: PK.Puff });
    if (i % 2) w.parts.spawn({ x, y: 0.8, z, vx: (Math.random() - 0.5) * 4, vy: 4 + Math.random() * 3, vz: -1 - Math.random() * 2, g: 9, life: 0.5, size: 0.4, color: '#FFFFFF', kind: PK.Spark });
  }
}

function breakPlug(i: number) {
  const g = i === 0 ? 0 : 2;
  const flying = w.plugs.blast(i, i === 0 ? 1 : 1.35);
  hitstop = i === 0 ? 0.15 : 0.2;
  shake(i === 0 ? 0.14 : SHAKE_MAX, i === 0 ? 0.5 : 0.7);
  fovPunch(i === 0 ? 1.2 : 2.4, 0.6);
  w.gates.pulse[g] = 1;
  if (i === 1) surge('first');
  if (fastForward) return;
  for (const c of flying) chunks(c.x, c.y + c.sy / 2, c.z, 4);
  for (let k = 0; k < (i === 0 ? 40 : 70); k++) {
    w.parts.spawn({ x: CORR_X[g] + (Math.random() - 0.5) * 3.4, y: 0.4 + Math.random() * 1.4, z: L.PLUG_Z1 + Math.random() * (L.PLUG_Z0 - L.PLUG_Z1), vx: (Math.random() - 0.5) * 7, vy: 3 + Math.random() * 6, vz: (Math.random() - 0.3) * 5, g: 14, drag: 0.6, life: 0.9 + Math.random() * 0.5, size: 0.22 + Math.random() * 0.25, color: k % 4 ? '#FFFFFF' : '#CFE0F7', kind: PK.Chunk, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 10 });
  }
  powder(CORR_X[g], (L.PLUG_Z0 + L.PLUG_Z1) / 2, 26);
  sparkle(CORR_X[g], 2.2, L.GATE_Z, 26);
}
function chunks(x: number, y: number, z: number, n: number) {
  for (let k = 0; k < n; k++) w.parts.spawn({ x: x + (Math.random() - 0.5) * 0.6, y, z, vx: (Math.random() - 0.5) * 4, vy: 3 + Math.random() * 3, vz: 1 + Math.random() * 2, g: 14, drag: 0.5, life: 0.8, size: 0.2 + Math.random() * 0.2, color: k % 3 ? '#FFFFFF' : '#D3E2F7', kind: PK.Chunk, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 12 });
}
function powder(x: number, z: number, n: number) {
  for (let i = 0; i < n; i++) w.parts.spawn({ x: x + (Math.random() - 0.5) * 3, y: 0.8 + Math.random(), z: z + (Math.random() - 0.5) * 2, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 2, vz: (Math.random() - 0.5) * 2, g: 6, drag: 1.5, life: 0.75, size: 0.55, grow: 1.7, color: '#FFFFFF', alpha: 0.9, kind: PK.Puff });
}
function sparkle(x: number, y: number, z: number, n: number) {
  if (fastForward) return;
  for (let i = 0; i < n; i++) w.parts.spawn({ x: x + (Math.random() - 0.5) * 2.4, y: y + Math.random() * 1.5, z: z + (Math.random() - 0.5) * 2, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 3, g: 4, life: 0.9, size: 0.38, color: '#FFD84A', kind: PK.Spark });
}
function confetti() {
  if (fastForward) return;
  const cols = ['#FFD84A', '#38BDF8', '#A78BFA', '#FFFFFF', '#2563EB', '#FB7185'];
  for (let i = 0; i < 150; i++) w.parts.spawn({ x: (Math.random() - 0.5) * 12, y: 4 + Math.random() * 4, z: L.CASTLE_Z + 2 + Math.random() * 7, vx: (Math.random() - 0.5) * 2, vy: Math.random() * 2, vz: (Math.random() - 0.5) * 2, g: 3, drag: 1.2, life: 2.6 + Math.random(), size: 0.22, color: cols[i % cols.length], kind: PK.Confetti, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 8, sway: 1.2 });
}
function burstDoor() {
  doorT = 0;
  w.blue.conquer = true;
  shake(0.15, 0.6);
  castleShake = 1;
  if (fastForward) return;
  const z = w.castle.doorZ + 0.3;
  for (let i = 0; i < 26; i++) w.parts.spawn({ x: (Math.random() - 0.5) * 1.8, y: 0.3 + Math.random() * 1.4, z, vx: (Math.random() - 0.5) * 6, vy: 3 + Math.random() * 5, vz: 2 + Math.random() * 4, g: 12, drag: 0.4, life: 1.1, size: 0.28, color: i % 3 ? '#B45309' : '#7C3A0A', kind: PK.Chunk, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 12 });
  for (let i = 0; i < 20; i++) w.parts.spawn({ x: (Math.random() - 0.5) * 2.6, y: 0.4, z, vx: (Math.random() - 0.5) * 3, vy: 1.5 + Math.random(), vz: 1 + Math.random() * 2, g: 1, drag: 1, life: 1.2, size: 0.9, grow: 2, color: '#E9EEF6', alpha: 0.85, kind: PK.Puff });
}

// ---------------------------------------------------------------------------------------------------
// one simulation step (script time dt, real time dtR)
function step(dt: number, dtR: number) {
  const t0 = tS;
  tS += dt;
  if (tS >= LOOP) { tS -= LOOP; resetWorld(); }
  st = stateAt(tS);
  if (tS >= t0) for (const b of BEATS) if (b.t > t0 && b.t <= tS) beat(b.type, b.gate, b.n);
  for (let i = impacts.length - 1; i >= 0; i--) if (impacts[i].t <= tS) { impact(impacts[i].power); impacts.splice(i, 1); }
  const { red, blue, cart, gates, plugs, castle, parts } = w;

  // ---- cart: manual (finger) or autopilot
  if (input.down) { manual = true; lastTouchT = rigT; }
  if (manual && rigT - lastTouchT > 6) manual = false;
  input.targetX = THREE.MathUtils.clamp(input.targetX, -CANNON_TRAVEL, CANNON_TRAVEL);
  const want = manual ? input.targetX : st.autoX;
  const vmax = 22 * dt;
  cartX += THREE.MathUtils.clamp(want - cartX, -vmax, vmax);
  if (!manual) input.targetX = cartX;
  cart.x = cartX;

  // ---- stream
  if (st.fire) {
    fireAcc += dt * STREAM * (st.fever ? 1.5 : 1);
    while (fireAcc >= 1) { fireAcc -= 1; fireShot(); }
  }
  updateShots(dt);
  // gates whose queue keeps working while the cannon feeds another corridor (DIRECTION 3.3) keep fanning out
  for (let g = 0; g < 3; g++) {
    if (st.emit[g] <= 0 || !st.gateOpen[g] || tS < 1.5 || tS - lastFeed[g] < 0.7) { fanT[g] = 0; continue; }
    fanT[g] += dt;
    const period = g === 1 ? 0.45 : g === 0 ? 0.7 : 1.0;
    if (fanT[g] >= period) { fanT[g] -= period; gatePass(g, g === 1 ? 14 : g === 0 ? 18 : 26); }
  }
  blue.source = [st.emit[0], st.emit[1], st.emit[2]];

  // ---- red horde + squad
  red.squad = st.squad ? { ...st.squad } : { n: 0, gate: 1, t: 0, show: 0 };
  red.creep = st.creep;
  const dentK = Math.min(1, st.A / 260) * Math.max(0, Math.min(1, (3200 - st.A) / 1400));
  red.update(st.R, rigT, st.A > 0 ? 1 : 0, [0, 1, 2].map((g) => (st.emit[g] > 0 && st.R > 0 ? dentK : 0)), dt);
  if (!fastForward) for (const p of red.poofs.slice(0, 4)) {
    parts.spawn({ x: p.x, y: 0.4, z: p.z, vx: (Math.random() - 0.5) * 1.5, vy: 2.2, vz: -0.5, g: 5, drag: 1, life: 0.45, size: 0.42, grow: 1.5, color: '#FFE4E0', alpha: 0.85, kind: PK.Puff });
    parts.spawn({ x: p.x, y: 0.6, z: p.z, vx: (Math.random() - 0.5) * 2, vy: 3, vz: -0.3, g: 9, life: 0.45, size: 0.28, color: '#FF6A5A', kind: PK.Spark });
  }
  // ---- blue army
  blue.flood = tS > 45.8 && tS < 62.2;
  if (blue.flood) { wallAcc += dt * 7; while (wallAcc >= 1) { wallAcc -= 1; blue.wallRun(1); } }
  blue.update(dt, st.A, (x) => red.frontAt(x), st.churn, rigT, st.R > 0);
  if (!fastForward) {
    for (const l of blue.losses.slice(0, 4)) parts.spawn({ x: l.x, y: l.y + 0.5, z: l.z - 0.2, vx: (Math.random() - 0.5) * 2, vy: 2, vz: -0.4, g: 6, life: 0.35, size: 0.34, color: Math.random() < 0.5 ? '#FFFFFF' : '#BFE3FF', kind: PK.Spark });
    for (const c of blue.crest.slice(0, 6)) {
      parts.spawn({ x: c.x, y: c.y + 0.4, z: c.z - 0.3, vx: (Math.random() - 0.5) * 1.5, vy: 1.5 + Math.random() * 2, vz: -1.5, g: 4, drag: 1.4, life: 0.4, size: 0.45, grow: 1.5, color: '#FFFFFF', alpha: 0.7, kind: PK.Puff });
      parts.spawn({ x: c.x, y: c.y + 0.6, z: c.z, vx: (Math.random() - 0.5) * 2, vy: 2.5, vz: -2, g: 6, life: 0.4, size: 0.3, color: '#9AD6FF', kind: PK.Spark });
    }
    if (st.R > 0 && st.A > 0 && Math.random() < dt * (st.churn > 20 ? 30 : 10)) {
      const x = (Math.random() - 0.5) * 11;
      parts.spawn({ x, y: 0.6 + Math.random() * 0.4, z: red.frontAt(x) + 0.2, vx: (Math.random() - 0.5) * 2, vy: 2.5, vz: 0, g: 8, life: 0.4, size: 0.45, color: '#FFFFFF', kind: PK.Spark });
    }
  }

  // ---- plugs: blocks chip away with the HP, with chunks and powder
  for (const i of [0, 1]) {
    if (!st.gateOpen[i === 0 ? 0 : 2]) {
      const broke = plugs.setHp(i, st.plugHp[i] / st.plugMax[i]);
      if (!fastForward) for (const c of broke) { chunks(c.x, c.y + c.sy * 0.6, c.z, 6); powder(c.x, c.z, 3); }
    }
  }
  plugs.update(dt, rigT);

  // ---- gates: live halo, pass pulse (arch bounce + board flash), horn warning rings
  for (let g = 0; g < 3; g++) {
    gates.pulse[g] = Math.max(0, gates.pulse[g] - dt * 3.2);
    const open = st.gateOpen[g], live = open && st.emit[g] > 0;
    const pu = gates.pulse[g];
    gates.portals[g].uniforms.uOn.value = open ? 1 : 0;
    gates.portals[g].uniforms.uPulse.value = pu;
    gates.halos[g].uniforms.uOn.value = live ? 1 : 0;
    gates.halos[g].uniforms.uPulse.value = pu;
    gates.rings[g].uniforms.uOn.value = live ? 1 : 0;
    gates.rings[g].uniforms.uWarn.value = st.horn > 0 && st.hornGate === g ? st.horn * (0.6 + 0.4 * Math.sin(rigT * 12)) : st.squad && st.squad.gate === g && st.squad.n > 0 ? 0.8 : 0;
    const dim = open ? 0 : 0.3;
    (gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(pu > dim ? 1 : 0.6, pu > dim ? 1 : 0.65, pu > dim ? 1 : 0.8, Math.max(dim, pu * 0.45));
    gates.arches[g].scale.setScalar(1 + pu * 0.1);
    const b = gates.boards[g];
    b.scale.setScalar(1 + pu * 0.08);
    (b.material as THREE.MeshBasicMaterial).color.setScalar(1 + pu * 0.35);
  }

  // ---- castle: cracks as the horde falls, glowing windows when hit, flags whip, towers rock, the door bursts
  const crackN = st.R < 400 ? 8 : st.R < 900 ? 6 : st.R < 1300 ? 4 : st.R < 1700 ? 2 : 0;
  for (let k = 0; k < crackN; k++) castle.cracks.setMatrixAt(k, castle.crackSlots[k]);
  castle.cracks.count = crackN;
  castle.cracks.instanceMatrix.needsUpdate = true;
  glowK = Math.max(st.win ? 0.7 : 0, glowK - dt * 1.4);
  castle.glow.value = glowK;
  castleShake = Math.max(0, castleShake - dt * 1.6);
  castle.group.position.x = Math.sin(rigT * 50) * 0.05 * castleShake;
  if (flagFall > 0) flagFall = Math.min(1, flagFall + dt * 1.2);
  towerRock = Math.max(0, towerRock - dt * 0.6);
  castle.flags.forEach((f, i) => {
    const u = flagFall;
    f.rotation.z = (i % 2 ? -1 : 1) * Math.min(1, u * 1.4) * 1.45;
    f.position.y = (f.userData.y0 ??= f.position.y) - Math.max(0, u - 0.5) * 2 * 1.2;
    f.visible = u < 0.98;
  });
  castle.towers.forEach((tw, i) => { tw.rotation.z = Math.sin(rigT * 14 + i) * 0.05 * towerRock; });
  for (const m of castle.flagMats) m.uniforms.uFlapFreq.value = 7 + (1 - st.R / 2400) * 9;
  if (doorT >= 0) {
    doorT += dt;
    const u = doorT;
    for (const [leaf, sx] of [[castle.doorL, -1], [castle.doorR, 1]] as const) {
      leaf.position.set(sx * (0.86 + u * 2.2), Math.max(-0.3, 4.2 * u - 9 * u * u), castle.doorZ + 0.08 + u * 4);
      leaf.rotation.set(-u * 3, 0, sx * u * 4);
      leaf.visible = u < 1.4;
    }
    castle.portcullis.position.y = Math.min(1.6, u * 3);
  }

  // ---- fort crew cheer behind the parapet
  const fz = w.fort.position.z - 0.55;
  const crewX = [-5.6, -3.7, -1.9, 1.9, 3.7, 5.6];
  crewX.forEach((x, i) => w.crew.set(i, x, 0, fz, 0.78, i * 1.3, 0, st.fever ? 0.4 : 0, 1, st.fire ? 1.4 : 0.6));
  w.crew.commit(crewX.length);

  cart.update(dt, { firing: st.fire, meter: st.meter, ready: st.ready, fever: st.fever, feverK: st.feverK, cheer: st.win, gold: st.fever ? 1 : 0 });

  // ---- streaks behind everything in flight, the stream ribbon
  w.trails.begin();
  // comet tails: each stream body drags a 2.6 u streak, so even 6 bodies/s draw a continuous line to the gate
  for (const s of blue.shots) if (!s.dead) w.trails.add(s.x, Math.max(0.05, s.y * 0.6), s.z, Math.min(2.6, s.t * 10 + 0.4), 0.62);
  for (const f of blue.flying) if (f.v > 0.9) w.trails.add(f.x, 0.06, f.z, 1.1, 0.34);
  w.trails.end();
  const lane = laneOfX(cart.x);
  const inBand = Math.abs(Math.abs(cart.x) - DIV_X) < 0.5;
  const zEnd = inBand ? CORR_NEAR + 0.3 : targetZ(lane).z;
  w.ribbon.set(inBand ? cart.x : THREE.MathUtils.clamp(cart.x, CORR_X[lane] - 1.3, CORR_X[lane] + 1.3), CANNON_Z - 0.9, zEnd, 1.4, st.fire ? 1 : 0);

  speedK = Math.max(st.fever ? 0.55 : 0, speedK - dt * 1.5);
  parts.update(dtR);
}

function laneOfX(x: number): number { return x < -DIV_X ? 0 : x > DIV_X ? 2 : 1; }

/** where a stream body in this corridor ends: the plug face, a squad, or through the gate */
function targetZ(lane: number): { z: number; kind: 'gate' | 'plug' | 'squad' } {
  if (lane !== 1) {
    const face = w.plugs.face(lane === 0 ? 0 : 1);
    if (face !== null && !st.gateOpen[lane]) return { z: face + 0.2, kind: 'plug' };
  }
  if (st.squad && st.squad.gate === lane && st.squad.n > 0 && st.squad.t > 0.6) return { z: L.GATE_Z + 1.6, kind: 'squad' };
  return { z: L.GATE_Z - 0.4, kind: 'gate' };
}

function fireShot() {
  const { cart, blue, parts } = w;
  const m = cart.muzzle;
  const sx = cart.x + m.x, sy = m.y, sz = CANNON_Z + m.z;
  cart.shot();
  blue.shots.push({ x: sx, y: sy, z: sz, vx: 0, vy: 0, vz: 0, t: 0, lane: laneOfX(cart.x), landed: false, ph: Math.random() * 6, dead: false });
  if (fastForward) return;
  parts.spawn({ x: sx, y: sy + 0.1, z: sz - 0.2, vx: 0, vy: 1.2, vz: -2, g: 0, drag: 2, life: 0.32, size: 0.7, grow: 1.9, color: '#FFFFFF', alpha: 0.9, kind: PK.Puff });
  for (let k = 0; k < 3; k++) parts.spawn({ x: sx, y: sy + 0.1, z: sz - 0.2, vx: (Math.random() - 0.5) * 3, vy: 1 + Math.random() * 2, vz: -2 - Math.random() * 2, g: 3, life: 0.3, size: 0.3, color: k ? '#FFE58A' : '#FFFFFF', kind: PK.Spark });
}

function updateShots(dt: number) {
  const { blue, parts, plugs, gates } = w;
  const shots = blue.shots;
  for (const s of shots) {
    if (s.dead) continue;
    s.t += dt;
    const cx = CORR_X[s.lane];
    const inWallBand = Math.abs(Math.abs(s.x) - DIV_X) < 0.5 && s.z < CORR_NEAR + 0.6;
    let { z: zEnd, kind } = targetZ(s.lane) as { z: number; kind: 'gate' | 'plug' | 'squad' | 'wall' };
    if (inWallBand) { zEnd = CORR_NEAR + 0.3; kind = 'wall'; }
    s.z -= 10 * dt;
    if (!inWallBand) s.x += THREE.MathUtils.clamp(cx - s.x, -1.3, 1.3) * Math.min(1, dt * 2.5) * (Math.abs(cx - s.x) > 1.3 ? 1 : 0.15);
    // hop out of the barrel, land, then run
    const hop = Math.max(0, 1 - s.t / 0.34);
    s.y = Math.max(0, s.y + (hop * 7 - 5.5) * dt);
    if (s.z <= zEnd) {
      s.dead = true;
      if (kind === 'gate') {
        lastFeed[s.lane] = tS;
        if (st.gateOpen[s.lane] && tS >= 1.5) gatePass(s.lane, s.lane === 1 ? 20 : s.lane === 0 ? 26 : 40);
        if (s.lane !== 2 || !fastForward) pop(s.lane, s.lane === 1 ? '+20' : s.lane === 0 ? '+99' : '+999', s.lane === 2);
        continue;
      }
      if (fastForward) continue;
      if (kind === 'plug') {
        const c = plugs.hitAt(s.lane === 0 ? 0 : 1, s.x);
        if (c) chunks(c.x, c.y + c.sy, c.z + c.sz / 2, 2);
        for (let k = 0; k < 4; k++) parts.spawn({ x: s.x, y: 0.8, z: zEnd - 0.2, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 2, vz: 1 + Math.random(), g: 9, drag: 1, life: 0.45, size: 0.36, grow: 1.4, color: '#FFFFFF', kind: PK.Puff });
      } else if (kind === 'squad') {
        for (let k = 0; k < 3; k++) parts.spawn({ x: s.x, y: 0.7, z: zEnd - 0.3, vx: (Math.random() - 0.5) * 3, vy: 2.4, vz: 0, g: 8, life: 0.4, size: 0.36, color: k ? '#FFFFFF' : '#FF8A7A', kind: PK.Spark });
      } else {
        for (let k = 0; k < 3; k++) parts.spawn({ x: s.x, y: 1.1, z: zEnd, vx: (Math.random() - 0.5) * 2, vy: 2, vz: 1, g: 8, life: 0.35, size: 0.32, color: '#FFFFFF', kind: PK.Puff });
      }
      void gates;
    }
  }
  let k = 0;
  for (let i = 0; i < shots.length; i++) if (!shots[i].dead) shots[k++] = shots[i];
  shots.length = k;
}

// ---------------------------------------------------------------------------------------------------
// HUD
let shownR = -1, shownA = -1;
function hud(dt: number) {
  if (st.R !== shownR) { rcEl.textContent = fmt(st.R); if (st.R < shownR) rcScale.v = Math.max(rcScale.v, 1.08); shownR = st.R; }
  if (st.A !== shownA) { bcEl.textContent = fmt(st.A); shownA = st.A; }
  rcScale.v += (1 - rcScale.v) * Math.min(1, dt * 10);
  bcScale.v += (1 - bcScale.v) * Math.min(1, dt * 10);
  rcEl.style.transform = `scale(${rcScale.v.toFixed(3)})`;
  bcEl.style.transform = `scale(${bcScale.v.toFixed(3)})`;
  flashEl.style.opacity = st.wash.toFixed(3);
  redGlowEl.style.opacity = (st.horn * 0.8).toFixed(3);
  feverEdgeEl.style.opacity = (st.fever ? 0.75 + 0.25 * Math.sin(rigT * 8) : st.ready ? 0.25 + 0.2 * Math.sin(rigT * 6) : 0).toFixed(3);
  speedEl.style.opacity = (speedK * 0.75).toFixed(3);
  if (w) {
    const c = projectPx(new THREE.Vector3(w.cart.x, 1, CANNON_Z));
    speedEl.style.setProperty('--cx', `${c.x.toFixed(0)}px`);
    speedEl.style.setProperty('--cy', `${c.y.toFixed(0)}px`);
  }
  // FEVER gauge on the parapet: fills from the start, READY pulses, FEVER drains
  const fill = st.fever ? st.feverK : st.meter;
  gaugeFill.style.width = `${(fill * 100).toFixed(1)}%`;
  gaugeEl.classList.toggle('ready', st.ready && !st.fever);
  gaugeEl.classList.toggle('fever', st.fever);
  gaugeEl.classList.toggle('off', st.win);
  const txt = st.fever ? 'FEVER!' : st.ready ? 'FEVER OK!' : 'FEVER';
  if (gaugeTxt.textContent !== txt) gaugeTxt.textContent = txt;
}

// ---------------------------------------------------------------------------------------------------
// frame loop + stats
const frames: { t: number; dt: number; cpu: number }[] = [];
let lastNow = performance.now();
function frame(now: number) {
  const cpu0 = performance.now();
  requestAnimationFrame(frame);
  const dtR = Math.min(0.1, (now - lastNow) / 1000);
  lastNow = now;
  while (frames.length && frames[0].t < now - 5000) frames.shift();
  time.value += dtR;
  if (started && !paused) {
    let scale = 1;
    if (hitstop > 0) { hitstop -= dtR; scale = 0; }
    else if (tS > 60.9 && tS < 62.2) scale = 0.4;
    step(dtR * scale, dtR);
  } else if (!started) {
    st = stateAt(0);
    w.red.update(st.R, rigT, 0, [0, 0, 0], dtR);
    w.blue.update(dtR, 0, (x) => w.red.frontAt(x), 0, rigT, true);
    w.plugs.update(dtR, rigT);
    w.cart.update(dtR, { firing: false, meter: 0, ready: false, fever: false, feverK: 0, cheer: false, gold: 0 });
    const fz = w.fort.position.z - 0.55;
    [-5.6, -3.7, -1.9, 1.9, 3.7, 5.6].forEach((x, i) => w.crew.set(i, x, 0, fz, 0.78, i * 1.3, 0, 0, 1, 0.5));
    w.crew.commit(6);
    w.parts.update(dtR);
  }
  applyRig(paused ? 0 : dtR, camera);
  hud(dtR);
  gl.render(scene, camera);
  frames.push({ t: now, dt: dtR * 1000, cpu: performance.now() - cpu0 });
}

// ---------------------------------------------------------------------------------------------------
// debug hooks (window.__dbg)
function seek(t: number) {
  const target = ((t % LOOP) + LOOP) % LOOP;
  started = true;
  hint.style.display = 'none';
  resetWorld();
  tS = 0; cartX = stateAt(0).autoX; manual = false;
  fastForward = true;
  const dt = 1 / 30;
  while (tS + dt < target - 1.5) step(dt, dt);
  fastForward = false;
  while (tS + dt < target) step(dt, dt);
  step(target - tS, target - tS);
  shakes = []; punch.t = punch.dur; dollyE.t = dollyE.dur; hitstop = 0;
}

function median(a: number[]): number { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : 0; }
function pct(a: number[], k: number): number { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * k))] : 0; }

function rect(pts: THREE.Vector3[], cam: THREE.Camera) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const v of pts) { const p = projectPx(v, cam); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const r = (n: number) => Math.round(n * 10) / 10;
  return { x: r(x0), y: r(y0), w: r(x1 - x0), h: r(y1 - y0), right: r(x1), bottom: r(y1) };
}
function boardPt(gx: number, u: number, v: number): THREE.Vector3 {
  const a = BOARD_TILT;
  return new THREE.Vector3(gx + u, BOARD_Y + v * Math.cos(a), L.BOARD_Z - v * Math.sin(a));
}

function rects(opts: { cartX?: number; shake?: [number, number] } = {}) {
  const cam = camera.clone();
  if (opts.shake) {
    const pos = basePos.clone(), tgt = baseTgt.clone();
    pos.x += opts.shake[0]; tgt.x += opts.shake[0]; pos.y += opts.shake[1]; tgt.y += opts.shake[1];
    cam.position.copy(pos); cam.lookAt(tgt); cam.fov = baseFov; cam.aspect = pageW / pageH; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  }
  const cx = opts.cartX ?? w.cart.x;
  const box: THREE.Vector3[] = [];
  for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) box.push(new THREE.Vector3(cx + dx, y, CANNON_Z + dz));
  const ring: THREE.Vector3[] = [];
  for (let k = 0; k < 48; k++) { const a = (k / 48) * Math.PI * 2; ring.push(new THREE.Vector3(cx + Math.cos(a) * RING_R, 0.03, CANNON_Z + Math.sin(a) * RING_R)); }
  const boards = CORR_X.map((gx, i) => {
    const r = rect([boardPt(gx, -BOARD_W / 2, BOARD_H / 2), boardPt(gx, BOARD_W / 2, BOARD_H / 2), boardPt(gx, -BOARD_W / 2, -BOARD_H / 2), boardPt(gx, BOARD_W / 2, -BOARD_H / 2)], cam);
    const tx = w.gates.text[i];
    const top = projectPx(boardPt(gx, 0, BOARD_H / 2 - tx.top * BOARD_H), cam), bot = projectPx(boardPt(gx, 0, BOARD_H / 2 - tx.bot * BOARD_H), cam);
    return { gate: ['x99', 'x20', 'x999'][i], ...r, textPx: Math.round((bot.y - top.y) * 10) / 10 };
  });
  const castleTop = [new THREE.Vector3(0, CASTLE_TOP, L.CASTLE_Z - 1.3), new THREE.Vector3(0, FLAG_TOP_C, L.CASTLE_Z - 1.3), new THREE.Vector3(-SIDE_TOWER_X, FLAG_TOP_S, L.CASTLE_Z - 0.75), new THREE.Vector3(SIDE_TOWER_X, FLAG_TOP_S, L.CASTLE_Z - 0.75)];
  const castleR = rect([...castleTop, new THREE.Vector3(-7.9, 0, L.CASTLE_Z), new THREE.Vector3(7.9, 0, L.CASTLE_Z)], cam);
  const court = rect([new THREE.Vector3(-INNER_HALF, 0, L.COURT_NEAR), new THREE.Vector3(INNER_HALF, 0, L.COURT_NEAR), new THREE.Vector3(-INNER_HALF, 0, L.CASTLE_Z), new THREE.Vector3(INNER_HALF, 0, L.CASTLE_Z)], cam);
  const ppu = (z: number) => { const a = projectPx(new THREE.Vector3(-0.5, 0, z), cam), b = projectPx(new THREE.Vector3(0.5, 0, z), cam); return Math.round((b.x - a.x) * 100) / 100; };
  const base = projectPx(new THREE.Vector3(0, 0, L.CASTLE_Z), cam).y;
  const flagTop = Math.min(...castleTop.slice(1).map((v) => projectPx(v, cam).y));
  return {
    page: { W: pageW, H: pageH, solvedFor: [sol.W, sol.H], pitch: sol.pitch, fov: sol.fov, D: +sol.D.toFixed(2), tz: +sol.tz.toFixed(2), depthE: sol.e, fallback: sol.fallback, dpr: gl.getPixelRatio(), stream: STREAM },
    pxPerU: { cannon: ppu(CANNON_Z), gate: ppu(L.GATE_Z), court: ppu((L.RED_FRONT0 + L.RED_BACK) / 2) },
    cannon: { cartX: cx, ...rect(box, cam), baseY: Math.round(projectPx(new THREE.Vector3(cx, 0, CANNON_Z), cam).y * 10) / 10 },
    ring: rect(ring, cam),
    boards,
    castle: { ...castleR, strip: Math.round((base - projectPx(castleTop[0], cam).y) * 10) / 10, stripWithFlags: Math.round((base - flagTop) * 10) / 10, flagTopY: Math.round(flagTop * 10) / 10 },
    hudBottom: Math.round(($('hud').getBoundingClientRect().bottom - stageEl.getBoundingClientRect().top) * 10) / 10,
    courtyard: court,
    shake: opts.shake ?? shakeNow,
  };
}

function stats() {
  const dts = frames.map((f) => f.dt);
  const info = gl.info.render;
  const { red, blue, parts } = w;
  return {
    frameMs: { median: +median(dts).toFixed(2), p95: +pct(dts, 0.95).toFixed(2), n: dts.length, fpsMedian: +(1000 / Math.max(1e-3, median(dts))).toFixed(1) },
    cpuMs: { median: +median(frames.map((f) => f.cpu)).toFixed(2), p95: +pct(frames.map((f) => f.cpu), 0.95).toFixed(2) },
    calls: info.calls, tris: info.triangles,
    bodies: {
      red: { hero: red.heroDrawn, impostor: red.impDrawn, densityField: 1, counted: st.R },
      blue: { hero: blue.heroDrawn, mid: blue.midDrawn, impostor: blue.impDrawn, stream: blue.shots.length, army: blue.armyDrawn, counted: st.A },
    },
    trisPerBody: { redHero: red.hero.model.tris + red.hero.model.hullTris, blueHero: blue.hero.model.tris + blue.hero.model.hullTris, blueMid: blue.mid.model.tris, impostor: 2 },
    particles: parts.live,
    dpr: gl.getPixelRatio(),
    t: +tS.toFixed(2),
    stream: STREAM,
  };
}

(window as unknown as { __dbg: unknown }).__dbg = {
  ready: true,
  seek: (s: number) => { seek(s); return stats(); },
  pause: () => { paused = true; },
  play: () => { paused = false; if (!started) start(); },
  stats,
  rects,
  peakRects: () => {
    const out = [];
    for (const cx of [-CANNON_TRAVEL, CANNON_TRAVEL]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) out.push(rects({ cartX: cx, shake: [sx * SHAKE_MAX, sy * SHAKE_MAX * 0.75] }));
    return out;
  },
  state: () => ({ t: tS, started, paused, cartX: w.cart.x, manual, R: st.R, A: st.A, targetX: input.targetX, front: w.red.front }),
  start: () => { if (!started) start(); },
  /** visual stream rate (bodies / s); the design is 6 */
  stream: (n: number) => { STREAM = Math.max(1, Math.min(40, n)); return STREAM; },
  solver: () => ({ textFrac, sol, ev: evaluate(sol.pitch, sol.fov, sol.D, sol.tz, pageW, pageH, textFrac) }),
};

void BLUE_SCALE;
layout(true);
requestAnimationFrame(frame);
