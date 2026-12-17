// GPU resource hygiene (QA code finding 3 / E15): every setStage builds a fresh stage tree (environment, gate row,
// jackpot, walls, rail) and a fresh sky; the old ones must give their geometries, materials and textures back.
// Module-level caches (plate atlas, X marker, coin, crack atlas) are shared across stages and are tagged with
// keep() so a stage teardown never frees them.
import * as THREE from 'three';

const KEEP = new WeakSet<object>();

/** mark a geometry / material / texture as shared across stages (never disposed by disposeTree) */
export function keep<T extends object>(o: T): T {
  KEEP.add(o);
  return o;
}

function texturesOf(m: THREE.Material, out: Set<THREE.Texture>): void {
  for (const v of Object.values(m)) if (v instanceof THREE.Texture) out.add(v);
  const u = (m as THREE.ShaderMaterial).uniforms;
  if (u) {
    for (const k of Object.keys(u)) {
      const v = u[k]?.value;
      if (v instanceof THREE.Texture) out.add(v);
      else if (Array.isArray(v)) for (const t of v) if (t instanceof THREE.Texture) out.add(t);
    }
  }
}

/** Dispose every geometry, material and texture reachable from `root` (except keep()-tagged ones). */
export function disposeTree(root: THREE.Object3D, extra: (THREE.Texture | null | undefined)[] = []): { geometries: number; materials: number; textures: number } {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  const inst: THREE.InstancedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) inst.push(o as THREE.InstancedMesh);
    const m = o as THREE.Mesh;
    if (m.geometry instanceof THREE.BufferGeometry) geos.add(m.geometry);
    const mm = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mm)) for (const x of mm) mats.add(x);
    else if (mm) mats.add(mm);
  });
  for (const m of mats) texturesOf(m, texs);
  for (const t of extra) if (t) texs.add(t);
  // instance matrix / colour buffers live outside info.memory but still hold GPU memory
  for (const im of inst) im.dispose();
  let g = 0, mt = 0, t = 0;
  for (const x of geos) if (!KEEP.has(x)) { x.dispose(); g++; }
  for (const x of mats) if (!KEEP.has(x)) { x.dispose(); mt++; }
  for (const x of texs) if (!KEEP.has(x)) { x.dispose(); t++; }
  return { geometries: g, materials: mt, textures: t };
}
