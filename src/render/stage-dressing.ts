// Per-stage dressing (GDD 13.2): props beside the arena, animated extras and ambient particles.
// S1 Meadow: bushes + snowballs, snowflakes. S2 Pine Forest: snowy pines + lantern posts (flicker 1 Hz),
// falling needles. S3 Ice Cave: glowing crystal clusters, drips, ice floor sheen. S4 Aurora Night: rocks,
// small pines, aurora ribbons (additive, scrolling), light snow. S5 Red Fortress: volcanic rocks with lava
// cracks, iron spikes, embers rising.
import * as THREE from 'three';
import { ZK } from './camera';
import { groundY, PAL } from './palette';
import { paint, paintBy, xf } from './geom';
import { PK, type Particles } from './particles';

const dz = (simZ: number) => -ZK * simZ;

function rng(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

/** prop slots beside the arena: [x, simZ] alternating sides, denser up-field */
function slots(n: number, seed: number): [number, number, number][] {
  const r = rng(seed);
  const out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1;
    const z = 3 + (i / n) * 19.5 + r() * 1.2;
    const x = side * (6.95 + r() * 1.3 + z * 0.03);
    out.push([x, z, r()]);
  }
  return out;
}

function pine(x: number, z: number, h: number, snowy: boolean, dark = false): THREE.BufferGeometry[] {
  const y0 = groundY(z), Z = dz(z);
  const g: THREE.BufferGeometry[] = [];
  g.push(paint(xf(new THREE.CylinderGeometry(0.09 * h, 0.12 * h, 0.4 * h, 6, 1), { p: [x, y0 + 0.2 * h, Z] }), '#7A4E2C', '#4A2E18'));
  const green = dark ? ['#24405A', '#14243A'] : ['#2F7A4E', '#1C4A34'];
  for (let k = 0; k < 3; k++) {
    const r = (0.62 - k * 0.15) * h, hh = 0.62 * h;
    const y = y0 + (0.42 + k * 0.38) * h + hh / 2;
    g.push(paint(xf(new THREE.ConeGeometry(r, hh, 8, 1), { p: [x, y, Z] }), green[0], green[1]));
    if (snowy) g.push(paint(xf(new THREE.ConeGeometry(r * 0.55, hh * 0.42, 8, 1), { p: [x, y + hh * 0.3, Z] }), PAL.white, '#C7D6EF'));
  }
  return g;
}

function crystal(x: number, z: number, h: number, a: number, col: string, sh: string): THREE.BufferGeometry {
  const c = new THREE.CylinderGeometry(0.0, 0.16 * h, 0.35 * h, 6, 1);
  const b = new THREE.CylinderGeometry(0.16 * h, 0.18 * h, 0.9 * h, 6, 1);
  xf(c, { p: [0, 0.9 * h + 0.175 * h, 0] });
  xf(b, { p: [0, 0.45 * h, 0] });
  const parts = [paintBy(b, (p) => (p.y > 0.7 * h ? ['#E8FFFF', sh, 0.5] : [col, sh, 0.35])), paint(c, '#E8FFFF', sh, 0.55)];
  for (const p of parts) xf(p, { r: [a * 0.4, a, a * 0.5], p: [x, groundY(z) - 0.05, dz(z)] });
  return parts[0].index && parts[1].index ? mergePair(parts[0], parts[1]) : parts[0];
}
function mergePair(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  // tiny local merge to keep crystal() returning one geometry
  const out = new THREE.BufferGeometry();
  const attrs = ['position', 'normal', 'aBase', 'aShade'];
  for (const k of attrs) {
    const A = a.getAttribute(k) as THREE.BufferAttribute, B = b.getAttribute(k) as THREE.BufferAttribute;
    const arr = new Float32Array(A.array.length + B.array.length);
    arr.set(A.array as Float32Array, 0); arr.set(B.array as Float32Array, A.array.length);
    out.setAttribute(k, new THREE.BufferAttribute(arr, A.itemSize));
  }
  const ia = a.index!.array, ib = b.index!.array, off = a.getAttribute('position').count;
  const idx = new Uint32Array(ia.length + ib.length);
  idx.set(ia, 0);
  for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + off;
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

function rock(x: number, z: number, r: number, col: string, sh: string, crack?: string): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const pos = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = Math.sin(v.x * 9.1 + v.y * 7.3 + v.z * 5.7) * 0.5 + 0.5;
    v.multiplyScalar(0.85 + k * 0.25);
    pos.setXYZ(i, v.x, v.y * 0.7, v.z);
  }
  xf(g, { p: [x, groundY(z) + r * 0.35, dz(z)] });
  return paintBy(g, (p) => (crack && Math.abs(Math.sin(p.x * 6 + p.z * 4)) < 0.12 ? [crack, '#B8401A', 0.8] : [col, sh]));
}

export function sideProps(id: number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const S = slots(16, 11 + id * 7);
  for (const [x, z, r] of S) {
    const y0 = groundY(z), Z = dz(z);
    if (id === 1) {
      if (r < 0.62) {
        const rr = 0.34 + r * 0.3;
        for (let k = 0; k < 3; k++) parts.push(paint(xf(new THREE.IcosahedronGeometry(rr * (k === 1 ? 1 : 0.75), 1), { p: [x + (k - 1) * rr * 0.75, y0 + rr * (k === 1 ? 0.75 : 0.55), Z + (k === 1 ? -0.05 : 0.08)] }), '#6CC655', '#3E8E3A'));
        parts.push(paint(xf(new THREE.SphereGeometry(rr * 0.55, 8, 5), { s: [1.4, 0.45, 1.1], p: [x, y0 + rr * 1.45, Z - 0.02] }), PAL.white, '#C7D6EF'));
      } else {
        const rr = 0.28 + r * 0.25;
        parts.push(paint(xf(new THREE.SphereGeometry(rr, 10, 7), { p: [x, y0 + rr * 0.8, Z] }), PAL.snow, PAL.snowSh));
      }
    } else if (id === 2) {
      if (r < 0.75) parts.push(...pine(x, z, 1.5 + r * 0.9, true));
      else { // lantern post
        parts.push(paint(xf(new THREE.CylinderGeometry(0.05, 0.06, 1.4, 6, 1), { p: [x, y0 + 0.7, Z] }), '#5A3A24', '#3A2414'));
        parts.push(paint(xf(new THREE.BoxGeometry(0.26, 0.3, 0.26), { p: [x, y0 + 1.5, Z] }), '#FFC46A', '#E08A2A', 0.9));
        parts.push(paint(xf(new THREE.ConeGeometry(0.22, 0.16, 4, 1), { r: [0, Math.PI / 4, 0], p: [x, y0 + 1.73, Z] }), '#3A2414', '#24160C'));
      }
    } else if (id === 3) {
      const n = 2 + Math.floor(r * 3);
      for (let k = 0; k < n; k++) parts.push(crystal(x + (k - n / 2) * 0.32, z + (k % 2) * 0.3, 1.0 + ((k * 7 + r * 10) % 3) * 0.35, (k - 1) * 0.28, k % 2 ? '#3EE6D8' : '#7FF3E8', '#1B6E7A'));
      if (r > 0.6) parts.push(rock(x + 0.5, z - 0.4, 0.35, '#9FD3E0', '#4E8EA6'));
    } else if (id === 4) {
      if (r < 0.45) parts.push(rock(x, z, 0.45 + r * 0.5, '#9AAAD0', '#55669C'), paint(xf(new THREE.SphereGeometry(0.38 + r * 0.3, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.1, 0.45, 1], p: [x, y0 + 0.45 + r * 0.35, Z] }), PAL.white, '#B8C8EE'));
      else parts.push(...pine(x, z, 1.1 + r * 0.7, true, true));
    } else {
      if (r < 0.7) parts.push(rock(x, z, 0.45 + r * 0.45, '#5A3530', '#2E1714', '#FF7A2A'));
      else for (let k = 0; k < 3; k++) parts.push(paint(xf(new THREE.ConeGeometry(0.1, 0.9, 4, 1), { r: [0, 0, (k - 1) * 0.25], p: [x + (k - 1) * 0.3, y0 + 0.45, Z] }), '#3A3030', '#1A1414'));
    }
  }
  return parts;
}

// ---------------------------------------------------------------------------------------------------
// Animated extras: S2 lantern glows (flicker 1 Hz), S4 aurora ribbons, S5 lava glow strip.
const GLOW_VS = /* glsl */ `attribute float aSeed; varying vec2 vUv; varying float vSeed;
void main(){ vUv = uv * 2.0 - 1.0; vSeed = aSeed;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 w = position + (right * vUv.x + up * vUv.y) * 0.75;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`;
const LANTERN_FS = /* glsl */ `uniform float uTime; uniform vec3 uColor; varying vec2 vUv; varying float vSeed;
void main(){ float r = length(vUv); float fl = 0.75 + 0.25 * sin(uTime * 6.283 + vSeed * 6.0) * sin(uTime * 2.7 + vSeed);
  float a = (1.0 - smoothstep(0.0, 1.0, r)) * 0.55 * fl; if (a < 0.01) discard; gl_FragColor = vec4(uColor, a); }`;
const AURORA_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const AURORA_FS = /* glsl */ `uniform float uTime; uniform vec3 uA; uniform vec3 uB; uniform float uSeed; varying vec2 vUv;
void main(){
  float x = vUv.x * 6.0 + uTime * 0.05 + uSeed;
  float curtain = 0.55 + 0.45 * sin(x * 3.1 + sin(x * 1.3) * 2.0);
  float band = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float rays = 0.6 + 0.4 * sin(vUv.x * 90.0 + uTime * 0.6 + uSeed * 3.0);
  float a = band * curtain * (0.75 + 0.25 * rays) * 0.95 * smoothstep(0.0, 0.1, vUv.x) * (1.0 - smoothstep(0.9, 1.0, vUv.x));
  vec3 c = mix(uA, uB, vUv.y);
  gl_FragColor = vec4(c * a, a);
}`;

/** n additive flickering glow sprites (lanterns, braziers) in one draw */
export function glowSprites(pts: [number, number, number][], color: string, time: THREE.IUniform, scale = 1): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  const pos: number[] = [], uv: number[] = [], seed: number[] = [], idx: number[] = [];
  pts.forEach(([x, y, z], i) => {
    pos.push(x, y, z, x, y, z, x, y, z, x, y, z);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    seed.push(i, i, i, i);
    const a = i * 4; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  });
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  geo.setIndex(idx);
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: GLOW_VS.replace('* 0.75', `* ${(0.75 * scale).toFixed(3)}`), fragmentShader: LANTERN_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uColor: { value: new THREE.Color(color) } } }));
  m.renderOrder = 6;
  m.frustumCulled = false;
  return m;
}

export function stageExtras(id: number, time: THREE.IUniform): THREE.Group {
  const g = new THREE.Group();
  if (id === 2) {
    // lantern glows at the lantern posts + a few on the far hills
    const S = slots(16, 11 + id * 7).filter((s) => s[2] >= 0.75);
    const pts: [number, number, number][] = S.map(([x, z]) => [x, groundY(z) + 1.5, dz(z)]);
    for (let i = 0; i < 6; i++) pts.push([-7 + i * 2.8, groundY(23.5) + 1.1 + (i % 2) * 0.5, dz(23.6)]);
    g.add(glowSprites(pts, '#FFB050', time));
  } else if (id === 4) {
    // two aurora ribbons hanging in the sky beyond the backdrop
    const mk = (a: string, b: string, z: number, y: number, seed: number, tilt: number) => {
      const geo = new THREE.PlaneGeometry(34, 5, 48, 1);
      const p = geo.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 0.22 + seed) * 2.2);
      const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        vertexShader: AURORA_VS, fragmentShader: AURORA_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uTime: time, uA: { value: new THREE.Color(a) }, uB: { value: new THREE.Color(b) }, uSeed: { value: seed } },
      }));
      m.position.set(0, y, dz(z));
      m.rotation.x = tilt;
      m.renderOrder = -2;
      return m;
    };
    g.add(mk('#5CFFB0', '#2E7CFF', 25.6, groundY(24) + 1.4, 0.0, -0.7), mk('#7A8CFF', '#5CFFB0', 27.5, groundY(24) + 3.4, 2.1, -0.75));
    // twinkling stars in the sky band
    const r = rng(77);
    const pts: [number, number, number][] = [];
    for (let i = 0; i < 36; i++) pts.push([(r() - 0.5) * 26, groundY(26) + 2.5 + r() * 6, dz(26 + r() * 3)]);
    g.add(glowSprites(pts, '#E8F0FF', time, 0.28));
  } else if (id === 5) {
    // lava glow strip under the backdrop fortress
    const geo = new THREE.PlaneGeometry(32, 3.2);
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      vertexShader: AURORA_VS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vUv; void main(){ float a = (1.0 - smoothstep(0.0, 1.0, abs(vUv.y - 0.35) * 2.2)) * (0.85 + 0.2 * sin(uTime * 2.0 + vUv.x * 9.0)); gl_FragColor = vec4(vec3(1.0, 0.42, 0.12) * a, a); }`,
      uniforms: { uTime: time },
    }));
    m.position.set(0, groundY(24) + 1.1, dz(24.3));
    m.rotation.x = -0.6;
    m.renderOrder = -2;
    g.add(m);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------------
/** ambient particles per stage (call every frame with presentation dt) */
export class Ambient {
  private acc = 0;
  constructor(private readonly id: number) {}
  emit(ps: Particles, dt: number): void {
    const rate = this.id === 5 ? 9 : this.id === 3 ? 4 : this.id === 2 ? 7 : 8;
    this.acc += dt * rate;
    while (this.acc >= 1) {
      this.acc -= 1;
      const x = (Math.random() - 0.5) * 16;
      const sz = -3 + Math.random() * 28;
      const Z = dz(sz);
      switch (this.id) {
        case 2: // needles + a little snow
          if (Math.random() < 0.5) ps.spawn({ x, y: 4 + Math.random() * 2, z: Z, vy: -0.9, life: 5, size: 0.22, color: '#3E7A4E', kind: PK.Needle, rot: Math.random() * 6, spin: 2.5, sway: 0.6, fadeIn: 0.4 });
          else ps.spawn({ x, y: 4 + Math.random() * 2, z: Z, vy: -0.6, life: 6, size: 0.14, color: '#FFFFFF', kind: PK.Flake, sway: 0.4, fadeIn: 0.5, alpha: 0.9 });
          break;
        case 3: // drips from the dark ceiling + crystal glints
          if (Math.random() < 0.5) ps.spawn({ x, y: 5, z: Z, vy: -1.5, g: 6, life: 1.4, size: 0.1, color: '#BDF4FF', kind: PK.Needle, fadeIn: 0.2 });
          else ps.spawn({ x: Math.sign(x || 1) * (7 + Math.random() * 1.5), y: 0.5 + Math.random() * 1.2, z: Z, life: 0.9, size: 0.3, grow: 0.2, color: '#BDFFF6', kind: PK.Spark });
          break;
        case 5: // embers rising
          ps.spawn({ x, y: 0.2, z: Z, vy: 0.9 + Math.random() * 0.8, life: 3.5, size: 0.12, grow: 0.4, color: Math.random() < 0.5 ? '#FF5A1F' : '#FFB030', kind: PK.Ember, sway: 0.5, fadeIn: 0.3 });
          break;
        default: // snowflakes
          ps.spawn({ x, y: 3.5 + Math.random() * 2.5, z: Z, vy: -0.55 - Math.random() * 0.3, life: 7, size: 0.13 + Math.random() * 0.06, color: '#FFFFFF', kind: PK.Flake, sway: 0.45, fadeIn: 0.6, alpha: 0.95 });
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------
/**
 * Per-stage fort-band props (GDD 13.2: scenery lives in the sky band and the fort band): static toon parts in
 * display coordinates (merged with the parapet by env.ts) + glow sprite points. zf = display z of the parapet's
 * up-field face. Decoration only; nothing here sits on a lane.
 */
export function fortDressing(id: number, zf: number): { parts: THREE.BufferGeometry[]; glows: [number, number, number][]; glowColor: string; glowScale: number } {
  const parts: THREE.BufferGeometry[] = [];
  const glows: [number, number, number][] = [];
  const zc = zf + 0.34, yTop = 0.9;
  const simZ = (zl: number) => -(zf + zl) / ZK; // sim z of a point zl display units in front of the parapet
  const X = [-3, 0, 3];
  let glowColor = '#FFB050', glowScale = 1;
  if (id === 1) {
    // daisies in snow pots on the parapet + two sheep on the courtyard
    for (const x of X) {
      parts.push(paint(xf(new THREE.CylinderGeometry(0.26, 0.2, 0.28, 7, 1), { p: [x, yTop + 0.14, zc] }), '#C99A6A', '#8A5E3A'));
      parts.push(paint(xf(new THREE.CylinderGeometry(0.045, 0.045, 0.6, 5, 1), { p: [x, yTop + 0.55, zc] }), '#4FAE4A', '#2E7A34'));
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        parts.push(paint(xf(new THREE.SphereGeometry(0.15, 6, 4), { s: [1, 0.5, 1], p: [x + Math.cos(a) * 0.28, yTop + 0.9, zc + Math.sin(a) * 0.28] }), PAL.white, '#D5E0F5'));
      }
      parts.push(paint(xf(new THREE.SphereGeometry(0.21, 7, 5), { s: [1, 0.7, 1], p: [x, yTop + 0.92, zc] }), '#FFD84A', '#E0A81C'));
    }
    for (const [x, zl, f] of [[-4.2, 2.5, 1], [4.7, 2.3, -1]] as const) {
      const z = zf + zl;
      const before = parts.length;
      parts.push(paint(xf(new THREE.SphereGeometry(0.4, 8, 6), { s: [1.25, 0.85, 1], p: [x, 0.38, z] }), PAL.white, '#CFDAF0'));
      for (const [dx, dz2] of [[-0.3, -0.12], [0.3, -0.12], [0, -0.28], [-0.12, 0.2], [0.18, 0.18]]) parts.push(paint(xf(new THREE.SphereGeometry(0.22, 6, 4), { p: [x + dx, 0.5, z + dz2] }), PAL.white, '#CFDAF0'));
      parts.push(paint(xf(new THREE.SphereGeometry(0.19, 7, 5), { p: [x + f * 0.05, 0.4, z + 0.42] }), '#3B3B4F', '#1E1E2C'));
      for (const e of [-1, 1]) parts.push(paint(xf(new THREE.SphereGeometry(0.06, 5, 3), { p: [x + e * 0.2 + f * 0.05, 0.47, z + 0.5] }), '#3B3B4F', '#1E1E2C'));
      for (const e of [-1, 1]) parts.push(paint(xf(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 5, 1), { p: [x + e * 0.24, 0.1, z + 0.12] }), '#3B3B4F', '#1E1E2C'));
      for (const g of parts.slice(before)) { xf(g, { p: [-x, 0, -z] }); xf(g, { s: [1.45, 1.45, 1.45] }); xf(g, { p: [x, 0, z] }); }
    }
  } else if (id === 2) {
    for (const x of X) {
      parts.push(paint(xf(new THREE.CylinderGeometry(0.06, 0.07, 0.85, 6, 1), { p: [x, yTop + 0.42, zc] }), '#5A3A24', '#3A2414'));
      parts.push(paint(xf(new THREE.BoxGeometry(0.42, 0.46, 0.42), { p: [x, yTop + 1.05, zc] }), '#FFC46A', '#E08A2A', 0.9));
      parts.push(paint(xf(new THREE.ConeGeometry(0.2, 0.2, 4, 1), { r: [0, Math.PI / 4, 0], p: [x, yTop + 1.4, zc - 0.12] }), '#9A5A30', '#6A3A1C'));
      glows.push([x, yTop + 1.05, zc + 0.25]);
    }
    for (const x of [-6.3, 6.3]) parts.push(...pine(x, simZ(1.2), 0.95, true));
  } else if (id === 3) {
    glowColor = '#3EE6D8';
    for (const [x, h, a] of [[-3, 0.95, -0.2], [0, 1.1, 0.15], [3, 0.95, 0.25]] as const) {
      const c = crystal(x, simZ(-0.34), h, a, '#3EE6D8', '#1B6E7A');
      parts.push(xf(c, { p: [0, yTop + 0.02, 0] }));
      glows.push([x, yTop + 0.5, zc + 0.3]);
    }
    for (const [x, zl, h, a] of [[-6.1, 1.0, 1.5, 0.2], [-5.4, 1.7, 1.0, -0.3], [6.1, 1.0, 1.5, -0.2], [5.4, 1.7, 1.0, 0.3]] as const) {
      parts.push(crystal(x, simZ(zl), h, a, '#7FF3E8', '#1B6E7A'));
      glows.push([x, 0.5, zf + zl]);
    }
  } else if (id === 4) {
    glowColor = '#BFD6FF';
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.26 : 0.6, a = Math.PI / 2 + (i * Math.PI) / 5; const px = Math.cos(a) * r, py = Math.sin(a) * r; if (i) star.lineTo(px, py); else star.moveTo(px, py); }
    for (const x of X) {
      parts.push(paint(xf(new THREE.CylinderGeometry(0.06, 0.07, 0.8, 6, 1), { p: [x, yTop + 0.4, zc] }), '#8FA3C8', '#5E6F96'));
      const st = new THREE.ExtrudeGeometry(star, { depth: 0.1, bevelEnabled: false });
      xf(st, { p: [0, 0, -0.05] });
      xf(st, { r: [-0.6, 0, 0], p: [x, yTop + 1.1, zc] });
      parts.push(paint(st, '#FFF1B0', '#E8C66A', 0.85));
      glows.push([x, yTop + 1.1, zc + 0.2]);
    }
    for (const x of [-6.3, 6.3]) parts.push(...pine(x, simZ(1.2), 0.95, true, true));
  } else {
    glowColor = '#FF6A20'; glowScale = 1.35;
    for (const x of X) {
      parts.push(paint(xf(new THREE.CylinderGeometry(0.07, 0.09, 0.55, 6, 1), { p: [x, yTop + 0.28, zc] }), '#2A1A18', '#120A08'));
      parts.push(paint(xf(new THREE.CylinderGeometry(0.46, 0.27, 0.32, 8, 1, true), { p: [x, yTop + 0.65, zc] }), '#3A2A28', '#1A100E'));
      parts.push(paint(xf(new THREE.ConeGeometry(0.34, 0.85, 6, 1), { p: [x, yTop + 1.1, zc] }), '#FF7A2A', '#FF5A1F', 1));
      parts.push(paint(xf(new THREE.ConeGeometry(0.17, 0.55, 5, 1), { p: [x, yTop + 1.0, zc] }), '#FFD070', '#FFB030', 1));
      glows.push([x, yTop + 1.0, zc + 0.25]);
    }
    for (let i = -7; i <= 7; i++) parts.push(paint(xf(new THREE.ConeGeometry(0.12, 0.5, 4, 1), { p: [i * 1.5 - 0.08, 1.1, zc - 0.02] }), '#3A2A28', '#1A100E'));
  }
  return { parts, glows, glowColor, glowScale };
}
