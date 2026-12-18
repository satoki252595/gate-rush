// P2e A1 / P2f A2: canvas textures that can paint themselves again. WebKit can drop the content of 2D canvases (seen on
// device: the audio device failing to start on the tap that builds a stage left every canvas drawn around that moment
// empty, sometimes seconds later; a GPU-process restart or memory pressure can do the same) - the world then shows a
// black sky, floor and corridors. Every canvas texture game3 uses is registered here with its paint function and a
// probe pixel INSIDE ITS INK (found once, on a coarse grid, when it is registered); the game looks at those pixels at
// fixed times after the moments that can drop them (never per frame) and repaints + re-uploads only what is lost.
import * as THREE from 'three';
import { makeCrackAtlas } from '../../render/textures';

interface Painted {
  c: HTMLCanvasElement; paint: () => void; tex: THREE.Texture; name: string;
  /** a pixel that is opaque once painted (null: none found - not probed) */
  probe: [number, number] | null;
  /** repaints in the current round (a round starts at each new schedule of looks) */
  repaints: number;
}
const live = new Set<Painted>();

function ctx(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
  try { return c.getContext('2d'); } catch { return null; }
}
function alphaAt(c: HTMLCanvasElement, x: number, y: number): number {
  const x2 = ctx(c);
  if (!x2) return -1;
  try { return x2.getImageData(x, y, 1, 1).data[3]; } catch { return -1; }
}
/** an opaque pixel of the painted canvas: the centre if it is, else the first on a 24 x 24 grid (once per canvas) */
function findProbe(c: HTMLCanvasElement): [number, number] | null {
  const cx = c.width >> 1, cy = c.height >> 1;
  if (alphaAt(c, cx, cy) >= 200) return [cx, cy];
  for (let j = 1; j < 24; j++) for (let i = 1; i < 24; i++) {
    const x = Math.floor((i * c.width) / 24), y = Math.floor((j * c.height) / 24);
    if (alphaAt(c, x, y) >= 200) return [x, y];
  }
  return null;
}
function add(name: string, c: HTMLCanvasElement, paint: () => void, tex: THREE.Texture): void {
  const e: Painted = { c, paint, tex, name, probe: findProbe(c), repaints: 0 };
  live.add(e);
  tex.addEventListener('dispose', () => live.delete(e));
}

/** make a canvas texture from `paint` (which draws the whole canvas `c`) */
export function paintedTexture(name: string, c: HTMLCanvasElement, paint: () => void): THREE.CanvasTexture {
  paint();
  const tex = new THREE.CanvasTexture(c);
  add(name, c, paint, tex);
  return tex;
}
/** register a canvas texture made elsewhere (the shared crack atlas): `repaint` redraws its canvas */
export function adoptTexture(name: string, tex: THREE.CanvasTexture, repaint: () => void): THREE.CanvasTexture {
  add(name, tex.image as HTMLCanvasElement, repaint, tex);
  return tex;
}

/** the names of the canvases whose probe pixel is empty (their content was dropped); one pixel read each */
export function lostCanvases(): string[] {
  const out: string[] = [];
  for (const e of live) if (e.probe && alphaAt(e.c, e.probe[0], e.probe[1]) === 0) out.push(e.name);
  return out;
}

/** a new round of looks: every canvas may be repainted again */
export function newHealRound(): void { for (const e of live) e.repaints = 0; }

/** repaint the LOST canvases (all when `all`) and re-upload them; a canvas repainted twice this round and still lost
 *  is left alone until the next round (a repaint that does not help is not repeated). Returns what was repainted. */
export function repaintLost(all = false): string[] {
  const done: string[] = [];
  for (const e of live) {
    const lost = all || (e.probe && alphaAt(e.c, e.probe[0], e.probe[1]) === 0);
    if (!lost || (!all && e.repaints >= 2)) continue;
    try {
      const x = ctx(e.c);
      if (x) { x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.clearRect(0, 0, e.c.width, e.c.height); }
      e.paint();
      e.tex.needsUpdate = true;
      e.repaints++;
      done.push(e.name);
    } catch { /* a canvas that cannot paint now is tried again at the next look */ }
  }
  return done;
}

/** debug: empty every live canvas and upload the empty texture (what WebKit's drop does) */
export function blankCanvases(): number {
  for (const e of live) {
    const x = ctx(e.c);
    if (x) { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, e.c.width, e.c.height); }
    e.tex.needsUpdate = true;
  }
  return live.size;
}

export function canvasCount(): number { return live.size; }
/** debug: every live canvas, probed or not */
export function canvasList(): { name: string; probe: [number, number] | null }[] { return [...live].map((e) => ({ name: e.name, probe: e.probe })); }

/** the shared crack atlas (src/render/textures.ts, unchanged) through the healing path: a repaint draws a fresh atlas
 *  into the same canvas */
export function healingCrackAtlas(name: string): THREE.CanvasTexture {
  const t = makeCrackAtlas();
  return adoptTexture(name, t, () => {
    const f = makeCrackAtlas();
    const x = ctx(t.image as HTMLCanvasElement);
    if (x) x.drawImage(f.image as HTMLCanvasElement, 0, 0);
    f.dispose();
  });
}
