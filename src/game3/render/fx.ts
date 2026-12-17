// P0b prototype FX: the stream ribbon (a glowing lane from the muzzle to wherever the stream lands, with dashes
// flowing up-field) and blue speed streaks behind every body in flight (the R2.2 Trails class, recoloured).
import * as THREE from 'three';
import { Trails } from '../../render/particles';

const RIB_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RIB_FS = /* glsl */ `
uniform float uTime; uniform float uLen; uniform float uOn; uniform vec3 uCol;
varying vec2 vUv;
void main(){
  float ex = abs(vUv.x - 0.5) * 2.0;
  float body = 1.0 - smoothstep(0.55, 1.0, ex);
  float core = 1.0 - smoothstep(0.0, 0.35, ex);
  // dashes flowing up-field (vUv.y = 0 at the muzzle, 1 at the far end), spaced in world units
  float d = fract(vUv.y * uLen * 1.1 - uTime * 7.0);
  float dash = smoothstep(0.0, 0.15, d) * (1.0 - smoothstep(0.45, 0.6, d));
  float fadeEnds = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.85, 1.0, vUv.y));
  float a = (body * 0.38 + core * (0.25 + dash * 0.6)) * fadeEnds * uOn;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(uCol, vec3(1.0), core * dash * 0.7), min(0.95, a));
}`;

export class Ribbon {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  constructor(time: THREE.IUniform) {
    const g = new THREE.PlaneGeometry(1, 1);
    g.rotateX(-Math.PI / 2);
    // uv.y = 0 at +z (muzzle side), 1 at -z
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: RIB_VS, fragmentShader: RIB_FS, transparent: true, depthWrite: false,
      uniforms: { uTime: time, uLen: { value: 5 }, uOn: { value: 0 }, uCol: { value: new THREE.Color('#2F86F0') } },
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
  }
  /** lane from (x, z0) up-field to z1 (z1 < z0); on = 0..1 */
  set(x: number, z0: number, z1: number, width: number, on: number): void {
    const len = Math.max(0.2, z0 - z1);
    this.mesh.position.set(x, 0.04, (z0 + z1) / 2);
    this.mesh.scale.set(width, 1, len);
    this.mat.uniforms.uLen.value = len;
    this.mat.uniforms.uOn.value = on;
  }
}

export function streamTrails(): Trails {
  const t = new Trails(420);
  ((t.mesh.material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color).set('#3F8EFF');
  return t;
}
