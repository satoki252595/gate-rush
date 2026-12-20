// Gates (GDD 13.1): the plain multiplier gate row (two chunky snow-capped posts, a beam with a snow lump, a
// navy numeral plate facing the camera, a floor glow), the jackpot gate (gold arch under snow, gold plate,
// coin pips), the stage-3 split variant (good half plate + purple-black spiked divide board) and the stage-4
// rail. The 4 row gates are INSTANCED: frames 2 draws, plate slabs 2, numerals 1, glows 1, div boards 2.
// Numeral plates are drawn on top of the scene (depthTest off): they are readouts and must never be eaten by
// soldiers streaming through the opening.
import * as THREE from 'three';
import { PAL } from '../palette';
import { hull, merge, paint, paintBy, roundBox, triCount, xf } from '../geom';
import { toonMesh, type ToonMaterial } from '../materials';
import { Crowd } from '../crowd';
import type { InstModel } from './soldier';
import { PlateAtlas, type PlateStyle, type UVRect } from '../textures';
import { keep } from '../dispose';

/** Plates lean back so they face the camera (camera sits ~60-66 deg above the gate row). */
export const PLATE_TILT = -0.62;
const PLATE_Y = 1.8;
const PLATE_LAYER = 20; // renderOrder for plates (drawn after the scene, no depth test)

const GLOW_VS = /* glsl */ `
attribute vec3 aCol; attribute float aAlpha; attribute float aShape;
varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vS;
void main(){ vUv = uv * 2.0 - 1.0; vCol = aCol; vA = aAlpha; vS = aShape; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GLOW_FS = /* glsl */ `
uniform float uTime;
varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vS;
void main(){
  if (vS > 0.5) {
    // threshold mat (gate doorway): rounded slab in the lane colour, bright rim, chevrons pointing up-field
    vec2 q = abs(vUv) - vec2(0.82, 0.78);
    float sd = length(max(q, 0.0)) - 0.16 + min(max(q.x, q.y), 0.0);
    float body = 1.0 - smoothstep(-0.02, 0.03, sd);
    float rim = body * smoothstep(-0.2, -0.06, sd);
    float chev = step(0.55, fract(vUv.y * 1.6 - abs(vUv.x) * 0.9 - uTime * 0.8)) * (1.0 - smoothstep(0.55, 0.78, abs(vUv.x)));
    float a = vA * body * (0.55 + 0.3 * rim + 0.25 * chev);
    if (a < 0.004) discard;
    gl_FragColor = vec4(mix(vCol, vec3(1.0), 0.35 * chev + 0.25 * rim), min(a, 0.9));
    return;
  }
  float r = length(vUv * vec2(1.0, 1.1));
  float a = vA * (1.0 - smoothstep(0.1, 1.0, r));
  a *= 0.85 + 0.15 * sin(uTime * 6.0 - r * 8.0);
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol, a);
}`;

/** n soft floor glows in one draw; call set() then commit(). */
export class GlowQuads {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly colA: THREE.BufferAttribute;
  private readonly alA: THREE.BufferAttribute;
  private readonly shA: THREE.BufferAttribute;
  private readonly c = new THREE.Color();
  constructor(n: number, time: THREE.IUniform) {
    const g = new THREE.BufferGeometry();
    const uv: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      uv.push(0, 1, 1, 1, 0, 0, 1, 0);
      const a = i * 4;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.colA = new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.alA = new THREE.BufferAttribute(new Float32Array(n * 4), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aCol', this.colA);
    g.setAttribute('aAlpha', this.alA);
    this.shA = new THREE.BufferAttribute(new Float32Array(n * 4), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aShape', this.shA);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: GLOW_VS, fragmentShader: GLOW_FS, transparent: true, depthWrite: false, uniforms: { uTime: time },
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }
  set(i: number, x: number, z: number, w: number, d: number, color: string, alpha: number, shape = 0): void {
    const p = this.pos, y = 0.02;
    p.setXYZ(i * 4, x - w / 2, y, z - d / 2); p.setXYZ(i * 4 + 1, x + w / 2, y, z - d / 2);
    p.setXYZ(i * 4 + 2, x - w / 2, y, z + d / 2); p.setXYZ(i * 4 + 3, x + w / 2, y, z + d / 2);
    this.c.set(color);
    for (let k = 0; k < 4; k++) { this.colA.setXYZ(i * 4 + k, this.c.r, this.c.g, this.c.b); this.alA.setX(i * 4 + k, alpha); this.shA.setX(i * 4 + k, shape); }
  }
  commit(): void { this.pos.needsUpdate = true; this.colA.needsUpdate = true; this.alA.needsUpdate = true; this.shA.needsUpdate = true; }
}

/** n textured quads from the plate atlas in one draw, transformed on the CPU (cheap: 4 verts each). */
export class PlateQuads {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly uv: THREE.BufferAttribute;
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  constructor(n: number, atlas: PlateAtlas, onTop: boolean) {
    const g = new THREE.BufferGeometry();
    const idx: number[] = [];
    for (let i = 0; i < n; i++) { const a = i * 4; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.uv = new THREE.BufferAttribute(new Float32Array(n * 8), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('uv', this.uv);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: atlas.texture, transparent: true, depthTest: !onTop, depthWrite: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = PLATE_LAYER + 2;
  }
  /** quad i: centre, size, tilt about X, uniform scale, uv rect; w = 0 hides it */
  set(i: number, x: number, y: number, z: number, w: number, h: number, tilt: number, s: number, r: UVRect): void {
    this.q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), tilt);
    this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(s, s, s));
    const c: [number, number][] = [[-w / 2, h / 2], [w / 2, h / 2], [-w / 2, -h / 2], [w / 2, -h / 2]];
    for (let k = 0; k < 4; k++) {
      this.v.set(c[k][0], c[k][1], 0.08).applyMatrix4(this.m);
      this.pos.setXYZ(i * 4 + k, this.v.x, this.v.y, this.v.z);
    }
    this.uv.setXY(i * 4, r.u0, r.v1); this.uv.setXY(i * 4 + 1, r.u1, r.v1);
    this.uv.setXY(i * 4 + 2, r.u0, r.v0); this.uv.setXY(i * 4 + 3, r.u1, r.v0);
  }
  commit(): void { this.pos.needsUpdate = true; this.uv.needsUpdate = true; }
}

function model(parts: THREE.BufferGeometry[], shell: THREE.BufferGeometry[], width: number): InstModel {
  const geo = merge(parts);
  const hl = hull(shell);
  return { geo, hull: hl, tris: triCount(geo), hullTris: triCount(hl), width };
}

function frameModel(hw: number, frame: string, split: boolean): InstModel {
  // stone-tinted so the arch stands out from the white snow floor (outline + snow caps carry the "snowy" read)
  const frameC = new THREE.Color(frame).lerp(new THREE.Color('#8FA6D4'), 0.5).getStyle();
  frame = frameC;
  const frameSh = '#6F85B5';
  const px = hw + 0.2;
  const parts: THREE.BufferGeometry[] = [];
  // C8: a real arch the soldiers run through: chunky snow-capped posts on stone feet, a thick semicircular
  // arch carrying the numeral plate (drawn on top), a lintel peeking under the plate and a snow crown.
  for (const s of [-1, 1]) {
    const foot = paint(roundBox(0.78, 0.2, 0.7, 2, 0.45), PAL.stoneA, PAL.stoneSh);
    xf(foot, { p: [s * px, 0.1, 0] });
    parts.push(foot);
    const post = xf(new THREE.CylinderGeometry(0.3, 0.36, 1.9, 9, 1), { p: [s * px, 1.05, 0] });
    parts.push(paint(post, frame, frameSh));
    const cap = xf(new THREE.SphereGeometry(0.46, 10, 6), { s: [1, 0.62, 1], p: [s * px, 2.05, 0] });
    parts.push(paint(cap, PAL.white, '#C7D6EF'));
  }
  if (split) {
    const mid = xf(new THREE.CylinderGeometry(0.12, 0.14, 1.3, 7, 1), { p: [0, 0.65, 0] });
    parts.push(paint(mid, PAL.trap, '#1E0D2E'));
  }
  const arch = xf(new THREE.TorusGeometry(px, 0.24, 7, 20, Math.PI), { s: [1, 0.42, 1], p: [0, 1.85, 0] });
  parts.push(paint(arch, frame, frameSh));
  const lintel = paint(roundBox(2 * px, 0.34, 0.5, 2, 0.4), frame, frameSh);
  xf(lintel, { p: [0, 1.3, 0] });
  parts.push(lintel);
  for (let i = 0; i < 6; i++) {
    const a = 0.3 + (i / 5) * (Math.PI - 0.6);
    const lump = xf(new THREE.SphereGeometry(0.27 + (i % 2) * 0.05, 8, 5), { s: [1.15, 0.72, 1], p: [Math.cos(a) * px, 1.85 + Math.sin(a) * px * 0.42 + 0.13, 0] });
    parts.push(paint(lump, PAL.white, '#C7D6EF'));
  }
  return model(parts, parts, 2 * px);
}

function slabModel(w: number, h: number, base: string, shade: string, em = 0): InstModel {
  const slab = paint(roundBox(w + 0.08, h + 0.08, 0.14, 2, 0.45), base, shade, em);
  xf(slab, { r: [PLATE_TILT, 0, 0] });
  return model([slab], [slab], w);
}

function divBoardModel(w: number, h: number): InstModel {
  const board = paint(roundBox(w, h, 0.12, 2, 0.4), PAL.trap, '#1E0D2E');
  const parts: THREE.BufferGeometry[] = [board];
  for (let i = 0; i < 4; i++) {
    const c = xf(new THREE.ConeGeometry(0.09, 0.26, 5, 1), { p: [(-0.36 + i * 0.24) * w, h / 2 + 0.11, 0] });
    parts.push(paint(c, '#2A1240', '#140820'));
  }
  for (const p of parts) xf(p, { r: [PLATE_TILT, 0, 0] });
  return model(parts, parts, w);
}

export interface GateRowOpts {
  hw: number;            // opening half-width (plain 1.3, moving 0.7)
  split: number[] | null; // per lane: +1 good half right, -1 good half left (stage 3)
  frame: string;
  plateW?: number;
  plateH?: number;
  /** stage 4: plates stay at the lane centre (on the rail sign) so swinging gates never overlap plates */
  fixedPlates?: boolean;
}

export interface GateDraw { x: number; cx: number; z: number; fed: boolean; hot: boolean; dim: boolean }

export class GateRow {
  readonly group = new THREE.Group();
  private readonly frames: Crowd;
  private readonly slabs: Crowd;
  private readonly boards: Crowd | null;
  private readonly quads: PlateQuads;
  private readonly glows: GlowQuads;
  private readonly atlas: PlateAtlas;
  private readonly o: GateRowOpts;
  private readonly pw: number;
  private readonly ph: number;
  private readonly labels: { label: string; style: PlateStyle; uv: UVRect }[] = [];
  private readonly punchT = [0, 0, 0, 0];

  constructor(atlas: PlateAtlas, time: THREE.IUniform, o: GateRowOpts) {
    this.atlas = atlas;
    this.o = o;
    const isSplit = !!o.split;
    this.pw = o.plateW ?? (o.fixedPlates ? 2.1 : 2.7);
    this.ph = o.plateH ?? (o.fixedPlates ? 0.84 : 1.08);
    const noBob = { freq: 0, amp: 0, tilt: 0 };
    this.frames = new Crowd(frameModel(o.hw, o.frame, isSplit), 4, { outlineColor: PAL.navy, bob: noBob, shadow: { alpha: 0.25, radius: 0.5 } });
    const sw = isSplit ? this.pw * 0.6 : this.pw;
    this.slabs = new Crowd(slabModel(sw, this.ph, PAL.navy, '#0A1430'), 4, { outlineColor: PAL.navy, outlineWidth: 0.04, bob: noBob, shadow: false });
    for (const m of [this.slabs.mat, this.slabs.omat]) { m.depthTest = false; m.depthWrite = true; }
    this.slabs.group.children.forEach((c, k) => { c.renderOrder = PLATE_LAYER + (k === 0 ? 1 : 0); });
    // the slab crowd adds body then outline: draw the outline first
    this.slabs.group.children[0].renderOrder = PLATE_LAYER + 1;
    this.slabs.group.children[1].renderOrder = PLATE_LAYER;
    this.boards = isSplit ? new Crowd(divBoardModel(this.pw * 0.46, this.ph * 0.84), 4, { outlineColor: '#140820', outlineWidth: 0.05, bob: noBob, shadow: false, tint: '#FF3B3B' }) : null;
    this.quads = new PlateQuads(8, atlas, true);
    this.glows = new GlowQuads(4, time);
    this.group.add(this.glows.mesh, this.frames.group, this.slabs.group, this.quads.mesh);
    if (this.boards) this.group.add(this.boards.group);
    for (let i = 0; i < 4; i++) this.labels.push({ label: '', style: 'plain', uv: atlas.get('×1', 'plain') });
  }

  setLabel(i: number, label: string, style: PlateStyle): void {
    const L = this.labels[i];
    if (L.label === label && L.style === style) return;
    L.label = label; L.style = style; L.uv = this.atlas.get(label, style);
  }

  punch(i: number): void { this.punchT[i] = 0.09; }
  private readonly divT = [0, 0, 0, 0];
  /** stage 3: the ÷2 board flashes red */
  flashDiv(i: number, strong: boolean): void { this.divT[i] = strong ? 0.6 : 0.25; }

  /** frame material tints for dimming (shared by all four; per-gate dimming uses the instance tint) */
  get materials(): ToonMaterial[] { return [this.frames.mat]; }

  update(dt: number, g: GateDraw[]): void {
    const px = this.o.hw + 0.2;
    for (let i = 0; i < 4; i++) {
      const d = g[i];
      this.punchT[i] = Math.max(0, this.punchT[i] - dt);
      const k = this.punchT[i] > 0 ? 1 + 0.14 * Math.sin((this.punchT[i] / 0.09) * Math.PI) : 1;
      const split = this.o.split?.[i] ?? 0;
      const tint = d.dim ? -2.6 : 0;
      this.frames.set(i, d.x, 0, d.z, 1, 0, 0, tint);
      const plateX = (this.o.fixedPlates ? d.cx : d.x) + (split ? split * px * 0.4 : 0);
      const sw = split ? this.pw * 0.6 : this.pw;
      const py = this.o.fixedPlates ? 0.6 : PLATE_Y, pz = d.z + (this.o.fixedPlates ? 1.0 : 0.12);
      this.slabs.set(i, plateX, py, pz, k, 0, 0, tint);
      this.quads.set(i, plateX, py, pz, sw, this.ph, PLATE_TILT, k, this.labels[i].uv);
      if (this.boards) {
        const bx = d.x - split * px * 0.5;
        this.divT[i] = Math.max(0, this.divT[i] - dt);
        const fk = this.divT[i] > 0 ? 1 + 0.15 * Math.sin(this.divT[i] * 40) : 1;
        this.boards.set(i, bx, PLATE_Y - 0.06, d.z + 0.12, fk, 0, 0, this.divT[i] > 0 ? Math.min(0.9, this.divT[i] * 3) : tint);
        this.quads.set(4 + i, bx, PLATE_Y - 0.06, d.z + 0.12, this.pw * 0.44, this.ph * 0.78, PLATE_TILT, fk, this.atlas.get('÷2', 'div'));
      } else {
        this.quads.set(4 + i, 0, -50, 0, 0, 0, 0, 0, this.labels[i].uv);
      }
      this.glows.set(i, d.x, d.z + 0.05, 2 * this.o.hw + 0.3, 1.5, d.hot || d.fed ? PAL.hot0 : '#4F94FF', d.dim ? 0 : d.fed ? 0.85 : 0.55, 1);
    }
    this.frames.commit(4);
    this.slabs.commit(4);
    this.boards?.commit(4);
    this.quads.commit();
    this.glows.commit();
  }
}

// ---------------------------------------------------------------------------------------------------
export class JackpotGate {
  readonly group = new THREE.Group();
  private readonly plateHolder = new THREE.Group();
  private readonly quad: PlateQuads;
  private readonly coins: THREE.InstancedMesh;
  private readonly glow: GlowQuads;
  private readonly mats: ToonMaterial[] = [];
  private readonly ch0: number;
  private readonly atlas: PlateAtlas;
  private readonly xMark: THREE.Mesh;
  private uv: UVRect;
  private M = 0;
  private lastCh = -1;
  private punchT = 0;
  private flashT = 0;
  punchK = 1;

  constructor(atlas: PlateAtlas, time: THREE.IUniform, M: number, ch0: number) {
    this.atlas = atlas;
    this.ch0 = ch0;
    const parts: THREE.BufferGeometry[] = [];
    const px = 1.42;
    for (const s of [-1, 1]) {
      const post = xf(new THREE.CylinderGeometry(0.21, 0.26, 1.0, 9, 1), { p: [s * px, 0.5, 0] });
      parts.push(paint(post, PAL.gold, PAL.goldSh, 0.25));
      const foot = xf(new THREE.CylinderGeometry(0.31, 0.33, 0.16, 9, 1), { p: [s * px, 0.08, 0] });
      parts.push(paint(foot, '#F0B22E', PAL.goldSh, 0.2));
    }
    const arch = xf(new THREE.TorusGeometry(px, 0.21, 7, 20, Math.PI), { s: [1, 0.66, 1], p: [0, 0.98, 0] });
    parts.push(paint(arch, PAL.gold, PAL.goldSh, 0.3));
    for (let i = 0; i < 7; i++) {
      const a = 0.32 + (i / 6) * (Math.PI - 0.64);
      const sx = Math.cos(a) * px, sy = 0.98 + Math.sin(a) * px * 0.66 + 0.17;
      const b = xf(new THREE.SphereGeometry(0.25 + (i % 2) * 0.06, 8, 5), { s: [1.15, 0.72, 1], p: [sx, sy, 0] });
      parts.push(paint(b, PAL.white, '#C7D6EF'));
    }
    const tm = toonMesh(merge(parts), hull(parts), { outlineColor: PAL.navy, outlineWidth: 0.06 });
    this.mats.push(tm.mat);
    this.group.add(tm.group);

    // gold plate inside the arch (on top of the scene like the row plates)
    const pw = 2.85, ph = 1.14;
    const slab = paint(roundBox(pw + 0.1, ph + 0.1, 0.14, 2, 0.45), '#E99A10', '#A8650A', 0.2);
    const sm = toonMesh(slab, hull([slab]), { outlineColor: PAL.navy, outlineWidth: 0.05 });
    this.mats.push(sm.mat);
    for (const [mesh, order] of [[sm.mesh, PLATE_LAYER + 1], [sm.outline, PLATE_LAYER]] as const) {
      if (!mesh) continue;
      mesh.renderOrder = order;
      const mm = mesh.material as THREE.Material;
      mm.depthTest = false; mm.depthWrite = true;
    }
    this.plateHolder.add(sm.group);
    this.plateHolder.position.set(0, 1.34, 0.16);
    this.plateHolder.rotation.x = PLATE_TILT;
    this.group.add(this.plateHolder);
    this.quad = new PlateQuads(1, atlas, true);
    this.group.add(this.quad.mesh);
    this.uv = atlas.get('×' + M, 'gold');
    this.setM(M);

    // charge pips = gold coins in a row above the arch, facing the camera
    const coinMat = new THREE.MeshBasicMaterial({ map: coinTexture(), transparent: true, depthTest: false, depthWrite: false });
    const cg = new THREE.PlaneGeometry(0.46, 0.46);
    const n = Math.max(1, ch0);
    this.coins = new THREE.InstancedMesh(cg, coinMat, n);
    this.coins.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.coins.renderOrder = PLATE_LAYER + 3;
    this.coins.frustumCulled = false;
    this.group.add(this.coins);

    this.glow = new GlowQuads(1, time);
    this.group.add(this.glow.mesh);
    this.xMark = xMarker(1.3);
    this.xMark.position.set(0, 1.4, 0.3);
    this.group.add(this.xMark);
  }

  private setM(M: number) {
    if (M === this.M) return;
    this.M = M;
    this.uv = this.atlas.get('×' + M, 'gold');
  }

  /** a charge was swallowed: plate punch + white-gold flash */
  hit(): void { this.punchT = 0.16; this.flashT = 0.25; }

  private layoutCoins(ch: number) {
    const n = this.ch0;
    const maxRow = 10;
    const per = Math.min(n, maxRow);
    const sp = n > maxRow ? 0.3 : 0.48;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(PLATE_TILT, 0, 0));
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / per), k = i % per;
      const x = (k - (per - 1) / 2) * sp;
      m.compose(new THREE.Vector3(x, 2.62 + row * 0.34, -0.05), q, new THREE.Vector3(1, 1, 1));
      this.coins.setMatrixAt(i, m);
      c.set(i < ch ? '#FFFFFF' : '#5E6F98');
      this.coins.setColorAt(i, c);
    }
    this.coins.count = n;
    this.coins.instanceMatrix.needsUpdate = true;
    if (this.coins.instanceColor) this.coins.instanceColor.needsUpdate = true;
  }

  update(dt: number, o: { x: number; M: number; ch: number; overrun: boolean; open: boolean; cleared: boolean }): void {
    this.group.position.x = o.x;
    this.setM(o.M);
    if (o.ch !== this.lastCh) { this.lastCh = o.ch; this.layoutCoins(o.ch); }
    this.punchT = Math.max(0, this.punchT - dt);
    this.flashT = Math.max(0, this.flashT - dt);
    this.punchK = this.punchT > 0 ? 1 + 0.22 * Math.sin((this.punchT / 0.16) * Math.PI) : 1;
    this.plateHolder.scale.setScalar(this.punchK);
    this.quad.set(0, 0, 1.34, 0.16, 2.85, 1.14, PLATE_TILT, this.punchK, this.uv);
    this.quad.commit();
    const sold = o.ch <= 0;
    const dim = o.overrun || sold || o.cleared;
    this.glow.set(0, 0, -0.05, 3.3, 2.2, PAL.gold, dim ? 0 : o.open ? 0.5 + this.flashT * 1.5 : 0.25);
    this.glow.commit();
    for (const m of this.mats) {
      const t = m.uniforms.uMatTint.value as THREE.Vector4;
      if (this.flashT > 0) t.set(1, 0.97, 0.8, Math.min(0.7, this.flashT * 3));
      else t.set(0.72, 0.76, 0.86, dim ? 0.5 : 0);
    }
    this.xMark.visible = o.overrun && !sold && !o.cleared;
  }
}

/** red X billboard for overrun walls / jackpots (drawn on top) */
let xTex: THREE.CanvasTexture | null = null;
export function xMarker(size: number): THREE.Mesh {
  if (!xTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d')!;
    x.lineCap = 'round';
    for (const [w, col] of [[34, PAL.navy], [26, '#FFFFFF'], [16, PAL.danger]] as const) {
      x.strokeStyle = col; x.lineWidth = w;
      x.beginPath(); x.moveTo(26, 26); x.lineTo(102, 102); x.moveTo(102, 26); x.lineTo(26, 102); x.stroke();
    }
    xTex = keep(new THREE.CanvasTexture(c));
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: xTex, transparent: true, depthTest: false, depthWrite: false }));
  m.rotation.x = PLATE_TILT;
  m.renderOrder = PLATE_LAYER + 4;
  m.visible = false;
  return m;
}

let coinTex: THREE.CanvasTexture | null = null;
function coinTexture(): THREE.CanvasTexture {
  if (coinTex) return coinTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = PAL.navy;
  x.beginPath(); x.arc(32, 32, 31, 0, Math.PI * 2); x.fill();
  const g = x.createRadialGradient(26, 24, 4, 32, 32, 28);
  g.addColorStop(0, '#FFF6C8'); g.addColorStop(0.5, '#FFD84A'); g.addColorStop(1, '#E8A21C');
  x.fillStyle = g;
  x.beginPath(); x.arc(32, 32, 26, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#C98A1C'; x.lineWidth = 3;
  x.beginPath(); x.arc(32, 32, 19, 0, Math.PI * 2); x.stroke();
  x.fillStyle = '#FFF1B0';
  x.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 6 : 13, a = -Math.PI / 2 + (i * Math.PI) / 5;
    x.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
  }
  x.closePath(); x.fill();
  coinTex = keep(new THREE.CanvasTexture(c));
  coinTex.anisotropy = 4;
  return coinTex;
}

/** Stage 4 rails under the moving gates (static, lane centres xs, display z), one merged mesh. */
export function buildRail(amp: number, hw: number, xs: number[], z: number): THREE.Group {
  const L = 2 * (amp + hw + 0.35);
  const parts: THREE.BufferGeometry[] = [];
  for (const cx of xs) {
    const bar = xf(new THREE.CylinderGeometry(0.09, 0.09, L, 8, 1), { r: [0, 0, Math.PI / 2], p: [cx, 0.1, z] });
    parts.push(paint(bar, PAL.rail, '#5E6F96'));
    for (const s of [-1, 1]) {
      const b = paint(roundBox(0.34, 0.3, 0.42, 2, 0.4), PAL.rail, '#5E6F96');
      xf(b, { p: [cx + (s * L) / 2, 0.15, z] });
      parts.push(b);
    }
  }
  return toonMesh(merge(parts), hull(parts), { outlineColor: PAL.navy, outlineWidth: 0.045 }).group;
}

/** shared floor glow helper for walls etc. */
export function glowQuad(w: number, d: number, color: string, alpha: number, time: THREE.IUniform): THREE.Mesh {
  const gq = new GlowQuads(1, time);
  gq.set(0, 0, 0, w, d, color, alpha);
  gq.commit();
  return gq.mesh;
}
