// P0b prototype: the static diorama (floor, sky card, pines, walls, castle, the fort parapet in the thumb band).
// Built from the R2.2 toon kit: per-vertex painted geometry + inverted-hull outlines, merged into a handful of
// draw calls. Everything that depends on the field depth reads the LIVE layout bindings and is rebuilt when the
// solver changes the depth.
import * as THREE from 'three';
import { paintedTexture, healingCrackAtlas } from './canvases';
import { hull, merge, paint, paintBy, roundBox, xf, flapBy, type Col } from '../../render/geom';
import { toonMesh, type ToonMaterial } from '../../render/materials';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CASTLE_Z, CORR_NEAR, COURT_NEAR, DIV_T, DIV_X, GATE_Z, INNER_HALF, OUT_T, OUT_X, CANNON_Z, CASTLE_TOP, SIDE_TOWER_X,
} from './layout';

export const COL = {
  sky: '#87BFE8', skyLo: '#DDF0FF',
  snow: '#F6FAFF', snowSh: '#B9CCEA', snowHi: '#FFFFFF',
  // castle stone (kept from P0: the judges liked the castle)
  stoneA: '#A3B1D0', stoneB: '#8E9DC0', stoneC: '#B3BFDA', stoneSh: '#55648F',
  // corridor / courtyard walls: a friendlier slate (judges: white walls on white snow had no contrast)
  wallA: '#7F8DB6', wallB: '#6E7CA8', wallC: '#8E9BC0', wallSh: '#3E4A78',
  roof: '#1F3A5F', roofSh: '#0A1528', roofHi: '#2E5384',
  pine: '#1E7A4A', pineSh: '#0F4A2C', pine2: '#279058',
  wood: '#B45309', woodSh: '#6E3205',
  flag: '#DC2626', flagSh: '#8E1A1A',
  navy: '#14234B',
  red: '#DC2626', blue: '#2563EB',
  cyan: '#38BDF8', gold: '#FBBF24', violet: '#C4B5FD',
};
type ColT = { -readonly [k in keyof typeof COL]: string };
const COL0: ColT = { ...COL };

/** per-stage scenery (P2 brief 8): same layout, different light. 1 noon snow, 2 sunset with lanterns, 3 (U1) the ice
 *  night - a deep blue sky with an aurora and stars over the castle, moonlit snow falling on the field */
export interface Theme {
  id: number;
  skyStops: [string, string, string, string]; hills: [string, string, string]; clouds: string;
  floor: [string, string, string]; court: string; cobble: [number, number, number]; corr: string; flag: [number, number, number]; path: string;
  fog: string; fogMax: number; light: string; clear: string; page: string;
  lanterns: boolean; ice: boolean;
  /** U1 A4: the sky card carries an aurora and stars; snow falls over the field (scene.ts) */
  aurora?: boolean; snowfall?: boolean;
}
const THEMES: Record<number, Theme> = {
  1: {
    id: 1, skyStops: ['#5BA3DE', '#87BFE8', '#A9D3F2', '#CFE6F8'], hills: ['#B4C8EA', '#98B2DE', '#E4EEFA'], clouds: 'rgba(255,255,255,0.8)',
    floor: ['#E2ECF8', '#EEF4FC', '#F5F9FE'], court: '#C9D1E0', cobble: [214, 221, 234], corr: '#C3CCDD', flag: [218, 225, 238], path: '#D6EBFA',
    fog: '#D7EAF8', fogMax: 0.14, light: '#FFF6E0', clear: '#87BFE8', page: '#79B6E6', lanterns: false, ice: false,
  },
  2: {
    id: 2, skyStops: ['#5B4B9A', '#E9867A', '#F7B98A', '#FBD9A8'], hills: ['#B98CA8', '#9A7398', '#F1D6CF'], clouds: 'rgba(255,214,190,0.85)',
    floor: ['#EED9DA', '#F4E4E0', '#F8ECE6'], court: '#D2C2CF', cobble: [222, 208, 214], corr: '#CDBFCB', flag: [228, 216, 222], path: '#F6DFC9',
    fog: '#F3C9B0', fogMax: 0.18, light: '#FFD9A8', clear: '#C98AA0', page: '#B5708C', lanterns: true, ice: false,
  },
  // (U1 A4) stage 3 had only bluer trees: now the ice night - the same castle and field under a deep blue sky with an
  // aurora and stars, cool moonlight, snow falling. The field keeps its pale ice so the red, the blue and the plates read.
  3: {
    id: 3, skyStops: ['#0B1433', '#1B3468', '#3A6FA8', '#A5D8F0'], hills: ['#58789F', '#3F5F8C', '#CBE3F4'], clouds: 'rgba(190,215,255,0.22)',
    floor: ['#A9C2E2', '#B7CCE8', '#C5D8EF'], court: '#9AB3D3', cobble: [172, 196, 224], corr: '#9FB7D4', flag: [186, 207, 232], path: '#B0DEF6',
    fog: '#7FA6CF', fogMax: 0.2, light: '#BCD2FF', clear: '#1B3468', page: '#152B5A', lanterns: false, ice: true, aurora: true, snowfall: true,
  },
};
export let THEME: Theme = THEMES[1];
/** set the stage theme BEFORE building the world (the builders read COL / THEME) */
export function setTheme(id: number): Theme {
  THEME = THEMES[id] || THEMES[1];
  const c = COL as ColT;
  Object.assign(c, COL0);
  if (THEME.id === 2) Object.assign(c, { sky: '#E9867A', snow: '#FBF1EE', snowSh: '#D3B2C0', wallA: '#8A7FA8', wallB: '#796E99', wallC: '#998EB5', wallSh: '#4A3F6A', stoneA: '#B3A6C4', stoneB: '#9E90B5', stoneC: '#C2B6D2', stoneSh: '#5E5080', pine: '#2D6A55', pineSh: '#173D33', pine2: '#357A62' });
  if (THEME.id === 3) Object.assign(c, { sky: '#1B3468', snow: '#E6F2FF', snowSh: '#8FB0D8', snowHi: '#FFFFFF', wallA: '#5F84B8', wallB: '#5074A8', wallC: '#7096C6', wallSh: '#263F70', stoneA: '#8AAED6', stoneB: '#7499C8', stoneC: '#A2C2E4', stoneSh: '#3A5888', pine: '#1A5C6E', pineSh: '#0B3240', pine2: '#237284', roof: '#16294F', roofSh: '#070F22', roofHi: '#26437A' });
  return THEME;
}

let seed = 7;
export function rnd(): number { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
export function reseed(s: number): void { seed = s; }

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  if (!x) throw new Error('2d canvas unavailable');
  return [c, x];
}
function rr(x: CanvasRenderingContext2D, l: number, t: number, w: number, h: number, r: number) {
  x.beginPath();
  x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r);
  x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath();
}

// ------------------------------------------------------------------------------------------------
// Floor: one textured plane painted in world space (stone corridors, cobbled courtyard, snow plaza).
export function buildFloor(): THREE.Mesh {
  const FX0 = -14, FX1 = 14, FZ0 = CASTLE_Z - 2.95, FZ1 = 13.5, PPU = 22;
  const W = Math.round((FX1 - FX0) * PPU), H = Math.round((FZ1 - FZ0) * PPU);
  const [c, x] = canvas(W, H);
  const X = (wx: number) => (wx - FX0) * PPU, Z = (wz: number) => (wz - FZ0) * PPU;
  const paint = () => {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, THEME.floor[0]); g.addColorStop(0.5, THEME.floor[1]); g.addColorStop(1, THEME.floor[2]);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    reseed(11);
    for (let i = 0; i < 2600; i++) {
      const px = rnd() * W, py = rnd() * H, r = 0.6 + rnd() * 1.6;
      x.fillStyle = rnd() < 0.5 ? 'rgba(170,195,230,0.22)' : 'rgba(255,255,255,0.7)';
      x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
    }
    // courtyard cobbles
    const cx0 = X(-INNER_HALF), cx1 = X(INNER_HALF), cz0 = Z(CASTLE_Z), cz1 = Z(COURT_NEAR + 0.2);
    x.fillStyle = THEME.court; x.fillRect(cx0, cz0, cx1 - cx0, cz1 - cz0);
    const tile = 0.72 * PPU;
    for (let row = 0; row * tile * 0.8 < cz1 - cz0; row++) {
      const ty = cz0 + row * tile * 0.8;
      for (let col = -1; col * tile < cx1 - cx0 + tile; col++) {
        const tx = cx0 + col * tile + (row % 2 ? tile / 2 : 0);
        const sh = 0.9 + rnd() * 0.1;
        x.fillStyle = `rgb(${Math.round(THEME.cobble[0] * sh)},${Math.round(THEME.cobble[1] * sh)},${Math.round(THEME.cobble[2] * sh)})`;
        rr(x, tx + 2, ty + 2, tile - 4, tile * 0.8 - 4, 6); x.fill();
      }
    }
    // corridors: pale stone flags (the white plugs and the slate walls separate from them)
    const corr = (a: number, b: number) => {
      x.fillStyle = THEME.corr; x.fillRect(X(a), Z(GATE_Z - 0.3), X(b) - X(a), Z(CORR_NEAR + 0.4) - Z(GATE_Z - 0.3));
      const tw = 0.95 * PPU, th = 0.8 * PPU;
      let row = 0;
      for (let ty = Z(GATE_Z - 0.3); ty < Z(CORR_NEAR + 0.4); ty += th, row++) {
        for (let tx = X(a) - (row % 2 ? tw / 2 : 0); tx < X(b); tx += tw) {
          const sh = 0.93 + rnd() * 0.07;
          x.fillStyle = `rgb(${Math.round(THEME.flag[0] * sh)},${Math.round(THEME.flag[1] * sh)},${Math.round(THEME.flag[2] * sh)})`;
          rr(x, Math.max(X(a), tx) + 1.5, ty + 1.5, Math.min(tw, X(b) - Math.max(X(a), tx)) - 3, th - 3, 4); x.fill();
        }
      }
    };
    corr(-INNER_HALF, -DIV_X - DIV_T / 2);
    corr(DIV_X + DIV_T / 2, INNER_HALF);
    // centre corridor: the pale ice path with up-field chevrons (kept)
    const pc0 = X(-1.82), pc1 = X(1.82);
    x.fillStyle = THEME.path; x.fillRect(pc0, Z(GATE_Z - 0.3), pc1 - pc0, Z(CORR_NEAR + 0.4) - Z(GATE_Z - 0.3));
    x.strokeStyle = 'rgba(56,189,248,0.4)'; x.lineWidth = 9; x.lineCap = 'round'; x.lineJoin = 'round';
    for (let wz = CORR_NEAR - 0.4; wz > GATE_Z + 0.6; wz -= 1.05) {
      x.beginPath(); x.moveTo(X(-0.7), Z(wz + 0.35)); x.lineTo(X(0), Z(wz)); x.lineTo(X(0.7), Z(wz + 0.35)); x.stroke();
    }
    // plaza: the cart's track (two rails with sleepers)
    x.fillStyle = 'rgba(120,140,185,0.16)'; x.fillRect(X(-6.4), Z(CANNON_Z - 0.75), X(6.4) - X(-6.4), Z(CANNON_Z + 0.75) - Z(CANNON_Z - 0.75));
    x.strokeStyle = 'rgba(105,125,175,0.55)'; x.lineWidth = 4;
    for (const dz of [-0.62, 0.62]) { x.beginPath(); x.moveTo(X(-6.3), Z(CANNON_Z + dz)); x.lineTo(X(6.3), Z(CANNON_Z + dz)); x.stroke(); }
    // soft wall shadows (light from the right)
    const shadowStrip = (wx0: number, wx1: number, wz0: number, wz1: number) => {
      const gr = x.createLinearGradient(X(wx1), 0, X(wx0), 0);
      gr.addColorStop(0, 'rgba(60,80,140,0.36)'); gr.addColorStop(1, 'rgba(60,80,140,0)');
      x.fillStyle = gr; x.fillRect(X(wx0), Z(wz0), X(wx1) - X(wx0), Z(wz1) - Z(wz0));
    };
    for (const wx of [-DIV_X, DIV_X]) shadowStrip(wx - DIV_T / 2 - 0.6, wx - DIV_T / 2, GATE_Z - 0.3, CORR_NEAR + 0.2);
    shadowStrip(INNER_HALF - 0.6, INNER_HALF, CASTLE_Z, CORR_NEAR + 0.2);
    shadowStrip(-OUT_X - OUT_T / 2 - 0.7, -OUT_X - OUT_T / 2, CASTLE_Z, CORR_NEAR + 0.2);
    const cg = x.createLinearGradient(0, Z(CASTLE_Z), 0, Z(CASTLE_Z + 0.9));
    cg.addColorStop(0, 'rgba(60,80,135,0.35)'); cg.addColorStop(1, 'rgba(60,80,135,0)');
    x.fillStyle = cg; x.fillRect(X(-8), Z(CASTLE_Z), X(8) - X(-8), Z(CASTLE_Z + 0.9) - Z(CASTLE_Z));
  };
  const t = paintedTexture('floor', c, paint, [W >> 1, H >> 1]); // (the probe: the base fill covers it)
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  const geo = new THREE.PlaneGeometry(FX1 - FX0, FZ1 - FZ0);
  geo.rotateX(-Math.PI / 2);
  geo.translate((FX0 + FX1) / 2, 0, (FZ0 + FZ1) / 2);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t }));
  m.renderOrder = -2;
  return m;
}

// ------------------------------------------------------------------------------------------------
// Sky card: a big plane behind the castle facing the camera (painted sky, clouds, far snowy hills).
export function buildSkyCard(pitchDeg: number): THREE.Mesh {
  const CW = 512, CH = 256;
  const [c, x] = canvas(CW, CH);
  const paint = () => {
    const g = x.createLinearGradient(0, 0, 0, CH);
    g.addColorStop(0, THEME.skyStops[0]); g.addColorStop(0.55, THEME.skyStops[1]); g.addColorStop(0.86, THEME.skyStops[2]); g.addColorStop(1, THEME.skyStops[3]);
    x.fillStyle = g; x.fillRect(0, 0, CW, CH);
    reseed(3);
    if (THEME.aurora) {
      // stars over the upper sky, then three aurora curtains (green, cyan, violet): rays rising from a wavy hem
      for (let k = 0; k < 90; k++) {
        const sx = rnd() * CW, sy = 40 + rnd() * 150, r = rnd() < 0.15 ? 1.4 : 0.8;
        x.fillStyle = `rgba(255,255,255,${(0.35 + rnd() * 0.6).toFixed(2)})`;
        x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
      }
      // the moon, low on the right, with a soft halo
      const mg = x.createRadialGradient(410, 150, 6, 410, 150, 40);
      mg.addColorStop(0, 'rgba(255,250,225,0.55)'); mg.addColorStop(1, 'rgba(255,250,225,0)');
      x.fillStyle = mg; x.beginPath(); x.arc(410, 150, 40, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#FFF8DC'; x.beginPath(); x.arc(410, 150, 11, 0, Math.PI * 2); x.fill();
      x.fillStyle = 'rgba(214,206,170,0.6)'; x.beginPath(); x.arc(406, 147, 3, 0, Math.PI * 2); x.arc(414, 154, 2, 0, Math.PI * 2); x.fill();
      x.globalCompositeOperation = 'lighter';
      const curtains: [string, number, number, number, number][] = [['89,242,180', 178, 16, 0.021, 0.3], ['90,215,255', 164, 12, 0.017, 2.2], ['180,140,255', 190, 10, 0.026, 4.1]];
      for (const [rgb, base, amp, f, ph] of curtains) {
        for (let px = 0; px <= CW; px += 2) {
          const hem = base + amp * Math.sin(px * f + ph) + 5 * Math.sin(px * f * 3.1 + ph * 2);
          const ray = 44 + 26 * (0.5 + 0.5 * Math.sin(px * f * 2.3 + ph));
          const k0 = 0.32 + 0.22 * (0.5 + 0.5 * Math.sin(px * 0.09 + ph * 3));
          const g2 = x.createLinearGradient(0, hem - ray, 0, hem + 4);
          g2.addColorStop(0, `rgba(${rgb},0)`); g2.addColorStop(0.75, `rgba(${rgb},${(k0 * 0.6).toFixed(3)})`); g2.addColorStop(0.93, `rgba(${rgb},${k0.toFixed(3)})`); g2.addColorStop(1, `rgba(${rgb},0)`);
          x.fillStyle = g2; x.fillRect(px, hem - ray, 2, ray + 4);
        }
      }
      x.globalCompositeOperation = 'source-over';
    }
    for (let k = 0; k < 8; k++) {
      const cx = rnd() * CW, cy = 110 + rnd() * 80, s = 10 + rnd() * 12;
      x.fillStyle = THEME.clouds;
      for (let b = 0; b < 5; b++) { x.beginPath(); x.ellipse(cx + (b - 2) * s * 0.8, cy + Math.abs(b - 2) * s * 0.18, s, s * 0.6, 0, 0, Math.PI * 2); x.fill(); }
    }
    const hill = (base: number, amp: number, colr: string, snowK: number) => {
      x.fillStyle = colr; x.beginPath(); x.moveTo(0, CH);
      for (let px = 0; px <= CW; px += 6) x.lineTo(px, base - amp * (0.55 + 0.45 * Math.sin(px * 0.027 + snowK) * Math.sin(px * 0.009 + 1.3)));
      x.lineTo(CW, CH); x.closePath(); x.fill();
    };
    hill(238, 26, THEME.hills[0], 0.4);
    hill(247, 16, THEME.hills[1], 2.1);
    hill(253, 8, THEME.hills[2], 4.0);
  };
  const t = paintedTexture('sky', c, paint, [CW >> 1, 20]); // (the probe: the sky fill covers it)
  const geo = new THREE.PlaneGeometry(40, 8);
  geo.translate(0, 4, 0);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t, depthWrite: false }));
  m.rotation.x = -(pitchDeg * Math.PI) / 180;
  m.position.set(0, -0.4, CASTLE_Z - 2.95);
  m.renderOrder = -3;
  return m;
}

// ------------------------------------------------------------------------------------------------
// Pines, snow banks, far tree line.
function pine(parts: THREE.BufferGeometry[], x0: number, z0: number, h: number) {
  const trunk = xf(new THREE.CylinderGeometry(0.12 * h / 3, 0.16 * h / 3, 0.5, 6, 1, true), { p: [x0, 0.25, z0] });
  parts.push(paint(trunk, COL.wood, COL.woodSh));
  for (let k = 0; k < 3; k++) {
    const r = (0.95 - k * 0.22) * h / 3, hh = (1.25 - k * 0.15) * h / 3;
    const y = 0.4 + k * h * 0.24;
    const cone = xf(new THREE.ConeGeometry(r, hh, 8, 1), { p: [x0, y + hh / 2, z0], r: [0, rnd() * 3, 0] });
    paintBy(cone, (p) => (p.y > y + hh * 0.62 ? [COL.snowHi, COL.snowSh] : [k % 2 ? COL.pine2 : COL.pine, COL.pineSh]));
    parts.push(cone);
  }
}

export function buildScenery(): THREE.Group {
  const grp = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [];
  reseed(41);
  for (let i = 0; i < 22; i++) {
    const px = -13 + i * 1.25 + (rnd() - 0.5) * 0.5, pz = CASTLE_Z - 1.75 - rnd() * 0.9;
    if (Math.abs(px) < 3.6) continue;
    pine(parts, px, pz, 2.2 + rnd() * 1.4);
  }
  for (const sx of [-1, 1]) {
    for (let pz = 5.5; pz > CASTLE_Z + 1; pz -= 1.75) pine(parts, sx * (7.75 + rnd() * 1.4), pz + rnd() * 0.5, 2.2 + rnd() * 1.3);
    for (let pz = 6; pz > CASTLE_Z; pz -= 1.6) {
      const m = xf(new THREE.SphereGeometry(1, 10, 6), { s: [1.1 + rnd() * 0.6, 0.45 + rnd() * 0.3, 1.0 + rnd() * 0.5], p: [sx * (7.4 + rnd() * 0.5), 0, pz] });
      parts.push(paint(m, COL.snow, COL.snowSh));
    }
  }
  for (let i = 0; i < 12; i++) {
    const m = xf(new THREE.SphereGeometry(1, 10, 6), { s: [1.6 + rnd(), 0.6 + rnd() * 0.4, 0.9], p: [-12 + i * 2.2, 0, CASTLE_Z - 2.4 - rnd() * 0.3] });
    parts.push(paint(m, COL.snow, COL.snowSh));
  }
  const tm = toonMesh(merge(parts), hull(parts), { outlineColor: COL.navy, outlineWidth: 0.045, hi: 0.78 });
  grp.add(tm.group);
  return grp;
}

// ------------------------------------------------------------------------------------------------
// Walls: rounded stone blocks in staggered courses, a fat snow cap with drips, optional merlons.
interface WallOpts { h: number; t: number; merlons?: boolean; snow?: boolean; course?: number; blockL?: number; pal?: 'castle' | 'wall' }
function wallRun(parts: THREE.BufferGeometry[], shell: THREE.BufferGeometry[], ax: number, az: number, bx: number, bz: number, o: WallOpts) {
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az);
  const cx = (ax + bx) / 2, cz = (az + bz) / 2;
  const put = (g: THREE.BufferGeometry, lx: number, ly: number, lz: number) => xf(g, { r: [0, yaw, 0], p: [cx + Math.sin(yaw) * lz + Math.cos(yaw) * lx, ly, cz + Math.cos(yaw) * lz - Math.sin(yaw) * lx] });
  const pal = o.pal === 'castle' ? [COL.stoneA, COL.stoneB, COL.stoneC, COL.stoneSh] : [COL.wallA, COL.wallB, COL.wallC, COL.wallSh];
  const ch = o.course ?? 0.5;
  const nC = Math.max(1, Math.round(o.h / ch));
  const bh = o.h / nC;
  const bl = o.blockL ?? 0.95;
  const core = roundBox(o.t * 0.86, o.h * 0.98, len - 0.1, 1, 0.1);
  parts.push(put(paint(core, pal[1], pal[3]), 0, o.h * 0.49, 0));
  for (let c = 0; c < nC; c++) {
    const off = c % 2 ? bl / 2 : 0;
    for (let s = -len / 2 - off; s < len / 2; s += bl) {
      const s0 = Math.max(-len / 2, s), s1 = Math.min(len / 2, s + bl);
      if (s1 - s0 < 0.18) continue;
      const blk = roundBox(o.t, bh * 0.92, (s1 - s0) * 0.94, 1, 0.24);
      const pick = rnd();
      const colr: Col = pick < 0.33 ? pal[0] : pick < 0.66 ? pal[2] : pal[1];
      parts.push(put(paint(blk, colr, pal[3]), 0, bh * (c + 0.5), (s0 + s1) / 2));
    }
  }
  if (o.merlons) {
    for (let s = -len / 2 + 0.35; s < len / 2 - 0.2; s += 0.95) {
      const mb = roundBox(o.t * 0.95, 0.42, 0.52, 1, 0.25);
      const m = put(paint(mb, pal[2], pal[3]), 0, o.h + 0.2, s + 0.26);
      parts.push(m); shell.push(m);
      const sn = xf(new THREE.SphereGeometry(0.26, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.25, 0.55, 1.1] });
      parts.push(put(paint(sn, COL.snow, COL.snowSh), 0, o.h + 0.41, s + 0.26));
    }
  }
  if (o.snow !== false) {
    const cap = roundBox(o.t + 0.26, 0.34, len + 0.14, 2, 0.45);
    const cp = put(paint(cap, COL.snow, COL.snowSh), 0, o.h + (o.merlons ? 0.02 : 0.12), 0);
    parts.push(cp); shell.push(cp);
    for (let s = -len / 2 + 0.3; s < len / 2; s += 0.5 + rnd() * 0.3) {
      for (const side of [-1, 1]) {
        if (rnd() < 0.3) continue;
        const d = xf(new THREE.SphereGeometry(0.13 + rnd() * 0.06, 6, 4), { s: [1, 1.6, 1] });
        parts.push(put(paint(d, COL.snow, COL.snowSh), side * (o.t / 2 + 0.09), o.h - 0.06 - rnd() * 0.1, s));
      }
    }
  }
  shell.push(put(roundBox(o.t, o.h, len, 1, 0.12), 0, o.h / 2, 0));
}

function snowPillar(parts: THREE.BufferGeometry[], shell: THREE.BufferGeometry[], x0: number, z0: number, h: number, w: number) {
  const p = xf(roundBox(w, h, w, 2, 0.3), { p: [x0, h / 2, z0] });
  parts.push(paint(p, COL.wallC, COL.wallSh)); shell.push(p);
  const cap = xf(roundBox(w + 0.22, 0.28, w + 0.22, 2, 0.45), { p: [x0, h + 0.1, z0] });
  parts.push(paint(cap, COL.snow, COL.snowSh)); shell.push(cap);
  const ball = xf(new THREE.SphereGeometry(w * 0.42, 10, 7), { p: [x0, h + 0.4, z0] });
  parts.push(paint(ball, COL.snowHi, COL.snowSh)); shell.push(ball);
}

export const WALL_H_CORR = 1.1;
export const WALL_H_COURT = 1.35;

export function buildWalls(): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  reseed(77);
  for (const sx of [-1, 1]) {
    wallRun(parts, shell, sx * DIV_X, CORR_NEAR, sx * DIV_X, GATE_Z + 0.1, { h: WALL_H_CORR, t: DIV_T });
    snowPillar(parts, shell, sx * DIV_X, CORR_NEAR + 0.05, 1.3, DIV_T + 0.2);
    snowPillar(parts, shell, sx * DIV_X, GATE_Z + 0.05, 1.55, DIV_T + 0.24);
  }
  for (const sx of [-1, 1]) {
    wallRun(parts, shell, sx * OUT_X, CORR_NEAR, sx * OUT_X, COURT_NEAR, { h: WALL_H_CORR, t: OUT_T });
    wallRun(parts, shell, sx * OUT_X, COURT_NEAR, sx * OUT_X, CASTLE_Z - 0.2, { h: WALL_H_COURT, t: OUT_T, merlons: true });
    snowPillar(parts, shell, sx * OUT_X, CORR_NEAR + 0.05, 1.35, OUT_T + 0.2);
    snowPillar(parts, shell, sx * OUT_X, COURT_NEAR, 1.75, OUT_T + 0.3);
  }
  LANTERNS.length = 0;
  if (THEME.lanterns) {
    // stage 2: paper lanterns on poles along the outer walls and on the corridor wall heads (lit at sunset)
    const spots: [number, number, number][] = [];
    for (const sx of [-1, 1]) {
      for (let z = CORR_NEAR - 0.6; z > CASTLE_Z + 0.8; z -= 2.3) spots.push([sx * OUT_X, (z < COURT_NEAR ? WALL_H_COURT : WALL_H_CORR) + 0.1, z]);
      spots.push([sx * DIV_X, WALL_H_CORR + 0.1, GATE_Z + 0.9]);
    }
    for (const [x0, y0, z0] of spots) {
      parts.push(paint(xf(new THREE.CylinderGeometry(0.035, 0.035, 0.7, 5), { p: [x0, y0 + 0.35, z0] }), '#5A3A1E', '#2E1A0E'));
      const lan = xf(new THREE.SphereGeometry(0.2, 9, 7), { s: [1, 1.25, 1], p: [x0, y0 + 0.82, z0] });
      paintBy(lan, (q) => (Math.abs(q.y - (y0 + 0.82)) < 0.04 ? ['#C2410C', '#7C2D12'] : ['#FFB347', '#F08A24', 0.9]));
      parts.push(lan); shell.push(lan);
      LANTERNS.push([x0, y0 + 0.82, z0]);
    }
  }
  const tm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.82 });
  const grp = new THREE.Group();
  grp.add(tm.group);
  return grp;
}
/** lantern centres of the last buildWalls (stage 2), for their glow sprites */
export const LANTERNS: [number, number, number][] = [];

// ------------------------------------------------------------------------------------------------
// The fort's parapet in the thumb band: snow-brick wall with blue trim and pennants (crew are a Crowd in main).
export function buildFort(): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  reseed(5);
  for (let i = -7; i <= 7; i++) {
    const b = xf(roundBox(1.02, 0.62, 0.78, 2, 0.4), { p: [i * 1.05, 0.31, (i % 2) * 0.04] });
    parts.push(paint(b, i % 2 ? '#E6EFFC' : COL.snow, COL.snowSh)); shell.push(b);
    if (i % 2 === 0) {
      const cap = xf(new THREE.SphereGeometry(0.32, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.4, 0.55, 1.1], p: [i * 1.05, 0.62, 0] });
      parts.push(paint(cap, COL.snowHi, COL.snowSh));
    }
  }
  // blue trim band along the parapet face
  const trim = xf(roundBox(15.6, 0.12, 0.08, 1, 0.4), { p: [0, 0.38, 0.41] });
  parts.push(paint(trim, '#3B7BF5', '#1E40AF'));
  // pennant poles at both ends (blue flags with a white stripe)
  for (const sx of [-1, 1]) {
    parts.push(paint(xf(new THREE.CylinderGeometry(0.05, 0.06, 1.7, 6), { p: [sx * 6.9, 0.85, -0.1] }), '#5A3A1E', '#2E1A0E'));
    const pen = new THREE.BufferGeometry();
    pen.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0.5, 0, -sx * 0.85, 0.25, 0], 3));
    pen.setIndex([0, 1, 2, 0, 2, 1]);
    pen.computeVertexNormals();
    xf(pen, { p: [sx * 6.9, 1.15, -0.1], r: [-0.5, 0, 0] });
    parts.push(paint(pen, '#3B7BF5', '#1E40AF'));
  }
  const tm = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.82 });
  const grp = new THREE.Group();
  grp.add(tm.group);
  return grp;
}

// ------------------------------------------------------------------------------------------------
// Castle: crenellated rampart with a closed double door (bursts at the win), red banners, three round towers
// with navy roofs (centre tallest), windows that glow when the castle is hit, cracks that spread as the horde
// falls, flags that whip faster and fall at the win.
export interface Castle {
  group: THREE.Group;
  towers: THREE.Group[];
  flags: THREE.Group[];
  flagMats: ToonMaterial[];
  doorL: THREE.Group;
  doorR: THREE.Group;
  portcullis: THREE.Group;
  /** window glow intensity uniform (0..1) */
  glow: THREE.IUniform;
  cracks: THREE.InstancedMesh;
  crackSlots: THREE.Matrix4[];
  doorZ: number;
}

function tower(r: number, h: number, roofH: number, roofR: number, win: [number, number, number][]): { parts: THREE.BufferGeometry[]; shell: THREE.BufferGeometry[] } {
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  const body = new THREE.CylinderGeometry(r, r * 1.08, h, 18, 6, false);
  xf(body, { p: [0, h / 2, 0] });
  paintBy(body, (p) => [Math.floor((p.y / h) * 6) % 2 ? COL.stoneA : COL.stoneC, COL.stoneSh]);
  parts.push(body); shell.push(body);
  const ring = xf(new THREE.CylinderGeometry(r * 1.14, r * 1.1, 0.34, 18, 1), { p: [0, h + 0.1, 0] });
  parts.push(paint(ring, COL.stoneC, COL.stoneSh)); shell.push(ring);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    parts.push(paint(xf(roundBox(0.34, 0.34, 0.26, 1, 0.25), { r: [0, -a, 0], p: [Math.cos(a) * r * 1.08, h + 0.42, Math.sin(a) * r * 1.08] }), COL.stoneA, COL.stoneSh));
  }
  const roof = xf(new THREE.ConeGeometry(roofR, roofH, 18, 3), { p: [0, h + 0.3 + roofH / 2, 0] });
  paintBy(roof, (p) => (p.y > h + 0.3 + roofH * 0.82 ? [COL.snowHi, COL.snowSh] : [COL.roof, COL.roofSh, 0.04]));
  parts.push(roof); shell.push(roof);
  parts.push(paint(xf(new THREE.TorusGeometry(roofR * 0.98, 0.12, 5, 22), { r: [Math.PI / 2, 0, 0], p: [0, h + 0.36, 0] }), COL.snow, COL.snowSh));
  for (const [wy, a] of [[h * 0.62, 0], [h * 0.32, -0.45], [h * 0.32, 0.45]] as const) {
    const w1 = new THREE.CircleGeometry(0.17, 10, 0, Math.PI);
    const wB = new THREE.PlaneGeometry(0.34, 0.26);
    xf(wB, { p: [0, -0.13, 0] });
    const w = merge([paint(w1, '#FFD27A', '#E0A040', 0.9), paint(wB, '#FFD27A', '#E0A040', 0.9)]);
    xf(w, { r: [0, a, 0], p: [Math.sin(a) * (r * 1.02 + 0.01), wy, Math.cos(a) * (r * 1.02 + 0.01)] });
    parts.push(w);
    win.push([Math.sin(a) * (r * 1.02 + 0.05), wy - 0.06, Math.cos(a) * (r * 1.02 + 0.05)]);
  }
  return { parts, shell };
}

function flag(poleH: number, w: number, hgt: number): THREE.Group {
  const g = new THREE.Group();
  const pole = paint(xf(new THREE.CylinderGeometry(0.035, 0.045, poleH, 5, 1), { p: [0, poleH / 2, 0] }), '#5A3A1E', '#2E1A0E');
  const knob = paint(xf(new THREE.SphereGeometry(0.08, 6, 4), { p: [0, poleH + 0.04, 0] }), COL.gold, '#B07A10', 0.3);
  g.add(toonMesh(merge([pole, knob]), null, { hi: 0.8 }).group);
  const cloth = new THREE.PlaneGeometry(w, hgt, 6, 2);
  xf(cloth, { p: [w / 2 + 0.03, poleH - hgt / 2 - 0.02, 0] });
  paintBy(cloth, (p) => (Math.abs(p.y - (poleH - hgt / 2 - 0.02)) < hgt * 0.1 ? ['#FFFFFF', '#D9C9CF'] : [COL.flag, COL.flagSh]));
  flapBy(cloth, (p) => Math.min(1, Math.max(0, (p.x - 0.03) / w)));
  const cm = toonMesh(cloth, null, { flap: { freq: 7, amp: 0.09 }, side: THREE.DoubleSide, hi: 0.97, dirK: 0.05 });
  cm.group.rotation.x = -0.35;
  g.add(cm.group);
  (g.userData as { mat: ToonMaterial }).mat = cm.mat;
  return g;
}

const GLOW_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GLOW_FS = /* glsl */ `uniform float uI; varying vec2 vUv;
void main(){ float r = length(vUv * 2.0 - 1.0); float a = (1.0 - smoothstep(0.1, 1.0, r)) * uI; if (a < 0.004) discard; gl_FragColor = vec4(1.0, 0.82, 0.42, a); }`;

export function buildCastle(pitchDeg: number): Castle {
  const group = new THREE.Group();
  reseed(123);
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  const RZ = CASTLE_Z - 0.42, RH = 2.45, RT = 0.84;
  wallRun(parts, shell, -7.9, RZ, -1.05, RZ, { h: RH, t: RT, merlons: true, course: 0.62, blockL: 1.0, pal: 'castle' });
  wallRun(parts, shell, 1.05, RZ, 7.9, RZ, { h: RH, t: RT, merlons: true, course: 0.62, blockL: 1.0, pal: 'castle' });
  const lintel = xf(roundBox(2.4, 0.8, RT + 0.1, 2, 0.3), { p: [0, RH - 0.25, RZ] });
  parts.push(paint(lintel, COL.stoneC, COL.stoneSh)); shell.push(lintel);
  for (const sx of [-1, 1]) {
    const jamb = xf(roundBox(0.42, RH - 0.5, RT + 0.14, 2, 0.3), { p: [sx * 1.08, (RH - 0.5) / 2, RZ] });
    parts.push(paint(jamb, COL.stoneA, COL.stoneSh)); shell.push(jamb);
  }
  for (let s = -1.1; s <= 1.15; s += 0.55) parts.push(paint(xf(roundBox(0.4, 0.42, RT * 0.95, 1, 0.25), { p: [s, RH + 0.36, RZ] }), COL.stoneC, COL.stoneSh));
  parts.push(paint(xf(roundBox(2.5, 0.24, RT + 0.26, 2, 0.45), { p: [0, RH + 0.12, RZ] }), COL.snow, COL.snowSh));
  for (const bx of [-4.6, -2.3, 2.3, 4.6]) {
    const b = new THREE.PlaneGeometry(0.7, 1.35, 1, 3);
    paintBy(b, (p) => (p.y < -0.45 ? ['#B91C1C', '#7F1010'] : Math.abs(p.x) < 0.12 && p.y > -0.2 && p.y < 0.35 ? ['#FFE0A0', '#C9A46A'] : [COL.flag, COL.flagSh]));
    const pos = b.getAttribute('position');
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < -0.6 && Math.abs(pos.getX(i)) < 0.05) pos.setY(i, pos.getY(i) + 0.28);
    xf(b, { p: [bx, RH - 0.85, RZ + RT / 2 + 0.03] });
    parts.push(b);
    parts.push(paint(xf(new THREE.CylinderGeometry(0.04, 0.04, 0.86, 5), { r: [0, 0, Math.PI / 2], p: [bx, RH - 0.14, RZ + RT / 2 + 0.05] }), COL.gold, '#B07A10', 0.2));
  }
  group.add(toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.8 }).group);

  // doorway: dark interior, raised portcullis, closed double door (two leaves that burst at the win)
  const doorZ = RZ + RT / 2;
  const dark = new THREE.Mesh(new THREE.PlaneGeometry(1.75, RH - 0.65), new THREE.MeshBasicMaterial({ color: '#1A1030' }));
  dark.position.set(0, (RH - 0.65) / 2, doorZ + 0.02);
  group.add(dark);
  const portcullis = new THREE.Group();
  const portc: THREE.BufferGeometry[] = [];
  for (let k = -3; k <= 3; k++) portc.push(paint(xf(new THREE.BoxGeometry(0.07, 0.55, 0.07), { p: [k * 0.24, RH - 0.93, doorZ + 0.06] }), '#3A2A1A', '#1A1008'));
  portc.push(paint(xf(new THREE.BoxGeometry(1.7, 0.08, 0.08), { p: [0, RH - 0.7, doorZ + 0.07] }), '#3A2A1A', '#1A1008'));
  portcullis.add(toonMesh(merge(portc), null, { hi: 0.9 }).group);
  group.add(portcullis);
  const leaf = (sx: number): THREE.Group => {
    const g = new THREE.Group();
    const lp: THREE.BufferGeometry[] = [];
    const w = 0.86, h = RH - 0.7;
    const plank = xf(roundBox(w, h, 0.12, 2, 0.15), { p: [-sx * w / 2, h / 2, 0] });
    paintBy(plank, (p) => [Math.floor((p.x + 2) * 6) % 2 ? '#9A4A10' : '#B45309', '#5E2A06']);
    lp.push(plank);
    for (const by of [0.3, h - 0.35]) lp.push(paint(xf(new THREE.BoxGeometry(w * 0.95, 0.09, 0.04), { p: [-sx * w / 2, by, 0.07] }), '#3A2A1A', '#1A1008'));
    for (const by of [0.3, h - 0.35]) for (const bx of [0.2, 0.62]) lp.push(paint(xf(new THREE.SphereGeometry(0.05, 6, 4), { p: [-sx * bx, by, 0.1] }), COL.gold, '#B07A10', 0.3));
    g.add(toonMesh(merge(lp), hull([plank]), { outlineColor: COL.navy, outlineWidth: 0.035, hi: 0.85 }).group);
    g.position.set(sx * 0.86, 0, doorZ + 0.08);
    return g;
  };
  const doorL = leaf(-1), doorR = leaf(1);
  group.add(doorL, doorR);

  // towers
  const towers: THREE.Group[] = [];
  const flags: THREE.Group[] = [];
  const flagMats: ToonMaterial[] = [];
  const winPos: [number, number, number][] = [];
  const centreRoof = CASTLE_TOP - 4.3;
  const defs: [number, number, number, number, number, number, number][] = [
    [-SIDE_TOWER_X, CASTLE_Z - 0.75, 1.02, 3.35, 1.85, 1.3, 0.6],
    [0, CASTLE_Z - 1.3, 1.3, 4.0, centreRoof, 1.62, 0.62],
    [SIDE_TOWER_X, CASTLE_Z - 0.75, 1.02, 3.35, 1.85, 1.3, 0.6],
  ];
  for (const [tx, tz, r, h, rh, rr2, poleH] of defs) {
    const wl: [number, number, number][] = [];
    const t = tower(r, h, rh, rr2, wl);
    for (const w of wl) winPos.push([w[0] + tx, w[1], w[2] + tz]);
    const tg = new THREE.Group();
    tg.add(toonMesh(merge(t.parts), hull(t.shell), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.92 }).group);
    tg.position.set(tx, 0, tz);
    const f = flag(poleH, tx === 0 ? 0.62 : 0.6, tx === 0 ? 0.38 : 0.38);
    f.position.set(0, h + 0.3 + rh - 0.12, 0);
    tg.add(f);
    flags.push(f);
    flagMats.push((f.userData as { mat: ToonMaterial }).mat);
    group.add(tg);
    towers.push(tg);
  }
  for (const sx of [-1, 1]) {
    const f = flag(1.0, 0.6, 0.38);
    f.position.set(sx * 3.4, RH + 0.3, RZ);
    group.add(f);
    flags.push(f);
    flagMats.push((f.userData as { mat: ToonMaterial }).mat);
  }
  // window glows (one additive draw)
  const gq: THREE.BufferGeometry[] = [];
  for (const [wx, wy, wz] of winPos) {
    const q = new THREE.PlaneGeometry(0.85, 0.85);
    q.rotateX(-(pitchDeg * Math.PI) / 180);
    q.translate(wx, wy, wz + 0.05);
    gq.push(q);
  }
  const glow = { value: 0 };
  const gm = new THREE.Mesh(mergeGeometries(gq, false) as THREE.BufferGeometry, new THREE.ShaderMaterial({ vertexShader: GLOW_VS, fragmentShader: GLOW_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uI: glow } }));
  gm.renderOrder = 4;
  group.add(gm);
  // crack decals on the rampart face, revealed as the horde falls
  const crackTex = healingCrackAtlas('castle-cracks');
  crackTex.repeat.set(1, 1 / 3);
  crackTex.offset.set(0, 1 / 3);
  const cracks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: crackTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 8);
  const crackSlots: THREE.Matrix4[] = [];
  for (const [cx, cy, s] of [[-3.4, 1.3, 1.5], [3.1, 1.0, 1.4], [-6.4, 1.6, 1.2], [6.6, 1.4, 1.3], [-1.6, 0.8, 1.1], [1.8, 1.7, 1.2], [-5.0, 0.7, 1.0], [5.0, 0.8, 1.0]] as const) {
    crackSlots.push(new THREE.Matrix4().compose(new THREE.Vector3(cx, cy, doorZ + 0.02), new THREE.Quaternion(), new THREE.Vector3(s, s * 0.6, 1)));
  }
  cracks.count = 0;
  cracks.frustumCulled = false;
  cracks.renderOrder = 3;
  group.add(cracks);
  return { group, towers, flags, flagMats, doorL, doorR, portcullis, glow, cracks, crackSlots, doorZ };
}
