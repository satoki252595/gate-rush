// Integrator: boots renderer + UI + audio, runs the fixed-step loop with a presentation clock,
// drives screens, onboarding and persistence, and exposes window.__dbg for tests / the iOS inspector.
import { DT, K, laneCentre, laneOf } from '../sim/sim.js';
import { STAGES } from '../sim/stages.js';
import type { Pick } from '../sim/sim';
import { Session } from './session';
import { Director } from './director';
import { tempoClass, type GameEvent } from './events';
import type { AudioLike, RendererLike, SoundStatus, StartOptions } from './types';
import { InputController } from '../input/input';
import { solveCamera, travelPerU, projectSim, type CameraSolution } from '../render/camera';
import { ARENA } from '../render/palette';
import { createAudio } from '../audio/index';
import { createUI } from '../ui/index';
import { loseReasonText } from '../ui/screens';
import { formatNum } from '../ui/format';
import * as store from './storage';
import * as daily from './daily';
import { notifySafeScreen, registerSW, setReloadGuard } from '../pwa/register';

type UIApi = ReturnType<typeof createUI>;

// ---- onboarding (GDD 7) ----
/** seenHints key set at the player's first real drag (the 「ドラッグでねらう」 hint shows until then, ever) */
const DRAG_DONE = 'dragDone';
/** a touch window at least this tall (CSS px) is letterboxed in landscape instead of showing 「たてにしてね」 */
const TABLET_MIN_H = 600;
/** seenHints keys counting FEVERs the player started by flick / ring tap; the FEVER hint repeats until all 3 are set */
/** a fresh 31-bit sim seed for one attempt (crypto when available) */
function freshSeed(stageId: number): number {
  let r = Math.floor(Math.random() * 0x7fffffff);
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); r = a[0] & 0x7fffffff; } catch { /* Math.random fallback */ }
  return (stageId * 1000 + 17 + r) | 0;
}
const FEVER_SELF = ['feverSelf1', 'feverSelf2', 'feverSelf3'];
const FEVER_HINT_FLICK = 'したに はじく!';
const FEVER_HINT_TAP = 'ゆきだるまを タップ!';
const newHintState = (lane: number, ghost: boolean) => ({
  arrowShown: false, nudgeShown: false, lastLane: lane, laneSince: 0, ghost, x20Arrow: 0,
  /** steering target when the attempt began (a drag = the target moved away from it) */
  dragX0: 0,
  /** FEVER READY / self-start tracking (sim state of the previous frame) */
  ready: false, readyT: 0, feverCount: 0,
});

class Game {
  readonly canvas = document.getElementById('game') as HTMLCanvasElement;
  readonly stageEl = document.getElementById('stage') as HTMLElement;
  readonly appEl = document.getElementById('app') as HTMLElement;
  r: RendererLike;
  audio: AudioLike;
  ui: UIApi;
  input: InputController;
  director: Director;
  ses: Session | null = null;
  opts: StartOptions = { stageId: 1, picks: [] };
  /** sim seed of the current attempt (fresh per attempt, see prepare) */
  seed = 0;
  /** R2: the opening tempo wave (S2-S5 start with one lane already rushing) got its cue this attempt */
  private openCue = false;
  /** R2.2: end time (s, performance clock) of a play-time ghost-thumb animation */
  private ghostUntil = 0;
  sol: CameraSolution = solveCamera(375, 549, 0);
  W = 375; H = 549; safeTop = 0;
  mode: 'title' | 'select' | 'play' | 'paused' | 'hidden' | 'result' = 'title';
  private acc = 0;
  private last = 0;
  private events: GameEvent[] = [];
  private endAt = -1;
  private endShown = false;
  private stageClock = 0;
  private hintState = newHintState(-1, true);
  /** B6: stage 1 waits for the player's first touch of the attempt (no sim ticks, no auto-fire); intro + music still run */
  private holdForTouch = false;
  private flash = [0, 0, 0, 0];
  private jpCount = [0, 1, 2, 3].map(() => ({ v: 0, shown: 0, until: 0, sold: 0 }));
  private fpsAcc = { n: 0, t: 0, fps: 60 };
  private wasPlayingBeforeHide = false;
  private regenHinted = false;
  private labelsCleared = false;
  private standLane = 0;

  constructor(makeRenderer: (c: HTMLCanvasElement) => RendererLike) {
    this.r = makeRenderer(this.canvas);
    this.audio = createAudio() as unknown as AudioLike;
    this.ui = createUI({
      labels: document.getElementById('labels') as HTMLElement,
      hud: document.getElementById('hud') as HTMLElement,
      screens: document.getElementById('screens') as HTMLElement,
    });
    this.input = new InputController(this.stageEl);
    this.director = new Director(this.r, this.audio, {
      pop: (text, x, z, style) => { const p = this.r.project(x, 1.2, z); this.ui.labels.pop(text, p.x, p.y, style); },
      banner: (text, style, dur) => this.ui.labels.banner(text, style, dur),
      jackpotCount: (lane, total) => { const c = this.jpCount[lane]; c.v = total; c.until = performance.now() / 1000 + 2.2; },
      laneFlash: (lane) => { this.flash[lane] = performance.now() / 1000 + 0.3; },
      heartPop: () => {},
      edgePulse: (color) => this.r.fx.flash(color === 'red' ? 'rgba(229,53,43,0.35)' : 'rgba(255,201,60,0.3)', 0.4),
      // the FEVER teaching hint is driven by updateOnboarding on EVERY READY (until 3 self-started FEVERs), not once
      firstFeverReady: () => {},
      lanePop: (text, lane, style) => {
        const f = Math.min(this.r.drawnFront(lane), K.RIM);
        const p = this.r.project(laneCentre(lane), 1.2, f);
        const hw = this.ui.labels.measure(`pop-${style}`, text).w * 0.6 + 4; // keep the whole word on screen (lane 4 is at the edge)
        this.ui.labels.pop(text, Math.max(hw, Math.min(this.W - hw, p.x)), p.y, style);
      },
      lineFly: (lane, z, cost) => {
        const from = this.r.project(laneCentre(lane), 0.3, z);
        // R2.2: the heart (and its caption above it) starts above the lane's count pill, never on it
        const pill = this.stageEl.querySelector(`[data-pill="${lane}"]:not(.is-hidden)`) as HTMLElement | null;
        if (pill) { const pr = pill.getBoundingClientRect(), sr0 = this.stageEl.getBoundingClientRect(); if (pr.height > 0) from.y = Math.min(from.y, pr.top - sr0.top - 20); }
        // fly to the heart that was just lost (the first empty pip), else the middle of the hearts
        const hearts = this.stageEl.querySelector('[data-hud="hearts"]') as HTMLElement | null;
        const sr = this.stageEl.getBoundingClientRect();
        let tx = 40, ty = 26;
        if (hearts) {
          const pips = hearts.children;
          const idx = Math.max(0, Math.min(pips.length - 1, Math.ceil((this.ses?.s.hearts ?? 1) - 1e-9)));
          const r = ((pips[idx] as HTMLElement | undefined) ?? hearts).getBoundingClientRect();
          tx = r.left + r.width / 2 - sr.left; ty = r.top + r.height / 2 - sr.top;
        }
        // R2.1: the reason rides with the heart (a separate lane pop had no free slot next to the pill on lane 4)
        this.ui.labels.fly(`-${cost}`, from.x, from.y, tx, ty, 'とっぱ!');
      },
      soldOut: (lane, delay) => { const c = this.jpCount[lane]; const t = performance.now() / 1000 + delay; c.sold = t; c.until = Math.min(c.until, t); },
    });
    this.input.onFever = () => {};
    this.input.onFirstTouch = () => {
      this.hintState.ghost = false; this.ui.labels.ghostThumb({ mode: 'off' });
      if (this.hintTimers.start != null) { delete this.hintTimers.start; this.ui.labels.hint('start', { x: 0, y: 0, visible: false }); }
    };
    // After a phone call / Siri / Control Centre (or a failed music load) any touch brings the sound back: the
    // playfield through the input hook, every other screen area (title, select, result, overlays) through a
    // capture-phase pointerup on #app. unlock() is idempotent and must run synchronously inside the gesture.
    const gestureUnlock = () => { if (this.audio.status === 'off') this.audio.unlock(); };
    this.input.onGesture = gestureUnlock;
    this.appEl.addEventListener('pointerup', gestureUnlock, { capture: true, passive: true });
    this.audio.onStatus((s) => this.onSound(s));
    this.bindLayout();
    this.bindVisibility();
  }

  // ---------------- layout ----------------
  private bindLayout(): void {
    const re = () => this.layout();
    window.addEventListener('resize', re);
    window.addEventListener('orientationchange', () => setTimeout(re, 120));
    window.visualViewport?.addEventListener('resize', re);
    window.visualViewport?.addEventListener('scroll', re);
    this.layout();
  }

  private safeTopPx(): number {
    let probe = document.getElementById('safe-probe');
    if (!probe) {
      probe = document.createElement('div');
      probe.id = 'safe-probe';
      probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;padding-top:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
      document.body.appendChild(probe);
    }
    return parseFloat(getComputedStyle(probe).paddingTop) || 0;
  }

  layout(): void {
    const vv = window.visualViewport;
    const vw = Math.round(vv ? vv.width : window.innerWidth);
    const vh = Math.round(vv ? vv.height : window.innerHeight);
    this.appEl.style.width = vw + 'px';
    this.appEl.style.height = vh + 'px';
    this.appEl.style.top = (vv ? vv.offsetTop : 0) + 'px';
    this.W = Math.min(vw, 480);
    this.H = vh;
    this.safeTop = this.safeTopPx();
    this.sol = solveCamera(this.W, this.H, this.safeTop);
    this.r.resize(this.W, this.H, this.safeTop);
    this.input.setTravel(travelPerU(this.sol));
    // lane-clock bar columns: lane edges projected at the rim row
    const cols = [0, 1, 2, 3].map((i) => {
      const a = projectSim(this.sol, -6 + 3 * i, 0, K.RIM), b = projectSim(this.sol, -3 + 3 * i, 0, K.RIM);
      return { x0: a.x, x1: b.x };
    });
    this.ui.hud.setColumns?.(cols);
    this.checkOrientation(vw, vh);
  }

  private landscape = false;
  /** Portrait-only game (QA C12; the manifest also says "orientation": "portrait"). A touch-first device held
   *  sideways (width > height) gets the full-window 「たてにしてね」 overlay; a running stage is paused exactly like the
   *  menu does (sim stops, audio ducked) and is found on the pause screen when the phone is upright again (the
   *  player taps つづける). Desktop windows (fine pointer) are left alone. */
  private checkOrientation(vw: number, vh: number): void {
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    // A wide TOUCH screen whose height still fits the portrait column (iPad in landscape: >= 600 px tall) is letterboxed
    // instead of blocked: the game draws its centred max-480 px column. Phones held sideways are short (< 600 px).
    const land = touch && vw > vh && vh < TABLET_MIN_H;
    if (land === this.landscape) return;
    this.landscape = land;
    if (land && this.mode === 'play') this.pause();
    this.ui.screens.rotate?.(land);
  }

  // ---------------- visibility / audio ----------------
  private bindVisibility(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.onHidden();
        // R2.2: input is off while the stage is interrupted, so a tap on the resume overlay (or a key) can never count as
        // the first touch of a held stage
        if (this.mode === 'play') { this.wasPlayingBeforeHide = true; this.mode = 'hidden'; this.input.release(); this.input.enabled = false; }
      } else {
        this.audio.onVisible();
        if (this.mode === 'hidden') {
          this.ui.screens.resume(() => {
            this.audio.unlock();
            this.mode = 'play';
            this.input.enabled = true;
            this.last = performance.now();
          });
        }
      }
    });
    window.addEventListener('pagehide', () => this.audio.onHidden());
  }

  private onSound(s: SoundStatus): void {
    this.ui.hud.setSound?.(s);
  }

  toggleSound(): void {
    const wasOff = this.audio.status === 'off';
    this.audio.unlock();
    // a tap on the "?" (not running) icon means "sound on"; otherwise toggle the saved mute flag
    const muted = wasOff ? false : !store.load().mute;
    this.audio.setMuted(muted);
    store.update((d) => { d.mute = muted; });
    this.ui.hud.setSound?.(this.audio.status);
  }

  // ---------------- flow ----------------
  start(): void {
    // a new deploy's service worker never reloads a stage in progress: only menus / the result screen are safe
    // (pause and the 'hidden' resume overlay keep the stage, so they are not)
    setReloadGuard(() => this.mode === 'title' || this.mode === 'select' || this.mode === 'result');
    registerSW();
    const save = store.load();
    this.audio.setMuted(!!save.mute);
    // the stage is pre-built and rendered behind the title (title fades over it)
    this.prepare({ stageId: this.firstStage(), picks: [] });
    this.showTitle();
    document.getElementById('boot')?.remove();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  private firstStage(): number {
    const s = store.load();
    for (let i = 0; i < 5; i++) if (!s.stars[i]) return i + 1;
    return 1;
  }

  showTitle(): void {
    this.mode = 'title';
    notifySafeScreen();
    this.ui.hud.show(false);
    const save = store.load();
    this.ui.screens.title({
      stars: save.stars, hats: save.hats, streak: daily.streakToday(save),
      firstLaunch: !save.audioHintSeen,
      onTap: () => {
        this.audio.unlock();
        this.audio.sfx('game_start');
        this.audio.startMusic();
        const anyStars = save.stars.some((x: number) => x > 0);
        if (!anyStars) this.begin(); else this.showSelect();
        // the first-launch sound line was already shown on the title (GDD 14.5); do not repeat it over the field (R1)
        if (!save.audioHintSeen) store.update((d) => { d.audioHintSeen = true; });
        // GDD 14.5: if the context still is not running after the tap, say so and keep the "?" icon
        setTimeout(() => { if (this.audio.status === 'off') this.ui.screens.toast('タップで おとを ON'); }, 700);
      },
    });
  }

  showSelect(): void {
    this.mode = 'select';
    notifySafeScreen();
    this.clearOnboarding();
    this.ui.hud.show(false);
    this.ses = null;
    const save = store.load();
    const today = daily.todayConfig();
    this.ui.screens.stageSelect({
      save, // R2 A3: the whole save (star condition bits -> 「つぎの★」 on the stage cards)
      stars: save.stars, bestTime: save.bestTime, hats: save.hats, hat: save.hat ?? -1,
      daily: { stage: today.stage, pick: today.pick, best: daily.bestToday(save), streak: daily.streakToday(save), unlocked: save.stars[0] > 0 },
      onStage: (id: number) => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.audio.startMusic(); this.prepare({ stageId: id, picks: [] }); this.begin(); },
      onDaily: () => {
        this.audio.unlock(); this.audio.sfx('ui_tap'); this.audio.startMusic();
        this.prepare({ stageId: today.stage, picks: today.pick ? [today.pick as Pick] : [], seed: today.seed, daily: today.date });
        this.begin();
      },
      onHat: (h: number) => { store.update((d) => { d.hat = h; }); this.audio.sfx('ui_tap'); },
      onBack: () => { this.audio.unlock(); this.showTitle(); },
    });
  }

  /** Build the stage (renderer + sim) without starting the clock. */
  prepare(o: StartOptions): void {
    this.opts = o;
    const save = store.load();
    this.r.setStage(o.stageId, STAGES[o.stageId as 1], save.hat ?? -1);
    // R2: every attempt gets a fresh sim seed (the per-run horde schedule must not be memorisable); the Daily keeps
    // its date seed and test helpers may pin one
    this.seed = o.seed ?? freshSeed(o.stageId);
    this.ses = new Session(o.stageId, o.picks, this.seed);
    this.director.reset();
    this.openCue = false;
    this.ui.labels.clear(); // stale wall/jackpot labels from the previous stage
    this.labelsCleared = false;
    this.endAt = -1; this.endShown = false; this.stageClock = 0; this.acc = 0; this.regenHinted = false;
    this.jpCount.forEach((c) => { c.v = 0; c.shown = 0; c.until = 0; c.sold = 0; });
    const p = STAGES[o.stageId as 1];
    this.input.configure({
      travelPerU: travelPerU(this.sol), stageId: o.stageId, split: p.split,
      cannonPx: () => { const c = this.ses ? this.ses.s.cannon.x : 0; const q = this.r.project(c, 0.8, 0); return { x: q.x, y: q.y }; },
      ready: () => !!this.ses && !this.ses.s.fever.active && this.ses.s.meter >= this.ses.s.meterCap,
      pageH: () => this.H, pageW: () => this.W,
    }, p.startX);
    this.input.enabled = false;
    this.hintState = newHintState(laneOf(p.startX), o.stageId === 1);
    this.holdForTouch = false;
    this.ui.hud.setTheme?.(o.stageId);
    this.ui.hud.update(this.hudState());
  }

  /** Start the prepared stage. R2.1: EVERY stage (retry, next, Daily included) holds the sim - no ticks, no tempo
   *  clock, no auto-fire - until the first touch of the attempt, like stage 1 since R1; the intro camera, the banner and
   *  the opening-rush cue still play. `hold: false` exists only for the __dbg test helper (old behaviour, S2-S5). */
  begin(o: { hold?: boolean } = {}): void {
    if (!this.ses) this.prepare(this.opts);
    this.ui.screens.hideAll?.();
    this.ui.hud.show(true);
    this.mode = 'play';
    this.input.enabled = true;
    this.input.touchedOnce = false;
    this.audio.startMusic();
    this.r.fx.intro?.(1.4);
    this.last = performance.now();
    this.hintState.dragX0 = this.input.targetX;
    if (o.hold ?? true) {
      // B6 / R2.1: the attempt waits for the first touch (a player still reading must not lose); the ghost thumb invites
      // it. Stage 1, B7: 「ドラッグでねらう」 only until the first drag ever; other stages: 「タッチで スタート」 while held.
      // Both lines sit in the fort band left of the ghost.
      this.holdForTouch = true;
      this.hintState.ghost = true;
      const dragHint = this.opts.stageId === 1 && !store.load().seenHints?.[DRAG_DONE];
      const startHint = this.opts.stageId !== 1;
      this.ui.labels.ghostThumb({ mode: 'press-drag', fromX: dragHint || startHint ? 0.73 * this.W : 0.5 * this.W, y: 0.88 * this.H });
      if (dragHint) this.showHint('drag', 'ドラッグでねらう', 1e9, undefined, false);
      if (startHint) this.showHint('start', 'タッチで スタート', 1e9, undefined, false);
    }
    // R2.2: the dig hint belongs to play: on a held stage it starts (4 s) at the first touch, never next to the start line
    if (this.opts.stageId === 2 && !this.holdForTouch) this.showHint('dig', 'ほって あけよう', 4, 'shovel');
    if (this.opts.stageId === 5) this.audio.sfx('boss_roar');
    const names: Record<number, string> = { 1: 'まきば', 2: 'もりのみち', 3: 'こおりのどうくつ', 4: 'オーロラのよる', 5: 'あかいとりで' };
    this.ui.labels.banner(`${this.opts.daily ? 'デイリー ' : ''}ステージ${this.opts.stageId} ${names[this.opts.stageId]}`, 'stage', 1.4);
  }

  pause(): void {
    if (this.mode !== 'play') return;
    this.mode = 'paused';
    this.input.release();
    // R2.2: input is off while paused: a tap on the dim backdrop or Space / arrows / A / D must not count as the first
    // touch of a held stage (after つづける the stage would run with no finger down)
    this.input.enabled = false;
    this.audio.setPaused(true);
    this.ui.screens.pause({
      sound: this.audio.status,
      credits: this.creditLines(),
      onResume: () => { this.audio.unlock(); this.audio.setPaused(false); this.ui.screens.hideAll?.(); this.mode = 'play'; this.input.enabled = true; this.last = performance.now(); },
      onRetry: () => { this.audio.unlock(); this.audio.setPaused(false); this.prepare(this.opts); this.begin(); },
      onSelect: () => { this.audio.unlock(); this.audio.setPaused(false); this.showSelect(); },
      onSound: () => this.toggleSound(),
    });
  }

  /** Compact pause-menu credits (the screen adds a link to ./credits.html with sources, licence links and changes).
   *  CC BY items keep title + author + licence (grouped by author, music first as the manifest lists it); CC0
   *  samples need no attribution and are credited as one 「こうかおん」 line. */
  private creditLines(): { title: string; author: string; licence: string }[] {
    const all = this.audio.credits();
    const byAuthor = new Map<string, { titles: string[]; licence: string }>();
    for (const c of all.filter((x) => !/^CC0/i.test(x.licence))) {
      const k = `${c.author}|${c.licence}`;
      const g = byAuthor.get(k) ?? { titles: [], licence: c.licence };
      g.titles.push(c.title);
      byAuthor.set(k, g);
    }
    const out = [...byAuthor.entries()].map(([k, g]) => ({ title: g.titles.join(' / '), author: k.slice(0, k.lastIndexOf('|')), licence: g.licence }));
    const cc0 = all.filter((x) => /^CC0/i.test(x.licence));
    if (cc0.length) out.push({ title: 'こうかおん', author: [...new Set(cc0.map((c) => c.author))].join(', '), licence: [...new Set(cc0.map((c) => c.licence))].join(' / ') });
    return out;
  }

  /** remove ghost thumb + hints (result screens, leaving a stage) */
  private clearOnboarding(): void {
    this.ui.labels.ghostThumb({ mode: 'off' });
    for (const k of ['drag', 'start', 'dig', 'flick', 'regen', 'x20', 'div', 'stand', 'line']) this.ui.labels.hint(k, { x: 0, y: 0, visible: false });
    this.hintTimers = {};
  }

  /** once = a one-time hint keyed by id in seenHints; once=false = the caller decides (drag: until the first drag ever,
   *  FEVER: every READY until the player started FEVER 3 times) */
  private showHint(id: string, text: string, secs: number, icon?: string, once = true) {
    if (once) {
      const save = store.load();
      if (save.seenHints && save.seenHints[id]) return;
      store.update((d) => { d.seenHints = { ...(d.seenHints || {}), [id]: true }; });
    }
    this.hintTimers[id] = secs;
    this.hintText[id] = { text, icon };
  }
  private feverSelfCount(): number {
    const seen = store.load().seenHints || {};
    return FEVER_SELF.filter((k) => seen[k]).length;
  }
  private hintTimers: Record<string, number> = {};
  private hintText: Record<string, { text: string; icon?: string }> = {};
  private hintW = new Map<string, number>();
  /** laid-out width of a hint bubble (measured once per text from the DOM; `guess` until it has been laid out) */
  /** R1: hint bubbles take a free slot on the label board (never over gate/jackpot plates, pills or pops).
   *  The bubble hangs ~52 px above its anchor (40 px box). Hidden when no slot is free. */
  /** `maxCy`: lowest allowed centre of the reserved box (R2.2: field hints stay above the fort band, which belongs to the
   *  start / drag / FEVER / line / sound lines and the ghost hand) */
  private placeHint(k: string, x: number, anchorY: number, text: string, icon: string | undefined, w: number, maxCy?: number): void {
    const L = this.ui.labels, h = 52; // reserved box covers the 40 px bubble plus its tail gap
    const cl = (v: number): number => Math.max(w / 2 + 6, Math.min(this.W - w / 2 - 6, v)); // candidates already on screen: the board reserves what is drawn
    const y1 = Math.max(0.2 * this.H, Math.min(this.H - h / 2, maxCy ?? Infinity));
    const q = L.board.place(cl(x), Math.min(anchorY - 26, y1), w + 4, h, { y0: 0.2 * this.H, y1, pad: 10, xs: [cl(x), cl(x + w * 0.6), cl(x - w * 0.6)] }, 1);
    if (!q) { L.hint(k, { x: 0, y: 0, visible: false }); return; }
    L.hint(k, { x: Math.max(w / 2 + 6, Math.min(this.W - w / 2 - 6, q.x)), y: q.y + 26, text, icon, visible: true });
  }

  private hintWidth(id: string, text: string, guess: number): number {
    const key = id + '|' + text;
    const w = this.hintW.get(key);
    if (w) return w;
    const el = document.querySelector(`[data-hint="${id}"] .gr-hint-in`) as HTMLElement | null;
    if (el && el.textContent === text && el.offsetWidth > 0) { this.hintW.set(key, el.offsetWidth); return el.offsetWidth; }
    return guess;
  }

  // ---------------- main loop ----------------
  private frame(tNow: number): void {
    requestAnimationFrame((t) => this.frame(t));
    let dt = (tNow - this.last) / 1000;
    this.last = tNow;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    this.fpsAcc.n++; this.fpsAcc.t += dt;
    if (this.fpsAcc.t >= 1) { this.fpsAcc.fps = this.fpsAcc.n / this.fpsAcc.t; this.fpsAcc.n = 0; this.fpsAcc.t = 0; }
    const ses = this.ses;
    const playing = this.mode === 'play' && !!ses;
    this.director.update(playing || this.mode === 'result' ? dt : 0);
    if (playing && ses) {
      const scale = this.director.timeScale();
      // B6 guard: the held stage-1 sim starts on the first touch of the attempt (ticks resume from t = 0)
      if (this.holdForTouch && this.input.touchedOnce) {
        this.holdForTouch = false; this.acc = 0;
        if (this.opts.stageId === 2) this.showHint('dig', 'ほって あけよう', 4, 'shovel');
      }
      if (!this.holdForTouch) this.acc += dt * scale;
      let ticks = 0;
      while (this.acc >= DT && ticks < 8) {
        this.acc -= DT; ticks++;
        const inp = this.input.frame(DT, ses.s.cannon.x);
        this.events.length = 0;
        ses.tick(inp, this.events);
        for (const e of this.events) this.onEvent(e);
        if (ses.over) { this.acc = 0; break; }
      }
      if (this.acc > DT) this.acc = DT;
      this.stageClock += dt;
      // R2: the opening wave is not announced by the sim (it runs from t = 0), so once the 1.4 s intro camera is over it
      // gets the same cue as every later wave: horn + 「はやいぞ!」 over the lane that already rushes. R2.1: on the intro
      // clock, so a player who looks before the first touch (the stage holds) is told where the rush is
      if (!this.openCue && ses.s.p.tempo && this.stageClock >= 1.5 && !ses.over) {
        this.openCue = true;
        const rush = [0, 1, 2, 3].filter((i) => !ses.s.lanes[i].cleared && tempoClass(ses.s.tmAct[i]) === 1);
        const sleep = [0, 1, 2, 3].filter((i) => !ses.s.lanes[i].cleared && tempoClass(ses.s.tmAct[i]) === 2);
        if (rush.length) this.onEvent({ type: 'tempoAnnounce', rush, sleep, next: 0 });
      }
      this.updateOnboarding(dt);
    }
    if (ses) {
      const alpha = playing ? Math.min(1, this.acc / DT) : 1;
      const v = ses.buildView(alpha, this.director.faceState(ses.firing), this.director.timeScale());
      v.playing = playing;
      this.director.danger = playing && v.lanes.some((l) => !l.cleared && l.tier === 2);
      this.director.heartsLow = ses.s.hearts <= 2;
      this.director.ready = playing && v.ready;
      this.director.regen = playing && v.lanes.some((l) => l.regen);
      this.r.render(v, dt);
      if (ses.over) { if (!this.labelsCleared) { this.labelsCleared = true; this.ui.labels.clear(); this.clearOnboarding(); } }
      else if (playing || this.mode === 'paused' || this.mode === 'hidden') this.updateLabels();
      this.ui.hud.update(this.hudState());
      if (playing) this.audio.update(dt, { fever: ses.s.fever.active, danger: ses.s.hearts <= 2 || [0, 1, 2, 3].some((i) => !ses.s.lanes[i].cleared && ses.tb(i) < 6) });
    }
    // end-of-stage sequencing
    if (ses && ses.over && this.mode === 'play') {
      if (this.endAt < 0) this.endAt = performance.now() / 1000 + (ses.s.win ? 1.4 : 1.6);
      else if (!this.endShown && performance.now() / 1000 >= this.endAt) this.showResult();
    }
  }

  private onEvent(e: GameEvent): void {
    this.director.handle(e);
    if (e.type === 'div' && this.opts.stageId === 3) this.showHint('div', '÷2 は さけよう', 2.5);
    // M3 one-time hints: the first LAST STAND of a lane that can rally, and the first entry cost (S4 / S5)
    if (e.type === 'lastStandEnter' && e.canRally) { this.standLane = e.lane; this.showHint('stand', 'うちつづけて!', 3.5, 'hand'); }
    if (e.type === 'lineBreak') this.showHint('line', 'せんを こえると ♥-1', 4, 'none');
    if (e.type === 'redPop' && this.opts.stageId === 5 && !this.regenHinted && (e.lane === 1 || e.lane === 2)) { this.regenHinted = true; this.showHint('regen', 'かいふく中', 3); }
  }

  private updateOnboarding(dt: number): void {
    const ses = this.ses!;
    const s = ses.s, hs = this.hintState;
    // first drag ever: the steering target moved away from where the attempt began -> never show the drag line again
    if (this.hintTimers.drag != null && this.hintTimers.drag > 0.6 && Math.abs(this.input.targetX - hs.dragX0) > 0.4) {
      this.hintTimers.drag = Math.min(this.hintTimers.drag, 0.6);
      if (!store.load().seenHints?.[DRAG_DONE]) store.update((d) => { d.seenHints = { ...(d.seenHints || {}), [DRAG_DONE]: true }; });
    }
    // FEVER teaching (A4): on every READY until the player has started FEVER by flick / ring tap 3 times (saved).
    // A FEVER that starts before the 8 s auto-fire was the player's own.
    const ready = !s.fever.active && s.meter >= s.meterCap;
    if (s.fever.count > hs.feverCount) {
      if (hs.readyT < K.FEVER_AUTO - 0.3) {
        const n = this.feverSelfCount();
        if (n < FEVER_SELF.length) store.update((d) => { d.seenHints = { ...(d.seenHints || {}), [FEVER_SELF[n]]: true }; });
      }
      if (this.hintTimers.flick != null) this.hintTimers.flick = 0;
    } else if (ready && !hs.ready && this.feverSelfCount() < FEVER_SELF.length) {
      this.showHint('flick', FEVER_HINT_FLICK, K.FEVER_AUTO + 1, 'down', false);
    }
    if (!ready && this.hintTimers.flick != null) this.hintTimers.flick = 0;
    hs.ready = ready; hs.readyT = ready ? s.readyT : 0; hs.feverCount = s.fever.count;
    for (const k of Object.keys(this.hintTimers)) {
      this.hintTimers[k] -= dt;
      if (this.hintTimers[k] <= 0) { delete this.hintTimers[k]; this.ui.labels.hint(k, { x: 0, y: 0, visible: false }); }
    }
    if (this.opts.stageId !== 1) return;
    const t = ses.s.t;
    // ~4 s: bouncing arrow on the open x20 (L3), once
    if (!this.hintState.arrowShown && t >= 4) { this.hintState.arrowShown = true; this.hintState.x20Arrow = 3; }
    // nudge: stayed in one lane > 10 s while another lane is amber -> ghost drag to it (no text)
    const lane = laneOf(ses.s.cannon.x);
    if (lane !== this.hintState.lastLane) { this.hintState.lastLane = lane; this.hintState.laneSince = t; }
    if (!this.hintState.nudgeShown && t - this.hintState.laneSince > 10) {
      let target = -1, best = 1e9;
      for (let i = 0; i < 4; i++) { const tb = ses.tb(i); if (i !== lane && !ses.s.lanes[i].cleared && tb <= 14 && tb < best) { best = tb; target = i; } }
      if (target >= 0) {
        this.hintState.nudgeShown = true;
        const a = this.r.project(laneCentre(lane), 0, 0), b = this.r.project(laneCentre(target), 0, 0);
        this.ui.labels.ghostThumb({ mode: 'drag-to', fromX: a.x, toX: b.x, y: 0.88 * this.H });
        this.ghostUntil = performance.now() / 1000 + 2.6; // R2.2: the silent-sound line waits while the ghost runs in the fort band
        setTimeout(() => { if (!this.hintState.ghost) this.ui.labels.ghostThumb({ mode: 'off' }); }, 2600);
      }
    }
  }

  // ---------------- world labels: one reserved slot per label (QA C10) ----------------
  // The numeral plates (gate row + jackpot) are projected from the renderer each frame and reserved on the slot
  // board first; then wall HP, lane counts, the jackpot counter and the chain label take the free spot nearest to
  // where they want to be. Pops (spawned by the director) are placed against the same board; banners use the band
  // between the lane clock and the first plate. No DOM reads: label sizes come from the labels' size cache.

  /** Screen rect of a numeral plate centred at (x, y, simZ), w x h u, leaning back like render/models/gate.ts
   *  (PLATE_TILT -0.62 rad, quad 0.08 u in front of its slab; display z = -0.7 x sim z). */
  private plateRect(x: number, y: number, z: number, w: number, h: number): [number, number, number, number] {
    const c = 0.81388, s = -0.58104; // cos / sin of PLATE_TILT
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let k = 0; k < 4; k++) {
      const lx = (k & 2 ? 0.5 : -0.5) * w, ly = (k & 1 ? 0.5 : -0.5) * h;
      const p = this.r.project(x + lx, y + ly * c - 0.08 * s, z - (ly * s + 0.08 * c) / 0.7);
      if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
    }
    return [x0, y0, x1, y1];
  }

  /** gate-row plate rects (4) + the jackpot plate with its charge coins (or null), in CSS px */
  plateRects(): { gates: [number, number, number, number][]; jp: [number, number, number, number] | null; jpLane: number } {
    const p = STAGES[this.opts.stageId as 1];
    const v = this.ses?.view;
    const gates = [0, 1, 2, 3].map((i) => {
      const lc = laneCentre(i);
      // punch scale (x1.14 for 90 ms) is covered by a 4 % margin + the board padding
      if (p.gateType === 'moving') return this.plateRect(lc, 0.6, K.GATE_Z - 1.0 / 0.7, 2.18 * 1.04, 0.92 * 1.04); // rail sign
      if (p.gateType === 'split') return this.plateRect(lc + 0.03, 1.8, K.GATE_Z - 0.12 / 0.7, 2.9 * 1.04, 1.16 * 1.04); // good plate + ÷2 board
      return this.plateRect(v ? v.lanes[i].gateX : lc, 1.8, K.GATE_Z - 0.12 / 0.7, 2.78 * 1.04, 1.16 * 1.04);
    });
    let jp: [number, number, number, number] | null = null;
    const jpLane = p.jp ? p.jp.lane : -1;
    if (p.jp) {
      const lc = laneCentre(p.jp.lane), z = p.jp.z;
      const a = this.plateRect(lc, 1.34, z - 0.16 / 0.7, 2.95 * 1.06, 1.24 * 1.06);
      // charge coins: rows of <= 10 above the arch (render/models/gate.ts layoutCoins)
      const n = Math.max(1, p.jp.ch), per = Math.min(n, 10), rows = Math.ceil(n / per), sp = n > 10 ? 0.3 : 0.48;
      const b = this.plateRect(lc, 2.62 + (rows - 1) * 0.17, z + 0.05 / 0.7, (per - 1) * sp + 0.5, (rows - 1) * 0.34 + 0.5);
      jp = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
    }
    return { gates, jp, jpLane };
  }

  private labPrev = new Map<string, { x: number; y: number }>();
  private labSes: Session | null = null;

  private updateLabels(): void {
    const ses = this.ses!, v = ses.view, L = this.ui.labels, now = performance.now() / 1000;
    const B = L.board, W = this.W, H = this.H;
    if (this.labSes !== ses) { this.labSes = ses; this.labPrev.clear(); }
    const prev = this.labPrev;
    const keep = (k: string, q: { x: number; y: number } | null): void => { if (q) prev.set(k, q); else prev.delete(k); };
    // bands: below the lane clock + cannon marker (HUD 3.5: clock centred at 14 %, 22 px, marker hangs 8 px below)
    // and above the thumb band (GDD 3.4: bottom 25 % is the thumb's)
    const top = this.safeTop + 0.14 * H + 21, bottom = 0.76 * H;
    const plates = this.plateRects();
    let platesTop = 1e9, gateBottom = -1e9, gateTop = 1e9;
    B.reset();
    for (const g of plates.gates) {
      B.add(g[0], g[1], g[2], g[3], 0);
      platesTop = Math.min(platesTop, g[1]); gateTop = Math.min(gateTop, g[1]); gateBottom = Math.max(gateBottom, g[3]);
    }
    const jr = plates.jp;
    if (jr) { B.add(jr[0], jr[1], jr[2], jr[3], 0); platesTop = Math.min(platesTop, jr[1]); }
    // the cannon (and its hat) is not a label slot either
    const cx = v.cannonX;
    const ca = this.r.project(cx - 0.95, 0.8, 0), cb = this.r.project(cx + 0.95, 0.8, 0);
    const cTop = this.r.project(cx, 2.1, 0).y, cBase = this.r.project(cx, 0, -0.7).y;
    B.add(ca.x, cTop, cb.x, cBase, 0);
    L.frame({ top, bottom, bannerTop: top + 2, bannerBottom: platesTop - 4 });
    const band = (hh: number, y0 = top, y1 = bottom): { y0: number; y1: number } => ({ y0: y0 + hh / 2, y1: Math.max(y0 + hh / 2, y1 - hh / 2) });

    // 0) jackpot counter (0 -> total) and then a small SOLD OUT stamp, just below the jackpot plate. R2 B7: placed FIRST
    //    (right after the plates): the lane pills used to take that spot as the fronts were slammed back, which pushed
    //    the +999 over a pill and made the stamp hop sideways 0.8 lane widths; now the pills slide around it.
    for (let i = 0; i < 4; i++) {
      const lv = v.lanes[i];
      if (!lv.jp) continue;
      const c = this.jpCount[i], key = `j${i}`;
      const counting = now < c.until;
      const sold = !counting && c.sold > 0 && now >= c.sold && now < c.sold + 1.6;
      if (!counting && !sold) { L.jackpot(i, { x: 0, y: 0, text: '', visible: false }); keep(key, null); continue; }
      const text = sold ? 'SOLD OUT' : `+${Math.max(0, Math.round(c.v))}`;
      const sz = L.measure(sold ? 'sold' : 'jp', text);
      const lc = this.r.project(laneCentre(i), 0, lv.jp.z);
      const lw = Math.abs(this.r.project(laneCentre(i) + 3, 0, lv.jp.z).x - lc.x);
      const y = (jr && i === plates.jpLane ? jr[3] : lc.y) + sz.h / 2 + 4;
      const at = B.place(lc.x, y, sz.w, sz.h, { ...band(sz.h, top, gateTop), xs: [lc.x, lc.x + 0.8 * lw, lc.x - 0.8 * lw], prev: prev.get(key), pad: 4, maxShift: 140 });
      keep(key, at);
      L.jackpot(i, { x: at ? at.x : 0, y: at ? at.y : 0, text, visible: !!at, sold });
    }

    // 1) wall HP: one pill per lane (the wall being dug; double walls show the next one after the first breaks),
    //    on the wall's face, slid below the jackpot plate when they would touch
    for (let i = 0; i < 4; i++) {
      const lv = v.lanes[i];
      let pick = -1;
      for (let wi = 0; wi < lv.walls.length; wi++) { const w = lv.walls[wi]; if (w.hp > 0 && w.live) { pick = wi; break; } }
      if (pick < 0) for (let wi = 0; wi < lv.walls.length; wi++) if (lv.walls[wi].hp > 0) { pick = wi; break; }
      for (let wi = 0; wi < lv.walls.length; wi++) {
        const w = lv.walls[wi], key = `w${i}${wi}`;
        if (wi !== pick || lv.cleared) { L.wall(i * 2 + wi, { x: 0, y: 0, hp: w.hp, hp0: w.hp0, visible: false }); keep(key, null); continue; }
        const hp = Math.ceil(w.hp);
        const sz = L.measure('wall', formatNum(hp));
        const q = this.r.project(laneCentre(i), 0.55, w.z);
        const at = B.place(q.x, q.y, sz.w, sz.h, { ...band(sz.h), prev: prev.get(key), pad: 3 }) ?? { x: q.x, y: q.y };
        keep(key, at);
        L.wall(i * 2 + wi, { x: at.x, y: at.y, hp, hp0: w.hp0, visible: true, overrun: !w.live });
      }
    }

    // 2) lane counts, nearest front first: on the floor just in front of the front rank; when that spot is a plate
    //    (or another label) the pill slides above the front rank / past the plate and stays on that side
    const order = [0, 1, 2, 3].sort((a, b) => this.r.drawnFront(a) - this.r.drawnFront(b));
    for (const i of order) {
      const lv = v.lanes[i], key = `p${i}`;
      if (lv.cleared) { L.lanePill(i, { x: 0, y: 0, value: 0, visible: false }); keep(key, null); continue; }
      const fzc = Math.min(this.r.drawnFront(i), K.RIM);
      const value = Math.ceil(lv.m);
      const sz = L.measure('pill', formatNum(value));
      const q = this.r.project(laneCentre(i), 0, fzc - 0.35);
      const at = B.place(q.x, q.y + 17, sz.w, sz.h, { ...band(sz.h), prev: prev.get(key), pad: lv.regen || (lv.ls && lv.canRally) ? 9 : 4 })
        ?? { x: q.x, y: q.y + 17 };
      keep(key, at);
      L.lanePill(i, { x: at.x, y: at.y, value, visible: true, flash: now < this.flash[i], regen: lv.regen, ls: lv.ls && lv.canRally, rally: lv.rally, rallied: lv.rallied });
    }

    // 4) chain label of the fed lane: beside the stream (next to the cannon, between the gate row and the cannon),
    //    never on the gate row
    for (let i = 0; i < 4; i++) {
      const lv = v.lanes[i], key = `c${i}`;
      const fed = i === v.activeLane && v.firing && !lv.cleared && lv.f > K.GATE_Z;
      if (!fed) { L.chain(i, { x: 0, y: 0, text: '', visible: false }); keep(key, null); continue; }
      const rate = Math.round(ses.s.fr * (v.fever ? 1.5 : 1) * lv.N);
      const text = v.fever ? `FEVER +${rate}/s` : `+${rate}/s`;
      const sz = L.measure(v.fever ? 'chainHot' : 'chain', text);
      const cxp = (ca.x + cb.x) / 2, side = (cb.x - ca.x) / 2 + sz.w / 2 + 6;
      const clampX = (x: number): number => Math.max(sz.w / 2 + 4, Math.min(W - sz.w / 2 - 4, x));
      const toward = cxp < W / 2 ? 1 : -1; // prefer the side toward the screen centre (more room)
      const xs = [clampX(cxp + toward * side), clampX(cxp - toward * side)];
      const y = (gateBottom + cTop) / 2;
      const at = B.place(xs[0], y, sz.w, sz.h, { ...band(sz.h, gateBottom + 2, Math.min(bottom, cBase + 24)), xs, prev: prev.get(key), pad: 4 });
      keep(key, at);
      L.chain(i, { x: at ? at.x : 0, y: at ? at.y : 0, text, visible: !!at, hot: v.fever });
    }
    // pops: cut the ones a label moved onto, reserve the rest for the next pops; banners follow the band
    L.endFrame();
    // onboarding x20 arrow (stage 1, L3 jackpot)
    if (this.opts.stageId === 1) {
      const jp = v.lanes[2].jp;
      if (this.hintState.x20Arrow > 0 && jp) {
        this.hintState.x20Arrow -= 1 / 60;
        const q = this.r.project(laneCentre(2), 3.4, jp.z);
        L.hint('x20', { x: q.x, y: q.y, icon: 'arrow', visible: true });
      } else L.hint('x20', { x: 0, y: 0, visible: false });
    }
    // B7 / A4: the drag and FEVER lines live in the fort band (top of the parapet .. page bottom), never on the cannon,
    // the gate plates or the field. A hint bubble hangs 52 px above its anchor (40 px box + 12 px tail gap); the anchor
    // is clamped to the page bottom (the band moves with the 1.4 s intro camera).
    const fortTop = this.r.project(v.cannonX, 1.0, ARENA.FORT_Z).y;
    // R2.2: field hints (dig, stand, regen, div) keep their whole box above the parapet
    const fieldMax = fortTop - 26 - 6;
    // R2.2: a visible silent-sound line is reserved on the slot board, so the board-placed hints (FEVER, line, field) avoid it
    const sh = this.stageEl.querySelector('[data-hud="sound-hint"].is-on') as HTMLElement | null;
    if (sh) { const r = sh.getBoundingClientRect(), sr = this.stageEl.getBoundingClientRect(); L.board.add(r.left - sr.left, r.top - sr.top, r.right - sr.left, r.bottom - sr.top, 1); }
    for (const k of Object.keys(this.hintTimers)) {
      const h = this.hintText[k];
      if (!h) continue;
      if (k === 'drag' || k === 'start') {
        // left half of the band, level with the ghost thumb (0.88 H) that runs on the right half (begin())
        const w = this.hintWidth(k, h.text, 165);
        const y = Math.min(this.H, Math.max(fortTop + 60, 0.88 * this.H + 32));
        L.hint(k, { x: Math.max(w / 2 + 6, Math.min(0.27 * this.W, this.W / 2 - w / 2)), y, text: h.text, icon: 'none', visible: true });
      } else if (k === 'flick') {
        // both FEVER inputs, alternating every 1.6 s, right under the snowman (clamped on screen)
        const tap = Math.floor(now / 1.6) % 2 === 1;
        const text = tap ? FEVER_HINT_TAP : FEVER_HINT_FLICK;
        const w = this.hintWidth(k, text, tap ? 250 : 190);
        const cx = this.r.project(v.cannonX, 0, 0).x;
        this.placeHint(k, Math.max(w / 2 + 6, Math.min(this.W - w / 2 - 6, cx)), Math.min(this.H, fortTop + 62), text, tap ? 'hand' : 'down', w);
      }
      else if (k === 'dig') { const q = this.r.project(laneCentre(2), 3.2, 7.6); this.placeHint(k, q.x, q.y, h.text, h.icon, this.hintWidth(k, h.text, 170), fieldMax); }
      else if (k === 'stand') { const q = this.r.project(laneCentre(this.standLane), 0, Math.min(this.r.drawnFront(this.standLane), K.RIM)); this.placeHint(k, q.x, q.y + 44, h.text, h.icon, this.hintWidth(k, h.text, 172), fieldMax); }
      else if (k === 'line') {
        const w = this.hintWidth(k, h.text, 215);
        this.placeHint(k, Math.max(w / 2 + 6, Math.min(this.W - w / 2 - 6, this.W / 2)), Math.min(this.H, fortTop + 62 + (this.hintTimers.flick != null ? 50 : 0)), h.text, 'none', w);
      }
      else if (k === 'regen') { const q = this.r.project(laneCentre(1), 0, Math.min(this.r.drawnFront(1), K.RIM)); this.placeHint(k, q.x, q.y + 44, h.text, 'regen', this.hintWidth(k, h.text, 150), fieldMax); }
      else {
        // ÷2 (stage 3) and any other short hint: a free slot on the board just above the gate row of the cannon's lane
        // (it used to sit at mid-page, over the x99 plate early in stage 3)
        const q = this.r.project(laneCentre(v.activeLane), 0, K.GATE_Z);
        this.placeHint(k, q.x, q.y - 30, h.text, h.icon, this.hintWidth(k, h.text, 160), fieldMax);
      }
    }
  }

  hudState() {
    const ses = this.ses;
    const lanes = [0, 1, 2, 3].map((i) => {
      if (!ses) return { tier: 0 as const, frac: 1, cleared: false };
      const L = ses.s.lanes[i], lv = ses.view.lanes[i];
      // M3 tempo glyph: while a wave is announced the UPCOMING class blinks where it is a rush / sleep; else the actual one
      const upC = tempoClass(lv.tmShow), actC = tempoClass(lv.tm), ann = ses.view.tmNext > 0 && upC !== actC && upC !== 0;
      const tempo = (ann ? upC : actC) as 0 | 1 | 2;
      return { tempo, ann, tier: L.cleared ? (0 as const) : lv.tier, frac: Math.max(0, Math.min(1, (L.f - K.BREACH) / (K.RIM - K.BREACH))), cleared: L.cleared };
    });
    const cx = ses ? ses.view.cannonX : -1.5;
    return {
      hearts: ses ? Math.max(0, ses.s.hearts) : 5, heartsMax: ses ? ses.s.hearts0 : 5,
      horde: ses ? Math.ceil(ses.s.lanes.reduce((a, L) => a + L.m, 0)) : 0, hordeMax: ses ? ses.s.total0 : 1,
      lanes, marker: cx, sound: this.audio.status,
      // R2.2: one fort-band message at a time: the start / drag line wins over the silent-sound line
      soundHintWait: this.hintTimers.start != null || this.hintTimers.drag != null || this.hintState.ghost || performance.now() / 1000 < this.ghostUntil,
    };
  }

  private showResult(): void {
    const ses = this.ses!;
    const res = ses.result!;
    this.endShown = true;
    this.mode = 'result';
    this.input.enabled = false;
    this.input.release();
    this.clearOnboarding();
    this.ui.hud.show(false); // R2: the result card owns the page (the lose emblem sat on the horde counter)
    const id = this.opts.stageId;
    const idx = id - 1;
    let newHat = false, newBest = false;
    store.update((d) => {
      if (res.win && !this.opts.daily) {
        const rec = store.recordStageResult(d, id, { win: true, stars: res.stars, time: +res.time.toFixed(1), score: Math.round(res.score), bits: store.starBitsOf(res.starConds) });
        newBest = rec.newBestTime;
        newHat = rec.hatUnlocked >= 0;
      }
      if (this.opts.daily) daily.recordDaily(d, this.opts.daily, res.win ? Math.round(res.score) : 0, res.win ? res.stars : 0);
    });
    if (res.win) {
      const hasNext = !this.opts.daily && id < 5;
      this.ui.screens.win({
        stageId: id, stars: res.stars, starConds: res.starConds, score: Math.round(res.score), time: res.time, newBest, newHat, hatIndex: idx,
        teaser: id === 3 || id === 4, next: hasNext, daily: this.opts.daily ?? null,
        onStar: (n: 1 | 2 | 3) => this.audio.sfx('star_pop', { star: n }),
        onTick: () => this.audio.sfx('countup_tick'),
        onNext: (pick: Pick | null) => {
          this.audio.unlock(); this.audio.sfx('upgrade_pick');
          if (hasNext) { this.prepare({ stageId: id + 1, picks: pick ? [pick] : [] }); this.begin(); } else this.showSelect();
        },
        onRetry: () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.prepare(this.opts); this.begin(); },
        onSelect: () => { this.audio.unlock(); this.showSelect(); },
        onShare: this.opts.daily ? () => daily.share(this.opts.daily!, id, res.stars, Math.round(res.score)) : undefined,
      });
    } else {
      const br = res.breached;
      // lanes by the numbers on the lane clock (QA C11): 「2ばんと 4ばんが とっぱされた」 / 「ぜんぶ とっぱされた」 / 「じかんぎれ」
      const reason = loseReasonText(br, res.reason === 'timeout');
      this.ui.screens.lose({
        stageId: id, reason, leftPct: Math.max(1, Math.round(res.leftPct)), near: res.leftPct < 15, breached: br,
        onRetry: () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.prepare(this.opts); this.begin(); },
        onSelect: () => { this.audio.unlock(); this.showSelect(); },
      });
    }
    // the director stopped the music for the win/lose sting: bring it back softly under the result screen, so the
    // result, stage select and the next stage keep one continuous track (startMusic is a no-op while playing)
    this.audio.startMusic(1.5);
    // a pending app update may reload here once the player has seen the result (progress is already saved)
    notifySafeScreen(3500);
  }

  // ---------------- debug hook (tests, iOS inspector) ----------------
  installDebug(): void {
    const g = this;
    (window as unknown as { __dbg: unknown }).__dbg = {
      get mode() { return g.mode; },
      get sim() { return g.ses?.s; },
      state() {
        const s = g.ses?.s;
        if (!s) return { mode: g.mode };
        return {
          mode: g.mode, stage: g.opts.stageId, seed: g.seed, t: +s.t.toFixed(2), hearts: +s.hearts.toFixed(2), cannon: +s.cannon.x.toFixed(2),
          meter: s.meter, cap: s.meterCap, fever: s.fever.active, bodies: s.bodies.length, over: s.over, win: s.win,
          tempoNext: +s.tmNext.toFixed(2), m3: g.r.m3Debug?.() ?? null,
          lanes: s.lanes.map((L, i) => {
            const lv = g.ses!.view.lanes[i];
            return {
              m: Math.ceil(L.m), f: +L.f.toFixed(2), tb: +g.ses!.tb(i).toFixed(1), cleared: L.cleared, walls: L.walls.map((w) => w.hp), jp: L.jp ? L.jp.ch : null,
              // M3: tempo multiplier (actual / what the clock shows), LAST STAND, rally fraction, RALLIED, line piece broken
              tempo: +s.tmAct[i].toFixed(2), tempoShow: +s.tmShow[i].toFixed(2), lastStand: lv.ls, rally: +lv.rally.toFixed(2), rallied: lv.rallied, broken: lv.broken,
            };
          }),
          result: g.ses?.result ?? null, fps: +g.fpsAcc.fps.toFixed(1), render: g.r.stats(),
        };
      },
      project(name: string) {
        const s = g.ses?.s;
        const cx = s ? s.cannon.x : -1.5;
        if (name === 'cannon') return g.r.project(cx, 0.5, 0);
        if (name === 'cannonBase') return g.r.project(cx, 0, 0);
        if (name === 'rim') return g.r.project(-6, 0, K.RIM);
        if (name === 'edgeL') return g.r.project(-6.6, 0, -1.8);
        if (name === 'edgeR') return g.r.project(6.6, 0, -1.8);
        const m = /^lane(\d)$/.exec(name);
        if (m) { const i = +m[1]; const q = g.r.project(laneCentre(i), 0, Math.min(g.r.drawnFront(i), K.RIM) - 0.35); return { ...q, y: q.y + 17 }; }
        const gm = /^gate(\d)$/.exec(name);
        if (gm) return g.r.project(laneCentre(+gm[1]), 1.5, K.GATE_Z);
        return null;
      },
      camera() { return { ...g.sol, W: g.W, H: g.H, safeTop: g.safeTop }; },
      /** input-side view for QA drivers: the steering target and finger travel per sim unit */
      input() { return { target: g.input.targetX, travel: travelPerU(g.sol), down: g.input.down, enabled: g.input.enabled }; },
      /** the subset of sim state the reference bots read (so QA drivers can run bots.js against the live page) */
      botView() {
        const s = g.ses?.s;
        if (!s) return null;
        return {
          t: s.t, stageId: s.stageId, p: s.p, fr: s.fr, vr: s.vr, digMul: s.digMul, meter: s.meter, meterCap: s.meterCap, hearts: s.hearts, hearts0: s.hearts0,
          // R2 M3: the lane tempo the lane clock shows (tbOf reads tmShow) and the actual one
          tmShow: [...s.tmShow], tmAct: [...s.tmAct], tmNext: s.tmNext,
          fever: { active: s.fever.active, t: s.fever.t }, cannon: { ...s.cannon }, over: s.over, win: s.win,
          lanes: s.lanes.map((L) => ({ m: L.m, m0: L.m0, f: L.f, cleared: L.cleared, rally: L.rally ?? 0, walls: L.walls.map((w) => ({ ...w })), jp: L.jp ? { ...L.jp } : null })),
          target: g.input.targetX, travel: travelPerU(g.sol), mode: g.mode,
        };
      },
      audio() { return g.audio.debug(); },
      pause() { g.pause(); },
      /** test helper: start a stage directly; it holds for the first touch on stage 1 only (as before R2.1) unless hold is given */
      startStage(id: number, picks: Pick[] = [], seed?: number, hold?: boolean) { g.prepare({ stageId: id, picks, seed: seed ?? id * 1000 + 17 }); g.begin({ hold: hold ?? id === 1 }); },
      title() { g.showTitle(); },
      select() { g.showSelect(); },
      setTimeScale(x: number) { (g as unknown as { forcedScale: number }).forcedScale = x; },
    };
  }
}

export function boot(makeRenderer: (c: HTMLCanvasElement) => RendererLike): void {
  const game = new Game(makeRenderer);
  game.installDebug();
  (window as unknown as { __game: Game }).__game = game;
  game.ui.hud.onMenu?.(() => { game.audio.unlock(); game.audio.sfx('ui_tap'); game.pause(); });
  game.ui.hud.onSound?.(() => game.toggleSound());
  game.start();
}
