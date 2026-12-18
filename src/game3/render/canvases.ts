// P2e A1: canvas textures that can paint themselves again. WebKit can drop the content of 2D canvases (seen on device:
// the audio device failing to start on the tap that builds a stage left every canvas drawn around that moment empty;
// a GPU-process restart or memory pressure can do the same) - the world then shows a black sky, floor and corridors
// for the whole stage. Every canvas texture of the game is made here with its paint function; the game probes one
// pixel of the canvases that must be opaque at a few moments (never per frame) and repaints + re-uploads when empty.
import * as THREE from 'three';

interface Painted { c: HTMLCanvasElement; paint: () => void; tex: THREE.CanvasTexture; probe: boolean; name: string }
const live = new Set<Painted>();

/** make a canvas texture from `paint` (which draws the whole canvas `c`). `probe`: this canvas is opaque at its centre
 *  once painted, so a fully transparent centre pixel means its content was lost. */
export function paintedTexture(name: string, c: HTMLCanvasElement, paint: () => void, probe = false): THREE.CanvasTexture {
  paint();
  const tex = new THREE.CanvasTexture(c);
  const e: Painted = { c, paint, tex, probe, name };
  live.add(e);
  tex.addEventListener('dispose', () => live.delete(e));
  return tex;
}

function centreAlpha(c: HTMLCanvasElement): number {
  try {
    const x = c.getContext('2d');
    if (!x) return -1;
    return x.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3];
  } catch { return -1; }
}

/** the names of the probed canvases whose content is gone (empty = all fine). One pixel read per probed canvas. */
export function lostCanvases(): string[] {
  const out: string[] = [];
  for (const e of live) if (e.probe && centreAlpha(e.c) === 0) out.push(e.name);
  return out;
}

/** paint every live canvas again and re-upload its texture; returns how many */
export function repaintCanvases(): number {
  let n = 0;
  for (const e of live) {
    try {
      const x = e.c.getContext('2d');
      if (x) { x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.clearRect(0, 0, e.c.width, e.c.height); }
      e.paint();
      e.tex.needsUpdate = true;
      n++;
    } catch { /* a canvas that cannot paint now is tried again at the next check */ }
  }
  return n;
}

/** debug: empty every live canvas and upload the empty texture (what WebKit's drop looks like) */
export function blankCanvases(): number {
  for (const e of live) {
    const x = e.c.getContext('2d');
    if (x) { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, e.c.width, e.c.height); }
    e.tex.needsUpdate = true;
  }
  return live.size;
}

export function canvasCount(): number { return live.size; }
