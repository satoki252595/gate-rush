// The hero (GDD 13.1 / 8): a round snow body (1.6 u) on a stone-brick ring, a red knitted scarf that flaps,
// a big dark-blue barrel worn like a hat (pointing up-field), a painted face (blinks, mouth opens per shot,
// six states), a hat slot, all on a snow mound carrying the FEVER ring (meter arc, blue READY, gold FEVER).
// Local space: origin = cannon (sim x, z = 0); the face looks at the camera (+Z); the barrel points -Z.
import * as THREE from 'three';
import { PAL } from '../palette';
import { flapBy, hull, merge, paint, paintBy, roundBox, xf } from '../geom';
import { blobMesh, toonMesh } from '../materials';
import { FACE_INDEX, makeFaceAtlas, type FaceName } from '../textures';
import { buildHat } from './hats';

export type CannonFace = 'normal' | 'fire' | 'worried' | 'hurt' | 'cheer' | 'sad';

const RING_VS = /* glsl */ `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FS = /* glsl */ `
uniform float uFill; uniform float uReady; uniform float uFever; uniform float uTime;
uniform vec3 uTrack; uniform vec3 uBlue; uniform vec3 uBlueHi; uniform vec3 uGold;
varying vec2 vP;
void main(){
  float r = length(vP);
  float a01 = fract(atan(vP.x, -vP.y) / 6.2831853 + 1.0);
  float ri = 1.04, ro = 1.26;
  float band = smoothstep(ri - 0.015, ri + 0.015, r) * (1.0 - smoothstep(ro - 0.015, ro + 0.015, r));
  float rim = smoothstep(ri - 0.05, ri - 0.015, r) * (1.0 - smoothstep(ri - 0.015, ri, r))
            + smoothstep(ro, ro + 0.015, r) * (1.0 - smoothstep(ro + 0.015, ro + 0.05, r));
  vec3 c = uTrack; float a = 0.5 * band;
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
  // ticks every 1/8 on the track
  float tick = 1.0 - smoothstep(0.0, 0.006, abs(fract(a01 * 8.0 + 0.5) - 0.5) / 8.0);
  c = mix(c, vec3(1.0), tick * band * 0.35);
  // navy rim lines and a soft halo when READY / FEVER
  vec3 navy = vec3(0.078, 0.137, 0.294);
  c = mix(c, navy, clamp(rim, 0.0, 1.0));
  a = max(a, rim * 0.85);
  float halo = (uReady > 0.5 || uFever > 0.5) ? (1.0 - smoothstep(ro + 0.04, ro + 0.3, r)) * step(ro + 0.04, r) * (0.55 + 0.25 * sin(uTime * 7.85)) : 0.0;
  if (halo > a) { c = uFever > 0.5 ? uGold : uBlueHi; a = halo; }
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;

export interface CannonState {
  x: number;
  firing: boolean;
  face: CannonFace;
  meter: number;
  meterCap: number;
  ready: boolean;
  fever: boolean;
  feverT: number;
  /** length of this FEVER (s): 7, or 11 with the Frost Heart pick; the ring drains feverT / feverDur */
  feverDur?: number;
}

export class Cannon {
  readonly group = new THREE.Group();
  /** child anchor where hats are mounted (GDD 5.11) */
  readonly hatSlot = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly barrel = new THREE.Group();
  private readonly faceTex: THREE.CanvasTexture;
  private readonly faceMesh: THREE.Mesh;
  private readonly ringMat: THREE.ShaderMaterial;
  private readonly flapMats: THREE.ShaderMaterial[] = [];
  private blinkT = 2.5;
  private blinkOn = 0;
  private shotT = 0;
  private recoilT = 0;
  private hurtT = 0;
  private hat = -1;
  /** R2 FEVER show: gold look (0..1), scale kick (0..1), meshes to tint, golden rings around the snowman */
  private goldK = 0;
  private popK = 0;
  private spinT = 0;
  private readonly goldMats: THREE.ShaderMaterial[] = [];
  private readonly rings: THREE.Mesh[] = [];
  /** barrel tip in local space (for muzzle FX) */
  readonly muzzle = new THREE.Vector3();

  constructor(time: THREE.IUniform) {
    const g = this.group;
    // ---- mound (snow) + stone ring + snow ball + scarf ring = one merged toon mesh
    const parts: THREE.BufferGeometry[] = [];
    const mound = new THREE.LatheGeometry(
      [[0, 0.25], [1.2, 0.25], [1.34, 0.21], [1.44, 0.12], [1.5, 0.0]].map(([r, y]) => new THREE.Vector2(r, y)).reverse(),
      28,
    );
    parts.push(paint(mound, PAL.snow, PAL.snowSh));
    const core = xf(new THREE.CylinderGeometry(0.66, 0.7, 0.36, 12, 1), { p: [0, 0.43, 0] });
    parts.push(paint(core, PAL.stoneB, PAL.stoneSh));
    const N = 11;
    for (let course = 0; course < 2; course++) {
      for (let i = 0; i < N; i++) {
        const a = ((i + course * 0.5) / N) * Math.PI * 2;
        const st = roundBox(0.42, 0.17, 0.2, 1, 0.45);
        xf(st, { r: [0, -a + Math.PI / 2, 0], p: [Math.cos(a) * 0.72, 0.34 + course * 0.18, Math.sin(a) * 0.72] });
        const light = (i + course) % 2 === 0;
        parts.push(paint(st, light ? PAL.stoneA : PAL.stoneB, PAL.stoneSh));
      }
    }
    const bc = new THREE.Vector3(0, 1.22, 0);
    const ball = xf(new THREE.SphereGeometry(0.8, 22, 14), { s: [1, 0.93, 1], p: [bc.x, bc.y, bc.z] });
    parts.push(paint(ball, PAL.snow, PAL.snowSh));
    // knitted scarf ring (red with white stripes), front dips lower
    const scarf = new THREE.TorusGeometry(0.71, 0.16, 6, 28);
    xf(scarf, { r: [Math.PI / 2 + 0.12, 0, 0], p: [0, bc.y - 0.36, 0.02] });
    paintBy(scarf, (p) => {
      const a = Math.atan2(p.z, p.x);
      return Math.sin(a * 9) > 0.55 ? [PAL.white, '#E9C9CF'] : [PAL.red, PAL.redSh];
    });
    parts.push(scarf);
    const knot = xf(new THREE.SphereGeometry(0.2, 8, 6), { p: [0.5, bc.y - 0.42, 0.6] });
    parts.push(paint(knot, PAL.red, PAL.redSh));
    const main = toonMesh(merge(parts), hull(parts), { outlineColor: PAL.navy, outlineWidth: 0.06, hi: 0.78 });
    this.body.add(main.group);
    this.goldMats.push(main.mat);

    // ---- scarf tails (flap 2 Hz, faster while firing)
    const tails: THREE.BufferGeometry[] = [];
    for (const [ox, rz] of [[0.0, 0.35], [0.14, -0.05]] as const) {
      const tl = new THREE.BoxGeometry(0.2, 0.62, 0.05, 1, 5, 1);
      xf(tl, { p: [0, -0.31, 0] });
      paintBy(tl, (p) => (p.y < -0.48 ? [PAL.white, '#E9C9CF'] : [PAL.red, PAL.redSh]));
      flapBy(tl, (p) => Math.min(1, -p.y / 0.62));
      xf(tl, { r: [0.5, 0.5, rz], p: [0.55 + ox, bc.y - 0.46, 0.66] });
      tails.push(tl);
    }
    const tailGeo = merge(tails);
    const tm = toonMesh(tailGeo, null, { flap: { freq: Math.PI * 4, amp: 0.07 }, side: THREE.DoubleSide });
    this.flapMats.push(tm.mat);
    this.body.add(tm.group);

    // ---- face: painted atlas on a sphere patch facing the camera (centre 32 deg above the equator)
    this.faceTex = makeFaceAtlas();
    this.faceTex.repeat.set(0.25, 0.5);
    const elev = (50 * Math.PI) / 180;
    const fg = new THREE.SphereGeometry(0.814, 20, 14, Math.PI / 2 - 0.85, 1.7, Math.PI / 2 - 0.8, 1.6);
    xf(fg, { r: [-elev, 0, 0] });
    xf(fg, { s: [1, 0.93, 1], p: [bc.x, bc.y, bc.z] });
    this.faceMesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: this.faceTex, transparent: true, depthWrite: false }));
    this.faceMesh.renderOrder = 3;
    this.body.add(this.faceMesh);
    this.setFace('normal');

    // ---- barrel worn like a hat: base on the crown, pointing up-field and 22 deg up
    const bparts: THREE.BufferGeometry[] = [];
    const L = 1.05;
    const tube = xf(new THREE.CylinderGeometry(0.3, 0.26, L, 16, 1), { p: [0, L / 2, 0] });
    bparts.push(paint(tube, PAL.barrel, PAL.barrelSh));
    const lip = xf(new THREE.TorusGeometry(0.31, 0.09, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, L, 0] });
    bparts.push(paint(lip, PAL.barrelRing, '#4C78C8'));
    const band = xf(new THREE.TorusGeometry(0.3, 0.065, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, 0.2, 0] });
    bparts.push(paint(band, PAL.gold, PAL.goldSh, 0.2));
    const hole = xf(new THREE.CircleGeometry(0.24, 12), { r: [-Math.PI / 2, 0, 0], p: [0, L + 0.01, 0] });
    const band2 = xf(new THREE.TorusGeometry(0.29, 0.05, 6, 18), { r: [Math.PI / 2, 0, 0], p: [0, L * 0.62, 0] });
    bparts.push(paint(band2, PAL.barrelRing, '#4C78C8'));
    bparts.push(paint(hole, '#0A1430', '#0A1430'));
    const btm = toonMesh(merge(bparts), hull([tube, lip, band, band2]), { outlineColor: PAL.navy, outlineWidth: 0.06, hi: 0.72 });
    this.barrel.add(btm.group);
    this.goldMats.push(btm.mat);
    // FEVER armour: two golden rings around the snowman (hidden until the FEVER show / FEVER state)
    for (const [r, y, tube] of [[0.98, bc.y - 0.1, 0.075], [0.82, bc.y + 0.5, 0.055]] as const) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r, tube, 8, 36),
        new THREE.MeshBasicMaterial({ color: PAL.goldHi, transparent: true, opacity: 0, depthWrite: false, fog: false }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, y, 0);
      ring.renderOrder = 4;
      ring.visible = false;
      this.rings.push(ring);
      this.body.add(ring);
    }
    this.barrel.position.set(0, bc.y + 0.62, -0.34);
    this.barrel.rotation.x = -(56 * Math.PI) / 180;
    // hat slot: on the crown, in front of the barrel (camera side), tilted jauntily
    this.hatSlot.position.set(-0.34, bc.y + 0.66, 0.16);
    this.hatSlot.rotation.set(-0.35, 0, 0.32);
    this.hatSlot.scale.setScalar(1.45);
    this.body.add(this.hatSlot);
    this.body.add(this.barrel);
    this.barrel.updateMatrix();
    this.muzzle.set(0, L, 0).applyMatrix4(this.barrel.matrix);

    g.add(this.body);

    // ---- FEVER ring on the mound top + soft ground shadow
    const rg = new THREE.RingGeometry(0.98, 1.6, 72, 1);
    rg.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false,
      uniforms: {
        uFill: { value: 0 }, uReady: { value: 0 }, uFever: { value: 0 }, uTime: time,
        uTrack: { value: new THREE.Color(PAL.navy) }, uBlue: { value: new THREE.Color(PAL.blue) },
        uBlueHi: { value: new THREE.Color('#7FD0FF') }, uGold: { value: new THREE.Color(PAL.gold) },
      },
    });
    const ring = new THREE.Mesh(rg, this.ringMat);
    ring.position.y = 0.262;
    ring.renderOrder = 2;
    g.add(ring);
    g.add(blobMesh(1.75, 1.6, 0.28));
  }

  private setFace(name: FaceName) {
    const i = FACE_INDEX[name];
    this.faceTex.offset.set((i % 4) * 0.25, i < 4 ? 0.5 : 0);
  }

  /** call on every shot event: mouth opens, recoil */
  shot(): void { this.shotT = 0.075; this.recoilT = 0.08; }
  hurt(): void { this.hurtT = 0.4; }
  /** FEVER show (render/fever-show.ts): gold look 0..1 and a transient scale kick 0..1 */
  setGold(k: number, pop = 0): void { this.goldK = k; this.popK = pop; }

  setHat(i: number): void {
    if (i === this.hat) return;
    this.hat = i;
    this.hatSlot.clear();
    if (i < 0) return;
    const h = buildHat(i % 5);
    const m = toonMesh(h.geo, h.hull, { outlineColor: PAL.navy, outlineWidth: 0.035, hi: 0.72 });
    this.hatSlot.add(m.group);
  }

  /** lose: the hero is knocked over (k 0..1); win: happy hop (k 0..1 phase) */
  private topK = 0;
  private hopT = -1;
  topple(k: number): void { this.topK = k; }
  hop(): void { this.hopT = 0; }

  update(dt: number, s: CannonState): void {
    this.group.position.x = s.x;
    this.body.rotation.z = this.topK * 1.25;
    this.body.position.x = this.topK * 0.55;
    this.body.position.y = this.topK * -0.25;
    if (this.hopT >= 0) {
      this.hopT += dt;
      const u = (this.hopT % 0.55) / 0.55;
      this.body.position.y = Math.sin(u * Math.PI) * 0.45;
      if (this.hopT > 2.2) { this.hopT = -1; this.body.position.y = 0; }
    }
    // face selection: hurt flash > shot mouth > state; blink only on calm faces
    this.blinkT -= dt;
    if (this.blinkT <= 0) { this.blinkOn = 0.12; this.blinkT = 3 + Math.random() * 2; }
    this.blinkOn = Math.max(0, this.blinkOn - dt);
    this.shotT = Math.max(0, this.shotT - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
    let f: FaceName = s.face;
    if (this.hurtT > 0) f = 'hurt';
    else if (s.face === 'normal' || s.face === 'fire') {
      if (s.firing) f = this.shotT > 0 ? 'fire' : s.face === 'fire' ? 'fire' : 'normal';
      if (!s.firing && this.blinkOn > 0) f = 'blink';
    } else if (s.face === 'worried' && this.blinkOn > 0) f = 'blink';
    this.setFace(f);
    // recoil: barrel kicks back along its axis, body squashes (easeOutBack-ish)
    this.recoilT = Math.max(0, this.recoilT - dt);
    const k = this.recoilT > 0 ? Math.sin((this.recoilT / 0.08) * Math.PI) : 0;
    // gold: a bigger barrel, golden body tint, spinning rings; popK is the entry kick of the FEVER show
    const gk = this.goldK, pk = this.popK;
    this.barrel.scale.set(1 + 0.3 * gk + 0.25 * pk, 1 - 0.1 * k + 0.22 * gk + 0.25 * pk, 1 + 0.3 * gk + 0.25 * pk);
    this.body.scale.set(1 + 0.03 * k + 0.22 * pk, 1 - 0.05 * k + 0.22 * pk, 1 + 0.03 * k + 0.22 * pk);
    for (const m of this.goldMats) (m.uniforms.uMatTint.value as THREE.Vector4).set(1, 0.8, 0.22, (m === this.goldMats[1] ? 0.7 : 0.38) * gk + 0.25 * pk);
    this.spinT += dt;
    this.rings.forEach((r, i) => {
      r.visible = gk > 0.01;
      (r.material as THREE.MeshBasicMaterial).opacity = Math.min(1, gk * 1.1) * (0.8 + 0.2 * Math.sin(this.spinT * 9 + i * 2));
      r.rotation.x = Math.PI / 2 + 0.16 * Math.sin(this.spinT * 6 + i * 2.1);
      r.rotation.y = 0.16 * Math.cos(this.spinT * 6 + i * 2.1);
      r.scale.setScalar(1 + 0.3 * pk * (i + 1));
    });
    for (const m of this.flapMats) m.uniforms.uFlapFreq.value = Math.PI * 2 * (s.firing ? 4 : 2);
    // ring
    const u = this.ringMat.uniforms;
    u.uFever.value = s.fever ? 1 : 0;
    u.uReady.value = s.ready && !s.fever ? 1 : 0;
    u.uFill.value = s.fever ? Math.min(1, Math.max(0, s.feverT / Math.max(0.1, s.feverDur ?? 7))) : s.meterCap > 0 ? Math.min(1, s.meter / s.meterCap) : 0;
  }
}
