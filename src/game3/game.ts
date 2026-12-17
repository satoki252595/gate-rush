// Gate Rush v3: the game loop and everything around the picture (the live controller.ts pattern): fixed 30 Hz sim
// step with render interpolation, hold-to-start on every attempt, input off while paused / hidden, resume by tap,
// hit-stop only on the biggest beats; the director maps the sim's events to sound and banners; screens, saves
// (new key), per-run telemetry and window.__dbg.
import { createAudio, type AudioEngine } from '../audio';
import { InputController } from '../input/input';
import { Scene3 } from './render/scene';
import { Session3, freshSeed, type Ev } from './session';
import { CX, HZ, DT, brainAct, newMem, HUMAN_PLAN, BRAIN_DEFAULT, type SimView, type BrainMem } from './sim3-bridge.js';
import { danger as dangerOf, fmt } from './view';
import * as store from './storage3';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
type Mode = 'title' | 'select' | 'play' | 'paused' | 'hidden' | 'result';

export const STAGE_INFO: Record<number, { name: string; sub: string; ready: boolean }> = {
  1: { name: 'ゆきの とりで', sub: 'ひるの ゆきやま', ready: true },
  2: { name: 'ゆうやけの もん', sub: 'ゲートが いれかわる', ready: true },
  3: { name: 'こおりの きょじん', sub: 'よろいの へいし', ready: true },
  4: { name: '???', sub: 'じゅんびちゅう', ready: false },
  5: { name: '???', sub: 'じゅんびちゅう', ready: false },
};
const LAST_STAGE = 3;

interface Tele {
  wallTicks: number; fullTicks: number; switches: number; lastCorr: number;
  horns: { c: number; t: number; answerS: number | null }[];
  pops: { t: number; aim: number; blasted: number }[];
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
  private bcScale = 1;
  private shownR = -1;
  private shownA = -1;
  private firstEmit = [true, true, true];
  private botMem: BrainMem = newMem();
  private tipT = 0;
  private lastOverrunWarn = -99;
  /** debug only: the sim does not advance in real time (screenshot runs step it with ff) */
  frozen = false;
  /** debug stage overrides of the current attempt (kept for retry / next) */
  params: Record<string, unknown> | undefined;
  readonly frames: { t: number; dt: number; cpu: number }[] = [];

  constructor() {
    this.scene = new Scene3($('game') as HTMLCanvasElement, $('labels'), $('hud'), this.stageEl);
    this.input = new InputController(this.stageEl);
    this.audio = createAudio();
    this.audio.setMuted(this.save.mute);
    this.input.onGesture = () => { if (this.audio.status === 'off' && this.mode === 'play') this.audio.unlock(); };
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
    this.showTitle();
    requestAnimationFrame((t) => this.frame(t));
  }
  private resizeT = 0;
  private relayout(): void {
    this.scene.layout(this.app, false, () => { if (this.ses) this.scene.setStage(this.stageId); });
    this.input.setTravel(this.scene.travelPerU());
  }

  private freshTele(): Tele { return { wallTicks: 0, fullTicks: 0, switches: 0, lastCorr: -1, horns: [], pops: [] }; }

  // ------------------------------------------------------------------ screens
  private screen(id: string | null): void {
    for (const s of ['title', 'select', 'pause', 'hidden', 'result']) $('scr-' + s).classList.toggle('on', id === s);
  }
  private hudOn(on: boolean): void { $('hud').classList.toggle('off', !on); $('gauge').classList.toggle('off', !on); }
  showTitle(): void {
    this.endRunTelemetry('quit');
    this.mode = 'title'; this.ses = null; this.holding = false;
    this.input.enabled = false; this.input.release();
    $('hint').classList.remove('on');
    this.hudOn(false);
    this.screen('title');
  }
  showSelect(): void {
    this.endRunTelemetry('quit');
    this.mode = 'select'; this.ses = null; this.holding = false;
    this.input.enabled = false; this.input.release();
    $('hint').classList.remove('on');
    this.hudOn(false);
    const list = $('stages');
    list.innerHTML = '';
    for (let id = 1; id <= 5; id++) {
      const info = STAGE_INFO[id];
      const open = info.ready && store.unlocked(this.save, id);
      const b = document.createElement('button');
      b.className = 'st' + (open ? '' : ' lock');
      b.dataset.ui = '';
      b.dataset.stage = String(id);
      const stars = this.save.stars[id - 1] || 0;
      b.innerHTML = `<span class="n">${id}</span><span class="t">${info.name}<small>${open || !info.ready ? info.sub : 'まえの ステージを クリア'}</small></span><span class="s">${[1, 2, 3].map((k) => `<b class="${k <= stars ? 'on' : ''}">★</b>`).join('')}</span>`;
      if (open) b.addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.audio.startMusic(); this.begin(id); });
      list.appendChild(b);
    }
    this.screen('select');
  }

  private wireUi(): void {
    $('b-start').addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('game_start'); this.audio.startMusic(); this.showSelect(); });
    $('b-back').addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.showTitle(); });
    $('pause').addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.pause(); });
    $('snd').addEventListener('click', () => {
      this.audio.unlock();
      this.save.mute = !this.save.mute;
      this.audio.setMuted(this.save.mute);
      store.writeSave3(this.save);
      this.soundIcon();
    });
    $('b-resume').addEventListener('click', () => this.resume());
    $('b-pretry').addEventListener('click', () => { this.audio.unlock(); this.audio.setPaused(false); this.begin(this.stageId, undefined, true, this.params); });
    $('b-psel').addEventListener('click', () => { this.audio.unlock(); this.audio.setPaused(false); this.showSelect(); });
    $('scr-hidden').addEventListener('pointerup', () => this.resume());
    this.soundIcon();
  }
  private soundIcon(): void { $('snd').classList.toggle('muted', this.save.mute); ($('sndw') as unknown as SVGElement).style.display = this.save.mute ? 'none' : ''; }

  private wireVisibility(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.onHidden();
        if (this.mode === 'play') { this.mode = 'hidden'; this.input.release(); this.input.enabled = false; this.screen('hidden'); }
      } else {
        this.audio.onVisible();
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
    this.audio.unlock();
    this.audio.setPaused(false);
    this.screen(null);
    this.mode = 'play';
    this.input.enabled = true;
    this.last = performance.now();
  }

  // ------------------------------------------------------------------ an attempt
  /** an attempt. `params` (debug / tests only, never from the UI) overrides stage data, e.g. while the sim is retuned */
  begin(stageId: number, seed?: number, hold = true, params?: Record<string, unknown>): void {
    this.endRunTelemetry('quit');
    this.stageId = stageId;
    this.ses = new Session3(stageId, seed ?? freshSeed(stageId), params ? { params } : {});
    this.params = params;
    document.documentElement.style.setProperty('--page', ['#79B6E6', '#79B6E6', '#B5708C', '#5C9FD8'][stageId] || '#79B6E6');
    this.scene.setStage(stageId);
    this.input.configure({
      travelPerU: this.scene.travelPerU(), stageId: 4 /* v2 lane assist off: the sim has its own corridor assist */,
      cannonPx: () => this.scene.cannonPx(), ready: () => !!this.ses && this.ses.ready() && this.mode === 'play',
      pageH: () => this.scene.pageH, pageW: () => this.scene.pageW, xMax: this.ses.K.X_MAX,
    }, CX[1]);
    this.input.touchedOnce = false;
    this.input.enabled = true;
    this.holding = hold;
    this.acc = 0;
    this.endAt = -1; this.endShown = false;
    this.tele = this.freshTele(); this.teleSent = false;
    this.firstEmit = [true, true, true];
    this.lastX999 = -99; this.hushedFor = -1; this.lastOverrunWarn = -99; this.readyBeep = 0; this.shotN = 0;
    this.botMem = newMem();
    this.shownR = this.shownA = -1;
    this.mode = 'play';
    this.screen(null);
    this.hudOn(true);
    $('hint').classList.toggle('on', hold);
    this.tip('', 0);
    this.scene.dolly(0.2, 1.4);
    this.last = performance.now();
    if (!hold) this.startPlay();
  }
  private startPlay(): void {
    this.holding = false;
    $('hint').classList.remove('on');
    this.audio.unlock();
    this.audio.startMusic();
    if (!this.save.seen.aim) this.tip('ゆびを よこに うごかして ねらう', 3.2);
  }

  private tick(): void {
    const ses = this.ses as Session3;
    const s = ses.s;
    const inp = this.input.frame(DT, s.cx);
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
    // the beat before an x999 release: the music holds its breath (only after a quiet spell of the big gate)
    this.hushX999(ses, v);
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
        if (e.gold) a.sfx('glow_pay');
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
        if (!this.save.seen.horn) { this.save.seen.horn = true; store.writeSave3(this.save); this.tip('てきが くる ゲートを うて!', 3); }
        break;
      case 'squadStand': a.sfx('tempo_go'); break;
      case 'seized': a.sfx('line_break'); this.banner('warn', 'ゲートを とられた!', 1700); break;
      case 'squadClear': if (e.by === 'stream') a.sfx('lane_clear'); break;
      case 'glowFlicker':
        if (!this.save.seen.glow) { this.save.seen.glow = true; store.writeSave3(this.save); this.tip('ひかる ゲートに うつと ×3!', 3.2); }
        break;
      case 'glowBurn': a.sfx('glow_burn', { frac: e.forS }); break;
      case 'feverReady':
        a.sfx('fever_ready');
        this.readyBeep = 0;
        if (!this.save.seen.fever) { this.tip('したに はじいて FEVER!', 4); }
        break;
      case 'feverPop':
        a.sfx('fever_start');
        a.feverLift();
        this.flashK = 0.55;
        this.banner('fever', 'FEVER!', 1500);
        if (!this.save.seen.fever) { this.save.seen.fever = true; store.writeSave3(this.save); }
        this.tele.pops.push({ t: +e.t.toFixed(2), aim: e.c, blasted: e.blast });
        break;
      case 'stomp': a.sfx('giant_stomp'); break;
      case 'overrun':
        // (hysteresis: the red edge can rock on the gate row; the warning shows at most every 8 s)
        if (e.on && e.t - this.lastOverrunWarn > 8) { this.lastOverrunWarn = e.t; a.sfx('siren'); this.banner('warn', 'とりでが あぶない!', 1600); }
        break;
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

  private banner(kind: string, text: string, dur: number): void {
    if (this.scene.quiet) return;
    const el = document.createElement('div');
    el.className = 'banner ' + kind;
    el.innerHTML = `<span>${text}</span>`;
    $('labels').appendChild(el);
    el.animate([
      { transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.12 },
      { transform: 'scale(1)', opacity: 1, offset: 0.2 }, { transform: 'scale(1)', opacity: 1, offset: 0.85 }, { transform: 'scale(0.9)', opacity: 0 },
    ], { duration: dur, easing: 'ease-out' }).onfinish = () => el.remove();
  }
  private tip(text: string, secs: number): void {
    const el = $('tip');
    if (text) el.textContent = text;
    el.classList.toggle('on', !!text && secs > 0);
    this.tipT = secs;
  }

  private onEnd(ses: Session3): void {
    this.endAt = performance.now();
    this.input.release();
    this.input.enabled = false;
    const r = ses.result();
    this.save = store.recordResult(this.save, ses.stageId, r.win, r.stars, r.time);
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
    });
  }

  private showResult(): void {
    const ses = this.ses;
    if (!ses) return;
    const r = ses.result();
    this.mode = 'result';
    this.hudOn(false);
    const card = $('rcard');
    const sc = r.starConds;
    if (r.win) {
      const pct = Math.round(sc.goldShare * 100), need = Math.round(sc.goldStar * 100);
      const rows: [boolean, string, string][] = [
        [sc.clear, 'クリア', `しろを おとした (${r.time.toFixed(0)}びょう)`],
        [sc.noSeize, 'ゲートを まもった', sc.seized > 0 ? `とられた ゲート: ${sc.seized}` : 'いちども とられなかった'],
        [sc.goldRush, 'ゴールドラッシュ', `きんいろ ${pct}% (めやす ${need}%)`],
      ];
      card.innerHTML = `<div class="res-title">しょうり!</div><div class="stars">${rows.map(([got, t, why], i) => `<div class="star${got ? ' got' : ''}" data-star="${i + 1}"><i>★</i><span>${t}<small>${why}</small></span></div>`).join('')}</div>
        <div class="row"><button class="btn" id="r-retry" data-ui>もういちど</button>${ses.stageId < LAST_STAGE ? '<button class="btn blue" id="r-next" data-ui>つぎへ</button>' : ''}</div>
        <button class="btn white small" id="r-sel" data-ui>ステージ</button>`;
      rows.forEach(([got], i) => { if (got) setTimeout(() => this.audio.sfx('star_pop', { star: (i + 1) as 1 | 2 | 3 }), 250 + i * 280); });
    } else {
      card.innerHTML = `<div class="res-title lose">まけ…</div><div class="margin">あと ${fmt(r.margin)}<small>のこりの てき</small></div>
        <div class="row"><button class="btn" id="r-retry" data-ui>もういちど</button></div>
        <button class="btn white small" id="r-sel" data-ui>ステージ</button>`;
    }
    $('r-retry').addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.begin(ses.stageId, undefined, true, this.params); });
    $('r-sel').addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.showSelect(); });
    document.getElementById('r-next')?.addEventListener('click', () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.begin(ses.stageId + 1, undefined, true, this.params); });
    this.screen('result');
  }

  // ------------------------------------------------------------------ frame
  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const cpu0 = performance.now();
    const dtR = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const ses = this.ses;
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
    if (ses && ses.over && !this.endShown && this.endAt > 0 && now - this.endAt > (ses.s.win ? 2600 : 1000)) { this.endShown = true; this.showResult(); }
    const alpha = ses && !this.holding && !ses.over && this.mode === 'play' ? Math.min(1, this.acc / DT) : 1;
    const v = ses ? ses.view() : null;
    const dn = v ? dangerOf(v.front.f, ses!.K.OVERRUN) : 0;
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

  private hud(v: SimView | null, dt: number, dn: number): void {
    const rcEl = $('rc'), bcEl = $('bc');
    if (v) {
      const Rt = v.red.total, A = v.blue;
      if (Rt !== this.shownR) { rcEl.textContent = fmt(Rt); if (Rt < this.shownR) this.rcScale = Math.max(this.rcScale, 1.06); this.shownR = Rt; }
      if (A !== this.shownA) { bcEl.textContent = fmt(A); if (A > this.shownA + 500) this.bcScale = Math.max(this.bcScale, 1.15); this.shownA = A; }
    }
    this.rcScale += (1 - this.rcScale) * Math.min(1, dt * 10);
    this.bcScale += (1 - this.bcScale) * Math.min(1, dt * 10);
    rcEl.style.transform = `scale(${this.rcScale.toFixed(3)})`;
    bcEl.style.transform = `scale(${this.bcScale.toFixed(3)})`;
    this.flashK = Math.max(0, this.flashK - dt * 1.8);
    $('flash').style.opacity = this.flashK.toFixed(3);
    const t = performance.now() / 1000;
    $('redglow').style.opacity = (dn > 0 ? Math.min(1, 0.35 + dn * 0.75) * (0.75 + 0.25 * Math.sin(t * (6 + dn * 6))) : 0).toFixed(3);
    const fever = !!v && v.fever.active, ready = !!v && v.fever.ready;
    $('feverEdge').style.opacity = (fever ? 0.75 + 0.25 * Math.sin(t * 8) : ready ? 0.25 + 0.2 * Math.sin(t * 6) : 0).toFixed(3);
    const sp = $('speed');
    sp.style.opacity = (this.scene.speedK * 0.75).toFixed(3);
    const c = this.scene.cannonPx();
    sp.style.setProperty('--cx', `${c.x.toFixed(0)}px`);
    sp.style.setProperty('--cy', `${c.y.toFixed(0)}px`);
    const g = $('gauge');
    if (v && this.ses) {
      const fill = fever ? v.fever.leftS / (this.ses.K.FEVER_T / HZ) : v.fever.meter;
      $('gfill').style.width = `${(fill * 100).toFixed(1)}%`;
      g.classList.toggle('ready', ready && !fever);
      g.classList.toggle('fever', fever);
      const txt = fever ? 'FEVER!' : ready ? 'FEVER OK!' : 'FEVER';
      const gt = $('gtxt');
      if (gt.textContent !== txt) gt.textContent = txt;
    }
  }

  // ------------------------------------------------------------------ debug (window.__dbg)
  /** the human plan's decision on the live state (the scripted player turns it into pointer moves) */
  bot(): { x: number; pop: boolean; touch: boolean; corridor: number } {
    if (!this.ses) return { x: 0, pop: false, touch: false, corridor: -1 };
    const P = { ...BRAIN_DEFAULT, ...HUMAN_PLAN };
    const a = brainAct(this.ses.s, this.botMem, P);
    return { x: a.x, pop: a.pop, touch: a.touch, corridor: CX.indexOf(a.x) };
  }
  /** fast-forward the attempt by `sec` s (no audio, no particles), for screenshots: mode 'plan' = the human plan,
   *  'hold' = a novice who holds the centre gate and never steers or pops, 'nopop' = the plan without the FEVER pop */
  ff(sec: number, mode: 'plan' | 'hold' | 'nopop' = 'plan'): void {
    const ses = this.ses;
    if (!ses || ses.over) return;
    if (this.holding) this.startPlay();
    this.scene.quiet = true;
    const P = { ...BRAIN_DEFAULT, ...HUMAN_PLAN };
    const n = Math.round(sec * HZ);
    for (let i = 0; i < n && !ses.over; i++) {
      const inp = mode === 'hold' ? { touch: true, x: CX[1], pop: false } : brainAct(ses.s, this.botMem, P);
      if (mode === 'nopop') inp.pop = false;
      this.ev.length = 0;
      ses.tick(inp, this.ev);
      const v = ses.view();
      for (const e of this.ev) { this.scene.onEvent(e, ses, v); if (e.type === 'win' || e.type === 'loss') this.direct(e, ses, v); }
      if (i % 3 === 2 || i === n - 1) this.scene.draw(ses, 1, 3 * DT, 3 * DT, { firing: true, started: true, danger: 0 });
    }
    this.scene.quiet = false;
    this.scene.teleChimes.length = 0;
    this.scene.settleRig();
    this.tip('', 0);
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
    bot: () => g.bot(),
    ff: (sec: number, mode?: 'plan' | 'hold' | 'nopop') => { g.ff(sec, mode); return g.dbgState(); },
    freeze: (on = true) => { g.frozen = !!on; },
    rects: (o?: { cartX?: number; shake?: [number, number] }) => g.scene.rects(o),
    peakRects: () => g.scene.peakRects(),
    solver: () => g.scene.solver(),
    game: g,
  };
}
