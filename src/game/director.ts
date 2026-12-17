// Presentation director: maps sim events to sound, camera, particles and labels (GDD 11), owns the
// presentation clock effects (hit-stop / slow-mo) and the face state. Audio runs on real time.
import type { GameEvent } from './events';
import { prefersReducedMotion } from '../render/motion';
import type { AudioLike, Face, RendererLike } from './types';

export interface DirectorHooks {
  pop(text: string, simX: number, simZ: number, style: 'gate' | 'div' | 'plus' | 'big' | 'gold' | 'red'): void;
  banner(text: string, style: 'fever' | 'surge' | 'rage' | 'soldout' | 'x999' | 'stage' | 'hint', dur?: number): void;
  jackpotCount(lane: number, total: number): void;
  laneFlash(lane: number): void;
  heartPop(): void;
  edgePulse(color: 'red' | 'gold'): void;
  firstFeverReady(): void;
  /** small SOLD OUT stamp on the jackpot gate itself after `delay` s (keeps the flood visible) */
  soldOut(lane: number, delay: number): void;
  /** M3: a short pop over the front of `lane` (placed on the label slot board, never over plates / pills) */
  lanePop(text: string, lane: number, style: 'gate' | 'div' | 'plus' | 'big' | 'gold' | 'red'): void;
  /** M3: a red 「-1」 heart rising from the broken line of `lane` and flying to the hearts */
  lineFly(lane: number, z: number, cost: number): void;
}

export class Director {
  /** real-time seconds */
  private now = 0;
  private hitStopUntil = 0;
  private slowUntil = 0;
  private slowScale = 1;
  private faceUntil = 0;
  private face: Face = 'normal';
  private lastGatePop = [0, 0, 0, 0];
  /** "÷2!" pops are throttled (QA C10): one per lane per DIV_POP_LANE s, one on screen per DIV_POP_ANY s */
  private lastDivPop = [-9, -9, -9, -9];
  private lastDivAny = -9;
  private lastPushSfx = [0, 0, 0, 0];
  private pushAcc = [0, 0, 0, 0];
  private jpTotal = [0, 0, 0, 0];
  private jpOpenAt = [-1, -1, -1, -1];
  private soldOutPending: { lane: number; at: number }[] = [];
  private nextSiren = 0;
  private nextReadyChime = 0;
  private nextRegenHum = 0;
  private feverReadySeen = false;
  private rageShown = false;
  private rushShown = false;
  danger = false;
  ready = false;
  regen = false;
  heartsLow = false;

  constructor(private r: RendererLike, private a: AudioLike, private h: DirectorHooks) {}

  reset(): void {
    this.hitStopUntil = this.slowUntil = this.faceUntil = 0;
    this.slowScale = 1;
    this.face = 'normal';
    this.pushAcc = [0, 0, 0, 0];
    this.jpTotal = [0, 0, 0, 0];
    this.jpOpenAt = [-1, -1, -1, -1];
    this.soldOutPending = [];
    this.lastDivPop = [-9, -9, -9, -9];
    this.lastDivAny = -9;
    this.rageShown = false;
    this.rushShown = false;
    this.danger = this.ready = this.regen = this.heartsLow = false;
  }

  /** Presentation time scale for the sim tick rate (0 during hit-stop). */
  timeScale(): number {
    if (this.now < this.hitStopUntil) return 0;
    if (this.now < this.slowUntil) return this.slowScale;
    return 1;
  }

  private hitStop(s: number) { this.hitStopUntil = Math.max(this.hitStopUntil, this.now + s); }
  private slow(scale: number, s: number) {
    this.slowScale = this.now < this.slowUntil ? Math.min(this.slowScale, scale) : scale;
    this.slowUntil = Math.max(this.slowUntil, this.now + s);
  }
  private setFace(f: Face, s: number) { this.face = f; this.faceUntil = this.now + s; }

  faceState(firing: boolean): Face {
    if (this.now < this.faceUntil) return this.face;
    if (this.danger || this.heartsLow) return 'worried';
    return firing ? 'fire' : 'normal';
  }

  /** Called once per render frame with real dt. */
  update(dtReal: number): void {
    this.now += dtReal;
    for (let i = 0; i < 4; i++) this.pushAcc[i] = Math.max(0, this.pushAcc[i] - dtReal * 2);
    if (this.danger && this.now >= this.nextSiren) { this.a.sfx('siren'); this.nextSiren = this.now + 0.5; }
    if (this.ready && this.now >= this.nextReadyChime) { this.a.sfx('fever_ready'); this.nextReadyChime = this.now + 0.8; }
    if (this.regen && this.now >= this.nextRegenHum) { this.a.sfx('boss_regen'); this.nextRegenHum = this.now + 1; }
    for (let i = this.soldOutPending.length - 1; i >= 0; i--) {
      const p = this.soldOutPending[i];
      if (this.now >= p.at) { this.h.soldOut(p.lane, 0); this.soldOutPending.splice(i, 1); }
    }
  }

  handle(e: GameEvent): void {
    const r = this.r, a = this.a, h = this.h;
    r.fx.event(e);
    switch (e.type) {
      case 'shot':
        a.sfx('shot');
        if (this.now >= this.faceUntil) this.setFace('fire', 0.08);
        break;
      case 'gate': {
        a.sfx('gate', { n: e.N });
        // a steady stream does not flicker (GDD 11.1): pop only when a new chain starts in this lane;
        // the chain label above the gate carries the live rate while the lane is fed
        if (this.now - this.lastGatePop[e.lane] > 1.2) h.pop(`x${e.N}`, e.x, 4.6, e.fever ? 'gold' : 'gate');
        this.lastGatePop[e.lane] = this.now;
        break;
      }
      case 'div':
        a.sfx('gate_div');
        // a stream into the ÷2 half fires this ~8x/s: one "÷2!" per lane per second at most (the red board
        // flash still marks every hit), and the label layer drops it when there is no free slot
        if (this.now - this.lastDivPop[e.lane] >= 1.0 && this.now - this.lastDivAny >= 0.4) {
          this.lastDivPop[e.lane] = this.lastDivAny = this.now;
          h.pop('÷2!', e.x, 4.4, 'div');
        }
        break;
      case 'wallHit':
        a.sfx('snow_hit', { frac: 1 - e.hp / e.hp0 });
        break;
      case 'wallCrack':
        a.sfx('snow_crack');
        r.fx.shake(0.06, 0.15);
        break;
      case 'wallBreak':
        // Moment A
        this.hitStop(0.12);
        this.slow(0.35, 0.52);
        r.fx.flash('#ffffff', 0.08);
        r.fx.shake(0.25, 0.4);
        a.sfx('snow_break');
        a.duck(1);
        break;
      case 'jackpotOpen': {
        // Moment B (presentation timeline decoupled from the 0.2-1 s sim burst)
        const big = e.M >= 999;
        this.slow(0.35, big ? 1.2 : 1.0);
        // GDD 11.3 asks FOV +10 and an 8 % pull-back; on a phone that shrinks the whole field to ~0.65x and the
        // flood (the payoff) becomes tiny, so the punch is strong but SHORT (gone before the flood crashes in) and
        // carried by a hit of shake; all within the render-check envelope (FOV 10, dolly 8 %, shake 0.3)
        r.fx.fovPunch(big ? 7 : 5, big ? 0.45 : 0.35);
        r.fx.dolly(big ? 0.045 : 0.03, big ? 0.45 : 0.35);
        r.fx.shake(big ? 0.28 : e.M >= 99 ? 0.18 : 0.12, big ? 0.5 : 0.32);
        // the "20 x 50 = 999" line is a banner (banner band above the plates), not a pop on the jackpot plate
        if (big) { r.fx.flash('#FFE27A', 0.2); h.banner('20 x 50 = 999', 'x999', 0.65); }
        a.sfx(big ? 'jackpot_x999' : e.M >= 99 ? 'jackpot_x99' : 'jackpot_x20');
        a.duck(1);
        this.jpOpenAt[e.lane] = this.now;
        this.jpTotal[e.lane] = 0;
        h.edgePulse('gold');
        break;
      }
      case 'jackpotUse':
        this.jpTotal[e.lane] += e.units;
        h.jackpotCount(e.lane, this.jpTotal[e.lane]);
        break;
      case 'soldOut':
        this.soldOutPending.push({ lane: e.lane, at: Math.max(this.now + 0.15, this.jpOpenAt[e.lane] + 1.4) });
        break;
      case 'redPop':
        if (!e.spill) a.sfx('red_pop');
        break;
      case 'frontPush': {
        const dz = e.to - e.from;
        this.pushAcc[e.lane] += dz;
        if (this.pushAcc[e.lane] > 0.9 && this.now - this.lastPushSfx[e.lane] > 0.45) {
          this.lastPushSfx[e.lane] = this.now;
          this.pushAcc[e.lane] = 0;
          a.sfx('front_push');
          h.laneFlash(e.lane);
        } else if (dz > 0.25) h.laneFlash(e.lane);
        break;
      }
      case 'laneTier':
        if (e.tier > e.prev) a.sfx('sprint_warn', { tier: e.tier });
        break;
      case 'breachStart':
        a.sfx('breach');
        h.edgePulse('red');
        break;
      case 'heartLost':
        a.sfx('heart_lost');
        a.lowpassDip(0.5);
        this.setFace('hurt', 0.4);
        h.heartPop();
        h.edgePulse('red');
        break;
      case 'tempoAnnounce':
        // one cue per wave, only when a lane WILL newly rush (a sleeper alone is a quiet change)
        if (e.rush.length) {
          a.sfx('tempo_horn');
          // the first rush of each stage gets the words, over the front of that lane
          if (!this.rushShown) { this.rushShown = true; h.lanePop('はやいぞ!', e.rush[0], 'red'); }
        }
        break;
      case 'tempoChange':
        if (e.rush.length) a.sfx('tempo_go');
        break;
      case 'lastStandEnter':
        a.sfx('ls_warn');
        break;
      case 'rallied':
        a.sfx('rally');
        h.lanePop('はねかえせ!', e.lane, 'gold');
        break;
      case 'lineBreak':
        // the break itself: crack + thud + alarm, a short shake (not under reduced motion); the heart loss that follows in
        // the same tick plays the existing heart-lost feedback (sting, hurt face, HUD pop, red edge)
        a.sfx('line_break');
        if (!prefersReducedMotion()) r.fx.shake(0.2, 0.3);
        h.lineFly(e.lane, e.z, e.cost);
        // R2.1: name the reason at the lane, so a first-time player connects the lost heart with the line
        h.lanePop(`とっぱ! ♥-${e.cost}`, e.lane, 'red');
        break;
      case 'surge':
        a.sfx('surge_horn');
        h.banner('ラッシュ!', 'surge', 0.6); // banners are quick flashes in play (QA C10)
        break;
      case 'rage':
        a.sfx('rage_horn');
        if (!this.rageShown) { this.rageShown = true; h.banner('いかり!', 'rage', 0.6); }
        break;
      case 'feverReady':
        this.nextReadyChime = this.now;
        if (!this.feverReadySeen) { this.feverReadySeen = true; h.firstFeverReady(); }
        break;
      case 'feverStart': {
        // R2 FEVER show (~0.8 s, render/fever-show.ts draws the wash / gold snowman / sparkles on this same event):
        // sound on the flash frame (immediate music lift + stinger, not next-bar), a short punch, the title in the
        // banner band; reduced motion keeps the sound and the title but no hit-stop, no punch
        const rm = prefersReducedMotion();
        if (!rm) { this.hitStop(0.2); r.fx.fovPunch(8, 0.15); }
        h.banner('FEVER!', 'fever', 0.55);
        a.feverLift(0.7);
        a.sfx('fever_start');
        break;
      }
      case 'stomp':
        r.fx.shake(0.3, 0.4);
        a.sfx('giant_stomp');
        break;
      case 'laneCleared':
        a.sfx('lane_clear');
        this.setFace('cheer', 0.9);
        break;
      case 'win':
        this.slow(0.35, 0.6);
        this.setFace('cheer', 99);
        a.stopMusic(0.4);
        a.sfx('win_sting');
        a.duck(2);
        break;
      case 'lose':
        this.setFace('sad', 99);
        a.stopMusic(0.4);
        a.sfx('lose_sting');
        a.lowpassDip(1.2);
        r.fx.shake(0.2, 0.6);
        break;
      default:
        break;
    }
  }
}
