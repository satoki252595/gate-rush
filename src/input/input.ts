// One-thumb relative-drag steering (GDD 3.3).
//  - drag anywhere (except UI buttons); touches starting within 16 px of the screen edge can only fire
//  - targetX += dx / travelPerU, travelPerU = max(1.25 * px/u at the cannon row, 31); dead zone 3 px
//  - lane assist (input side only) when the finger rests: ease to the lane centre (S3: good half; S4: off)
//  - FEVER: down-flick (>= 48 px in 250 ms, |dy| > 2|dx|, finger above 80% height) or ring tap near the cannon
//  - page hardening: gesture*/contextmenu preventDefault, pointercancel ends the touch, extra touches ignored
import { K, laneCentre, laneOf } from '../sim/sim.js';

export interface InputConfig {
  travelPerU: number;
  stageId: number;
  split?: number[];
  /** CSS px position of the cannon centre (for the ring tap) */
  cannonPx: () => { x: number; y: number };
  ready: () => boolean;
  pageH: () => number;
  pageW: () => number;
}

export interface InputFrame { touch: boolean; x: number; flick: boolean }

export class InputController {
  targetX = -1.5;
  down = false;
  /** true after the first real touch of the session (onboarding) */
  touchedOnce = false;
  lastTouchY = 0;
  enabled = false;
  private cfg: InputConfig | null = null;
  private pid: number | null = null;
  private steer = false;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private startT = 0;
  private moved = false;
  private ringCandidate = false;
  private flickPending = false;
  private flickUsed = false;
  private hist: { t: number; x: number; y: number }[] = [];
  private slowSince = 0;
  private keys = new Set<string>();
  private keyFire = false;
  onFirstTouch: (() => void) | null = null;
  onFever: (() => void) | null = null;

  constructor(private el: HTMLElement) {
    const opt = { passive: false } as AddEventListenerOptions;
    el.addEventListener('pointerdown', (e) => this.onDown(e), opt);
    window.addEventListener('pointermove', (e) => this.onMove(e), opt);
    window.addEventListener('pointerup', (e) => this.onUp(e), opt);
    window.addEventListener('pointercancel', (e) => this.onUp(e, true), opt);
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(g, (e) => e.preventDefault(), opt);
    document.addEventListener('contextmenu', (e) => e.preventDefault(), opt);
    document.addEventListener('dblclick', (e) => e.preventDefault(), opt);
    document.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, opt);
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
  }

  configure(cfg: InputConfig, startX: number): void {
    this.cfg = cfg;
    this.targetX = startX;
    this.release();
  }

  setTravel(travelPerU: number): void { if (this.cfg) this.cfg.travelPerU = travelPerU; }

  release(): void {
    this.down = false; this.pid = null; this.steer = false; this.flickPending = false; this.hist.length = 0; this.keyFire = false;
  }

  private isUi(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    return !!(t && t.closest && t.closest('button, a, [data-ui], [data-ui-button], .ui-block'));
  }

  private onDown(e: PointerEvent): void {
    if (!this.enabled || !this.cfg || this.isUi(e)) return;
    if (this.pid !== null) return; // extra touches ignored
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.pid = e.pointerId;
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    this.down = true;
    this.startX = this.lastX = e.clientX;
    this.startY = e.clientY;
    this.lastTouchY = e.clientY;
    this.startT = performance.now();
    this.moved = false;
    this.flickUsed = false;
    this.hist = [{ t: this.startT, x: e.clientX, y: e.clientY }];
    this.slowSince = this.startT;
    // edge guard against the iOS back-swipe: can fire, cannot steer
    this.steer = e.clientX > 16 && e.clientX < window.innerWidth - 16;
    // ring tap candidate
    this.ringCandidate = false;
    if (this.cfg.ready()) {
      const c = this.cfg.cannonPx();
      const r = this.el.getBoundingClientRect();
      if (Math.hypot(e.clientX - r.left - c.x, e.clientY - r.top - c.y) <= 44) this.ringCandidate = true;
    }
    if (!this.touchedOnce) { this.touchedOnce = true; this.onFirstTouch?.(); }
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId !== this.pid || !this.cfg) return;
    e.preventDefault();
    const now = performance.now();
    this.lastTouchY = e.clientY;
    this.hist.push({ t: now, x: e.clientX, y: e.clientY });
    while (this.hist.length > 2 && now - this.hist[0].t > 260) this.hist.shift();
    if (!this.moved && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) > 3) { this.moved = true; this.lastX = e.clientX; }
    if (this.moved && this.ringCandidate && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) >= 10) this.ringCandidate = false;
    if (this.moved && this.steer && !this.ringCandidate) {
      const dx = e.clientX - this.lastX;
      this.targetX = clamp(this.targetX + dx / this.cfg.travelPerU, -K.X_MAX, K.X_MAX);
    }
    this.lastX = e.clientX;
    // flick down: >= 48 px within 250 ms, |dy| > 2|dx|, evaluated while the finger is above 80% of the page
    if (!this.flickUsed && this.cfg.ready()) {
      const H = this.cfg.pageH();
      for (const h of this.hist) {
        if (now - h.t > 250) continue;
        const dy = e.clientY - h.y, dx = e.clientX - h.x;
        if (h.y < 0.8 * H && dy >= 48 && Math.abs(dy) > 2 * Math.abs(dx)) {
          this.flickPending = true; this.flickUsed = true; this.onFever?.();
          break;
        }
      }
    }
  }

  private onUp(e: PointerEvent, cancel = false): void {
    if (e.pointerId !== this.pid) return;
    const now = performance.now();
    if (!cancel && this.ringCandidate && now - this.startT <= 250 && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) < 10 && this.cfg?.ready()) {
      this.flickPending = true; this.onFever?.();
    }
    this.down = false;
    this.pid = null;
    this.ringCandidate = false;
    this.hist.length = 0;
  }

  private onKey(e: KeyboardEvent, isDown: boolean): void {
    if (!this.enabled) return;
    const k = e.key.toLowerCase();
    if (isDown) this.keys.add(k); else this.keys.delete(k);
    if (k === ' ') { this.keyFire = isDown; e.preventDefault(); }
    if (isDown && (k === 'f' || k === 'arrowdown') && this.cfg?.ready()) { this.flickPending = true; this.onFever?.(); }
    if (isDown && !this.touchedOnce && (k === ' ' || k.startsWith('arrow') || k === 'a' || k === 'd')) { this.touchedOnce = true; this.onFirstTouch?.(); }
  }

  /** Called once per sim tick (dt = 1/30). */
  frame(dt: number, cannonX: number): InputFrame {
    const cfg = this.cfg;
    // keyboard (desktop testing): arrows / A-D steer at 9 u/s, space fires
    const kl = this.keys.has('arrowleft') || this.keys.has('a');
    const kr = this.keys.has('arrowright') || this.keys.has('d');
    if (kl || kr) this.targetX = clamp(this.targetX + (kr ? 1 : -1) * 9 * dt, -K.X_MAX, K.X_MAX);
    const keyTouch = this.keyFire || kl || kr;
    // lane assist while the finger rests (speed < 1 u/s for 120 ms)
    if (cfg && this.down && this.steer && cfg.stageId !== 4) {
      const now = performance.now();
      const h = this.hist;
      let speed = 0;
      if (h.length >= 2) {
        const a = h[Math.max(0, h.length - 4)], b = h[h.length - 1];
        const ms = Math.max(1, b.t - a.t);
        speed = Math.abs(b.x - a.x) / cfg.travelPerU / (ms / 1000);
        if (now - b.t > 60) speed = 0; // no recent movement
      }
      if (speed >= 1) this.slowSince = now;
      if (now - this.slowSince >= 120) {
        const lane = laneOf(this.targetX);
        let c = laneCentre(lane);
        if (cfg.stageId === 3 && cfg.split) c += cfg.split[lane] * 0.65;
        const d = c - this.targetX;
        if (Math.abs(d) <= 0.6) this.targetX += d * (1 - Math.exp(-dt / 0.08));
      }
    }
    const flick = this.flickPending;
    this.flickPending = false;
    void cannonX;
    return { touch: this.down || keyTouch, x: this.targetX, flick };
  }
}

function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }
