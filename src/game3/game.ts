// Gate Rush v3: the game loop and everything around the picture (the live controller.ts pattern): fixed 30 Hz sim
// step with render interpolation, hold-to-start on every attempt, input off while paused / hidden, resume by tap,
// hit-stop only on the biggest beats; the director maps the sim's events to sound and banners; screens, saves
// (new key), per-run telemetry and window.__dbg.
import { createAudio, type AudioEngine } from '../audio';
import { InputController } from '../input/input';
import { Scene3 } from './render/scene';
import { lostCanvases, repaintLost, newHealRound, blankCanvases, canvasCount, canvasList, setBlankBirth } from './render/canvases';
import { Session3, freshSeed, type Ev } from './session';
import { CX, HZ, DT, brainAct, newMem, HUMAN_PLAN, NEWCOMER_PLAN, BRAIN_DEFAULT, STAGES, meterFull, type SimView, type BrainMem } from './sim3-bridge.js';
import { MISSES_FOR_TAP_CUE, CUE_TAP, CUE_TAP_NOW, FLICK_TO_TAP_S, FLICK_OVER_SQUAD_S, SQUAD_POINTER_UNTIL, FEVER_STEP_UNTIL, HORN_TAG_FIRST, HORN_TAG_LATER, drag } from './lessons';
import { pickLesson, doneNow, doneChip, nudgeText, gaugeParts, maxPlacement, LINE_MIN_S, CAP_STUCK_S, NUDGE_AFTER_S, NUDGE_S, THUMB_UP_S, CUE_THUMB, CHIP_S, LINES, type Lesson, type LessonKey, type Done, type Ghost } from './lessons';
import { fmt } from './view';
import * as store from './storage3';
import { lossTipKey, tipText, defeatedShare, pctDown, HornWait, type TipKey } from './coach';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
/** the scripted player's plan: the sim's human plan on the route the rules worker recommends since P1d (dig x99 at
 *  once, x999 from 30 s) */
export const PLAN: Record<string, unknown> = { ...BRAIN_DEFAULT, ...HUMAN_PLAN, digAt: { 0: 0, 2: 30 } };
/** the newcomer (P1d): centre first, then the nearest plug, no glow; it learns the FEVER flick 4 s after the meter fills */
export const NEWCOMER: Record<string, unknown> = { ...BRAIN_DEFAULT, ...NEWCOMER_PLAN };
type BotKind = 'plan' | 'newcomer';
type FfMode = 'plan' | 'hold' | 'left' | 'nopop' | 'nodefend' | 'noglow' | 'newcomer' | 'calm' | 'horn';
type Mode = 'title' | 'select' | 'play' | 'paused' | 'hidden' | 'result';

export const STAGE_INFO: Record<number, { name: string; sub: string; ready: boolean }> = {
  0: { name: 'れんしゅう', sub: 'あそびかたを おぼえよう', ready: true },
  1: { name: 'ゆきの とりで', sub: 'ひるの ゆきやま', ready: true },
  2: { name: 'ゆうやけの もん', sub: 'ゲートが いれかわる', ready: true },
  3: { name: 'こおりの きょじん', sub: 'よろいの へいし', ready: true },
  4: { name: '???', sub: 'じゅんびちゅう', ready: false },
  5: { name: '???', sub: 'じゅんびちゅう', ready: false },
};
const LAST_STAGE = 3;
/** U1 A6: the win card's rows land one by one: the first STAR_T0 ms after the card, then every STAR_MS */
const STAR_T0 = 320, STAR_MS = 380;
/** U1 A6: the gunner (the snowman on the cart: blue cap, red-and-white scarf, stick arms with red mittens) cheering beside
 *  the win card's title - the same figure as the one in the picture, drawn flat */
const GUNNER_SVG = '<svg viewBox="0 0 64 64"><g class="arms" fill="none" stroke-linecap="round"><path d="M17 36 L6 19" stroke="#14234B" stroke-width="5.5"/><path d="M47 36 L58 19" stroke="#14234B" stroke-width="5.5"/><path d="M17 36 L6 19" stroke="#8A5527" stroke-width="2.8"/><path d="M47 36 L58 19" stroke="#8A5527" stroke-width="2.8"/></g><circle cx="5.5" cy="17" r="4.6" fill="#DC2626" stroke="#14234B" stroke-width="2"/><circle cx="58.5" cy="17" r="4.6" fill="#DC2626" stroke="#14234B" stroke-width="2"/><circle cx="32" cy="50" r="13" fill="#fff" stroke="#14234B" stroke-width="2.5"/><circle cx="32" cy="47" r="1.6" fill="#14234B"/><circle cx="32" cy="53" r="1.6" fill="#14234B"/><circle cx="32" cy="27" r="13" fill="#fff" stroke="#14234B" stroke-width="2.5"/><path d="M25 30.5 q2.5 -3.2 5 0 M34 30.5 q2.5 -3.2 5 0" stroke="#14234B" stroke-width="2.3" fill="none" stroke-linecap="round"/><path d="M27 33.5 q5 6.5 10 0 z" fill="#14234B"/><path d="M29.5 36 q2.5 1.6 5 0" fill="#FF6B7A"/><circle cx="22.5" cy="33" r="2.2" fill="#FF9AA8"/><circle cx="41.5" cy="33" r="2.2" fill="#FF9AA8"/><path d="M19 38 q13 6 26 0 l0.5 5 q-13.5 6 -27 0z" fill="#DC2626" stroke="#14234B" stroke-width="2" stroke-linejoin="round"/><path d="M26 40.6 l1.8 4.8 M32 41.6 l0 5 M38 40.6 l-1.8 4.8" stroke="#fff" stroke-width="2"/><path d="M19.5 24 a12.5 12.5 0 0 1 25 0 z" fill="#2563EB" stroke="#14234B" stroke-width="2.5" stroke-linejoin="round"/><rect x="18" y="21.5" width="28" height="5" rx="2.5" fill="#fff" stroke="#14234B" stroke-width="2"/><circle cx="32" cy="10.5" r="3.6" fill="#fff" stroke="#14234B" stroke-width="2"/></svg>';

interface Tele {
  wallTicks: number; fullTicks: number; switches: number; lastCorr: number;
  horns: { c: number; t: number; answerS: number | null }[];
  /** P2g A1: seconds the cannon waited in an announced corridor it moved to after the horn, and how many horns it did */
  hornWaitS: number;
  hornMoves: number;
  /** U1 B2: the counted horns heard (from the run's second) */
  hornsHeard: number;
  pops: { t: number; aim: number; blasted: number }[];
  /** P2b: flick-shaped strokes the game did not accept (FEVER not ready / already used) */
  rejectedFlicks: number;
  /** P2d: strokes meant as a flick that were not one (up, too sideways) while FEVER was ready */
  missedFlicks: number;
  /** P2d: the longest time (s) the gate in use stood at its FEVER cap with the meter not full */
  maxCapS: number;
  /** the sim front at 30 s and 60 s (null = the attempt ended before) */
  front30: number | null; front60: number | null;
  /** loss-card coaching: the longest unpopped FEVER-ready stretch, the longest a squad was left standing */
  readySince: number; maxReadyIdleS: number; maxSquadStandS: number;
}

export class Game {
  readonly app = $('app');
  readonly stageEl = $('stage');
  readonly scene: Scene3;
  readonly input: InputController;
  readonly audio: AudioEngine;
  mode: Mode = 'title';
  ses: Session3 | null = null;
  stageId = 1;
  holding = false;
  private acc = 0;
  private last = performance.now();
  private endAt = -1;
  private endShown = false;
  private save = store.loadSave3();
  private tele: Tele = this.freshTele();
  private teleSent = false;
  private ev: Ev[] = [];
  private firing = false;
  private shotN = 0;
  private lastX999 = -99;
  private hushedFor = -1;
  private readyBeep = 0;
  private flashK = 0;
  private rcScale = 1;
  private rcShake = 0;
  private bcScale = 1;
  private shownR = -1;
  private shownA = -1;
  private firstEmit = [true, true, true];
  private botMem: BrainMem = newMem();
  private tipT = 0;
  private lastOverrunWarn = -99;
  /** P2b 6: the ghost finger of the first stage-1 run: which corridor it drags toward (-1 none), since when */
  private ghostC = -1;
  private ghostT = 0;
  private ghostRun = false;
  private dangerOn = false;
  /** debug only: the sim does not advance in real time (screenshot runs step it with ff) */
  frozen = false;
  /** debug only: the plan drives the input in real time */
  auto = false;
  autoKind: BotKind = 'plan';
  /** P2c practice stage: the stage data comes from the sim (STAGES[0]); `practiceParams` is a debug-only stand-in used
   *  when the sim has no stage 0 yet (tests), never set from the UI */
  practiceParams: Record<string, unknown> | null = null;
  private lesson: Lesson | null = null;
  private lessonSince = 0;
  private lessonDone: Done = {};
  private startCx = 0;
  private ghostMode: Ghost = null;
  private botFullSince = -1;
  /** P2d: the gate in use has stood at its FEVER cap (meter not full) since this sim time (-1 not), and its type */
  private capSince = -1;
  private capG = -1;
  /** the meter per gate type on the previous tick (the "another gate" lesson is done when another type grows) */
  private prevMg = [0, 0, 0];
  /** the capped type when the stall line first showed (-1 not shown yet), and the open plugs then */
  private stallArmedG = -1;
  private stallPlugs0 = 0;
  /** B8: the cannon has stood in the big snow's corridor since this full meter began */
  private atBig = false;
  /** lesson-scoped done (P2d addendum): which lines have been on screen this run, and the counters when they first were */
  private shown: Partial<Record<LessonKey, boolean>> = {};
  private base = { traded: 0, pops: 0 };
  private feverBaseSet = false;
  private aimTravel = 0;
  private lastTargetX = 0;
  /** the line on screen since (s, sim; the nudge clock), the thumb up since (-1 down), the chip until */
  private lineSince = 0;
  private upSince = -1;
  private chipUntil = -1;
  /** the glow lesson: the corridor its ghost points at, the one the player moved into (and goldArr then) */
  private glowPointC = -1;
  private glowInC = -1;
  private glowGold0 = 0;
  /** the line in the tip band (line + done tick) as last drawn */
  private lineKey = '';
  /** real stages: the "another gate" first-times tip, at most once per run (twice per save) */
  private capTipRun = false;
  private gpEls: HTMLElement[] = [];
  /** P2d: when (performance.now) the last missed flick was answered */
  private missAt = -1e9;
  /** P2e B3: the first squad's ghost on a real stage (corridor, until performance.now ms) */
  private hornGhostC = -1;
  private hornGhostUntil = -1;
  /** P2e B4: the "tap the gauge" cue until (performance.now ms) */
  private tapCueUntil = -1;
  /** P2f B3: the result card's star sounds and its tap guard (cleared when the card is left) */
  private cardTimers: number[] = [];
  /** P2f A0: this run showed a squad line; the back-to-the-gates chip has been shown */
  private hornLineRun = false;
  /** P2g A1: horns heard this run (the first says "てきが くる!", the later ones HORN_TAG_LATER, "でたら うとう!") */
  private hornsRun = 0;
  /** P2g A1 / R1.1 B2: the waits at the gates horns named (coach.ts), counted in the tick (fast-forward too) */
  private hornWait = new HornWait();
  private sentBack = false;
  /** inside a debug fast-forward (the thumb counts as held, the finger is the cannon) */
  private ffing = false;
  /** U1 A1: the FEVER step of a real stage (a full meter while the save holds fewer than FEVER_STEP_UNTIL pops): the meter
   *  full since (sim s, -1 not full), and the hand it shows (null while a squad's pointer keeps the band first) */
  private fstepSince = -1;
  private fstepGhost: Ghost = null;
  /** U1 A2: a gate was taken in this run already (the first one says what it cost: the second star) */
  private takenRun = false;
  private gpCls = ['', '', ''];
  /** debug stage overrides of the current attempt (kept for retry / next) */
  params: Record<string, unknown> | undefined;
  readonly frames: { t: number; dt: number; cpu: number }[] = [];

  constructor() {
    this.scene = new Scene3($('game') as HTMLCanvasElement, $('labels'), $('hud'), this.stageEl);
    this.input = new InputController(this.stageEl);
    this.audio = createAudio();
    this.audio.setMuted(this.save.mute);
    this.input.onGesture = () => { if (this.audio.status === 'off' && this.mode === 'play') this.unlockAudio(); };
    this.input.onFirstTouch = () => { /* the loop reads touchedOnce (hold-to-start) */ };
    this.scene.layout(this.app, true);
    this.scene.setStage(1);
    const onResize = () => { clearTimeout(this.resizeT); this.resizeT = window.setTimeout(() => this.relayout(), 60); };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('scroll', onResize);
    this.wireUi();
    this.wireVisibility();
    // P2e A1: a restored WebGL context re-uploads textures from their canvases - make sure those are painted
    this.scene.gl.domElement.addEventListener('webglcontextrestored', () => this.scheduleCanvasLooks(true));
    this.showTitle();
    // P2g A2: the world built at boot (behind the title) is looked at too - it can be born blank
    this.scheduleCanvasLooks(true);
    requestAnimationFrame((t) => this.frame(t));
  }
  private resizeT = 0;
  /** P2f A4: the "turn the phone" card is up (a phone held sideways): a running game pauses under it. R1: after
   *  "このまま あそぶ" the card stays away until the phone has been upright again (then it is back the next time). */
  private rotateMq: MediaQueryList | null = (() => { try { return window.matchMedia('(orientation: landscape) and (max-height: 519px) and (pointer: coarse)'); } catch { return null; } })();
  /** R1: the game was paused BY the turn card (leaving the card resumes it, hold-to-start) */
  private rotatePaused = false;
  private rotateCheck(): void {
    const el = document.getElementById('rotate');
    if (!el) return;
    if (this.rotateMq && !this.rotateMq.matches) el.classList.remove('gone');
    if (getComputedStyle(el).display !== 'none' && this.mode === 'play' && this.ses && !this.ses.over && !this.holding) { this.pause(); this.rotatePaused = true; }
  }
  private relayout(): void {
    this.rotateCheck();
    this.scene.layout(this.app, false, () => { if (this.ses) this.scene.setStage(this.stageId); });
    this.input.setTravel(this.scene.travelPerU());
  }

  private freshTele(): Tele {
    return { wallTicks: 0, fullTicks: 0, switches: 0, lastCorr: -1, horns: [], pops: [], rejectedFlicks: 0, missedFlicks: 0, maxCapS: 0, front30: null, front60: null, readySince: -1, maxReadyIdleS: 0, maxSquadStandS: 0, hornWaitS: 0, hornMoves: 0, hornsHeard: 0 };
  }

  // ------------------------------------------------------------------ screens
  private screen(id: string | null): void {
    if (id !== 'result') {
      for (const t of this.cardTimers) clearTimeout(t);
      this.cardTimers = [];
      // (U1.1 A1) the win's confetti goes with its card: its 3.4 s clean-up timer was one of the card timers cleared just
      // above, so a card left early kept the box switched on - and the next loss card showed a victory shower
      const cf = $('confetti'); cf.classList.remove('on'); cf.textContent = '';
    }
    for (const s of ['title', 'select', 'pause', 'hidden', 'result', 'credits']) $('scr-' + s).classList.toggle('on', id === s);
    this.scr = id;
    // (R1) a new build may take this page over now (title, select) or soon after (a result card); never in a stage
    if (this.safeForUpdate()) this.onSafeScreen?.(id === 'result' ? 3500 : 0);
  }
  /** R1: the screen on show (null: the stage) */
  private scr: string | null = null;
  /** R1: the page may reload into a new build only on the title, the stage select or a result card - never in a stage */
  safeForUpdate(): boolean { return this.scr === 'title' || this.scr === 'select' || this.scr === 'result'; }
  /** R1: set by main.ts (the worker's update protocol, src/pwa/register.ts) */
  onSafeScreen: ((afterMs: number) => void) | null = null;
  private hudOn(on: boolean): void { $('hud').classList.toggle('off', !on); $('gauge').classList.toggle('off', !on); }
  showTitle(): void {
    this.endRunTelemetry('quit');
    this.scene.clearTags();
    this.mode = 'title'; this.ses = null; this.holding = false;
    this.input.enabled = false; this.input.release();
    $('hint').classList.remove('on');
    this.hudOn(false);
    this.screen('title');
    this.stageEl.dataset.look = String(this.scene.stageId === 0 ? 1 : this.scene.stageId);
  }
  showSelect(): void {
    this.endRunTelemetry('quit');
    this.scene.clearTags(); // (R1.1 B1: also when it is reached through the pause card)
    this.mode = 'select'; this.ses = null; this.holding = false;
    this.input.enabled = false; this.input.release();
    $('hint').classList.remove('on');
    this.hudOn(false);
    const list = $('stages');
    list.innerHTML = '';
    for (let id = this.hasPractice() ? 0 : 1; id <= 5; id++) {
      const info = STAGE_INFO[id];
      const open = info.ready && store.unlocked(this.save, id);
      const b = document.createElement('button');
      b.className = 'st' + (open ? '' : ' lock');
      b.dataset.ui = '';
      b.dataset.stage = String(id);
      const stars = id === 0 ? this.save.practice : this.save.stars[id - 1] || 0;
      if (id === 0) b.classList.add('practice');
      b.innerHTML = `<span class="n">${id === 0 ? 'れ' : id}</span><span class="t">${info.name}<small>${open || !info.ready ? info.sub : `ステージ${id - 1}を クリア`}</small></span><span class="s">${(id === 0 ? [1, 2] : [1, 2, 3]).map((k) => `<b class="${k <= stars ? 'on' : ''}">★</b>`).join('')}</span>`;
      if (open) b.addEventListener('click', () => { this.unlockAudio(); this.audio.sfx('ui_tap'); this.audio.startMusic(); this.begin(id); });
      list.appendChild(b);
    }
    this.screen('select');
  }

  private wireUi(): void {
    $('b-start').addEventListener('click', () => {
      this.unlockAudio(); this.audio.sfx('game_start'); this.audio.startMusic();
      // the very first start goes straight into the practice stage; once it is cleared, the title leads to the select
      if (this.hasPractice() && this.save.practice <= 0) this.begin(0); else this.showSelect();
    });
    $('b-back').addEventListener('click', () => { this.unlockAudio(); this.audio.sfx('ui_tap'); this.showTitle(); });
    // the credits inside the game (the link keeps its href as a fallback); their v2 "back to the game" link is hidden
    $('b-credits').addEventListener('click', (e) => {
      e.preventDefault();
      const f = $('credits-frame') as HTMLIFrameElement;
      // (P2f A3) the frame can never stay on a foreign site or blank: a fresh credits page on every open; links inside
      // open OUTSIDE the game (a new window - Safari, in the installed app); every text in it at least 16 px
      f.onload = () => {
        try {
          const d = f.contentDocument;
          if (!d || !/credits\.html/.test(d.location.pathname)) return;
          const b = d.getElementById('back'); if (b) b.style.display = 'none';
          for (const a of Array.from(d.querySelectorAll('a[href]'))) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); }
          if (!d.getElementById('v3-credits-style')) {
            const st = d.createElement('style'); st.id = 'v3-credits-style';
            st.textContent = 'body,p,li,small,span,a,h3,.en{font-size:max(16px,1em) !important} h3,.en,small{font-size:16px !important}';
            d.head.appendChild(st);
          }
        } catch { /* not the credits page: the next open reloads it */ }
      };
      f.src = 'credits.html?v3=' + Date.now();
      this.screen('credits');
    });
    $('b-credits-back').addEventListener('click', () => { this.audio.sfx('ui_tap'); this.screen('title'); });
    // (P2g B1) the turn card can be left: a short wide touch screen that is not a phone held sideways (a split view)
    $('b-rotate-go').addEventListener('click', () => {
      this.audio.sfx('ui_tap'); $('rotate').classList.add('gone'); this.relayout();
      // (R1) a game the card paused resumes as the pause screen does (hold-to-start), not on the pause card
      if (this.rotatePaused && this.mode === 'paused') this.resume();
      this.rotatePaused = false;
    });
    $('pause').addEventListener('click', () => { this.unlockAudio(); this.audio.sfx('ui_tap'); this.pause(); });
    $('snd').addEventListener('click', () => {
      this.unlockAudio();
      this.save.mute = !this.save.mute;
      this.audio.setMuted(this.save.mute);
      store.writeSave3(this.save);
      this.soundIcon();
    });
    $('b-resume').addEventListener('click', () => this.resume());
    $('b-pretry').addEventListener('click', () => { this.unlockAudio(); this.audio.setPaused(false); this.begin(this.stageId, undefined, true, this.params); });
    $('b-psel').addEventListener('click', () => { this.unlockAudio(); this.audio.setPaused(false); this.showSelect(); });
    $('scr-hidden').addEventListener('pointerup', () => this.resume());
    // (U1 A6) the win moment can be tapped through at once: a tap during the castle beat brings the card now; a tap on the
    // card while its stars are still coming lands them all (the buttons keep their own 300 ms guard)
    this.stageEl.addEventListener('pointerdown', () => {
      if (this.mode === 'play' && this.ses && this.ses.over && !this.endShown && this.endAt > 0 && performance.now() - this.endAt > 250) { this.endShown = true; this.showResult(); }
    });
    $('scr-result').addEventListener('pointerdown', (e) => {
      const card = $('rcard');
      if (!card.classList.contains('seq') || (e.target as HTMLElement).closest('button')) return;
      this.finishCard();
    });
    this.soundIcon();
  }
  /** every audio unlock (a gesture) - and the canvas check after it: a rejected AudioContext.resume() is what made
   *  WebKit drop every 2D canvas drawn around that moment on device (P2e A1) */
  private unlockAudio(): void {
    this.audio.unlock();
    this.scheduleCanvasLooks(false);
  }
  /** P2f A2: the canvases are looked at (one probe pixel each, inside its ink) at FIXED times after every moment that
   *  can drop them - 0.5, 1.5, 3 and 6 s - whatever the earlier looks found: on device WebKit dropped them after the
   *  first look. A new schedule never cancels another (a look within 250 ms of a pending one is shared). A stage start,
   *  a return from the hidden state and a restored context start a new round (every canvas may be repainted again);
   *  an audio unlock only adds looks (frequent taps cannot make a repaint that did not help repeat). */
  private lookAt: number[] = [];
  canvasHeals = 0;
  canvasLooks = 0;
  scheduleCanvasLooks(newRound: boolean): void {
    if (newRound) newHealRound();
    // (P2g B4) taps while the audio stays off: no new schedule while one is still running (its looks cover the tap)
    else if (this.lookAt.length >= 3) return;
    const now = performance.now();
    for (const d of [500, 1500, 3000, 6000]) {
      const t = now + d;
      if (this.lookAt.some((x) => Math.abs(x - t) < 250)) continue;
      this.lookAt.push(t);
      window.setTimeout(() => { this.lookAt = this.lookAt.filter((x) => x !== t); this.canvasCheck(); }, d);
    }
  }
  /** P2g A2: while playing, a slow look every 8 s (one pixel per canvas) catches a drop that no event announced */
  private slowLookAt = 0;
  /** one look: repaint (and re-upload) only the lost canvases; returns the names that were lost */
  canvasCheck(): string[] {
    this.canvasLooks++;
    const lost = lostCanvases();
    if (lost.length && repaintLost().length) this.canvasHeals++;
    return lost;
  }
  /** the practice stage exists (the sim's stage 0, or the debug stand-in) */
  hasPractice(): boolean { return !!(STAGES as Record<number, unknown>)[0] || !!this.practiceParams; }
  private soundIcon(): void { $('snd').classList.toggle('muted', this.save.mute); ($('sndw') as unknown as SVGElement).style.display = this.save.mute ? 'none' : ''; }

  private wireVisibility(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.onHidden();
        if (this.mode === 'play') { this.mode = 'hidden'; this.input.release(); this.input.enabled = false; this.screen('hidden'); }
      } else {
        this.audio.onVisible();
        this.scheduleCanvasLooks(true);
      }
    });
    window.addEventListener('pagehide', () => this.audio.onHidden());
  }

  pause(): void {
    if (this.mode !== 'play' || !this.ses || this.ses.over) return;
    this.mode = 'paused';
    this.input.release();
    this.input.enabled = false;
    this.audio.setPaused(true);
    this.screen('pause');
  }
  resume(): void {
    if (this.mode !== 'paused' && this.mode !== 'hidden') return;
    this.rotatePaused = false;
    this.unlockAudio();
    this.audio.setPaused(false);
    this.screen(null);
    this.mode = 'play';
    this.input.enabled = true;
    this.last = performance.now();
    // P2d: back to hold-to-start - the simulation never runs while the thumb is up after a resume
    // (the lesson line and its chip go while the hold hint shows; teach() puts the line back on the first tick)
    if (this.ses && !this.ses.over) {
      this.holding = true; this.input.release(); this.input.touchedOnce = false; this.acc = 0; $('hint').classList.add('on');
      this.tip('', 0); $('tipok').classList.remove('on'); this.chipUntil = -1;
    }
  }

  // ------------------------------------------------------------------ an attempt
  /** an attempt. `params` (debug / tests only, never from the UI) overrides stage data, e.g. while the sim is retuned */
  begin(stageId: number, seed?: number, hold = true, params?: Record<string, unknown>): void {
    this.endRunTelemetry('quit');
    this.scene.clearTags(); // (R1.1 B1: a retry from the pause card starts with no tag)
    this.stageId = stageId;
    const pp = stageId === 0 && !params && !(STAGES as Record<number, unknown>)[0] ? this.practiceParams ?? undefined : params;
    this.ses = new Session3(stageId, seed ?? freshSeed(stageId), pp ? { params: pp } : {});
    this.params = params;
    document.documentElement.style.setProperty('--page', ['#79B6E6', '#79B6E6', '#B5708C', '#152B5A'][stageId] || '#79B6E6');
    this.scene.goldMult = this.ses.s.p.glow ? this.ses.s.p.glow.mult : 3;
    this.scene.setStage(stageId);
    this.stageEl.dataset.look = String(stageId === 0 ? 1 : stageId); // (U1 A4: stage 3's night vignette)
    this.input.configure({
      travelPerU: this.scene.travelPerU(), stageId: 4 /* v2 lane assist off: the sim has its own corridor assist */,
      // (never while holding: the touch that only means 'go on' after a pause or the hidden screen must not pop FEVER)
      cannonPx: () => this.scene.cannonPx(), ready: () => !!this.ses && this.ses.ready() && this.mode === 'play' && !this.holding,
      pageH: () => this.scene.pageH, pageW: () => this.scene.pageW, xMax: this.ses.K.X_MAX,
      // P2b: a held thumb may flick FEVER again whenever it is ready again (no lift needed)
      rearmFlick: true,
      onFlickReject: () => { if (this.mode === 'play' && this.ses && !this.ses.over && !this.holding) this.tele.rejectedFlicks++; },
      // P2d: a right thumb flicks down AND sideways; the ring tap is wider; a tap on the gauge or the FEVER chip pops
      flickRatio: 1.2, ringR: 64,
      tapPopRects: () => [$('gauge').getBoundingClientRect()],
      // a stroke that was meant as a flick but is not one (up, too sideways) while FEVER is ready: the flick ghost
      // shakes and its arrow pulses down
      onFlickMiss: () => {
        if (this.mode === 'play' && this.ses && !this.ses.over && !this.holding) {
          this.missAt = performance.now(); this.tele.missedFlicks++;
          // (P2e B4) after two answered up-flicks: "ここを タップでも OK" with a ghost tapping the gauge
          if (this.tele.missedFlicks === MISSES_FOR_TAP_CUE) { this.tapCueUntil = performance.now() + 3500; this.ghostT = 0; if (this.stageId !== 0) this.tip(CUE_TAP, 3.5); }
        }
      },
    }, CX[1]);
    this.input.touchedOnce = false;
    this.input.enabled = true;
    this.holding = hold;
    this.acc = 0;
    this.endAt = -1; this.endShown = false;
    this.tele = this.freshTele(); this.teleSent = false;
    this.firstEmit = [true, true, true];
    this.lastX999 = -99; this.hushedFor = -1; this.lastOverrunWarn = -99; this.dangerOn = false;
    this.ghostC = -1;
    // the ghost finger teaches only on the first run of stage 1 (and never again once the player did the thing)
    this.ghostRun = stageId === 1 && !this.save.seen.ghostRun && this.save.practice <= 0; this.readyBeep = 0; this.shotN = 0;
    this.ghostMode = null; this.lesson = null; this.arrowC = -1; this.lessonSince = 0; this.startCx = this.ses.s.cx; this.botFullSince = -1;
    // practice lessons already done stay done (each line shows only until the player has done it, across runs)
    this.lessonDone = {};
    // (P2e A5: while the practice has not been cleared, a retry shows every lesson again - a lost run must not leave
    // the player without the dig line)
    const freshLessons = stageId === 0 && this.save.practice <= 0;
    if (!freshLessons) for (const k of ['aim', 'dig', 'glow', 'squad', 'aimFever', 'fever', 'stall'] as LessonKey[]) if (this.save.seen['l_' + k]) this.lessonDone[k] = true;
    this.fstepSince = -1; this.fstepGhost = null; this.takenRun = false;
    this.atBig = false; this.hornLineRun = false; this.sentBack = false; this.hornsRun = 0; this.hornWait = new HornWait(); this.oneShot = null; this.scene.mouthText = HORN_TAG_FIRST; this.scene.reticleCalm = false;
    this.capSince = -1; this.capG = -1; this.prevMg = [0, 0, 0]; this.stallArmedG = -1; this.stallPlugs0 = 0;
    this.shown = {}; this.base = { traded: 0, pops: 0 }; this.feverBaseSet = false; this.aimTravel = 0; this.lastTargetX = this.input.targetX;
    this.lineSince = 0; this.upSince = -1; this.chipUntil = -1; $('tipok').classList.remove('on');
    this.glowPointC = -1; this.glowInC = -1; this.glowGold0 = 0; this.lineKey = ''; this.capTipRun = false;
    this.botMem = newMem();
    this.shownR = this.shownA = -1;
    this.mode = 'play';
    this.screen(null);
    this.hudOn(true);
    $('hint').classList.toggle('on', hold);
    this.tip('', 0);
    this.clearBanners();
    this.scene.dolly(0.2, 1.4);
    this.last = performance.now();
    this.scheduleCanvasLooks(true);
    this.slowLookAt = performance.now() + 8000;
    if (!hold) this.startPlay();
  }
  private startPlay(): void {
    this.holding = false;
    $('hint').classList.remove('on');
    this.unlockAudio();
    this.audio.startMusic();
    if (!this.save.seen.aim && this.stageId !== 0) this.tip('ゆびを よこに うごかして ねらう', 2.4);
  }

  private tick(): void {
    const ses = this.ses as Session3;
    const s = ses.s;
    let inp = this.input.frame(DT, s.cx);
    // debug autoplay: the human plan plays in real time with the full presentation (screenshot / overlap checks)
    if (this.auto) { const a = this.botAct(this.autoKind); inp = { touch: a.touch, x: a.x, flick: a.pop }; }
    this.firing = inp.touch;
    this.ev.length = 0;
    ses.tick({ touch: inp.touch, x: inp.x, pop: inp.flick }, this.ev);
    const v = ses.view();
    // telemetry: wall-band and full-ring seconds, corridor switches
    if (inp.touch && !s.over) {
      const c = v.cannon.corridor;
      if (c < 0) this.tele.wallTicks++;
      else {
        const cv = v.corridors[c];
        if (cv.plug === 0 && !cv.squad && cv.queue >= cv.queueCap) this.tele.fullTicks++;
        if (this.tele.lastCorr >= 0 && c !== this.tele.lastCorr) this.tele.switches++;
        this.tele.lastCorr = c;
      }
      if (c >= 0 && !this.save.seen.aim && Math.abs(inp.x) > 1.5) { this.save.seen.aim = true; store.writeSave3(this.save); }
    }
    for (const e of this.ev) {
      this.scene.onEvent(e, ses, v);
      this.direct(e, ses, v);
    }
    // the ghost finger (first stage-1 run): toward the x99 snow if nothing was dug by 10 s, toward the first glowing gate
    if (this.ghostRun) {
      const dug = s.st.dug[0] + s.st.dug[1] + s.st.dug[2];
      if (dug > 0 && !this.save.seen.dug) { this.save.seen.dug = true; store.writeSave3(this.save); }
      if (s.st.goldArr > 0 && !this.save.seen.goldHit) { this.save.seen.goldHit = true; store.writeSave3(this.save); }
      const burning = v.corridors.findIndex((cv) => cv.glow.state === 'burning');
      let want = -1;
      if (!this.save.seen.goldHit && burning >= 0 && v.corridors[burning].plug === 0 && v.cannon.corridor !== burning) want = burning;
      else if (!this.save.seen.dug && s.t >= 10 && v.corridors[0].plug > 0) want = 0;
      if (want !== this.ghostC) { this.ghostC = want; this.ghostT = 0; }
    }
    this.coach(s, v);
    this.track(s, v);
    // the beat before an x999 release: the music holds its breath (only after a quiet spell of the big gate)
    this.hushX999(ses, v);
  }

  /** per tick (real time and fast-forward): the FEVER cap watch, the practice lessons, the real stages' stall tip */
  private coach(s: Session3['s'], v: SimView): void {
    // P2d: in the practice a glow on the ONLY open gate is not drawn (it cannot teach a choice and would pin a player who
    // chases the glow to x20 before the left snow is dug); the sim still pays its gold
    const open = [0, 1, 2].filter((k) => s.plug[k] === 0 && !s.seized[k]);
    for (let k = 0; k < 3; k++) this.scene.glowHide[k] = open.length === 1 && open[0] === k; // (P2f: on every stage)
    this.capWatch(s, v);
    if (this.capSince >= 0) this.tele.maxCapS = Math.max(this.tele.maxCapS, s.t - this.capSince);
    // (P2g A1) the time the cannon waits in an announced corridor it MOVED to after the horn, before the squad stands (the
    // loss tip 'wait'; a cannon that was there already and never moves is a stall, not a wait)
    // (R1) from the run's SECOND horn: the first horn's tag says only "てきが くる!", not yet when to go
    this.hornWait.tick(s.annC, v.cannon.corridor, DT);
    this.tele.hornWaitS = this.hornWait.waitS; this.tele.hornMoves = this.hornWait.horns; this.tele.hornsHeard = this.hornWait.heard;
    if (this.stageId === 0) this.teach(s, v);
    else if (this.realFever(s, v)) { /* the FEVER step holds the band */ }
    else if (this.realPointer(v)) { /* the squad line holds the band */ }
    else if (!this.capTipRun && this.capSince >= 0 && s.t - this.capSince >= CAP_STUCK_S) {
      // real stages: the same stall line as a first-times tip, at most once a run and twice a save
      this.capTipRun = true;
      const k = !this.save.seen.swTip1 ? 'swTip1' : !this.save.seen.swTip2 ? 'swTip2' : '';
      if (k) this.showOnce(k, LINES.stall, 2.8);
    }
    this.prevMg = s.mg.slice();
  }

  /** U1 A1: on a real stage, a full meter while the save holds fewer than FEVER_STEP_UNTIL pops gets the practice's FEVER
   *  step: the line "したに はじいて FEVER", the flick hand with its big arrow from beside the cart down onto the bar (the
   *  bar bounces), the aim ring faint; FLICK_TO_TAP_S without a pop -> "ここを タップ!" with the hand tapping the bar. A
   *  standing squad keeps its pointer for the first FLICK_OVER_SQUAD_S of the full meter (FEVER clears it too, then the
   *  flick). Returns true while it holds the line band. */
  private realFever(s: Session3['s'], v: SimView): boolean {
    const on = this.save.pops < FEVER_STEP_UNTIL && v.fever.ready && !v.fever.active && !s.over;
    if (!on) {
      if (this.fstepSince >= 0 || this.fstepGhost) {
        this.fstepSince = -1; this.fstepGhost = null; this.scene.reticleCalm = false;
        if (this.lineKey === LINES.fever || this.lineKey === CUE_TAP_NOW) this.tip('', 0);
      }
      return false;
    }
    if (this.fstepSince < 0) this.fstepSince = s.t;
    const readyS = s.t - this.fstepSince;
    if (this.squadPointerC(v) >= 0 && readyS < FLICK_OVER_SQUAD_S) { this.fstepGhost = null; this.scene.reticleCalm = false; return false; }
    // (a first-time tip it cuts short was not read: not counted as seen, as for the squad pointer)
    if (this.oneShot && performance.now() - this.oneShot.at < 1500) { this.save.seen[this.oneShot.key] = false; store.writeSave3(this.save); }
    this.oneShot = null;
    if (this.pointerLine) { this.pointerLine = false; }
    const tap = readyS >= FLICK_TO_TAP_S;
    this.showLine(tap ? CUE_TAP_NOW : LINES.fever);
    this.fstepGhost = tap ? { kind: 'tap' } : { kind: 'flick' };
    this.arrowC = -1;
    this.scene.reticleCalm = true;
    return true;
  }
  /** R1: on a real stage, the squad pointer: the line and the arrow over the gate of a standing squad the cart is not in
   *  (until three answered squads in a save). Returns true while it holds the line band. */
  private pointerLine = false;
  private realPointer(v: SimView): boolean {
    const pc = this.squadPointerC(v);
    if (pc >= 0) {
      // (R1.1 B4) a first-time tip it cuts short (less than 1.5 s on screen) was not read: not counted as seen
      if (this.oneShot && performance.now() - this.oneShot.at < 1500) { this.save.seen[this.oneShot.key] = false; store.writeSave3(this.save); }
      this.oneShot = null;
      this.showLine(LINES.squad); this.arrowC = pc; this.pointerLine = true; return true;
    }
    if (this.pointerLine) { this.pointerLine = false; this.arrowC = -1; if (this.lineKey === LINES.squad) this.tip('', 0); }
    return false;
  }
  /** R1.1 B4: a first-time tip of the real stages (its save key): shown and counted as seen only when the squad
   *  pointer does not hold the line band (else it comes at its next chance); see realPointer for one it cuts short */
  private oneShot: { key: string; at: number } | null = null;
  private showOnce(key: string, text: string, secs: number): boolean {
    if (this.stageId !== 0 && this.ses && this.squadPointerC(this.ses.view()) >= 0) return false;
    if (this.fstepGhost) return false; // (U1) the FEVER step holds the band: the tip comes at its next chance
    this.save.seen[key] = true; store.writeSave3(this.save);
    this.tip(text, secs);
    this.oneShot = { key, at: performance.now() };
    return true;
  }
  /** P2d: the meter is filled per gate type, each up to K.FEVER_GATE_CAP of FILL. Is the gate in use (the cannon's
   *  corridor, or the last one over a wall band) at its cap while the meter is not full? Since when? */
  private capWatch(s: Session3['s'], v: SimView): void {
    const c = v.cannon.corridor >= 0 ? v.cannon.corridor : this.tele.lastCorr;
    const capN = Math.round(s.K.FEVER_GATE_CAP * s.FILL);
    const g = c >= 0 ? s.type[c] : -1;
    const stuck = g >= 0 && s.feverT === 0 && !meterFull(s) && s.mg[g] >= capN;
    if (!stuck) { this.capSince = -1; this.capG = -1; } else if (this.capSince < 0 || this.capG !== g) { this.capSince = s.t; this.capG = g; }
  }

  /** the practice stage teaches by doing (lessons.ts): one line + the ghost finger, each only until the player has done
   *  it while or after the line was on screen (lesson-scoped: an accident before does not count and is not saved). An
   *  undone line stays at least LINE_MIN_S unless a squad or FEVER line pre-empts it; a done one gives way at once and a
   *  small "できた!" chip shows beside the next. Cues (not lessons): the thumb has been up 1.5 s; a line unchanged 8 s. */
  private teach(s: Session3['s'], v: SimView): void {
    const c = v.cannon.corridor;
    const cv = v.corridors;
    const mult = s.p.glow ? s.p.glow.mult : 3;
    const sh = this.shown;
    if (this.chipUntil >= 0 && s.t >= this.chipUntil) this.chipUntil = -1;
    // ---- what the player did since each line was first shown
    const fingerX = this.ffing ? s.cx : this.input.targetX;
    if (sh.aim && !this.lessonDone.aim) this.aimTravel += Math.abs(fingerX - this.lastTargetX);
    this.lastTargetX = fingerX;
    // the glow: the player moved into the gate the line pointed at and a gold body went through there
    const glowTaught = this.glowInC >= 0 && s.st.goldArr > this.glowGold0;
    const glowing = (k: number) => cv[k].glow.state !== 'none' && cv[k].plug === 0 && (!cv[k].squad || cv[k].squad.state === 'announced');
    if (this.glowInC >= 0 && (c !== this.glowInC || !glowing(this.glowInC))) this.glowInC = -1; // left, or the glow ended first
    if (this.glowInC < 0 && this.lesson?.key === 'glow' && !this.lessonDone.glow && this.glowPointC >= 0 && c === this.glowPointC && glowing(c)) {
      this.glowInC = c; this.glowGold0 = s.st.goldArr;
    }
    const plugsOpen = s.plug.filter((x, k) => s.plug0[k] > 0 && x === 0).length;
    const unstalled = this.stallArmedG >= 0 && ([0, 1, 2].some((g) => g !== this.stallArmedG && s.mg[g] > this.prevMg[g]) || plugsOpen > this.stallPlugs0);
    const now = doneNow({
      aimTravel: this.aimTravel, leftOpen: s.plug[0] === 0, glowTaught,
      traded: s.st.defended - this.base.traded, pops: s.st.pops - this.base.pops, bigOpen: s.plug0[2] > 0 && s.plug[2] === 0, unstalled,
    }, sh);
    for (const k of Object.keys(now) as LessonKey[]) {
      if (now[k] && !this.lessonDone[k]) {
        this.lessonDone[k] = true;
        this.save.seen['l_' + k] = true;
        // a lesson completed while shown also counts for the first-time tips of the real stages
        if (k === 'aim') this.save.seen.aim = true;
        if (k === 'dig') this.save.seen.dug = true;
        if (k === 'glow') { this.save.seen.glow = true; this.save.seen.goldHit = true; }
        if (k === 'squad') this.save.seen.horn = true;
        if (k === 'fever') this.save.seen.fever = true;
        store.writeSave3(this.save);
        if (this.lesson && this.lesson.key === k) this.chip(doneChip(k, mult), s.t);
      }
    }
    // ---- the field
    const glowIn = this.glowInC >= 0;
    const glowC = glowIn ? this.glowInC : [0, 1, 2].find((k) => k !== c && glowing(k)) ?? -1;
    // (P2g A1) a squad that STANDS (or holds the gate) - not one the horn only announced: the line comes at the stand
    const squadC = cv.findIndex((x) => !!x.squad && x.squad.state !== 'announced');
    const stalled = this.capSince >= 0 && s.t - this.capSince >= CAP_STUCK_S;
    let stallC = -1;
    if (stalled) {
      const capN = Math.round(s.K.FEVER_GATE_CAP * s.FILL), from = c >= 0 ? c : this.tele.lastCorr;
      const cand = [0, 1, 2].filter((k) => k !== from && cv[k].plug === 0 && !s.seized[k] && s.mg[s.type[k]] < capN);
      cand.sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
      stallC = cand.length ? cand[0] : -1;
    }
    const readyS = v.fever.ready && this.tele.readySince >= 0 ? s.t - this.tele.readySince : 0;
    if (!v.fever.ready) this.atBig = false; else if (c === 2) this.atBig = true;
    const sinceTouch = s.t; // (the sim starts at the first touch)
    const want = pickLesson({ t: s.t, sinceTouch, cannonC: c, plug: s.plug, glowC, glowIn, squadC, ready: v.fever.ready, readyS, mult, stalled, stallC, atBig: this.atBig }, this.lessonDone);
    // ---- one line at a time: an undone line keeps its 2.5 s unless a squad / FEVER line pre-empts it
    const cur = this.lesson;
    let show: Lesson | null = want;
    if (cur && !this.lessonDone[cur.key] && s.t - this.lessonSince < LINE_MIN_S && (!want || want.key !== cur.key) && !(want && want.preempt)) show = cur;
    if (show !== cur && (!show || !cur || show.key !== cur.key)) {
      this.lesson = show; this.lessonSince = s.t; this.lineSince = s.t; this.ghostT = 0;
    } else this.lesson = show;
    if (show) {
      if (!sh[show.key]) {
        // first shown: the baselines that make "done" lesson-scoped
        sh[show.key] = true;
        if (show.key === 'squad') this.base.traded = s.st.defended;
        if ((show.key === 'fever' || show.key === 'aimFever') && !this.feverBaseSet) { this.feverBaseSet = true; this.base.pops = s.st.pops; }
        if (show.key === 'aim') { this.aimTravel = 0; this.lastTargetX = fingerX; }
      }
      // (B8: the stall baseline is taken again on each showing, so a second stall is judged on what follows it)
      if (show.key === 'stall' && this.lessonSince === s.t) { this.stallArmedG = this.capG >= 0 ? this.capG : -2; this.stallPlugs0 = plugsOpen; }
      if (show.key === 'glow') this.glowPointC = glowC;
    }
    // ---- what the tip band says: a cue, or the line
    let text: string | null = show ? show.line : null;
    let ghost: Ghost = show && show === want ? show.ghost : null;
    // (a fast-forward plays a held thumb)
    if (!this.input.down && !this.ffing) { if (this.upSince < 0) this.upSince = s.t; } else this.upSince = -1;
    // (R1) a standing squad in a gate the cart is not in gets its line and the arrow over that gate every time, until the
    // player has answered three squads in a save (the FEVER lines keep their precedence)
    const pointC = this.squadPointerC(v);
    const pointer = pointC >= 0 && (!show || !['fever', 'aimFever'].includes(show.key));
    if (pointer) { text = LINES.squad; ghost = drag(pointC, c); }
    if (performance.now() < this.tapCueUntil && v.fever.ready) { text = CUE_TAP; ghost = { kind: 'tap' }; }
    // (R1) the FEVER step: a first-timer who has not popped 4 s after the flick line gets the tap on the bar instead
    else if (show && show.key === 'fever' && !this.lessonDone.fever && v.fever.ready && s.t - this.lessonSince >= FLICK_TO_TAP_S) { text = CUE_TAP_NOW; ghost = { kind: 'tap' }; }
    else if (pointer) { /* the squad line stays as it is (no nudge, no thumb cue over it) */ }
    else if (this.upSince >= 0 && s.t - this.upSince > THUMB_UP_S) { text = CUE_THUMB; ghost = null; this.lineSince = s.t; }
    else if (show && s.t - this.lineSince >= NUDGE_AFTER_S) {
      // the same undone line for 8 s: say it another way for a moment, then the line again
      text = nudgeText(show, c);
      if (s.t - this.lineSince >= NUDGE_AFTER_S + NUDGE_S) this.lineSince = s.t;
    }
    if (text) this.showLine(text); else if (this.lineKey) { this.tip('', 0); }
    // (P2g A3) the arrow belongs to the line on screen (or its nudge), not to the hand: a cue in its place takes it away
    this.arrowC = show && show.target !== undefined && text !== null && (text === show.line || text === nudgeText(show, c)) ? show.target : -1;
    if (text === LINES.squad) this.arrowC = pointC >= 0 ? pointC : -1; // (R1) the squad line: the arrow over its gate
    // (R1.1) one pointer at a time: while a horn's tag is up on the gate the line points at, the tag and the red arch
    // are its pointer - no arrow and no hand of the lesson there
    if (s.annC >= 0) {
      if (this.arrowC === s.annC) this.arrowC = -1;
      if (ghost && ghost.kind === 'drag' && ghost.c === s.annC) ghost = null;
    }
    this.ghostMode = ghost;
    // (R1.1) the FEVER step: the aim ring stays faint until the first pop (the bar and the hand are the pointer)
    this.scene.reticleCalm = !!show && (show.key === 'fever' || show.key === 'aimFever') && !this.lessonDone.fever;
  }
  /** R1: the corridor of a squad standing in a gate the cart is not in, while the save has fewer than three answered
   *  squads (-1 otherwise) */
  private squadPointerC(v: SimView): number {
    if (this.save.answered >= SQUAD_POINTER_UNTIL) return -1;
    const c = v.cannon.corridor;
    return v.corridors.findIndex((cv, k) => !!cv.squad && cv.squad.state !== 'announced' && k !== c && cv.plug === 0);
  }
  /** the line (or cue) in the tip band; re-asserted every tick so nothing can leave a lesson without its line */
  private showLine(line: string): void {
    const el = $('tip');
    if (this.lineKey !== line || !el.classList.contains('on')) {
      el.textContent = line;
      el.classList.add('on');
      this.lineKey = line;
    }
    this.tipT = 1e9;
  }
  /** the "できた!" chip (P2e A4): a small green banner in the one banner slot under the HUD - never over the line, the
   *  cart or the ghost; the next line can start below at once */
  private chipText = '';
  private chip(text: string, t: number): void {
    this.banner('ok', text, 1600, 1);
    this.chipText = text;
    this.chipUntil = t + CHIP_S;
  }

  /** telemetry / coaching per tick: the front at 30 s and 60 s, FEVER left full, squads left standing */
  private track(s: Session3['s'], v: SimView): void {
    const T = this.tele;
    if (T.front30 === null && s.t >= 30) T.front30 = +s.f.toFixed(3);
    if (T.front60 === null && s.t >= 60) T.front60 = +s.f.toFixed(3);
    if (v.fever.ready) { if (T.readySince < 0) T.readySince = s.t; T.maxReadyIdleS = Math.max(T.maxReadyIdleS, s.t - T.readySince); }
    else T.readySince = -1;
    for (const cv of v.corridors) if (cv.squad && cv.squad.state !== 'announced') T.maxSquadStandS = Math.max(T.maxSquadStandS, cv.squad.standS);
  }

  private hushX999(ses: Session3, v: SimView): void {
    const s = ses.s;
    for (let c = 0; c < 3; c++) {
      const g = s.type[c];
      if (s.gt[g].name !== 'x999' || s.q[c] <= 0 || s.plug[c] > 0 || s.sq[c] > 0) continue;
      const rate = (v.front.overrun ? 2 : 4) * (v.fever.active ? 2 : 1) * s.sc;
      const left = Math.ceil((4 * s.gt[g].tau - s.prog[c]) / rate);
      if (left === 6 && s.t - this.lastX999 > 2.5 && this.hushedFor !== s.tick + left) { this.hushedFor = s.tick + left; this.audio.hush(0.2); }
    }
  }

  // ------------------------------------------------------------------ the director: events -> sound, banners, tips
  private direct(e: Ev, ses: Session3, v: SimView): void {
    const a = this.audio;
    switch (e.type) {
      case 'shot':
        if (e.c >= 0) { if ((this.shotN++ & 1) === 0) a.sfx('shot'); }
        for (const h of this.tele.horns) if (h.c === e.c && h.answerS === null && e.t >= h.t) h.answerS = +(e.t - h.t).toFixed(2);
        break;
      case 'arrive':
        if (e.did === 'dug') { const cv = v.corridors[e.c]; a.sfx('snow_hit', { frac: cv.plugMax > 0 ? 1 - cv.plug / cv.plugMax : 1 }); }
        else if (e.did === 'traded') a.sfx('red_pop');
        else if (e.did === 'bounced' || e.did === 'plinked') a.sfx('gate_div');
        break;
      case 'emit': {
        if (e.gold && !this.scene.glowHide[e.c]) a.sfx('glow_pay');
        if (e.gate === 'x999') {
          if (e.t - this.lastX999 > 2.5) a.sfx('jackpot_x999'); else a.sfx('gate', { n: 9 });
          this.lastX999 = e.t;
        } else if (this.firstEmit[e.gate === 'x99' ? 0 : 1]) {
          this.firstEmit[e.gate === 'x99' ? 0 : 1] = false;
          a.sfx(e.gate === 'x99' ? 'jackpot_x99' : 'jackpot_x20');
        } else a.sfx('gate', { n: e.gate === 'x99' ? 6 : 3 });
        break;
      }
      case 'crack': a.sfx('snow_crack'); break;
      case 'plugBreak':
        a.sfx('snow_break');
        if (e.c === 2) this.banner('gold', '×999 ひらいた!', 1500);
        break;
      case 'horn':
        a.sfx('surge_horn');
        this.tele.horns.push({ c: e.c, t: e.t, answerS: null });
        // (P2g A1) the horn only warns: "てきが くる!" over the mouth at a run's first horn, "でたら うとう!" at the
        // later ones (scene.mouthText) - no line and no ghost: waiting at the announced gate is the mistake
        this.hornsRun++;
        this.scene.mouthText = HORN_TAG_LATER;
        break;
      case 'squadStand':
        a.sfx('tempo_go');
        // (P2e B3 / P2g A1) the first squad of the real stages gets one line with its ghost WHEN IT STANDS (its own key)
        if (!this.save.seen.hornLine && this.stageId !== 0) {
          this.save.seen.hornLine = true; this.save.seen.horn = true; store.writeSave3(this.save);
          this.tip('てきを うちかえそう', 3.2);
          this.hornGhostC = e.c; this.hornGhostUntil = performance.now() + 3200; this.ghostT = 0; this.hornLineRun = true;
        }
        break;
      case 'seized':
        a.sfx('line_break');
        // (U1 A2) the run's first taken gate says what it cost, in the moment: the gate is the enemy's now (its flag on the
        // arch, scene.ts) and the second star ("ゲートを まもった") is gone - the star in the banner falls and goes grey
        if (!this.takenRun) { this.takenRun = true; this.banner('taken', 'ゲートを とられた!', 2600, 2); if (!this.save.seen.taken) { this.save.seen.taken = true; store.writeSave3(this.save); } }
        else this.banner('warn', 'ゲートを とられた!', 1700);
        break;
      case 'squadClear':
        if (e.by === 'stream') a.sfx('lane_clear');
        // (R1) squads answered with the stream, counted in the save (the squad pointer stays until three)
        if (e.by === 'stream' && this.save.answered < 99) { this.save.answered++; store.writeSave3(this.save); }
        // (P2f A0) the squad the player was told to answer is gone: send them back to feeding the gates, once a run
        if (e.by === 'stream' && !this.sentBack && (this.stageId === 0 ? !!this.shown.squad : this.hornLineRun)) {
          this.sentBack = true;
          // (U1 A5) the chip is one short word over the middle tower; where to go now is said in the line band
          this.banner('ok', 'できた!', 1600, 1);
          this.chipText = 'できた!'; this.chipUntil = ses.s.t + 2;
          if (this.stageId !== 0) this.tip('ゲートへ もどろう', 2);
        }
        break;
      case 'glowFlicker':
        // (P2g A4) only a glow that is drawn: on the only open gate it is hidden, so the tip waits for the first drawn glow
        if (!this.save.seen.glow && this.stageId !== 0 && !this.scene.glowHide[e.c] && [0, 1, 2].filter((k) => ses.s.plug[k] === 0 && !ses.s.seized[k]).length > 1) { this.showOnce('glow', `ひかる ゲートに うつと ×${ses.s.p.glow ? ses.s.p.glow.mult : 3}!`, 2.4); }
        break;
      case 'glowBurn': if (!this.scene.glowHide[e.c]) a.sfx('glow_burn', { frac: e.forS }); break;
      case 'feverReady':
        // ready must be impossible to miss without looking down: a short rising chime, the ring pulses, the top chip
        a.sfx('rally');
        this.readyBeep = 0;
        // (U1 A1: on a real stage the FEVER step - coach() / realFever() - teaches it until the save holds FEVER_STEP_UNTIL pops)
        break;
      case 'feverPop':
        a.sfx('fever_start');
        a.feverLift();
        this.flashK = 0.55;
        this.banner('fever', 'FEVER!', 1500);
        // (U1 A1) every pop counts in the save (the FEVER step of the real stages stops at FEVER_STEP_UNTIL)
        this.save.seen.fever = true; if (this.save.pops < 99) this.save.pops++; store.writeSave3(this.save);
        this.tele.pops.push({ t: +e.t.toFixed(2), aim: e.c, blasted: e.blast });
        break;
      case 'stomp': a.sfx('giant_stomp'); break;
      // (the sim's 'overrun' flag is not a warning by itself any more: the danger is the DRAWN edge coming down the
      // corridors, see frame())
      case 'guard': a.sfx('boss_roar'); this.banner('warn', 'よろいの へいし!', 1700); break;
      case 'swingWarn': a.sfx('tempo_horn'); this.banner('info', 'ゲートが いれかわる!', 1400); break;
      case 'swing': a.sfx('gate_div'); break;
      case 'win':
        a.sfx('win_sting');
        this.flashK = 0.5;
        this.banner('win', 'しょうり!', 2600);
        this.onEnd(ses);
        break;
      case 'loss':
        a.sfx('lose_sting');
        this.banner('lose', 'とりでが おちた…', 1500);
        this.onEnd(ses);
        break;
      default: break;
    }
  }

  /** banners (P2b): ONE at a time in one fixed slot under the HUD (never over the gates or the red edge). A banner of
   *  higher priority replaces the one showing; an equal or lower one waits (at most 2 waiting, each for at most 2 s). */
  private bannerQ: { kind: string; text: string; dur: number; prio: number; at: number }[] = [];
  private bannerCur: { el: HTMLElement; until: number; prio: number; text: string } | null = null;
  private banner(kind: string, text: string, dur: number, prio = kind === 'fever' || kind === 'win' || kind === 'lose' ? 3 : kind === 'warn' || kind === 'taken' ? 2 : 1): void {
    if (this.scene.quiet) return;
    const now = performance.now();
    const cur = this.bannerCur;
    if (cur && now < cur.until) {
      if (cur.text === text) return;
      // (P2f B5) a "できた!" that cannot show now is dropped: shown late it would confirm the wrong line
      if (kind === 'ok' && prio <= cur.prio) return;
      if (prio <= cur.prio) {
        if (!this.bannerQ.some((b) => b.text === text)) {
          this.bannerQ.push({ kind, text, dur, prio, at: now });
          this.bannerQ.sort((a, b) => b.prio - a.prio);
          this.bannerQ.length = Math.min(2, this.bannerQ.length);
        }
        return;
      }
      cur.el.remove();
    }
    this.showBanner(kind, text, dur, prio, now);
  }
  private showBanner(kind: string, text: string, dur: number, prio: number, now: number): void {
    const slot = $('bslot');
    slot.textContent = '';
    const el = document.createElement('div');
    el.className = 'banner ' + kind;
    // (U1 A2) the first taken gate of a run: a second line - the star of "ゲートを まもった" falls out of the banner
    // (U1 A5) a "できた! ..." chip is compact: "できた!" with what it was about in small type under it
    const ok = kind === 'ok' ? /^(できた!)\s+(.+)$/.exec(text) : null;
    el.innerHTML = kind === 'taken' ? `<span>${text}<em><b class="lost">★</b>が ひとつ へった…</em></span>` : ok ? `<span>${ok[1]}<small>${ok[2]}</small></span>` : `<span>${text}</span>`;
    slot.appendChild(el);
    this.bannerCur = { el, until: now + dur, prio, text };
    el.animate([
      { transform: 'scale(0.5)', opacity: 0 }, { transform: 'scale(1.08)', opacity: 1, offset: 0.12 },
      { transform: 'scale(1)', opacity: 1, offset: 0.2 }, { transform: 'scale(1)', opacity: 1, offset: 0.85 }, { transform: 'scale(0.92)', opacity: 0 },
    ], { duration: dur, easing: 'ease-out' }).onfinish = () => { el.remove(); if (this.bannerCur && this.bannerCur.el === el) this.bannerCur = null; this.nextBanner(); };
  }
  private nextBanner(): void {
    const now = performance.now();
    while (this.bannerQ.length) {
      const b = this.bannerQ.shift() as { kind: string; text: string; dur: number; prio: number; at: number };
      if (now - b.at < 2000) { this.showBanner(b.kind, b.text, b.dur, b.prio, now); return; }
    }
  }
  private clearBanners(): void { this.bannerQ.length = 0; this.bannerCur?.el.remove(); this.bannerCur = null; }
  private tip(text: string, secs: number): void {
    const el = $('tip');
    if (text) { el.textContent = text; el.classList.remove('done'); }
    this.lineKey = '';
    el.classList.toggle('on', !!text && secs > 0);
    this.tipT = secs;
  }

  private onEnd(ses: Session3): void {
    this.scene.clearTags();
    this.endAt = performance.now();
    this.lesson = null; this.ghostMode = null; this.arrowC = -1; this.tip('', 0);
    if (ses.stageId === 1 && !this.save.seen.ghostRun) { this.save.seen.ghostRun = true; store.writeSave3(this.save); }
    this.ghostC = -1;
    this.input.release();
    this.input.enabled = false;
    const r = ses.result();
    // (the practice stage has no gold-rush star: its threshold is not calibrated there, P1e; it counts clear + gates)
    const stars = ses.stageId === 0 ? (r.win ? 1 + (r.starConds.noSeize ? 1 : 0) : 0) : r.stars;
    this.save = store.recordResult(this.save, ses.stageId, r.win, stars, r.time);
    this.endRunTelemetry(r.win ? 'win' : 'loss');
  }

  private endRunTelemetry(kind: 'win' | 'loss' | 'quit'): void {
    const ses = this.ses;
    if (!ses || this.teleSent || (kind === 'quit' && ses.s.tick === 0)) return;
    this.teleSent = true;
    const r = ses.result();
    store.pushTelemetry({
      stage: ses.stageId, seed: ses.seed, at: new Date().toISOString(),
      result: kind, reason: r.reason, duration: +r.time.toFixed(2), stars: r.stars, margin: r.margin,
      goldShare: +r.goldShare.toFixed(3), wallBandS: +(this.tele.wallTicks / HZ).toFixed(2), fullQueueS: +(this.tele.fullTicks / HZ).toFixed(2),
      corridorSwitches: this.tele.switches, horns: this.tele.horns, pops: this.tele.pops,
      sorties: r.sorties, seized: r.seized, peakA: r.peakA, glows: r.glows,
      overrunShare: r.frontBelowShare != null ? +r.frontBelowShare.toFixed(3) : r.time > 0 ? +(r.overrunT / r.time).toFixed(3) : 0,
      front30: r.frontAt30 != null ? +r.frontAt30.toFixed(3) : this.tele.front30, front60: r.frontAt60 != null ? +r.frontAt60.toFixed(3) : this.tele.front60,
      frontEnd: +(r.frontEnd ?? r.f).toFixed(3),
      rejectedFlicks: this.tele.rejectedFlicks, missedFlicks: this.tele.missedFlicks, maxCapS: +this.tele.maxCapS.toFixed(1),
      lossTip: r.win ? null : this.lossTip(),
    });
  }

  /** the one coaching tip of a loss (coach.ts), from the sim's stats and what the game watched */
  lossTip(): TipKey | null {
    const ses = this.ses;
    if (!ses) return null;
    const st = ses.s.st, r = ses.result();
    const s = ses.s;
    const bigOpen = s.plug0[2] <= 0 || s.plug[2] === 0;
    return lossTipKey({ dug: st.dug[0] + st.dug[1] + st.dug[2], maxReadyIdleS: this.tele.maxReadyIdleS, maxSquadStandS: this.tele.maxSquadStandS, goldShare: r.goldShare, bigOpen, maxCapS: this.tele.maxCapS, hornWaitS: this.tele.hornWaitS, horns: this.tele.hornMoves, hornsHeard: this.tele.hornsHeard });
  }

  private showResult(): void {
    const ses = this.ses;
    if (!ses) return;
    const r = ses.result();
    this.mode = 'result';
    this.hudOn(false);
    const card = $('rcard');
    const sc = r.starConds;
    // (P2f B3) the card replaces the end banner at once; it ignores taps for 300 ms (a thumb still tapping the game)
    this.clearBanners();
    for (const t of this.cardTimers) clearTimeout(t);
    this.cardTimers = [];
    card.classList.add('settling');
    card.classList.remove('seq', 'skip');
    { const cf = $('confetti'); cf.classList.remove('on'); cf.textContent = ''; } // (U1.1 A1) only a win's own confetti
    this.cardTimers.push(window.setTimeout(() => card.classList.remove('settling'), 300));
    if (r.win) {
      const rows: [boolean, string, string, number?][] = [
        [sc.clear, 'クリア', `しろを おとした (${r.time.toFixed(0)}びょう)`],
        [sc.noSeize, 'ゲートを まもった', sc.seized > 0 ? `とられた ゲート: ${sc.seized}` : 'いちども とられなかった'],
      ];
      // the gold-rush star only on the real stages (its threshold is not calibrated for the practice stage)
      // (P2f B4) an unearned third star says what to do, in kana; the practice shows it greyed and says when it starts
      // (R1.1 A1) the third star is a row like the other two - its star in the same place, a title line and a second line
      // (what to do, "あと すこし!" within 5 points of the line, a glad line once earned), no raw percentages; three pips
      // at the right end of its title line show how far the gold went
      if (ses.stageId !== 0) {
        const steps = sc.goldRush ? 3 : Math.max(0, Math.min(2, Math.floor((sc.goldShare / Math.max(1e-6, sc.goldStar)) * 3)));
        const close = !sc.goldRush && (sc.goldStar - sc.goldShare) * 100 <= 5;
        rows.push([sc.goldRush, 'ゴールドラッシュ', sc.goldRush ? 'きんいろで いっぱい ふやした!' : close ? 'あと すこし!' : 'ひかる ゲートを もっと つかおう', steps]);
      }
      else rows.push([false, 'ゴールドラッシュ', 'ステージ1 から']);
      // (P2e B2) the stars arrive one by one (with their sound); the way forward is always the first, blue button
      // (U1 A5) it says where it goes: "つぎは ステージ2"; (U1 A6) after the last stage an ending note takes its place
      const next = ses.stageId < LAST_STAGE ? `<button class="btn blue big" id="r-next" data-ui>つぎは ステージ${ses.stageId + 1}</button>` : '';
      // (U1.1 B1) the same word as the card's first row ("しろを おとした") and the title ("しろを おとせ!")
      const ending = ses.stageId === LAST_STAGE ? '<div class="ending"><b>ぜんぶの しろを おとした!</b><small>つぎの しろは じゅんびちゅう!</small></div>' : '';
      const pips = (n: number) => `<b class="meter" data-steps="${n}">${[0, 1, 2].map((k) => `<u class="${k < n ? 'on' : ''}"></u>`).join('')}</b>`;
      // (U1 A6) the win feels like a win: the title pops, the gunner cheers beside it, confetti falls over the card, each
      // star lands in turn with its sound (STAR_MS apart) - and one tap lands them all (finishCard)
      card.innerHTML = `<div class="res-head"><i class="gunner" aria-hidden="true">${GUNNER_SVG}</i><div class="res-title">しょうり!</div></div><div class="stars">${rows.map(([got, t, why, steps], i) => `<div class="star${got ? ' got' : ''}" data-star="${i + 1}" style="--i:${i}"><i>★</i><span><b class="ttl">${t}${steps !== undefined ? pips(steps) : ''}</b><small>${why}</small></span></div>`).join('')}</div>
        ${ending}<div class="row${next ? '' : ' pair'}">${next}<button class="btn" id="r-retry" data-ui>もういちど</button>${next ? '' : '<button class="btn white" id="r-sel" data-ui>ステージ</button>'}</div>
        ${next ? '<button class="btn white small" id="r-sel" data-ui>ステージ</button>' : ''}`;
      card.classList.add('seq');
      this.cardStars = rows.map(([got]) => got);
      rows.forEach(([got], i) => { if (got) this.cardTimers.push(window.setTimeout(() => { if (this.mode === 'result' && !card.classList.contains('skip')) this.audio.sfx('star_pop', { star: (i + 1) as 1 | 2 | 3 }); }, STAR_T0 + i * STAR_MS + 140)); });
      this.cardTimers.push(window.setTimeout(() => card.classList.remove('seq'), STAR_T0 + rows.length * STAR_MS + 400));
      this.confetti();
    } else {
      // the loss teaches (P2b 4): how far the player got as a bar, and ONE thing to try next time
      const got = defeatedShare(r.kills, r.margin);
      const k = this.lossTip();
      const mult = ses.s.p.glow ? ses.s.p.glow.mult : 3;
      card.innerHTML = `<div class="res-title lose">まけ…</div>
        <div class="prog" data-margin="${r.margin}" data-share="${got.toFixed(4)}"><div class="prog-l">たおした てき</div><div class="bar"><i style="width:${(got * 100).toFixed(1)}%"></i><b>${Math.floor(got * 100)}%</b></div></div>
        ${k ? `<div class="ltip" data-tip="${k}">${tipText(k, mult)}</div>` : ''}
        <div class="row"><button class="btn" id="r-retry" data-ui>もういちど</button></div>
        <button class="btn white small" id="r-sel" data-ui>ステージ</button>`;
    }
    $('r-retry').addEventListener('click', () => { this.unlockAudio(); this.audio.sfx('ui_tap'); this.begin(ses.stageId, undefined, true, this.params); });
    $('r-sel').addEventListener('click', () => { this.unlockAudio(); this.audio.sfx('ui_tap'); this.showSelect(); });
    document.getElementById('r-next')?.addEventListener('click', () => { this.unlockAudio(); this.audio.sfx('ui_tap'); this.begin(ses.stageId + 1, undefined, true, this.params); });
    this.screen('result');
  }

  /** U1 A6: the stars of the win card on show (got or not), for finishCard */
  private cardStars: boolean[] = [];
  /** U1 A6: a tap on the card while its stars are coming: every star lands now, with one sound (the best one) */
  private finishCard(): void {
    const card = $('rcard');
    card.classList.add('skip');
    card.classList.remove('seq');
    const best = this.cardStars.lastIndexOf(true);
    if (best >= 0 && this.mode === 'result') this.audio.sfx('star_pop', { star: (best + 1) as 1 | 2 | 3 });
  }
  /** U1 A6: confetti over the win card (DOM, 2.8 s, never takes a tap) */
  private confetti(): void {
    const box = $('confetti');
    box.textContent = '';
    const cols = ['#FFD84A', '#38BDF8', '#A78BFA', '#FFFFFF', '#2563EB', '#FB7185', '#34D399'];
    for (let i = 0; i < 46; i++) {
      const p = document.createElement('i');
      const w = 7 + Math.random() * 6;
      p.style.cssText = `left:${(Math.random() * 100).toFixed(1)}%;width:${w.toFixed(0)}px;height:${(w * (0.45 + Math.random() * 0.5)).toFixed(0)}px;background:${cols[i % cols.length]};animation-delay:${(Math.random() * 0.7).toFixed(2)}s;animation-duration:${(1.9 + Math.random() * 0.9).toFixed(2)}s;--sx:${((Math.random() - 0.5) * 80).toFixed(0)}px;--r:${(360 + Math.random() * 540).toFixed(0)}deg`;
      box.appendChild(p);
    }
    box.classList.add('on');
    this.cardTimers.push(window.setTimeout(() => { box.classList.remove('on'); box.textContent = ''; }, 3400));
  }

  // ------------------------------------------------------------------ frame
  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const cpu0 = performance.now();
    const dtR = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const ses = this.ses;
    if (this.mode === 'play' && now >= this.slowLookAt) { this.slowLookAt = now + 8000; if (!this.lookAt.length) this.canvasCheck(); }
    let simDt = 0;
    if (ses && this.mode === 'play') {
      if (this.holding && this.input.touchedOnce) this.startPlay();
      if (!this.holding && !ses.over && !this.frozen) {
        let scale = 1;
        if (this.scene.hitstop > 0) { this.scene.hitstop -= dtR; scale = 0; }
        this.acc += dtR * scale;
        simDt = dtR * scale;
        let n = 0;
        while (this.acc >= DT && n < 4) { this.acc -= DT; n++; this.tick(); if (ses.over) { this.acc = 0; break; } }
        if (this.acc > DT) this.acc = DT;
      } else if (ses.over) simDt = dtR;
    } else if (ses && this.mode === 'result') simDt = dtR;
    // the end card: a win plays its castle beat first, a loss shows the margin fast (retry < 3 s)
    if (ses && ses.over && !this.endShown && this.endAt > 0 && now - this.endAt > (ses.s.win ? 1200 : 1000)) { this.endShown = true; this.showResult(); }
    const alpha = ses && !this.holding && !ses.over && this.mode === 'play' ? Math.min(1, this.acc / DT) : 1;
    const v = ses ? ses.view() : null;
    // danger = the drawn red edge in the corridors and coming down (scene.dangerK); the warning at most every 8 s
    const dn = v && this.mode !== 'title' && this.mode !== 'select' ? this.scene.dangerK : 0;
    if (v && ses && !ses.over && this.mode === 'play') {
      if (dn > 0.35 && !this.dangerOn && ses.s.t - this.lastOverrunWarn > 8) { this.lastOverrunWarn = ses.s.t; this.audio.sfx('siren'); this.banner('warn', 'とりでが あぶない!', 1600); }
      this.dangerOn = dn > 0.35 ? true : dn < 0.15 ? false : this.dangerOn;
    }
    this.scene.draw(ses, alpha, simDt, this.mode === 'paused' || this.mode === 'hidden' ? 0 : dtR, { firing: this.firing && !this.holding && this.mode === 'play', started: !this.holding, danger: dn });
    // telegraph chimes: one per flicker, rising toward the burn
    while (this.scene.teleChimes.length) { const k = this.scene.teleChimes.shift() as number; this.audio.sfx('glow_tele', { pitch: Math.round((k % 1) * 12) }); }
    if (v && ses && this.mode === 'play' && !ses.over) {
      this.audio.update(dtR, { fever: v.fever.active, danger: dn > 0.05 });
      if (v.fever.ready) { this.readyBeep += dtR; if (this.readyBeep > 4) { this.readyBeep = 0; this.audio.sfx('fever_ready'); } }
    } else if (this.mode !== 'paused' && this.mode !== 'hidden') this.audio.update(dtR, { fever: false, danger: false }); // menus / result: back to the normal track
    this.hud(v, dtR, dn);
    this.scene.render(dtR, this.mode === 'paused' || this.mode === 'hidden');
    if (this.tipT > 0) { this.tipT -= dtR; if (this.tipT <= 0) $('tip').classList.remove('on'); }
    while (this.frames.length && this.frames[0].t < now - 5000) this.frames.shift();
    this.frames.push({ t: now, dt: dtR * 1000, cpu: performance.now() - cpu0 });
  }

  /** the ghost finger: a translucent hand that drags from the cannon toward the corridor to aim at (loops 1.4 s) */
  private ghost(dt: number): void {
    const el = $('ghost');
    const missK = Math.max(0, 1 - (performance.now() - this.missAt) / 1400);
    const ready = !!this.ses && this.ses.ready();
    const nowMs = performance.now();
    const tapCue = nowMs < this.tapCueUntil && ready;
    const hornC = nowMs < this.hornGhostUntil && this.hornGhostC >= 0 && this.ses && this.scene.cannonCorridor() !== this.hornGhostC ? this.hornGhostC : -1;
    const mode: Ghost = tapCue ? { kind: 'tap' } : missK > 0 && ready ? { kind: 'flick' } : this.stageId === 0 ? this.ghostMode : this.fstepGhost && ready ? this.fstepGhost : hornC >= 0 ? { kind: 'drag', c: hornC } : this.ghostC >= 0 ? { kind: 'drag', c: this.ghostC } : null;
    const on = !!mode && this.mode === 'play' && !!this.ses && !this.ses.over && !this.holding;
    el.classList.toggle('on', on);
    el.classList.toggle('fk', on && !!mode && mode.kind === 'flick');
    el.classList.toggle('miss', on && missK > 0 && ready);
    // (R1) the FEVER step points at the bar: the bar itself bounces while the flick is shown
    $('gauge').classList.toggle('cue', on && !!mode && (mode.kind === 'flick' || mode.kind === 'tap'));
    if (!on || !mode) return;
    this.ghostT += dt;
    // (R1.1) the hand rests BESIDE the cart (never on the gunner's face) at half the cart's height, on the side the move
    // goes to (or the roomier one); the fingertip is at (19, 5) of the hand's 44 px box, so the box starts 1 px clear of
    // the cart on its right, or ends 1 px clear on its left
    const cb = this.scene.cartBoxPx();
    const W = this.scene.pageW, Hp = this.scene.pageH;
    const besideX = (side: number) => (side < 0 ? cb.l - 26 : cb.r + 20);
    const midY = (cb.t + cb.b) / 2;
    // (R1.1) a hand never goes over a gate tag: a move whose whole path (the hand's box from start to end) would cross
    // one is not drawn - the tag is the pointer there (the line and the arrow stay)
    const tags = this.scene.tagRects;
    const clearPath = (xa: number, ya: number, xb: number, yb: number) => {
      const l = Math.min(xa, xb) - 19, r = Math.max(xa, xb) + 25, t = Math.min(ya, yb) - 5, b = Math.max(ya, yb) + 39;
      return tags.every((g) => !(l < g.r && g.l < r && t < g.b && g.t < b));
    };
    // the bar's words (FEVER OK!): the hand on the bar stays clear of them, at the bar's end on its side
    const gr = $('gauge').getBoundingClientRect(), sr = this.stageEl.getBoundingClientRect();
    const barEndX = (side: number) => {
      const rg = document.createRange(); rg.selectNodeContents($('gtxt')); const wr = rg.getBoundingClientRect();
      return side > 0 ? Math.min(gr.right - sr.left - 26, Math.max(gr.right - sr.left - 34, wr.right - sr.left + 23)) : Math.max(gr.left - sr.left + 20, Math.min(gr.left - sr.left + 28, wr.left - sr.left - 29));
    };
    let x = besideX(1), y = midY, op = 1, going = false, drawn = true;
    if (mode.kind === 'flick') {
      // (R1) a thumb that rests beside the cart, then flicks down fast ONTO the bar (1.2 s loop); (R1.1) drawn from the
      // line's first frame (no fade-in), the big arrow under it while it rests, and the whole hand stays on the page.
      // It rests high beside the cart (its arrow under it stays above the line pill), on the cart's outer side when there
      // is room (or the other side, if a tag is in the way), goes straight down past the cart and ends on that end of
      // the bar, clear of the bar's words
      const u = (this.ghostT % 1.2) / 1.2;
      const k = u < 0.45 ? 0 : Math.min(1, (u - 0.45) / 0.15);
      const ye = Math.min(gr.top - sr.top + gr.height * 0.45, Hp - 41), yr = cb.t + 0.3 * (cb.b - cb.t);
      const sides = [(cb.l + cb.r) / 2 >= W / 2 ? 1 : -1];
      if ((sides[0] > 0 ? W - cb.r : cb.l) < 48) sides[0] = -sides[0];
      sides.push(-sides[0]);
      const side = sides.find((sd) => clearPath(Math.max(23, Math.min(W - 27, besideX(sd))), yr, barEndX(sd), ye));
      if (side === undefined) drawn = false;
      else {
        const xr = Math.max(23, Math.min(W - 27, besideX(side))), xe = barEndX(side);
        y = yr + k * k * Math.max(18, ye - yr);
        const below = Math.max(0, Math.min(1, (y - 5 - cb.b) / Math.max(1, ye - 5 - cb.b)));
        x = xr + (xe - xr) * below; // (sideways only once the hand is below the cart)
        going = k > 0;
        op = u > 0.75 ? Math.max(0, (1 - u) / 0.25) : 1;
      }
    } else if (mode.kind === 'tap') {
      // tapping the FEVER gauge (0.9 s loop): the fingertip comes down on it and lifts; (R1.1) at the bar's right end,
      // clear of its words, and the whole hand on the page
      const u = (this.ghostT % 0.9) / 0.9;
      x = barEndX(1);
      y = Math.min(gr.top - sr.top + gr.height * 0.5, Hp - 41) - 14 * Math.abs(Math.cos(u * Math.PI));
      op = 1;
    } else if (mode.kind === 'wiggle') {
      // "put the finger down and move it" (2 s loop): out from beside the cart, on its roomier side, and back
      const side = cb.l > W - cb.r ? -1 : 1;
      const u = (this.ghostT % 2) / 2, reach = side * Math.min(70, W * 0.18);
      x = besideX(side) + reach * (0.5 - 0.5 * Math.cos(u * Math.PI * 2));
      drawn = clearPath(besideX(side), midY, besideX(side) + reach, midY);
      op = 0.95;
    } else {
      // drag: (R1.1) along the cart's row, from beside the cart to the spot the cart should take, then rest there - the
      // gold arrow over that gate says which gate; the hand never goes up to the gates (their tags are there)
      const u = (this.ghostT % 1.4) / 1.4;
      const b = this.scene.dragRestPx(mode.c);
      const x0 = besideX(b.x < (cb.l + cb.r) / 2 ? -1 : 1);
      const k = Math.min(1, u / 0.6), e = k * k * (3 - 2 * k);
      x = x0 + (b.x - x0) * e;
      y = b.y;
      drawn = clearPath(x0, b.y, b.x, b.y);
      op = u < 0.1 ? u / 0.1 : u > 0.8 ? (1 - u) / 0.2 : 1;
    }
    el.classList.toggle('go', going);
    if (!drawn) { el.style.opacity = '0'; return; }
    if (missK > 0) { x += Math.sin(performance.now() / 28) * 7 * missK; op = 1; }
    el.style.opacity = op.toFixed(2);
    // (the fingertip of the hand is at about (19, 5) of its 44 px box)
    el.style.transform = `translate(${(x - 19).toFixed(0)}px, ${(y - 5).toFixed(0)}px)`;
  }

  /** P2f B1 / P2g A3: while a dig / big-snow / stall line is up, an arrow bounces over the snow it sends the player to,
   *  so a glance that catches the hand in mid-travel still reads the target. Its one owner is that LINE (`arrowC`, set
   *  with the line every tick): it goes when the line goes, whether the hand is drawn or not; run every frame. */
  private arrowC = -1;
  private targetMark(): void {
    const el = $('target');
    const g = this.arrowC;
    const on = g >= 0 && this.mode === 'play' && !!this.ses && !this.ses.over && !this.holding;
    el.classList.toggle('on', on);
    this.scene.arrowC = on ? g : -1; // (U1 A5) that gate's "+N" rises above the arrow
    if (!on) return;
    // (R1.1 A3) every arrow stands above its gate's arch and points down at the plate (as the squad pointer's did):
    // never down in the mouth, where the gate's tags are
    const b = this.scene.gateTopPx(g);
    el.style.transform = `translate(${(b.x - 18).toFixed(0)}px, ${(b.y - 52).toFixed(0)}px)`;
  }
  private hud(v: SimView | null, dt: number, dn: number): void {
    this.ghost(dt);
    this.targetMark();
    const rcEl = $('rc'), bcEl = $('bc');
    if (v) {
      const Rt = v.red.total, A = v.blue;
      if (Rt !== this.shownR) {
        rcEl.textContent = fmt(Rt);
        if (Rt < this.shownR) { this.rcScale = Math.max(this.rcScale, 1.06); if (this.shownR - Rt > Math.max(400, v.red.start * 0.006)) this.rcShake = 1; }
        this.shownR = Rt;
      }
      if (A !== this.shownA) { bcEl.textContent = fmt(A); if (A > this.shownA + 500) this.bcScale = Math.max(this.bcScale, 1.15); this.shownA = A; }
    }
    this.rcScale += (1 - this.rcScale) * Math.min(1, dt * 10);
    this.bcScale += (1 - this.bcScale) * Math.min(1, dt * 10);
    // (P2e B5) a big chunk falling shakes the red counter
    this.rcShake = Math.max(0, this.rcShake - dt * 3.5);
    const rx = this.rcShake > 0.01 ? Math.sin(performance.now() / 22) * 5 * this.rcShake : 0;
    rcEl.style.transform = rx ? `translateX(${rx.toFixed(1)}px) scale(${this.rcScale.toFixed(3)})` : `scale(${this.rcScale.toFixed(3)})`;
    bcEl.style.transform = `scale(${this.bcScale.toFixed(3)})`;
    this.flashK = Math.max(0, this.flashK - dt * 1.8);
    $('flash').style.opacity = this.flashK.toFixed(3);
    const t = performance.now() / 1000;
    $('redglow').style.opacity = (dn > 0 ? Math.min(1, 0.35 + dn * 0.75) * (0.75 + 0.25 * Math.sin(t * (6 + dn * 6))) : 0).toFixed(3);
    const fever = !!v && v.fever.active, ready = !!v && v.fever.ready;
    $('feverEdge').style.opacity = (fever ? 0.75 + 0.25 * Math.sin(t * 8) : ready ? 0.25 + 0.2 * Math.sin(t * 6) : 0).toFixed(3);
    const sp = $('speed');
    sp.style.opacity = (this.scene.speedK * 0.75).toFixed(3);
    sp.classList.toggle('run', this.scene.speedK > 0.01);
    const c = this.scene.cannonPx();
    sp.style.setProperty('--cx', `${c.x.toFixed(0)}px`);
    sp.style.setProperty('--cy', `${c.y.toFixed(0)}px`);
    const g = $('gauge');
    if (v && this.ses) {
      const s = this.ses.s;
      // FEVER drains and "FEVER OK!" stay one bar; filling, the meter shows its three parts (one per gate TYPE, each up
      // to its cap), so a player stuck in one gate sees why the meter stopped
      const fill = fever ? v.fever.leftS / (this.ses.K.FEVER_T / HZ) : ready ? 1 : 0;
      $('gfill').style.width = `${(fill * 100).toFixed(1)}%`;
      if (!this.gpEls.length) this.gpEls = [...$('gparts').children] as HTMLElement[];
      // (P2e B1: the gauge says "ほかの ゲート!" after the same 2 s as the stall line - a passing touch of a capped gate
      // does not flash it)
      const stuck = !fever && !ready && this.capSince >= 0 && s.t - this.capSince >= CAP_STUCK_S;
      const parts = gaugeParts(s.mg, s.FILL, s.K.FEVER_GATE_CAP);
      // the cap is marked on the part in use: a tick where that part will stop (its start + the cap), not at a fixed 60 %
      const cIn = v.cannon.corridor >= 0 ? v.cannon.corridor : this.tele.lastCorr;
      const pIn = cIn >= 0 ? parts[s.type[cIn]] : undefined;
      const notch = $('gnotch');
      const tickOn = !fever && !ready && !!pIn && !pIn.max && pIn.left + s.K.FEVER_GATE_CAP < 0.995;
      notch.classList.toggle('on', tickOn);
      if (tickOn && pIn) notch.style.left = `${((pIn.left + s.K.FEVER_GATE_CAP) * 100).toFixed(2)}%`;
      // the small MAX on the part at its cap (at most one can be while the meter is not full)
      const capped = !fever && !ready ? parts.find((p) => p.max && p.width > 0) : undefined;
      const gm = $('gmax');
      gm.classList.toggle('on', !!capped);
      let align = '';
      if (capped) {
        const at = maxPlacement(capped);
        if (at.maxAt === 'left') { gm.style.left = `calc(${(capped.left * 100).toFixed(2)}% + 6px)`; gm.style.transform = 'translateY(-50%)'; }
        else { gm.style.left = `calc(${((capped.left + capped.width) * 100).toFixed(2)}% - 8px)`; gm.style.transform = 'translate(-100%, -50%)'; }
        align = at.textAt === 'left' ? 'tl' : 'tr';
      }
      g.classList.toggle('tl', align === 'tl');
      g.classList.toggle('tr', align === 'tr');
      this.gaugeMaxFit(!!capped);
      for (const p of parts) {
        const el = this.gpEls[p.g];
        if (!el) continue;
        const show = !fever && !ready && p.width > 0;
        const cls = show ? `t${s.gt[p.g].name.slice(1)}${p.max ? ' max' : ''}${stuck && p.g === this.capG ? ' stuck' : ''}` : 'off';
        if (this.gpCls[p.g] !== cls) { el.className = cls; this.gpCls[p.g] = cls; }
        if (show) { el.style.left = `${(p.left * 100).toFixed(2)}%`; el.style.width = `${(p.width * 100).toFixed(2)}%`; }
        else el.style.width = '0';
      }
      g.classList.toggle('ready', ready && !fever);
      g.classList.toggle('fever', fever);
      g.classList.toggle('cap', stuck);
      const txt = fever ? 'FEVER!' : ready ? 'FEVER OK!' : stuck ? 'ほかの ゲート!' : 'FEVER';
      const gt = $('gtxt');
      if (gt.textContent !== txt) gt.textContent = txt;
    }
  }

  /** P2e B1: MAX must never touch the gauge text - measured, not guessed (maxPlacement picks the sides; if the text's
   *  ink still comes within 3 px of MAX, MAX is hidden: the stripes and the white stop still mark the cap) */
  private gaugeMaxFit(capped: boolean): void {
    const gm = $('gmax'), gt = $('gtxt');
    gm.classList.remove('hide');
    if (!capped) return;
    const rg = document.createRange(); rg.selectNodeContents(gt);
    const a = rg.getBoundingClientRect(), b = gm.getBoundingClientRect();
    if (a.width > 0 && b.width > 0 && a.left < b.right + 3 && b.left < a.right + 3) gm.classList.add('hide');
  }

  // ------------------------------------------------------------------ debug (window.__dbg)
  /** the human plan's decision on the live state (the scripted player turns it into pointer moves) */
  bot(kind: BotKind = 'plan'): { x: number; pop: boolean; touch: boolean; corridor: number } {
    if (!this.ses) return { x: 0, pop: false, touch: false, corridor: -1 };
    const a = this.botAct(kind);
    return { x: a.x, pop: a.pop, touch: a.touch, corridor: CX.indexOf(a.x) };
  }
  /** one decision of the scripted player: the plan (s30 route), or the newcomer (pops only 4 s after the meter filled) */
  private botAct(kind: BotKind): { touch: boolean; x: number; pop: boolean } {
    const s = (this.ses as Session3).s;
    if (kind === 'plan') return brainAct(s, this.botMem, PLAN);
    if (meterFull(s)) { if (this.botFullSince < 0) this.botFullSince = s.t; } else this.botFullSince = -1;
    const known = this.botFullSince >= 0 && s.t - this.botFullSince >= 4;
    const a = brainAct(s, this.botMem, known ? NEWCOMER : { ...NEWCOMER, pop: 'never' });
    return { touch: a.touch, x: a.x, pop: known && !!a.pop };
  }
  /** fast-forward the attempt by `sec` s (no audio, no particles), for screenshots: mode 'plan' = the human plan,
   *  'hold' = a novice who holds the centre gate and never steers or pops, 'nopop' = the plan without the FEVER pop,
   *  'newcomer' = the newcomer bot, 'calm' = the newcomer without its pop (the practice screenshots wait on the FEVER
   *  lines with it) */
  ff(sec: number, mode: FfMode = 'plan'): void {
    const ses = this.ses;
    if (!ses || ses.over) return;
    if (this.holding) this.startPlay();
    this.scene.quiet = true;
    // plan variants for the loss-card checks: 'nodefend' ignores squads, 'noglow' ignores the golden gate
    const P = { ...PLAN, ...(mode === 'nodefend' ? { noDefend: true, defend: 'never' } : mode === 'noglow' ? { glow: 'ignore' } : {}) };
    const n = Math.round(sec * HZ);
    for (let i = 0; i < n && !ses.over; i++) {
      const inp = mode === 'hold' || mode === 'left' ? { touch: true, x: CX[mode === 'left' ? 0 : 1], pop: false } : mode === 'newcomer' || mode === 'calm' ? this.botAct('newcomer') : brainAct(ses.s, this.botMem, P);
      if (mode === 'nopop' || mode === 'calm') inp.pop = false;
      // (P2g) 'horn': the plan, but waiting in the announced corridor whenever a horn is up (the loss-tip check)
      if (mode === 'horn' && ses.s.annC >= 0) inp.x = CX[ses.s.annC];
      this.ev.length = 0;
      ses.tick(inp, this.ev);
      const v = ses.view();
      this.track(ses.s, v);
      this.ffing = true;
      this.coach(ses.s, v);
      this.ffing = false;
      for (const e of this.ev) { this.scene.onEvent(e, ses, v); if (e.type === 'win' || e.type === 'loss') this.direct(e, ses, v); }
      if (i % 3 === 2 || i === n - 1) this.scene.draw(ses, 1, 3 * DT, 3 * DT, { firing: true, started: true, danger: 0 });
    }
    this.scene.quiet = false;
    this.scene.teleChimes.length = 0;
    this.scene.settleRig();
    if (this.stageId !== 0) this.tip('', 0);
    this.input.targetX = ses.s.cx;
    this.scene.hitstop = 0;
  }
  stats() {
    const dts = this.frames.map((f) => f.dt), cpus = this.frames.map((f) => f.cpu);
    const info = this.scene.gl.info.render;
    const med = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.floor(s.length / 2)] : 0; };
    const pct = (a: number[], k: number) => { const s = [...a].sort((p, q) => p - q); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * k))] : 0; };
    const v = this.ses?.view();
    return {
      frameMs: { median: +med(dts).toFixed(2), p95: +pct(dts, 0.95).toFixed(2), n: dts.length, fpsMedian: +(1000 / Math.max(1e-3, med(dts))).toFixed(1) },
      cpuMs: { median: +med(cpus).toFixed(2), p95: +pct(cpus, 0.95).toFixed(2) },
      calls: info.calls, tris: info.triangles, dpr: this.scene.gl.getPixelRatio(),
      bodies: { ...this.scene.bodies(), counted: v ? { red: v.red.total, blue: v.blue, inFlight: v.inFlight } : null },
      t: this.ses ? +this.ses.s.t.toFixed(2) : 0,
    };
  }
  lessonNow() {
    const s = this.ses?.s;
    return {
      lesson: this.lesson ? this.lesson.key : null, line: this.lesson ? this.lesson.line : null, ghost: this.ghostMode, done: { ...this.lessonDone },
      // P2d: the line on screen is a done one (shown with its "できた!" tick for the rest of its 2.5 s)
      lineDone: !!this.lesson && !!this.lessonDone[this.lesson.key],
      // what the tip band shows right now (a line, a cue or a nudge; null = nothing), and the "できた!" chip
      text: $('tip').classList.contains('on') ? $('tip').textContent : null,
      chip: this.chipUntil >= 0 ? this.chipText : null,
      // the golden gates as DRAWN (what a player can see: the practice hides a glow on the only open gate)
      glowDrawn: this.ses ? this.ses.view().corridors.map((cv, k) => cv.glow.state !== 'none' && !this.scene.glowHide[k]) : [false, false, false],
      // the FEVER gauge: parts per gate type (shares of the meter), the type in use at its cap (-1 none), the gauge text
      gauge: s ? { mg: s.mg.map((m) => +(m / s.FILL).toFixed(3)), capG: this.capSince >= 0 ? this.capG : -1, capForS: this.capSince >= 0 ? +(s.t - this.capSince).toFixed(2) : 0, text: $('gtxt').textContent } : null,
    };
  }
  dbgState() {
    const ses = this.ses;
    const v = ses ? ses.view() : null;
    return {
      mode: this.mode, stage: this.stageId, seed: ses?.seed ?? null, holding: this.holding, over: ses?.over ?? false,
      tick: ses?.s.tick ?? 0, t: ses ? +ses.s.t.toFixed(3) : 0,
      sim: v ? { ...v, result: v.result } : null,
      rects: this.scene.rects(),
      hud: { red: $('rc').textContent, blue: $('bc').textContent, gauge: $('gtxt').textContent },
      screen: ['title', 'select', 'pause', 'hidden', 'result'].find((s) => $('scr-' + s).classList.contains('on')) ?? null,
    };
  }
}

/** install window.__dbg (P2 brief 9) */
export function installDebug(g: Game): void {
  (window as unknown as { __dbg: unknown }).__dbg = {
    ready: true,
    state: () => g.dbgState(),
    input: () => ({ target: g.input.targetX, travel: g.scene.travelPerU(), down: g.input.down, enabled: g.input.enabled, touchedOnce: g.input.touchedOnce, cannonPx: g.scene.cannonPx() }),
    audio: () => g.audio.debug(),
    startStage: (id: number, seed?: number, hold = true, params?: Record<string, unknown>) => { g.audio.unlock(); g.begin(id, seed, hold, params); return g.dbgState(); },
    select: () => g.showSelect(),
    title: () => g.showTitle(),
    pause: () => g.pause(),
    resume: () => g.resume(),
    stats: () => g.stats(),
    telemetry: () => store.readTelemetry(),
    save: () => store.loadSave3(),
    bot: (kind?: 'plan' | 'newcomer') => g.bot(kind),
    ff: (sec: number, mode?: FfMode) => { g.ff(sec, mode); return g.dbgState(); },
    /** debug-only stand-in for the practice stage while the sim has no stage 0 (tests); null clears it */
    practiceParams: (p: Record<string, unknown> | null) => { g.practiceParams = p; return g.hasPractice(); },
    lesson: () => g.lessonNow(),
    // P2e A1: blank every live canvas texture (what WebKit's drop does); the canvas check state; run the check now
    blankCanvases: () => blankCanvases(),
    canvases: () => ({ count: canvasCount(), lost: lostCanvases(), heals: g.canvasHeals, looks: g.canvasLooks, list: canvasList() }),
    canvasCheck: () => g.canvasCheck(),
    /** P2g A2: canvases built while on are born blank (their first paint draws nothing) */
    blankBirth: (on: boolean) => setBlankBirth(on),
    lossTip: () => g.lossTip(),
    freeze: (on = true) => { g.frozen = !!on; },
    autoplay: (on = true, kind: 'plan' | 'newcomer' = 'plan') => { g.auto = !!on; g.autoKind = kind; if (on && g.holding) g.input.touchedOnce = true; },
    rects: (o?: { cartX?: number; shake?: [number, number] }) => g.scene.rects(o),
    peakRects: () => g.scene.peakRects(),
    solver: () => g.scene.solver(),
    game: g,
  };
}
