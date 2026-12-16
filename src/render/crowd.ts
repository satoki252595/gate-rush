// Instanced crowd: one draw for the bodies, one for the inverted-hull outline, one for the blob shadows.
// Per-instance data: iPos (display-space feet position) and iP (scale, phase, yaw, tint).
import * as THREE from 'three';
import { shadowMaterial, toonMaterial, type ToonMaterial } from './materials';
import type { InstModel } from './models/soldier';
import type { Col } from './geom';

export interface CrowdOpts {
  outlineColor: Col;
  outlineWidth?: number;
  /** bob: rad/s of the step oscillator, vertical amplitude (u), tilt (rad) */
  bob: { freq: number; amp: number; tilt: number };
  shadow?: { alpha: number; radius?: number } | false;
  tint?: Col;
  dirK?: number;
}

function instanced(base: THREE.BufferGeometry, attrs: Record<string, THREE.InstancedBufferAttribute>): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  if (base.index) g.setIndex(base.index);
  for (const [k, a] of Object.entries(base.attributes)) g.setAttribute(k, a);
  for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
  g.instanceCount = 0;
  return g;
}

export class Crowd {
  readonly group = new THREE.Group();
  readonly capacity: number;
  readonly model: InstModel;
  readonly mat: ToonMaterial;
  readonly omat: ToonMaterial;
  count = 0;
  private readonly pos: Float32Array;
  private readonly prm: Float32Array;
  private readonly sq: Float32Array;
  private readonly aSq: THREE.InstancedBufferAttribute;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aPrm: THREE.InstancedBufferAttribute;
  private readonly geos: THREE.InstancedBufferGeometry[] = [];
  private readonly meshes: THREE.Mesh[] = [];

  constructor(model: InstModel, capacity: number, o: CrowdOpts) {
    this.model = model;
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.prm = new Float32Array(capacity * 4);
    this.sq = new Float32Array(capacity * 2).fill(1);
    this.aPos = new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aPrm = new THREE.InstancedBufferAttribute(this.prm, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSq = new THREE.InstancedBufferAttribute(this.sq, 2).setUsage(THREE.DynamicDrawUsage);
    const attrs = { iPos: this.aPos, iP: this.aPrm, iQ: this.aSq };

    this.mat = toonMaterial({ instanced: true, bob: o.bob, tint: o.tint, dirK: o.dirK ?? 0.12 });
    this.omat = toonMaterial({ instanced: true, outline: true, outlineColor: o.outlineColor, outlineWidth: o.outlineWidth ?? 0.06, bob: o.bob });

    if (o.shadow) {
      const sg = new THREE.PlaneGeometry(2, 2);
      const g = instanced(sg, attrs);
      const m = new THREE.Mesh(g, shadowMaterial(o.shadow.radius ?? model.width * 0.6, o.shadow.alpha));
      m.renderOrder = 2;
      this.add(g, m);
    }
    this.add(instanced(model.geo, attrs), new THREE.Mesh(undefined, this.mat));
    this.add(instanced(model.hull, attrs), new THREE.Mesh(undefined, this.omat));
  }

  private add(g: THREE.InstancedBufferGeometry, m: THREE.Mesh) {
    m.geometry = g;
    m.frustumCulled = false;
    this.geos.push(g);
    this.meshes.push(m);
    this.group.add(m);
  }

  /** x, y, z in DISPLAY space (z = -0.7 * sim z). */
  set(i: number, x: number, y: number, z: number, scale: number, phase: number, yaw: number, tint = 0, squash = 1, rate = 1): void {
    const p = i * 3, q = i * 4;
    this.sq[i * 2] = squash; this.sq[i * 2 + 1] = rate;
    this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z;
    this.prm[q] = scale; this.prm[q + 1] = phase; this.prm[q + 2] = yaw; this.prm[q + 3] = tint;
  }

  /** Upload the first n instances and draw exactly n. */
  commit(n: number): void {
    this.count = Math.min(n, this.capacity);
    for (const g of this.geos) g.instanceCount = this.count;
    this.aPos.clearUpdateRanges();
    this.aPrm.clearUpdateRanges();
    this.aSq.clearUpdateRanges();
    this.aSq.addUpdateRange(0, this.count * 2);
    this.aSq.needsUpdate = true;
    this.aPos.addUpdateRange(0, this.count * 3);
    this.aPrm.addUpdateRange(0, this.count * 4);
    this.aPos.needsUpdate = true;
    this.aPrm.needsUpdate = true;
    this.group.visible = this.count > 0;
  }

  /** safety valve: drop the outline pass */
  showOutline(on: boolean): void { this.meshes[this.meshes.length - 1].visible = on; }

  /** triangles drawn this frame (bodies + outline) */
  tris(): number {
    return this.count * (this.model.tris + this.model.hullTris);
  }
}
