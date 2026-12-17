// Snow wall (GDD 13.1 / 5.7): a lumpy white block across the lane, crack decals at 66 % / 33 %,
// gold light leaking through the cracks below ~25 % (brightest under 15 %), dimmed when overrun.
// Local space: lane centre at the origin, -Z up-field, display units.
import * as THREE from 'three';
import { PAL } from '../palette';
import { hull, merge, paintBy, xf } from '../geom';
import { toonMesh, type ToonMaterial } from '../materials';
import { GlowQuads, PLATE_TILT, xMarker } from './gate';
import { makeCrackAtlas } from '../textures';
import { keep } from '../dispose';

let crackTex: THREE.CanvasTexture | null = null;

export class SnowWall {
  readonly group = new THREE.Group();
  private readonly mat: ToonMaterial;
  private readonly crack: THREE.Mesh;
  private readonly crackMat: THREE.MeshBasicMaterial;
  private readonly leak: GlowQuads;
  private readonly xMark: THREE.Mesh;
  private frac = 1;
  private hitT = 0;

  constructor(time: THREE.IUniform, wallCol: string = PAL.snow, seed = 1) {
    let s = seed * 9301 + 49297;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    const parts: THREE.BufferGeometry[] = [];
    // base block (squashed rounded box made of a few big blobs)
    const blobs: [number, number, number, number][] = [];
    for (let i = 0; i < 5; i++) blobs.push([-1.1 + i * 0.55, 0.42, 0, 0.5 + rnd() * 0.08]);
    for (let i = 0; i < 4; i++) blobs.push([-0.83 + i * 0.55, 0.85 + rnd() * 0.06, -0.02, 0.4 + rnd() * 0.08]);
    for (let i = 0; i < 3; i++) blobs.push([-0.55 + i * 0.55, 1.15, -0.04, 0.26 + rnd() * 0.06]);
    for (const [x, y, z, r] of blobs) {
      const g = new THREE.IcosahedronGeometry(r, 1);
      const pos = g.getAttribute('position');
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        // displacement keyed on the position so duplicated (non-indexed) vertices stay welded
        const k = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
        v.multiplyScalar(1 + ((k - Math.floor(k)) - 0.5) * 0.14);
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      xf(g, { s: [1.05, 0.8, 0.75], p: [x, y, z] });
      parts.push(paintBy(g, (p) => (p.y < 0.2 ? ['#E3EEFB', PAL.snowSh] : [wallCol, PAL.snowSh])));
    }
    const geo = merge(parts);
    const tm = toonMesh(geo, hull(parts), { outlineColor: PAL.navy, outlineWidth: 0.06, hi: 0.75, sh: -0.05 });
    this.mat = tm.mat;
    this.group.add(tm.group);

    // crack decal on the camera-facing slope
    crackTex ??= keep(makeCrackAtlas());
    this.crackMat = new THREE.MeshBasicMaterial({ map: crackTex, transparent: true, depthWrite: false, opacity: 1 });
    const cg = new THREE.PlaneGeometry(2.4, 1.2);
    this.crack = new THREE.Mesh(cg, this.crackMat);
    this.crack.position.set(0, 0.86, 0.42);
    this.crack.rotation.x = PLATE_TILT;
    this.crack.renderOrder = 3;
    this.group.add(this.crack);

    // gold glow leaking under / around the wall
    this.leak = new GlowQuads(1, time);
    this.leak.mesh.position.z = 0.2;
    this.group.add(this.leak.mesh);
    this.xMark = xMarker(1.2);
    this.xMark.position.set(0, 1.35, 0.4);
    this.group.add(this.xMark);
    this.setHP(1, 1);
  }

  private cell(i: number) {
    // atlas has 3 rows of 128 px in a 384 px tall texture; row 0 at the top
    const uv = this.crack.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const v1 = 1 - i / 3, v0 = 1 - (i + 1) / 3;
    uv.setXY(0, 0, v1); uv.setXY(1, 1, v1); uv.setXY(2, 0, v0); uv.setXY(3, 1, v0);
    uv.needsUpdate = true;
  }

  hit(): void { this.hitT = 0.06; }

  setHP(hp: number, hp0: number): void {
    const f = hp0 > 0 ? Math.max(0, hp / hp0) : 0;
    this.frac = f;
    this.group.visible = f > 0;
    this.crack.visible = f < 0.66;
    if (f < 0.25) this.cell(2);
    else if (f < 0.33) this.cell(1);
    else this.cell(0);
  }

  update(dt: number, t: number, o: { overrun: boolean }): void {
    this.hitT = Math.max(0, this.hitT - dt);
    this.xMark.visible = o.overrun;
    const leakA = this.frac < 0.25 ? (this.frac < 0.15 ? 0.55 : 0.3) * (0.75 + 0.25 * Math.sin(t * 7)) : 0;
    this.leak.set(0, 0, 0, 3.4, 2.0, PAL.gold, o.overrun ? 0 : leakA); this.leak.commit();
    const tint = this.mat.uniforms.uMatTint.value as THREE.Vector4;
    if (o.overrun) tint.set(0.7, 0.72, 0.8, 0.45);
    else if (this.hitT > 0) tint.set(1, 1, 1, 0.5);
    else tint.set(1, 0.9, 0.6, this.frac < 0.15 ? 0.15 + 0.1 * Math.sin(t * 7) : 0);
    this.group.scale.set(1, this.hitT > 0 ? 0.96 : 1, 1);
  }
}
