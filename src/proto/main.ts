// Gate Rush v3 P0: one-screen visual prototype of the v1 diorama (throwaway). Not the game: no rules, a scripted
// 70 s loop over the stage-1 picture. See DIRECTION 2.2 / 2.5 / 2.7 / 7 (P0).
import * as THREE from 'three';
import { shared } from '../render/materials';
import { Particles, PK } from '../render/particles';
import { InputController } from '../input/input';
import {
  solve, evaluate, CANNON_Z, CANNON_TRAVEL, CORR_X, CART_HW, CART_H, CART_HD, RING_R, GATE_Z, BOARD_W, BOARD_H, BOARD_Y, BOARD_Z, BOARD_TILT,
  CASTLE_Z, CASTLE_TOP, COURT_NEAR, POST_H, INNER_HALF, PLUG_Z0, SHAKE_MAX, DIV_X, CORR_NEAR, type Solution,
} from './layout';
import { buildFloor, buildSkyCard, buildScenery, buildWalls, buildCastle, COL } from './art';
import { buildGates, Plugs, GATE_COL } from './gates';
import { Cart } from './cart';
import { RedHorde, BlueArmy, type Shot } from './crowds';
import { stateAt, BEATS, LOOP, fmt, type ScriptState } from './script';

THREE.ColorManagement.enabled = false;

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const app = $('app'), stageEl = $('stage'), canvas = $('game') as HTMLCanvasElement, labels = $('labels');
const rcEl = $('rc'), bcEl = $('bc'), hint = $('hint');
const washEl = $('wash'), redGlowEl = $('redglow'), feverEdgeEl = $('feverEdge');

const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
gl.outputColorSpace = THREE.LinearSRGBColorSpace;
gl.setClearColor(COL.sky);
const DPR_CAP = 2;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 0.68, 1, 220);
const time = shared.uTime;
shared.uFogColor.value.set('#D7EAF8');
shared.uFogNear.value = 3;
shared.uFogFar.value = 15;
shared.uFogMax.value = 0.16;
shared.uDirColor.value.set('#FFF6E0');

// ---------------------------------------------------------------------------------------------------
// page size + camera solve (visualViewport, never 100vh)
let sol: Solution = solve(375, 549);
let pageW = 375, pageH = 549;
let textFrac = 0.6;
function readViewport(): [number, number] {
  const vv = window.visualViewport;
  const w = Math.round(vv ? vv.width : window.innerWidth);
  const h = Math.round(vv ? vv.height : window.innerHeight);
  return [w, h];
}
function layout(force = false): void {
  const [vw, vh] = readViewport();
  app.style.width = vw + 'px';
  app.style.height = vh + 'px';
  const W = Math.min(vw, 480), H = vh;
  if (!force && W === pageW && H === pageH) return;
  pageW = W; pageH = H;
  sol = solve(W, H, textFrac);
  gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
  gl.setSize(W, H, false);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  camera.aspect = W / H;
  baseFov = sol.fov;
  const p = (sol.pitch * Math.PI) / 180;
  basePos.set(0, sol.D * Math.sin(p), sol.tz + sol.D * Math.cos(p));
  baseTgt.set(0, 0, sol.tz);
  sky.rotation.x = -p;
  input.setTravel(sol.sCannon);
}
let resizeT = 0;
const onResize = () => { clearTimeout(resizeT); resizeT = window.setTimeout(() => layout(), 60); };
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);
window.visualViewport?.addEventListener('resize', onResize);
window.visualViewport?.addEventListener('scroll', onResize);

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
function applyRig(dt: number, cam: THREE.PerspectiveCamera, override?: { shake?: [number, number]; still?: boolean }) {
  rigT += dt;
  for (const s of shakes) s.t += dt;
  shakes = shakes.filter((s) => s.t < s.dur);
  punch.t += dt; dollyE.t += dt;
  const pos = basePos.clone(), tgt = baseTgt.clone();
  const still = override?.still;
  const dl = still ? 0 : dollyE.amp * envK(dollyE);
  if (dl) pos.addScaledVector(pos.clone().sub(tgt), dl);
  let sx = 0, sy = 0;
  if (override?.shake) [sx, sy] = override.shake;
  else if (!still) {
    for (const s of shakes) {
      const a = s.amp * (1 - s.t / s.dur);
      const ph = rigT * 47 + s.dur * 13;
      sx += a * Math.sin(ph); sy += a * 0.75 * Math.sin(ph * 1.37 + 1.1);
    }
    sx = THREE.MathUtils.clamp(sx, -SHAKE_MAX, SHAKE_MAX);
    sy = THREE.MathUtils.clamp(sy, -SHAKE_MAX * 0.75, SHAKE_MAX * 0.75);
  }
  shakeNow = [sx, sy];
  pos.x += sx; tgt.x += sx; pos.y += sy; tgt.y += sy;
  cam.position.copy(pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(tgt);
  cam.fov = baseFov + (still ? 0 : punch.amp * envK(punch));
  cam.aspect = pageW / pageH;
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld(true);
}

// ---------------------------------------------------------------------------------------------------
// world
const world = new THREE.Group();
scene.add(world);
const sky = buildSkyCard(sol.pitch);
world.add(sky);
world.add(buildFloor());
world.add(buildScenery());
world.add(buildWalls());
const castle = buildCastle();
world.add(castle.group);
const gates = buildGates(time);
world.add(gates.group);
textFrac = Math.min(...gates.text.map((t) => t.frac));
const plugs = new Plugs(world);
const cart = new Cart(time);
cart.group.position.set(0, 0, CANNON_Z);
world.add(cart.group);
const red = new RedHorde(gl, sol.pitch, world);
const blue = new BlueArmy(gl, sol.pitch, world);
const parts = new Particles(700);
const frontAt = (x: number) => red.frontAt(x);
world.add(parts.mesh);

// ---------------------------------------------------------------------------------------------------
// input: R2.2 input.ts unchanged. stageId 4 = no lane assist (its assist snaps to the 4 v2 lanes).
const input = new InputController(stageEl);
const cannonPx = () => { const p = projectPx(new THREE.Vector3(cart.x, 0.3, CANNON_Z)); return { x: p.x, y: p.y }; };
input.configure({ travelPerU: sol.sCannon, stageId: 4, cannonPx, ready: () => false, pageH: () => pageH, pageW: () => pageW }, 0);
input.enabled = true;

// ---------------------------------------------------------------------------------------------------
// state
let started = false;
let paused = false;
let tS = 0; // script time
let hitstop = 0;
let lastTouchT = -99;
let manual = false;
let fireAcc = 0;
let feedBump = [0, 0, 0];
let cartX = 0;
let st: ScriptState = stateAt(0);
let flagFall = 0, towerRock = 0, doorFall = 0;
let lastR = 2400, lastA = 0;
let fastForward = false;
const rcScale = { v: 1 }, bcScale = { v: 1 };

input.onFirstTouch = () => { if (!started) start(); };
function start() {
  started = true;
  hint.style.display = 'none';
  dolly(0.2, 1.4);
}

$('pause').addEventListener('click', () => { paused = !paused; });
$('snd').addEventListener('click', (e) => { (e.currentTarget as HTMLElement).style.opacity = (e.currentTarget as HTMLElement).style.opacity === '0.5' ? '1' : '0.5'; });

function resetWorld() {
  blue.reset();
  parts.clear();
  for (const p of plugs.plugs) {
    for (const c of p.cubes) { c.alive = true; c.vx = c.vy = c.vz = 0; c.spin = 0; c.hit = 0; }
    p.crack1.visible = false; p.crack2.visible = false;
  }
  // rebuild cube sizes/positions (debris shrank them): recreate from a fresh Plug layout
  plugsReset();
  flagFall = towerRock = doorFall = 0;
  hitstop = 0; fireAcc = 0; feedBump = [0, 0, 0];
  shakes = []; punch.t = punch.dur; dollyE.t = dollyE.dur;
  for (const el of Array.from(labels.children)) el.remove();
  popLive.fill(0);
}
const plugInit = plugs.plugs.map((p) => p.cubes.map((c) => ({ ...c })));
function plugsReset() {
  plugs.plugs.forEach((p, i) => p.cubes.forEach((c, k) => Object.assign(c, plugInit[i][k])));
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
  // one live pop per gate (they never stack into '+2+20')
  const nowMs = performance.now();
  if (nowMs < popLive[gate]) return;
  popLive[gate] = nowMs + (big ? 1100 : 640);
  const el = document.createElement('div');
  el.className = 'pop g' + gate;
  el.textContent = text;
  labels.appendChild(el);
  // starts on the arch crown and floats up (the clash zone just beyond stays readable)
  const p = projectPx(new THREE.Vector3(CORR_X[gate] + (Math.random() - 0.5) * 1.4, POST_H + 1.2, GATE_Z));
  const w = el.offsetWidth || 40;
  const x0 = Math.max(4, Math.min(pageW - w - 4, p.x - w / 2));
  const y0 = p.y - 10;
  el.style.transform = `translate(${x0}px, ${y0}px)`;
  const s = big ? 1.25 : 1;
  el.animate([
    { transform: `translate(${x0}px, ${y0}px) scale(${0.6 * s})`, opacity: 0 },
    { transform: `translate(${x0}px, ${y0 - 8}px) scale(${1.15 * s})`, opacity: 1, offset: 0.18 },
    { transform: `translate(${x0}px, ${y0 - 22}px) scale(${s})`, opacity: 1, offset: 0.7 },
    { transform: `translate(${x0}px, ${y0 - 30}px) scale(${s})`, opacity: 0 },
  ], { duration: big ? 1100 : 640, easing: 'ease-out' }).onfinish = () => el.remove();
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
    case 'firstFlood': pop(1, '+20', true); fovPunch(1.6, 0.5); bcScale.v = 1.15; burstGate(1, 14); break;
    case 'pop': pop(g, '+' + n, g === 2); bcScale.v = g === 2 ? 1.15 : 1.1; burstGate(g, g === 2 ? 22 : 6); if (g === 2) shake(0.07, 0.35); break;
    case 'secondFlood': pop(0, '+99', true); burstGate(0, 18); break;
    case 'crack1': plugs.plugs[g === 0 ? 0 : 1].crack1.visible = true; plugPuff(g, 10); shake(0.05, 0.2); break;
    case 'crack2': plugs.plugs[g === 0 ? 0 : 1].crack2.visible = true; plugPuff(g, 12); shake(0.06, 0.2); break;
    case 'break': breakPlug(g === 0 ? 0 : 1); break;
    case 'horn': banner('horn', 'てきの とつげき!', 2600); break;
    case 'ready': break;
    case 'feverPop': banner('fever', 'FEVER!', 1600); fovPunch(2.6, 0.9); shake(0.08, 0.4); sparkle(cart.x, 1.2, CANNON_Z, 24); break;
    case 'win': banner('win', 'しょうり!', 4200); shake(0.12, 0.8); flagFall = 0.0001; towerRock = 1; doorFall = 0.0001; confetti(); break;
    default: break;
  }
}
function burstGate(g: number, n: number) {
  const k = GATE_COL[g];
  for (let i = 0; i < n; i++) parts.spawn({ x: CORR_X[g] + (Math.random() - 0.5) * 2.6, y: 0.6 + Math.random() * 1.6, z: GATE_Z - 0.2, vx: (Math.random() - 0.5) * 2, vy: 1.5 + Math.random() * 2, vz: -1 - Math.random() * 2, g: 3, life: 0.55, size: 0.28, color: i % 3 ? k.glow : '#FFFFFF', kind: PK.Spark });
  gates.pulse[g] = 1;
}
function plugPuff(g: number, n: number) {
  const x = CORR_X[g];
  for (let i = 0; i < n; i++) parts.spawn({ x: x + (Math.random() - 0.5) * 3, y: 0.8 + Math.random(), z: PLUG_Z0 - Math.random() * 2, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 2, vz: (Math.random() - 0.5) * 2, g: 6, drag: 1.5, life: 0.7, size: 0.45, grow: 1.6, color: '#FFFFFF', alpha: 0.9, kind: PK.Puff });
}
function breakPlug(i: number) {
  const p = plugs.plugs[i];
  p.crack1.visible = false; p.crack2.visible = false;
  for (const c of p.cubes) {
    const dx = c.x - p.cx;
    c.vx = dx * 4 + (Math.random() - 0.5) * 3; c.vy = 5 + Math.random() * 6; c.vz = 1.5 + Math.random() * 4; c.spin = (Math.random() - 0.5) * 12;
  }
  hitstop = i === 0 ? 0.15 : 0.2;
  shake(i === 0 ? 0.14 : SHAKE_MAX, i === 0 ? 0.5 : 0.7);
  fovPunch(i === 0 ? 1.2 : 2.4, 0.6);
  const g = i === 0 ? 0 : 2;
  for (let k = 0; k < (i === 0 ? 40 : 70); k++) {
    parts.spawn({ x: CORR_X[g] + (Math.random() - 0.5) * 3.4, y: 0.4 + Math.random() * 1.4, z: 1.2 + (Math.random() - 0.5) * 3, vx: (Math.random() - 0.5) * 7, vy: 3 + Math.random() * 6, vz: (Math.random() - 0.3) * 5, g: 14, drag: 0.6, life: 0.9 + Math.random() * 0.5, size: 0.22 + Math.random() * 0.25, color: k % 4 ? '#FFFFFF' : '#CFE0F7', kind: PK.Chunk, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 10 });
  }
  plugPuff(g, 24);
  burstGate(g, 30);
}
function sparkle(x: number, y: number, z: number, n: number) {
  for (let i = 0; i < n; i++) parts.spawn({ x: x + (Math.random() - 0.5) * 2.4, y: y + Math.random() * 1.5, z: z + (Math.random() - 0.5) * 2, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, vz: (Math.random() - 0.5) * 3, g: 4, life: 0.9, size: 0.35, color: '#FFD84A', kind: PK.Spark });
}
function confetti() {
  const cols = ['#FFD84A', '#38BDF8', '#A78BFA', '#FFFFFF', '#2563EB', '#FB7185'];
  for (let i = 0; i < 160; i++) parts.spawn({ x: (Math.random() - 0.5) * 12, y: 4 + Math.random() * 4, z: -2 - Math.random() * 7, vx: (Math.random() - 0.5) * 2, vy: Math.random() * 2, vz: (Math.random() - 0.5) * 2, g: 3, drag: 1.2, life: 2.6 + Math.random(), size: 0.22, color: cols[i % cols.length], kind: PK.Confetti, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 8, sway: 1.2 });
}

// ---------------------------------------------------------------------------------------------------
// one simulation step (script time dt, real time dtR)
function step(dt: number, dtR: number) {
  const t0 = tS;
  tS += dt;
  if (tS >= LOOP) {
    tS -= LOOP;
    resetWorld();
  }
  st = stateAt(tS);
  // beats crossed in (t0, tS]
  if (tS >= t0) for (const b of BEATS) if (b.t > t0 && b.t <= tS) beat(b.type, b.gate, b.n);
  if (tS < t0) for (const b of BEATS) if (b.t <= tS) beat(b.type, b.gate, b.n);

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
    fireAcc += dt * st.fireRate;
    while (fireAcc >= 1) { fireAcc -= 1; fireShot(); }
  }
  updateShots(dt);
  for (let g = 0; g < 3; g++) feedBump[g] = Math.max(0, feedBump[g] - dt * 0.8);
  blue.source = [st.emit[0] + feedBump[0] * 3, st.emit[1] + feedBump[1] * 3, st.emit[2] + feedBump[2] * 3];
  if (!st.gateOpen[0]) blue.source[0] = 0;
  if (!st.gateOpen[2]) blue.source[2] = 0;

  // ---- red horde + squad
  red.squad = st.squad ? { ...st.squad } : { n: 0, gate: 1, t: 0, show: 0 };
  // the blue clump dents the red front at the pouring mouths; once the whole front is blue (flood) the dents fade
  const dentK = Math.min(1, st.A / 260) * Math.max(0, Math.min(1, (3200 - st.A) / 1400));
  const dentT = [0, 1, 2].map((g) => (st.emit[g] > 0 && st.R > 0 ? dentK : 0));
  red.update(st.R, rigT, st.A > 0 ? 1 : 0, dentT, dt);
  if (!fastForward || tS > 0) for (const p of red.poofs.slice(0, 6)) {
    parts.spawn({ x: p.x, y: 0.5, z: p.z, vx: (Math.random() - 0.5) * 1.5, vy: 2.2, vz: -0.5, g: 5, drag: 1, life: 0.5, size: 0.4, grow: 1.5, color: Math.random() < 0.5 ? '#FF8A7A' : '#FFFFFF', alpha: 0.9, kind: PK.Puff });
  }
  // ---- blue army
  blue.flood = tS > 45.8 && tS < 62;
  blue.update(dt, st.A, frontAt, st.churn, rigT, st.R > 0);
  for (const l of blue.losses.slice(0, 4)) parts.spawn({ x: l.x, y: l.y + 0.5, z: l.z - 0.2, vx: (Math.random() - 0.5) * 2, vy: 2, vz: -0.4, g: 6, life: 0.35, size: 0.32, color: Math.random() < 0.5 ? '#FFFFFF' : '#FFD84A', kind: PK.Spark });
  // clash sparks along the contact line
  if (st.R > 0 && st.A > 0 && Math.random() < dt * (st.churn > 20 ? 30 : 8)) {
    const x = (Math.random() - 0.5) * 11;
    parts.spawn({ x, y: 0.6 + Math.random() * 0.4, z: red.frontAt(x) + 0.2, vx: (Math.random() - 0.5) * 2, vy: 2.5, vz: 0, g: 8, life: 0.4, size: 0.42, color: '#FFFFFF', kind: PK.Spark });
  }

  // ---- plugs (hp -> cube hit wobble is driven by shots)
  plugs.update(dt, rigT);

  // ---- gates: open portals, emission glow, horn warning rings, x99 gold lights after the break
  for (let g = 0; g < 3; g++) {
    gates.pulse[g] = Math.max(0, gates.pulse[g] - dt * 3);
    const open = st.gateOpen[g];
    gates.portals[g].uniforms.uOn.value = open ? 1 : 0.15;
    gates.portals[g].uniforms.uPulse.value = gates.pulse[g];
    gates.rings[g].uniforms.uOn.value = open && st.emit[g] > 0 ? 1 : 0;
    gates.rings[g].uniforms.uWarn.value = st.horn > 0 && st.hornGate === g ? st.horn * (0.6 + 0.4 * Math.sin(rigT * 12)) : st.squad && st.squad.gate === g && st.squad.n > 0 ? 0.8 : 0;
    const dim = open ? 0 : 0.22;
    const glow = gates.pulse[g] * 0.35;
    (gates.archMats[g].uniforms.uMatTint.value as THREE.Vector4).set(glow > dim ? 1 : 0.55, glow > dim ? 1 : 0.6, glow > dim ? 1 : 0.75, Math.max(dim, glow));
    gates.arches[g].scale.setScalar(1 + gates.pulse[g] * 0.06);
  }

  // ---- castle reactions (win)
  if (flagFall > 0) flagFall = Math.min(1, flagFall + dt * 1.2);
  if (doorFall > 0) doorFall = Math.min(1, doorFall + dt * 1.5);
  towerRock = Math.max(0, towerRock - dt * 0.5);
  castle.flags.forEach((f, i) => {
    const u = flagFall;
    f.rotation.z = (i % 2 ? -1 : 1) * Math.min(1, u * 1.4) * 1.45;
    f.position.y = (f.userData.y0 ??= f.position.y) - Math.max(0, u - 0.5) * 2 * 1.2;
    f.visible = u < 0.98;
  });
  castle.towers.forEach((tw, i) => { tw.rotation.z = Math.sin(rigT * 14 + i) * 0.035 * towerRock; });
  castle.door.position.y = -doorFall * 1.4;
  castle.door.visible = doorFall < 0.99;
  if (doorFall > 0 && doorFall < 0.3 && Math.random() < 0.6) parts.spawn({ x: (Math.random() - 0.5) * 2, y: 0.5, z: CASTLE_Z + 0.3, vx: (Math.random() - 0.5) * 2, vy: 1.5, vz: 1, g: 2, drag: 1, life: 0.9, size: 0.6, grow: 1.8, color: '#E9EEF6', alpha: 0.8, kind: PK.Puff });
  for (const m of castle.flagMats) m.uniforms.uFlapFreq.value = 7;

  // ---- cart
  cart.update(dt, { firing: st.fire, meter: st.meter, ready: st.ready, fever: st.fever, feverK: st.feverK, cheer: st.win, gold: st.fever ? 1 : st.wash });

  parts.update(dtR);
}

function laneOfX(x: number): number { return x < -DIV_X ? 0 : x > DIV_X ? 2 : 1; }

function fireShot() {
  const m = cart.muzzle.clone();
  const sx = cart.x + m.x, sy = m.y, sz = CANNON_Z + m.z;
  const lane = laneOfX(cart.x);
  cart.shot();
  blue.shots.push({ x: sx, y: sy, z: sz, vx: 0, vy: 0, vz: 0, t: 0, lane, landed: false, ph: Math.random() * 6, dead: false });
  if (!fastForward) parts.spawn({ x: sx, y: sy + 0.1, z: sz - 0.1, vx: 0, vy: 1.2, vz: -1.5, g: 0, drag: 2, life: 0.35, size: 0.45, grow: 1.8, color: '#FFFFFF', alpha: 0.8, kind: PK.Puff });
}

function updateShots(dt: number) {
  const shots = blue.shots;
  for (const s of shots) {
    if (s.dead) continue;
    s.t += dt;
    const cx = CORR_X[s.lane];
    const inWallBand = Math.abs(Math.abs(s.x) - DIV_X) < 0.5 && s.z < CORR_NEAR + 0.6;
    // target depth for this corridor
    let zEnd = GATE_Z - 0.4;
    let kind: 'gate' | 'plug' | 'squad' | 'wall' = 'gate';
    if (s.lane === 0 && st.plugHp[0] > 0) { zEnd = PLUG_Z0 + 0.2; kind = 'plug'; }
    if (s.lane === 2 && st.plugHp[1] > 0) { zEnd = PLUG_Z0 + 0.2; kind = 'plug'; }
    if (st.squad && st.squad.gate === s.lane && st.squad.n > 0 && st.squad.t > 0.6) { zEnd = GATE_Z + 1.6; kind = 'squad'; }
    if (inWallBand) { zEnd = CORR_NEAR + 0.3; kind = 'wall'; }
    // flight: hop out of the barrel, then run up the corridor
    s.vz = -11;
    s.z += s.vz * dt;
    if (!inWallBand) s.x += THREE.MathUtils.clamp(cx - s.x, -1.3, 1.3) * Math.min(1, dt * 2.5) * (Math.abs(cx - s.x) > 1.3 ? 1 : 0.15);
    const hop = Math.max(0, 1 - s.t / 0.32);
    s.y = Math.max(0, s.y + (hop * 6 - 5) * dt);
    if (s.z <= zEnd) {
      s.dead = true;
      if (fastForward) continue;
      if (kind === 'gate') { gates.pulse[s.lane] = Math.max(gates.pulse[s.lane], 0.7); feedBump[s.lane] = Math.min(1.5, feedBump[s.lane] + 0.35); }
      else if (kind === 'plug') {
        const p = plugs.plugs[s.lane === 0 ? 0 : 1];
        let best = p.cubes[0], bd = 1e9;
        for (const c of p.cubes) { if (!c.alive) continue; const d = Math.abs(c.x - s.x) + Math.abs(c.z - PLUG_Z0) * 0.5; if (d < bd) { bd = d; best = c; } }
        best.hit = 1;
        for (let k = 0; k < 4; k++) parts.spawn({ x: s.x, y: 0.8, z: zEnd - 0.2, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 2, vz: 1 + Math.random(), g: 9, drag: 1, life: 0.45, size: 0.3, grow: 1.4, color: '#FFFFFF', kind: PK.Puff });
      } else if (kind === 'squad') {
        for (let k = 0; k < 3; k++) parts.spawn({ x: s.x, y: 0.7, z: zEnd - 0.3, vx: (Math.random() - 0.5) * 3, vy: 2.4, vz: 0, g: 8, life: 0.4, size: 0.34, color: k ? '#FFFFFF' : '#FF8A7A', kind: PK.Spark });
      } else {
        for (let k = 0; k < 3; k++) parts.spawn({ x: s.x, y: 1.1, z: zEnd, vx: (Math.random() - 0.5) * 2, vy: 2, vz: 1, g: 8, life: 0.35, size: 0.3, color: '#FFFFFF', kind: PK.Puff });
      }
    }
  }
  // compact
  let w = 0;
  for (let i = 0; i < shots.length; i++) if (!shots[i].dead) shots[w++] = shots[i];
  shots.length = w;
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
  washEl.style.opacity = st.wash.toFixed(3);
  redGlowEl.style.opacity = (st.horn * 0.8).toFixed(3);
  feverEdgeEl.style.opacity = (st.fever ? 0.6 + 0.4 * Math.sin(rigT * 8) : 0).toFixed(3);
  void lastR; void lastA;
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
    else if (tS > 60.9 && tS < 62.2) scale = 0.4; // slow-mo on the last red
    step(dtR * scale, dtR);
  } else if (!started) {
    // held at t = 0: idle crowd, cart at the centre
    st = stateAt(0);
    red.update(st.R, rigT, 0, [0, 0, 0], dtR);
    blue.update(dtR, 0, frontAt, 0, rigT, true);
    plugs.update(dtR, rigT);
    cart.update(dtR, { firing: false, meter: 0, ready: false, fever: false, feverK: 0, cheer: false, gold: 0 });
    parts.update(dtR);
  }
  applyRig(paused ? 0 : dtR, camera);
  hud(dtR);
  gl.render(scene, camera);
  // frame interval + CPU work of this frame (script, crowds, buffer uploads, draw submission; GPU time not included)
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
  while (tS + dt < target - 1.2) step(dt, dt);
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
  return new THREE.Vector3(gx + u, BOARD_Y + v * Math.cos(a), BOARD_Z - v * Math.sin(a));
}

/** projected CSS px rectangles; opts.cartX / opts.shake evaluate a hypothetical pose on a scratch camera */
function rects(opts: { cartX?: number; shake?: [number, number] } = {}) {
  const cam = camera.clone();
  if (opts.shake) {
    const pos = basePos.clone(), tgt = baseTgt.clone();
    pos.x += opts.shake[0]; tgt.x += opts.shake[0]; pos.y += opts.shake[1]; tgt.y += opts.shake[1];
    cam.position.copy(pos); cam.lookAt(tgt); cam.fov = baseFov; cam.aspect = pageW / pageH; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  }
  const cx = opts.cartX ?? cart.x;
  const box = (x: number): THREE.Vector3[] => {
    const out: THREE.Vector3[] = [];
    for (const dx of [-CART_HW, CART_HW]) for (const y of [0, CART_H]) for (const dz of [-CART_HD, CART_HD]) out.push(new THREE.Vector3(x + dx, y, CANNON_Z + dz));
    return out;
  };
  const ring: THREE.Vector3[] = [];
  for (let k = 0; k < 48; k++) { const a = (k / 48) * Math.PI * 2; ring.push(new THREE.Vector3(cx + Math.cos(a) * RING_R, 0.03, CANNON_Z + Math.sin(a) * RING_R)); }
  const boards = CORR_X.map((gx, i) => {
    const r = rect([boardPt(gx, -BOARD_W / 2, BOARD_H / 2), boardPt(gx, BOARD_W / 2, BOARD_H / 2), boardPt(gx, -BOARD_W / 2, -BOARD_H / 2), boardPt(gx, BOARD_W / 2, -BOARD_H / 2)], cam);
    const tx = gates.text[i];
    const top = projectPx(boardPt(gx, 0, BOARD_H / 2 - tx.top * BOARD_H), cam), bot = projectPx(boardPt(gx, 0, BOARD_H / 2 - tx.bot * BOARD_H), cam);
    return { gate: ['x99', 'x20', 'x999'][i], ...r, textPx: Math.round((bot.y - top.y) * 10) / 10 };
  });
  const castleTop = [new THREE.Vector3(0, CASTLE_TOP, CASTLE_Z - 1.3), new THREE.Vector3(-5.95, 5.5, CASTLE_Z - 0.75), new THREE.Vector3(5.95, 5.5, CASTLE_Z - 0.75), new THREE.Vector3(0, CASTLE_TOP + 0.62, CASTLE_Z - 1.3)];
  const castleR = rect([...castleTop, new THREE.Vector3(-7.9, 0, CASTLE_Z), new THREE.Vector3(7.9, 0, CASTLE_Z)], cam);
  const court = rect([new THREE.Vector3(-INNER_HALF, 0, COURT_NEAR), new THREE.Vector3(INNER_HALF, 0, COURT_NEAR), new THREE.Vector3(-INNER_HALF, 0, CASTLE_Z), new THREE.Vector3(INNER_HALF, 0, CASTLE_Z)], cam);
  const ppu = (z: number) => { const a = projectPx(new THREE.Vector3(-0.5, 0, z), cam), b = projectPx(new THREE.Vector3(0.5, 0, z), cam); return Math.round((b.x - a.x) * 100) / 100; };
  return {
    page: { W: pageW, H: pageH, solvedFor: [sol.W, sol.H], pitch: sol.pitch, fov: sol.fov, D: +sol.D.toFixed(2), tz: +sol.tz.toFixed(2), fallback: sol.fallback, dpr: gl.getPixelRatio() },
    pxPerU: { cannon: ppu(CANNON_Z), gate: ppu(GATE_Z), court: ppu(-6.3) },
    cannon: { cartX: cx, ...rect(box(cx), cam), baseY: Math.round(projectPx(new THREE.Vector3(cx, 0, CANNON_Z), cam).y * 10) / 10 },
    ring: rect(ring, cam),
    boards,
    castle: { ...castleR, strip: Math.round((projectPx(new THREE.Vector3(0, 0, CASTLE_Z), cam).y - Math.min(...castleTop.map((v) => projectPx(v, cam).y))) * 10) / 10 },
    courtyard: court,
    shake: opts.shake ?? shakeNow,
  };
}

function stats() {
  const dts = frames.map((f) => f.dt);
  const info = gl.info.render;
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
  };
}

(window as unknown as { __dbg: unknown }).__dbg = {
  ready: true,
  seek: (s: number) => { seek(s); return stats(); },
  pause: () => { paused = true; },
  play: () => { paused = false; if (!started) start(); },
  stats,
  rects,
  /** worst case over the four corners of the peak shake, at both drag extremes */
  peakRects: () => {
    const out = [];
    for (const cx of [-CANNON_TRAVEL, CANNON_TRAVEL]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) out.push(rects({ cartX: cx, shake: [sx * SHAKE_MAX, sy * SHAKE_MAX * 0.75] }));
    return out;
  },
  state: () => ({ t: tS, started, paused, cartX: cart.x, manual, R: st.R, A: st.A, targetX: input.targetX, dent: red.dent, front: red.front, frontC: red.frontAt(0) }),
  start: () => { if (!started) start(); },
  solver: (p?: number, f?: number, D?: number, tz?: number) => ({ textFrac, text: gates.text, sol, ev: evaluate(p ?? sol.pitch, f ?? sol.fov, D ?? sol.D, tz ?? sol.tz, pageW, pageH, textFrac) }),
};

layout(true);
requestAnimationFrame(frame);
