// Aim feedback (GDD 3.4 / 7): the beam from the muzzle to the gate row along the cannon x (bodies fly
// straight), coloured by what it will hit: gate (blue-white), stage-3 good half (green) or ÷2 half (purple),
// curb bypass (grey). Stage 4: a ghost outline of the moving gate where it will be when a body fired now
// arrives, plus a reticle at the beam end that turns green when inside the ghost.
import * as THREE from 'three';
import { ZK } from './camera';
import { ARENA } from './palette';

const dz = (simZ: number) => -ZK * simZ;

const BEAM_FS = /* glsl */ `
uniform float uTime; uniform vec3 uColor; uniform float uAlpha;
varying vec2 vUv;
void main() {
  float ex = abs(vUv.x - 0.5) * 2.0;
  float core = 1.0 - smoothstep(0.15, 0.5, ex);
  float glow = 1.0 - smoothstep(0.4, 1.0, ex);
  float ch = fract(vUv.y * 3.2 - ex * 0.45 - uTime * 2.2);
  float chev = smoothstep(0.0, 0.06, ch) * (1.0 - smoothstep(0.22, 0.3, ch));
  float fade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
  vec3 c = mix(uColor, vec3(1.0), core * 0.55 + chev * 0.4);
  float a = uAlpha * fade * (glow * 0.45 + core * 0.35 + chev * glow * 0.45);
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;
const RET_FS = /* glsl */ `
uniform vec3 uColor; uniform float uTime; varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p);
  float ring = 1.0 - smoothstep(0.08, 0.14, abs(r - 0.72));
  float dot = 1.0 - smoothstep(0.14, 0.22, r);
  float ticks = (1.0 - smoothstep(0.08, 0.12, min(abs(p.x), abs(p.y)))) * step(0.78, r) * (1.0 - step(1.0, r));
  float a = max(max(ring, dot), ticks);
  vec3 c = mix(vec3(0.08, 0.14, 0.29), uColor, step(0.5, max(ring * (1.0 - smoothstep(0.08, 0.1, abs(r - 0.72))), dot * (1.0 - smoothstep(0.1, 0.15, r)))));
  c = mix(uColor, c, 0.35);
  if (a < 0.02) discard;
  gl_FragColor = vec4(c, a * 0.95);
}`;
const GHOST_FS = /* glsl */ `
uniform vec3 uColor; uniform float uTime; uniform vec2 uSize; varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * uSize;
  vec2 d = uSize * 0.5 - abs(p);
  float edge = 1.0 - smoothstep(0.05, 0.11, min(d.x, d.y));
  float dash = step(0.45, fract((p.x + p.y) * 2.0 - uTime * 1.5));
  float fill = 0.12;
  float a = max(edge * (0.55 + 0.45 * dash), fill);
  gl_FragColor = vec4(uColor, a * 0.85);
}`;
const VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export interface AimState {
  on: boolean;
  cannonX: number;
  gateX: number;     // centre of the gate the beam meets (lane gate)
  gateHW: number;
  split: number;     // stage 3: +-1 good side of that lane, 0 otherwise
  laneCentre: number;
  ghostX: number | null; // stage 4: predicted gate centre at arrival
  gateLive: boolean; // false when the front is at/below the gate row (bypass)
}

export class Aim {
  readonly group = new THREE.Group();
  private readonly beam: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly ret: THREE.Mesh;
  private readonly retMat: THREE.ShaderMaterial;
  private readonly ghost: THREE.Mesh;
  private readonly ghostMat: THREE.ShaderMaterial;
  private readonly ghostPosts: THREE.Mesh[] = [];
  /** what the beam will hit: 'gate' | 'good' | 'div' | 'bypass' (for hints / tests) */
  lands: 'gate' | 'good' | 'div' | 'bypass' = 'gate';

  constructor(time: THREE.IUniform) {
    const bg = new THREE.PlaneGeometry(0.62, 1, 1, 1);
    bg.rotateX(-Math.PI / 2);
    bg.translate(0, 0, -0.5);
    this.beamMat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: BEAM_FS, transparent: true, depthWrite: false, uniforms: { uTime: time, uColor: { value: new THREE.Color('#4FA0FF') }, uAlpha: { value: 1 } } });
    this.beam = new THREE.Mesh(bg, this.beamMat);
    this.beam.renderOrder = 1;
    const rg = new THREE.PlaneGeometry(0.9, 0.9);
    rg.rotateX(-Math.PI / 2);
    this.retMat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: RET_FS, transparent: true, depthWrite: false, uniforms: { uTime: time, uColor: { value: new THREE.Color('#FFFFFF') } } });
    this.ret = new THREE.Mesh(rg, this.retMat);
    this.ret.renderOrder = 5;
    const gg = new THREE.PlaneGeometry(1, 1);
    gg.rotateX(-Math.PI / 2);
    this.ghostMat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: GHOST_FS, transparent: true, depthWrite: false, uniforms: { uTime: time, uColor: { value: new THREE.Color('#BFE6FF') }, uSize: { value: new THREE.Vector2(1.4, 0.8) } } });
    this.ghost = new THREE.Mesh(gg, this.ghostMat);
    this.ghost.renderOrder = 4;
    const pm = new THREE.MeshBasicMaterial({ color: '#DFF2FF', transparent: true, opacity: 0.45, depthWrite: false });
    for (let i = 0; i < 2; i++) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 1.3, 8), pm);
      p.renderOrder = 4;
      this.ghostPosts.push(p);
      this.group.add(p);
    }
    this.group.add(this.beam, this.ret, this.ghost);
  }

  update(s: AimState): void {
    this.group.visible = s.on;
    if (!s.on) return;
    const z0 = dz(ARENA.MUZZLE_Z - 0.35), z1 = dz(ARENA.GATE_Z - 0.05);
    this.beam.position.set(s.cannonX, 0.035, z0);
    this.beam.scale.set(1, 1, Math.abs(z1 - z0));
    this.ret.position.set(s.cannonX, 0.045, z1);
    // what will the shot hit?
    const gx = s.ghostX ?? s.gateX;
    const dx = s.cannonX - gx;
    let col = '#4FA0FF', retCol = '#FFFFFF';
    if (!s.gateLive) { this.lands = 'bypass'; col = '#9AA6BF'; }
    else if (Math.abs(dx) > s.gateHW + 0.05) { this.lands = 'bypass'; col = '#9AA6BF'; retCol = s.ghostX !== null ? '#FF8A7A' : '#FFFFFF'; }
    else if (s.split) {
      const good = (s.cannonX - s.laneCentre) * s.split > 0;
      this.lands = good ? 'good' : 'div';
      col = good ? '#46C46A' : '#9B4DE0';
      retCol = good ? '#9BE564' : '#C9A0FF';
    } else { this.lands = 'gate'; retCol = s.ghostX !== null ? '#9BE564' : '#FFFFFF'; }
    (this.beamMat.uniforms.uColor.value as THREE.Color).set(col);
    (this.retMat.uniforms.uColor.value as THREE.Color).set(retCol);
    // stage 4 ghost
    const g = s.ghostX !== null;
    this.ghost.visible = g;
    for (const p of this.ghostPosts) p.visible = g;
    if (g) {
      const w = 2 * s.gateHW + 0.4;
      this.ghost.position.set(gx, 0.04, dz(ARENA.GATE_Z));
      this.ghost.scale.set(w, 1, 0.9);
      (this.ghostMat.uniforms.uSize.value as THREE.Vector2).set(w, 0.9);
      (this.ghostMat.uniforms.uColor.value as THREE.Color).set(this.lands === 'gate' ? '#9BE564' : '#BFE6FF');
      this.ghostPosts[0].position.set(gx - s.gateHW - 0.2, 0.65, dz(ARENA.GATE_Z));
      this.ghostPosts[1].position.set(gx + s.gateHW + 0.2, 0.65, dz(ARENA.GATE_Z));
    }
  }
}
