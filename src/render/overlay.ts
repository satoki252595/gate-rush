// Screen-space overlay, one full-screen draw (only when something is active): colour flash, RAGE red vignette
// growing with the multiplier, lose red wash, SURGE amber edge pulse, FEVER speed lines.
import * as THREE from 'three';

const VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FS = /* glsl */ `
uniform vec4 uFlash; uniform float uRage; uniform float uWash; uniform float uSurge; uniform float uSpeed; uniform float uGold; uniform float uTime; uniform float uAspect;
varying vec2 vUv;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 2.0;
  float r = length(p);
  float edge = smoothstep(0.55, 1.35, r);
  vec3 c = vec3(0.0); float a = 0.0;
  // RAGE vignette
  if (uRage > 0.0) { float k = edge * uRage * (0.85 + 0.15 * sin(uTime * 5.0)); c = mix(c, vec3(0.75, 0.05, 0.05), step(a, k)); a = max(a, k); }
  // SURGE amber edge pulse
  if (uSurge > 0.0) { float k = smoothstep(0.8, 1.45, r) * uSurge * (0.5 + 0.5 * sin(uTime * 9.0)); if (k > a) { c = vec3(1.0, 0.55, 0.1); a = k; } }
  // FEVER speed lines (radial streaks, outer ring only)
  if (uSpeed > 0.0) {
    float ang = atan(p.y, p.x);
    float id = floor((ang + 3.14159) / 6.28318 * 64.0);
    float on = step(0.55, hash(id + floor(uTime * 12.0) * 7.0));
    float streak = on * smoothstep(0.75, 1.3, r) * (1.0 - smoothstep(0.0, 0.025, abs(fract((ang + 3.14159) / 6.28318 * 64.0) - 0.5) - 0.1));
    float k = streak * uSpeed * 0.55;
    if (k > a * 0.5) { c = mix(c, vec3(1.0, 0.95, 0.7), k); a = max(a, k); }
  }
  // FEVER show: warm gold wash, strongest at the screen edge and thin over the lanes (R2 B5, gone by 0.8 s)
  if (uGold > 0.0) { float k = uGold * (0.1 + 0.5 * edge); c = mix(c, vec3(1.0, 0.84, 0.32), k / max(a + k, 0.001)); a = max(a, k); }
  // lose wash
  if (uWash > 0.0) { float k = uWash * (0.35 + 0.45 * edge); c = mix(c, vec3(0.8, 0.08, 0.08), k / max(a + k, 0.001)); a = max(a, k); }
  // flash on top
  if (uFlash.a > 0.0) { c = mix(c, uFlash.rgb, uFlash.a / max(uFlash.a + a * (1.0 - uFlash.a), 0.001)); a = uFlash.a + a * (1.0 - uFlash.a); }
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, a);
}`;

export class Overlay {
  readonly mesh: THREE.Mesh;
  private readonly u: Record<string, THREE.IUniform>;
  private flashC = new THREE.Color();
  private flashA0 = 0;
  private flashT = 1;
  private flashDur = 1;
  rage = 0;
  wash = 0;
  surge = 0;
  speed = 0;
  /** FEVER show gold wash 0..1 (set by FeverShow) */
  gold = 0;

  constructor(time: THREE.IUniform) {
    const g = new THREE.PlaneGeometry(2, 2);
    const m = new THREE.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, transparent: true, depthTest: false, depthWrite: false,
      uniforms: {
        uFlash: { value: new THREE.Vector4() }, uRage: { value: 0 }, uWash: { value: 0 }, uSurge: { value: 0 }, uSpeed: { value: 0 }, uGold: { value: 0 },
        uTime: time, uAspect: { value: 0.68 },
      },
    });
    this.u = m.uniforms;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;
  }

  /** css colour (hex or rgba()) */
  flash(color: string, dur: number): void {
    const m = /rgba?\(([^)]+)\)/.exec(color);
    if (m) {
      const [r, g, b, a] = m[1].split(',').map((s) => parseFloat(s));
      this.flashC.setRGB(r / 255, g / 255, b / 255);
      this.flashA0 = isNaN(a) ? 0.8 : a;
    } else {
      this.flashC.set(color as THREE.ColorRepresentation);
      this.flashA0 = 0.75;
    }
    this.flashDur = Math.max(0.03, dur);
    this.flashT = 0;
  }

  update(dt: number, aspect: number): void {
    this.flashT += dt;
    const fa = this.flashT < this.flashDur ? this.flashA0 * (1 - this.flashT / this.flashDur) : 0;
    (this.u.uFlash.value as THREE.Vector4).set(this.flashC.r, this.flashC.g, this.flashC.b, fa);
    this.u.uRage.value = this.rage;
    this.u.uWash.value = this.wash;
    this.u.uSurge.value = this.surge;
    this.u.uSpeed.value = this.speed;
    this.u.uGold.value = this.gold;
    this.u.uAspect.value = aspect;
    this.mesh.visible = fa > 0 || this.rage > 0 || this.wash > 0 || this.surge > 0 || this.speed > 0 || this.gold > 0;
  }
}
