// Cheap toon pipeline (GDD 13.1): 3 tones from per-vertex colours (shade / base / highlight), a white
// rim light from the back-left (strength 0.35), a warm directional tint, distance fog, and an inverted-hull
// outline pass. The same shader source runs instanced (crowds: one draw for thousands of units) or plain.
import * as THREE from 'three';
import { col, type Col } from './geom';
import { GROUND_GLSL } from './palette';

/** Uniforms shared by every toon material (one write per frame updates all of them). */
export const shared = {
  uTime: { value: 0 },
  uLightDir: { value: new THREE.Vector3(0.55, 0.78, 0.3).normalize() },
  uRimDir: { value: new THREE.Vector3(-0.72, 0.38, -0.58).normalize() },
  uRimStrength: { value: 0.35 },
  uDirColor: { value: new THREE.Color('#FFF6E0') },
  uFogColor: { value: new THREE.Color('#E8F7FF') },
  /** fog runs on display depth (-Z) */
  uFogNear: { value: 9 },
  uFogFar: { value: 17 },
  uFogMax: { value: 0.45 },
};

const TOON_VS = /* glsl */ `
attribute vec3 aBase;
attribute vec4 aShade;
#ifdef INSTANCED
attribute vec3 iPos;
attribute vec4 iP;          // x scale, y phase, z yaw, w tint (+gold / -white flash / -2..-3 darken)
attribute vec2 iQ;          // x squash (y scale), y bob-rate multiplier
uniform float uBobFreq;
uniform float uBobAmp;
uniform float uTilt;
#endif
#ifdef FLAP
attribute float aFlap;
uniform float uFlapFreq;
uniform float uFlapAmp;
#endif
uniform float uTime;
uniform float uOutline;
varying vec3 vN;
varying vec3 vW;
varying vec3 vBase;
varying vec4 vShade;
varying float vTint;

mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }

void main() {
  vec3 p = position;
  vec3 n = normal;
#ifdef FLAP
  float fw = aFlap;
  p.x += sin(uTime * uFlapFreq - p.y * 6.0 + p.z * 2.0) * uFlapAmp * fw;
  p.z += cos(uTime * uFlapFreq * 0.9 - p.y * 5.0) * uFlapAmp * 0.6 * fw;
#endif
#ifdef INSTANCED
  float s = iP.x;
  #ifdef OUTLINE
  p += n * (uOutline * mix(1.0, s, 0.45) / s);
  #endif
  float ph = uTime * uBobFreq * iQ.y + iP.y;
  float st = sin(ph);
  mat3 R = rotY(iP.z) * rotZ(st * uTilt);
  p.y *= iQ.x;
  p = R * p;
  n = R * n;
  p *= s;
  p.y += abs(st) * uBobAmp * s;
  vec4 w = vec4(iPos + p, 1.0);
  vTint = iP.w;
#else
  #ifdef OUTLINE
  p += n * uOutline;
  #endif
  vec4 w = modelMatrix * vec4(p, 1.0);
  n = mat3(modelMatrix) * n;
  vTint = 0.0;
#endif
  vW = w.xyz;
  vN = n;
  vBase = aBase;
  vShade = aShade;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const TOON_FS = /* glsl */ `
uniform vec3 uLightDir;
uniform vec3 uRimDir;
uniform float uRimStrength;
uniform vec3 uDirColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uFogMax;
uniform vec3 uTintColor;
uniform vec3 uOutlineColor;
uniform vec4 uMatTint;
uniform float uHi;
uniform float uSh;
uniform float uDirK;
varying vec3 vN;
varying vec3 vW;
varying vec3 vBase;
varying vec4 vShade;
varying float vTint;

void main() {
#ifdef OUTLINE
  vec3 c = uOutlineColor;
#else
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vW);
  vec3 base = vBase;
  vec3 sh = vShade.rgb;
  // tint channel: (0,1] gold-ish uTintColor, [-1,0) white flash, [-3,-2] darken (depth / overrun)
  if (vTint > 0.0) { base = mix(base, uTintColor, vTint * 0.85); sh = mix(sh, uTintColor * 0.7, vTint * 0.85); }
  float dk = clamp(-vTint - 2.0, 0.0, 1.0);
  base *= 1.0 - dk * 0.55; sh *= 1.0 - dk * 0.45;
  float ndl = dot(N, uLightDir);
  float aa = fwidth(ndl) * 0.75 + 0.01;
  float tS = smoothstep(uSh - aa, uSh + aa, ndl);
  float tH = smoothstep(uHi - aa, uHi + aa, ndl);
  vec3 hi = mix(base, vec3(1.0), 0.42);
  vec3 c = mix(sh, base, tS);
  c = mix(c, hi, tH);
  c *= mix(vec3(1.0), uDirColor, uDirK * tS);
  c = mix(c, mix(base, hi, 0.3 + 0.3 * tH), vShade.a);
  float fr = 1.0 - clamp(dot(N, V), 0.0, 1.0);
  float rim = smoothstep(0.5, 0.66, fr) * smoothstep(-0.05, 0.35, dot(N, uRimDir));
  c += uRimStrength * rim;
  if (vTint < 0.0 && vTint >= -1.0) c = mix(c, vec3(1.0), -vTint);
  c = mix(c, uMatTint.rgb, uMatTint.a);
#endif
  float d = -vW.z;
  float f = clamp((d - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) * uFogMax;
  c = mix(c, uFogColor, f);
  gl_FragColor = vec4(c, 1.0);
}
`;

export interface ToonOpts {
  instanced?: boolean;
  outline?: boolean;
  outlineColor?: Col;
  /** outline extrusion in world units (GDD: 0.06) */
  outlineWidth?: number;
  bob?: { freq: number; amp: number; tilt: number };
  flap?: { freq: number; amp: number };
  tint?: Col;
  hi?: number;
  sh?: number;
  side?: THREE.Side;
  /** how much the stage directional colour tints lit faces (units keep their palette: 0.12) */
  dirK?: number;
}

export type ToonMaterial = THREE.ShaderMaterial & { uniforms: Record<string, THREE.IUniform> };

export function toonMaterial(o: ToonOpts = {}): ToonMaterial {
  const defines: Record<string, string> = {};
  if (o.instanced) defines.INSTANCED = '';
  if (o.outline) defines.OUTLINE = '';
  if (o.flap) defines.FLAP = '';
  const m = new THREE.ShaderMaterial({
    vertexShader: TOON_VS,
    fragmentShader: TOON_FS,
    defines,
    side: o.side ?? (o.outline ? THREE.BackSide : THREE.FrontSide),
    uniforms: {
      ...shared,
      uOutline: { value: o.outline ? (o.outlineWidth ?? 0.06) : 0 },
      uOutlineColor: { value: col(o.outlineColor ?? '#14234B') },
      uTintColor: { value: col(o.tint ?? '#FFC93C') },
      uMatTint: { value: new THREE.Vector4(1, 1, 1, 0) },
      uBobFreq: { value: o.bob?.freq ?? 0 },
      uBobAmp: { value: o.bob?.amp ?? 0 },
      uTilt: { value: o.bob?.tilt ?? 0 },
      uFlapFreq: { value: o.flap?.freq ?? 0 },
      uFlapAmp: { value: o.flap?.amp ?? 0 },
      uHi: { value: o.hi ?? 0.8 },
      uSh: { value: o.sh ?? 0.0 },
      uDirK: { value: o.dirK ?? 0.32 },
    },
  }) as ToonMaterial;
  return m;
}

/** Mesh + its inverted-hull outline as one group (non-instanced). */
export function toonMesh(
  geo: THREE.BufferGeometry,
  hullGeo: THREE.BufferGeometry | null,
  o: ToonOpts = {},
): { group: THREE.Group; mesh: THREE.Mesh; outline: THREE.Mesh | null; mat: ToonMaterial; omat: ToonMaterial | null } {
  const group = new THREE.Group();
  const mat = toonMaterial({ ...o, outline: false });
  const mesh = new THREE.Mesh(geo, mat);
  group.add(mesh);
  let outline: THREE.Mesh | null = null;
  let omat: ToonMaterial | null = null;
  if (hullGeo) {
    omat = toonMaterial({ ...o, outline: true });
    outline = new THREE.Mesh(hullGeo, omat);
    group.add(outline);
  }
  return { group, mesh, outline, mat, omat };
}

// ---------------------------------------------------------------------------------------------------
// Blob shadows (GDD 13.1: soft round, alpha 0.35, radius 0.6 x body width) - instanced quads.
const SHADOW_VS = /* glsl */ `
${GROUND_GLSL}
attribute vec3 iPos;
attribute vec4 iP;
uniform float uRadius;
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  vec3 w = vec3(iPos.x, groundY(-iPos.z / 0.7) + 0.012, iPos.z) + vec3(position.x, 0.0, position.y) * (uRadius * iP.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const SHADOW_FS = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
void main() {
  float r = length(vUv);
  float a = uAlpha * (1.0 - smoothstep(0.45, 1.0, r));
  if (a <= 0.003) discard;
  gl_FragColor = vec4(uColor, a);
}
`;
export function shadowMaterial(radius: number, alpha = 0.35, color: Col = '#2B3E73'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: SHADOW_VS,
    fragmentShader: SHADOW_FS,
    transparent: true,
    depthWrite: false,
    uniforms: { uRadius: { value: radius }, uAlpha: { value: alpha }, uColor: { value: col(color) } },
  });
}

/** Static soft blob (cannon, gates). */
export function blobMesh(rx: number, rz: number, alpha = 0.3, color: Col = '#2B3E73'): THREE.Mesh {
  const g = new THREE.PlaneGeometry(2, 2);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uColor: { value: col(color) }, uAlpha: { value: alpha } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: SHADOW_FS,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.scale.set(rx, 1, rz);
  mesh.position.y = 0.014;
  mesh.renderOrder = 2;
  return mesh;
}
