// P2e A1 / P2f A2 / P2g A2: canvas textures that can paint themselves again. WebKit can drop the content of 2D canvases
// (on the test machine: its GPU process aborts when a page starts audio with no audio device, and every 2D canvas and
// cached gradient it held is gone; on a phone memory pressure can kill the GPU process too) - the world then shows a
// black sky, floor and corridors. Every canvas texture game3 uses is registered here with its paint function and a
// PROBE pixel inside its ink. The probe is given BY CONSTRUCTION (the painter knows where its ink is), never read from
// the canvas at registration: a canvas painted while the GPU process dies is born blank, and a probe searched on it
// would find nothing (P2f did that; such a canvas was never looked at again). A canvas registered without a probe is
// treated as lost until a repaint gives it ink, and only then is its probe searched. The game looks at the probes at
// fixed times after the moments that can drop them and slowly while playing (never per frame) and repaints +
// re-uploads only what is lost.
import * as THREE from 'three';
import { makeCrackAtlas } from '../../render/textures';

type Pt = [number, number];
interface Painted {
  c: HTMLCanvasElement; paint: () => void; tex: THREE.Texture; name: string;
  /** a pixel that is opaque once painted (given by the painter; null: unknown yet - the canvas counts as lost) */
  probe: Pt | null;
  /** repaints in the current round; a round starts at a new schedule of looks or 10 s after the last repaint */
  repaints: number;
  lastRepaint: number;
}
const live = new Set<Painted>();
/** repaints of one canvas per round, and how long after its last repaint a canvas may be repainted again anyway */
const CAP = 2, CAP_RESET_MS = 10000;

function ctx(c: HTMLCanvasElement): CanvasRenderingContext2D | null {
  try { return c.getContext('2d'); } catch { return null; }
}
/** the alpha of one pixel; -1 when it cannot be read (no context, a read error): unknown, not lost */
function alphaAt(c: HTMLCanvasElement, x: number, y: number): number {
  const x2 = ctx(c);
  if (!x2) return -1;
  try { return x2.getImageData(x, y, 1, 1).data[3]; } catch { return -1; }
}
/** an opaque pixel of a canvas that HAS been painted (after a repaint): the centre, else the first on an 8 x 8 grid */
function findProbe(c: HTMLCanvasElement): Pt | null {
  const cx = c.width >> 1, cy = c.height >> 1;
  if (alphaAt(c, cx, cy) >= 200) return [cx, cy];
  for (let j = 1; j < 8; j++) for (let i = 1; i < 8; i++) {
    const x = Math.floor((i * c.width) / 8), y = Math.floor((j * c.height) / 8);
    if (alphaAt(c, x, y) >= 200) return [x, y];
  }
  return null;
}
const isLost = (e: Painted): boolean => !e.probe || alphaAt(e.c, e.probe[0], e.probe[1]) === 0;

/** debug (the heal test): canvases registered while this is on are BORN BLANK - their first paint draws nothing, as
 *  when the GPU process dies while the world is built. Also read from `window.__blankBirth` (set before the page
 *  loads, so the canvases built at boot are blank too). */
let blankBirth = false;
export function setBlankBirth(on: boolean): void { blankBirth = on; }
const bornBlank = (): boolean => blankBirth || !!(globalThis as { __blankBirth?: boolean }).__blankBirth;
function clear(c: HTMLCanvasElement): void {
  const x = ctx(c);
  if (x) { x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.clearRect(0, 0, c.width, c.height); }
}

function add(name: string, c: HTMLCanvasElement, paint: () => void, tex: THREE.Texture, probe: Pt | null): void {
  const e: Painted = { c, paint, tex, name, probe, repaints: 0, lastRepaint: -Infinity };
  live.add(e);
  tex.addEventListener('dispose', () => live.delete(e));
}

/** make a canvas texture from `paint` (which draws the whole canvas `c`); `probe` is a pixel `paint` always inks */
export function paintedTexture(name: string, c: HTMLCanvasElement, paint: () => void, probe: Pt): THREE.CanvasTexture {
  if (!bornBlank()) paint();
  const tex = new THREE.CanvasTexture(c);
  add(name, c, paint, tex, probe);
  return tex;
}
/** register a canvas texture made elsewhere (the shared crack atlas): `repaint` redraws its canvas */
export function adoptTexture(name: string, tex: THREE.CanvasTexture, repaint: () => void, probe: Pt | null): THREE.CanvasTexture {
  const c = tex.image as HTMLCanvasElement;
  if (bornBlank()) clear(c);
  add(name, c, repaint, tex, probe);
  return tex;
}

/** the names of the canvases that are lost: the probe pixel is empty, or no probe is known yet; one read each */
export function lostCanvases(): string[] {
  const out: string[] = [];
  for (const e of live) if (isLost(e)) out.push(e.name);
  return out;
}

/** a new round of looks: every canvas may be repainted again */
export function newHealRound(): void { for (const e of live) e.repaints = 0; }

/** repaint the LOST canvases (all when `all`) and re-upload them. A canvas repainted twice in a round and still lost is
 *  left alone until the next round or for 10 s after its last repaint (a repaint that does not help is not repeated
 *  at every look, but a later drop is still healed). The repaint is counted BEFORE painting (a paint that throws is
 *  bounded too). A canvas without a probe gets one from its fresh paint. Returns what was repainted. */
export function repaintLost(all = false): string[] {
  const done: string[] = [];
  const now = performance.now();
  for (const e of live) {
    if (!all && !isLost(e)) continue;
    if (!all && e.repaints >= CAP) {
      if (now - e.lastRepaint < CAP_RESET_MS) continue;
      e.repaints = 0;
    }
    e.repaints++;
    e.lastRepaint = now;
    try {
      clear(e.c);
      e.paint();
      e.tex.needsUpdate = true;
      if (!e.probe) e.probe = findProbe(e.c);
      done.push(e.name);
    } catch { /* a canvas that cannot paint now is tried again at a later look (counted above) */ }
  }
  return done;
}

/** debug: empty every live canvas and upload the empty texture (what WebKit's drop does) */
export function blankCanvases(): number {
  for (const e of live) { clear(e.c); e.tex.needsUpdate = true; }
  return live.size;
}

export function canvasCount(): number { return live.size; }
/** debug: every live canvas with its probe and repaint count */
export function canvasList(): { name: string; probe: Pt | null; repaints: number }[] {
  return [...live].map((e) => ({ name: e.name, probe: e.probe, repaints: e.repaints }));
}

/** where the shared crack atlas (src/render/textures.ts, unchanged) always has ink: the start of its first crack. The
 *  atlas is drawn from a fixed LCG (seed 99): the first crack starts at (40 + r1 * 176, 10 + r2 * 30) with a 7 px round
 *  cap, so that pixel is covered whatever the rest draws. */
function crackProbe(): Pt {
  let seed = 99;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const px = 40 + rnd() * 176, py = 10 + rnd() * 30;
  return [Math.floor(px), Math.floor(py)];
}
/** the shared crack atlas through the healing path: a repaint draws a fresh atlas into the same canvas */
export function healingCrackAtlas(name: string): THREE.CanvasTexture {
  const t = makeCrackAtlas();
  return adoptTexture(name, t, () => {
    const f = makeCrackAtlas();
    const x = ctx(t.image as HTMLCanvasElement);
    if (x) x.drawImage(f.image as HTMLCanvasElement, 0, 0);
    f.dispose();
  }, crackProbe());
}
