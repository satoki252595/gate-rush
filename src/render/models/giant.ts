// FEVER finisher (GDD 5.8 / 11.1): the Giant Snowman (4 u, cute). During the last 1.5 s of FEVER a pulsing
// shadow marker follows the cannon's lane; on `stomp` it drops in (easeInQuad 0.25 s), lands with a
// shockwave ring, cheers for a beat, then shrinks away.
import * as THREE from 'three';
import { PAL } from '../palette';
import { flapBy, hull, merge, paint, paintBy, xf } from '../geom';
import { blobMesh, toonMesh } from '../materials';
import { makeFaceAtlas } from '../textures';

const RING_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FS = /* glsl */ `
uniform float uK; varying vec2 vUv;
void main(){
  float r = length(vUv);
  float w = 0.08 + 0.12 * (1.0 - uK);
  float a = (1.0 - smoothstep(w, w + 0.06, abs(r - 0.88))) * (1.0 - uK);
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(vec3(1.0), vec3(0.62, 0.84, 1.0), r), a * 0.9);
}`;

export class GiantSnowman {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly marker: THREE.Mesh;
  private readonly ring: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;
  private dropT = -1; // seconds since drop started (-1 = idle)
  private ringT = -1;
  private landed = false;
  onLand: ((x: number, z: number) => void) | null = null;

  constructor() {
    const parts: THREE.BufferGeometry[] = [];
    const balls: [number, number][] = [[1.15, 1.0], [0.86, 2.55], [0.64, 3.6]];
    for (const [r, y] of balls) parts.push(paint(xf(new THREE.SphereGeometry(r, 18, 12), { s: [1, 0.92, 1], p: [0, y, 0] }), PAL.snow, PAL.snowSh));
    // buttons
    for (const y of [2.35, 2.75]) parts.push(paint(xf(new THREE.SphereGeometry(0.1, 8, 6), { p: [0, y, 0.82] }), PAL.navy, PAL.navy));
    // blue bucket hat + brim
    parts.push(paint(xf(new THREE.CylinderGeometry(0.42, 0.5, 0.6, 14, 1), { r: [-0.15, 0, 0.12], p: [0.05, 4.32, -0.05] }), PAL.blue, PAL.blueSh));
    parts.push(paint(xf(new THREE.CylinderGeometry(0.72, 0.72, 0.08, 16, 1), { r: [-0.15, 0, 0.12], p: [0.02, 4.04, 0] }), PAL.blue, PAL.blueSh));
    // stick arms, raised in a cheer
    for (const s of [-1, 1]) {
      const arm = xf(new THREE.CylinderGeometry(0.06, 0.08, 1.3, 6, 1), { r: [0, 0, s * -0.75], p: [s * 1.25, 3.0, 0] });
      parts.push(paint(arm, '#8A5A32', '#5A3A1E'));
      const mit = xf(new THREE.SphereGeometry(0.2, 8, 6), { p: [s * 1.72, 3.5, 0] });
      parts.push(paint(mit, PAL.blue, PAL.blueSh));
    }
    // blue scarf with white stripes
    const sc = xf(new THREE.TorusGeometry(0.66, 0.16, 6, 24), { r: [Math.PI / 2, 0, 0], p: [0, 3.12, 0] });
    paintBy(sc, (p) => (Math.sin(Math.atan2(p.z, p.x) * 8) > 0.5 ? [PAL.white, PAL.whiteSh] : [PAL.blue, PAL.blueSh]));
    parts.push(sc);
    const tail = new THREE.BoxGeometry(0.26, 0.8, 0.06, 1, 4, 1);
    xf(tail, { p: [0, -0.4, 0] });
    paintBy(tail, (p) => (p.y < -0.62 ? [PAL.white, PAL.whiteSh] : [PAL.blue, PAL.blueSh]));
    flapBy(tail, () => 0);
    xf(tail, { r: [0.4, 0, 0.2], p: [0.45, 3.0, 0.62] });
    parts.push(tail);
    const tm = toonMesh(merge(parts), hull(parts), { outlineColor: PAL.navy, outlineWidth: 0.08, hi: 0.76 });
    this.body.add(tm.group);
    // cheering face on the head (same painted style as the cannon)
    const ft = makeFaceAtlas();
    ft.repeat.set(0.25, 0.5);
    ft.offset.set(0.25, 0); // cell 5 = cheer
    const fg = new THREE.SphereGeometry(0.652, 16, 12, Math.PI / 2 - 0.85, 1.7, Math.PI / 2 - 0.8, 1.6);
    xf(fg, { r: [-0.55, 0, 0] });
    xf(fg, { s: [1, 0.92, 1], p: [0, 3.6, 0] });
    const face = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false }));
    face.renderOrder = 3;
    this.body.add(face);
    this.body.rotation.x = -0.42;
    this.group.add(this.body);
    this.body.visible = false;

    this.marker = blobMesh(1.6, 1.3, 0.55, '#14234B');
    (this.marker.material as THREE.ShaderMaterial).depthTest = false;
    this.marker.renderOrder = 9;
    this.marker.visible = false;
    this.group.add(this.marker);

    this.ringMat = new THREE.ShaderMaterial({ vertexShader: RING_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false, uniforms: { uK: { value: 0 } } });
    const rg = new THREE.PlaneGeometry(2, 2);
    rg.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(rg, this.ringMat);
    this.ring.position.y = 0.05;
    this.ring.visible = false;
    this.ring.renderOrder = 4;
    this.group.add(this.ring);
  }

  /** marker: during the last 1.5 s of FEVER, at the cannon lane front */
  showMarker(on: boolean, x: number, z: number, t: number, k: number): void {
    this.marker.visible = on && this.dropT < 0;
    if (!on) return;
    this.marker.position.set(x, 0.03, z);
    const s = 0.6 + 0.6 * k + 0.08 * Math.sin(t * 14);
    this.marker.scale.set(1.6 * s, 1, 1.3 * s);
  }

  drop(x: number, z: number): void {
    this.dropT = 0;
    this.landed = false;
    this.body.visible = true;
    this.body.position.set(x, 9, z);
    this.body.scale.setScalar(1);
    this.marker.visible = false;
  }

  update(dt: number): void {
    if (this.dropT >= 0) {
      this.dropT += dt;
      const t = this.dropT;
      const b = this.body;
      if (t < 0.25) {
        const u = t / 0.25;
        b.position.y = 9 * (1 - u * u);
        b.scale.set(0.9, 1.12, 0.9);
      } else if (t < 1.3) {
        if (!this.landed) {
          this.landed = true;
          this.ringT = 0;
          this.ring.position.x = b.position.x;
          this.ring.position.z = b.position.z;
          this.onLand?.(b.position.x, b.position.z);
        }
        b.position.y = 0;
        const v = t - 0.25;
        const sq = v < 0.25 ? 1 - 0.25 * Math.sin((v / 0.25) * Math.PI) : 1;
        b.scale.set(1 + (1 - sq) * 0.6, sq, 1 + (1 - sq) * 0.6);
        b.rotation.z = v > 0.25 ? Math.sin(v * 12) * 0.06 : 0;
        b.rotation.x = -0.42;
      } else if (t < 1.65) {
        const u = (t - 1.3) / 0.35;
        b.scale.setScalar(Math.max(0.001, 1 - u * u));
      } else {
        this.dropT = -1;
        b.visible = false;
      }
    }
    if (this.ringT >= 0) {
      this.ringT += dt;
      const k = Math.min(1, this.ringT / 0.45);
      this.ring.visible = k < 1;
      this.ring.scale.setScalar(0.5 + k * 4.2);
      this.ringMat.uniforms.uK.value = k;
      if (k >= 1) this.ringT = -1;
    }
  }
}
