// P0 prototype crowds (DIRECTION 2.7): exact counts live in the script; the picture draws
//   hero   = R2.2 soldier (faces, outline hull), instanced      (red front ranks, blue stream / arrivals / front)
//   mid    = low-poly soldier, no hull, instanced              (blue mass)
//   impostor = camera-facing sprites baked at start-up from the hero soldier with the real camera pitch
//              (one draw per colour; red rear ranks, blue flood layers)
//   density = one shader quad under the red carpet (no floor ever shows through the horde)
// The red block is drawn from R directly: slots are removed from the FRONT edge as R falls.
import * as THREE from 'three';
import { Crowd } from '../render/crowd';
import { buildSoldier, type InstModel } from '../render/models/soldier';
import { merge, onSphere, paint, triCount, xf, hull } from '../render/geom';
import { shared, toonMesh } from '../render/materials';
import { PAL } from '../render/palette';
import { CORR_X, GATE_Z, INNER_HALF, RED0, RED_BACK, RED_FRONT0, CASTLE_Z } from './layout';

export const RED_SCALE = 0.5;
export const BLUE_SCALE = 0.52;
export const CAP = { redHero: 600, redImp: 1600, blueHero: 600, blueMid: 1500, blueImp: 5200 };

// ------------------------------------------------------------------------------------------------
// low-poly soldier for the mid tier (about 70-90 tris, no hull)
export function buildMidSoldier(red: boolean): InstModel {
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.LatheGeometry([[0, 0], [0.38, 0.03], [0.42, 0.3], [0.33, 0.66], [0, 0.88]].map(([r, y]) => new THREE.Vector2(r, y)), 6);
  parts.push(paint(body, red ? PAL.red : PAL.blue, red ? PAL.redSh : PAL.blueSh));
  const hr = red ? 0.35 : 0.4;
  const hc = new THREE.Vector3(0, red ? 1.1 : 1.18, 0);
  const head = xf(new THREE.SphereGeometry(hr, 7, 4), { p: [hc.x, hc.y, hc.z] });
  parts.push(paint(head, red ? PAL.red : PAL.blue, red ? PAL.redSh : PAL.blueSh));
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
    const pom = xf(new THREE.SphereGeometry(0.13, 4, 3), { p: [0, hc.y + hr * 0.82, -hr * 0.52] });
    parts.push(paint(pom, PAL.white, PAL.whiteSh));
    const brim = new THREE.TorusGeometry(hr * 0.84, 0.07, 3, 6, Math.PI);
    xf(brim, { r: [-Math.PI / 2, 0, 0], p: [0, hc.y + hr * 0.5, 0] });
    parts.push(paint(brim, PAL.white, PAL.whiteSh));
  }
  const geo = merge(parts);
  const hl = hull([body]);
  return { geo, hull: hl, tris: triCount(geo), hullTris: 0, width: 0.85 };
}

// ------------------------------------------------------------------------------------------------
// Impostors
const IMP_VS = /* glsl */ `
attribute vec3 iPos;
attribute vec4 iP;           // scale, phase, unused, tint (-1..0 white flash, >0 gold)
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
  const tm = toonMesh(model.geo, model.hull, { outlineColor: outline, outlineWidth: 0.07, hi: 0.8, dirK: 0.12 });
  scene.add(tm.group);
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
// Red horde
const DENS_VS = /* glsl */ `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const DENS_FS = /* glsl */ `
uniform float uFront; uniform float uTime; uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; uniform float uFogMax;
uniform vec3 uDent; uniform vec3 uGX; uniform float uDentMax;
varying vec3 vW;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec3 dx = (vec3(vW.x) - uGX) / 1.9;
  float dent = dot(uDent, exp(-dx * dx)) * uDentMax;
  float edge = uFront - dent - 0.12 * sin(vW.x * 2.7 + uTime * 1.3) - 0.08 * sin(vW.x * 6.1);
  if (vW.z > edge) discard;
  vec2 g = vec2(vW.x / 0.38, vW.z / 0.3);
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5;
  float r = length(f * vec2(1.0, 1.2));
  float k = h(cell);
  vec3 dark = vec3(0.42, 0.06, 0.08);
  vec3 red = vec3(0.86, 0.16, 0.15) * (0.85 + 0.15 * k);
  vec3 c = mix(red, dark, smoothstep(0.28, 0.46, r));
  float horn = step(0.82, k) * (1.0 - smoothstep(0.05, 0.1, length(f - vec2(0.18, -0.25))));
  c = mix(c, vec3(1.0, 0.88, 0.63), horn);
  float d = -vW.z;
  c = mix(c, uFogColor, clamp((d - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) * uFogMax);
  gl_FragColor = vec4(c, 1.0);
}`;

interface RSlot { x: number; z: number; j: number; ph: number; vis: boolean; row: number }

export class RedHorde {
  readonly hero: Crowd;
  readonly imp: Impostors;
  readonly density: THREE.Mesh;
  private readonly slots: RSlot[] = [];
  readonly rows: number;
  /** current front line (display z): everything with z < front is red */
  front = RED_FRONT0;
  /** sortie squad: count, gate index, progress 0..1 (march), alive */
  squad = { n: 0, gate: 1, t: 0, show: 0 };
  heroDrawn = 0;
  impDrawn = 0;
  poofs: { x: number; z: number }[] = [];

  constructor(gl: THREE.WebGLRenderer, pitch: number, root: THREE.Group) {
    const model = buildSoldier('red');
    this.hero = new Crowd(model, CAP.redHero + 40, { outlineColor: PAL.redOutline, outlineWidth: 0.07, bob: { freq: 7, amp: 0.07, tilt: 0.09 }, shadow: false });
    const tex = bakeSprite(gl, model, pitch, 0.95, 0.72, PAL.redOutline);
    this.imp = new Impostors(tex, CAP.redImp, 0.95, 0.72, { freq: 7, amp: 0.07 }, '#FFFFFF');
    root.add(this.hero.group, this.imp.mesh);
    // slots: hex grid, ragged jitter
    const dx = 0.38, dz = 0.3;
    let row = 0;
    for (let z = RED_FRONT0; z >= RED_BACK - 1e-6; z -= dz, row++) {
      const off = row % 2 ? dx / 2 : 0;
      for (let x = -INNER_HALF + 0.22 + off; x <= INNER_HALF - 0.2; x += dx) {
        this.slots.push({ x: x + (Math.random() - 0.5) * 0.06, z: z + (Math.random() - 0.5) * 0.05, j: Math.random(), ph: Math.random() * 6.28, vis: true, row });
      }
    }
    this.rows = row;
    // density field quad under the whole courtyard
    const dg = new THREE.PlaneGeometry(INNER_HALF * 2, RED_FRONT0 - CASTLE_Z + 0.4);
    dg.rotateX(-Math.PI / 2);
    dg.translate(0, 0.012, (RED_FRONT0 + CASTLE_Z) / 2 + 0.2);
    const dm = new THREE.ShaderMaterial({
      vertexShader: DENS_VS, fragmentShader: DENS_FS,
      uniforms: {
        uFront: { value: RED_FRONT0 }, uTime: shared.uTime, uFogColor: shared.uFogColor, uFogNear: shared.uFogNear, uFogFar: shared.uFogFar, uFogMax: shared.uFogMax,
        uDent: { value: new THREE.Vector3() }, uGX: { value: new THREE.Vector3(CORR_X[0], CORR_X[1], CORR_X[2]) }, uDentMax: { value: DENT_MAX },
      },
    });
    this.density = new THREE.Mesh(dg, dm);
    this.density.renderOrder = -1;
    root.add(this.density);
  }

  get slotCount(): number { return this.slots.length; }

  static frontFor(R: number): number { return RED_BACK - 0.25 + Math.max(0, Math.min(1, R / RED0)) * (RED_FRONT0 + 0.2 - RED_BACK + 0.25); }

  /** smoothed push of the blue clump at each mouth (0..1): the red front is dented there (render only) */
  readonly dent = [0, 0, 0];
  /** red front at lateral position x (display z) */
  frontAt(x: number): number {
    let d = 0;
    for (let g = 0; g < 3; g++) { const u = (x - CORR_X[g]) / 1.9; d += this.dent[g] * Math.exp(-u * u); }
    return this.front - d * DENT_MAX;
  }

  update(R: number, time: number, contact: number, dentTarget: number[] = [0, 0, 0], dt = 1 / 60, heroRows = 15): void {
    const F = RedHorde.frontFor(R);
    this.front = F;
    for (let g = 0; g < 3; g++) this.dent[g] += (dentTarget[g] - this.dent[g]) * Math.min(1, dt * 0.9);
    const um = (this.density.material as THREE.ShaderMaterial).uniforms;
    um.uFront.value = R > 0 ? F - 0.15 : -99;
    (um.uDent.value as THREE.Vector3).set(this.dent[0], this.dent[1], this.dent[2]);
    let nh = 0, ni = 0;
    const heroDepth = heroRows * 0.3;
    this.poofs.length = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      const Fx = this.frontAt(s.x);
      const vis = R > 0 && s.z - s.j * 0.22 < Fx;
      if (!vis) { if (s.vis) this.poofs.push({ x: s.x, z: s.z }); s.vis = false; continue; }
      s.vis = true;
      const depth = Fx - s.z; // 0 at the front edge
      const frontRank = depth < 0.75;
      // front ranks fight: faster bob, white hit flashes where the blue touches
      let tint = 0, rate = 1, sq = 1;
      if (frontRank && contact > 0) {
        rate = 1.9;
        const hit = Math.sin(time * 9 + s.ph * 7 + s.x * 3);
        if (hit > 0.93) tint = -0.75;
        sq = 1 - 0.12 * Math.max(0, hit);
      }
      if (depth < heroDepth && nh < CAP.redHero) {
        this.hero.set(nh++, s.x, 0, s.z, RED_SCALE, s.ph, (s.j - 0.5) * 0.6, tint, sq, rate);
      } else if (ni < CAP.redImp) {
        this.imp.set(ni++, s.x, 0, s.z, RED_SCALE, s.ph, depth > 3.5 ? -2.3 : 0);
      }
    }
    // sortie squad standing in a gate mouth (marches out of the carpet front)
    const q = this.squad;
    if (q.show > 0.01 && q.n > 0) {
      const gx = CORR_X[q.gate];
      for (let k = 0; k < q.n && nh < this.hero.capacity; k++) {
        const c = k % 5, r = Math.floor(k / 5);
        const tx = gx + (c - 2) * 0.55 + (r % 2) * 0.2, tz = GATE_Z + 0.35 + r * 0.42;
        const sx = gx + (c - 2) * 0.5, sz = F + 0.1;
        const u = Math.min(1, q.t);
        const e = u * u * (3 - 2 * u);
        this.hero.set(nh++, sx + (tx - sx) * e, 0, sz + (tz - sz) * e, RED_SCALE * 1.08, k * 1.7, 0, Math.sin(time * 8 + k) > 0.9 ? -0.6 : 0, 1, 1.6);
      }
    }
    this.hero.commit(nh);
    this.imp.commit(ni);
    this.heroDrawn = nh;
    this.impDrawn = ni;
  }
}

// ------------------------------------------------------------------------------------------------
// Blue army: slot field in front of the red carpet (layer 0) and a wave of stacked layers in the flood.
interface BSlot { x: number; y: number; z: number; layer: number; order: number; agent: number; gate: number }
interface Agent {
  slot: number; x: number; y: number; z: number; x0: number; y0: number; z0: number;
  t: number; dur: number; arc: number; ph: number; alive: boolean;
}
export interface Shot { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; lane: number; landed: boolean; ph: number; dead: boolean }

const DX = 0.4, DZ = 0.34;
export const BLUE_GAP = 0.34;
export const DENT_MAX = 1.15;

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
  readonly shots: Shot[] = [];
  heroDrawn = 0; midDrawn = 0; impDrawn = 0;
  /** drawn army agents (not counting the stream) */
  armyDrawn = 0;
  /** gate weights for where new bodies come from (L, C, R) */
  source = [0, 1, 0];
  /** flood mode: arrivals arc high over the crowd (fountains out of the mouths) */
  flood = false;
  /** front-rank losses this frame (positions) for clash particles */
  losses: { x: number; y: number; z: number }[] = [];
  arrivals: { gate: number; n: number }[] = [];
  private rng = 1;

  constructor(gl: THREE.WebGLRenderer, pitch: number, root: THREE.Group) {
    const model = buildSoldier('blue');
    this.hero = new Crowd(model, CAP.blueHero, { outlineColor: PAL.navy, outlineWidth: 0.07, bob: { freq: 12, amp: 0.12, tilt: 0.12 }, shadow: { alpha: 0.25 } });
    this.mid = new Crowd(buildMidSoldier(false), CAP.blueMid, { outlineColor: PAL.navy, bob: { freq: 12, amp: 0.1, tilt: 0.1 }, shadow: false });
    this.mid.showOutline(false);
    const tex = bakeSprite(gl, model, pitch, 1.0, 0.75, PAL.navy);
    this.imp = new Impostors(tex, CAP.blueImp, 1.0, 0.75, { freq: 12, amp: 0.1 }, '#FFC93C');
    root.add(this.hero.group, this.mid.group, this.imp.mesh);
    // layer 0: courtyard + gate row strip; upper layers offset by half a cell
    for (let layer = 0; layer < 4; layer++) {
      const off = layer % 2 ? DX / 2 : 0;
      let row = 0;
      for (let z = GATE_Z + 0.25 - (layer ? DZ / 2 : 0); z >= RED_BACK - 0.2; z -= DZ, row++) {
        const roff = row % 2 ? DX / 2 : 0;
        for (let x = -INNER_HALF + 0.24 + off * 0.5 + roff; x <= INNER_HALF - 0.22; x += DX) {
          // nearest gate decides the arrival mouth
          let gate = 1, gd = 1e9;
          for (let g = 0; g < 3; g++) { const d = Math.abs(x - CORR_X[g]); if (d < gd) { gd = d; gate = g; } }
          // near the gate row, keep the corridor mouths clear of the inner wall pillars
          if (z > GATE_Z - 0.25 && Math.abs(Math.abs(x) - 2.15) < 0.55) continue;
          this.slots.push({ x: x + (this.rand() - 0.5) * 0.08, y: layer * 0.3, z: z + (this.rand() - 0.5) * 0.06, layer, order: 0, agent: -1, gate });
        }
      }
    }
    // fill order: layer first, then nearest the gate row, preferring the mouths
    const score = (s: BSlot) => s.layer * 1000 + (GATE_Z - s.z) + 0.12 * Math.abs(s.x - CORR_X[s.gate]);
    const idx = this.slots.map((_, i) => i).sort((a, b) => score(this.slots[a]) - score(this.slots[b]));
    idx.forEach((si, o) => { this.slots[si].order = o; this.order.push(si); });
    // per-mouth orders: each pouring gate grows its own clump (a half-disc around the mouth)
    for (let g = 0; g < 3; g++) {
      const sg = (q: BSlot) => q.layer * 1000 + Math.hypot((q.x - CORR_X[g]) * 0.8, q.z - (GATE_Z + 0.1));
      this.gOrder.push(this.slots.map((_, i) => i).sort((p, q) => sg(this.slots[p]) - sg(this.slots[q])));
    }
  }

  private rand(): number { this.rng = (this.rng * 16807) % 2147483647; return (this.rng - 1) / 2147483646; }

  reset(): void {
    for (const s of this.slots) s.agent = -1;
    this.agents.length = 0;
    this.free.length = 0;
    this.shots.length = 0;
  }

  /** drawn bodies for a counted army A (one drawn body stands for more once the field fills) */
  static drawnFor(A: number): number {
    if (A <= 320) return Math.round(A);
    return Math.min(3600, Math.round(320 + (A - 320) * 0.24));
  }

  /** red front at lateral x (from the per-frame table) */
  private frontOf(x: number): number {
    const k = Math.max(0, Math.min(64, Math.round(((x + 6.5) / 13) * 64)));
    return this.frontTab[k];
  }

  private valid(s: BSlot, layers: number): boolean {
    if (s.layer >= layers) return false;
    const d = s.z - this.frontOf(s.x); // distance in front of the red front (positive)
    if (d < BLUE_GAP) return false;
    if (s.layer === 0) return true;
    const crest = [99, 2.6, 1.4, 0.7][s.layer];
    return d < crest + BLUE_GAP;
  }

  private gateMouth(g: number): [number, number, number] {
    return [CORR_X[g] + (this.rand() - 0.5) * 2.2, 0.2, GATE_Z + 0.1 - this.rand() * 0.3];
  }

  /** a mouth chosen by the pour weights */
  private pickGate(): number {
    const w = this.source;
    const tot = w[0] + w[1] + w[2];
    if (tot <= 0) return 1;
    let r = this.rand() * tot;
    for (let g = 0; g < 3; g++) { r -= w[g]; if (r <= 0) return g; }
    return 1;
  }

  private spawnInto(si: number, g: number, fromPos?: [number, number, number]): void {
    const s = this.slots[si];
    const p = fromPos ?? this.gateMouth(g);
    let ai: number;
    if (this.free.length) ai = this.free.pop() as number;
    else { ai = this.agents.length; this.agents.push({ slot: -1, x: 0, y: 0, z: 0, x0: 0, y0: 0, z0: 0, t: 0, dur: 1, arc: 0, ph: 0, alive: false }); }
    const a = this.agents[ai];
    const dist = Math.hypot(s.x - p[0], s.z - p[2]);
    a.slot = si; a.alive = true;
    a.x0 = p[0]; a.y0 = p[1]; a.z0 = p[2];
    a.x = p[0]; a.y = p[1]; a.z = p[2];
    a.t = 0; a.dur = 0.28 + dist * 0.085 + this.rand() * 0.15; a.arc = (fromPos ? 0.25 : this.flood ? 0.9 + dist * 0.16 : 0.35 + dist * 0.06) + s.y * 0.6;
    a.ph = this.rand() * 6.28;
    s.agent = ai;
    if (!fromPos) this.arrivals.push({ gate: g, n: 1 });
  }

  private kill(ai: number, puff: boolean): void {
    const a = this.agents[ai];
    if (!a.alive) return;
    if (puff) this.losses.push({ x: a.x, y: a.y, z: a.z });
    if (a.slot >= 0) this.slots[a.slot].agent = -1;
    a.alive = false; a.slot = -1;
    this.free.push(ai);
  }

  /** first free valid slot in a mouth's order (-1 = none) */
  private firstFree(g: number, layers: number): number {
    const o = this.gOrder[g];
    for (let k = 0; k < o.length; k++) {
      const s = this.slots[o[k]];
      if (s.layer >= layers) return -1;
      if (s.agent < 0 && this.valid(s, layers)) return o[k];
    }
    return -1;
  }

  /**
   * One frame. A = counted blue army; frontAt = red front z at lateral x; churn = bodies per second that die at the
   * front and pour in again from the mouths (the visible flow when the field is full).
   */
  update(dt: number, A: number, frontAt: (x: number) => number, churn: number, time: number, redAlive: boolean): void {
    this.losses.length = 0;
    this.arrivals.length = 0;
    for (let k = 0; k <= 64; k++) this.frontTab[k] = redAlive ? frontAt(-6.5 + (13 * k) / 64) : -99;
    const layers = A < 700 ? 1 : A < 2600 ? 2 : 4;
    const target = BlueArmy.drawnFor(A);
    // 1. agents whose slot became invalid die (front contact) or are freed
    let alive = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.alive) continue;
      const s = this.slots[a.slot];
      if (!this.valid(s, layers)) { this.kill(i, s.z - this.frontOf(s.x) < BLUE_GAP); continue; }
      alive++;
    }
    // 2. too many: the front ranks fall first
    if (alive > target) {
      let extra = alive - target;
      for (let k = this.order.length - 1; k >= 0 && extra > 0; k--) {
        const s = this.slots[this.order[k]];
        if (s.agent >= 0 && s.layer === 0 && s.z - this.frontOf(s.x) < 1.2) { this.kill(s.agent, true); extra--; }
      }
      for (let k = this.order.length - 1; k >= 0 && extra > 0; k--) {
        const s = this.slots[this.order[k]];
        if (s.agent >= 0) { this.kill(s.agent, false); extra--; }
      }
      alive = target;
    }
    // 3. churn at the front (combat), refilled from the mouths below
    let ch = churn * dt + (this.rand() < (churn * dt) % 1 ? 1 : 0);
    ch = Math.floor(ch);
    if (ch > 0 && redAlive) {
      for (let k = 0; k < 60 && ch > 0; k++) {
        const si = this.order[Math.floor(this.rand() * this.order.length)];
        const s = this.slots[si];
        if (s.agent >= 0 && s.z - this.frontOf(s.x) < BLUE_GAP + 0.5) { this.kill(s.agent, true); alive--; ch--; }
      }
    }
    // 4. new bodies pour from the mouths into each mouth's nearest free slot (limited per frame: the pour is visible)
    let budget = Math.max(6, Math.round(dt * (A < 400 ? 160 : 900)));
    while (alive < target && budget > 0) {
      let g = this.pickGate();
      let si = this.firstFree(g, layers);
      for (let k = 1; k < 3 && si < 0; k++) { g = (g + k) % 3; if (this.source[g] > 0) si = this.firstFree(g, layers); }
      if (si < 0) si = this.firstFree(1, layers);
      if (si < 0) break;
      this.spawnInto(si, g);
      alive++; budget--;
    }
    // 5. field full: pull bodies from the back of the order into better free slots (the crowd advances)
    let lastOcc = this.order.length - 1;
    let moved = 0;
    for (let k = 0; k < this.order.length && moved < 10; k++) {
      const si = this.order[k];
      const s = this.slots[si];
      if (s.agent >= 0 || !this.valid(s, layers)) continue;
      while (lastOcc > k && this.slots[this.order[lastOcc]].agent < 0) lastOcc--;
      if (lastOcc <= k) break;
      const from = this.slots[this.order[lastOcc]];
      const a = this.agents[from.agent];
      const pos: [number, number, number] = [a.x, a.y, a.z];
      this.kill(from.agent, false);
      this.spawnInto(si, from.gate, pos);
      moved++;
    }
    this.armyDrawn = alive;
    // 5. integrate agents, assign tiers
    let nh = 0, nm = 0, ni = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.alive) continue;
      const s = this.slots[a.slot];
      let arriving = false;
      if (a.t < 1) {
        a.t = Math.min(1, a.t + dt / a.dur);
        const u = a.t, e = 1 - (1 - u) * (1 - u);
        a.x = a.x0 + (s.x - a.x0) * e;
        a.z = a.z0 + (s.z - a.z0) * e;
        a.y = a.y0 + (s.y - a.y0) * u + Math.sin(u * Math.PI) * a.arc;
        arriving = a.t < 1;
      } else {
        // jostle in place
        a.x = s.x + Math.sin(time * 1.7 + a.ph) * 0.04;
        a.z = s.z + Math.cos(time * 1.3 + a.ph) * 0.04;
        a.y = s.y;
      }
      const nearFront = redAlive && s.z - this.frontOf(s.x) < BLUE_GAP + 0.75 && s.layer === 0;
      const rate = nearFront ? 1.6 : 1;
      if ((arriving || nearFront || (s.layer === 0 && s.z > GATE_Z - 1.0)) && nh < CAP.blueHero) {
        this.hero.set(nh++, a.x, a.y, a.z, BLUE_SCALE, a.ph, 0, 0, 1, rate);
      } else if (s.layer <= 1 && nm < CAP.blueMid) {
        this.mid.set(nm++, a.x, a.y, a.z, BLUE_SCALE, a.ph, 0, 0, 1, rate);
      } else if (ni < CAP.blueImp) {
        this.imp.set(ni++, a.x, a.y, a.z, BLUE_SCALE, a.ph, 0);
      } else if (nm < CAP.blueMid) {
        this.mid.set(nm++, a.x, a.y, a.z, BLUE_SCALE, a.ph, 0, 0, 1, rate);
      }
    }
    // 6. stream bodies (hero tier)
    for (const sh of this.shots) {
      if (sh.dead) continue;
      if (nh >= CAP.blueHero) break;
      this.hero.set(nh++, sh.x, sh.y, sh.z, BLUE_SCALE * 1.05, sh.ph, 0, 0, 1, 1.4);
    }
    this.hero.commit(nh);
    this.mid.commit(nm);
    this.imp.commit(ni);
    this.heroDrawn = nh; this.midDrawn = nm; this.impDrawn = ni;
  }
}
