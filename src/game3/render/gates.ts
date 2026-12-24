// P0b prototype: the gate row (three jewel arches with posts, leaning boards, portals, floor rings, a halo on
// live gates, a flash on every pass) and the snow plugs (blocks of varied size that chip away one by one,
// a dug trench behind the dig face, cracks on the next blocks, break debris).
import * as THREE from 'three';
import { paintedTexture, healingCrackAtlas } from './canvases';
import { hull, merge, paint, paintBy, roundBox, triCount, xf } from '../../render/geom';
import { toonMesh, type ToonMaterial } from '../../render/materials';
import { Crowd } from '../../render/crowd';
import type { InstModel } from '../../render/models/soldier';
import { FONT } from '../../render/textures';
import {
  BOARD_H, BOARD_TILT, BOARD_W, BOARD_Y, BOARD_Z, CORR_X, DIV_T, DIV_X, GATE_LABEL, GATE_Z, INNER_HALF, PLUG_Z0, PLUG_Z1, POST_H,
} from './layout';
import { COL, reseed, rnd } from './art';
import { keep } from '../../render/dispose';

export const GATE_COL = [
  { base: '#FBBF24', hi: '#FFE58A', sh: '#B7791F', deep: '#8A5200', glow: '#FFD45A' }, // x99 gold
  { base: '#38BDF8', hi: '#A5E8FF', sh: '#0E7FB8', deep: '#075985', glow: '#7FDBFF' }, // x20 cyan
  { base: '#A78BFA', hi: '#DDD3FF', sh: '#6D4FD6', deep: '#4C2FA8', glow: '#C4B5FD' }, // x999 violet
];

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  if (!x) throw new Error('2d canvas unavailable');
  return [c, x];
}
function rr(x: CanvasRenderingContext2D, l: number, t: number, w: number, h: number, r: number) {
  x.beginPath();
  x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r);
  x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath();
}

export interface BoardTex { tex: THREE.CanvasTexture; textFrac: number; textTop: number; textBot: number }

/** Board texture; returns the measured glyph box (share of the texture height covered by ink). */
function boardTexture(i: number): BoardTex {
  const TW = 512, TH = Math.round((512 * BOARD_H) / BOARD_W);
  const [c, x] = canvas(TW, TH);
  const k = GATE_COL[i];
  const m = 8;
  // the label is measured once (the camera solver needs the glyph box); the paint below only draws (P2e A1: it can
  // run again when WebKit drops the canvas)
  const label = GATE_LABEL[i];
  let size = 180;
  x.font = `900 ${size}px ${FONT}`;
  const maxW = TW - 2 * m - 62;
  let w = x.measureText(label).width;
  if (w > maxW) { size = Math.floor((size * maxW) / w); x.font = `900 ${size}px ${FONT}`; w = x.measureText(label).width; }
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  const mt = x.measureText(label);
  const asc = mt.actualBoundingBoxAscent || size * 0.72;
  const desc = mt.actualBoundingBoxDescent || 0;
  const by = TH / 2 + (asc - desc) / 2;
  const paint = () => {
    rr(x, m, m, TW - 2 * m, TH - 2 * m, 46); x.fillStyle = COL.navy; x.fill();
    rr(x, m + 9, m + 9, TW - 2 * m - 18, TH - 2 * m - 18, 38); x.fillStyle = '#FFFFFF'; x.fill();
    const g = x.createLinearGradient(0, m + 18, 0, TH - m - 18);
    g.addColorStop(0, k.hi); g.addColorStop(0.45, k.base); g.addColorStop(1, k.sh);
    rr(x, m + 18, m + 18, TW - 2 * m - 36, TH - 2 * m - 36, 30); x.fillStyle = g; x.fill();
    x.globalAlpha = 0.35; x.fillStyle = '#FFFFFF';
    rr(x, m + 34, m + 26, TW - 2 * m - 68, (TH - 2 * m) * 0.26, 18); x.fill();
    x.globalAlpha = 1;
    x.font = `900 ${size}px ${FONT}`;
    x.textAlign = 'center';
    x.textBaseline = 'alphabetic';
    x.lineJoin = 'round';
    x.lineWidth = 22; x.strokeStyle = COL.navy; x.strokeText(label, TW / 2, by);
    x.lineWidth = 9; x.strokeStyle = k.deep; x.strokeText(label, TW / 2, by);
    x.fillStyle = '#FFFFFF'; x.fillText(label, TW / 2, by);
  };
  const top = by - asc, bot = by + desc;
  const t = paintedTexture('board' + i, c, paint, [TW >> 1, TH >> 1]); // (the probe: the centre: the face fill or the label)
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex: t, textFrac: (bot - top) / TH, textTop: top / TH, textBot: bot / TH };
}

let boardCache: BoardTex[] | null = null;
/** the three board textures (drawn once; the solver needs the measured glyph box before the scene exists) */
export function boardTextures(): BoardTex[] {
  if (!boardCache) boardCache = [0, 1, 2].map(boardTexture).map((b) => { keep(b.tex); return b; });
  return boardCache;
}

const PORTAL_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// live gate: a bright rim inside the arch and a faint shimmer (no fill: it must not tint the crowd behind it)
const PORTAL_FS = /* glsl */ `
uniform vec3 uCol; uniform float uTime; uniform float uOn; uniform float uPulse;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float side = smoothstep(0.62, 0.98, abs(q.x));
  float sw = 0.5 + 0.5 * sin(vUv.y * 16.0 - uTime * 7.0);
  float a = (side * (0.35 + 0.35 * sw)) * uOn + uPulse * 0.35 * (1.0 - smoothstep(0.0, 1.0, length(q * vec2(1.0, 0.8))));
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(uCol, vec3(1.0), 0.35 * sw + uPulse * 0.5), a);
}`;
const HALO_FS = /* glsl */ `
uniform vec3 uCol; uniform float uTime; uniform float uOn; uniform float uPulse;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float a = (1.0 - smoothstep(0.25, 1.0, r)) * (0.28 + 0.1 * sin(uTime * 5.0)) * uOn + (1.0 - smoothstep(0.0, 1.0, r)) * uPulse * 0.75;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(uCol, vec3(1.0), 0.3 + uPulse * 0.4), a);
}`;
const RINGF_FS = /* glsl */ `
uniform vec3 uCol; uniform float uTime; uniform float uOn; uniform float uWarn;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float ring = smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.88, 1.0, r));
  float inner = (1.0 - smoothstep(0.0, 0.7, r)) * 0.35;
  float dash = step(0.5, fract(atan(q.y, q.x) * 2.5 + uTime * 1.6));
  vec3 c = mix(uCol, vec3(1.0, 0.2, 0.15), uWarn);
  float a = (ring * (0.6 + 0.3 * dash) + inner) * max(uOn, uWarn);
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(c, vec3(1.0), ring * 0.25), min(1.0, a * 0.95));
}`;

export interface Gates {
  group: THREE.Group;
  arches: THREE.Group[];
  archMats: ToonMaterial[];
  boards: THREE.Mesh[];
  portals: THREE.ShaderMaterial[];
  halos: THREE.ShaderMaterial[];
  rings: THREE.ShaderMaterial[];
  text: { frac: number; top: number; bot: number }[];
  /** 0..1 per gate, set on every pass, decays in main */
  pulse: number[];
  /** per gate TYPE (0 x99, 1 x20, 2 x999): everything that slides when stage 2 swings the arches */
  movers: THREE.Object3D[][];
  /** golden gate: white-gold halo + rim per CORRIDOR (uK burn 0..1, uFlick telegraph 0..1) */
  gold: THREE.ShaderMaterial[];
  goldMeshes: THREE.Mesh[];
  /** golden gate: a gold light pool on the floor of the mouth per CORRIDOR (uK) */
  pool: THREE.ShaderMaterial[];
  /** seized gate: red bars across the mouth per CORRIDOR (uOn 0..1) */
  bars: THREE.ShaderMaterial[];
  barMeshes: THREE.Mesh[];
}

const GOLD_FS = /* glsl */ `
uniform float uTime; uniform float uK; uniform float uFlick;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q * vec2(0.9, 1.0));
  float k = max(uK, uFlick * 0.75);
  float core = (1.0 - smoothstep(0.05, 1.0, r)) * (0.85 + 0.15 * sin(uTime * 9.0));
  float rim = smoothstep(0.42, 0.55, r) * (1.0 - smoothstep(0.62, 0.8, r)) * 0.9;
  float rays = pow(max(0.0, sin(atan(q.y, q.x) * 9.0 + uTime * 1.5)), 5.0) * (1.0 - smoothstep(0.3, 1.0, r)) * 0.7;
  float a = (core + rim + rays) * k;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(vec3(1.0, 0.86, 0.42), vec3(1.0, 1.0, 0.94), 1.0 - smoothstep(0.0, 0.7, r)), min(1.0, a));
}`;
const POOL_FS = /* glsl */ `
uniform float uTime; uniform float uK; uniform float uFlick;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float k = max(uK, uFlick * 0.7);
  float ring = smoothstep(0.55, 0.7, r) * (1.0 - smoothstep(0.82, 0.98, r));
  float a = ((1.0 - smoothstep(0.0, 1.0, r)) * 0.6 + ring * (0.6 + 0.3 * sin(uTime * 10.0 - r * 8.0))) * k;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(vec3(1.0, 0.8, 0.3), vec3(1.0, 0.97, 0.85), 1.0 - r), min(1.0, a));
}`;
const BARS_FS = /* glsl */ `
uniform float uOn; uniform float uTime;
varying vec2 vUv;
void main(){
  if (uOn < 0.01) discard;
  float d = fract((vUv.x + vUv.y * 0.6) * 5.0);
  float bar = step(0.62, d);
  vec3 c = mix(vec3(0.45, 0.04, 0.06), vec3(0.95, 0.2, 0.18), bar);
  float edge = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
  gl_FragColor = vec4(c, (0.55 + 0.35 * bar) * uOn * edge);
}`;

export function buildGates(time: THREE.IUniform, pitchDeg: number): Gates {
  const group = new THREE.Group();
  const arches: THREE.Group[] = [];
  const archMats: ToonMaterial[] = [];
  const boards: THREE.Mesh[] = [];
  const portals: THREE.ShaderMaterial[] = [];
  const halos: THREE.ShaderMaterial[] = [];
  const rings: THREE.ShaderMaterial[] = [];
  const text: { frac: number; top: number; bot: number }[] = [];
  const movers: THREE.Object3D[][] = [];
  const gold: THREE.ShaderMaterial[] = [], goldMeshes: THREE.Mesh[] = [], pool: THREE.ShaderMaterial[] = [];
  const bars: THREE.ShaderMaterial[] = [], barMeshes: THREE.Mesh[] = [];
  const bts = boardTextures();
  for (let i = 0; i < 3; i++) {
    const k = GATE_COL[i];
    const gx = CORR_X[i];
    const parts: THREE.BufferGeometry[] = [];
    const shell: THREE.BufferGeometry[] = [];
    const span = 1.62;
    for (const sx of [-1, 1]) {
      const pl = xf(roundBox(0.66, 0.32, 0.7, 2, 0.35), { p: [sx * span, 0.16, 0] });
      parts.push(paint(pl, COL.wallC, COL.wallSh)); shell.push(pl);
      const post = xf(roundBox(0.46, POST_H, 0.52, 2, 0.35), { p: [sx * span, 0.3 + POST_H / 2, 0] });
      paintBy(post, (p) => (Math.abs(p.y - (0.3 + POST_H * 0.55)) < 0.07 ? ['#FFFFFF', k.sh, 0.2] : [k.base, k.sh, 0.12]));
      parts.push(post); shell.push(post);
      const gem = xf(new THREE.OctahedronGeometry(0.16, 0), { s: [1, 1.3, 0.6], p: [sx * span, 0.3 + POST_H * 0.55, 0.28] });
      parts.push(paint(gem, '#FFFFFF', k.base, 0.6));
    }
    const arch = new THREE.TorusGeometry(span, 0.22, 7, 18, Math.PI);
    xf(arch, { p: [0, 0.3 + POST_H, 0] });
    paintBy(arch, (p) => (Math.abs(p.x) < 0.25 && p.y > 0.3 + POST_H + span - 0.3 ? [k.hi, k.base, 0.3] : [k.base, k.sh, 0.14]));
    parts.push(arch); shell.push(arch);
    for (let s = 0; s <= 6; s++) {
      const a = (s / 6) * Math.PI;
      const st = xf(new THREE.SphereGeometry(s === 3 ? 0.19 : 0.085, 7, 5), { p: [Math.cos(a) * span, 0.3 + POST_H + Math.sin(a) * span, 0.2] });
      parts.push(paint(st, '#FFFFFF', k.hi, s === 3 ? 0.7 : 0.4));
    }
    for (const sx of [-1, 1]) {
      const sn = xf(new THREE.SphereGeometry(0.3, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.05, 0.7, 1.05], p: [sx * span, 0.3 + POST_H + 0.08, 0] });
      parts.push(paint(sn, COL.snow, COL.snowSh)); shell.push(sn);
    }
    const crown = xf(new THREE.SphereGeometry(0.36, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.4, 0.55, 0.9], p: [0, 0.3 + POST_H + span + 0.12, 0] });
    parts.push(paint(crown, COL.snow, COL.snowSh)); shell.push(crown);
    const bTopY = BOARD_Y + (BOARD_H / 2) * Math.cos(BOARD_TILT), bTopZ = BOARD_Z - GATE_Z - (BOARD_H / 2) * Math.sin(BOARD_TILT);
    for (const sx of [-1, 1]) {
      const rod = xf(new THREE.CylinderGeometry(0.06, 0.06, Math.hypot(0.25, bTopZ) + 0.1, 6), { r: [Math.PI / 2, 0, 0], p: [sx * (span - 0.12), bTopY, bTopZ / 2] });
      parts.push(paint(rod, COL.gold, '#B7791F', 0.3));
    }
    const tm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.045, hi: 0.72 });
    const ag = new THREE.Group();
    ag.add(tm.group);
    ag.position.set(gx, 0, GATE_Z);
    group.add(ag);
    arches.push(ag);
    archMats.push(tm.mat);

    // halo behind the arch (live gates glow; every pass flashes it), facing the camera
    const hg = new THREE.PlaneGeometry(4.6, 4.2);
    const hm = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: HALO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uCol: { value: new THREE.Color(k.glow) }, uTime: time, uOn: { value: 0 }, uPulse: { value: 0 } },
    });
    const halo = new THREE.Mesh(hg, hm);
    halo.rotation.x = -((90 - pitchDeg) * Math.PI) / 180 * 0.4;
    halo.position.set(gx, 2.4, GATE_Z - 0.35);
    halo.renderOrder = 5;
    group.add(halo);
    halos.push(hm);

    const pg = new THREE.PlaneGeometry(span * 2 - 0.3, POST_H + span * 0.9);
    pg.translate(0, (POST_H + span * 0.9) / 2 + 0.3, 0);
    const pm = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: PORTAL_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uCol: { value: new THREE.Color(k.glow) }, uTime: time, uOn: { value: 0 }, uPulse: { value: 0 } },
    });
    const portal = new THREE.Mesh(pg, pm);
    portal.position.set(gx, 0, GATE_Z - 0.02);
    portal.renderOrder = 6;
    group.add(portal);
    portals.push(pm);

    const rgeo = new THREE.PlaneGeometry(3.2, 2.1);
    rgeo.rotateX(-Math.PI / 2);
    const rm = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: RINGF_FS, transparent: true, depthWrite: false,
      uniforms: { uCol: { value: new THREE.Color(k.glow) }, uTime: time, uOn: { value: 0 }, uWarn: { value: 0 } },
    });
    const ring = new THREE.Mesh(rgeo, rm);
    ring.position.set(gx, 0.035, GATE_Z + 0.6);
    ring.renderOrder = 1;
    group.add(ring);
    rings.push(rm);

    const bt = bts[i];
    text.push({ frac: bt.textFrac, top: bt.textTop, bot: bt.textBot });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(BOARD_W, BOARD_H), new THREE.MeshBasicMaterial({ map: bt.tex, transparent: true, depthTest: false, depthWrite: false }));
    board.rotation.x = -BOARD_TILT;
    board.position.set(gx, BOARD_Y, BOARD_Z);
    board.renderOrder = 30;
    group.add(board);
    boards.push(board);
    movers.push([ag, halo, portal, ring, board]);

    // golden gate halo: in front of the type halo, behind the arch (per corridor: the glow belongs to the corridor)
    const gm = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: GOLD_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: time, uK: { value: 0 }, uFlick: { value: 0 } },
    });
    const gmesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 6.0), gm);
    gmesh.rotation.x = halo.rotation.x;
    gmesh.position.set(gx, 2.9, GATE_Z + 0.2);
    gmesh.renderOrder = 7;
    group.add(gmesh);
    gold.push(gm); goldMeshes.push(gmesh);
    const pm2 = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: POOL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: time, uK: gm.uniforms.uK, uFlick: gm.uniforms.uFlick },
    });
    const pg2 = new THREE.PlaneGeometry(3.7, 3.0);
    pg2.rotateX(-Math.PI / 2);
    const pmesh = new THREE.Mesh(pg2, pm2);
    pmesh.position.set(gx, 0.05, GATE_Z + 1.3);
    pmesh.renderOrder = 2;
    group.add(pmesh);
    pool.push(pm2);
    // seized: red bars across the mouth
    const bm = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: BARS_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uOn: { value: 0 }, uTime: time },
    });
    const bmesh = new THREE.Mesh(new THREE.PlaneGeometry(span * 2 - 0.2, POST_H + 0.2), bm);
    bmesh.position.set(gx, 0.3 + (POST_H + 0.2) / 2, GATE_Z + 0.05);
    bmesh.renderOrder = 8;
    group.add(bmesh);
    bars.push(bm); barMeshes.push(bmesh);
  }
  return { group, arches, archMats, boards, portals, halos, rings, text, pulse: [0, 0, 0], movers, gold, goldMeshes, pool, bars, barMeshes };
}

// ------------------------------------------------------------------------------------------------
// Snow plugs: rows of blocks of varied size (front row first), cracks on the blocks about to go, a trench.
export function cubeModel(): InstModel {
  const g = roundBox(1, 1, 1, 3, 0.3);
  paintBy(g, (p) => (p.y > 0.3 ? ['#FFFFFF', '#C9D9F0'] : p.y < -0.3 ? ['#DCE7F7', '#A9BDE0'] : ['#F2F7FF', '#B1C5E6']));
  const h = roundBox(1, 1, 1, 2, 0.3);
  g.translate(0, 0.5, 0);
  h.translate(0, 0.5, 0);
  return { geo: g, hull: h, tris: triCount(g), hullTris: triCount(h), width: 1 };
}

export interface PlugCube {
  x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number;
  vx: number; vy: number; vz: number; spin: number; alive: boolean; hit: number; flying: boolean; order: number;
}

const TRENCH_FS = /* glsl */ `
uniform float uLen; uniform float uTime;
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  if (vUv.y > uLen) discard;
  vec2 q = vec2(vUv.x * 6.0, vUv.y * 14.0);
  vec2 c = floor(q); vec2 f = fract(q) - 0.5;
  float fp = step(0.5, h(c)) * (1.0 - smoothstep(0.12, 0.2, length(f * vec2(1.0, 0.7))));
  float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
  vec3 col = mix(vec3(0.74, 0.8, 0.9), vec3(0.86, 0.9, 0.96), edge);
  col = mix(col, vec3(0.62, 0.69, 0.82), fp * 0.6);
  gl_FragColor = vec4(col, 0.92);
}`;

export class Plug {
  readonly cubes: PlugCube[] = [];
  readonly cx: number;
  readonly trench: THREE.Mesh;
  /** how many blocks have been chipped away (front first) */
  removed = 0;
  constructor(public readonly side: number, root: THREE.Group) {
    this.cx = CORR_X[side];
    reseed(side === 0 ? 501 : 902);
    const x0 = side === 0 ? -INNER_HALF + 0.04 : DIV_X + DIV_T / 2 + 0.04;
    const x1 = side === 0 ? -DIV_X - DIV_T / 2 - 0.04 : INNER_HALF - 0.04;
    const W = x1 - x0, D = PLUG_Z0 - PLUG_Z1;
    // rows of varied depth, each split into 2-4 blocks of varied width
    let z = PLUG_Z0;
    let order = 0;
    const rowsD: number[] = [];
    let left = D;
    while (left > 0.5) { const d = Math.min(left, 0.85 + rnd() * 0.45); rowsD.push(d); left -= d; }
    if (left > 0.05) rowsD[rowsD.length - 1] += left;
    for (const d of rowsD) {
      // square-footprint blocks (the instanced shader scales uniformly) of varied size, packed across the row
      const rowCubes: PlugCube[] = [];
      let x = x0;
      while (x < x1 - 0.35) {
        let w = d * (0.72 + rnd() * 0.28);
        if (x1 - x - w < 0.45) w = x1 - x;
        w = Math.min(w, d * 1.1);
        const hgt = w * (0.72 + rnd() * 0.42);
        rowCubes.push({ x: x + w / 2, y: 0, z: z - d / 2 + (rnd() - 0.5) * 0.06, sx: w * 0.96, sy: hgt, sz: w * 0.96, yaw: (rnd() - 0.5) * 0.14, vx: 0, vy: 0, vz: 0, spin: 0, alive: true, hit: 0, flying: false, order: 0 });
        if (rnd() < 0.4) {
          const s2 = w * (0.45 + rnd() * 0.2);
          rowCubes.push({ x: x + w / 2 + (rnd() - 0.5) * 0.2, y: hgt - 0.04, z: z - d / 2 + (rnd() - 0.5) * 0.15, sx: s2, sy: s2 * 0.85, sz: s2, yaw: (rnd() - 0.5) * 0.5, vx: 0, vy: 0, vz: 0, spin: 0, alive: true, hit: 0, flying: false, order: 0 });
        }
        x += w;
      }
      // chip order inside a row: centre first (the stream hits the middle of the corridor)
      rowCubes.sort((a, b) => Math.abs(a.x - this.cx) - Math.abs(b.x - this.cx) || b.y - a.y);
      for (const c of rowCubes) { c.order = order++; this.cubes.push(c); }
      z -= d;
    }
    // trench decal: dug, trampled snow from the plug front back to the dig face
    const tg = new THREE.PlaneGeometry(W - 0.1, D + 0.2);
    tg.rotateX(-Math.PI / 2);
    // uv.y = 0 at the plug front (toward the camera), 1 at the back
    const uv = tg.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.trench = new THREE.Mesh(tg, new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: TRENCH_FS, transparent: true, depthWrite: false,
      uniforms: { uLen: { value: 0 }, uTime: { value: 0 } },
    }));
    this.trench.position.set((x0 + x1) / 2, 0.025, (PLUG_Z0 + PLUG_Z1) / 2);
    this.trench.renderOrder = 0;
    root.add(this.trench);
  }
  get total(): number { return this.cubes.length; }
}

export class Plugs {
  readonly crowd: Crowd;
  readonly plugs: Plug[];
  /** crack decals on the next blocks to go (one instanced draw) */
  readonly cracks: THREE.InstancedMesh;
  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly crackTex: THREE.Texture;
  constructor(root: THREE.Group) {
    this.crowd = new Crowd(cubeModel(), 60, { outlineColor: COL.navy, outlineWidth: 0.035, bob: { freq: 0, amp: 0, tilt: 0 }, shadow: false, dirK: 0.05 });
    this.plugs = [new Plug(0, root), new Plug(2, root)];
    root.add(this.crowd.group);
    this.crackTex = healingCrackAtlas('plug-cracks');
    this.crackTex.repeat.set(1, 1 / 3);
    this.crackTex.offset.set(0, 1 / 3);
    this.cracks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.crackTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 60);
    this.cracks.count = 0;
    this.cracks.renderOrder = 3;
    this.cracks.frustumCulled = false;
    root.add(this.cracks);
  }

  /** blocks still standing should match the HP share; returns the blocks that just broke off (for debris) */
  setHp(i: number, frac: number): PlugCube[] {
    const p = this.plugs[i];
    const want = Math.ceil(Math.max(0, Math.min(1, frac)) * p.total - 1e-6);
    const out: PlugCube[] = [];
    while (p.total - p.removed > want) {
      const c = p.cubes.find((k) => k.order === p.removed);
      p.removed++;
      if (!c || c.flying || !c.alive) continue;
      c.flying = true;
      c.vx = (c.x - p.cx) * 2 + (Math.random() - 0.5) * 2; c.vy = 3 + Math.random() * 3; c.vz = 2 + Math.random() * 2.5; c.spin = (Math.random() - 0.5) * 9;
      out.push(c);
    }
    return out;
  }

  /** the rest of the plug blows (FEVER blast / x99 break) */
  blast(i: number, power: number): PlugCube[] {
    const p = this.plugs[i];
    const out: PlugCube[] = [];
    for (const c of p.cubes) {
      if (!c.alive || c.flying) continue;
      c.flying = true;
      const dx = c.x - p.cx;
      c.vx = dx * 4 * power + (Math.random() - 0.5) * 3; c.vy = (5 + Math.random() * 6) * power; c.vz = (1.5 + Math.random() * 4) * power; c.spin = (Math.random() - 0.5) * 12;
      out.push(c);
    }
    p.removed = p.total;
    return out;
  }

  /** the block a stream body hits (front-most standing block nearest x) */
  hitAt(i: number, x: number): PlugCube | null {
    const p = this.plugs[i];
    let best: PlugCube | null = null, bd = 1e9;
    for (const c of p.cubes) {
      if (!c.alive || c.flying) continue;
      const d = Math.abs(c.x - x) * 0.6 - c.z;
      if (d < bd) { bd = d; best = c; }
    }
    if (best) best.hit = 1;
    return best;
  }

  /** front of the standing blocks (z of the dig face) for corridor i, or null when open */
  face(i: number): number | null {
    let z = -1e9;
    for (const c of this.plugs[i].cubes) if (c.alive && !c.flying) z = Math.max(z, c.z + c.sz / 2);
    return z > -1e8 ? z : null;
  }

  update(dt: number, time: number): void {
    let n = 0, nc = 0;
    for (const p of this.plugs) {
      const dug = p.removed / p.total;
      (p.trench.material as THREE.ShaderMaterial).uniforms.uLen.value = p.removed >= p.total ? 1.2 : Math.min(1, dug * 1.05);
      // the next 3 blocks to go carry cracks (deeper when hit)
      const crackFrom = p.removed, crackTo = p.removed + 3;
      for (const c of p.cubes) {
        if (!c.alive) continue;
        if (c.flying) {
          c.vy -= 22 * dt;
          c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
          c.yaw += c.spin * dt;
          const k = Math.pow(0.3, dt);
          c.sx *= k; c.sy *= k; c.sz *= k;
          if (c.y < 0) { c.y = 0; c.vy *= -0.3; c.vx *= 0.6; c.vz *= 0.6; }
          if (c.sx < 0.1) { c.alive = false; continue; }
        }
        c.hit = Math.max(0, c.hit - dt * 4);
        const wob = c.hit > 0 ? Math.sin(time * 60) * 0.05 * c.hit : 0;
        // the crowd model is a unit cube: scale x/z by the block footprint through a per-instance matrix trick:
        // Crowd only takes a uniform scale, so blocks are drawn at their width and squashed in y (squash = h/w)
        const s = Math.max(c.sx, c.sz);
        this.crowd.set(n++, c.x + wob, c.y, c.z, s, 0, c.yaw, c.hit > 0 ? -0.6 * c.hit : 0, (c.sy / s) * (1 - 0.1 * c.hit));
        if (!c.flying && c.order >= crackFrom && c.order < crackTo && nc < 58) {
          const top = c.y + c.sy;
          this.q.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, c.yaw));
          this.m4.compose(new THREE.Vector3(c.x, top + 0.015, c.z), this.q, new THREE.Vector3(c.sx * 0.9, c.sz * 0.9, 1));
          this.cracks.setMatrixAt(nc++, this.m4);
          this.q.identity();
          this.m4.compose(new THREE.Vector3(c.x, c.y + c.sy * 0.5, c.z + c.sz / 2 + 0.015), this.q, new THREE.Vector3(c.sx * 0.9, c.sy * 0.8, 1));
          this.cracks.setMatrixAt(nc++, this.m4);
        }
      }
    }
    this.crowd.commit(n);
    this.cracks.count = nc;
    this.cracks.instanceMatrix.needsUpdate = true;
  }
}

// ------------------------------------------------------------------------------------------------
/** U1 A2: a TAKEN gate flies the enemy's flag on its arch - a red pennant with a white band on a dark pole, leaning back
 *  toward the camera so it reads from above. One per CORRIDOR (the squad that took it stands in the corridor's mouth, as
 *  the bars). Hidden until the gate is seized; scene.ts plants it (a pop) and lowers it when the gate is won back. */
export function buildTakenFlags(): THREE.Group[] {
  const out: THREE.Group[] = [];
  for (let c = 0; c < 3; c++) {
    const parts: THREE.BufferGeometry[] = [];
    const shell: THREE.BufferGeometry[] = [];
    const pole = xf(new THREE.CylinderGeometry(0.07, 0.085, 1.9, 6), { p: [0, 0.95, 0] });
    parts.push(paint(pole, '#5E2A06', '#2E1503')); shell.push(pole);
    const knob = xf(new THREE.SphereGeometry(0.14, 8, 6), { p: [0, 1.95, 0] });
    parts.push(paint(knob, COL.gold, '#B7791F', 0.3)); shell.push(knob);
    // the cloth: a swallow-tailed pennant flying to the right of the pole
    const cloth = new THREE.BoxGeometry(1.3, 0.8, 0.07, 8, 4, 1);
    const pos = cloth.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const u = (pos.getX(i) + 0.65) / 1.3; // 0 at the pole, 1 at the tail
      let y = pos.getY(i);
      if (u > 0.72 && Math.abs(y) < 0.12) pos.setX(i, pos.getX(i) - (u - 0.72) * 0.9); // the notch of the swallow tail
      y *= 1 - 0.22 * u;
      pos.setY(i, y);
      pos.setZ(i, pos.getZ(i) + Math.sin(u * Math.PI * 1.6) * 0.08 * u); // a wave in the cloth
    }
    cloth.computeVertexNormals();
    xf(cloth, { p: [0.72, 1.48, 0] });
    // (a dark cloth with a gold band: a red one vanished against the red horde behind the gate)
    paintBy(cloth, (p) => (Math.abs(p.y - 1.48) < 0.12 ? ['#FFD84A', '#B7791F'] : ['#3B0D16', '#1E050A']));
    parts.push(cloth); shell.push(cloth);
    const tm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.8 });
    const g = new THREE.Group();
    const lean = new THREE.Group();
    lean.rotation.x = -0.55; // (leans back, up-field: it stands up on the screen instead of shrinking to a stub)
    lean.add(tm.group);
    g.add(lean);
    g.position.set(CORR_X[c], 0.3 + POST_H + 1.62 + 0.28, GATE_Z);
    lean.scale.setScalar(1.45);
    g.visible = false;
    g.userData.cloth = tm.group;
    out.push(g);
  }
  return out;
}
