// P0 prototype: the gate row (three jewel arches with posts, leaning boards, portals, floor rings) and the
// snow plugs (chunky rounded cubes, instanced, with two crack stages and break debris).
import * as THREE from 'three';
import { hull, merge, paint, paintBy, roundBox, triCount, xf } from '../render/geom';
import { toonMesh, type ToonMaterial } from '../render/materials';
import { Crowd } from '../render/crowd';
import type { InstModel } from '../render/models/soldier';
import { FONT } from '../render/textures';
import {
  BOARD_H, BOARD_TILT, BOARD_W, BOARD_Y, BOARD_Z, CORR_X, DIV_T, DIV_X, GATE_LABEL, GATE_Z, INNER_HALF, PLUG_Z0, PLUG_Z1, POST_H,
} from './layout';
import { COL, reseed, rnd } from './art';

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

/** Board texture; returns the measured glyph box (share of the texture height covered by ink). */
function boardTexture(i: number): { tex: THREE.CanvasTexture; textFrac: number; textTop: number; textBot: number } {
  const TW = 512, TH = Math.round((512 * BOARD_H) / BOARD_W);
  const [c, x] = canvas(TW, TH);
  const k = GATE_COL[i];
  const m = 8;
  // navy outline plate, white rim, jewel gradient face
  rr(x, m, m, TW - 2 * m, TH - 2 * m, 46); x.fillStyle = COL.navy; x.fill();
  rr(x, m + 9, m + 9, TW - 2 * m - 18, TH - 2 * m - 18, 38); x.fillStyle = '#FFFFFF'; x.fill();
  const g = x.createLinearGradient(0, m + 18, 0, TH - m - 18);
  g.addColorStop(0, k.hi); g.addColorStop(0.45, k.base); g.addColorStop(1, k.sh);
  rr(x, m + 18, m + 18, TW - 2 * m - 36, TH - 2 * m - 36, 30); x.fillStyle = g; x.fill();
  // gloss
  x.globalAlpha = 0.35; x.fillStyle = '#FFFFFF';
  rr(x, m + 34, m + 26, TW - 2 * m - 68, (TH - 2 * m) * 0.26, 18); x.fill();
  x.globalAlpha = 1;
  // studs
  x.fillStyle = '#FFFFFF';
  for (const sx of [m + 40, TW - m - 40]) for (const sy of [TH / 2]) { x.beginPath(); x.arc(sx, sy, 9, 0, Math.PI * 2); x.fill(); }
  // numeral: as big as fits
  const label = GATE_LABEL[i];
  let size = 170;
  x.font = `900 ${size}px ${FONT}`;
  const maxW = TW - 2 * m - 110;
  let w = x.measureText(label).width;
  if (w > maxW) { size = Math.floor((size * maxW) / w); x.font = `900 ${size}px ${FONT}`; w = x.measureText(label).width; }
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  const mt = x.measureText(label);
  const asc = mt.actualBoundingBoxAscent || size * 0.72;
  const desc = mt.actualBoundingBoxDescent || 0;
  const by = TH / 2 + (asc - desc) / 2;
  x.lineJoin = 'round';
  x.lineWidth = 22; x.strokeStyle = COL.navy; x.strokeText(label, TW / 2, by);
  x.lineWidth = 9; x.strokeStyle = k.deep; x.strokeText(label, TW / 2, by);
  x.fillStyle = '#FFFFFF'; x.fillText(label, TW / 2, by);
  const top = by - asc, bot = by + desc;
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex: t, textFrac: (bot - top) / TH, textTop: top / TH, textBot: bot / TH };
}

const PORTAL_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const PORTAL_FS = /* glsl */ `
uniform vec3 uCol; uniform float uTime; uniform float uOn; uniform float uPulse;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float edge = smoothstep(1.0, 0.55, abs(q.x)) * smoothstep(1.0, 0.7, q.y) ;
  float sw = 0.5 + 0.5 * sin(vUv.y * 18.0 - uTime * 6.0 + sin(vUv.x * 9.0) * 1.5);
  float a = (0.18 + 0.22 * sw) * edge * uOn + uPulse * 0.45 * edge;
  vec3 c = mix(uCol, vec3(1.0), 0.25 * sw + uPulse * 0.5);
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;

const RINGF_FS = /* glsl */ `
uniform vec3 uCol; uniform float uTime; uniform float uOn; uniform float uWarn;
varying vec2 vUv;
void main(){
  vec2 q = vUv * 2.0 - 1.0;
  float r = length(q);
  float ring = smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.88, 1.0, r));
  float inner = (1.0 - smoothstep(0.0, 0.7, r)) * 0.35;
  float dash = step(0.5, fract(atan(q.y, q.x) * 2.5 + uTime * 1.2));
  vec3 c = mix(uCol, vec3(1.0, 0.2, 0.15), uWarn);
  float a = (ring * (0.55 + 0.25 * dash) + inner) * max(uOn, uWarn);
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(c, vec3(1.0), ring * 0.25), a * 0.85);
}`;

export interface Gates {
  group: THREE.Group;
  arches: THREE.Group[];
  archMats: ToonMaterial[];
  boards: THREE.Mesh[];
  portals: THREE.ShaderMaterial[];
  rings: THREE.ShaderMaterial[];
  text: { frac: number; top: number; bot: number }[];
  pulse: number[];
}

export function buildGates(time: THREE.IUniform): Gates {
  const group = new THREE.Group();
  const arches: THREE.Group[] = [];
  const archMats: ToonMaterial[] = [];
  const boards: THREE.Mesh[] = [];
  const portals: THREE.ShaderMaterial[] = [];
  const rings: THREE.ShaderMaterial[] = [];
  const text: { frac: number; top: number; bot: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const k = GATE_COL[i];
    const gx = CORR_X[i];
    const parts: THREE.BufferGeometry[] = [];
    const shell: THREE.BufferGeometry[] = [];
    const span = 1.62; // half distance between post centres
    for (const sx of [-1, 1]) {
      // plinth + jewel post + snow cap + gem
      const pl = xf(roundBox(0.62, 0.3, 0.66, 2, 0.35), { p: [sx * span, 0.15, 0] });
      parts.push(paint(pl, COL.stoneC, COL.stoneSh)); shell.push(pl);
      const post = xf(roundBox(0.44, POST_H, 0.5, 2, 0.35), { p: [sx * span, 0.3 + POST_H / 2, 0] });
      paintBy(post, (p) => (Math.abs(p.y - (0.3 + POST_H * 0.55)) < 0.07 ? ['#FFFFFF', k.sh, 0.2] : [k.base, k.sh, 0.12]));
      parts.push(post); shell.push(post);
      const gem = xf(new THREE.OctahedronGeometry(0.15, 0), { s: [1, 1.3, 0.6], p: [sx * span, 0.3 + POST_H * 0.55, 0.27] });
      parts.push(paint(gem, '#FFFFFF', k.base, 0.6));
    }
    // arch: half torus between the posts
    const arch = new THREE.TorusGeometry(span, 0.2, 7, 18, Math.PI);
    xf(arch, { p: [0, 0.3 + POST_H, 0] });
    paintBy(arch, (p) => (Math.abs(p.x) < 0.25 && p.y > 0.3 + POST_H + span - 0.3 ? [k.hi, k.base, 0.3] : [k.base, k.sh, 0.12]));
    parts.push(arch); shell.push(arch);
    // keystone gem + studs along the arch
    for (let s = 0; s <= 6; s++) {
      const a = (s / 6) * Math.PI;
      const st = xf(new THREE.SphereGeometry(s === 3 ? 0.17 : 0.08, 7, 5), { p: [Math.cos(a) * span, 0.3 + POST_H + Math.sin(a) * span, 0.19] });
      parts.push(paint(st, '#FFFFFF', k.hi, s === 3 ? 0.7 : 0.4));
    }
    // snow lumps on the post tops and the arch crown
    for (const sx of [-1, 1]) {
      const sn = xf(new THREE.SphereGeometry(0.3, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.05, 0.7, 1.05], p: [sx * span, 0.3 + POST_H + 0.08, 0] });
      parts.push(paint(sn, COL.snow, COL.snowSh)); shell.push(sn);
    }
    const crown = xf(new THREE.SphereGeometry(0.36, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.4, 0.55, 0.9], p: [0, 0.3 + POST_H + span + 0.12, 0] });
    parts.push(paint(crown, COL.snow, COL.snowSh)); shell.push(crown);
    // board hangers: gold clamps from each post to the board's top edge (the board hangs in front of the arch)
    const bTopY = BOARD_Y + (BOARD_H / 2) * Math.cos(BOARD_TILT), bTopZ = BOARD_Z - GATE_Z - (BOARD_H / 2) * Math.sin(BOARD_TILT);
    for (const sx of [-1, 1]) {
      const rod = xf(new THREE.CylinderGeometry(0.06, 0.06, Math.hypot(0.25, bTopZ) + 0.1, 6), { r: [Math.PI / 2, 0, 0], p: [sx * (span - 0.12), bTopY, bTopZ / 2] });
      parts.push(paint(rod, COL.gold, '#B7791F', 0.3));
      const ring = xf(new THREE.TorusGeometry(0.1, 0.04, 5, 10), { p: [sx * (span - 0.12), bTopY, bTopZ] });
      parts.push(paint(ring, COL.gold, '#B7791F', 0.3));
    }
    const tm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.045, hi: 0.72 });
    const ag = new THREE.Group();
    ag.add(tm.group);
    ag.position.set(gx, 0, GATE_Z);
    group.add(ag);
    arches.push(ag);
    archMats.push(tm.mat);

    // portal sheet inside the arch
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

    // floor ring in front of the gate (the queue ring)
    const rgeo = new THREE.PlaneGeometry(3.0, 2.0);
    rgeo.rotateX(-Math.PI / 2);
    const rm = new THREE.ShaderMaterial({
      vertexShader: PORTAL_VS, fragmentShader: RINGF_FS, transparent: true, depthWrite: false,
      uniforms: { uCol: { value: new THREE.Color(k.glow) }, uTime: time, uOn: { value: 0 }, uWarn: { value: 0 } },
    });
    const ring = new THREE.Mesh(rgeo, rm);
    ring.position.set(gx, 0.03, GATE_Z + 0.55);
    ring.renderOrder = 1;
    group.add(ring);
    rings.push(rm);

    // the board: leaning back toward the camera, always drawn on top (it is the readout)
    const bt = boardTexture(i);
    text.push({ frac: bt.textFrac, top: bt.textTop, bot: bt.textBot });
    const bg = new THREE.PlaneGeometry(BOARD_W, BOARD_H);
    const board = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ map: bt.tex, transparent: true, depthTest: false, depthWrite: false }));
    board.rotation.x = -BOARD_TILT;
    board.position.set(gx, BOARD_Y, BOARD_Z);
    board.renderOrder = 30;
    group.add(board);
    boards.push(board);
  }
  return { group, arches, archMats, boards, portals, rings, text, pulse: [0, 0, 0] };
}

// ------------------------------------------------------------------------------------------------
// Snow plugs
export function cubeModel(): InstModel {
  const g = roundBox(1, 1, 1, 3, 0.32);
  paintBy(g, (p) => (p.y > 0.3 ? ['#FFFFFF', '#C9D9F0'] : p.y < -0.3 ? ['#DDE8F7', '#AFC2E2'] : ['#F2F7FF', '#B5C8E6']));
  const h = roundBox(1, 1, 1, 2, 0.32);
  // origin at the bottom face so set() takes the resting (feet) height and squash keeps it on the ground
  g.translate(0, 0.5, 0);
  h.translate(0, 0.5, 0);
  return { geo: g, hull: h, tris: triCount(g), hullTris: triCount(h), width: 1 };
}

export interface PlugCube { x: number; y: number; z: number; s: number; yaw: number; vx: number; vy: number; vz: number; spin: number; alive: boolean; hit: number }

export class Plug {
  readonly cubes: PlugCube[] = [];
  readonly crack1: THREE.Mesh;
  readonly crack2: THREE.Mesh;
  readonly cx: number;
  constructor(public readonly side: number, root: THREE.Group) {
    this.cx = CORR_X[side];
    reseed(side === 0 ? 501 : 902);
    const x0 = side === 0 ? -INNER_HALF : DIV_X + DIV_T / 2;
    const x1 = side === 0 ? -DIV_X - DIV_T / 2 : INNER_HALF;
    const cols = 3, rows = 3;
    const cw = (x1 - x0) / cols;
    const rd = (PLUG_Z0 - PLUG_Z1) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const s = Math.min(cw, rd) * (0.94 + rnd() * 0.08);
        this.cubes.push({ x: x0 + cw * (c + 0.5) + (rnd() - 0.5) * 0.06, y: s / 2, z: PLUG_Z0 - rd * (r + 0.5), s, yaw: (rnd() - 0.5) * 0.25, vx: 0, vy: 0, vz: 0, spin: 0, alive: true, hit: 0 });
      }
    }
    // second layer: chunky stacked cubes (back rows), a smaller cap cube
    for (const [c, r] of [[0, 1], [1, 2], [2, 1], [1, 1], [0, 2], [2, 2]] as const) {
      const s = Math.min(cw, rd) * (0.82 + rnd() * 0.1);
      const below = this.cubes[r * cols + c];
      this.cubes.push({ x: below.x + (rnd() - 0.5) * 0.12, y: below.s + s / 2 - 0.04, z: below.z + (rnd() - 0.5) * 0.1, s, yaw: (rnd() - 0.5) * 0.4, vx: 0, vy: 0, vz: 0, spin: 0, alive: true, hit: 0 });
    }
    // cracks: zig-zag strips on the top and front faces (two stages)
    const mk = (n: number, seedK: number) => {
      reseed(seedK);
      const quads: THREE.BufferGeometry[] = [];
      const pick = this.cubes.filter((_, i) => i % n === 0 || i >= 9);
      for (const cb of pick) {
        const top = cb.y + cb.s / 2 + 0.012, front = cb.z + cb.s / 2 + 0.012;
        // top crack
        let px = cb.x - cb.s * 0.35, pz = cb.z - cb.s * 0.3 + rnd() * 0.2;
        for (let s = 0; s < 4; s++) {
          const nx = px + cb.s * 0.2, nz = pz + (rnd() - 0.5) * cb.s * 0.35;
          quads.push(seg(px, top, pz, nx, top, nz, 0.045, 'top'));
          px = nx; pz = nz;
        }
        // front crack
        let fx = cb.x + (rnd() - 0.5) * cb.s * 0.3, fy = cb.y + cb.s * 0.42;
        for (let s = 0; s < 3; s++) {
          const nx = fx + (rnd() - 0.5) * cb.s * 0.35, ny = fy - cb.s * 0.26;
          quads.push(seg(fx, fy, front, nx, ny, front, 0.045, 'front'));
          fx = nx; fy = ny;
        }
      }
      const g = mergeQuads(quads);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#4E6FB0', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.visible = false;
      m.renderOrder = 3;
      root.add(m);
      return m;
    };
    this.crack1 = mk(2, 7 + side);
    this.crack2 = mk(1, 31 + side);
  }
}

function seg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, face: 'top' | 'front'): THREE.BufferGeometry {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const L = Math.hypot(dx, dy, dz) || 1;
  // perpendicular within the face
  let px: number, py: number, pz: number;
  if (face === 'top') { px = -dz / L; py = 0; pz = dx / L; } else { px = -dy / L; py = dx / L; pz = 0; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    ax - px * w, ay - py * w, az - pz * w, ax + px * w, ay + py * w, az + pz * w,
    bx - px * w, by - py * w, bz - pz * w, bx + px * w, by + py * w, bz + pz * w,
  ], 3));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
}

function mergeQuads(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (const g of list) {
    const base = pos.length / 3;
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), p.getZ(i));
    const ix = g.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
}

/** Both plugs share one instanced cube crowd. */
export class Plugs {
  readonly crowd: Crowd;
  readonly plugs: Plug[];
  constructor(root: THREE.Group) {
    this.crowd = new Crowd(cubeModel(), 40, { outlineColor: COL.navy, outlineWidth: 0.035, bob: { freq: 0, amp: 0, tilt: 0 }, shadow: false, dirK: 0.05 });
    this.plugs = [new Plug(0, root), new Plug(2, root)];
    root.add(this.crowd.group);
  }
  update(dt: number, time: number): void {
    let n = 0;
    for (const p of this.plugs) {
      for (const c of p.cubes) {
        if (!c.alive) continue;
        if (c.vx || c.vy || c.vz) {
          c.vy -= 22 * dt;
          c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
          c.yaw += c.spin * dt;
          c.s *= Math.pow(0.35, dt);
          if (c.y < c.s / 2) { c.y = c.s / 2; c.vy *= -0.3; c.vx *= 0.6; c.vz *= 0.6; }
          if (c.s < 0.12) { c.alive = false; continue; }
        }
        c.hit = Math.max(0, c.hit - dt * 4);
        const wob = c.hit > 0 ? Math.sin(time * 60) * 0.04 * c.hit : 0;
        this.crowd.set(n++, c.x + wob, c.y - c.s / 2, c.z, c.s, 0, c.yaw, c.hit > 0 ? -0.6 * c.hit : 0, 1 - 0.08 * c.hit);
      }
    }
    this.crowd.commit(n);
  }
}
