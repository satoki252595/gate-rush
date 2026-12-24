// P0b prototype: the hero. The v1 blue-and-brass cannon cart (blue deck, white rim, gold muzzle and star, wooden
// wheels) with the R2.2 snowman riding it as gunner, drawn 1.4x the P0 size. Wide-awake face (shouting while it
// fires, cheering at the win), squash-and-stretch recoil, a muzzle flash, and a snowy turntable whose groove is
// the FEVER meter (part of the world, not a UI ring).
import * as THREE from 'three';
import { paintedTexture } from './canvases';
import { hull, merge, paint, paintBy, roundBox, xf } from '../../render/geom';
import { blobMesh, toonMesh, type ToonMaterial } from '../../render/materials';
import { PAL } from '../../render/palette';
import { COL } from './art';
import { CART_S, RING_R } from './layout';

const RING_VS = /* glsl */ `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// the groove on the turntable: dark when empty, fills blue clockwise, pulses when READY, gold while FEVER drains
const RING_FS = /* glsl */ `
uniform float uFill; uniform float uReady; uniform float uFever; uniform float uTime; uniform float uRi; uniform float uRo;
uniform vec3 uBlue; uniform vec3 uBlueHi; uniform vec3 uGold;
varying vec2 vP;
void main(){
  float r = length(vP);
  float a01 = fract(atan(vP.x, -vP.y) / 6.2831853 + 1.0);
  float band = smoothstep(uRi - 0.02, uRi + 0.02, r) * (1.0 - smoothstep(uRo - 0.02, uRo + 0.02, r));
  vec3 groove = vec3(0.55, 0.64, 0.82);
  vec3 c = groove; float a = 0.9 * band;
  if (uFever > 0.5) {
    float on = step(a01, uFill);
    c = mix(groove, mix(uGold, vec3(1.0, 0.97, 0.75), 0.35 + 0.35 * sin(uTime * 10.0 - a01 * 25.0)), on);
  } else if (uReady > 0.5) {
    // READY (P2b 7): the whole ring pulses gold so it reads from the corner of the eye
    c = mix(uGold, vec3(1.0, 0.98, 0.8), 0.5 + 0.5 * sin(uTime * 9.0));
  } else if (a01 < uFill) {
    c = mix(uBlue, uBlueHi, a01 * 0.8);
  }
  float tick = 1.0 - smoothstep(0.0, 0.006, abs(fract(a01 * 10.0 + 0.5) - 0.5) / 10.0);
  c = mix(c, vec3(1.0), tick * band * 0.5);
  float reach = uReady > 0.5 && uFever < 0.5 ? 0.75 : 0.45;
  float halo = (uReady > 0.5 || uFever > 0.5) ? (1.0 - smoothstep(uRo + 0.02, uRo + reach, r)) * step(uRo, r) * (0.55 + 0.35 * sin(uTime * 9.0)) : 0.0;
  if (halo > a) { c = uGold; a = halo; }
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;

const FLASH_FS = /* glsl */ `uniform float uK; varying vec2 vUv;
void main(){ vec2 q = vUv * 2.0 - 1.0; float r = length(q);
  float star = max(1.0 - smoothstep(0.0, 0.18, abs(q.x) * (0.4 + abs(q.y))), 1.0 - smoothstep(0.0, 0.18, abs(q.y) * (0.4 + abs(q.x))));
  float a = (max(1.0 - smoothstep(0.0, 0.7, r), star * (1.0 - smoothstep(0.6, 1.0, r)))) * uK;
  if (a < 0.004) discard; gl_FragColor = vec4(mix(vec3(1.0, 0.85, 0.35), vec3(1.0), 1.0 - smoothstep(0.0, 0.4, r)), a); }`;
const FLASH_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export type GunnerFace = 'happy' | 'shout' | 'blink' | 'cheer';
const FACE_I: Record<GunnerFace, number> = { happy: 0, shout: 1, blink: 2, cheer: 3 };

/** 2x2 atlas of 256 px cells: big round awake eyes (no sleepy lids), cheeks, carrot nose, open mouth when firing */
function makeGunnerFaces(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S * 2; c.height = S * 2;
  const x = c.getContext('2d') as CanvasRenderingContext2D;
  const navy = PAL.navy;
  const paint = () => {
    const eye = (cx: number, cy: number, r: number) => {
      x.fillStyle = '#FFFFFF'; x.beginPath(); x.ellipse(cx, cy, r * 1.08, r * 1.2, 0, 0, Math.PI * 2); x.fill();
      x.lineWidth = 6; x.strokeStyle = navy; x.stroke();
      x.fillStyle = navy; x.beginPath(); x.ellipse(cx, cy + r * 0.12, r * 0.72, r * 0.86, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#FFFFFF';
      x.beginPath(); x.ellipse(cx - r * 0.28, cy - r * 0.3, r * 0.3, r * 0.34, -0.3, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.arc(cx + r * 0.26, cy + r * 0.36, r * 0.12, 0, Math.PI * 2); x.fill();
    };
    const cheeks = () => { x.fillStyle = 'rgba(255,120,150,0.85)'; for (const s of [-1, 1]) { x.beginPath(); x.ellipse(128 + s * 84, 178, 26, 16, 0, 0, Math.PI * 2); x.fill(); } };
    const nose = () => {
      x.fillStyle = '#FF8A2B'; x.beginPath(); x.moveTo(116, 152); x.lineTo(140, 152); x.lineTo(128, 182); x.closePath(); x.fill();
      x.lineWidth = 4; x.strokeStyle = '#C2410C'; x.stroke();
    };
    const brows = (up: number) => { x.lineWidth = 9; x.lineCap = 'round'; x.strokeStyle = navy; for (const s of [-1, 1]) { x.beginPath(); x.moveTo(128 + s * 26, 70 - up); x.lineTo(128 + s * 74, 62 - up * 1.6); x.stroke(); } };
    const cell = (i: number, fn: () => void) => { x.save(); x.translate((i % 2) * S, Math.floor(i / 2) * S); fn(); x.restore(); };
    cell(0, () => { cheeks(); for (const s of [-1, 1]) eye(128 + s * 52, 118, 33); nose(); x.lineWidth = 9; x.lineCap = 'round'; x.strokeStyle = navy; x.beginPath(); x.arc(128, 190, 26, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke(); });
    cell(1, () => {
      cheeks(); brows(4); for (const s of [-1, 1]) eye(128 + s * 52, 120, 34); nose();
      x.fillStyle = navy; x.beginPath(); x.ellipse(128, 212, 30, 28, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#FF6F7E'; x.beginPath(); x.ellipse(128, 224, 18, 10, 0, 0, Math.PI * 2); x.fill();
    });
    cell(2, () => { cheeks(); x.lineWidth = 10; x.lineCap = 'round'; x.strokeStyle = navy; for (const s of [-1, 1]) { x.beginPath(); x.arc(128 + s * 52, 114, 24, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke(); } nose(); x.beginPath(); x.arc(128, 190, 26, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke(); });
    cell(3, () => {
      cheeks(); x.lineWidth = 11; x.lineCap = 'round'; x.strokeStyle = navy;
      for (const s of [-1, 1]) { x.beginPath(); x.arc(128 + s * 52, 130, 24, 1.15 * Math.PI, 1.85 * Math.PI); x.stroke(); }
      nose();
      x.fillStyle = navy; x.beginPath(); x.arc(128, 192, 34, 0, Math.PI); x.closePath(); x.fill();
      x.fillStyle = '#FF6F7E'; x.beginPath(); x.ellipse(128, 214, 18, 9, 0, 0, Math.PI * 2); x.fill();
    });
  };
  const t = paintedTexture('faces', c, paint, [128, 160]); // (the probe: the nose of the first face)
  t.anisotropy = 4;
  return t;
}

export class Cart {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly squash = new THREE.Group();
  private readonly barrel = new THREE.Group();
  private readonly gunner = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly faceTex: THREE.CanvasTexture;
  readonly ringMat: THREE.ShaderMaterial;
  private readonly goldMats: ToonMaterial[] = [];
  private readonly flash: THREE.Mesh;
  private readonly flashU = { value: 0 };
  /** barrel tip in cart-group space (after the 1.4x scale) */
  readonly muzzle = new THREE.Vector3();
  private recoil = 0;
  private sqV = 0;
  private sqX = 0;
  private blink = 2;
  private face: GunnerFace = 'happy';
  private shoutT = 0;
  x = 0;
  private lastX = 0;

  constructor(time: THREE.IUniform, pitchDeg: number) {
    const parts: THREE.BufferGeometry[] = [];
    const shell: THREE.BufferGeometry[] = [];
    const chassis = xf(roundBox(1.46, 0.6, 1.4, 2, 0.32), { p: [0, 0.62, 0.05] });
    parts.push(paint(chassis, COL.blue, '#1B3E9E')); shell.push(chassis);
    const deck = xf(roundBox(1.4, 0.1, 1.34, 2, 0.4), { p: [0, 0.93, 0.05] });
    parts.push(paint(deck, '#3B7BF5', '#1E40AF'));
    for (const [w, d, x0, z0] of [[1.6, 0.14, 0, 0.78], [1.6, 0.14, 0, -0.68], [0.14, 1.5, 0.79, 0.05], [0.14, 1.5, -0.79, 0.05]] as const) {
      const rim = xf(roundBox(w, 0.16, d, 1, 0.45), { p: [x0, 0.97, z0] });
      parts.push(paint(rim, '#F8FAFC', '#B9C6DE')); shell.push(rim);
    }
    const skirt = xf(roundBox(1.3, 0.14, 1.2, 1, 0.4), { p: [0, 0.3, 0.05] });
    parts.push(paint(skirt, '#1E40AF', '#14234B'));
    const star = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2, r = k % 2 ? 0.12 : 0.27;
      if (k) star.lineTo(Math.cos(a) * r, -Math.sin(a) * r); else star.moveTo(Math.cos(a) * r, -Math.sin(a) * r);
    }
    const sg = new THREE.ExtrudeGeometry(star, { depth: 0.06, bevelEnabled: false });
    xf(sg, { p: [0, 0.62, 0.76] });
    parts.push(paint(sg, COL.gold, '#B7791F', 0.35));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(paint(xf(new THREE.SphereGeometry(0.08, 6, 4), { p: [sx * 0.74, 0.97, 0.05 + sz * 0.7] }), COL.gold, '#B7791F', 0.3));
    const cm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.045, hi: 0.72 });
    this.squash.add(cm.group);
    this.goldMats.push(cm.mat);

    for (const sx of [-1, 1]) {
      const wg = new THREE.Group();
      const wp: THREE.BufferGeometry[] = [];
      const rim = xf(new THREE.TorusGeometry(0.42, 0.085, 6, 18), { r: [0, Math.PI / 2, 0] });
      wp.push(paint(rim, COL.wood, COL.woodSh));
      wp.push(paint(xf(new THREE.CylinderGeometry(0.36, 0.36, 0.1, 14), { r: [0, 0, Math.PI / 2] }), '#D97706', COL.woodSh));
      for (let k = 0; k < 6; k++) wp.push(paint(xf(new THREE.BoxGeometry(0.06, 0.7, 0.07), { r: [(k / 6) * Math.PI, 0, 0], p: [sx * 0.06, 0, 0] }), '#7C3A0A', COL.woodSh));
      wp.push(paint(xf(new THREE.SphereGeometry(0.13, 8, 6), { p: [sx * 0.08, 0, 0] }), COL.gold, '#B7791F', 0.35));
      wg.add(toonMesh(merge(wp), hull([rim]), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.75 }).group);
      wg.position.set(sx * 0.86, 0.46, 0.12);
      this.wheels.push(wg);
      this.squash.add(wg);
    }

    // barrel: blue tube up-field, 18 deg up, brass band, gold muzzle ring
    const bp: THREE.BufferGeometry[] = [];
    const L = 1.55;
    const tube = xf(new THREE.CylinderGeometry(0.26, 0.33, L, 16, 1), { p: [0, L / 2, 0] });
    bp.push(paint(tube, '#2F6BF0', '#1B3E9E'));
    bp.push(paint(xf(new THREE.TorusGeometry(0.32, 0.06, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, 0.22, 0] }), COL.gold, '#B7791F', 0.25));
    bp.push(paint(xf(new THREE.TorusGeometry(0.29, 0.045, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, L * 0.6, 0] }), '#F8FAFC', '#B9C6DE'));
    const lip = xf(new THREE.CylinderGeometry(0.36, 0.34, 0.24, 16, 1), { p: [0, L, 0] });
    bp.push(paint(lip, COL.gold, '#B7791F', 0.35));
    bp.push(paint(xf(new THREE.CircleGeometry(0.23, 12), { r: [-Math.PI / 2, 0, 0], p: [0, L + 0.125, 0] }), '#0A1430', '#0A1430'));
    const cap = xf(new THREE.SphereGeometry(0.34, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), { p: [0, 0, 0] });
    bp.push(paint(cap, '#2F6BF0', '#1B3E9E'));
    const bm = toonMesh(merge(bp), hull([tube, lip, cap]), { outlineColor: COL.navy, outlineWidth: 0.045, hi: 0.7 });
    this.barrel.add(bm.group);
    this.goldMats.push(bm.mat);
    this.barrel.position.set(-0.08, 1.02, 0.15);
    this.barrel.rotation.x = -(72 * Math.PI) / 180;
    this.barrel.updateMatrix();
    this.squash.add(this.barrel);
    // muzzle flash: a camera-facing star at the barrel tip
    const fq = new THREE.PlaneGeometry(1.5, 1.5);
    this.flash = new THREE.Mesh(fq, new THREE.ShaderMaterial({ vertexShader: FLASH_VS, fragmentShader: FLASH_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uK: this.flashU } }));
    this.flash.rotation.x = -(pitchDeg * Math.PI) / 180;
    this.flash.renderOrder = 9;
    const tip = new THREE.Vector3(0, L + 0.3, 0).applyMatrix4(this.barrel.matrix);
    this.flash.position.copy(tip);
    this.squash.add(this.flash);

    // snowman gunner on the rear deck, facing the camera
    const sp: THREE.BufferGeometry[] = [];
    const ssh: THREE.BufferGeometry[] = [];
    const ball = xf(new THREE.SphereGeometry(0.44, 16, 10), { s: [1, 0.92, 1], p: [0, 1.26, 0] });
    sp.push(paint(ball, PAL.snow, PAL.snowSh)); ssh.push(ball);
    const head = xf(new THREE.SphereGeometry(0.4, 18, 12), { p: [0, 1.9, 0] });
    sp.push(paint(head, PAL.snow, PAL.snowSh)); ssh.push(head);
    const scarf = xf(new THREE.TorusGeometry(0.32, 0.09, 6, 20), { r: [Math.PI / 2 + 0.15, 0, 0], p: [0, 1.58, 0.02] });
    paintBy(scarf, (p) => (Math.sin(Math.atan2(p.z, p.x) * 8) > 0.5 ? [PAL.white, '#E9C9CF'] : [PAL.red, PAL.redSh]));
    sp.push(scarf);
    sp.push(paint(xf(roundBox(0.15, 0.36, 0.05, 1, 0.3), { r: [0.4, 0.3, 0.3], p: [0.22, 1.44, 0.32] }), PAL.red, PAL.redSh));
    const capg = xf(new THREE.SphereGeometry(0.38, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1, 0.8, 1], r: [-1.45, 0, 0.1], p: [0.02, 1.9, -0.22] });
    sp.push(paint(capg, COL.blue, '#1B3E9E')); ssh.push(capg);
    sp.push(paint(xf(new THREE.TorusGeometry(0.35, 0.065, 5, 16), { r: [Math.PI / 2 - 1.45, 0.1, 0], p: [0.02, 1.96, -0.17] }), PAL.white, PAL.whiteSh));
    const pom = xf(new THREE.SphereGeometry(0.13, 7, 5), { p: [0.04, 1.9, -0.66] });
    sp.push(paint(pom, PAL.white, PAL.whiteSh)); ssh.push(pom);
    for (const by of [1.34, 1.15]) sp.push(paint(xf(new THREE.SphereGeometry(0.05, 6, 4), { p: [0, by, 0.42] }), COL.navy, COL.navy));
    sp.push(paint(xf(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 5), { r: [0.9, 0, 0.9], p: [-0.4, 1.4, -0.12] }), '#7C4A1E', '#4A2A10'));
    // the other arm waves (raised high: it reads from above)
    sp.push(paint(xf(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 5), { r: [0.2, 0, -0.55], p: [0.56, 1.62, 0.05] }), '#7C4A1E', '#4A2A10'));
    sp.push(paint(xf(new THREE.SphereGeometry(0.11, 7, 5), { p: [-0.52, 1.52, -0.3] }), PAL.red, PAL.redSh));
    sp.push(paint(xf(new THREE.SphereGeometry(0.12, 7, 5), { p: [0.72, 1.86, 0.1] }), PAL.red, PAL.redSh));
    const gm = toonMesh(merge(sp), hull(ssh), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.78 });
    this.gunner.add(gm.group);
    this.goldMats.push(gm.mat);
    // face patch centred on the camera direction (the camera looks down ~64 deg): no squashed, sleepy eyes
    this.faceTex = makeGunnerFaces();
    this.faceTex.repeat.set(0.5, 0.5);
    const fg = new THREE.SphereGeometry(0.405, 18, 12, Math.PI / 2 - 0.9, 1.8, Math.PI / 2 - 0.85, 1.7);
    xf(fg, { r: [-((pitchDeg - 6) * Math.PI) / 180, 0, 0] });
    xf(fg, { p: [0, 1.9, 0] });
    const face = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: this.faceTex, transparent: true, depthWrite: false }));
    face.renderOrder = 3;
    this.gunner.add(face);
    this.gunner.position.set(0.3, 0, 0.42);
    this.squash.add(this.gunner);
    this.setFace('happy');

    this.body.add(this.squash);
    this.body.scale.setScalar(CART_S);
    this.group.add(this.body);
    this.body.updateMatrixWorld(true);
    this.muzzle.set(0, L + 0.12, 0).applyMatrix4(this.barrel.matrix).multiplyScalar(CART_S);

    // snowy turntable: a raised disc with a blue rim; its groove is the FEVER meter
    const tp: THREE.BufferGeometry[] = [];
    const disc = new THREE.CylinderGeometry(RING_R, RING_R + 0.06, 0.16, 48, 1);
    xf(disc, { p: [0, 0.08, 0] });
    tp.push(paint(disc, '#F4F8FF', '#B8C9E6'));
    tp.push(paint(xf(new THREE.TorusGeometry(RING_R + 0.02, 0.07, 6, 48), { r: [Math.PI / 2, 0, 0], p: [0, 0.14, 0] }), '#3B7BF5', '#1E40AF'));
    this.group.add(toonMesh(merge(tp), hull([disc]), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.85 }).group);
    const ri = RING_R - 0.5, ro = RING_R - 0.14;
    const rg = new THREE.RingGeometry(ri - 0.04, ro + 0.8, 96, 1);
    rg.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false,
      uniforms: {
        uFill: { value: 0 }, uReady: { value: 0 }, uFever: { value: 0 }, uTime: time, uRi: { value: ri }, uRo: { value: ro },
        uBlue: { value: new THREE.Color('#2F7DFF') }, uBlueHi: { value: new THREE.Color('#7FD0FF') }, uGold: { value: new THREE.Color(PAL.gold) },
      },
    });
    const ring = new THREE.Mesh(rg, this.ringMat);
    ring.position.y = 0.175;
    ring.renderOrder = 2;
    this.group.add(ring);
    this.group.add(blobMesh(RING_R + 0.3, RING_R + 0.2, 0.25));
  }

  private setFace(name: GunnerFace) {
    this.face = name;
    const i = FACE_I[name];
    this.faceTex.offset.set((i % 2) * 0.5, i < 2 ? 0.5 : 0);
  }

  private cheerT = 0;
  shot(): void { this.recoil = 0.1; this.sqV -= 2.6; this.shoutT = 0.22; this.flashU.value = 1; }

  update(dt: number, o: { firing: boolean; meter: number; ready: boolean; fever: boolean; feverK: number; cheer: boolean; gold: number }): void {
    this.group.position.x = this.x;
    const vx = (this.x - this.lastX) / Math.max(dt, 1e-3);
    this.lastX = this.x;
    for (const w of this.wheels) w.rotation.x -= vx * dt / (0.46 * CART_S);
    this.body.rotation.z = THREE.MathUtils.clamp(-vx * 0.01, -0.12, 0.12);
    // squash & stretch: a damped spring kicked by every shot
    // (sub-stepped: explicit Euler on this stiff spring blows up above ~1/30 s, e.g. under the debug fast-forward)
    this.sqV = THREE.MathUtils.clamp(this.sqV, -12, 12);
    for (let left = Math.min(dt, 0.5); left > 1e-6; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.sqV += (-this.sqX * 260 - this.sqV * 16) * h;
      this.sqX += this.sqV * h;
    }
    if (!Number.isFinite(this.sqX) || !Number.isFinite(this.sqV)) { this.sqX = 0; this.sqV = 0; }
    const s = THREE.MathUtils.clamp(this.sqX, -0.22, 0.22);
    this.squash.scale.set(1 - s * 0.55, 1 + s, 1 - s * 0.55);
    this.recoil = Math.max(0, this.recoil - dt);
    const k = this.recoil > 0 ? Math.sin((this.recoil / 0.1) * Math.PI) : 0;
    this.barrel.position.z = 0.15 + k * 0.2;
    this.flashU.value = Math.max(0, this.flashU.value - dt * 9);
    this.flash.scale.setScalar(0.7 + this.flashU.value * 0.5);
    // (U1 A6) the win: the gunner jumps high (a squash on each landing), spins once, then keeps hopping and wiggling
    this.cheerT = o.cheer ? this.cheerT + dt : 0;
    const ct = this.cheerT;
    const hop = o.cheer ? Math.abs(Math.sin(ct * 6.5)) : 0;
    this.gunner.position.y = Math.max(0, -this.sqX) * 0.4 + hop * 0.62;
    const land = o.cheer && hop < 0.25 ? (0.25 - hop) * 0.6 : 0;
    this.gunner.scale.set(1 + land, 1 - land, 1 + land);
    this.gunner.rotation.y = o.cheer ? (ct < 1.1 ? (1 - Math.pow(1 - ct / 1.1, 3)) * Math.PI * 2 : 0) : 0;
    this.gunner.rotation.z = o.cheer ? Math.sin(ct * 9) * 0.16 : 0;
    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 2.5 + Math.random() * 2;
    this.shoutT = Math.max(0, this.shoutT - dt);
    let f: GunnerFace = o.cheer ? 'cheer' : o.firing && this.shoutT > 0 ? 'shout' : 'happy';
    if (this.blink < 0 && f === 'happy') f = 'blink';
    if (f !== this.face) this.setFace(f);
    for (const m of this.goldMats) (m.uniforms.uMatTint.value as THREE.Vector4).set(1, 0.82, 0.25, 0.4 * o.gold);
    const u = this.ringMat.uniforms;
    u.uFever.value = o.fever ? 1 : 0;
    u.uReady.value = o.ready && !o.fever ? 1 : 0;
    u.uFill.value = o.fever ? o.feverK : o.meter;
  }
}
