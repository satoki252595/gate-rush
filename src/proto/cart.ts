// P0 prototype: the v1 blue-and-brass cannon cart with the R2.2 snowman riding it as the gunner (DIRECTION 1.4 /
// question 3 default). Silhouette from v1 (b1a6e3b render.ts): blue body, white trim, gold muzzle ring, wooden
// wheels with gold hubs, gold star. The snowman faces the camera (cute face readable from above).
import * as THREE from 'three';
import { hull, merge, paint, paintBy, roundBox, xf } from '../render/geom';
import { blobMesh, toonMesh, type ToonMaterial } from '../render/materials';
import { FACE_INDEX, makeFaceAtlas, type FaceName } from '../render/textures';
import { PAL } from '../render/palette';
import { COL } from './art';
import { RING_R } from './layout';

const RING_VS = /* glsl */ `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FS = /* glsl */ `
uniform float uFill; uniform float uReady; uniform float uFever; uniform float uTime; uniform float uRi; uniform float uRo;
uniform vec3 uTrack; uniform vec3 uBlue; uniform vec3 uBlueHi; uniform vec3 uGold;
varying vec2 vP;
void main(){
  float r = length(vP);
  float a01 = fract(atan(vP.x, -vP.y) / 6.2831853 + 1.0);
  float ri = uRi, ro = uRo;
  float band = smoothstep(ri - 0.015, ri + 0.015, r) * (1.0 - smoothstep(ro - 0.015, ro + 0.015, r));
  float rim = smoothstep(ri - 0.05, ri - 0.015, r) * (1.0 - smoothstep(ri - 0.015, ri, r))
            + smoothstep(ro, ro + 0.015, r) * (1.0 - smoothstep(ro + 0.015, ro + 0.05, r));
  vec3 c = uTrack; float a = 0.45 * band;
  if (uFever > 0.5) {
    float on = step(a01, uFill);
    c = mix(uGold, vec3(1.0, 0.97, 0.75), 0.35 + 0.35 * sin(uTime * 10.0 - a01 * 25.0));
    a = band * mix(0.35, 1.0, on);
  } else if (uReady > 0.5) {
    c = mix(uBlue, uBlueHi, 0.5 + 0.5 * sin(uTime * 7.85));
    a = band;
  } else if (a01 < uFill) {
    c = mix(uBlue, uBlueHi, a01 * 0.8);
    a = band;
  }
  float tick = 1.0 - smoothstep(0.0, 0.006, abs(fract(a01 * 8.0 + 0.5) - 0.5) / 8.0);
  c = mix(c, vec3(1.0), tick * band * 0.35);
  vec3 navy = vec3(0.078, 0.137, 0.294);
  c = mix(c, navy, clamp(rim, 0.0, 1.0));
  a = max(a, rim * 0.85);
  float halo = (uReady > 0.5 || uFever > 0.5) ? (1.0 - smoothstep(ro + 0.04, ro + 0.3, r)) * step(ro + 0.04, r) * (0.55 + 0.25 * sin(uTime * 7.85)) : 0.0;
  if (halo > a) { c = uFever > 0.5 ? uGold : uBlueHi; a = halo; }
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;

export class Cart {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly barrel = new THREE.Group();
  private readonly gunner = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly faceTex: THREE.CanvasTexture;
  readonly ringMat: THREE.ShaderMaterial;
  private readonly goldMats: ToonMaterial[] = [];
  /** barrel tip in group space */
  readonly muzzle = new THREE.Vector3();
  private recoil = 0;
  private blink = 2;
  private face: FaceName = 'normal';
  x = 0;
  private lastX = 0;

  constructor(time: THREE.IUniform) {
    // ---- cart body (v1: blue box, white trim, gold star)
    const parts: THREE.BufferGeometry[] = [];
    const shell: THREE.BufferGeometry[] = [];
    const chassis = xf(roundBox(1.46, 0.6, 1.4, 2, 0.32), { p: [0, 0.62, 0.05] });
    parts.push(paint(chassis, COL.blue, '#1B3E9E')); shell.push(chassis);
    // blue deck (what the 64 deg camera sees) framed by a thin white rim (v1: blue body, white trim)
    const deck = xf(roundBox(1.4, 0.1, 1.34, 2, 0.4), { p: [0, 0.93, 0.05] });
    parts.push(paint(deck, '#3B7BF5', '#1E40AF'));
    for (const [w, d, x0, z0] of [[1.6, 0.14, 0, 0.78], [1.6, 0.14, 0, -0.68], [0.14, 1.5, 0.79, 0.05], [0.14, 1.5, -0.79, 0.05]] as const) {
      const rim = xf(roundBox(w, 0.16, d, 1, 0.45), { p: [x0, 0.97, z0] });
      parts.push(paint(rim, '#F8FAFC', '#B9C6DE')); shell.push(rim);
    }
    const skirt = xf(roundBox(1.3, 0.14, 1.2, 1, 0.4), { p: [0, 0.3, 0.05] });
    parts.push(paint(skirt, '#1E40AF', '#14234B'));
    // gold star on the back (camera side) + gold corner studs
    const star = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2, r = k % 2 ? 0.11 : 0.25;
      if (k) star.lineTo(Math.cos(a) * r, -Math.sin(a) * r); else star.moveTo(Math.cos(a) * r, -Math.sin(a) * r);
    }
    const sg = new THREE.ExtrudeGeometry(star, { depth: 0.06, bevelEnabled: false });
    xf(sg, { p: [0, 0.62, 0.76] });
    parts.push(paint(sg, COL.gold, '#B7791F', 0.35));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const st = xf(new THREE.SphereGeometry(0.08, 6, 4), { p: [sx * 0.74, 0.97, 0.05 + sz * 0.7] });
      parts.push(paint(st, COL.gold, '#B7791F', 0.3));
    }
    const cm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.72 });
    this.body.add(cm.group);
    this.goldMats.push(cm.mat);

    // ---- wheels (wood, gold hub, spokes), axis along x
    for (const sx of [-1, 1]) {
      const wg = new THREE.Group();
      const wp: THREE.BufferGeometry[] = [];
      const rim = xf(new THREE.TorusGeometry(0.42, 0.085, 6, 18), { r: [0, Math.PI / 2, 0] });
      wp.push(paint(rim, COL.wood, COL.woodSh));
      const disc = xf(new THREE.CylinderGeometry(0.36, 0.36, 0.1, 14), { r: [0, 0, Math.PI / 2] });
      wp.push(paint(disc, '#D97706', COL.woodSh));
      for (let k = 0; k < 6; k++) {
        const sp = xf(new THREE.BoxGeometry(0.06, 0.7, 0.07), { r: [(k / 6) * Math.PI, 0, 0], p: [sx * 0.06, 0, 0] });
        wp.push(paint(sp, '#7C3A0A', COL.woodSh));
      }
      const hub = xf(new THREE.SphereGeometry(0.13, 8, 6), { p: [sx * 0.08, 0, 0] });
      wp.push(paint(hub, COL.gold, '#B7791F', 0.35));
      const wm = toonMesh(merge(wp), hull([rim]), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.75 });
      wg.add(wm.group);
      wg.position.set(sx * 0.86, 0.46, 0.12);
      this.wheels.push(wg);
      this.body.add(wg);
    }

    // ---- barrel: blue tube up-field, 18 deg up, brass band, gold muzzle ring
    const bp: THREE.BufferGeometry[] = [];
    const L = 1.55;
    const tube = xf(new THREE.CylinderGeometry(0.25, 0.32, L, 16, 1), { p: [0, L / 2, 0] });
    bp.push(paint(tube, '#2F6BF0', '#1B3E9E'));
    const band = xf(new THREE.TorusGeometry(0.31, 0.06, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, 0.22, 0] });
    bp.push(paint(band, COL.gold, '#B7791F', 0.25));
    const band2 = xf(new THREE.TorusGeometry(0.28, 0.045, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, L * 0.6, 0] });
    bp.push(paint(band2, '#F8FAFC', '#B9C6DE'));
    const lip = xf(new THREE.CylinderGeometry(0.34, 0.33, 0.22, 16, 1), { p: [0, L, 0] });
    bp.push(paint(lip, COL.gold, '#B7791F', 0.35));
    const hole = xf(new THREE.CircleGeometry(0.22, 12), { r: [-Math.PI / 2, 0, 0], p: [0, L + 0.115, 0] });
    bp.push(paint(hole, '#0A1430', '#0A1430'));
    const cap = xf(new THREE.SphereGeometry(0.33, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), { p: [0, 0, 0] });
    bp.push(paint(cap, '#2F6BF0', '#1B3E9E'));
    const bm = toonMesh(merge(bp), hull([tube, lip, cap]), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.7 });
    this.barrel.add(bm.group);
    this.goldMats.push(bm.mat);
    this.barrel.position.set(-0.08, 1.02, 0.15);
    this.barrel.rotation.x = -(72 * Math.PI) / 180; // tube axis: from +y toward -z, 18 deg above the ground
    this.barrel.updateMatrix();
    this.muzzle.set(0, L + 0.12, 0).applyMatrix4(this.barrel.matrix);
    this.body.add(this.barrel);

    // ---- snowman gunner on the rear deck, facing the camera
    const sp: THREE.BufferGeometry[] = [];
    const ssh: THREE.BufferGeometry[] = [];
    const ball = xf(new THREE.SphereGeometry(0.42, 16, 10), { s: [1, 0.92, 1], p: [0, 1.25, 0] });
    sp.push(paint(ball, PAL.snow, PAL.snowSh)); ssh.push(ball);
    const head = xf(new THREE.SphereGeometry(0.34, 16, 10), { p: [0, 1.84, 0] });
    sp.push(paint(head, PAL.snow, PAL.snowSh)); ssh.push(head);
    const scarf = xf(new THREE.TorusGeometry(0.3, 0.085, 6, 20), { r: [Math.PI / 2 + 0.15, 0, 0], p: [0, 1.56, 0.02] });
    paintBy(scarf, (p) => (Math.sin(Math.atan2(p.z, p.x) * 8) > 0.5 ? [PAL.white, '#E9C9CF'] : [PAL.red, PAL.redSh]));
    sp.push(scarf);
    const tail = xf(roundBox(0.14, 0.34, 0.05, 1, 0.3), { r: [0.4, 0.3, 0.3], p: [0.2, 1.42, 0.3] });
    sp.push(paint(tail, PAL.red, PAL.redSh));
    // blue knit cap with a white brim and pom-pom (the crew's hat)
    // crew cap pushed far back (the face, tipped up, stays free): blue cap on the back of the head + white pom
    const capg = xf(new THREE.SphereGeometry(0.33, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1, 0.8, 1], r: [-1.05, 0, 0.1], p: [0.02, 1.88, -0.1] });
    sp.push(paint(capg, COL.blue, '#1B3E9E')); ssh.push(capg);
    const brim = xf(new THREE.TorusGeometry(0.31, 0.06, 5, 16), { r: [Math.PI / 2 - 1.05, 0.1, 0], p: [0.02, 1.92, -0.04] });
    sp.push(paint(brim, PAL.white, PAL.whiteSh));
    const pom = xf(new THREE.SphereGeometry(0.11, 7, 5), { p: [0.04, 1.98, -0.44] });
    sp.push(paint(pom, PAL.white, PAL.whiteSh)); ssh.push(pom);
    // buttons
    for (const by of [1.32, 1.14]) sp.push(paint(xf(new THREE.SphereGeometry(0.05, 6, 4), { p: [0, by, 0.4] }), COL.navy, COL.navy));
    // stick arm + mitten on the barrel, the other waving
    const arm1 = xf(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 5), { r: [0.9, 0, 0.9], p: [-0.38, 1.38, -0.12] });
    sp.push(paint(arm1, '#7C4A1E', '#4A2A10'));
    const arm2 = xf(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 5), { r: [0, 0, -0.9], p: [0.55, 1.5, 0] });
    sp.push(paint(arm2, '#7C4A1E', '#4A2A10'));
    const mit1 = xf(new THREE.SphereGeometry(0.1, 7, 5), { p: [-0.5, 1.5, -0.3] });
    const mit2 = xf(new THREE.SphereGeometry(0.1, 7, 5), { p: [0.76, 1.68, 0] });
    sp.push(paint(mit1, PAL.red, PAL.redSh), paint(mit2, PAL.red, PAL.redSh));
    const gm = toonMesh(merge(sp), hull(ssh), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.78 });
    this.gunner.add(gm.group);
    this.goldMats.push(gm.mat);
    // painted face: a sphere patch tipped up toward the camera
    this.faceTex = makeFaceAtlas();
    this.faceTex.repeat.set(0.25, 0.5);
    const fg = new THREE.SphereGeometry(0.346, 18, 12, Math.PI / 2 - 0.85, 1.7, Math.PI / 2 - 0.8, 1.6);
    xf(fg, { r: [-(56 * Math.PI) / 180, 0, 0] });
    xf(fg, { p: [0, 1.84, 0] });
    const face = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: this.faceTex, transparent: true, depthWrite: false }));
    face.renderOrder = 3;
    this.gunner.add(face);
    this.gunner.position.set(0.3, 0, 0.42);
    this.gunner.scale.setScalar(1.0);
    this.body.add(this.gunner);
    this.setFace('normal');

    this.group.add(this.body);

    // ---- FEVER ring on the ground + soft blob shadow
    const ri = RING_R - 0.3, ro = RING_R - 0.04;
    const rg = new THREE.RingGeometry(ri - 0.1, RING_R + 0.02, 72, 1);
    rg.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false,
      uniforms: {
        uFill: { value: 0 }, uReady: { value: 0 }, uFever: { value: 0 }, uTime: time, uRi: { value: ri }, uRo: { value: ro },
        uTrack: { value: new THREE.Color(PAL.navy) }, uBlue: { value: new THREE.Color(PAL.blue) },
        uBlueHi: { value: new THREE.Color('#7FD0FF') }, uGold: { value: new THREE.Color(PAL.gold) },
      },
    });
    const ring = new THREE.Mesh(rg, this.ringMat);
    ring.position.y = 0.03;
    ring.renderOrder = 2;
    this.group.add(ring);
    this.group.add(blobMesh(1.05, 0.95, 0.3));
  }

  private setFace(name: FaceName) {
    this.face = name;
    const i = FACE_INDEX[name];
    this.faceTex.offset.set((i % 4) * 0.25, i < 4 ? 0.5 : 0);
  }

  shot(): void { this.recoil = 0.09; }

  update(dt: number, o: { firing: boolean; meter: number; ready: boolean; fever: boolean; feverK: number; cheer: boolean; gold: number }): void {
    this.group.position.x = this.x;
    const vx = (this.x - this.lastX) / Math.max(dt, 1e-3);
    this.lastX = this.x;
    for (const w of this.wheels) w.rotation.x -= vx * dt / 0.46;
    this.body.rotation.z = THREE.MathUtils.clamp(-vx * 0.012, -0.12, 0.12);
    this.recoil = Math.max(0, this.recoil - dt);
    const k = this.recoil > 0 ? Math.sin((this.recoil / 0.09) * Math.PI) : 0;
    this.barrel.position.z = 0.15 + k * 0.16;
    this.body.scale.set(1 + 0.03 * k, 1 - 0.04 * k, 1);
    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 2.5 + Math.random() * 2;
    let f: FaceName = o.cheer ? 'cheer' : o.firing && k > 0.2 ? 'fire' : 'normal';
    if (this.blink < 0 && f === 'normal') f = 'blink';
    if (f !== this.face) this.setFace(f);
    for (const m of this.goldMats) (m.uniforms.uMatTint.value as THREE.Vector4).set(1, 0.82, 0.25, 0.4 * o.gold);
    const u = this.ringMat.uniforms;
    u.uFever.value = o.fever ? 1 : 0;
    u.uReady.value = o.ready && !o.fever ? 1 : 0;
    u.uFill.value = o.fever ? o.feverK : o.meter;
  }
}
