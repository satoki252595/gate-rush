// Small DOM helpers: element factory, synchronous tap binding with a double-tap guard, and a rAF ticker
// that only runs while something animates.

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

export function btn(cls: string, html: string, label?: string): HTMLButtonElement {
  const b = h('button', cls, html);
  b.type = 'button';
  b.setAttribute('data-ui-button', '');
  if (label) b.setAttribute('aria-label', label);
  return b;
}

export const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Minimum time between two activations of ANY UI button / tap target (GDD 13.5: 150 ms double-tap guard). */
export const TAP_GUARD_MS = 150;
let lastFire = -1e9;

export interface TapOptions {
  /** stop pointer / click propagation so a button tap never reaches the steering input (default true) */
  stop?: boolean;
  /** returns the time (performance.now) before which taps are ignored, e.g. 150 ms after a screen opened */
  armedAt?: () => number;
}

/**
 * Bind a tap handler that runs SYNCHRONOUSLY inside the DOM `pointerup` listener (audio unlock needs a
 * real user-gesture call stack). A synthesized `click` that follows a pointerup is ignored; a click without
 * a pointerup (keyboard, assistive tech) fires too. Movement > 30 px between down and up cancels the tap.
 */
export function bindTap(el: HTMLElement, fn: () => void, o: TapOptions = {}): void {
  const stop = o.stop !== false;
  let downId = -1, x0 = 0, y0 = 0, lastUp = -1e9;
  const ok = (): boolean => {
    const t = now();
    if (t - lastFire < TAP_GUARD_MS) return false;
    if (o.armedAt && t < o.armedAt()) return false;
    if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return false;
    return true;
  };
  const fire = (): void => { lastFire = now(); fn(); };
  el.addEventListener('pointerdown', (e) => {
    if (stop) e.stopPropagation();
    if (e.button > 0) return;
    // R2.1: a press that STARTED before the target was armed never counts (a player still tapping when a card appears)
    if (o.armedAt && now() < o.armedAt()) { downId = -1; return; }
    downId = e.pointerId; x0 = e.clientX; y0 = e.clientY;
    el.classList.add('is-down');
  });
  el.addEventListener('pointerup', (e) => {
    if (stop) e.stopPropagation();
    lastUp = now();
    el.classList.remove('is-down');
    if (e.pointerId !== downId) return;
    downId = -1;
    if (Math.hypot(e.clientX - x0, e.clientY - y0) > 30) return;
    if (ok()) fire();
  });
  const cancel = (): void => { downId = -1; el.classList.remove('is-down'); };
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') cancel(); });
  el.addEventListener('click', (e) => {
    if (stop) e.stopPropagation();
    if (now() - lastUp < 700) return;
    if (ok()) fire();
  });
}

/** Reset the global double-tap guard (tests / dev harness only). */
export function resetTapGuard(): void { lastFire = -1e9; }

type Task = (t: number) => boolean;
const tasks = new Set<Task>();
let raf = 0;
function loop(t: number): void {
  raf = 0;
  for (const fn of Array.from(tasks)) {
    let keep = false;
    try { keep = fn(t); } catch { keep = false; }
    if (!keep) tasks.delete(fn);
  }
  if (tasks.size) raf = requestAnimationFrame(loop);
}
/** Run `fn(now)` every animation frame until it returns false. Returns a cancel function. */
export function addTask(fn: Task): () => void {
  tasks.add(fn);
  if (!raf) raf = requestAnimationFrame(loop);
  return () => { tasks.delete(fn); };
}

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
export const easeOutBack = 'cubic-bezier(.34,1.56,.64,1)';

/** Fire-and-forget WAAPI animation; silently skipped where Element.animate is unavailable. */
export function anim(el: Element, kf: Keyframe[], o: KeyframeAnimationOptions): Animation | null {
  try { return typeof el.animate === 'function' ? el.animate(kf, o) : null; } catch { return null; }
}
