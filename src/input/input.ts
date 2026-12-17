// One-thumb relative-drag steering (GDD 3.3, revised by the pm_controls review, section 7).
//  - drag anywhere (except UI buttons); touches starting within 16 px of the screen edge can only fire
//  - 1:1 at every speed: targetX += dx / travelPerU for EVERY pointer sample (coalesced samples and the
//    pointerup position included). No dead zone for steering; the 3 px threshold only classifies taps.
//  - lane assist (input side only) only while the finger RESTS: no motion step (|cumulative dx| >= 0.25 px)
//    for 150 ms (stretched to 3x the longest step interval of the last 2 s while the finger creeps below 50 px/s,
//    max 1 s, so a 1 px/s drag never "rests"), only after the touch has really moved (> 3 px), and never against
//    the last ~100 ms of motion.
//    Eases to the lane centre (S3: good half; S4: off) inside the 0.6 u capture band.
//  - FEVER: down-flick anywhere on the page (>= 48 px in 250 ms, |dy| > 2|dx|) or ring tap near the cannon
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
  /** steering range |targetX| <= xMax (default the v2 sim K.X_MAX); the v3 game passes its own (5.2) */
  xMax?: number;
  /** v3: a new FEVER flick is accepted in the SAME touch once ready() has gone false and true again since the last
   *  flick (a held thumb pops every FEVER); default false = the live rule, one flick per touch */
  rearmFlick?: boolean;
  /** v3 telemetry: a flick-shaped stroke that was not accepted (FEVER not ready, or already used), at most once / 400 ms */
  onFlickReject?: () => void;
  /** v3 (P2d): the flick shape, dy > flickRatio * |dx| (default 2, the live rule; v3 passes 1.2: a right thumb flicks
   *  down AND sideways) */
  flickRatio?: number;
  /** v3 (P2d): ring tap radius around the cannon in CSS px (default STEER.RING_R) */
  ringR?: number;
  /** v3 (P2d): a tap that starts inside one of these page rects (the FEVER gauge, the FEVER chip) pops like the ring */
  tapPopRects?: () => { left: number; top: number; right: number; bottom: number }[];
  /** v3 (P2d): while FEVER is ready, a fast stroke with a big vertical part that is NOT a valid flick (upward, or too
   *  sideways) - the game answers it (the flick ghost shakes); at most once / 500 ms */
  onFlickMiss?: () => void;
}

export interface InputFrame { touch: boolean; x: number; flick: boolean }

type Listenable = Pick<EventTarget, 'addEventListener'>;

/** Where the controller listens and what clock it reads. Defaults to window / document / performance.now(). */
export interface InputHost {
  win: Listenable;
  doc: Listenable;
  now: () => number;
  /** layout viewport width in CSS px (edge guard) */
  viewW: () => number;
}

/** Steering / gesture constants (exported so tests and QA scripts use the same numbers). */
export const STEER = {
  /** cumulative finger travel (px) that counts as one motion step (smaller wobble is not "moving") */
  MOVE_PX: 0.25,
  /** the finger rests after this long without a motion step ... */
  REST_MS: 150,
  /**
   * ... stretched to REST_GAP_K x the longest interval between creeping steps (same direction, step speed below
   * CREEP_PXS px/s) of the last CREEP_HIST_MS, capped at REST_MAX_MS. Slow drags deliver steps irregularly
   * (measured at 3 px/s: 83 ms, 184 ms, 367 ms, ...); a fast step clears the history, so after a swipe it is 150 ms.
   */
  REST_GAP_K: 3,
  CREEP_PXS: 50,
  CREEP_HIST_MS: 2000,
  REST_MAX_MS: 1000,
  /** the assist never pulls against the direction of the last DIR_MS of finger motion */
  DIR_MS: 100,
  ASSIST_BAND: 0.6,
  ASSIST_TAU: 0.08,
  S3_HALF: 0.65,
  /** tap classification only (never gates steering) */
  TAP_PX: 3,
  RING_R: 44,
  RING_MS: 250,
  RING_PX: 10,
  FLICK_PX: 48,
  FLICK_MS: 250,
  EDGE_PX: 16,
  /** a touch that has delivered no event for this long is presumed lost (its up/cancel never came): a new primary
   *  pointerdown takes over. A live finger, even a resting one, is never primary while another is down (iOS marks
   *  the second finger non-primary), so this only ever frees a dead pointer. */
  STALE_MS: 1000,
} as const;

export class InputController {
  targetX = -1.5;
  down = false;
  /** true after the first real touch of the session (onboarding) */
  touchedOnce = false;
  lastTouchY = 0;
  enabled = false;
  /** the current touch has strayed > 3 px from its touch-down point (tap classification; never gates steering) */
  tapMoved = false;
  onFirstTouch: (() => void) | null = null;
  onFever: (() => void) | null = null;
  /**
   * Called synchronously at the very start of every pointerdown (on the stage element) and every pointerup
   * (window), before any filtering, i.e. inside the user gesture (audio unlock). Not called for pointercancel.
   */
  onGesture: (() => void) | null = null;
  private cfg: InputConfig | null = null;
  private pid: number | null = null;
  /** time of the last event of the active pointer; a pointer silent for STALE_MS (or one that lost its capture) is stale */
  private lastEvT = 0;
  private captureLost = false;
  private steer = false;
  private startX = 0;
  private startY = 0;
  private startT = 0;
  /** last finger position already applied to targetX */
  private lastX = 0;
  private lastY = 0;
  private ringCandidate = false;
  private flickPending = false;
  private flickUsed = false;
  private missT = -1e9;
  /** rearmFlick: ready() has been false since the last accepted flick */
  private flickArm = false;
  private rejT = -1e9;
  private acceptT = -1e9;
  private hist: { t: number; x: number; y: number }[] = [];
  // rest detection (time based)
  private anchorX = 0;
  private lastMoveT = 0;
  private stepDir = 0;
  /** intervals between the creeping steps of the last CREEP_HIST_MS (ms), newest last */
  private creepGaps: { t: number; gap: number }[] = [];
  /** sign of the finger motion over the last DIR_MS of motion (0 = no motion yet in this touch) */
  private moveDir = 0;
  private steps: { t: number; x: number }[] = [];
  private keys = new Set<string>();
  private keyFire = false;
  private readonly now: () => number;
  private readonly viewW: () => number;

  constructor(private el: HTMLElement, host: Partial<InputHost> = {}) {
    const win = host.win ?? window;
    const doc = host.doc ?? document;
    this.now = host.now ?? (() => performance.now());
    this.viewW = host.viewW ?? (() => window.innerWidth);
    const opt = { passive: false } as AddEventListenerOptions;
    el.addEventListener('pointerdown', (e) => this.onDown(e as PointerEvent), opt);
    // wide screens (a tablet in landscape, a desktop window): the game is a centred portrait column; a touch in the
    // side margins steers too (the thumbs rest there), exactly like a touch on the column
    win.addEventListener('pointerdown', (e) => {
      const t = e.target as Node | null;
      if (typeof el.contains === 'function' && !(t && el.contains(t))) this.onDown(e as PointerEvent);
    }, opt);
    win.addEventListener('pointermove', (e) => this.onMove(e as PointerEvent), opt);
    win.addEventListener('pointerup', (e) => this.onUp(e as PointerEvent), opt);
    win.addEventListener('pointercancel', (e) => this.onUp(e as PointerEvent, true), opt);
    // the capture of the active pointer was dropped (element removed, browser took the touch ...): if its end event
    // never comes either, the next primary pointerdown may take over at once. Steering continues meanwhile.
    win.addEventListener('lostpointercapture', (e) => { if ((e as PointerEvent).pointerId === this.pid) this.captureLost = true; });
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(g, (e) => e.preventDefault(), opt);
    doc.addEventListener('contextmenu', (e) => e.preventDefault(), opt);
    doc.addEventListener('dblclick', (e) => e.preventDefault(), opt);
    // (a scrollable sheet, e.g. the credits, marks its scroller with data-scroll: its own touch scrolling must work)
    doc.addEventListener('touchmove', (e) => {
      const t = e.target as Element | null;
      if (e.cancelable && !(t && t.closest && t.closest('[data-scroll]'))) e.preventDefault();
    }, opt);
    win.addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent, true));
    win.addEventListener('keyup', (e) => this.onKey(e as KeyboardEvent, false));
  }

  configure(cfg: InputConfig, startX: number): void {
    this.cfg = cfg;
    this.targetX = startX;
    this.release();
  }

  setTravel(travelPerU: number): void { if (this.cfg) this.cfg.travelPerU = travelPerU; }

  release(): void {
    this.down = false; this.pid = null; this.captureLost = false; this.steer = false; this.flickPending = false; this.hist.length = 0; this.keyFire = false;
    this.ringCandidate = false; this.moveDir = 0; this.steps.length = 0;
  }

  private isUi(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    return !!(t && t.closest && t.closest('button, a, [data-ui], [data-ui-button], .ui-block'));
  }

  private gesture(): void {
    try { this.onGesture?.(); } catch { /* a failing hook must not break steering */ }
  }

  private onDown(e: PointerEvent): void {
    this.gesture();
    if (!this.enabled || !this.cfg || this.isUi(e)) return;
    if (this.pid !== null) {
      // extra touches are ignored while the first one is live; a stale one (no event for STALE_MS, or its capture
      // was lost) is dropped when a new PRIMARY pointer goes down, so a lost pointerup cannot kill steering
      const stale = this.captureLost || this.now() - this.lastEvT > STEER.STALE_MS;
      if (!(stale && e.isPrimary !== false)) return;
      this.release();
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.pid = e.pointerId;
    this.captureLost = false;
    this.lastEvT = this.now();
    try { (e.target as Element | null)?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    const now = this.now();
    this.down = true;
    this.startX = this.lastX = this.anchorX = e.clientX;
    this.startY = this.lastY = e.clientY;
    this.lastTouchY = e.clientY;
    this.startT = now;
    this.tapMoved = false;
    this.flickUsed = false;
    this.hist = [{ t: now, x: e.clientX, y: e.clientY }];
    this.lastMoveT = now;
    this.stepDir = 0;
    this.creepGaps.length = 0;
    this.moveDir = 0;
    this.steps = [{ t: now, x: e.clientX }];
    // edge guard against the iOS back-swipe: can fire, cannot steer
    this.steer = e.clientX > STEER.EDGE_PX && e.clientX < this.viewW() - STEER.EDGE_PX;
    // ring tap candidate: decided on pointerup; it never suppresses steering
    this.ringCandidate = false;
    if (this.cfg.ready()) {
      const c = this.cfg.cannonPx();
      const r = this.el.getBoundingClientRect();
      if (Math.hypot(e.clientX - r.left - c.x, e.clientY - r.top - c.y) <= (this.cfg.ringR ?? STEER.RING_R)) this.ringCandidate = true;
      // v3: a tap on the FEVER gauge or chip pops too
      for (const q of this.cfg.tapPopRects?.() ?? []) if (e.clientX >= q.left && e.clientX <= q.right && e.clientY >= q.top && e.clientY <= q.bottom) this.ringCandidate = true;
    }
    if (!this.touchedOnce) { this.touchedOnce = true; this.onFirstTouch?.(); }
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId !== this.pid || !this.cfg) return;
    e.preventDefault();
    const now = this.now();
    this.lastEvT = now;
    let list: ArrayLike<PointerEvent> = [];
    try { list = e.getCoalescedEvents?.() ?? []; } catch { list = []; }
    for (let i = 0; i < list.length; i++) this.sample(list[i].clientX, list[i].clientY, now);
    // the dispatched event is authoritative (no-op when the coalesced list already ended there)
    this.sample(e.clientX, e.clientY, now);
  }

  /** One finger position sample of the active touch: steer 1:1, track motion for the assist, tap + flick. */
  private sample(x: number, y: number, now: number): void {
    const cfg = this.cfg;
    if (!cfg || !Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x === this.lastX && y === this.lastY) return;
    const dx = x - this.lastX;
    const prevX = this.lastX, prevY = this.lastY;
    this.lastX = x;
    this.lastY = y;
    this.lastTouchY = y;
    if (this.steer && dx !== 0) { const xm = cfg.xMax ?? K.X_MAX; this.targetX = clamp(this.targetX + dx / cfg.travelPerU, -xm, xm); }
    // motion steps (rest detection for the assist)
    const step = x - this.anchorX;
    if (Math.abs(step) >= STEER.MOVE_PX) {
      const dir = Math.sign(step);
      const gap = now - this.lastMoveT;
      const creeping = Math.abs(step) * 1000 < STEER.CREEP_PXS * Math.max(gap, 1) && (this.stepDir === 0 || dir === this.stepDir);
      const cg = this.creepGaps;
      if (!creeping) cg.length = 0;
      else {
        cg.push({ t: now, gap });
        while (cg.length && (cg[0].t < now - STEER.CREEP_HIST_MS || cg.length > 64)) cg.shift();
      }
      this.stepDir = dir;
      this.lastMoveT = now;
      this.anchorX = x;
      const st = this.steps;
      while (st.length > 1 && st[1].t <= now - STEER.DIR_MS) st.shift();
      const net = x - st[0].x;
      if (net !== 0) this.moveDir = Math.sign(net);
      st.push({ t: now, x });
    }
    // tap / ring classification
    const r = Math.hypot(x - this.startX, y - this.startY);
    if (r > STEER.TAP_PX) this.tapMoved = true;
    if (r >= STEER.RING_PX) this.ringCandidate = false;
    // flick down: >= 48 px within 250 ms, |dy| > 2|dx|, from anywhere on the page.
    // A stroke that starts from a RESTING thumb is measured from the rest position (the finger left it at most one
    // frame before this sample): otherwise the start of a quick flick is lost whenever the first pointermove already
    // carries most of the stroke (coarse / coalesced events), and the flick from a held thumb never fires.
    // Only when this ONE sample already jumps >= 3/4 of a flick (a coarse or coalesced event): a slow re-grip that
    // drifts 30 px per sample after a rest must still never fire.
    const lh = this.hist[this.hist.length - 1];
    if ((!lh || now - lh.t > STEER.FLICK_MS) && y - prevY >= 0.75 * STEER.FLICK_PX) this.hist.push({ t: now - 17, x: prevX, y: prevY });
    this.hist.push({ t: now, x, y });
    while (this.hist.length > 2 && now - this.hist[0].t > STEER.FLICK_MS + 10) this.hist.shift();
    let flickShape = false, miss = false;
    const ratio = cfg.flickRatio ?? 2;
    for (const h of this.hist) {
      if (now - h.t > STEER.FLICK_MS) continue;
      const fy = y - h.y, fx = x - h.x;
      if (fy >= STEER.FLICK_PX && fy > ratio * Math.abs(fx)) { flickShape = true; break; }
      // (v3) a fast stroke with a big vertical part that is not a flick: up, or down but too sideways
      if (Math.abs(fy) >= STEER.FLICK_PX && (fy < 0 || fy <= ratio * Math.abs(fx)) && Math.abs(fy) >= 0.5 * Math.abs(fx)) miss = true;
    }
    if (!flickShape && miss && cfg.onFlickMiss && !this.flickUsed && cfg.ready() && now - this.missT > 500) {
      this.missT = now;
      try { cfg.onFlickMiss(); } catch { /* feedback only */ }
    }
    if (flickShape) {
      if (!this.flickUsed && cfg.ready()) {
        this.flickPending = true; this.flickUsed = true; this.flickArm = false; this.acceptT = now; this.onFever?.();
      } else if (cfg.onFlickReject && now - this.rejT > 400 && now - this.acceptT > STEER.FLICK_MS + 150) {
        // (the rest of an accepted stroke is not a refused flick)
        this.rejT = now;
        try { cfg.onFlickReject(); } catch { /* telemetry only */ }
      }
    }
  }

  private onUp(e: PointerEvent, cancel = false): void {
    if (!cancel) this.gesture();
    if (e.pointerId !== this.pid) return;
    const now = this.now();
    // the lift position is the last move (some browsers deliver pointerup with a new x)
    if (!cancel) this.sample(e.clientX, e.clientY, now);
    if (!cancel && this.ringCandidate && now - this.startT <= STEER.RING_MS && Math.hypot(e.clientX - this.startX, e.clientY - this.startY) < STEER.RING_PX && this.cfg?.ready()) {
      this.flickPending = true; this.onFever?.();
    }
    this.down = false;
    this.pid = null;
    this.captureLost = false;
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

  /** How long the finger must go without a motion step before it counts as resting (ms). */
  private restWindow(): number {
    let g = 0;
    for (const c of this.creepGaps) if (c.gap > g) g = c.gap;
    return Math.min(STEER.REST_MAX_MS, Math.max(STEER.REST_MS, STEER.REST_GAP_K * g));
  }

  /** Called once per sim tick (dt = 1/30). */
  frame(dt: number, cannonX: number): InputFrame {
    const cfg = this.cfg;
    // keyboard (desktop testing): arrows / A-D steer at 9 u/s, space fires
    const kl = this.keys.has('arrowleft') || this.keys.has('a');
    const kr = this.keys.has('arrowright') || this.keys.has('d');
    if (kl || kr) { const xm = cfg?.xMax ?? K.X_MAX; this.targetX = clamp(this.targetX + (kr ? 1 : -1) * 9 * dt, -xm, xm); }
    const keyTouch = this.keyFire || kl || kr;
    // lane assist: only while a finger that has really moved rests, and only along its last direction
    if (cfg && this.down && this.steer && cfg.stageId !== 4 && this.tapMoved && this.moveDir !== 0 && this.now() - this.lastMoveT >= this.restWindow()) {
      const lane = laneOf(this.targetX);
      let c = laneCentre(lane);
      if (cfg.stageId === 3 && cfg.split) c += cfg.split[lane] * STEER.S3_HALF;
      const d = c - this.targetX;
      if (Math.abs(d) <= STEER.ASSIST_BAND && Math.sign(d) === this.moveDir) this.targetX += d * (1 - Math.exp(-dt / STEER.ASSIST_TAU));
    }
    // rearm (v3): once FEVER has been spent (ready false) and is ready again, the held thumb may flick again; the old
    // stroke's samples are dropped so one stroke never fires twice
    if (cfg && cfg.rearmFlick && this.flickUsed) {
      if (!cfg.ready()) this.flickArm = true;
      else if (this.flickArm) { this.flickUsed = false; this.flickArm = false; this.hist = this.hist.slice(-1); }
    }
    const flick = this.flickPending;
    this.flickPending = false;
    void cannonX;
    return { touch: this.down || keyTouch, x: this.targetX, flick };
  }
}

function clamp(v: number, a: number, b: number) { return v < a ? a : v > b ? b : v; }
