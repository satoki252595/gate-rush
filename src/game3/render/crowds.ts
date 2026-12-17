// v3 crowds (DIRECTION 2.7): exact counts live in the sim; the picture draws
//   hero   = R2.2 soldier (faces, outline hull), instanced      (red front ranks, brutes, flung reds; blue stream,
//            gate fans, crest waves, front ranks, wall runners, door runners)
//   mid    = low-poly soldier, no hull                          (blue mass before the flood)
//   impostor = camera-facing sprites baked at start-up from the hero soldier at the real camera pitch
//   density = one shader quad under the red carpet (no floor ever shows through the horde)
// The red block is drawn from R: slots are removed from the FRONT edge as R falls. The front breathes, creeps
// forward under pressure and is knocked back by the flood. All z values come from the LIVE layout bindings.
import * as THREE from 'three';
import { Crowd } from '../../render/crowd';
import { buildSoldier, buildBanner, type InstModel } from '../../render/models/soldier';
import { merge, onSphere, paint, triCount, xf, hull } from '../../render/geom';
import { shared, toonMesh } from '../../render/materials';
import { PAL } from '../../render/palette';
import { CORR_X, GATE_Z, INNER_HALF, RED_BACK, RED_FRONT0, CASTLE_Z, OUT_X } from './layout';

export const RED_SCALE = 0.5;
export const BLUE_SCALE = 0.54;
export const STREAM_SCALE = 0.74;
export const CAP = { redHero: 640, redImp: 1600, blueHero: 760, blueMid: 1500, blueImp: 5200 };

// ------------------------------------------------------------------------------------------------
export function buildMidSoldier(red: boolean): InstModel {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.LatheGeometry([[0, 0], [0.38, 0.03], [0.42, 0.3], [0.33, 0.66], [0, 0.88]].map(([r, y]) => new THREE.Vector2(r, y)), 6);
  parts.push(paint(body, red ? PAL.red : PAL.blue, red ? PAL.redSh : PAL.blueSh));
  const hr = red ? 0.35 : 0.4;
  const hc = new THREE.Vector3(0, red ? 1.1 : 1.18, 0);
  parts.push(paint(xf(new THREE.SphereGeometry(hr, 7, 4), { p: [hc.x, hc.y, hc.z] }), red ? PAL.red : PAL.blue, red ? PAL.redSh : PAL.blueSh));
  for (const s of [-1, 1]) {
    const dir = red ? new THREE.Vector3((s * 0.15) / hr, 0.5, 1).normalize() : new THREE.Vector3(s * 0.3, 0.78, 0.55).normalize();
    const e = paint(new THREE.CircleGeometry(red ? 0.1 : 0.13, 5), PAL.white, '#DCE6F7');
    onSphere(e, hc, hr, dir, 0.01);
    parts.push(e);
    const p = paint(new THREE.CircleGeometry(red ? 0.06 : 0.08, 4), PAL.navy, PAL.navy);
    onSphere(p, hc, hr, dir, 0.022);
    parts.push(p);
  }
  if (red) {
    for (const s of [-1, 1]) {
      const h = new THREE.ConeGeometry(0.11, 0.32, 4, 1, true);
      xf(h, { p: [0, 0.13, 0] });
      xf(h, { r: [0.2, 0, -s * 0.55], p: [s * 0.17, hc.y + 0.23, 0.03] });
      parts.push(paint(h, PAL.horn, PAL.hornSh));
    }
  } else {
    parts.push(paint(xf(new THREE.SphereGeometry(0.13, 4, 3), { p: [0, hc.y + hr * 0.82, -hr * 0.52] }), PAL.white, PAL.whiteSh));
    const brim = new THREE.TorusGeometry(hr * 0.84, 0.07, 3, 6, Math.PI);
    xf(brim, { r: [-Math.PI / 2, 0, 0], p: [0, hc.y + hr * 0.5, 0] });
    parts.push(paint(brim, PAL.white, PAL.whiteSh));
  }
  const geo = merge(parts);
  return { geo, hull: hull([body]), tris: triCount(geo), hullTris: 0, width: 0.85 };
}

// ------------------------------------------------------------------------------------------------
// Impostors
const IMP_VS = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iP;           // scale, phase, unused, tint (-1..0 white flash, >0 gold, < -1.5 darken)
uniform float uTime; uniform float uBobFreq; uniform float uBobAmp; uniform float uHalf; uniform float uCY;
varying vec2 vUv; varying float vTint; varying float vD;
void main(){
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float s = iP.x;
  float bob = abs(sin(uTime * uBobFreq + iP.y)) * uBobAmp * s;
  vec3 c = iPos + vec3(0.0, uCY * s + bob, 0.0);
  vec3 w = c + (right * position.x + up * position.y) * (uHalf * 2.0 * s);
  vUv = uv; vTint = iP.w; vD = -w.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const IMP_FS = /* glsl */ `
uniform sampler2D uMap; uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; uniform float uFogMax;
uniform vec3 uTintColor;
varying vec2 vUv; varying float vTint; varying float vD;
void main(){
  vec4 t = texture2D(uMap, vUv);
  if (t.a < 0.42) discard;
  vec3 c = t.rgb / max(t.a, 0.001);
  if (vTint > 0.0) c = mix(c, uTintColor, vTint * 0.8);
  if (vTint < 0.0 && vTint >= -1.0) c = mix(c, vec3(1.0), -vTint);
  if (vTint < -1.5) c *= 1.0 - clamp(-vTint - 2.0, 0.0, 1.0) * 0.4;
  float f = clamp((vD - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) * uFogMax;
  c = mix(c, uFogColor, f);
  gl_FragColor = vec4(c, 1.0);
}`;

export class Impostors {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  count = 0;
  private readonly pos: Float32Array;
  private readonly prm: Float32Array;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aPrm: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  constructor(tex: THREE.Texture, capacity: number, half: number, cy: number, bob: { freq: number; amp: number }, tint = '#FFC93C') {
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.prm = new Float32Array(capacity * 4);
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setIndex(base.index);
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.geo.setAttribute('uv', base.getAttribute('uv'));
    this.aPos = new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aPrm = new THREE.InstancedBufferAttribute(this.prm, 4).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iP', this.aPrm);
    this.geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      vertexShader: IMP_VS, fragmentShader: IMP_FS,
      uniforms: {
        uMap: { value: tex }, uTime: shared.uTime, uBobFreq: { value: bob.freq }, uBobAmp: { value: bob.amp }, uHalf: { value: half }, uCY: { value: cy },
        uFogColor: shared.uFogColor, uFogNear: shared.uFogNear, uFogFar: shared.uFogFar, uFogMax: shared.uFogMax, uTintColor: { value: new THREE.Color(tint) },
      },
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
  }
  set(i: number, x: number, y: number, z: number, s: number, phase: number, tint = 0): void {
    const p = i * 3, q = i * 4;
    this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z;
    this.prm[q] = s; this.prm[q + 1] = phase; this.prm[q + 2] = 0; this.prm[q + 3] = tint;
  }
  commit(n: number): void {
    this.count = Math.min(n, this.capacity);
    this.geo.instanceCount = this.count;
    for (const a of [this.aPos, this.aPrm]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.count * a.itemSize); a.needsUpdate = true; }
    this.mesh.visible = this.count > 0;
  }
}

/** Bake a soldier model (with its outline hull) into a sprite seen from the game camera's pitch. */
export function bakeSprite(gl: THREE.WebGLRenderer, model: InstModel, pitchDeg: number, half: number, cy: number, outline: string): THREE.Texture {
  const size = 128;
  const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4, depthBuffer: true });
  rt.texture.generateMipmaps = true;
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  const scene = new THREE.Scene();
  scene.add(toonMesh(model.geo, model.hull, { outlineColor: outline, outlineWidth: 0.07, hi: 0.8, dirK: 0.12 }).group);
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 50);
  const p = (pitchDeg * Math.PI) / 180;
  const tgt = new THREE.Vector3(0, cy, 0);
  cam.position.copy(tgt).add(new THREE.Vector3(0, Math.sin(p), Math.cos(p)).multiplyScalar(12));
  cam.up.set(0, 1, 0);
  cam.lookAt(tgt);
  cam.updateMatrixWorld(true);
  const prevT = gl.getRenderTarget();
  const prevC = new THREE.Color();
  gl.getClearColor(prevC);
  const prevA = gl.getClearAlpha();
  const fogMax = shared.uFogMax.value;
  shared.uFogMax.value = 0;
  gl.setRenderTarget(rt);
  gl.setClearColor(0x000000, 0);
  gl.clear(true, true, true);
  gl.render(scene, cam);
  gl.setRenderTarget(prevT);
  gl.setClearColor(prevC, prevA);
  shared.uFogMax.value = fogMax;
  return rt.texture;
}

// ------------------------------------------------------------------------------------------------
// Red horde (state-driven): its front edge is the sim's front f (frontZ, view.ts), it can come DOWN the corridors
// past the gate row (overrun), the band behind the edge thins as the red count falls (redDepth), the armoured guard
// stands at the back of the band, reinforcements walk out of the castle door, squads stand in gate mouths.
const DENS_VS = /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const DENS_FS = /* glsl */ `
uniform float uFront; uniform float uDepth; uniform float uTime; uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; uniform float uFogMax;
uniform vec3 uDent; uniform vec3 uGX; uniform float uDentMax; uniform float uShift; uniform float uGateZ; uniform float uCastleZ; uniform vec3 uClip;
varying vec3 vW;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec3 dx = (vec3(vW.x) - uGX) / 1.9;
  float dent = dot(uDent, exp(-dx * dx)) * uDentMax;
  float edge = uFront + uShift - dent + 0.12 * sin(uTime * 1.3 + vW.x * 0.8) + 0.06 * sin(uTime * 2.1 - vW.x * 1.7);
  if (vW.z > edge || vW.z < edge - uDepth || vW.z < uCastleZ) discard;
  // below the gate row the horde only fills the three corridors (between the walls)
  if (vW.z > uGateZ + 0.2) {
    float ax = abs(vW.x);
    if (ax > 6.15 || (ax > 1.85 && ax < 2.45)) discard;
    float clip = vW.x < -2.15 ? uClip.x : vW.x > 2.15 ? uClip.z : uClip.y;
    if (vW.z > clip) discard; // a corridor still plugged: the red stops behind the snow
  }
  vec2 g = vec2(vW.x / 0.38, vW.z / 0.3);
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5;
  float r = length(f * vec2(1.0, 1.2));
  float k = h(cell);
  vec3 dark = vec3(0.36, 0.05, 0.07);
  vec3 red = vec3(0.86, 0.16, 0.15) * (0.85 + 0.15 * k);
  vec3 c = mix(red, dark, smoothstep(0.28, 0.46, r));
  float horn = step(0.82, k) * (1.0 - smoothstep(0.05, 0.1, length(f - vec2(0.18, -0.25))));
  c = mix(c, vec3(1.0, 0.88, 0.63), horn);
  c *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.9, edge - vW.z));
  float d = -vW.z;
  c = mix(c, uFogColor, clamp((d - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) * uFogMax);
  gl_FragColor = vec4(c, 1.0);
}`;

interface RSlot { x: number; z: number; j: number; ph: number; vis: boolean; brute: boolean; banner: boolean }
interface Flung { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; spin: number; yaw: number }
interface Runner { x: number; z: number; x1: number; z1: number; t: number; dur: number; ph: number }
/** a squad in a gate mouth; announced = the horn blew, the squad gathers behind the arch (k 0..1 through the warning) */
export interface SquadView { c: number; n: number; seized: boolean; t: number; announced?: boolean; k?: number }

export const DENT_MAX = 0.9;

export interface RedUpdate {
  /** courtyard reds (normal + guard; squads are drawn by `squads`) */
  R: number; Rg: number;
  /** front line z (frontZ(f)) and the band depth behind it */
  frontZ: number; depth: number;
  time: number; dt: number; contact: boolean;
  dents: number[];
  squads: SquadView[];
  /** reinforcements: walkers per second out of the castle door (0 = none) */
  reinforce: number;
  /** per corridor: the red may not stand below this z (the back of a plug still standing; 99 = open) */
  clip: number[];
}

export class RedHorde {
  readonly hero: Crowd;
  readonly imp: Impostors;
  readonly banners: Crowd;
  readonly density: THREE.Mesh;
  private readonly slots: RSlot[] = [];
  front = RED_FRONT0;
  depth = 99;
  knock = 0;
  heroDrawn = 0;
  impDrawn = 0;
  poofs: { x: number; z: number }[] = [];
  private readonly flung: Flung[] = [];
  private readonly runners: Runner[] = [];
  private runAcc = 0;
  private time = 0;
  readonly dent = [0, 0, 0];

  constructor(gl: THREE.WebGLRenderer, pitch: number, root: THREE.Group, fortZ: number) {
    const model = buildSoldier('red');
    this.hero = new Crowd(model, CAP.redHero + 160, { outlineColor: PAL.redOutline, outlineWidth: 0.07, bob: { freq: 7, amp: 0.08, tilt: 0.1 }, shadow: false, tint: '#E9B34A' });
    const tex = bakeSprite(gl, model, pitch, 0.95, 0.72, PAL.redOutline);
    this.imp = new Impostors(tex, CAP.redImp, 0.95, 0.72, { freq: 7, amp: 0.07 }, '#E9B34A');
    this.banners = new Crowd(buildBanner(), 24, { outlineColor: PAL.redOutline, outlineWidth: 0.05, bob: { freq: 3, amp: 0.05, tilt: 0.12 }, shadow: false });
    root.add(this.hero.group, this.imp.mesh, this.banners.group);
    const dx = 0.38, dz = 0.3;
    let row = 0, k = 0;
    // courtyard: from just beyond the arches back to the castle
    for (let z = GATE_Z - 0.45; z >= RED_BACK - 1e-6; z -= dz, row++) {
      const off = row % 2 ? dx / 2 : 0;
      for (let x = -INNER_HALF + 0.22 + off; x <= INNER_HALF - 0.2; x += dx, k++) {
        const deep = z < GATE_Z - 2.6;
        this.slots.push({ x: x + (Math.random() - 0.5) * 0.06, z: z + (Math.random() - 0.5) * 0.05, j: Math.random(), ph: -z * 1.7 + Math.random() * 0.6, vis: false, brute: deep && k % 23 === 7, banner: deep && k % 41 === 13 && Math.abs(x) < 5.6 });
      }
    }
    // the three corridors, from the gate row down to the fort (the overrun: the red line comes down the corridors)
    row = 0;
    for (let z = GATE_Z + 0.35; z <= fortZ + 0.3; z += dz, row++) {
      const off = row % 2 ? dx / 2 : 0;
      for (const cx of CORR_X) for (let x = cx - 1.45 + off; x <= cx + 1.45; x += dx) {
        this.slots.push({ x: x + (Math.random() - 0.5) * 0.06, z: z + (Math.random() - 0.5) * 0.05, j: Math.random(), ph: -z * 1.7 + Math.random() * 0.6, vis: false, brute: false, banner: false });
      }
    }
    const z0 = Math.max(fortZ + 0.4, GATE_Z + 1);
    const dg = new THREE.PlaneGeometry(INNER_HALF * 2, z0 - CASTLE_Z + 0.4);
    dg.rotateX(-Math.PI / 2);
    dg.translate(0, 0.012, (z0 + CASTLE_Z) / 2 + 0.2);
    const dm = new THREE.ShaderMaterial({
      vertexShader: DENS_VS, fragmentShader: DENS_FS,
      uniforms: {
        uFront: { value: RED_FRONT0 }, uDepth: { value: 99 }, uTime: shared.uTime, uFogColor: shared.uFogColor, uFogNear: shared.uFogNear, uFogFar: shared.uFogFar, uFogMax: shared.uFogMax,
        uDent: { value: new THREE.Vector3() }, uGX: { value: new THREE.Vector3(CORR_X[0], CORR_X[1], CORR_X[2]) }, uDentMax: { value: DENT_MAX }, uShift: { value: 0 },
        uGateZ: { value: GATE_Z }, uCastleZ: { value: CASTLE_Z + 0.1 }, uClip: { value: new THREE.Vector3(99, 99, 99) },
      },
    });
    this.density = new THREE.Mesh(dg, dm);
    this.density.renderOrder = -1;
    root.add(this.density);
  }

  /** red front at lateral x (display z): the sim's front, breathing, the knock-back impulse, dents where blue pours */
  frontAt(x: number): number {
    let d = 0;
    for (let g = 0; g < 3; g++) { const u = (x - CORR_X[g]) / 1.9; d += this.dent[g] * Math.exp(-u * u); }
    const t = this.time;
    return this.front - this.knock + 0.12 * Math.sin(t * 1.3 + x * 0.8) + 0.06 * Math.sin(t * 2.1 - x * 1.7) - d * DENT_MAX;
  }

  /** throw n front-rank reds back through the air (a big emission hits the line) */
  fling(n: number, power = 1): void {
    for (let k = 0; k < n && this.flung.length < 120; k++) {
      const x = (Math.random() - 0.5) * (INNER_HALF * 2 - 0.6);
      const z = this.frontAt(x) - Math.random() * 0.5;
      this.flung.push({ x, y: 0.2, z, vx: (Math.random() - 0.5) * 2.5, vy: (4 + Math.random() * 4) * power, vz: -(2.5 + Math.random() * 3) * power, t: 0, spin: (Math.random() - 0.5) * 16, yaw: 0 });
    }
  }

  update(o: RedUpdate, heroRows = 15): void {
    this.time = o.time;
    const dt = o.dt;
    this.front = o.frontZ;
    this.depth = o.depth;
    this.knock *= Math.pow(0.18, dt);
    for (let g = 0; g < 3; g++) this.dent[g] += (o.dents[g] - this.dent[g]) * Math.min(1, dt * 1.5);
    const um = (this.density.material as THREE.ShaderMaterial).uniforms;
    um.uFront.value = o.R > 0 ? this.front - 0.15 : -99;
    um.uDepth.value = Math.max(0, this.depth - 0.1);
    um.uShift.value = -this.knock;
    (um.uDent.value as THREE.Vector3).set(this.dent[0], this.dent[1], this.dent[2]);
    (um.uClip.value as THREE.Vector3).set(o.clip[0], o.clip[1], o.clip[2]);
    let nh = 0, ni = 0, nb = 0;
    const heroDepth = heroRows * 0.3;
    // armoured guard: the rearmost share Rg / R of the band
    const armourFrom = o.R > 0 ? this.depth * (1 - o.Rg / o.R) : 1e9;
    this.poofs.length = 0;
    // squads standing in gate mouths (drawn FIRST: they must never lose their instances to the horde) (march in from the front over 0.8 s; seized = dark, hunched)
    for (const q of o.squads) {
      const gx = CORR_X[q.c];
      const F = Math.min(this.frontAt(gx), GATE_Z - 0.3);
      if (q.announced) {
        // the squad gathers: 14 reds run out of the front line to the back of the arch, faster as the strike nears
        const e = Math.min(1, (q.k ?? 0) * 1.4);
        for (let k = 0; k < 14 && nh < this.hero.capacity; k++) {
          const c = k % 7, r = Math.floor(k / 7);
          const tx = gx + (c - 3) * 0.42, tz = GATE_Z - 0.45 - r * 0.38;
          const sx = gx + (c - 3) * 0.7, sz = F - 0.2 - r * 0.4;
          const jog = Math.abs(Math.sin(o.time * 10 + k)) * 0.12;
          this.hero.set(nh++, sx + (tx - sx) * e, jog, sz + (tz - sz) * e, RED_SCALE * 1.15, k * 1.7, 0, Math.sin(o.time * 8 + k) > 0.6 ? -0.5 : 0, 1, 2.4);
        }
        continue;
      }
      if (q.n <= 0) continue;
      const show = Math.min(q.n, 36);
      for (let k = 0; k < show && nh < this.hero.capacity; k++) {
        const c = k % 6, r = Math.floor(k / 6);
        const tx = gx + (c - 2.5) * 0.48 + (r % 2) * 0.2, tz = GATE_Z + 1.05 + r * 0.36;
        const sx = gx + (c - 2.5) * 0.42, sz = GATE_Z - 0.45 - (r % 2) * 0.38;
        const u = Math.min(1, q.t / 0.45);
        const e = u * u * (3 - 2 * u);
        const flash = Math.sin(o.time * 8 + k) > 0.92 ? -0.6 : 0;
        this.hero.set(nh++, sx + (tx - sx) * e, 0, sz + (tz - sz) * e, RED_SCALE * (q.seized ? 1.2 : 1.1), k * 1.7, 0, q.seized ? -2.6 : flash, q.seized ? 0.9 : 1, q.seized ? 0.6 : 1.6);
      }
    }
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      const Fx = this.frontAt(s.x);
      const depth = Fx - s.z;
      if (s.z > GATE_Z + 0.2 && s.z > o.clip[s.x < -2.15 ? 0 : s.x > 2.15 ? 2 : 1]) { s.vis = false; continue; }
      const vis = o.R > 0 && depth + s.j * 0.22 > 0 && depth < this.depth;
      if (!vis) { if (s.vis && depth + s.j * 0.22 <= 0) this.poofs.push({ x: s.x, z: s.z }); s.vis = false; continue; }
      s.vis = true;
      const shove = this.knock * Math.max(0, 1 - depth / 2.5);
      let tint = 0, rate = 1, sq = 1;
      if (depth < 0.8 && o.contact) {
        rate = 1.9;
        const hit = Math.sin(o.time * 9 + s.ph * 7 + s.x * 3);
        if (hit > 0.975) tint = -0.6;
        sq = 1 - 0.12 * Math.max(0, hit);
      }
      if (shove > 0.05) sq *= 1 - Math.min(0.25, shove * 0.2);
      const z = s.z - shove * 0.4;
      const armour = depth >= armourFrom;
      const sc = armour ? RED_SCALE * 1.2 : s.brute ? RED_SCALE * 1.55 : RED_SCALE;
      if (armour) tint = 0.75;
      else if (s.brute) tint = -2.4;
      if ((depth < heroDepth || s.brute || armour) && nh < CAP.redHero) this.hero.set(nh++, s.x, 0, z, sc, s.ph, (s.j - 0.5) * 0.6, tint, sq, rate);
      else if (ni < CAP.redImp) this.imp.set(ni++, s.x, 0, z, RED_SCALE, s.ph, depth > 3.5 ? -2.3 : 0);
      if (s.banner && nb < 24) this.banners.set(nb++, s.x + 0.12, 0, z, 0.55, s.ph, 0.2, 0, 1, 1);
    }
    // reinforcements out of the castle door, walking to the back of the band
    if (o.reinforce > 0 && o.R > 0) {
      this.runAcc += dt * o.reinforce;
      while (this.runAcc >= 1 && this.runners.length < 40) {
        this.runAcc -= 1;
        const x1 = (Math.random() - 0.5) * 5;
        const z1 = Math.max(CASTLE_Z + 0.6, Math.min(this.frontAt(x1) - 0.2, this.frontAt(x1) - this.depth + 0.4));
        this.runners.push({ x: (Math.random() - 0.5) * 1.2, z: CASTLE_Z + 0.05, x1, z1, t: 0, dur: 0.9 + Math.random() * 0.6, ph: Math.random() * 6 });
      }
    }
    let wr = 0;
    for (const r of this.runners) {
      r.t += dt / r.dur;
      if (r.t >= 1) continue;
      this.runners[wr++] = r;
      if (nh < this.hero.capacity) this.hero.set(nh++, r.x + (r.x1 - r.x) * r.t, 0, r.z + (r.z1 - r.z) * r.t, RED_SCALE, r.ph, 0, 0, 1, 2.2);
    }
    this.runners.length = wr;
    let w = 0;
    for (const f of this.flung) {
      f.t += dt;
      f.vy -= 18 * dt;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      f.yaw += f.spin * dt;
      if (f.y < 0 && f.vy < 0) { this.poofs.push({ x: f.x, z: f.z }); continue; }
      this.flung[w++] = f;
      if (nh < this.hero.capacity) this.hero.set(nh++, f.x, f.y, f.z, RED_SCALE * 1.05, f.t * 20, f.yaw, -0.3, 0.85, 3);
    }
    this.flung.length = w;
    this.hero.commit(nh);
    this.imp.commit(ni);
    this.banners.commit(nb);
    this.heroDrawn = nh;
    this.impDrawn = ni;
  }
}

// ------------------------------------------------------------------------------------------------
// Blue army (state-driven): the persistent crowd A stands between the gate row and the red front (in the corridors,
// in front of the red, when the red line is below the gate row). New bodies arrive in visible fans out of the gate
// that emitted them; x999 emissions roll across the courtyard as a crest. Stream bodies and the queue rings are
// passed in as extra hero instances.
interface BSlot { x: number; y: number; z: number; layer: number; agent: number; gate: number; corr: boolean }
const M = { Slot: 0, Runner: 1, Wave: 2, Wall: 3, Stand: 4, Door: 5 } as const;
interface Agent {
  id: number; mode: number; slot: number;
  x: number; y: number; z: number; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number;
  t: number; dur: number; arc: number; ph: number; alive: boolean; sc: number; side: number; tint: number;
}
export interface Extra { x: number; y: number; z: number; s: number; tint: number; rate: number }

const DX = 0.4, DZ = 0.34;
export const BLUE_GAP = 0.34;
const SLOT_START = 0.7;

export class BlueArmy {
  readonly hero: Crowd;
  readonly mid: Crowd;
  readonly imp: Impostors;
  private readonly slots: BSlot[] = [];
  private readonly order: number[] = [];
  private readonly gOrder: number[][] = [];
  private readonly frontTab = new Float32Array(66);
  private readonly agents: Agent[] = [];
  private free: number[] = [];
  heroDrawn = 0; midDrawn = 0; impDrawn = 0;
  armyDrawn = 0;
  flood = false;
  conquer = false;
  /** the red line is below the gate row: the army stands in the corridors in front of it */
  overrun = false;
  /** corridors still plugged (no blue stands in them) */
  plugged = [false, false, false];
  /** courtyard floor z hidden behind the gate boards on screen: no courtyard slot nearer than this (P2b: the army is
   *  always SEEN, never standing behind the boards) */
  occZ = -1e9;
  /** where background top-ups pour from (recent output per corridor) */
  source = [0, 1, 0];
  losses: { x: number; y: number; z: number }[] = [];
  crest: { x: number; y: number; z: number }[] = [];
  flying: { x: number; y: number; z: number; v: number }[] = [];
  private rng = 1;
  private A = 0;
  private wallN = [0, 0];

  constructor(gl: THREE.WebGLRenderer, pitch: number, root: THREE.Group, fortZ: number) {
    const model = buildSoldier('blue');
    this.hero = new Crowd(model, CAP.blueHero, { outlineColor: PAL.navy, outlineWidth: 0.07, bob: { freq: 12, amp: 0.12, tilt: 0.12 }, shadow: { alpha: 0.25 }, tint: '#FFC93C' });
    this.mid = new Crowd(buildMidSoldier(false), CAP.blueMid, { outlineColor: PAL.navy, bob: { freq: 12, amp: 0.1, tilt: 0.1 }, shadow: false, tint: '#FFC93C' });
    this.mid.showOutline(false);
    const tex = bakeSprite(gl, model, pitch, 1.0, 0.75, PAL.navy);
    this.imp = new Impostors(tex, CAP.blueImp, 1.0, 0.75, { freq: 12, amp: 0.1 }, '#FFC93C');
    root.add(this.hero.group, this.mid.group, this.imp.mesh);
    for (let layer = 0; layer < 5; layer++) {
      const off = layer === 4 || layer % 2 ? DX / 2 : 0;
      let row = 0;
      for (let z = GATE_Z - SLOT_START - (layer ? DZ / 2 : 0); z >= RED_BACK - 0.2; z -= DZ, row++) {
        const roff = row % 2 ? DX / 2 : 0;
        for (let x = -INNER_HALF + 0.24 + off * 0.5 + roff; x <= INNER_HALF - 0.22; x += DX) {
          let gate = 1, gd = 1e9;
          for (let g = 0; g < 3; g++) { const d = Math.abs(x - CORR_X[g]); if (d < gd) { gd = d; gate = g; } }
          this.slots.push({ x: x + (this.rand() - 0.5) * 0.08, y: layer === 4 ? 0.1 : layer * 0.3, z: z + (this.rand() - 0.5) * 0.06, layer, agent: -1, gate, corr: false });
        }
      }
    }
    // corridor slots (used only while overrun): in front of the red line, down to the fort
    let row = 0;
    for (let z = GATE_Z + 0.6; z <= fortZ - 0.2; z += DZ, row++) {
      for (let c = 0; c < 3; c++) for (let x = CORR_X[c] - 1.4 + (row % 2 ? DX / 2 : 0); x <= CORR_X[c] + 1.4; x += DX) {
        this.slots.push({ x, y: 0, z, layer: 0, agent: -1, gate: c, corr: true });
      }
    }
    const score = (s: BSlot) => s.layer * 1000 + (GATE_Z - s.z) + 0.12 * Math.abs(s.x - CORR_X[s.gate]);
    const idx = this.slots.map((_, i) => i).sort((a, b) => score(this.slots[a]) - score(this.slots[b]));
    for (const si of idx) this.order.push(si);
    for (let g = 0; g < 3; g++) {
      // courtyard clumps grow from just beyond each arch; corridor slots fill from the red line toward the fort
      const sg = (q: BSlot) => q.layer * 1000 + (q.corr ? 500 + Math.abs(q.x - CORR_X[g]) * 0.3 - q.z * 0.01 : Math.hypot((q.x - CORR_X[g]) * 0.75, (q.z - (GATE_Z - 1.2)) * 0.8));
      this.gOrder.push(this.slots.map((_, i) => i).sort((p, q) => sg(this.slots[p]) - sg(this.slots[q])));
    }
  }

  private rand(): number { this.rng = (this.rng * 16807) % 2147483647; return (this.rng - 1) / 2147483646; }

  reset(): void {
    for (const s of this.slots) s.agent = -1;
    this.agents.length = 0;
    this.free.length = 0;
    this.wallN = [0, 0];
  }

  frontOf(x: number): number {
    const k = Math.max(0, Math.min(64, Math.round(((x + 6.5) / 13) * 64)));
    return this.frontTab[k];
  }

  private valid(s: BSlot, layers: number): boolean {
    if (s.layer >= layers) return false;
    const d = s.z - this.frontOf(s.x);
    if (d < BLUE_GAP) return false;
    if (s.corr) return this.overrun && !this.plugged[s.gate];
    if (s.z > this.occZ) return false;
    if (s.layer === 0) return true;
    if (s.layer === 4) return this.flood;
    if (s.z > GATE_Z - 1.6) return false;
    return d < [99, 2.6, 1.4, 0.7][s.layer] + BLUE_GAP;
  }

  private newAgent(): Agent {
    let a: Agent;
    if (this.free.length) a = this.agents[this.free.pop() as number];
    else { a = { id: this.agents.length, mode: M.Slot, slot: -1, x: 0, y: 0, z: 0, x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, t: 0, dur: 1, arc: 0, ph: 0, alive: false, sc: BLUE_SCALE, side: 0, tint: 0 }; this.agents.push(a); }
    a.alive = true; a.slot = -1; a.t = 0; a.ph = this.rand() * 6.28; a.sc = BLUE_SCALE; a.mode = M.Slot; a.tint = 0;
    return a;
  }

  private launch(a: Agent, from: [number, number, number], to: [number, number, number], dur: number, arc: number): void {
    a.x0 = from[0]; a.y0 = from[1]; a.z0 = from[2];
    a.x = from[0]; a.y = from[1]; a.z = from[2];
    a.x1 = to[0]; a.y1 = to[1]; a.z1 = to[2];
    a.t = 0; a.dur = dur; a.arc = arc;
  }

  private kill(a: Agent, puff: boolean): void {
    if (!a.alive) return;
    if (puff) this.losses.push({ x: a.x, y: a.y, z: a.z });
    if (a.slot >= 0 && this.slots[a.slot].agent === a.id) this.slots[a.slot].agent = -1;
    a.alive = false; a.slot = -1;
    this.free.push(a.id);
  }

  private take(a: Agent, si: number): void { a.mode = M.Slot; a.slot = si; this.slots[si].agent = a.id; }

  private firstFree(g: number, layers: number): number {
    const o = this.gOrder[g];
    for (let k = 0; k < o.length; k++) {
      const s = this.slots[o[k]];
      if (s.layer >= layers) return -1;
      if (s.agent < 0 && this.valid(s, layers)) return o[k];
    }
    return -1;
  }

  private layers(): number { return this.A < 700 ? 1 : this.A < 2600 ? 2 : 5; }
  private countSlots(): number { let n = 0; for (const a of this.agents) if (a.alive && a.mode === M.Slot) n++; return n; }

  /** exit of gate c (behind the arch, so the arch stays in front of the pour) */
  private exitOf(c: number): [number, number, number] {
    return [CORR_X[c] + (this.rand() - 0.5) * 1.6, 0.4, GATE_Z - 0.35 - this.rand() * 0.2];
  }

  /** a gate emission: k bodies burst out of gate c in a high fan; each takes a free slot while the drawn army is below
   *  its target, otherwise it runs to the red front and falls there. gold: the fan is gold (stored gold paid out) */
  fan(c: number, k: number, target: number, gold = false): void {
    const layers = this.layers();
    let alive = this.countSlots();
    for (let i = 0; i < k; i++) {
      const a = this.newAgent();
      a.tint = gold ? 0.85 : 0;
      const from = this.exitOf(c);
      const spread = (i / Math.max(1, k - 1) - 0.5) * 2;
      const si = alive < target ? this.firstFree(c, layers) : -1;
      if (si >= 0) {
        const s = this.slots[si];
        this.take(a, si);
        this.launch(a, from, [s.x, s.y, s.z], 0.45 + Math.hypot(s.x - from[0], s.z - from[2]) * 0.07 + this.rand() * 0.12, 1.3 + this.rand() * 1.1);
        alive++;
      } else {
        const tx = THREE.MathUtils.clamp(CORR_X[c] + spread * 3.2 + (this.rand() - 0.5), -INNER_HALF + 0.3, INNER_HALF - 0.3);
        a.mode = M.Runner;
        this.launch(a, from, [tx, 0, this.frontOf(tx) + 0.25], 0.55 + this.rand() * 0.35, 1.2 + this.rand() * 1.0);
      }
    }
  }

  /** the x999 surge: n bodies launched as one rolling crest that hits the red front together after `dur` s */
  wave(n: number, gates: number[], dur = 0.95, gold = false): number {
    for (let i = 0; i < n; i++) {
      const g = gates[i % gates.length];
      const a = this.newAgent();
      a.mode = M.Wave;
      a.tint = gold ? 0.85 : 0;
      const tx = -INNER_HALF + 0.4 + this.rand() * (INNER_HALF * 2 - 0.8);
      const r = this.rand();
      const lead = r < 0.4 ? 0 : r < 0.75 ? 1 : 2;
      this.launch(a, this.exitOf(g), [tx, 0, this.frontOf(tx) + BLUE_GAP + lead * 0.55], dur + lead * 0.12 + (this.rand() - 0.5) * 0.08, [2.2, 1.5, 0.9][lead] + this.rand() * 0.4);
      a.sc = BLUE_SCALE * [1.5, 1.3, 1.15][lead];
    }
    return dur;
  }

  /** bodies spill onto the outer wall tops and run to the castle (FEVER flood / the win) */
  wallRun(n: number): void {
    for (let i = 0; i < n; i++) {
      const side = this.rand() < 0.5 ? -1 : 1;
      const k = side < 0 ? 0 : 1;
      if (this.wallN[k] > 46) continue;
      this.wallN[k]++;
      const a = this.newAgent();
      a.mode = M.Wall; a.side = side;
      const z = GATE_Z - 1.2 - this.rand() * 2;
      this.launch(a, [side * (INNER_HALF - 0.4), 0.2, z], [side * OUT_X, 1.75, z - 0.4], 0.45, 0.9);
      a.sc = BLUE_SCALE * 1.1;
    }
  }

  update(dt: number, A: number, frontAt: (x: number) => number, churn: number, time: number, redAlive: boolean, extra: Extra[]): void {
    this.losses.length = 0;
    this.crest.length = 0;
    this.flying.length = 0;
    this.A = A;
    for (let k = 0; k <= 64; k++) this.frontTab[k] = redAlive ? frontAt(-6.5 + (13 * k) / 64) : -99;
    const layers = this.layers();
    const target = A <= 0 ? 0 : A <= 320 ? Math.round(A) : Math.min(3600, Math.round(320 + Math.sqrt(A - 320) * 18));
    let alive = 0;
    for (const a of this.agents) {
      if (!a.alive || a.mode !== M.Slot) continue;
      const s = this.slots[a.slot];
      if (!this.valid(s, layers)) { this.kill(a, s.z - this.frontOf(s.x) < BLUE_GAP); continue; }
      alive++;
    }
    if (alive > target) {
      let extraN = alive - target;
      for (let k = this.order.length - 1; k >= 0 && extraN > 0; k--) {
        const s = this.slots[this.order[k]];
        if (s.agent >= 0 && s.layer === 0 && s.z - this.frontOf(s.x) < 1.2) { this.kill(this.agents[s.agent], true); extraN--; }
      }
      for (let k = this.order.length - 1; k >= 0 && extraN > 0; k--) {
        const s = this.slots[this.order[k]];
        if (s.agent >= 0) { this.kill(this.agents[s.agent], false); extraN--; }
      }
      alive = target;
    }
    let ch = Math.floor(churn * dt + (this.rand() < (churn * dt) % 1 ? 1 : 0));
    if (ch > 0 && redAlive) {
      for (let k = 0; k < 60 && ch > 0; k++) {
        const s = this.slots[this.order[Math.floor(this.rand() * this.order.length)]];
        if (s.agent >= 0 && s.z - this.frontOf(s.x) < BLUE_GAP + 0.5) { this.kill(this.agents[s.agent], true); alive--; ch--; }
      }
    }
    // background top-up (a big jump in A, a resumed stage): pours from the mouths at a capped rate
    let budget = alive < target * 0.6 ? Math.max(8, Math.round(dt * 700)) : Math.round(dt * 60 + (this.rand() < (dt * 60) % 1 ? 1 : 0));
    while (alive < target && budget > 0) {
      let g = this.pickGate();
      let si = this.firstFree(g, layers);
      for (let k = 1; k < 3 && si < 0; k++) { g = (g + k) % 3; si = this.firstFree(g, layers); }
      if (si < 0) break;
      const a = this.newAgent();
      const s = this.slots[si];
      this.take(a, si);
      const from = this.exitOf(g);
      this.launch(a, from, [s.x, s.y, s.z], 0.4 + Math.hypot(s.x - from[0], s.z - from[2]) * 0.07, 1.0 + this.rand() * 0.8);
      alive++; budget--;
    }
    this.armyDrawn = alive;
    let nh = 0, nm = 0, ni = 0;
    const rampY = 2.95;
    for (const a of this.agents) {
      if (!a.alive) continue;
      let inAir = false;
      if (a.mode === M.Door) {
        a.t += dt / a.dur;
        const u = Math.min(1, a.t);
        a.x = a.x0 + (a.x1 - a.x0) * u; a.z = a.z0 + (a.z1 - a.z0) * u; a.y = Math.abs(Math.sin(u * 18)) * 0.15;
        if (u >= 1) { this.kill(a, false); continue; }
        inAir = true;
      } else if (a.mode === M.Stand) {
        // the FEVER flood's wall runners leave the castle walls once FEVER is over (they stay for the win)
        if (!this.flood && !this.conquer && this.rand() < dt * 1.5) { this.kill(a, true); this.wallN[a.side < 0 ? 0 : 1] = Math.max(0, this.wallN[a.side < 0 ? 0 : 1] - 1); continue; }
        a.y = rampY + Math.abs(Math.sin(time * 9 + a.ph)) * 0.25;
      } else if (a.mode === M.Wall) {
        if (a.t < 1) {
          a.t = Math.min(1, a.t + dt / a.dur);
          const u = a.t;
          a.x = a.x0 + (a.x1 - a.x0) * u; a.z = a.z0 + (a.z1 - a.z0) * u; a.y = a.y0 + (a.y1 - a.y0) * u + Math.sin(u * Math.PI) * a.arc;
        } else {
          a.z -= 2.6 * dt;
          a.y = 1.75 + Math.abs(Math.sin(time * 12 + a.ph)) * 0.12;
          if (a.z < CASTLE_Z + 0.4) { a.mode = M.Stand; a.x = a.side * (2.2 + this.rand() * 4.6); a.z = CASTLE_Z - 0.42 + (this.rand() - 0.5) * 0.3; }
        }
        inAir = true;
      } else {
        if (a.t < 1) {
          a.t = Math.min(1, a.t + dt / a.dur);
          const u = a.t, e = a.mode === M.Wave ? u : 1 - (1 - u) * (1 - u);
          let tx = a.x1, ty = a.y1, tz = a.z1;
          if (a.mode === M.Slot) { const s = this.slots[a.slot]; tx = s.x; ty = s.y; tz = s.z; }
          a.x = a.x0 + (tx - a.x0) * e;
          a.z = a.z0 + (tz - a.z0) * e;
          a.y = a.y0 + (ty - a.y0) * u + Math.sin(u * Math.PI) * a.arc;
          inAir = a.t < 1;
          if (a.mode === M.Wave && this.crest.length < 24 && this.rand() < 0.08) this.crest.push({ x: a.x, y: a.y, z: a.z });
          if (inAir && this.flying.length < 260) this.flying.push({ x: a.x, y: a.y, z: a.z, v: a.mode === M.Wave ? 1 : 0.6 });
        }
        if (a.t >= 1) {
          if (a.mode === M.Runner) { this.kill(a, true); continue; }
          if (a.mode === M.Wave) {
            const g = Math.abs(a.x - CORR_X[0]) < 2.2 ? 0 : Math.abs(a.x - CORR_X[2]) < 2.2 ? 2 : 1;
            const si = alive < target ? this.firstFree(g, layers) : -1;
            if (si >= 0) { const s = this.slots[si]; this.take(a, si); this.launch(a, [a.x, a.y, a.z], [s.x, s.y, s.z], 0.35, 0.2); a.sc = BLUE_SCALE; alive++; inAir = true; }
            else { this.kill(a, true); continue; }
          }
          if (a.mode === M.Slot && a.tint > 0) a.tint = Math.max(0, a.tint - dt * 0.6);
        }
        if (this.conquer && a.mode === M.Slot && a.t >= 1 && this.rand() < dt * 0.4) {
          const s = this.slots[a.slot];
          if (s.agent === a.id) s.agent = -1;
          a.slot = -1; a.mode = M.Door;
          this.launch(a, [a.x, a.y, a.z], [(this.rand() - 0.5) * 1.2, 0, CASTLE_Z - 0.6], 0.6 + Math.abs(a.z - CASTLE_Z) * 0.12, 0);
          inAir = true;
        }
      }
      let y = a.y, sc = a.sc;
      let near = false;
      if (a.mode === M.Slot && a.t >= 1) {
        const s = this.slots[a.slot];
        const d = s.z - this.frontOf(s.x);
        near = redAlive && d < BLUE_GAP + 0.85 && s.layer !== 4;
        if (this.flood && redAlive && d < 3.2) y += 0.44 * Math.max(0, Math.sin(time * 5.5 - d * 2.4)) * (1 - d / 3.2);
        if (near) sc = BLUE_SCALE * 1.22;
        a.x = s.x + Math.sin(time * 1.7 + a.ph) * 0.04;
        a.z = s.z + Math.cos(time * 1.3 + a.ph) * 0.04;
      }
      const rate = near ? 1.7 : inAir ? 1.5 : 1;
      const foam = a.mode === M.Wave && inAir ? -0.35 * Math.sin(Math.min(1, a.t) * Math.PI) : 0;
      const tint = a.tint > 0 ? a.tint : foam;
      const heroish = inAir || near || a.mode === M.Stand || a.tint > 0.05 || (a.mode === M.Slot && a.slot >= 0 && this.slots[a.slot].z > GATE_Z - 1.4);
      if (heroish && nh < CAP.blueHero - 40) this.hero.set(nh++, a.x, y, a.z, sc, a.ph, 0, tint, 1, rate);
      else if (!this.flood && nm < CAP.blueMid) this.mid.set(nm++, a.x, y, a.z, sc, a.ph, 0, 0, 1, rate);
      else if (ni < CAP.blueImp) this.imp.set(ni++, a.x, y, a.z, sc, a.ph, 0);
    }
    for (const e of extra) {
      if (nh >= CAP.blueHero) break;
      this.hero.set(nh++, e.x, e.y, e.z, e.s, e.x * 3 + e.z, 0, e.tint, 1, e.rate);
    }
    this.hero.commit(nh);
    this.mid.commit(nm);
    this.imp.commit(ni);
    this.heroDrawn = nh; this.midDrawn = nm; this.impDrawn = ni;
  }

  private pickGate(): number {
    const w = this.source;
    const tot = w[0] + w[1] + w[2];
    if (tot <= 0) return 1;
    let r = this.rand() * tot;
    for (let g = 0; g < 3; g++) { r -= w[g]; if (r <= 0) return g; }
    return 1;
  }
}
