// P0 prototype: the static diorama (floor, sky card, pines, walls, castle). Built once from the R2.2 toon kit:
// per-vertex painted geometry + inverted-hull outlines, merged so the whole set is a handful of draw calls.
import * as THREE from 'three';
import { hull, merge, paint, paintBy, roundBox, xf, flapBy, type Col } from '../render/geom';
import { toonMesh, type ToonMaterial } from '../render/materials';
import {
  CASTLE_Z, CORR_NEAR, CORR_X, COURT_NEAR, DIV_T, DIV_X, GATE_Z, INNER_HALF, OUT_T, OUT_X, CANNON_Z,
} from './layout';

export const COL = {
  sky: '#87BFE8', skyLo: '#DDF0FF',
  snow: '#F6FAFF', snowSh: '#B9CCEA', snowHi: '#FFFFFF',
  stoneA: '#A3B1D0', stoneB: '#8E9DC0', stoneC: '#B3BFDA', stoneSh: '#55648F',
  roof: '#1F3A5F', roofSh: '#0A1528', roofHi: '#2E5384',
  pine: '#1E7A4A', pineSh: '#0F4A2C', pine2: '#279058',
  wood: '#B45309', woodSh: '#6E3205',
  flag: '#DC2626', flagSh: '#8E1A1A',
  navy: '#14234B',
  red: '#DC2626', blue: '#2563EB',
  cyan: '#38BDF8', gold: '#FBBF24', violet: '#C4B5FD',
} as const;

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

// ------------------------------------------------------------------------------------------------
// Floor: one textured plane, painted in world space (baked soft shadows under the walls).
const FX0 = -14, FX1 = 14, FZ0 = -12.7, FZ1 = 13.5, PPU = 24;
export function buildFloor(): THREE.Mesh {
  const W = Math.round((FX1 - FX0) * PPU), H = Math.round((FZ1 - FZ0) * PPU);
  const [c, x] = canvas(W, H);
  const X = (wx: number) => (wx - FX0) * PPU, Z = (wz: number) => (wz - FZ0) * PPU;
  // snow base with a soft blue gradient toward the far end
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#E4EEF9'); g.addColorStop(0.5, '#EFF5FC'); g.addColorStop(1, '#F7FAFE');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // snow sparkle / dimples
  reseed(11);
  for (let i = 0; i < 2600; i++) {
    const px = rnd() * W, py = rnd() * H, r = 0.6 + rnd() * 1.6;
    x.fillStyle = rnd() < 0.5 ? 'rgba(170,195,230,0.22)' : 'rgba(255,255,255,0.7)';
    x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill();
  }
  // courtyard cobbles (mostly hidden by the horde, they show as it melts)
  const cx0 = X(-INNER_HALF), cx1 = X(INNER_HALF), cz0 = Z(CASTLE_Z), cz1 = Z(COURT_NEAR + 0.2);
  x.fillStyle = '#D5DCE8'; x.fillRect(cx0, cz0, cx1 - cx0, cz1 - cz0);
  const tile = 0.72 * PPU;
  for (let row = 0; row * tile * 0.8 < cz1 - cz0; row++) {
    const ty = cz0 + row * tile * 0.8;
    for (let col = -1; col * tile < cx1 - cx0 + tile; col++) {
      const tx = cx0 + col * tile + (row % 2 ? tile / 2 : 0);
      const sh = 0.9 + rnd() * 0.1;
      x.fillStyle = `rgb(${Math.round(222 * sh)},${Math.round(228 * sh)},${Math.round(238 * sh)})`;
      rr(x, tx + 2, ty + 2, tile - 4, tile * 0.8 - 4, 6); x.fill();
    }
  }
  // centre corridor: pale ice path with up-field chevrons
  const pc0 = X(-1.62), pc1 = X(1.62);
  x.fillStyle = '#DDEFFB'; x.fillRect(pc0, Z(GATE_Z - 0.3), pc1 - pc0, Z(CORR_NEAR + 0.4) - Z(GATE_Z - 0.3));
  x.strokeStyle = 'rgba(56,189,248,0.35)'; x.lineWidth = 9; x.lineCap = 'round'; x.lineJoin = 'round';
  for (let wz = CORR_NEAR - 0.4; wz > GATE_Z + 0.6; wz -= 1.05) {
    x.beginPath(); x.moveTo(X(-0.7), Z(wz + 0.35)); x.lineTo(X(0), Z(wz)); x.lineTo(X(0.7), Z(wz + 0.35)); x.stroke();
  }
  // side corridors: snow tile grid
  for (const sx of [-1, 1]) {
    const a = X(sx < 0 ? -INNER_HALF : DIV_X + DIV_T / 2), b = X(sx < 0 ? -DIV_X - DIV_T / 2 : INNER_HALF);
    x.fillStyle = '#F4F8FE'; x.fillRect(a, Z(GATE_Z - 0.3), b - a, Z(CORR_NEAR + 0.4) - Z(GATE_Z - 0.3));
    x.strokeStyle = 'rgba(150,175,215,0.35)'; x.lineWidth = 2;
    for (let wz = GATE_Z; wz < CORR_NEAR; wz += 1.1) { x.beginPath(); x.moveTo(a, Z(wz)); x.lineTo(b, Z(wz)); x.stroke(); }
    for (let wx = 0; wx < 4; wx++) { const px = a + ((b - a) * wx) / 3; x.beginPath(); x.moveTo(px, Z(GATE_Z)); x.lineTo(px, Z(CORR_NEAR)); x.stroke(); }
  }
  // plaza: rail track for the cart + soft aim marks under each corridor
  x.strokeStyle = 'rgba(120,145,190,0.55)'; x.lineWidth = 3;
  for (const dz of [-0.55, 0.55]) { x.beginPath(); x.moveTo(X(-6.1), Z(CANNON_Z + dz)); x.lineTo(X(6.1), Z(CANNON_Z + dz)); x.stroke(); }
  x.strokeStyle = 'rgba(120,145,190,0.3)'; x.lineWidth = 2;
  for (let wx = -6; wx <= 6.01; wx += 0.5) { x.beginPath(); x.moveTo(X(wx), Z(CANNON_Z - 0.62)); x.lineTo(X(wx), Z(CANNON_Z + 0.62)); x.stroke(); }
  const aims: [number, string][] = [[CORR_X[0], 'rgba(251,191,36,0.22)'], [CORR_X[1], 'rgba(56,189,248,0.22)'], [CORR_X[2], 'rgba(167,139,250,0.22)']];
  for (const [ax, colr] of aims) {
    x.fillStyle = colr; x.beginPath(); x.ellipse(X(ax), Z(CORR_NEAR + 0.75), 1.5 * PPU, 0.45 * PPU, 0, 0, Math.PI * 2); x.fill();
  }
  // soft wall shadows (light from the right: shadows fall to -x and a little toward the camera)
  const shadowStrip = (wx0: number, wx1: number, wz0: number, wz1: number) => {
    const gr = x.createLinearGradient(X(wx1), 0, X(wx0), 0);
    gr.addColorStop(0, 'rgba(70,95,150,0.32)'); gr.addColorStop(1, 'rgba(70,95,150,0)');
    x.fillStyle = gr; x.fillRect(X(wx0), Z(wz0), X(wx1) - X(wx0), Z(wz1) - Z(wz0));
  };
  for (const wx of [-DIV_X, DIV_X]) shadowStrip(wx - DIV_T / 2 - 0.6, wx - DIV_T / 2, GATE_Z - 0.3, CORR_NEAR + 0.2);
  shadowStrip(INNER_HALF - 0.6, INNER_HALF, CASTLE_Z, CORR_NEAR + 0.2);
  shadowStrip(-OUT_X - OUT_T / 2 - 0.7, -OUT_X - OUT_T / 2, CASTLE_Z, CORR_NEAR + 0.2);
  // castle foot shadow
  const cg = x.createLinearGradient(0, Z(CASTLE_Z), 0, Z(CASTLE_Z + 0.9));
  cg.addColorStop(0, 'rgba(60,80,135,0.35)'); cg.addColorStop(1, 'rgba(60,80,135,0)');
  x.fillStyle = cg; x.fillRect(X(-8), Z(CASTLE_Z), X(8) - X(-8), Z(CASTLE_Z + 0.9) - Z(CASTLE_Z));
  const t = new THREE.CanvasTexture(c);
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

function rr(x: CanvasRenderingContext2D, l: number, t: number, w: number, h: number, r: number) {
  x.beginPath();
  x.moveTo(l + r, t); x.arcTo(l + w, t, l + w, t + h, r); x.arcTo(l + w, t + h, l, t + h, r);
  x.arcTo(l, t + h, l, t, r); x.arcTo(l, t, l + w, t, r); x.closePath();
}

// ------------------------------------------------------------------------------------------------
// Sky card: a big plane behind the castle facing the camera (painted sky, clouds, far snowy hills).
export function buildSkyCard(pitchDeg: number): THREE.Mesh {
  const CW = 512, CH = 256;
  const [c, x] = canvas(CW, CH);
  const g = x.createLinearGradient(0, 0, 0, CH);
  g.addColorStop(0, '#5BA3DE'); g.addColorStop(0.55, COL.sky); g.addColorStop(0.86, '#A9D3F2'); g.addColorStop(1, '#CFE6F8');
  x.fillStyle = g; x.fillRect(0, 0, CW, CH);
  // soft clouds
  reseed(3);
  for (let k = 0; k < 8; k++) {
    const cx = rnd() * CW, cy = 110 + rnd() * 80, s = 10 + rnd() * 12;
    x.fillStyle = 'rgba(255,255,255,0.8)';
    for (let b = 0; b < 5; b++) { x.beginPath(); x.ellipse(cx + (b - 2) * s * 0.8, cy + Math.abs(b - 2) * s * 0.18, s, s * 0.6, 0, 0, Math.PI * 2); x.fill(); }
  }
  // far hills (lavender-blue with snow caps)
  const hill = (base: number, amp: number, colr: string, snowK: number) => {
    x.fillStyle = colr; x.beginPath(); x.moveTo(0, CH);
    for (let px = 0; px <= CW; px += 6) x.lineTo(px, base - amp * (0.55 + 0.45 * Math.sin(px * 0.027 + snowK) * Math.sin(px * 0.009 + 1.3)));
    x.lineTo(CW, CH); x.closePath(); x.fill();
  };
  hill(238, 26, '#B4C8EA', 0.4);
  hill(247, 16, '#98B2DE', 2.1);
  hill(253, 8, '#E4EEFA', 4.0);
  const t = new THREE.CanvasTexture(c);
  const geo = new THREE.PlaneGeometry(40, 8);
  geo.translate(0, 4, 0); // bottom edge at the origin
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: t, depthWrite: false }));
  // face the camera (normal along -forward); bottom edge on the ground behind the pines
  // local up -> camera up (0, cos p, -sin p): rotate about X by -pitch
  m.rotation.x = -(pitchDeg * Math.PI) / 180;
  m.position.set(0, -0.4, -12.7);
  m.renderOrder = -3;
  return m;
}

// ------------------------------------------------------------------------------------------------
// Pines, snow banks, far tree line.
function pine(parts: THREE.BufferGeometry[], x0: number, z0: number, h: number) {
  const trunk = xf(new THREE.CylinderGeometry(0.12 * h / 3, 0.16 * h / 3, 0.5, 6, 1, true), { p: [x0, 0.25, z0] });
  parts.push(paint(trunk, COL.wood, COL.woodSh));
  const tiers = 3;
  for (let k = 0; k < tiers; k++) {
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
  // tree line behind the castle
  // (the middle stays open so the sky shows between the towers above the rampart)
  for (let i = 0; i < 22; i++) {
    const px = -13 + i * 1.25 + (rnd() - 0.5) * 0.5, pz = -11.5 - rnd() * 0.9;
    if (Math.abs(px) < 3.6) continue;
    pine(parts, px, pz, 2.2 + rnd() * 1.4);
  }
  // pines beside the arena (frame the page edges)
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const pz = 5.5 - i * 1.75 + rnd() * 0.5;
      pine(parts, sx * (7.75 + rnd() * 1.4), pz, 2.2 + rnd() * 1.3);
    }
  }
  // snow banks outside the outer walls and around the castle foot
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      const m = xf(new THREE.SphereGeometry(1, 10, 6), { s: [1.1 + rnd() * 0.6, 0.45 + rnd() * 0.3, 1.0 + rnd() * 0.5], p: [sx * (7.4 + rnd() * 0.5), 0, 6 - i * 1.6] });
      parts.push(paint(m, COL.snow, COL.snowSh));
    }
  }
  for (let i = 0; i < 12; i++) {
    const m = xf(new THREE.SphereGeometry(1, 10, 6), { s: [1.6 + rnd(), 0.6 + rnd() * 0.4, 0.9], p: [-12 + i * 2.2, 0, -12.15 - rnd() * 0.3] });
    parts.push(paint(m, COL.snow, COL.snowSh));
  }
  const g = merge(parts);
  const tm = toonMesh(g, hull(parts), { outlineColor: COL.navy, outlineWidth: 0.045, hi: 0.78 });
  grp.add(tm.group);
  return grp;
}

// ------------------------------------------------------------------------------------------------
// Walls: rounded stone blocks in staggered courses, a fat snow cap with drips, optional merlons.
interface WallOpts { h: number; t: number; merlons?: boolean; snow?: boolean; course?: number; blockL?: number }
function wallRun(parts: THREE.BufferGeometry[], shell: THREE.BufferGeometry[], ax: number, az: number, bx: number, bz: number, o: WallOpts) {
  const len = Math.hypot(bx - ax, bz - az);
  const yaw = Math.atan2(bx - ax, bz - az); // local +z along the run
  const cx = (ax + bx) / 2, cz = (az + bz) / 2;
  const put = (g: THREE.BufferGeometry, lx: number, ly: number, lz: number) => xf(g, { r: [0, yaw, 0], p: [cx + Math.sin(yaw) * lz + Math.cos(yaw) * lx, ly, cz + Math.cos(yaw) * lz - Math.sin(yaw) * lx] });
  const ch = o.course ?? 0.5;
  const nC = Math.max(1, Math.round(o.h / ch));
  const bh = o.h / nC;
  const bl = o.blockL ?? 0.95;
  // inner core so gaps never show through
  const core = roundBox(o.t * 0.86, o.h * 0.98, len - 0.1, 1, 0.1);
  parts.push(put(paint(core, COL.stoneB, COL.stoneSh), 0, o.h * 0.49, 0));
  for (let c = 0; c < nC; c++) {
    const off = c % 2 ? bl / 2 : 0;
    for (let s = -len / 2 - off; s < len / 2; s += bl) {
      const s0 = Math.max(-len / 2, s), s1 = Math.min(len / 2, s + bl);
      if (s1 - s0 < 0.18) continue;
      const blk = roundBox(o.t, bh * 0.94, (s1 - s0) * 0.95, 1, 0.22);
      const pick = rnd();
      const colr: Col = pick < 0.33 ? COL.stoneA : pick < 0.66 ? COL.stoneC : COL.stoneB;
      parts.push(put(paint(blk, colr, COL.stoneSh), 0, bh * (c + 0.5), (s0 + s1) / 2));
    }
  }
  if (o.merlons) {
    for (let s = -len / 2 + 0.35; s < len / 2 - 0.2; s += 0.95) {
      const mb = roundBox(o.t * 0.95, 0.42, 0.52, 1, 0.25);
      const m = put(paint(mb, COL.stoneC, COL.stoneSh), 0, o.h + 0.2, s + 0.26);
      parts.push(m); shell.push(m);
      const sn = xf(new THREE.SphereGeometry(0.26, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), { s: [1.25, 0.55, 1.1] });
      parts.push(put(paint(sn, COL.snow, COL.snowSh), 0, o.h + 0.41, s + 0.26));
    }
  }
  if (o.snow !== false) {
    const cap = roundBox(o.t + 0.22, 0.3, len + 0.12, 2, 0.45);
    const cp = put(paint(cap, COL.snow, COL.snowSh), 0, o.h + (o.merlons ? 0.02 : 0.1), 0);
    parts.push(cp); shell.push(cp);
    // drips over both faces
    for (let s = -len / 2 + 0.3; s < len / 2; s += 0.55 + rnd() * 0.3) {
      for (const side of [-1, 1]) {
        if (rnd() < 0.35) continue;
        const d = xf(new THREE.SphereGeometry(0.12 + rnd() * 0.06, 6, 4), { s: [1, 1.5, 1] });
        parts.push(put(paint(d, COL.snow, COL.snowSh), side * (o.t / 2 + 0.08), o.h - 0.06 - rnd() * 0.08, s));
      }
    }
  }
  // outline: approximate with one hull box for the whole run
  shell.push(put(roundBox(o.t, o.h, len, 1, 0.12), 0, o.h / 2, 0));
}

function snowPillar(parts: THREE.BufferGeometry[], shell: THREE.BufferGeometry[], x0: number, z0: number, h: number, w: number) {
  const p = xf(roundBox(w, h, w, 2, 0.3), { p: [x0, h / 2, z0] });
  parts.push(paint(p, COL.stoneC, COL.stoneSh)); shell.push(p);
  const cap = xf(roundBox(w + 0.2, 0.26, w + 0.2, 2, 0.45), { p: [x0, h + 0.1, z0] });
  parts.push(paint(cap, COL.snow, COL.snowSh)); shell.push(cap);
  const ball = xf(new THREE.SphereGeometry(w * 0.42, 10, 7), { p: [x0, h + 0.38, z0] });
  parts.push(paint(ball, COL.snowHi, COL.snowSh)); shell.push(ball);
}

export function buildWalls(): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  reseed(77);
  // inner dividers: corridor part only (plaza edge -> gate row)
  for (const sx of [-1, 1]) {
    wallRun(parts, shell, sx * DIV_X, CORR_NEAR, sx * DIV_X, GATE_Z + 0.1, { h: 1.0, t: DIV_T });
    snowPillar(parts, shell, sx * DIV_X, CORR_NEAR + 0.05, 1.25, DIV_T + 0.18);
    snowPillar(parts, shell, sx * DIV_X, GATE_Z + 0.05, 1.5, DIV_T + 0.22);
  }
  // outer walls: corridor part (snow cap) + courtyard part (crenellated, taller)
  for (const sx of [-1, 1]) {
    wallRun(parts, shell, sx * OUT_X, CORR_NEAR, sx * OUT_X, COURT_NEAR, { h: 1.05, t: OUT_T });
    wallRun(parts, shell, sx * OUT_X, COURT_NEAR, sx * OUT_X, CASTLE_Z - 0.2, { h: 1.3, t: OUT_T, merlons: true });
    snowPillar(parts, shell, sx * OUT_X, CORR_NEAR + 0.05, 1.3, OUT_T + 0.2);
    snowPillar(parts, shell, sx * OUT_X, COURT_NEAR, 1.7, OUT_T + 0.3);
  }
  // low snow parapet along the bottom of the page (the player's fort edge)
  for (let i = -6; i <= 6; i++) {
    const b = xf(roundBox(1.05, 0.5, 0.7, 2, 0.4), { p: [i * 1.08, 0.25, 9.6 + (i % 2) * 0.05] });
    parts.push(paint(b, i % 2 ? '#E9F1FC' : COL.snow, COL.snowSh)); shell.push(b);
  }
  const g = merge(parts);
  const tm = toonMesh(g, hull(shell), { outlineColor: COL.navy, outlineWidth: 0.04, hi: 0.8 });
  const grp = new THREE.Group();
  grp.add(tm.group);
  return grp;
}

// ------------------------------------------------------------------------------------------------
// Castle: crenellated rampart with a dark doorway and hanging red banners, three round towers with navy
// conical roofs (centre tallest), windows, red flags (FLAP shader) that can fall.
export interface Castle {
  group: THREE.Group;
  towers: THREE.Group[];
  flags: THREE.Group[];
  flagMats: ToonMaterial[];
  door: THREE.Group;
}

function tower(r: number, h: number, roofH: number, roofR: number): { parts: THREE.BufferGeometry[]; shell: THREE.BufferGeometry[] } {
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  const body = new THREE.CylinderGeometry(r, r * 1.08, h, 18, 6, false);
  xf(body, { p: [0, h / 2, 0] });
  paintBy(body, (p) => {
    const band = Math.floor((p.y / h) * 6);
    return [band % 2 ? COL.stoneA : COL.stoneC, COL.stoneSh];
  });
  parts.push(body); shell.push(body);
  // crenellation ring
  const ring = xf(new THREE.CylinderGeometry(r * 1.14, r * 1.1, 0.34, 18, 1), { p: [0, h + 0.1, 0] });
  parts.push(paint(ring, COL.stoneC, COL.stoneSh)); shell.push(ring);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    const m = xf(roundBox(0.34, 0.34, 0.26, 1, 0.25), { r: [0, -a, 0], p: [Math.cos(a) * r * 1.08, h + 0.42, Math.sin(a) * r * 1.08] });
    parts.push(paint(m, COL.stoneA, COL.stoneSh));
  }
  // roof (navy cone) with a snowy brim and a snow tip
  const roof = xf(new THREE.ConeGeometry(roofR, roofH, 18, 3), { p: [0, h + 0.3 + roofH / 2, 0] });
  paintBy(roof, (p) => (p.y > h + 0.3 + roofH * 0.82 ? [COL.snowHi, COL.snowSh] : [COL.roof, COL.roofSh, 0.04]));
  parts.push(roof); shell.push(roof);
  const brim = xf(new THREE.TorusGeometry(roofR * 0.98, 0.12, 5, 22), { r: [Math.PI / 2, 0, 0], p: [0, h + 0.36, 0] });
  parts.push(paint(brim, COL.snow, COL.snowSh));
  // windows (dark arches with a warm glow) facing the camera
  for (const [wy, wxk] of [[h * 0.62, 0], [h * 0.32, -0.45], [h * 0.32, 0.45]] as const) {
    const a = wxk;
    const win = new THREE.CircleGeometry(0.17, 10, 0, Math.PI);
    const winB = new THREE.PlaneGeometry(0.34, 0.26);
    xf(winB, { p: [0, -0.13, 0] });
    const w = merge([paint(win, '#FFD27A', '#E0A040', 0.9), paint(winB, '#FFD27A', '#E0A040', 0.9)]);
    xf(w, { r: [0, a, 0], p: [Math.sin(a) * (r * 1.02 + 0.01), wy, Math.cos(a) * (r * 1.02 + 0.01)] });
    parts.push(w);
  }
  return { parts, shell };
}

function flag(poleH: number, w: number, hgt: number): THREE.Group {
  const g = new THREE.Group();
  const pole = paint(xf(new THREE.CylinderGeometry(0.035, 0.045, poleH, 5, 1), { p: [0, poleH / 2, 0] }), '#5A3A1E', '#2E1A0E');
  const knob = paint(xf(new THREE.SphereGeometry(0.08, 6, 4), { p: [0, poleH + 0.04, 0] }), COL.gold, '#B07A10', 0.3);
  const pm = toonMesh(merge([pole, knob]), null, { hi: 0.8 });
  g.add(pm.group);
  const cloth = new THREE.PlaneGeometry(w, hgt, 6, 2);
  xf(cloth, { p: [w / 2 + 0.03, poleH - hgt / 2 - 0.02, 0] });
  paintBy(cloth, (p) => (Math.abs(p.y - (poleH - hgt / 2 - 0.02)) < hgt * 0.1 ? ['#FFFFFF', '#D9C9CF'] : [COL.flag, COL.flagSh]));
  flapBy(cloth, (p) => Math.min(1, Math.max(0, (p.x - 0.03) / w)));
  // lean the cloth toward the camera so it reads from above
  const cm = toonMesh(cloth, null, { flap: { freq: 7, amp: 0.09 }, side: THREE.DoubleSide, hi: 0.97, dirK: 0.05 });
  cm.group.rotation.x = -0.35;
  g.add(cm.group);
  (g.userData as { mat: ToonMaterial }).mat = cm.mat;
  return g;
}

export function buildCastle(): Castle {
  const group = new THREE.Group();
  reseed(123);
  // rampart
  const parts: THREE.BufferGeometry[] = [];
  const shell: THREE.BufferGeometry[] = [];
  const RZ = CASTLE_Z - 0.42, RH = 2.45, RT = 0.84;
  wallRun(parts, shell, -7.9, RZ, -1.05, RZ, { h: RH, t: RT, merlons: true, course: 0.62, blockL: 1.0 });
  wallRun(parts, shell, 1.05, RZ, 7.9, RZ, { h: RH, t: RT, merlons: true, course: 0.62, blockL: 1.0 });
  // door frame + lintel over the doorway
  const lintel = xf(roundBox(2.4, 0.8, RT + 0.1, 2, 0.3), { p: [0, RH - 0.25, RZ] });
  parts.push(paint(lintel, COL.stoneC, COL.stoneSh)); shell.push(lintel);
  for (const sx of [-1, 1]) {
    const jamb = xf(roundBox(0.42, RH - 0.5, RT + 0.14, 2, 0.3), { p: [sx * 1.08, (RH - 0.5) / 2, RZ] });
    parts.push(paint(jamb, COL.stoneA, COL.stoneSh)); shell.push(jamb);
  }
  for (let s = -1.1; s <= 1.15; s += 0.55) {
    const m = xf(roundBox(0.4, 0.42, RT * 0.95, 1, 0.25), { p: [s, RH + 0.36, RZ] });
    parts.push(paint(m, COL.stoneC, COL.stoneSh));
  }
  const capL = xf(roundBox(2.5, 0.24, RT + 0.26, 2, 0.45), { p: [0, RH + 0.12, RZ] });
  parts.push(paint(capL, COL.snow, COL.snowSh));
  // red banners hanging on the rampart face (the horde's walls)
  for (const bx of [-4.6, -2.3, 2.3, 4.6]) {
    const b = new THREE.PlaneGeometry(0.7, 1.35, 1, 3);
    paintBy(b, (p) => (p.y < -0.45 ? ['#B91C1C', '#7F1010'] : Math.abs(p.x) < 0.12 && p.y > -0.2 && p.y < 0.35 ? ['#FFE0A0', '#C9A46A'] : [COL.flag, COL.flagSh]));
    // swallowtail
    const pos = b.getAttribute('position');
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < -0.6 && Math.abs(pos.getX(i)) < 0.05) pos.setY(i, pos.getY(i) + 0.28);
    xf(b, { p: [bx, RH - 0.85, RZ + RT / 2 + 0.03] });
    parts.push(b);
    const rod = xf(new THREE.CylinderGeometry(0.04, 0.04, 0.86, 5), { r: [0, 0, Math.PI / 2], p: [bx, RH - 0.14, RZ + RT / 2 + 0.05] });
    parts.push(paint(rod, COL.gold, '#B07A10', 0.2));
  }
  const rampart = toonMesh(merge(parts), hull(shell), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.8 });
  group.add(rampart.group);

  // doorway: dark interior + an open wooden door (can crumble)
  const door = new THREE.Group();
  const dark = new THREE.Mesh(new THREE.PlaneGeometry(1.75, RH - 0.65), new THREE.MeshBasicMaterial({ color: '#1A1030' }));
  dark.position.set(0, (RH - 0.65) / 2, RZ + RT / 2 + 0.02);
  door.add(dark);
  const portc: THREE.BufferGeometry[] = [];
  for (let k = -3; k <= 3; k++) portc.push(paint(xf(new THREE.BoxGeometry(0.07, 0.55, 0.07), { p: [k * 0.24, RH - 0.93, RZ + RT / 2 + 0.06] }), '#3A2A1A', '#1A1008'));
  portc.push(paint(xf(new THREE.BoxGeometry(1.7, 0.08, 0.08), { p: [0, RH - 0.7, RZ + RT / 2 + 0.07] }), '#3A2A1A', '#1A1008'));
  const pcm = toonMesh(merge(portc), null, { hi: 0.9 });
  door.add(pcm.group);
  group.add(door);

  // towers
  const towers: THREE.Group[] = [];
  const flags: THREE.Group[] = [];
  const flagMats: ToonMaterial[] = [];
  const defs: [number, number, number, number, number, number][] = [
    // x, z, radius, body h, roof h, roof r
    [-6.35, CASTLE_Z - 0.75, 1.02, 3.35, 1.85, 1.3],
    [0, CASTLE_Z - 1.3, 1.3, 4.0, CASTLE_TOP_ROOF(4.0), 1.62],
    [6.35, CASTLE_Z - 0.75, 1.02, 3.35, 1.85, 1.3],
  ];
  for (const [tx, tz, r, h, rh, rr2] of defs) {
    const t = tower(r, h, rh, rr2);
    const tm = toonMesh(merge(t.parts), hull(t.shell), { outlineColor: COL.navy, outlineWidth: 0.05, hi: 0.92 });
    const tg = new THREE.Group();
    tg.add(tm.group);
    tg.position.set(tx, 0, tz);
    const f = flag(tx === 0 ? 0.62 : 0.95, tx === 0 ? 0.62 : 0.72, tx === 0 ? 0.38 : 0.46);
    f.position.set(0, h + 0.3 + rh - 0.12, 0);
    tg.add(f);
    flags.push(f);
    flagMats.push((f.userData as { mat: ToonMaterial }).mat);
    group.add(tg);
    towers.push(tg);
  }
  // two small wall flags on the rampart ends
  for (const sx of [-1, 1]) {
    const f = flag(1.0, 0.6, 0.38);
    f.position.set(sx * 3.4, RH + 0.3, RZ);
    group.add(f);
    flags.push(f);
    flagMats.push((f.userData as { mat: ToonMaterial }).mat);
  }
  return { group, towers, flags, flagMats, door };
}

/** centre roof height so the roof tip lands at CASTLE_TOP (6.5) */
function CASTLE_TOP_ROOF(bodyH: number): number { return 6.5 - (bodyH + 0.3); }
