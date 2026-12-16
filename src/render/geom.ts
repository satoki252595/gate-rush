// Geometry helpers for the toon pipeline: every toon mesh carries per-vertex `aBase` (lit colour) and
// `aShade` (rgb = shadow colour, a = emissive 0..1) so one material renders any palette exactly.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Col = string | number | THREE.Color;
const cA = new THREE.Color();
const cB = new THREE.Color();

export function col(c: Col): THREE.Color {
  return c instanceof THREE.Color ? c.clone() : new THREE.Color(c as THREE.ColorRepresentation);
}

/** Strip everything except position + normal (uv etc. would break merging). */
function strip(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const k of Object.keys(g.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'aBase' && k !== 'aShade' && k !== 'aFlap') g.deleteAttribute(k);
  }
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  return g;
}

/** Paint a whole geometry with one base / shade colour. */
export function paint(g: THREE.BufferGeometry, base: Col, shade: Col, emissive = 0): THREE.BufferGeometry {
  strip(g);
  const n = g.getAttribute('position').count;
  const b = new Float32Array(n * 3);
  const s = new Float32Array(n * 4);
  cA.set(col(base));
  cB.set(col(shade));
  for (let i = 0; i < n; i++) {
    b[i * 3] = cA.r; b[i * 3 + 1] = cA.g; b[i * 3 + 2] = cA.b;
    s[i * 4] = cB.r; s[i * 4 + 1] = cB.g; s[i * 4 + 2] = cB.b; s[i * 4 + 3] = emissive;
  }
  g.setAttribute('aBase', new THREE.BufferAttribute(b, 3));
  g.setAttribute('aShade', new THREE.BufferAttribute(s, 4));
  return g;
}

/** Paint per vertex with a callback (position in the geometry's current space). */
export function paintBy(
  g: THREE.BufferGeometry,
  fn: (p: THREE.Vector3, i: number) => [Col, Col, number?],
): THREE.BufferGeometry {
  strip(g);
  const pos = g.getAttribute('position');
  const n = pos.count;
  const b = new Float32Array(n * 3);
  const s = new Float32Array(n * 4);
  const p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    const [base, shade, em] = fn(p, i);
    cA.set(col(base));
    cB.set(col(shade));
    b[i * 3] = cA.r; b[i * 3 + 1] = cA.g; b[i * 3 + 2] = cA.b;
    s[i * 4] = cB.r; s[i * 4 + 1] = cB.g; s[i * 4 + 2] = cB.b; s[i * 4 + 3] = em ?? 0;
  }
  g.setAttribute('aBase', new THREE.BufferAttribute(b, 3));
  g.setAttribute('aShade', new THREE.BufferAttribute(s, 4));
  return g;
}

/** Add a per-vertex flap weight (scarf tails, flags): weight = fn(position). */
export function flapBy(g: THREE.BufferGeometry, fn: (p: THREE.Vector3) => number): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const a = new Float32Array(pos.count);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) { p.fromBufferAttribute(pos, i); a[i] = fn(p); }
  g.setAttribute('aFlap', new THREE.BufferAttribute(a, 1));
  return g;
}

export interface Xf { p?: [number, number, number]; r?: [number, number, number]; s?: number | [number, number, number]; q?: THREE.Quaternion }
const m4 = new THREE.Matrix4();
/** Bake a transform into the geometry (rotation in radians, order XYZ). */
export function xf(g: THREE.BufferGeometry, t: Xf): THREE.BufferGeometry {
  const q = t.q ?? new THREE.Quaternion().setFromEuler(new THREE.Euler(...(t.r ?? [0, 0, 0])));
  const s = t.s === undefined ? new THREE.Vector3(1, 1, 1) : typeof t.s === 'number' ? new THREE.Vector3(t.s, t.s, t.s) : new THREE.Vector3(...t.s);
  m4.compose(new THREE.Vector3(...(t.p ?? [0, 0, 0])), q, s);
  g.applyMatrix4(m4);
  return g;
}

/** Merge toon geometries (all must be painted). Mixed indexed / non-indexed inputs are normalised. */
export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const anyNonIndexed = list.some((g) => !g.index);
  const norm = list.map((g) => (anyNonIndexed && g.index ? g.toNonIndexed() : g));
  // all must have the same attribute set
  const hasFlap = norm.some((g) => g.getAttribute('aFlap'));
  if (hasFlap) for (const g of norm) if (!g.getAttribute('aFlap')) flapBy(g, () => 0);
  const out = mergeGeometries(norm, false);
  if (!out) throw new Error('merge failed: attribute mismatch');
  return out;
}

/** Smooth-normal copy for an inverted-hull outline (position + normal only). */
export function hull(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = list.map((g) => {
    const h = new THREE.BufferGeometry();
    h.setAttribute('position', g.getAttribute('position').clone());
    if (g.index) h.setIndex(g.index.clone());
    const m = mergeVertices(h, 1e-3);
    m.computeVertexNormals();
    return m;
  });
  const anyNonIndexed = parts.some((g) => !g.index);
  const norm = parts.map((g) => (anyNonIndexed && g.index ? g.toNonIndexed() : g));
  const out = mergeGeometries(norm, false);
  if (!out) throw new Error('hull merge failed');
  return out;
}

export function triCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
}

/** Place a flat disc (CircleGeometry-like) on a sphere surface, facing outwards along `dir`. */
export function onSphere(g: THREE.BufferGeometry, centre: THREE.Vector3, radius: number, dir: THREE.Vector3, lift = 0.012, spin = 0): THREE.BufferGeometry {
  const d = dir.clone().normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
  if (spin) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), spin));
  const p = centre.clone().addScaledVector(d, radius + lift);
  return xf(g, { p: [p.x, p.y, p.z], q });
}

/** A low-poly rounded box (box with every vertex pushed toward a superellipsoid). */
export function roundBox(w: number, h: number, d: number, seg = 2, round = 0.35): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const pos = g.getAttribute('position');
  const v = new THREE.Vector3();
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const r = Math.min(hw, hh, hd) * round * 2;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const inner = new THREE.Vector3(
      THREE.MathUtils.clamp(v.x, -hw + r, hw - r),
      THREE.MathUtils.clamp(v.y, -hh + r, hh - r),
      THREE.MathUtils.clamp(v.z, -hd + r, hd - r),
    );
    const off = v.clone().sub(inner);
    if (off.lengthSq() > 1e-9) off.setLength(r);
    v.copy(inner).add(off);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  return m;
}
