// One instanced particle pool (GDD 13.1: <= 600 live): camera-facing billboards simulated on the CPU.
// Shapes: puff, sparkle, confetti, plus, chunk, flake, needle, ember. Plus `Trails`: gold streaks behind
// golden knights and FEVER bodies (one more draw).
import * as THREE from 'three';

export const PK = { Puff: 0, Spark: 1, Confetti: 2, Plus: 3, Chunk: 4, Flake: 5, Needle: 6, Ember: 7, Zzz: 8 } as const;
export type PKind = (typeof PK)[keyof typeof PK];

const VS = /* glsl */ `
attribute vec3 iPos; attribute vec4 iCol; attribute vec3 iSRK; // size, rotation, kind
varying vec2 vUv; varying vec4 vCol; varying float vKind;
void main() {
  vUv = uv * 2.0 - 1.0; vCol = iCol; vKind = iSRK.z;
  float c = cos(iSRK.y), s = sin(iSRK.y);
  vec2 q = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * iSRK.x;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 w = iPos + right * q.x + up * q.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const FS = /* glsl */ `
varying vec2 vUv; varying vec4 vCol; varying float vKind;
void main() {
  float r = length(vUv);
  float a = 0.0; vec3 c = vCol.rgb;
  int k = int(vKind + 0.5);
  if (k == 0) { a = 1.0 - smoothstep(0.35, 1.0, r); c = mix(c, c * 0.88, smoothstep(0.0, 0.9, vUv.y * -1.0 + 0.2)); }
  else if (k == 1) { float st = max(1.0 - smoothstep(0.0, 0.22, abs(vUv.x)) , 1.0 - smoothstep(0.0, 0.22, abs(vUv.y))) * (1.0 - smoothstep(0.55, 1.0, r)); a = max(st, 1.0 - smoothstep(0.1, 0.42, r)); c = mix(c, vec3(1.0), 1.0 - smoothstep(0.0, 0.35, r)); }
  else if (k == 2) { a = step(abs(vUv.x), 0.85) * step(abs(vUv.y), 0.5); }
  else if (k == 3) { a = max(step(abs(vUv.x), 0.25) * step(abs(vUv.y), 0.8), step(abs(vUv.y), 0.25) * step(abs(vUv.x), 0.8)); }
  else if (k == 4) { a = 1.0 - smoothstep(0.86, 0.94, r); c = mix(c, vec3(0.08, 0.14, 0.29), smoothstep(0.66, 0.8, r)); c = mix(c, vec3(1.0), (1.0 - smoothstep(0.0, 0.4, length(vUv - vec2(-0.3, 0.3)))) * 0.5); }
  else if (k == 5) { a = 1.0 - smoothstep(0.3, 0.9, r); }
  else if (k == 6) { a = step(abs(vUv.x), 0.18) * (1.0 - smoothstep(0.7, 1.0, abs(vUv.y))); }
  else if (k == 8) { // a "Z": two bars and a diagonal, navy rim for contrast on snow
    float bar = max(step(abs(vUv.y - 0.62), 0.2) * step(abs(vUv.x), 0.72), step(abs(vUv.y + 0.62), 0.2) * step(abs(vUv.x), 0.72));
    float dia = step(abs(vUv.x - vUv.y * 0.95), 0.24) * step(abs(vUv.y), 0.7);
    float fill = max(bar, dia);
    float rim = max(max(step(abs(vUv.y - 0.62), 0.34) * step(abs(vUv.x), 0.86), step(abs(vUv.y + 0.62), 0.34) * step(abs(vUv.x), 0.86)), step(abs(vUv.x - vUv.y * 0.95), 0.38) * step(abs(vUv.y), 0.84));
    a = rim; c = mix(vec3(0.08, 0.14, 0.29), c, fill);
  }
  else { a = 1.0 - smoothstep(0.1, 0.8, r); c = mix(c, vec3(1.0, 0.95, 0.6), 1.0 - smoothstep(0.0, 0.3, r)); }
  a *= vCol.a;
  if (a < 0.01) discard;
  gl_FragColor = vec4(c, a);
}`;

export interface PSpawn {
  x: number; y: number; z: number;           // display space
  vx?: number; vy?: number; vz?: number;
  g?: number;          // gravity (u/s^2, positive = down)
  drag?: number;       // per second
  life: number;
  size: number; grow?: number;                // grow: size multiplier at end of life
  color: string | THREE.Color; alpha?: number;
  kind: PKind; rot?: number; spin?: number;
  fadeIn?: number;
  sway?: number;       // lateral sway amplitude (flakes / needles)
}

export class Particles {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  /** live cap (safety valve can lower it) */
  cap: number;
  private n = 0;
  private readonly P: Float32Array;   // x y z vx vy vz
  private readonly Q: Float32Array;   // life age g drag size grow rot spin sway fadeIn alpha seed
  private readonly C: Float32Array;   // r g b kind
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aCol: THREE.InstancedBufferAttribute;
  private readonly aSRK: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly c = new THREE.Color();

  constructor(capacity = 600) {
    this.capacity = capacity;
    this.cap = capacity;
    this.P = new Float32Array(capacity * 6);
    this.Q = new Float32Array(capacity * 12);
    this.C = new Float32Array(capacity * 4);
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setIndex(base.index);
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.geo.setAttribute('uv', base.getAttribute('uv'));
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSRK = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iCol', this.aCol);
    this.geo.setAttribute('iSRK', this.aSRK);
    this.geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }

  get live(): number { return this.n; }

  spawn(s: PSpawn): void {
    if (this.n >= this.cap) return;
    const i = this.n++;
    const p = i * 6, q = i * 12, c = i * 4;
    this.P[p] = s.x; this.P[p + 1] = s.y; this.P[p + 2] = s.z;
    this.P[p + 3] = s.vx ?? 0; this.P[p + 4] = s.vy ?? 0; this.P[p + 5] = s.vz ?? 0;
    this.Q[q] = s.life; this.Q[q + 1] = 0; this.Q[q + 2] = s.g ?? 0; this.Q[q + 3] = s.drag ?? 0;
    this.Q[q + 4] = s.size; this.Q[q + 5] = s.grow ?? 1; this.Q[q + 6] = s.rot ?? 0; this.Q[q + 7] = s.spin ?? 0;
    this.Q[q + 8] = s.sway ?? 0; this.Q[q + 9] = s.fadeIn ?? 0; this.Q[q + 10] = s.alpha ?? 1; this.Q[q + 11] = Math.random() * 6.28;
    this.c.set(s.color as THREE.ColorRepresentation);
    this.C[c] = this.c.r; this.C[c + 1] = this.c.g; this.C[c + 2] = this.c.b; this.C[c + 3] = s.kind;
  }

  /** radial burst helper */
  burst(n: number, base: Omit<PSpawn, 'vx' | 'vy' | 'vz'>, speed: number, up = 1, spread = 1): void {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2, sp = speed * (0.4 + Math.random() * 0.8);
      this.spawn({ ...base, vx: Math.cos(a) * sp * spread, vy: up * speed * (0.5 + Math.random() * 0.8), vz: Math.sin(a) * sp * spread * 0.8, rot: Math.random() * 6.28 });
    }
  }

  clear(): void { this.n = 0; this.geo.instanceCount = 0; }

  update(dt: number, ground = 0): void {
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const p = i * 6, q = i * 12, c = i * 4;
      const age = this.Q[q + 1] + dt;
      if (age >= this.Q[q]) continue;
      // keep: compact into slot w
      if (w !== i) {
        this.P.copyWithin(w * 6, p, p + 6);
        this.Q.copyWithin(w * 12, q, q + 12);
        this.C.copyWithin(w * 4, c, c + 4);
      }
      const P = w * 6, Q = w * 12;
      this.Q[Q + 1] = age;
      const drag = Math.max(0, 1 - this.Q[Q + 3] * dt);
      this.P[P + 3] *= drag; this.P[P + 5] *= drag;
      this.P[P + 4] = this.P[P + 4] * drag - this.Q[Q + 2] * dt;
      const sway = this.Q[Q + 8];
      this.P[P] += (this.P[P + 3] + (sway ? Math.sin(age * 2.2 + this.Q[Q + 11]) * sway : 0)) * dt;
      this.P[P + 1] += this.P[P + 4] * dt;
      this.P[P + 2] += this.P[P + 5] * dt;
      if (this.P[P + 1] < ground && this.Q[Q + 2] > 0) { this.P[P + 1] = ground; this.P[P + 4] *= -0.25; this.P[P + 3] *= 0.6; this.P[P + 5] *= 0.6; }
      this.Q[Q + 6] += this.Q[Q + 7] * dt;
      w++;
    }
    this.n = w;
    const ap = this.aPos.array as Float32Array, ac = this.aCol.array as Float32Array, as = this.aSRK.array as Float32Array;
    for (let i = 0; i < w; i++) {
      const P = i * 6, Q = i * 12, C = i * 4;
      const u = this.Q[Q + 1] / this.Q[Q];
      const fi = this.Q[Q + 9] > 0 ? Math.min(1, this.Q[Q + 1] / this.Q[Q + 9]) : 1;
      const fade = (u > 0.6 ? 1 - (u - 0.6) / 0.4 : 1) * fi;
      ap[i * 3] = this.P[P]; ap[i * 3 + 1] = this.P[P + 1]; ap[i * 3 + 2] = this.P[P + 2];
      ac[i * 4] = this.C[C]; ac[i * 4 + 1] = this.C[C + 1]; ac[i * 4 + 2] = this.C[C + 2]; ac[i * 4 + 3] = this.Q[Q + 10] * fade;
      as[i * 3] = this.Q[Q + 4] * (1 + (this.Q[Q + 5] - 1) * u); as[i * 3 + 1] = this.Q[Q + 6]; as[i * 3 + 2] = this.C[C + 3];
    }
    for (const a of [this.aPos, this.aCol, this.aSRK]) { a.clearUpdateRanges(); a.addUpdateRange(0, w * a.itemSize); a.needsUpdate = true; }
    this.geo.instanceCount = w;
    this.mesh.visible = w > 0;
  }
}

// ---------------------------------------------------------------------------------------------------
// Gold trails: flat streaks on the floor plane behind fast golden bodies (one instanced draw).
const TRAIL_VS = /* glsl */ `
attribute vec4 iT; // x, y, z (display), length
attribute float iW;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 w = vec3(iT.x + position.x * iW, iT.y, iT.z + (0.5 - position.y) * iT.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const TRAIL_FS = /* glsl */ `
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float ex = abs(vUv.x - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.2, 1.0, ex)) * pow(vUv.y, 1.6) * 0.75;
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.98, 0.85), (1.0 - ex) * vUv.y * 0.6), a);
}`;

export class Trails {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  private readonly aT: THREE.InstancedBufferAttribute;
  private readonly aW: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  count = 0;
  constructor(capacity = 400) {
    this.capacity = capacity;
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setIndex(base.index);
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.geo.setAttribute('uv', base.getAttribute('uv'));
    this.aT = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aW = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iT', this.aT);
    this.geo.setAttribute('iW', this.aW);
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      vertexShader: TRAIL_VS, fragmentShader: TRAIL_FS, transparent: true, depthWrite: false,
      uniforms: { uColor: { value: new THREE.Color('#FFC93C') } },
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }
  begin(): void { this.count = 0; }
  add(x: number, y: number, z: number, len: number, w: number): void {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    const a = this.aT.array as Float32Array;
    a[i * 4] = x; a[i * 4 + 1] = y; a[i * 4 + 2] = z; a[i * 4 + 3] = len;
    (this.aW.array as Float32Array)[i] = w;
  }
  end(): void {
    this.aT.clearUpdateRanges(); this.aT.addUpdateRange(0, this.count * 4); this.aT.needsUpdate = true;
    this.aW.clearUpdateRanges(); this.aW.addUpdateRange(0, this.count); this.aW.needsUpdate = true;
    this.geo.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
  }
}
