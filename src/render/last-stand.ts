// R2 M3 presentation on the floor: the LAST STAND line and the tempo announcement arrows.
//
// LastStandLine: one dashed rope decal per lane at sim z = p.ls.line (one draw call, four quads, one tiny merged mesh
// of curb posts). It is a FLOOR decal (no depth write, polygon offset) so the wall, plates and soldiers always draw over
// it and it can never cover a plate or a pill. Per lane state, driven by the RenderView:
//   idle      ice-white dashes with a navy rim (reads on every stage's snow)
//   last stand (front inside the line)  red dashes, pulsing red glow band
//   rallied   gold dashes + glow
//   broken    (S4/S5 entry cost paid) cracked, shortened, dim dashes; re-forms when the sim clears `inLs`
// Posts only stand in the 0.1 u gaps between the lane plates (x = -6, -3, 0, 3, 6), so they cannot reach a plate.
//
// TempoMarks: while a rush is announced (3 s) big red down-chevrons slide toward the fort on the floor in front of
// the lane that is about to rush.
import * as THREE from 'three';
import { ZK } from './camera';
import { ARENA, laneCentre } from './palette';
import { tempoClass } from '../game/events';
import type { RenderView } from '../game/types';

const dz = (simZ: number) => -ZK * simZ;

const VS = /* glsl */ `
attribute float aLane;
varying vec2 vUv; varying float vLane;
void main() { vUv = uv; vLane = aLane; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FS = /* glsl */ `
uniform float uTime;
uniform vec4 uSt[4];   // x: 0 idle, 1 last stand, 2 rallied; y: broken 0..1; z: reduced motion (1 = no pulse)
varying vec2 vUv; varying float vLane;
float h1(float n) { return fract(sin(n * 127.1 + vLane * 31.7) * 43758.5453); }
void main() {
  vec4 st = uSt[int(vLane + 0.5)];
  float x = vUv.x * 2.9;
  float period = 0.58;
  float di = floor(x / period);
  float fx = fract(x / period);
  float brk = st.y;
  float drop = step(h1(di), brk * 0.5);
  float shrink = mix(1.0, 0.45 + 0.4 * h1(di + 9.0), brk);
  float yj = (h1(di + 4.0) - 0.5) * 0.3 * brk;
  float cx = abs(fx - 0.5) / (0.36 * shrink);
  float cy = abs(vUv.y - 0.5 - yj) / 0.24;
  float d = max(cx, cy);
  float inside = (1.0 - step(1.0, d)) * (1.0 - drop);
  float rim = step(0.62, d);
  float pulse = st.z > 0.5 ? 0.6 : 0.5 + 0.5 * sin(uTime * 9.0);
  vec3 fill = vec3(0.36, 0.68, 1.0);
  vec3 gc = vec3(1.0, 0.2, 0.15);
  float glow = 0.0;
  if (st.x > 1.5) { fill = mix(vec3(1.0, 0.78, 0.2), vec3(1.0, 0.96, 0.7), pulse * 0.6); gc = vec3(1.0, 0.8, 0.25); glow = 0.55 + 0.25 * pulse; }
  else if (st.x > 0.5) { fill = mix(vec3(1.0, 0.16, 0.14), vec3(1.0, 0.5, 0.42), pulse * 0.7); glow = 0.3 + 0.4 * pulse; }
  fill = mix(fill, vec3(0.5, 0.44, 0.42), brk);
  glow *= 1.0 - 0.6 * brk;
  vec3 col = mix(fill, vec3(0.08, 0.14, 0.29), rim);
  float g = exp(-pow((vUv.y - 0.5) * 3.4, 2.0)) * glow * (0.55 + 0.45 * smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x));
  vec3 oc = mix(gc, col, inside);
  float oa = max(inside, g * 0.75);
  if (oa < 0.01) discard;
  gl_FragColor = vec4(oc, oa);
}`;

type Tri = { p: number[]; c: number[] };

function post(t: Tri, x: number, z: number, h: number): void {
  // crossed pole (two quads), red lower half / white upper half, navy diamond tip
  const w = 0.045, red = [0.9, 0.21, 0.17], white = [0.97, 0.98, 1], navy = [0.08, 0.14, 0.29];
  const quad = (a: number[], b: number[], c: number[], d: number[], col: number[]) => {
    for (const v of [a, b, c, a, c, d]) { t.p.push(v[0], v[1], v[2]); t.c.push(col[0], col[1], col[2]); }
  };
  for (const [ax, az] of [[w, 0], [0, w]]) {
    quad([x - ax, 0, z - az], [x + ax, 0, z + az], [x + ax, h * 0.5, z + az], [x - ax, h * 0.5, z - az], red);
    quad([x - ax, h * 0.5, z - az], [x + ax, h * 0.5, z + az], [x + ax, h, z + az], [x - ax, h, z - az], white);
  }
  const r = 0.085, top = h + 0.14;
  const ring = [[x - r, h, z], [x, h, z + r], [x + r, h, z], [x, h, z - r]];
  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i + 1) % 4];
    for (const v of [a, b, [x, top, z], b, a, [x, h - 0.1, z]]) { t.p.push(v[0], v[1], v[2]); t.c.push(navy[0], navy[1], navy[2]); }
  }
}

export class LastStandLine {
  readonly group = new THREE.Group();
  private readonly u = {
    uTime: { value: 0 },
    uSt: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
  };
  private readonly brk = [0, 0, 0, 0];
  private readonly reduced: boolean;

  constructor(readonly line: number, reduced: boolean) {
    this.reduced = reduced;
    const depth = 1.6; // sim units across the decal (the rope itself is ~0.4 of it)
    const pos: number[] = [], uv: number[] = [], lane: number[] = [], idx: number[] = [];
    for (let i = 0; i < 4; i++) {
      const x0 = laneCentre(i) - 1.45, x1 = laneCentre(i) + 1.45;
      const zn = dz(line - depth / 2), zf = dz(line + depth / 2), y = 0.03;
      const b = pos.length / 3;
      pos.push(x0, y, zn, x1, y, zn, x1, y, zf, x0, y, zf);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      lane.push(i, i, i, i);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aLane', new THREE.Float32BufferAttribute(lane, 1));
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, uniforms: this.u, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    this.group.add(mesh);
    // curb posts in the lane gaps
    const t: Tri = { p: [], c: [] };
    for (const x of [-6, -3, 0, 3, 6]) post(t, x, dz(line), 0.5);
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.Float32BufferAttribute(t.p, 3));
    pg.setAttribute('color', new THREE.Float32BufferAttribute(t.c, 3));
    const pm = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false }));
    pm.frustumCulled = false;
    this.group.add(pm);
  }

  /** state per lane from the view; no allocation */
  update(dt: number, v: RenderView, time: number): void {
    this.u.uTime.value = time;
    for (let i = 0; i < 4; i++) {
      const l = v.lanes[i];
      const target = l.broken ? 1 : 0;
      const b = this.brk[i];
      this.brk[i] = b < target ? Math.min(target, b + dt * 6) : Math.max(target, b - dt * 3);
      const st = l.cleared ? 0 : l.rallied ? 2 : l.ls ? 1 : 0;
      this.u.uSt.value[i].set(st, this.brk[i], this.reduced ? 1 : 0, 0);
    }
  }

  /** debug / tests: the 4 lane states as drawn (state, broken) */
  debug(): number[][] { return this.u.uSt.value.map((q) => [q.x, +q.y.toFixed(2)]); }
}

// ---------------------------------------------------------------------------------------------------------------
const AVS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const AFS = /* glsl */ `
uniform float uTime; uniform float uA; uniform float uBlink;
varying vec2 vUv;
void main() {
  float x = (vUv.x - 0.5) * 2.0;           // -1..1 across the lane
  float q = vUv.y - 0.55 * abs(x);          // chevron apex points toward v = 0 (the fort)
  float per = 0.36;
  float f = fract((q + uTime * 0.55) / per);
  float outer = step(f, 0.5), inner = step(0.1, f) * step(f, 0.4);
  float edge = (1.0 - smoothstep(0.78, 0.98, abs(x))) * smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
  vec3 col = mix(vec3(1.0), vec3(1.0, 0.18, 0.14), inner);
  float a = outer * edge * uA * (0.6 + 0.4 * uBlink);
  if (a < 0.02) discard;
  gl_FragColor = vec4(col, a);
}`;

/** floor arrows in front of a lane that is about to rush (announcement window) */
export class TempoMarks {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly mats: THREE.ShaderMaterial[] = [];
  private readonly amp = [0, 0, 0, 0];
  private readonly reduced: boolean;
  /** lanes whose arrows are drawn this frame (debug) */
  shown = 0;

  constructor(reduced: boolean) {
    this.reduced = reduced;
    const g = new THREE.PlaneGeometry(2.7, 3.6 * ZK).rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.ShaderMaterial({
        vertexShader: AVS, fragmentShader: AFS, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        uniforms: { uTime: { value: 0 }, uA: { value: 0 }, uBlink: { value: 1 } },
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(laneCentre(i), 0.04, 0);
      mesh.renderOrder = 2;
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.mats.push(m);
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  update(dt: number, v: RenderView, drawnF: number[], time: number): void {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const l = v.lanes[i];
      const announced = v.tmNext > 0 && !l.cleared && tempoClass(l.tmShow) === 1 && tempoClass(l.tm) !== 1;
      // the decal sits just in front of the front rank; when the front is that close to the gate row the lane clock,
      // the pill and the pop carry the cue instead (never over the gate plates)
      const zc = Math.min(drawnF[i] - 2.3, ARENA.RIM - 2.6);
      const room = zc > ARENA.GATE_Z + 3.4;
      const target = announced && room ? 1 : 0;
      this.amp[i] += (target - this.amp[i]) * Math.min(1, dt * 10);
      const m = this.meshes[i];
      m.visible = this.amp[i] > 0.02;
      if (!m.visible) continue;
      n++;
      m.position.z = dz(zc);
      const mt = this.mats[i].uniforms;
      mt.uTime.value = this.reduced ? 0 : time;
      mt.uA.value = this.amp[i];
      mt.uBlink.value = this.reduced ? 1 : 0.5 + 0.5 * Math.sin(time * 12);
    }
    this.shown = n;
  }
}
