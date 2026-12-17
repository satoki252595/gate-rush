// In-engine art renders for v2 (D14): every visual asset of the game is built here from the REAL renderer modules
// (GameRenderer, Cannon, soldier models, crowds, particles, sky textures), then saved by dev/art.shoot.mjs.
//   ?scene=title         portrait title diorama: the snowman cannon on the fort firing at the massed red horde
//   ?scene=icon          app icon: the snowman cannon close-up (full bleed)       ?pad=1 maskable safe zone
//   ?scene=win | lose    result emblems: cheering / sad snowman
//   ?cam=x,y,z&tgt=x,y,z&fov=deg   override the camera (display space) while composing
// window.__ready is set once the scene has settled; window.__capture(mime, quality, w, h) returns a data URL.
import * as THREE from 'three';
import { GameRenderer } from '../src/render/renderer';
import type { RenderView, RenderLane } from '../src/render/types';
import { STAGES } from '../src/sim/stages.js';
import type { StageParams } from '../src/sim/sim';
import { laneCentre, PAL } from '../src/render/palette';
import { Cannon, type CannonState } from '../src/render/models/cannon';
import { buildSoldier } from '../src/render/models/soldier';
import { Crowd } from '../src/render/crowd';
import { shared, toonMesh } from '../src/render/materials';
import { makeSky } from '../src/render/textures';
import { paint, xf } from '../src/render/geom';
import { Particles, PK } from '../src/render/particles';

const q = new URLSearchParams(location.search);
const SCENE = q.get('scene') ?? 'title';
const canvas = document.getElementById('game') as HTMLCanvasElement;
const W = window.innerWidth, H = window.innerHeight;
const DPR = window.devicePixelRatio || 1;
const v3 = (s: string | null, d: [number, number, number]): [number, number, number] => (s ? (s.split(',').map(Number) as [number, number, number]) : d);

let glRef: THREE.WebGLRenderer;
let draw: () => void = () => {};

/** deterministic noise so re-renders are reproducible */
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
Math.random = rnd;

// =====================================================================================================
// Title diorama: GameRenderer with a hand-made RenderView and a pinned low camera behind the cannon.
function titleScene(): void {
  const r = new GameRenderer(canvas, { maxDpr: 3 });
  glRef = r.gl;
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  r.resize(W, H, 0);
  const base = STAGES[1] as StageParams;
  const params: StageParams = { ...base, N: [3, 6, 4, 3], jp: { lane: 2, M: 99, ch: 9, z: 9.0 }, boss: (q.get('boss') ?? '1').split(',').filter(Boolean).map(Number) };
  r.setStage(1, params, Number(q.get('hat') ?? -1));
  // key art: no gate plates / jackpot in front of the horde (?gates=1 shows them), almost no distance haze
  const priv = r as unknown as { gates: { group: THREE.Group } | null; jackpots: ({ group: THREE.Group } | null)[] };
  if (q.get('gates') !== '1') { if (priv.gates) priv.gates.group.visible = false; for (const j of priv.jackpots) if (j) j.group.visible = false; }
  shared.uFogMax.value = Number(q.get('fog') ?? 0.1);
  // hero shot: the snowman is drawn a little larger than in play (?cs=1 for the in-game size)
  (r as unknown as { cannon: Cannon }).cannon.group.scale.setScalar(Number(q.get('cs') ?? 1.6));
  const fronts = [11.4, 12.2, 11.7, 11.2];
  const mass = [520, 760, 600, 520];
  const cx = Number(q.get('cx') ?? -0.6);
  const lanes: RenderLane[] = [0, 1, 2, 3].map((i) => ({
    m: mass[i], m0: mass[i], f: fronts[i], cleared: false, tier: 0, breached: false, walls: [],
    jp: params.jp && params.jp.lane === i ? { M: params.jp.M, ch: params.jp.ch, ch0: params.jp.ch, z: params.jp.z, live: true, open: true } : null,
    gateX: laneCentre(i), gateHW: 1.3, N: params.N[i], split: 0, regen: false,
  }));
  // a volley up lane 2: singles leaving the barrel, 6-wide fans after the x6 gate, a crowd shoving the red front
  const xs: number[] = [], zs: number[] = [], ws: number[] = [];
  if (q.get('singles') === '1') for (let z = 1.5; z < 3.8; z += 0.62) { xs.push(cx + Math.sin(z * 5) * 0.18); zs.push(z); ws.push(1); }
  for (let z = Number(q.get('z0') ?? 6.5); z < fronts[1] - 0.35; z += 1.3) for (let k = 0; k < 3; k++) { xs.push(cx - 1.1 + ((k + 0.5) * 2.2) / 4 + (rnd() - 0.5) * 0.3); zs.push(z + (rnd() - 0.5) * 0.5); ws.push(1); }
  for (let k = 0; k < Number(q.get('crowd') ?? 12); k++) { xs.push(-1.5 + (rnd() - 0.5) * 2.7); zs.push(fronts[1] - 0.2 - rnd() * 1.2); ws.push(1); }
  // and a few on the neighbour lanes so the field reads as a battle
  for (const [lc, n, f] of [[laneCentre(0), 9, fronts[0]], [laneCentre(2), 12, fronts[2]], [laneCentre(3), 6, fronts[3]]] as const) {
    for (let k = 0; k < n; k++) { xs.push(lc + (rnd() - 0.5) * 2.6); zs.push(f - 0.2 - rnd() * 2.2); ws.push(k % 4 === 0 ? 5 : 1); }
  }
  const n = xs.length;
  const view: RenderView = {
    t: 3, stageId: 1, cannonX: cx, firing: true, touch: false, face: (q.get('face') as RenderView['face']) ?? 'fire',
    meter: 90, meterCap: 140, ready: false, fever: false, feverT: 0, activeLane: -1,
    bodies: { n, id: Uint32Array.from({ length: n }, (_, i) => 1000 + i), x: Float32Array.from(xs), z: Float32Array.from(zs), w: Uint16Array.from(ws), fev: new Uint8Array(n) },
    lanes, surge: false, rage: 0, timeScale: 1, over: null, playing: true,
  };
  // low telephoto from behind the fort: sky + hills on top (logo), the massed horde behind the hero in the clear
  // band of the title shade (30-55 %), the fort wall and pennants at the bottom (shaded, under the buttons)
  r.pin = { pos: v3(q.get('cam'), [1.6, 6.9, 31]), target: v3(q.get('tgt'), [-0.8, 1.9, -3]), fov: Number(q.get('fov') ?? 19) };
  r.render(view, 0);
  // let the snow fall and the muzzle smoke drift for ~2 s, a few shots for puffs
  for (let k = 0; k < 120; k++) {
    if (k % 9 === 0) r.fx.event({ type: 'shot' } as never);
    r.render(view, 1 / 60);
  }
  // a volley arcing out of the barrel over the field (same soldier model + toon crowd as the game's bodies)
  const fly = new Crowd(buildSoldier('blue'), 24, { outlineColor: PAL.navy, bob: { freq: 0, amp: 0, tilt: 0 }, shadow: false });
  // soldiers bursting out of the barrel like popcorn, fanning out over the field towards the horde
  const POP: [number, number, number, number][] = [[-1.5, 4.0, -1.6, 0.6], [1.35, 4.35, -1.9, -0.7], [-0.2, 5.05, -2.4, 0.2], [2.45, 3.55, -3.0, -1.1], [-2.6, 3.4, -3.2, 1.0], [0.75, 5.75, -3.6, -0.3], [-1.3, 5.9, -4.4, 0.5]];
  const arcN = Math.min(POP.length, Number(q.get('arc') ?? 0));
  for (let k = 0; k < arcN; k++) { const [dx, y, z, yaw] = POP[k]; fly.set(k, cx + dx, y, z, 0.94, k * 1.7, yaw, 0, 1); }
  fly.commit(arcN);
  r.scene.add(fly.group);
  draw = () => r.render(view, 0);
}

// =====================================================================================================
// Icon / emblems: a small stage with the hero alone (same toon pipeline, own camera).
interface Small { scene: THREE.Scene; cam: THREE.PerspectiveCamera; gl: THREE.WebGLRenderer; ps: Particles; tick: (dt: number) => void }

function smallStage(top: string, bottom: string): Small {
  THREE.ColorManagement.enabled = false;
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, stencil: false });
  gl.outputColorSpace = THREE.LinearSRGBColorSpace;
  gl.setPixelRatio(DPR);
  gl.setSize(W, H);
  glRef = gl;
  const scene = new THREE.Scene();
  scene.background = makeSky(top, bottom);
  shared.uFogMax.value = 0;
  const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 200);
  const ps = new Particles(400);
  scene.add(ps.mesh);
  return { scene, cam, gl, ps, tick: () => {} };
}

/** snowy ground: a wide low dome of snow under the hero, with a lighter lip */
/** snowy ground: the top of a huge snow sphere (a gently curved field with a horizon), top at y = 0.05 */
function snowGround(r: number, cap: number, col = PAL.snow, sh = PAL.snowSh): THREE.Group {
  const g = new THREE.SphereGeometry(r, 64, 16, 0, Math.PI * 2, 0, cap);
  xf(g, { p: [0, -r + 0.05, 0] });
  paint(g, col, sh);
  return toonMesh(g, null, { hi: 0.8 }).group;
}
const groundAt = (r: number, d: number) => Math.sqrt(r * r - d * d) - r + 0.05;

function cannonAt(s: Partial<CannonState>, hat = -1): Cannon {
  const c = new Cannon(shared.uTime);
  c.setHat(hat);
  c.update(0, { x: 0, firing: false, face: 'normal', meter: 0, meterCap: 140, ready: false, fever: false, feverT: 0, ...s });
  return c;
}

function iconScene(pad: boolean): void {
  const S = smallStage('#2FA8FF', '#C8F1FF');
  // the hero, mid-shot, a soldier popping out of the barrel, three horned heads of the horde over the horizon
  const c = cannonAt({ face: 'fire', firing: true });
  // turned three-quarter so the barrel reads as a cannon (pointing up-left) and the face still looks at us
  c.group.rotation.y = Number(q.get('yaw') ?? 0.55);
  c.group.updateMatrixWorld(true);
  S.scene.add(c.group);
  const R = 40;
  S.scene.add(snowGround(R, 0.3));
  const bob = { freq: 0, amp: 0, tilt: 0 };
  const red = new Crowd(buildSoldier('red'), 12, { outlineColor: PAL.redOutline, outlineWidth: 0.05, bob, shadow: false });
  const RED: [number, number, number][] = [[-2.9, -6.5, 0.25], [-2.1, -7.4, -0.1], [2.3, -6.8, -0.2], [3.1, -7.6, 0.15], [-3.7, -7.9, 0.3]];
  RED.forEach(([x, z, yaw], i) => red.set(i, x, groundAt(R, Math.hypot(x, z)) - 0.15, z, 0.95, i, Math.PI + yaw, 0));
  red.commit(Number(q.get('reds') ?? RED.length));
  const blue = new Crowd(buildSoldier('blue'), 4, { outlineColor: PAL.navy, bob, shadow: false });
  // muzzle in world space (the hero is turned); the launched soldier flies up and away from it
  const m = c.muzzle.clone().applyMatrix4(c.group.matrixWorld);
  const dir = new THREE.Vector3(0, 0.83, -0.56).applyAxisAngle(new THREE.Vector3(0, 1, 0), c.group.rotation.y);
  const fl = m.clone().addScaledVector(dir, 1.05);
  blue.set(0, fl.x, fl.y - 0.35, fl.z, 0.7, 0, c.group.rotation.y + 0.4, 0);
  blue.commit(1);
  S.scene.add(red.group, blue.group);
  // muzzle puff + snowflakes
  for (let k = 0; k < 6; k++) { const u = k / 5; const p = m.clone().addScaledVector(dir, 0.15 + u * 0.75); S.ps.spawn({ x: p.x + (rnd() - 0.5) * 0.2, y: p.y, z: p.z, life: 10, size: 0.42 - u * 0.2, color: '#FFFFFF', alpha: 0.95 - u * 0.3, kind: PK.Puff }); }
  for (let k = 0; k < 16; k++) S.ps.spawn({ x: (rnd() - 0.5) * 7, y: 0.5 + rnd() * 4.5, z: -1 - rnd() * 3, life: 10, size: 0.1 + rnd() * 0.06, color: '#FFFFFF', alpha: 0.9, kind: PK.Flake });
  S.ps.update(0.0001);
  S.cam.fov = 30;
  // maskable: everything inside the 80 % safe circle, the sky and snow still full bleed
  // fav: a face close-up that still reads at 16-64 px
  const fav = q.get('fav') === '1';
  S.cam.position.set(...v3(q.get('cam'), fav ? [0.75, 2.2, 5.6] : pad ? [1.3, 3.0, 12.8] : [1.0, 2.8, 7.4]));
  S.cam.lookAt(...v3(q.get('tgt'), fav ? [0.1, 1.55, 0] : pad ? [0.05, 1.75, 0] : [0.05, 1.98, 0]));
  draw = () => { shared.uTime.value = 1.3; S.gl.render(S.scene, S.cam); };
}

function emblemScene(win: boolean): void {
  const S = win ? smallStage('#4FC0FF', '#E6F8FF') : smallStage('#33406E', '#8C93B8');
  const c = cannonAt({ face: win ? 'cheer' : 'sad' }, win ? 0 : -1);
  if (!win) c.topple(0.18);
  c.update(0, { x: 0, firing: false, face: win ? 'cheer' : 'sad', meter: 0, meterCap: 140, ready: false, fever: false, feverT: 0 });
  if (win) c.group.position.y = 0.25;
  S.scene.add(c.group);
  S.scene.add(snowGround(40, 0.3, win ? PAL.snow : '#DCE3F4', win ? PAL.snowSh : '#9AA6CA'));
  const bob = { freq: 0, amp: 0, tilt: 0 };
  if (win) {
    // two blue soldiers cheering beside the hero, confetti and gold sparkles
    const blue = new Crowd(buildSoldier('blue'), 4, { outlineColor: PAL.navy, bob, shadow: { alpha: 0.3 } });
    blue.set(0, -1.55, 0.3, 0.4, 0.85, 0, 0.5, 0);
    blue.set(1, 1.6, 0.5, 0.2, 0.85, 1, -0.5, 0);
    blue.commit(2);
    S.scene.add(blue.group);
    const cols = [PAL.blue, '#FFFFFF', PAL.gold, PAL.hot0, '#FF9AAE', PAL.red];
    for (let k = 0; k < 70; k++) {
      S.ps.spawn({ x: (rnd() - 0.5) * 6.5, y: 0.6 + rnd() * 4.2, z: -1.8 + rnd() * 2.2, life: 10, size: 0.16 + rnd() * 0.08, color: cols[k % cols.length], kind: PK.Confetti, rot: rnd() * 6 });
    }
    for (let k = 0; k < 10; k++) S.ps.spawn({ x: (rnd() - 0.5) * 5, y: 1 + rnd() * 3.5, z: -0.5 + rnd(), life: 10, size: 0.3 + rnd() * 0.2, color: PAL.gold, kind: PK.Spark });
  } else {
    // the red horde looming behind, slow snow
    const red = new Crowd(buildSoldier('red'), 30, { outlineColor: PAL.redOutline, outlineWidth: 0.05, bob, shadow: false });
    let n = 0;
    for (let row = 0; row < 2; row++) for (let k = 0; k < 8; k++) red.set(n++, -3.3 + k * 0.95 + row * 0.45, -0.2 + row * 0.2, -2.8 - row * 0.8, 1.05, k, Math.PI + (rnd() - 0.5) * 0.4, row ? -2.2 : 0);
    red.commit(n);
    S.scene.add(red.group);
    for (let k = 0; k < 30; k++) S.ps.spawn({ x: (rnd() - 0.5) * 7, y: rnd() * 5, z: -2 + rnd() * 3, life: 10, size: 0.1 + rnd() * 0.06, color: '#FFFFFF', alpha: 0.8, kind: PK.Flake });
  }
  S.ps.update(0.0001);
  S.cam.fov = 30;
  S.cam.position.set(...v3(q.get('cam'), win ? [0.3, 2.5, 7.3] : [0.2, 2.4, 6.7]));
  S.cam.lookAt(...v3(q.get('tgt'), win ? [0, 1.7, 0] : [0.15, 1.35, 0]));
  draw = () => { shared.uTime.value = 0.7; S.gl.render(S.scene, S.cam); };
}

// =====================================================================================================
if (SCENE === 'title') titleScene();
else if (SCENE === 'icon') iconScene(q.get('pad') === '1');
else if (SCENE === 'win' || SCENE === 'lose') emblemScene(SCENE === 'win');
draw();

/** draw again and grab the canvas, optionally down-sampled (halving steps + high-quality smoothing) */
(window as unknown as { __capture: unknown }).__capture = (mime = 'image/png', quality = 0.9, w = 0, h = 0): string => {
  draw();
  let src: HTMLCanvasElement = canvas;
  const tw = w || canvas.width, th = h || canvas.height;
  while (src.width / 2 >= tw && src.height / 2 >= th) {
    const c = document.createElement('canvas');
    c.width = Math.round(src.width / 2); c.height = Math.round(src.height / 2);
    const x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    src = c;
  }
  if (src.width !== tw || src.height !== th) {
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const x = c.getContext('2d')!;
    x.imageSmoothingQuality = 'high';
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, tw, th);
    x.drawImage(src, 0, 0, tw, th);
    src = c;
  } else if (src === canvas && mime !== 'image/png') {
    // JPEG/WebP from a WebGL canvas: go through 2D so there is no alpha
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    c.getContext('2d')!.drawImage(src, 0, 0);
    src = c;
  }
  return src.toDataURL(mime, quality);
};
(window as unknown as { __ready: boolean; __info: unknown }).__info = { scene: SCENE, w: canvas.width, h: canvas.height, gl: glRef?.info.render };
(window as unknown as { __ready: boolean }).__ready = true;
