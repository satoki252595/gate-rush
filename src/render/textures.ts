// Procedural canvas textures (no downloaded art): gate numeral plates, cannon faces, the painted backdrop,
// wall cracks. All are drawn once and cached.
import * as THREE from 'three';
import { PAL, type StageLook } from './palette';
import { keep } from './dispose';

export const FONT = '"Arial Rounded MT Bold","Hiragino Maru Gothic ProN",sans-serif';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  if (!x) throw new Error('2d canvas unavailable');
  return [c, x];
}

function rr(x: CanvasRenderingContext2D, l: number, t: number, w: number, h: number, r: number) {
  x.beginPath();
  x.moveTo(l + r, t);
  x.arcTo(l + w, t, l + w, t + h, r);
  x.arcTo(l + w, t + h, l, t + h, r);
  x.arcTo(l, t + h, l, t, r);
  x.arcTo(l, t, l + w, t, r);
  x.closePath();
}

function tex(c: HTMLCanvasElement, mip = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = mip;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------------------------------------------
// Gate plates. One atlas of 320x128 cells (plate aspect 2.0 x 0.8 = 2.5 : 1).
export type PlateStyle = 'plain' | 'hot' | 'gold' | 'div';
export interface UVRect { u0: number; v0: number; u1: number; v1: number }

export class PlateAtlas {
  static readonly CW = 320;
  static readonly CH = 128;
  static readonly COLS = 4;
  static readonly ROWS = 8;
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cells = new Map<string, UVRect>();
  private next = 0;

  constructor() {
    const [c, x] = canvas(PlateAtlas.CW * PlateAtlas.COLS, PlateAtlas.CH * PlateAtlas.ROWS);
    this.ctx = x;
    this.texture = keep(tex(c));
  }

  get(label: string, style: PlateStyle): UVRect {
    const key = style + ':' + label;
    const hit = this.cells.get(key);
    if (hit) return hit;
    const i = this.next++ % (PlateAtlas.COLS * PlateAtlas.ROWS);
    const cx = (i % PlateAtlas.COLS) * PlateAtlas.CW;
    const cy = Math.floor(i / PlateAtlas.COLS) * PlateAtlas.CH;
    this.draw(cx, cy, label, style);
    const W = PlateAtlas.CW * PlateAtlas.COLS, H = PlateAtlas.CH * PlateAtlas.ROWS;
    const pad = 2;
    const r: UVRect = { u0: (cx + pad) / W, u1: (cx + PlateAtlas.CW - pad) / W, v1: 1 - (cy + pad) / H, v0: 1 - (cy + PlateAtlas.CH - pad) / H };
    this.cells.set(key, r);
    this.texture.needsUpdate = true;
    return r;
  }

  private draw(cx: number, cy: number, label: string, style: PlateStyle) {
    const x = this.ctx;
    const W = PlateAtlas.CW, H = PlateAtlas.CH;
    x.save();
    x.translate(cx, cy);
    x.clearRect(0, 0, W, H);
    const m = 6;
    // plate body
    const fill =
      style === 'gold' ? (() => { const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#FFE58A'); g.addColorStop(1, '#F5B21F'); return g; })()
        : style === 'div' ? PAL.trap
          : PAL.navy;
    rr(x, m, m, W - 2 * m, H - 2 * m, 34);
    x.fillStyle = fill;
    x.fill();
    // rim
    x.lineWidth = 7;
    x.strokeStyle = style === 'gold' ? '#FFF6CF' : style === 'hot' ? '#C8F59A' : style === 'div' ? PAL.trapGlow : '#4C6CB8';
    rr(x, m + 4, m + 4, W - 2 * m - 8, H - 2 * m - 8, 30);
    x.stroke();
    // top gloss
    x.globalAlpha = style === 'gold' ? 0.35 : 0.12;
    x.fillStyle = '#FFFFFF';
    rr(x, m + 12, m + 10, W - 2 * m - 24, (H - 2 * m) * 0.34, 18);
    x.fill();
    x.globalAlpha = 1;
    // numeral: cap height ~ 0.69 of the plate (0.55 u of 0.8 u)
    let size = 112;
    x.font = `bold ${size}px ${FONT}`;
    const maxW = W - 44;
    let w = x.measureText(label).width;
    if (w > maxW) { size = Math.floor((size * maxW) / w); x.font = `bold ${size}px ${FONT}`; w = x.measureText(label).width; }
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const ty = H / 2 + size * 0.04;
    if (style === 'gold') {
      x.lineJoin = 'round';
      x.lineWidth = 16;
      x.strokeStyle = '#8A4B00';
      x.strokeText(label, W / 2, ty);
      x.fillStyle = '#FFFFFF';
    } else if (style === 'hot') {
      const g = x.createLinearGradient(0, H * 0.2, 0, H * 0.8);
      g.addColorStop(0, PAL.hot0);
      g.addColorStop(1, PAL.hot1);
      x.fillStyle = g;
    } else if (style === 'div') {
      x.fillStyle = '#E2C8FF';
    } else {
      x.fillStyle = '#FFFFFF';
    }
    x.fillText(label, W / 2, ty);
    x.restore();
  }
}

// ---------------------------------------------------------------------------------------------------
// Cannon face atlas: 4 x 2 cells of 256 px. Order matches FACE_INDEX.
export const FACE_INDEX = { normal: 0, blink: 1, fire: 2, worried: 3, hurt: 4, cheer: 5, sad: 6, wince: 7 } as const;
export type FaceName = keyof typeof FACE_INDEX;

export function makeFaceAtlas(): THREE.CanvasTexture {
  const S = 256;
  const [c, x] = canvas(S * 4, S * 2);
  const navy = PAL.navy;
  // layout (px in a 256 cell; cell centre = face centre, 1 px ~ 0.0054 u on the snow ball)
  const EY = 108, EX = 52, RX = 25, RY = 33, MY = 170, CY = 150, CX = 86, NY = 142;
  const eyeOval = (ex: number, ey: number, rx: number, ry: number) => {
    x.fillStyle = navy;
    x.beginPath(); x.ellipse(ex, ey, rx, ry, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#FFFFFF';
    x.beginPath(); x.ellipse(ex - rx * 0.28, ey - ry * 0.36, rx * 0.44, ry * 0.32, -0.3, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(ex + rx * 0.34, ey + ry * 0.42, rx * 0.18, 0, Math.PI * 2); x.fill();
  };
  const stroke = (w: number) => { x.strokeStyle = navy; x.lineWidth = w; x.lineCap = 'round'; x.lineJoin = 'round'; };
  const cheeks = (a = 0.8) => {
    x.globalAlpha = a; x.fillStyle = PAL.cheek;
    for (const s of [-1, 1]) { x.beginPath(); x.ellipse(128 + s * CX, CY, 25, 15, 0, 0, Math.PI * 2); x.fill(); }
    x.globalAlpha = 1;
  };
  const nose = () => {
    x.fillStyle = '#FF9A3C';
    x.beginPath(); x.ellipse(128, NY, 12, 9, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#FFD0A0'; x.beginPath(); x.arc(124, NY - 3, 3.5, 0, Math.PI * 2); x.fill();
  };
  const smile = (w = 22, lw = 9) => { stroke(lw); x.beginPath(); x.arc(128, MY - 12, w, 0.2 * Math.PI, 0.8 * Math.PI); x.stroke(); };
  const cells: (() => void)[] = [
    // 0 normal
    () => { cheeks(); for (const s of [-1, 1]) eyeOval(128 + s * EX, EY, RX, RY); nose(); smile(); },
    // 1 blink
    () => { cheeks(); stroke(10); for (const s of [-1, 1]) { x.beginPath(); x.arc(128 + s * EX, EY - 4, 22, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke(); } nose(); smile(); },
    // 2 fire: determined eyes + brows, mouth wide open
    () => {
      cheeks(0.95);
      for (const s of [-1, 1]) eyeOval(128 + s * EX, EY + 4, RX, RY - 5);
      stroke(11); for (const s of [-1, 1]) { x.beginPath(); x.moveTo(128 + s * 84, 62); x.lineTo(128 + s * 30, 74); x.stroke(); }
      x.fillStyle = navy; x.beginPath(); x.ellipse(128, MY + 2, 27, 25, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#FF6F7E'; x.beginPath(); x.ellipse(128, MY + 12, 17, 10, 0, 0, Math.PI * 2); x.fill();
      nose();
    },
    // 3 worried
    () => {
      cheeks(0.5);
      for (const s of [-1, 1]) eyeOval(128 + s * EX, EY + 4, RX - 4, RY - 4);
      stroke(10); for (const s of [-1, 1]) { x.beginPath(); x.moveTo(128 + s * 28, 64); x.lineTo(128 + s * 80, 76); x.stroke(); }
      nose();
      stroke(8); x.beginPath(); x.moveTo(100, MY); x.quadraticCurveTo(114, MY - 12, 128, MY); x.quadraticCurveTo(142, MY + 12, 156, MY); x.stroke();
      x.fillStyle = '#8FD0FF'; x.beginPath(); x.moveTo(218, 70); x.quadraticCurveTo(236, 102, 218, 110); x.quadraticCurveTo(200, 102, 218, 70); x.fill();
    },
    // 4 hurt: > <
    () => {
      cheeks(0.95); stroke(12);
      x.beginPath(); x.moveTo(56, EY - 22); x.lineTo(94, EY); x.lineTo(56, EY + 22); x.stroke();
      x.beginPath(); x.moveTo(200, EY - 22); x.lineTo(162, EY); x.lineTo(200, EY + 22); x.stroke();
      nose();
      x.fillStyle = navy; x.beginPath(); x.ellipse(128, MY, 20, 13, 0, 0, Math.PI * 2); x.fill();
    },
    // 5 cheer: ^ ^ and a big open smile
    () => {
      cheeks(1); stroke(12);
      for (const s of [-1, 1]) { x.beginPath(); x.arc(128 + s * EX, EY + 12, 22, 1.1 * Math.PI, 1.9 * Math.PI); x.stroke(); }
      x.fillStyle = navy; x.beginPath(); x.moveTo(94, MY - 18); x.quadraticCurveTo(128, MY + 46, 162, MY - 18); x.closePath(); x.fill();
      x.fillStyle = '#FF6F7E'; x.beginPath(); x.ellipse(128, MY + 8, 15, 9, 0, 0, Math.PI * 2); x.fill();
      nose();
    },
    // 6 sad
    () => {
      cheeks(0.4);
      for (const s of [-1, 1]) eyeOval(128 + s * EX, EY + 8, RX - 5, RY - 8);
      stroke(10); for (const s of [-1, 1]) { x.beginPath(); x.moveTo(128 + s * 26, 70); x.lineTo(128 + s * 76, 84); x.stroke(); }
      nose();
      stroke(9); x.beginPath(); x.arc(128, MY + 24, 22, 1.2 * Math.PI, 1.8 * Math.PI); x.stroke();
      x.fillStyle = '#8FD0FF'; x.beginPath(); x.ellipse(66, 148, 7, 12, 0, 0, Math.PI * 2); x.fill();
    },
    // 7 wince (spare: squint during recoil)
    () => {
      cheeks(0.95); stroke(12);
      for (const s of [-1, 1]) { x.beginPath(); x.moveTo(128 + s * 78, EY - 2); x.lineTo(128 + s * 30, EY + 6); x.stroke(); }
      nose();
      x.fillStyle = navy; x.beginPath(); x.ellipse(128, MY, 22, 20, 0, 0, Math.PI * 2); x.fill();
    },
  ];
  cells.forEach((fn, i) => {
    const ox = (i % 4) * S, oy = Math.floor(i / 4) * S;
    x.save(); x.translate(ox, oy); fn(); x.restore();
  });
  return tex(c);
}

// ---------------------------------------------------------------------------------------------------
// Painted backdrop card (hills, sheep-like snow lumps, cotton clouds). Transparent sky.
function meadowBackdrop(look: StageLook, W = 2048, H = 640): THREE.CanvasTexture {
  const [c, x] = canvas(W, H);
  x.clearRect(0, 0, W, H);
  let seed = 7 + look.id * 13;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  // clouds first (behind hills)
  const cloud = (cx: number, cy: number, s: number) => {
    const puffs: [number, number, number][] = [[-1.1, 0.25, 0.55], [-0.45, -0.15, 0.75], [0.35, -0.25, 0.85], [1.05, 0.15, 0.6], [0.1, 0.3, 0.7]];
    x.fillStyle = '#D6EBFA';
    for (const [dx, dy, r] of puffs) { x.beginPath(); x.arc(cx + dx * s, cy + dy * s + s * 0.12, r * s, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = '#FFFFFF';
    for (const [dx, dy, r] of puffs) { x.beginPath(); x.arc(cx + dx * s, cy + dy * s, r * s, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = 'rgba(214,235,250,0.9)';
    x.fillRect(cx - 1.6 * s, cy + 0.5 * s, 3.2 * s, 0.3 * s);
  };
  for (let i = 0; i < 9; i++) cloud(80 + i * 240 + rnd() * 80, H * (0.18 + rnd() * 0.32), 34 + rnd() * 26);

  // hill layer helper
  const hills = (baseY: number, amp: number, n: number, fillTop: string, fillBot: string, snowCap: boolean) => {
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const px = (i / n) * W;
      pts.push([px, baseY - amp * (0.55 + 0.45 * Math.sin(i * 1.7 + rnd() * 1.5))]);
    }
    x.beginPath();
    x.moveTo(0, H);
    x.lineTo(0, pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      x.quadraticCurveTo(ax + (bx - ax) * 0.5, Math.min(ay, by) - amp * 0.55, bx, by);
    }
    x.lineTo(W, H);
    x.closePath();
    const g = x.createLinearGradient(0, baseY - amp * 1.4, 0, H);
    g.addColorStop(0, fillTop);
    g.addColorStop(1, fillBot);
    x.fillStyle = g;
    x.fill();
    if (snowCap) {
      x.save();
      x.clip();
      x.fillStyle = 'rgba(255,255,255,0.9)';
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i];
        x.beginPath(); x.ellipse(ax + 40, ay - amp * 0.12, 70, 20, 0, 0, Math.PI * 2); x.fill();
      }
      x.restore();
    }
    // outline along the crest
    x.lineWidth = 5;
    x.strokeStyle = 'rgba(20,35,75,0.35)';
    x.beginPath();
    x.moveTo(0, pts[0][1]);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      x.quadraticCurveTo(ax + (bx - ax) * 0.5, Math.min(ay, by) - amp * 0.55, bx, by);
    }
    x.stroke();
    return pts;
  };
  hills(H * 0.66, 70, 7, look.hillFar, '#DDF1CF', true);
  const near = hills(H * 0.84, 60, 9, look.hillNear, '#B8E39A', false);

  // sheep-like snow lumps on the near hills
  const sheep = (sx: number, sy: number, s: number) => {
    x.fillStyle = PAL.navy;
    for (const dx of [-0.45, -0.15, 0.2, 0.5]) x.fillRect(sx + dx * s, sy + 0.25 * s, 0.13 * s, 0.4 * s);
    x.fillStyle = '#C9DAF0';
    for (const [dx, dy, r] of [[-0.5, 0.1, 0.42], [0, 0.15, 0.48], [0.5, 0.1, 0.42]] as const) { x.beginPath(); x.arc(sx + dx * s, sy + dy * s + 0.06 * s, r * s, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = '#FFFFFF';
    for (const [dx, dy, r] of [[-0.5, 0, 0.42], [0, -0.15, 0.5], [0.5, 0, 0.42], [-0.2, 0.15, 0.4], [0.25, 0.15, 0.4]] as const) { x.beginPath(); x.arc(sx + dx * s, sy + dy * s, r * s, 0, Math.PI * 2); x.fill(); }
    x.fillStyle = PAL.navy;
    x.beginPath(); x.ellipse(sx + 0.85 * s, sy + 0.05 * s, 0.24 * s, 0.2 * s, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#FFFFFF';
    x.beginPath(); x.arc(sx + 0.92 * s, sy + 0.0 * s, 0.05 * s, 0, Math.PI * 2); x.fill();
  };
  for (const i of [1, 3, 6, 8]) {
    const [px, py] = near[Math.min(i, near.length - 1)];
    sheep(px + 60, py + 26, 26);
  }
  // round bushes
  for (let i = 0; i < 14; i++) {
    const bx = rnd() * W, by = H * (0.86 + rnd() * 0.08);
    x.fillStyle = '#5FB04A';
    x.beginPath(); x.arc(bx, by, 16 + rnd() * 10, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#7CCB5C';
    x.beginPath(); x.arc(bx - 4, by - 5, 10 + rnd() * 6, 0, Math.PI * 2); x.fill();
  }
  const t = tex(c);
  return t;
}

/** Vertical sky gradient used as scene.background (stars on the dark stages). */
export function makeSky(top: string, bottom: string, stars = 0): THREE.CanvasTexture {
  const W = stars ? 256 : 4;
  const [c, x] = canvas(W, 256);
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  x.fillStyle = g;
  x.fillRect(0, 0, W, 256);
  let sd = 3;
  const rnd = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
  for (let i = 0; i < stars; i++) {
    const sx = rnd() * W, sy = rnd() * 200, r = rnd() < 0.15 ? 1.4 : 0.7;
    x.globalAlpha = 0.5 + rnd() * 0.5;
    x.fillStyle = rnd() < 0.2 ? '#FFF1B0' : '#FFFFFF';
    x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
  }
  x.globalAlpha = 1;
  return tex(c, false);
}

/** Per-stage painted backdrop card (S1 meadow, S2 pines + lanterns, S3 crystal cave, S4 night peaks, S5 fortress). */
export function makeBackdrop(look: StageLook): THREE.CanvasTexture {
  if (look.id === 1) return meadowBackdrop(look);
  const W = 2048, H = 640;
  const [c, x] = canvas(W, H);
  let sd = 5 + look.id * 31;
  const rnd = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
  const ridge = (baseY: number, amp: number, n: number, fill: string, jag: number) => {
    x.beginPath(); x.moveTo(0, H);
    for (let i = 0; i <= n; i++) {
      const px = (i / n) * W;
      const py = baseY - amp * (0.4 + 0.6 * rnd()) - (i % 2 ? jag : 0);
      x.lineTo(px, py);
    }
    x.lineTo(W, H); x.closePath();
    x.fillStyle = fill; x.fill();
    x.lineWidth = 5; x.strokeStyle = 'rgba(20,35,75,0.35)'; x.stroke();
  };
  const tree = (tx: number, ty: number, h: number, col: string, snow: boolean) => {
    for (let k = 0; k < 3; k++) {
      const w = h * (0.5 - k * 0.12), top = ty - h * (0.35 + k * 0.28);
      x.beginPath(); x.moveTo(tx - w, ty - h * k * 0.28); x.lineTo(tx, top - h * 0.25); x.lineTo(tx + w, ty - h * k * 0.28); x.closePath();
      x.fillStyle = col; x.fill();
      if (snow) { x.beginPath(); x.moveTo(tx - w * 0.35, top - h * 0.05); x.lineTo(tx, top - h * 0.25); x.lineTo(tx + w * 0.35, top - h * 0.05); x.closePath(); x.fillStyle = 'rgba(255,255,255,0.85)'; x.fill(); }
    }
  };
  if (look.id === 2) {
    // dusk: warm clouds, layered pine silhouettes, lantern dots
    for (let i = 0; i < 7; i++) { x.fillStyle = 'rgba(255,215,168,0.8)'; x.beginPath(); x.ellipse(rnd() * W, H * (0.15 + rnd() * 0.25), 90 + rnd() * 60, 22, 0, 0, Math.PI * 2); x.fill(); }
    ridge(H * 0.62, 50, 10, '#7A5A6A', 0);
    for (let i = 0; i < 46; i++) tree(rnd() * W, H * (0.66 + rnd() * 0.06), 70 + rnd() * 50, '#4A4A5E', false);
    for (let i = 0; i < 40; i++) tree(rnd() * W, H * (0.86 + rnd() * 0.08), 90 + rnd() * 60, '#22463A', true);
    for (let i = 0; i < 22; i++) {
      const lx = rnd() * W, ly = H * (0.7 + rnd() * 0.18);
      const g = x.createRadialGradient(lx, ly, 0, lx, ly, 18); g.addColorStop(0, 'rgba(255,200,110,1)'); g.addColorStop(1, 'rgba(255,140,40,0)');
      x.fillStyle = g; x.beginPath(); x.arc(lx, ly, 18, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#FFE3A0'; x.beginPath(); x.arc(lx, ly, 4, 0, Math.PI * 2); x.fill();
    }
  } else if (look.id === 3) {
    // ice cave: dark rock wall with glowing teal crystal columns
    ridge(H * 0.55, 60, 14, '#12384E', 18);
    for (let i = 0; i < 26; i++) {
      const cx = rnd() * W, cw = 22 + rnd() * 30, ch = 90 + rnd() * 170, base = H * (0.92 + rnd() * 0.06);
      const g = x.createLinearGradient(0, base - ch, 0, base);
      g.addColorStop(0, '#DFFFFA'); g.addColorStop(0.25, '#3EE6D8'); g.addColorStop(1, '#16606E');
      x.save(); x.translate(cx, base); x.rotate((rnd() - 0.5) * 0.5);
      x.beginPath(); x.moveTo(-cw / 2, 0); x.lineTo(-cw / 2, -ch * 0.82); x.lineTo(0, -ch); x.lineTo(cw / 2, -ch * 0.82); x.lineTo(cw / 2, 0); x.closePath();
      x.fillStyle = g; x.fill(); x.lineWidth = 4; x.strokeStyle = 'rgba(10,30,50,0.6)'; x.stroke();
      x.fillStyle = 'rgba(255,255,255,0.55)'; x.fillRect(-cw * 0.3, -ch * 0.78, cw * 0.16, ch * 0.6);
      x.restore();
      const gl = x.createRadialGradient(cx, base - ch, 0, cx, base - ch, 40); gl.addColorStop(0, 'rgba(62,230,216,0.55)'); gl.addColorStop(1, 'rgba(62,230,216,0)');
      x.fillStyle = gl; x.beginPath(); x.arc(cx, base - ch, 40, 0, Math.PI * 2); x.fill();
    }
    ridge(H * 0.96, 30, 20, '#1B4E62', 10);
  } else if (look.id === 4) {
    // night: painted aurora curtains, layered snowy peaks, small dark pines
    for (const [y0, hh, c0, c1, al] of [[0.1, 0.34, '92,255,176', '46,124,255', 0.55], [0.22, 0.3, '122,140,255', '92,255,176', 0.42]] as const) {
      const g = x.createLinearGradient(0, H * y0, 0, H * (y0 + hh));
      g.addColorStop(0, `rgba(${c0},0)`); g.addColorStop(0.45, `rgba(${c0},${al})`); g.addColorStop(1, `rgba(${c1},0)`);
      x.fillStyle = g; x.beginPath(); x.moveTo(0, H * (y0 + hh));
      for (let i = 0; i <= 64; i++) x.lineTo((i / 64) * W, H * (y0 + 0.07 * Math.sin(i * 0.37 + y0 * 20) + 0.04 * Math.sin(i * 0.9)));
      x.lineTo(W, H * (y0 + hh)); x.closePath(); x.fill();
    }
    const peak = (cx: number, base: number, w: number, h: number, col: string, cap: boolean) => {
      x.beginPath(); x.moveTo(cx - w, base); x.lineTo(cx, base - h); x.lineTo(cx + w, base); x.closePath();
      x.fillStyle = col; x.fill(); x.lineWidth = 5; x.strokeStyle = 'rgba(10,16,51,0.5)'; x.stroke();
      if (cap) {
        const k = 0.34;
        x.beginPath(); x.moveTo(cx - w * k, base - h * (1 - k)); x.lineTo(cx - w * k * 0.4, base - h * (1 - k) + 22); x.lineTo(cx, base - h * (1 - k) + 6);
        x.lineTo(cx + w * k * 0.5, base - h * (1 - k) + 26); x.lineTo(cx + w * k, base - h * (1 - k)); x.lineTo(cx, base - h); x.closePath();
        x.fillStyle = '#EAF1FF'; x.fill();
      }
    };
    for (let i = 0; i < 9; i++) peak(((i + 0.3 + rnd() * 0.4) / 9) * W, H * 0.8, 150 + rnd() * 90, 210 + rnd() * 120, '#3A5199', true);
    for (let i = 0; i < 13; i++) peak(((i + 0.2 + rnd() * 0.6) / 13) * W, H * 0.97, 110 + rnd() * 60, 100 + rnd() * 70, '#1C2A5C', i % 3 === 0);
    for (let i = 0; i < 50; i++) tree(rnd() * W, H * (0.93 + rnd() * 0.06), 60 + rnd() * 40, '#14203F', true);
  } else {
    // red fortress: lava glow behind a jagged dark wall with towers and glowing cracks
    const g = x.createLinearGradient(0, H * 0.3, 0, H);
    g.addColorStop(0, 'rgba(255,90,31,0)'); g.addColorStop(0.6, 'rgba(255,120,40,0.65)'); g.addColorStop(1, 'rgba(255,190,80,0.9)');
    x.fillStyle = g; x.fillRect(0, H * 0.3, W, H * 0.7);
    for (let i = 0; i < 8; i++) { x.fillStyle = 'rgba(40,10,10,0.55)'; x.beginPath(); x.ellipse(rnd() * W, H * (0.1 + rnd() * 0.25), 120, 40, 0, 0, Math.PI * 2); x.fill(); }
    // wall with merlons and spiked towers
    x.fillStyle = '#7C2218';
    x.fillRect(0, H * 0.62, W, H);
    x.fillStyle = 'rgba(40,8,6,0.35)';
    for (let r = 0; r < 6; r++) { const yy = H * 0.66 + r * 34; x.fillRect(0, yy, W, 4); for (let k = 0; k < 24; k++) x.fillRect(((k + (r % 2) * 0.5) / 24) * W, yy, 4, 34); }
    x.fillStyle = '#7C2218';
    for (let i = 0; i < 40; i++) x.fillRect(i * 52, H * 0.56, 34, H * 0.08);
    for (let i = 0; i < 7; i++) {
      const tx = 80 + i * 300 + rnd() * 60, tw = 110, th = 150 + rnd() * 60;
      x.fillRect(tx - tw / 2, H * 0.62 - th, tw, th);
      x.beginPath(); x.moveTo(tx - tw / 2 - 10, H * 0.62 - th); x.lineTo(tx, H * 0.62 - th - 90); x.lineTo(tx + tw / 2 + 10, H * 0.62 - th); x.closePath(); x.fill();
      x.fillStyle = '#FFB030'; x.fillRect(tx - 12, H * 0.62 - th + 40, 24, 34); x.fillStyle = '#7C2218';
    }
    x.strokeStyle = '#FF6A1F'; x.lineWidth = 5;
    for (let i = 0; i < 30; i++) { const cx = rnd() * W, cy = H * (0.66 + rnd() * 0.3); x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + (rnd() - 0.5) * 60, cy + 20 + rnd() * 30); x.stroke(); }
    x.lineWidth = 6; x.strokeStyle = 'rgba(20,5,5,0.6)'; x.strokeRect(-10, H * 0.62, W + 20, H);
  }
  return tex(c);
}

// ---------------------------------------------------------------------------------------------------
// Wall cracks: 3 cells (66 %, 33 %, 15 % with gold glow) of 256 x 128.
export function makeCrackAtlas(): THREE.CanvasTexture {
  const [c, x] = canvas(256, 384);
  let seed = 99;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const crack = (oy: number, n: number, colr: string, w: number) => {
    x.strokeStyle = colr; x.lineWidth = w; x.lineCap = 'round'; x.lineJoin = 'round';
    for (let k = 0; k < n; k++) {
      let px = 40 + rnd() * 176, py = oy + 10 + rnd() * 30;
      x.beginPath(); x.moveTo(px, py);
      for (let s = 0; s < 5; s++) { px += (rnd() - 0.5) * 50; py += 12 + rnd() * 14; x.lineTo(px, py); }
      x.stroke();
    }
  };
  crack(0, 2, '#5A78B0', 7);
  crack(128, 2, '#5A78B0', 7); seed = 99; crack(128, 4, '#5A78B0', 8);
  // gold glow cell
  x.shadowColor = '#FFC93C'; x.shadowBlur = 18;
  seed = 99; crack(256, 5, '#FFD84A', 10);
  x.shadowBlur = 0;
  return tex(c);
}

// ---------------------------------------------------------------------------------------------------
// Fort pennant (blue, white stripe, snowflake mark, navy outline baked in) and bunting strip.
export function makePennantTexture(): THREE.CanvasTexture {
  const [c, x] = canvas(256, 160);
  x.lineJoin = 'round';
  const tri = () => { x.beginPath(); x.moveTo(10, 10); x.lineTo(246, 80); x.lineTo(10, 150); x.closePath(); };
  tri();
  const g = x.createLinearGradient(0, 10, 0, 150);
  g.addColorStop(0, '#5FA2FF'); g.addColorStop(0.55, PAL.blue); g.addColorStop(1, '#2366D8');
  x.fillStyle = g; x.fill();
  x.save(); tri(); x.clip();
  x.fillStyle = '#FFFFFF'; x.fillRect(34, 0, 22, 160);
  x.restore();
  // snowflake mark
  x.strokeStyle = '#FFFFFF'; x.lineWidth = 7; x.lineCap = 'round';
  const cx = 110, cy = 80, r = 24;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    x.beginPath(); x.moveTo(cx - Math.cos(a) * r, cy - Math.sin(a) * r); x.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); x.stroke();
  }
  tri();
  x.lineWidth = 9; x.strokeStyle = PAL.navy; x.stroke();
  return tex(c);
}

export function makeBuntingTexture(): THREE.CanvasTexture {
  const [c, x] = canvas(512, 96);
  const cols = [PAL.blue, '#FFFFFF', PAL.gold, '#FFFFFF'];
  const n = 8, w = 512 / n;
  const sag = (u: number) => 10 + 12 * Math.sin(Math.PI * u);
  x.lineJoin = 'round';
  for (let i = 0; i < n; i++) {
    const u0 = i / n + 0.012, u1 = (i + 1) / n - 0.012, um = (u0 + u1) / 2;
    x.beginPath();
    x.moveTo(u0 * 512, sag(u0));
    x.lineTo(u1 * 512, sag(u1));
    x.lineTo(um * 512, sag(um) + 62);
    x.closePath();
    x.fillStyle = cols[i % cols.length]; x.fill();
    x.lineWidth = 5; x.strokeStyle = PAL.navy; x.stroke();
  }
  x.beginPath();
  for (let k = 0; k <= 32; k++) { const u = k / 32; if (k) x.lineTo(u * 512, sag(u)); else x.moveTo(0, sag(0)); }
  x.lineWidth = 4; x.strokeStyle = PAL.navy; x.stroke();
  void w;
  const t = tex(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
