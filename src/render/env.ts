// Stage environment (GDD 13.1 / 13.2): screen-space sky gradient, a painted backdrop card (hills, sheep-like
// snow lumps, cotton clouds) standing just past the waiting horde, a procedural lane floor (two-tone checker,
// rounded tiles, lit active lane, tier edges, breach / sprint markings, trampled ground under the horde),
// lumpy snow curbs, meadow banks beside the arena, and the fort band (crenellated snow-brick parapet, brick
// deck, four blue lane pennants). Stages 2-5 are palette data (palette.ts) plus `extras` meshes.
import * as THREE from 'three';
import { ZK } from './camera';
import { ARENA, GROUND_GLSL, groundY, laneCentre, PAL, type StageLook } from './palette';
import { col, hull, merge, paint, paintBy, roundBox, xf } from './geom';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { shared, toonMesh, type ToonMaterial } from './materials';
import { makeBackdrop, makeBuntingTexture, makePennantTexture, makeSky } from './textures';
import { fortDressing, glowSprites, sideProps, stageExtras } from './stage-dressing';

const dz = (simZ: number) => -ZK * simZ;

const FLOOR_VS = /* glsl */ `${GROUND_GLSL}
varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); w.y += groundY(-w.z / 0.7); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FLOOR_FS = /* glsl */ `
uniform vec3 uFloorA; uniform vec3 uFloorB; uniform vec3 uSideA; uniform vec3 uSideB;
uniform vec3 uLit; uniform vec3 uLitEdge; uniform vec3 uWarn; uniform vec3 uDanger; uniform vec3 uRedGround;
uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; uniform float uFogMax;
uniform float uChecker; uniform float uActive; uniform float uTime; uniform float uZK;
uniform vec4 uFront; uniform vec4 uTier; uniform vec4 uCleared;
uniform float uIce; uniform float uSurge; uniform float uFlowers; uniform float uLava; uniform vec4 uRegen;
varying vec3 vW;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float pick(vec4 v, float i) { return i < 0.5 ? v.x : (i < 1.5 ? v.y : (i < 2.5 ? v.z : v.w)); }
void main() {
  float x = vW.x;
  float z = -vW.z / uZK;
  float ax = abs(x);
  vec3 c;
  if (ax > 6.05) {
    // meadow beside the arena: grass tufts + a few flowers
    vec2 g = vec2(x * 1.4, z * 0.9);
    vec2 cell = floor(g);
    float n = hash(cell);
    c = mix(uSideA, uSideB, 0.35 + 0.35 * sin(x * 1.3 + z * 0.7) * 0.5 + 0.3 * step(0.6, n));
    vec2 fc = fract(g) - 0.5 + (vec2(hash(cell + 3.1), hash(cell + 9.7)) - 0.5) * 0.5;
    float fl = uFlowers * step(0.82, hash(cell + 7.0)) * (1.0 - smoothstep(0.07, 0.11, length(fc)));
    vec3 flc = hash(cell + 2.0) > 0.5 ? vec3(1.0, 0.97, 0.75) : vec3(1.0, 0.8, 0.88);
    c = mix(c, flc, fl);
    float tuft = step(0.7, hash(cell + 5.0)) * (1.0 - smoothstep(0.05, 0.16, length(fc + vec2(0.0, 0.1))));
    c = mix(c, uSideB * 0.85, tuft * 0.6);
    if (uLava > 0.0) {
      float vein = abs(sin(x * 1.6 + sin(z * 0.8) * 1.6) + sin(z * 0.55 + x * 0.35) * 0.8);
      float glow = 1.0 - smoothstep(0.04, 0.2, vein);
      c = mix(c, vec3(1.0, 0.45, 0.12), glow * (0.75 + 0.25 * sin(uTime * 2.0 + z)));
      c = mix(c, vec3(1.0, 0.75, 0.3), (1.0 - smoothstep(0.0, 0.05, vein)) * 0.6);
    }
  } else {
    float li = clamp(floor((x + 6.0) / 3.0), 0.0, 3.0);
    float lx = x - (-4.5 + 3.0 * li);
    vec2 tp = vec2((x + 6.0) / 1.5, (z + 30.0) / 1.5);
    vec2 cell = floor(tp);
    vec2 f = fract(tp) - 0.5;
    float chk = mod(cell.x + cell.y, 2.0);
    c = mix(uFloorA, uFloorB, chk * uChecker);
    // rounded tile seams + a soft bevel
    vec2 q = abs(f) - vec2(0.5 - 0.16);
    float sd = length(max(q, 0.0)) - 0.16 + min(max(q.x, q.y), 0.0);
    float seam = smoothstep(-0.045, -0.004, sd);
    c *= 1.0 - 0.09 * seam;
    c += 0.035 * (1.0 - seam) * smoothstep(0.2, -0.5, f.x - f.y);
    // snow sparkle
    vec2 sg = floor(vec2(x, z) * 7.0);
    float sp = step(0.985, hash(sg)) * (0.5 + 0.5 * sin(uTime * 3.0 + hash(sg + 1.0) * 6.28));
    c = mix(c, vec3(1.0), sp * 0.6);
    float fr = pick(uFront, li);
    float cl = pick(uCleared, li);
    // footprints: sparse little pairs pressed into the snow (the field has been walked on)
    vec2 fg = vec2((x + 6.0) / 0.75, z / 0.95);
    vec2 fcell = floor(fg);
    if (hash(fcell + 17.0) > 0.86 && z > 0.6 && z < fr - 0.8) {
      vec2 fp = fract(fg) - 0.5;
      float side = hash(fcell + 3.0) > 0.5 ? 1.0 : -1.0;
      float f1 = length((fp - vec2(-0.14, -0.12 * side)) * vec2(2.6, 1.6));
      float f2 = length((fp - vec2(0.14, 0.12 * side)) * vec2(2.6, 1.6));
      float foot = 1.0 - smoothstep(0.24, 0.3, min(f1, f2));
      c = mix(c, c * vec3(0.84, 0.89, 0.97), foot * 0.6);
    }
    // ice sheen (stage 3): long vertical reflections of the crystal columns
    if (uIce > 0.0) {
      float st = smoothstep(0.62, 0.98, sin(x * 2.1 + 0.7) * 0.5 + 0.5) * (0.55 + 0.45 * sin(z * 0.31 + x));
      c = mix(c, vec3(0.86, 1.0, 1.0), uIce * 0.3 * st);
      c = mix(c, vec3(0.3, 0.85, 0.82), uIce * 0.08 * smoothstep(10.0, 20.0, z));
    }
    // trampled ground under the horde
    if (cl < 0.5) {
      c = mix(c, uRedGround, smoothstep(fr - 0.2, fr + 1.2, z) * 0.6);
      // trampled front line: a soft dark band right under the front rank
      float band = smoothstep(fr - 0.35, fr + 0.05, z) * (1.0 - smoothstep(fr + 0.25, fr + 0.75, z));
      c = mix(c, vec3(0.55, 0.32, 0.38), band * 0.35);
      // SURGE: hot glow just in front of every front line
      float sg2 = smoothstep(fr - 1.3, fr - 0.1, z) * (1.0 - smoothstep(fr - 0.1, fr + 0.3, z));
      c = mix(c, vec3(1.0, 0.55, 0.15), uSurge * sg2 * (0.45 + 0.35 * sin(uTime * 9.0)));
      // boss regeneration (stage 5): green healing glow pulsing at the front
      float rg = pick(uRegen, li);
      c = mix(c, vec3(0.36, 1.0, 0.5), rg * smoothstep(fr - 1.6, fr - 0.1, z) * (1.0 - smoothstep(fr + 0.2, fr + 0.6, z)) * (0.35 + 0.35 * sin(uTime * 6.0)));
    }
    // active lane: lit wash, light edges, chevrons flowing up-field
    if (abs(li - uActive) < 0.5) {
      float zz = smoothstep(-0.6, 0.6, z) * (1.0 - smoothstep(fr - 0.8, fr - 0.1, z));
      c = mix(c, uLit, 0.5 * zz);
      float e = smoothstep(1.02, 1.26, abs(lx));
      c = mix(c, uLitEdge, e * zz * 0.75);
      float ch = fract((z - abs(lx) * 0.55) * 0.55 - uTime * 1.3);
      float chev = smoothstep(0.0, 0.05, ch) * (1.0 - smoothstep(0.1, 0.16, ch)) * step(abs(lx), 0.95);
      c = mix(c, vec3(1.0), 0.55 * zz * chev);
    }
    // lane clock reinforcement: WARN amber / DANGER red edges
    float tier = pick(uTier, li);
    if (tier > 0.5 && cl < 0.5) {
      float e = smoothstep(1.08, 1.3, abs(lx)) * step(z, fr) * step(-0.5, z);
      vec3 tc = tier > 1.5 ? uDanger : uWarn;
      float pulse = tier > 1.5 ? 0.6 + 0.4 * sin(uTime * 18.85) : 0.8 + 0.2 * sin(uTime * 6.283);
      c = mix(c, tc, e * 0.8 * pulse);
    }
    // BREACH line (z 2.0): red hatched band; SPRINT line (z 6.0): dashed
    float hb = 1.0 - smoothstep(0.1, 0.16, abs(z - 2.0));
    float hatch = step(0.5, fract((x * 0.7 + z) * 2.2));
    c = mix(c, uDanger, hb * (0.18 + 0.3 * hatch));
    float sl = (1.0 - smoothstep(0.035, 0.075, abs(z - 6.0))) * step(0.45, fract(x * 1.5));
    c = mix(c, uLitEdge, sl * 0.45);
  }
  // contact shade along curbs (lane boundaries)
  float bd = abs(fract((x + 6.0) / 3.0 + 0.5) - 0.5) * 3.0;
  if (ax < 6.7) c *= mix(0.88, 1.0, smoothstep(0.16, 0.5, bd));
  float d = -vW.z;
  c = mix(c, uFogColor, clamp((d - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0) * uFogMax);
  gl_FragColor = vec4(c, 1.0);
}`;

const DECK_FS = /* glsl */ `
uniform vec3 uA; uniform vec3 uB; uniform vec3 uMortar; uniform vec3 uSnow; uniform float uZf; uniform float uTime; uniform float uStage;
varying vec3 vW;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  float zl = vW.z - uZf; // display distance from the parapet toward the camera
  // walkway: running-bond snow bricks, 1.2 x 0.55 display units
  vec2 p = vec2(vW.x / 1.2, vW.z / 0.55);
  float row = floor(p.y);
  p.x += mod(row, 2.0) * 0.5;
  vec2 cell = floor(p);
  vec2 f = fract(p) - 0.5;
  float h = hash(cell);
  vec3 c = mix(uA, uB, step(0.5, h) * 0.8 + 0.2 * h);
  vec2 q = abs(f) - vec2(0.5 - 0.12, 0.5 - 0.2);
  float sd = length(max(q, 0.0)) - 0.1 + min(max(q.x, q.y), 0.0);
  float mortar = smoothstep(-0.03, 0.01, sd);
  c += 0.05 * (1.0 - mortar) * smoothstep(0.3, -0.4, f.y);
  // (the old courtyard snowflake emblem sat at the page bottom, half behind the Safari toolbar: removed, C8)
  c = mix(c, uMortar, mortar);
  // per-stage courtyard mood (C8): S2 lantern spill, S3 ice sheen, S4 aurora wash, S5 lava underglow
  if (uStage > 4.5) {
    float lv = (1.0 - smoothstep(0.0, 3.4, zl)) * (0.8 + 0.2 * sin(uTime * 3.0 + vW.x * 1.7));
    c = mix(c, vec3(1.0, 0.42, 0.14), 0.55 * lv);
    c *= 0.82 + 0.18 * smoothstep(0.0, 3.0, zl);
  } else if (uStage > 3.5) {
    float b1 = 0.5 + 0.5 * sin(vW.x * 0.9 + zl * 0.8 + uTime * 0.5);
    float b2 = 0.5 + 0.5 * sin(vW.x * 0.5 - zl * 1.3 - uTime * 0.35);
    c = mix(c, mix(vec3(0.36, 1.0, 0.69), vec3(0.48, 0.55, 1.0), b2), 0.38 * b1);
  } else if (uStage > 2.5) {
    float sh = smoothstep(0.62, 1.0, sin((vW.x * 0.7 + zl * 0.9) * 2.0));
    c = mix(c, vec3(0.75, 1.0, 1.0), 0.45 * sh);
    c = mix(c, vec3(0.37, 0.9, 0.85), 0.22);
  } else if (uStage > 1.5) {
    c = mix(c, vec3(1.0, 0.66, 0.36), 0.38 * (1.0 - smoothstep(0.0, 3.8, zl)) * (0.85 + 0.15 * sin(uTime * 6.0 + vW.x)));
  } else {
    c = mix(c, vec3(0.7, 0.92, 0.62), 0.22 * (1.0 - smoothstep(0.0, 2.2, zl)));
  }
  // the courtyard toward the camera is under soft snow drifts (shaded mounds + sparkle)
  vec2 sp = vW.xz;
  float n = vnoise(sp * 0.55) * 0.65 + vnoise(sp * 1.4 + 7.0) * 0.35;
  // snow drifted against the foot of the parapet only (open courtyard stays brick)
  float cover = 1.0 - smoothstep(0.62, 0.95, zl + (n - 0.5) * 0.7);
  float e = 0.08;
  float nx = vnoise((sp + vec2(e, 0.0)) * 0.55) - vnoise((sp - vec2(e, 0.0)) * 0.55);
  float nz = vnoise((sp + vec2(0.0, e)) * 0.55) - vnoise((sp - vec2(0.0, e)) * 0.55);
  float lit = clamp(0.62 - nx * 4.0 + nz * 2.5, 0.0, 1.0);
  vec3 snow = mix(vec3(0.74, 0.82, 0.95), uSnow, smoothstep(0.3, 0.65, lit));
  float spark = step(0.992, hash(floor(sp * 9.0)));
  snow = mix(snow, vec3(1.0), spark * 0.8);
  c = mix(c, snow, cover);
  // gentle vignette toward the bottom of the screen
  c *= 1.0 - 0.1 * smoothstep(4.0, 9.0, zl);
  gl_FragColor = vec4(c, 1.0);
}`;



const FLAPTEX_VS = /* glsl */ `
attribute float aFlap; attribute vec4 aTint;
uniform float uTime; uniform float uFreq; uniform float uAmp;
varying vec2 vUv; varying vec4 vTint;
void main() {
  vec3 p = position;
  p.z += sin(uTime * uFreq - uv.x * 5.0 + position.x * 0.6) * uAmp * aFlap;
  p.y += cos(uTime * uFreq * 0.8 - uv.x * 4.0 + position.x * 0.6) * uAmp * 0.35 * aFlap;
  vUv = uv; vTint = aTint;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const FLAPTEX_FS = /* glsl */ `
uniform sampler2D uMap;
varying vec2 vUv; varying vec4 vTint;
void main() {
  vec4 t = texture2D(uMap, vUv);
  if (t.a < 0.45) discard;
  vec3 c = t.rgb;
  float blueish = smoothstep(0.12, 0.35, c.b - c.r);
  float l = dot(c, vec3(0.3, 0.5, 0.2));
  c = mix(c, vTint.rgb * (0.6 + 0.6 * l), vTint.a * blueish);
  gl_FragColor = vec4(c, 1.0);
}`;

/** Cut-out textured cloth (pennants, bunting) with a flap wave; per-vertex aTint (rgb, amount) recolours blue cloth. */
function flapTexMaterial(map: THREE.Texture, freq: number, amp: number, time: THREE.IUniform): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FLAPTEX_VS, fragmentShader: FLAPTEX_FS, side: THREE.DoubleSide,
    uniforms: { uMap: { value: map }, uTime: time, uFreq: { value: freq }, uAmp: { value: amp } },
  });
}

/** Subdivided cloth plane, pivot at the left edge (x = 0), with aFlap = x / L and a neutral aTint. */
function cloth(L: number, H: number, sx: number, sy: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(L, H, sx, sy);
  g.translate(L / 2, 0, 0);
  const pos = g.getAttribute('position');
  const fl = new Float32Array(pos.count), tn = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) fl[i] = pos.getX(i) / L;
  g.setAttribute('aFlap', new THREE.BufferAttribute(fl, 1));
  g.setAttribute('aTint', new THREE.BufferAttribute(tn, 4));
  return g;
}

export interface EnvState {
  active: number;
  fronts: number[];
  tiers: number[];
  cleared: boolean[];
  surge: number;
  regen: number[];
  t: number;
}

export class Environment {
  readonly group = new THREE.Group();
  readonly sky: THREE.CanvasTexture;
  /** parapet, pennants, bunting: topples on defeat */
  readonly fort = new THREE.Group();
  /** pivot at the parapet foot (topple axis) */
  readonly fortPivot = new THREE.Group();
  private readonly floorMat: THREE.ShaderMaterial;
  private readonly flagGeo: THREE.BufferGeometry;
  private readonly look: StageLook;
  private lastTiers = '';
  /** stage-specific extras (lanterns, aurora, lava glow...) */
  readonly extras: THREE.Group;
  readonly toonMats: ToonMaterial[] = [];

  constructor(look: StageLook, time: THREE.IUniform) {
    this.look = look;
    const g = this.group;
    const id = look.id;
    this.sky = makeSky(look.skyTop, look.skyBottom, id === 4 ? 220 : id === 3 ? 50 : id === 5 ? 30 : 0);

    // ---- floor (rises into the grandstand beyond the rim)
    const zNear = 5, zFar = ARENA.BACKDROP_Z + 1.5;
    const fg = new THREE.PlaneGeometry(30, (zFar + zNear) * ZK, 1, 90);
    fg.rotateX(-Math.PI / 2);
    fg.translate(0, 0, (dz(zFar) + dz(-zNear)) / 2);
    this.floorMat = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS,
      uniforms: {
        uFloorA: { value: col(look.floorA) }, uFloorB: { value: col(look.floorB) },
        uSideA: { value: col(look.sideA) }, uSideB: { value: col(look.sideB) },
        uLit: { value: col(id >= 3 ? '#9FD8FF' : '#BFE0FF') }, uLitEdge: { value: col('#6FB0FF') },
        uWarn: { value: col(PAL.warn) }, uDanger: { value: col(PAL.danger) }, uRedGround: { value: col(id === 5 ? '#C99A8E' : '#F2CFD2') },
        uFogColor: shared.uFogColor, uFogNear: shared.uFogNear, uFogFar: shared.uFogFar, uFogMax: shared.uFogMax,
        uChecker: { value: look.checker }, uActive: { value: -1 }, uTime: time, uZK: { value: ZK },
        uFront: { value: new THREE.Vector4(16.5, 16.5, 16.5, 16.5) }, uTier: { value: new THREE.Vector4() },
        uCleared: { value: new THREE.Vector4() },
        uIce: { value: id === 3 ? 1 : 0 }, uSurge: { value: 0 }, uFlowers: { value: id === 1 ? 1 : 0 }, uLava: { value: id === 5 ? 1 : 0 }, uRegen: { value: new THREE.Vector4() },
      },
    });
    const floor = new THREE.Mesh(fg, this.floorMat);
    floor.renderOrder = -1;
    g.add(floor);

    // ---- curbs (0.4 u snow between lanes) + snowbanks around the arena
    const curbParts: THREE.BufferGeometry[] = [];
    const z0 = ARENA.FORT_Z + 0.2, z1 = ARENA.BACKDROP_Z + 0.4;
    for (let i = 0; i <= 4; i++) {
      const outer = i === 0 || i === 4;
      const x = -6 + 3 * i + (outer ? (i === 0 ? -0.18 : 0.18) : 0);
      curbParts.push(this.curb(x, z0, z1, outer ? 0.36 : 0.2, outer ? 0.32 : 0.17, i * 1.7));
    }
    const curbs = toonMesh(merge(curbParts), hull(curbParts), { outlineColor: id >= 3 ? '#4E6A9E' : '#8AA2CE', outlineWidth: 0.035, hi: 0.7, sh: -0.2 });
    this.toonMats.push(curbs.mat);
    g.add(curbs.group);

    // ---- stage props beside the arena: ONE mesh
    const props = sideProps(id);
    const sm = toonMesh(merge(props), hull(props), { outlineColor: PAL.navy, outlineWidth: 0.05, hi: 0.74 });
    this.toonMats.push(sm.mat);
    g.add(sm.group);

    // ---- backdrop card on top of the grandstand: leans back to face the camera; transparent sky above
    const bw = 30, bh = 7.5;
    const bg = new THREE.PlaneGeometry(bw, bh);
    bg.translate(0, bh / 2, 0);
    const back = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ map: makeBackdrop(look), transparent: true, depthWrite: true, alphaTest: 0.02 }));
    // only the card's lowest ~40 % clears the horde, so stages 2-5 sink it (sky band shows the texture's mid rows)
    const drop = [0, 0, 1.3, 1.1, 2.5, 2.5][id];
    back.position.set(0, groundY(ARENA.BACKDROP_Z) - 0.45 - drop, dz(ARENA.BACKDROP_Z));
    back.rotation.x = -0.62;
    g.add(back);

    // ---- fort band: brick deck (static) + parapet / pennants / bunting (the toppling group)
    g.add(this.deck(time));
    const fortParts = this.fortProps();
    const dress = fortDressing(id, dz(ARENA.FORT_Z));
    fortParts.push(...dress.parts);
    const pole = this.pennants();
    fortParts.push(...pole.poles);
    const fm = toonMesh(merge(fortParts), hull(fortParts), { outlineColor: PAL.navy, outlineWidth: 0.05, hi: 0.74 });
    this.toonMats.push(fm.mat);
    this.fort.add(fm.group);
    this.flagGeo = pole.flagGeo;
    const flagMesh = new THREE.Mesh(pole.flagGeo, flapTexMaterial(makePennantTexture(), Math.PI * 3, 0.1, time));
    flagMesh.frustumCulled = false;
    this.fort.add(flagMesh);
    this.fort.add(this.bunting(time));
    if (dress.glows.length) this.fort.add(glowSprites(dress.glows, dress.glowColor, time, dress.glowScale));
    this.fortPivot.position.set(0, 0, dz(ARENA.FORT_Z));
    this.fort.position.set(0, 0, -dz(ARENA.FORT_Z));
    this.fortPivot.add(this.fort);
    g.add(this.fortPivot);

    this.extras = stageExtras(id, time);
    g.add(this.extras);
  }

  /** lumpy half-buried snow bar along z (follows the grandstand) */
  private curb(x: number, zFrom: number, zTo: number, rx: number, ry: number, seed: number): THREE.BufferGeometry {
    const len = (zTo - zFrom) * ZK;
    const segs = Math.ceil(len * 3);
    const geo = new THREE.CylinderGeometry(1, 1, len, 10, segs, false);
    const pos = geo.getAttribute('position');
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const t = v.y;
      const bump = 1 + 0.16 * Math.sin(t * 2.1 + seed) + 0.1 * Math.sin(t * 5.3 + seed * 2.3);
      pos.setXYZ(i, v.x * rx * bump, v.y, v.z * ry * bump);
    }
    xf(geo, { r: [Math.PI / 2, 0, 0] });
    xf(geo, { p: [x, -ry * 0.25, (dz(zFrom) + dz(zTo)) / 2] });
    for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) + groundY(-pos.getZ(i) / ZK));
    geo.computeVertexNormals();
    return paintBy(geo, (p) => (p.y - groundY(-p.z / ZK) < 0.03 ? ['#E2ECFA', '#B8CBEA'] : [this.look.curb, '#C4D5EF']));
  }

  /** brick deck of the fort (procedural running bond + snow drift + emblem) */
  private deck(time: THREE.IUniform): THREE.Mesh {
    const look = this.look;
    const zf = dz(ARENA.FORT_Z);
    const dg = new THREE.PlaneGeometry(30, 12);
    dg.rotateX(-Math.PI / 2);
    dg.translate(0, 0.005, zf + 6);
    return new THREE.Mesh(dg, new THREE.ShaderMaterial({
      vertexShader: FLOOR_VS, fragmentShader: DECK_FS,
      uniforms: { uA: { value: col(look.brickA) }, uB: { value: col(look.brickB) }, uMortar: { value: col(look.mortar) }, uSnow: { value: col('#FFFFFF') }, uZf: { value: zf }, uTime: time, uStage: { value: look.id } },
    }));
  }

  /** crenellated parapet (stone merlons in two courses, small snow caps) + snowball ammo stacks */
  private fortProps(): THREE.BufferGeometry[] {
    const look = this.look;
    const zf = dz(ARENA.FORT_Z); // up-field face of the parapet (display, positive = toward camera)
    const zc = zf + 0.34;
    const parts: THREE.BufferGeometry[] = [];
    const wall = paint(roundBox(30, 0.34, 0.7, 2, 0.4), look.brickB, look.mortar);
    xf(wall, { p: [0, 0.17, zc] });
    parts.push(wall);
    const stoneA = '#E4ECFB', stoneB = look.brickA;
    for (let i = -7; i <= 7; i++) {
      const x = i * 1.5;
      // two courses: one long block under two half blocks (running bond), then a small snow cap
      const b0 = paint(roundBox(1.1, 0.26, 0.62, 2, 0.45), i % 2 ? stoneA : stoneB, look.mortar);
      xf(b0, { p: [x, 0.47, zc] });
      parts.push(b0);
      for (const s of [-1, 1]) {
        const b1 = paint(roundBox(0.51, 0.24, 0.58, 2, 0.45), (i + (s > 0 ? 1 : 0)) % 2 ? stoneA : stoneB, look.mortar);
        xf(b1, { p: [x + s * 0.28, 0.72, zc] });
        parts.push(b1);
      }
      const cap = xf(new THREE.SphereGeometry(0.5, 10, 5), { s: [0.82, 0.2, 0.5], p: [x - 0.08, 0.86, zc - 0.04] });
      parts.push(paint(cap, PAL.white, '#C7D6EF'));
    }
    // snowball stacks (ammo) on the deck between lanes
    for (const x of [-6.7, 6.7]) {
      const zs = zf + 1.3;
      const r = 0.21;
      const pos: [number, number, number][] = [
        [-r * 1.05, r, -r * 0.6], [r * 1.05, r, -r * 0.6], [0, r, r * 1.2],
        [0, r * 2.6, 0],
      ];
      for (const [px, py, pz] of pos) parts.push(paint(xf(new THREE.SphereGeometry(r, 8, 6), { p: [x + px, py, zs + pz] }), PAL.snow, PAL.snowSh));
    }
    return parts;
  }

  /** four blue lane pennants on short poles in the thumb band, leaning back to face the camera */
  private pennants(): { poles: THREE.BufferGeometry[]; flagGeo: THREE.BufferGeometry } {
    const zp = dz(ARENA.FORT_Z) + 1.95;
    const poles: THREE.BufferGeometry[] = [];
    const flags: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const x = laneCentre(i) - 0.6;
      const pole = xf(new THREE.CylinderGeometry(0.06, 0.07, 1.55, 6, 1), { p: [x, 0.78, zp] });
      poles.push(paint(pole, '#F4F8FF', '#9FB2D8'));
      const knob = xf(new THREE.SphereGeometry(0.13, 8, 6), { p: [x, 1.6, zp] });
      poles.push(paint(knob, PAL.gold, PAL.goldSh, 0.3));
      const base = xf(new THREE.SphereGeometry(0.28, 8, 5), { s: [1, 0.5, 1], p: [x, 0.06, zp] });
      poles.push(paint(base, PAL.white, '#C7D6EF'));
      const fg = cloth(1.45, 0.9, 6, 1);
      xf(fg, { r: [-0.85, 0, 0], p: [x + 0.04, 1.22, zp] });
      flags.push(fg);
    }
    const geo = new THREE.BufferGeometry();
    const merged = mergeCloth(flags);
    geo.copy(merged);
    return { poles, flagGeo: geo };
  }

  /** festive bunting strung along the inner face of the parapet */
  private bunting(time: THREE.IUniform): THREE.Mesh {
    const zf = dz(ARENA.FORT_Z);
    const L = 21, H = 0.42;
    const g = cloth(L, H, 42, 1);
    g.translate(-L / 2, 0, 0);
    const pos = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    const fl = g.getAttribute('aFlap');
    for (let i = 0; i < pos.count; i++) {
      uv.setX(i, (uv.getX(i) * L) / 1.5); // one texture span per merlon pitch
      fl.setX(i, 0.35);
    }
    xf(g, { r: [-0.95, 0, 0], p: [0, 0.82, zf + 0.78] });
    const m = new THREE.Mesh(g, flapTexMaterial(makeBuntingTexture(), Math.PI * 1.6, 0.05, time));
    m.frustumCulled = false;
    return m;
  }

  update(_dt: number, s: EnvState): void {
    const u = this.floorMat.uniforms;
    u.uActive.value = s.active;
    (u.uFront.value as THREE.Vector4).set(s.fronts[0], s.fronts[1], s.fronts[2], s.fronts[3]);
    (u.uTier.value as THREE.Vector4).set(s.tiers[0], s.tiers[1], s.tiers[2], s.tiers[3]);
    (u.uCleared.value as THREE.Vector4).set(+s.cleared[0], +s.cleared[1], +s.cleared[2], +s.cleared[3]);
    u.uSurge.value = s.surge;
    (u.uRegen.value as THREE.Vector4).set(s.regen[0], s.regen[1], s.regen[2], s.regen[3]);
    // pennants tint with the lane clock tier (blue SAFE, amber WARN, red DANGER)
    const key = s.tiers.join(',') + s.cleared.join(',');
    if (key !== this.lastTiers) {
      this.lastTiers = key;
      const a = this.flagGeo.getAttribute('aTint') as THREE.BufferAttribute;
      const per = a.count / 4;
      const c = new THREE.Color();
      for (let i = 0; i < 4; i++) {
        const tier = s.cleared[i] ? 0 : s.tiers[i];
        c.set(tier === 2 ? PAL.danger : PAL.warn);
        for (let k = 0; k < per; k++) a.setXYZW(i * per + k, c.r, c.g, c.b, tier > 0 ? 1 : 0);
      }
      a.needsUpdate = true;
    }
  }
}

/** merge cloth pieces keeping uv / aFlap / aTint */
function mergeCloth(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = mergeGeometries(list, false);
  if (!out) throw new Error('cloth merge failed');
  return out;
}
