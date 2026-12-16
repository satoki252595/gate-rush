// Integrator: boots renderer + UI + audio, runs the fixed-step loop with a presentation clock,
// drives screens, onboarding and persistence, and exposes window.__dbg for tests / the iOS inspector.
import { DT, K, laneCentre, laneOf } from '../sim/sim.js';
import { STAGES } from '../sim/stages.js';
import type { Pick } from '../sim/sim';
import { Session } from './session';
import { Director } from './director';
import type { GameEvent } from './events';
import type { AudioLike, RendererLike, SoundStatus, StartOptions } from './types';
import { InputController } from '../input/input';
import { solveCamera, travelPerU, projectSim, type CameraSolution } from '../render/camera';
import { createAudio } from '../audio/index';
import { createUI } from '../ui/index';
import * as store from './storage';
import * as daily from './daily';
import { registerSW } from '../pwa/register';

type UIApi = ReturnType<typeof createUI>;

const LANE_NAMES = ['L1', 'L2', 'L3', 'L4'];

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
  sol: CameraSolution = solveCamera(375, 549, 0);
  W = 375; H = 549; safeTop = 0;
  mode: 'title' | 'select' | 'play' | 'paused' | 'hidden' | 'result' = 'title';
  private acc = 0;
  private last = 0;
  private events: GameEvent[] = [];
  private endAt = -1;
  private endShown = false;
  private stageClock = 0;
  private hintState = { arrowShown: false, nudgeShown: false, lastLane: -1, laneSince: 0, ghost: true, x20Arrow: 0 };
  private flash = [0, 0, 0, 0];
  private jpCount = [0, 1, 2, 3].map(() => ({ v: 0, shown: 0, until: 0, sold: 0 }));
  private fpsAcc = { n: 0, t: 0, fps: 60 };
  private wasPlayingBeforeHide = false;
  private regenHinted = false;
  private labelsCleared = false;
  private chainW = new Map<string, number>();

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
      firstFeverReady: () => this.showHint('flick', 'したに はじく!', 3),
      soldOut: (lane, delay) => { const c = this.jpCount[lane]; const t = performance.now() / 1000 + delay; c.sold = t; c.until = Math.min(c.until, t); },
    });
    this.input.onFever = () => {};
    this.input.onFirstTouch = () => { this.hintState.ghost = false; this.ui.labels.ghostThumb({ mode: 'off' }); };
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
  }

  // ---------------- visibility / audio ----------------
  private bindVisibility(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.audio.onHidden();
        if (this.mode === 'play') { this.wasPlayingBeforeHide = true; this.mode = 'hidden'; this.input.release(); }
      } else {
        this.audio.onVisible();
        if (this.mode === 'hidden') {
          this.ui.screens.resume(() => {
            this.audio.unlock();
            this.mode = 'play';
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
        // after begin()/showSelect(): opening a screen clears toasts, so the first-launch line must come last
        if (!save.audioHintSeen) {
          this.ui.screens.soundLine?.(3000);
          store.update((d) => { d.audioHintSeen = true; });
        }
        // GDD 14.5: if the context still is not running after the tap, say so and keep the "?" icon
        setTimeout(() => { if (this.audio.status === 'off') this.ui.screens.toast('タップで おとを ON'); }, 700);
      },
    });
  }

  showSelect(): void {
    this.mode = 'select';
    this.clearOnboarding();
    this.ui.hud.show(false);
    this.ses = null;
    const save = store.load();
    const today = daily.todayConfig();
    this.ui.screens.stageSelect({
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
    this.ses = new Session(o.stageId, o.picks, o.seed);
    this.director.reset();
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
    this.hintState = { arrowShown: false, nudgeShown: false, lastLane: laneOf(p.startX), laneSince: 0, ghost: o.stageId === 1, x20Arrow: 0 };
    this.ui.hud.setTheme?.(o.stageId);
    this.ui.hud.update(this.hudState());
  }

  begin(): void {
    if (!this.ses) this.prepare(this.opts);
    this.ui.screens.hideAll?.();
    this.ui.hud.show(true);
    this.mode = 'play';
    this.input.enabled = true;
    this.input.touchedOnce = false;
    this.audio.startMusic();
    this.r.fx.intro?.(1.4);
    this.last = performance.now();
    if (this.opts.stageId === 1) { this.hintState.ghost = true; this.ui.labels.ghostThumb({ mode: 'press-drag', y: 0.88 * this.H }); this.showHint('drag', 'ドラッグでねらう', 99); }
    if (this.opts.stageId === 2) this.showHint('dig', 'ほって あけよう', 4, 'shovel');
    if (this.opts.stageId === 5) this.audio.sfx('boss_roar');
    const names: Record<number, string> = { 1: 'まきば', 2: 'もりのみち', 3: 'こおりのどうくつ', 4: 'オーロラのよる', 5: 'あかいとりで' };
    this.ui.labels.banner(`${this.opts.daily ? 'デイリー ' : ''}ステージ${this.opts.stageId} ${names[this.opts.stageId]}`, 'stage', 1.4);
  }

  pause(): void {
    if (this.mode !== 'play') return;
    this.mode = 'paused';
    this.input.release();
    this.audio.setPaused(true);
    this.ui.screens.pause({
      sound: this.audio.status,
      credits: this.creditLines(),
      onResume: () => { this.audio.unlock(); this.audio.setPaused(false); this.ui.screens.hideAll?.(); this.mode = 'play'; this.last = performance.now(); },
      onRetry: () => { this.audio.unlock(); this.audio.setPaused(false); this.prepare(this.opts); this.begin(); },
      onSelect: () => { this.audio.unlock(); this.audio.setPaused(false); this.showSelect(); },
      onSound: () => this.toggleSound(),
    });
  }

  /** Compact pause-menu credits: music tracks grouped by author, then sample sources (CC BY needs credit; CC0 credited anyway). */
  private creditLines(): { title: string; author: string; licence: string }[] {
    const all = this.audio.credits();
    const groups = new Map<string, { titles: string[]; licence: string }>();
    const music = all.filter((c) => /bgm|music/i.test((c as { kind?: string; use?: string }).kind ?? (c as { use?: string }).use ?? '') || /Adventureland|Run Amok/.test(c.title));
    for (const c of music) { const g = groups.get(c.author) ?? { titles: [], licence: c.licence }; g.titles.push(c.title); groups.set(c.author, g); }
    const out = [...groups.entries()].map(([author, g]) => ({ title: g.titles.join(' / '), author, licence: g.licence }));
    const rest = all.filter((c) => !music.includes(c));
    if (rest.length) out.push({ title: 'こうかおん', author: [...new Set(rest.map((c) => c.author))].join(', '), licence: [...new Set(rest.map((c) => c.licence))].join(' / ') });
    return out;
  }

  /** remove ghost thumb + hints (result screens, leaving a stage) */
  private clearOnboarding(): void {
    this.ui.labels.ghostThumb({ mode: 'off' });
    for (const k of ['drag', 'dig', 'flick', 'regen', 'x20', 'div']) this.ui.labels.hint(k, { x: 0, y: 0, visible: false });
    this.hintTimers = {};
  }

  private showHint(id: string, text: string, secs: number, icon?: string) {
    const save = store.load();
    if (save.seenHints && save.seenHints[id] && id !== 'drag') return;
    this.hintTimers[id] = secs;
    this.hintText[id] = { text, icon };
    store.update((d) => { d.seenHints = { ...(d.seenHints || {}), [id]: true }; });
  }
  private hintTimers: Record<string, number> = {};
  private hintText: Record<string, { text: string; icon?: string }> = {};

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
      this.acc += dt * scale;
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
    if (e.type === 'redPop' && this.opts.stageId === 5 && !this.regenHinted && (e.lane === 1 || e.lane === 2)) { this.regenHinted = true; this.showHint('regen', 'かいふく中', 3); }
  }

  private updateOnboarding(dt: number): void {
    const ses = this.ses!;
    for (const k of Object.keys(this.hintTimers)) {
      if (k === 'drag') { if (this.input.touchedOnce && ses.s.t > 1.5) this.hintTimers[k] = Math.min(this.hintTimers[k], 0.6); }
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
        setTimeout(() => { if (!this.hintState.ghost) this.ui.labels.ghostThumb({ mode: 'off' }); }, 2600);
      }
    }
  }

  private updateLabels(): void {
    const ses = this.ses!, v = ses.view, L = this.ui.labels, now = performance.now() / 1000;
    for (let i = 0; i < 4; i++) {
      const lv = v.lanes[i];
      const fz = this.r.drawnFront(i);
      // the pill sits on the floor just IN FRONT of the front rank (never over the army, never under the lane clock)
      // ...except when that would cover a jackpot plate (front 0-3.5 u above it): then it rides above the front rank
      const fzc = Math.min(fz, K.RIM);
      const overJp = !!lv.jp && fzc - lv.jp.z > -0.6 && fzc - lv.jp.z < 3.5;
      let py: number, px: number;
      if (overJp) { const q = this.r.project(laneCentre(i), 2.4, fzc + 0.5); px = q.x; py = q.y - 14; }
      else { const q = this.r.project(laneCentre(i), 0, fzc - 0.35); px = q.x; py = q.y + 17; }
      L.lanePill(i, { x: px, y: py, value: Math.ceil(lv.m), visible: !lv.cleared, flash: now < this.flash[i], regen: lv.regen });
      // walls
      lv.walls.forEach((w, wi) => {
        const q = this.r.project(laneCentre(i), 1.9, w.z);
        L.wall(i * 2 + wi, { x: q.x, y: q.y, hp: Math.ceil(w.hp), hp0: w.hp0, visible: w.hp > 0 && !lv.cleared, overrun: w.hp > 0 && !w.live });
      });
      // jackpot counter
      const c = this.jpCount[i];
      if (lv.jp) {
        const q = this.r.project(laneCentre(i), 3.0, lv.jp.z);
        if (c.v > c.shown) c.shown = Math.min(c.v, c.shown + Math.max(1, c.v / 0.6 / 60) * 1);
        const soldShown = c.sold > 0 && now >= c.sold && now < c.sold + 1.6;
        L.jackpot(i, { x: q.x, y: q.y, text: now < c.until ? `+${Math.round(c.shown)}` : 'SOLD OUT', visible: now < c.until || soldShown });
      }
      // chain label on the fed lane (above the gate row)
      const fed = i === v.activeLane && v.firing && !lv.cleared && lv.f > K.GATE_Z;
      const g = this.r.project(lv.gateX, 2.6, K.GATE_Z + 0.9);
      const rate = Math.round(ses.s.fr * (v.fever ? 1.5 : 1) * lv.N);
      const ctext = v.fever ? `FEVER +${rate}/s` : `+${rate}/s`;
      // keep the label fully on screen in the outer lanes (width measured once per distinct text)
      const half = (this.chainW.get(ctext) ?? 10 + ctext.length * 8) / 2 + 4;
      L.chain(i, { x: Math.max(half, Math.min(this.W - half, g.x)), y: g.y, text: ctext, visible: fed, hot: v.fever });
      if (fed && !this.chainW.has(ctext)) { const el = document.querySelector(`[data-chain="${i}"] .gr-chain-in`) as HTMLElement | null; if (el && el.textContent === ctext) this.chainW.set(ctext, el.getBoundingClientRect().width); }
    }
    // onboarding x20 arrow (stage 1, L3 jackpot)
    if (this.opts.stageId === 1) {
      const jp = v.lanes[2].jp;
      if (this.hintState.x20Arrow > 0 && jp) {
        this.hintState.x20Arrow -= 1 / 60;
        const q = this.r.project(laneCentre(2), 3.4, jp.z);
        L.hint('x20', { x: q.x, y: q.y, icon: 'arrow', visible: true });
      } else L.hint('x20', { x: 0, y: 0, visible: false });
    }
    for (const k of Object.keys(this.hintTimers)) {
      const h = this.hintText[k];
      if (!h) continue;
      if (k === 'drag') L.hint(k, { x: this.W / 2, y: 0.8 * this.H, text: h.text, visible: true });
      else if (k === 'flick') { const q = this.r.project(v.cannonX, 2.4, 0); L.hint(k, { x: q.x, y: q.y - 18, text: h.text, icon: 'down', visible: true }); }
      else if (k === 'dig') { const q = this.r.project(laneCentre(2), 3.2, 7.6); L.hint(k, { x: q.x, y: q.y, text: h.text, icon: h.icon, visible: true }); }
      else if (k === 'regen') { const q = this.r.project(laneCentre(1), 0, Math.min(this.r.drawnFront(1), K.RIM)); L.hint(k, { x: q.x, y: q.y + 44, text: h.text, icon: 'regen', visible: true }); }
      else L.hint(k, { x: this.W / 2, y: 0.5 * this.H, text: h.text, visible: true });
    }
  }

  hudState() {
    const ses = this.ses;
    const lanes = [0, 1, 2, 3].map((i) => {
      if (!ses) return { tier: 0 as const, frac: 1, cleared: false };
      const L = ses.s.lanes[i];
      return { tier: L.cleared ? (0 as const) : ses.view.lanes[i].tier, frac: Math.max(0, Math.min(1, (L.f - K.BREACH) / (K.RIM - K.BREACH))), cleared: L.cleared };
    });
    const cx = ses ? ses.view.cannonX : -1.5;
    return {
      hearts: ses ? Math.max(0, ses.s.hearts) : 5, heartsMax: ses ? ses.s.hearts0 : 5,
      horde: ses ? Math.ceil(ses.s.lanes.reduce((a, L) => a + L.m, 0)) : 0, hordeMax: ses ? ses.s.total0 : 1,
      lanes, marker: cx, sound: this.audio.status,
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
    const id = this.opts.stageId;
    const idx = id - 1;
    let newHat = false, newBest = false;
    store.update((d) => {
      if (res.win && !this.opts.daily) {
        const rec = store.recordStageResult(d, id, { win: true, stars: res.stars, time: +res.time.toFixed(1), score: Math.round(res.score) });
        newBest = rec.newBestTime;
        newHat = rec.hatUnlocked >= 0;
      }
      if (this.opts.daily) daily.recordDaily(d, this.opts.daily, res.win ? Math.round(res.score) : 0, res.win ? res.stars : 0);
    });
    if (res.win) {
      const hasNext = !this.opts.daily && id < 5;
      this.ui.screens.win({
        stageId: id, stars: res.stars, score: Math.round(res.score), time: res.time, newBest, newHat, hatIndex: idx,
        teaser: id === 3 || id === 4, next: hasNext, daily: this.opts.daily ?? null,
        onStar: (n: 1 | 2 | 3) => this.audio.sfx('star_pop', { star: n }),
        onTick: () => this.audio.sfx('countup_tick'),
        onNext: (pick: Pick | null) => {
          this.audio.unlock(); this.audio.sfx('upgrade_pick');
          if (hasNext) { this.prepare({ stageId: id + 1, picks: pick ? [pick] : [] }); this.begin(); } else this.showSelect();
        },
        onSelect: () => { this.audio.unlock(); this.showSelect(); },
        onShare: this.opts.daily ? () => daily.share(this.opts.daily!, id, res.stars, Math.round(res.score)) : undefined,
      });
    } else {
      const br = res.breached;
      const reason = res.reason === 'timeout' ? 'じかんぎれ' : br.length === 1 ? `${LANE_NAMES[br[0]]} が とっぱされた` : br.length > 1 && br.length < 4 ? `${br.map((b) => LANE_NAMES[b]).join('・')} が とっぱされた` : 'ぜんぶ ふせげなかった';
      this.ui.screens.lose({
        stageId: id, reason, leftPct: Math.max(1, Math.round(res.leftPct)), near: res.leftPct < 15, breached: br,
        onRetry: () => { this.audio.unlock(); this.audio.sfx('ui_tap'); this.prepare(this.opts); this.begin(); },
        onSelect: () => { this.audio.unlock(); this.showSelect(); },
      });
    }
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
          mode: g.mode, stage: g.opts.stageId, t: +s.t.toFixed(2), hearts: +s.hearts.toFixed(2), cannon: +s.cannon.x.toFixed(2),
          meter: s.meter, cap: s.meterCap, fever: s.fever.active, bodies: s.bodies.length, over: s.over, win: s.win,
          lanes: s.lanes.map((L, i) => ({ m: Math.ceil(L.m), f: +L.f.toFixed(2), tb: +g.ses!.tb(i).toFixed(1), cleared: L.cleared, walls: L.walls.map((w) => w.hp), jp: L.jp ? L.jp.ch : null })),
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
          t: s.t, p: s.p, fr: s.fr, vr: s.vr, digMul: s.digMul, meter: s.meter, meterCap: s.meterCap, hearts: s.hearts,
          fever: { active: s.fever.active, t: s.fever.t }, cannon: { ...s.cannon }, over: s.over, win: s.win,
          lanes: s.lanes.map((L) => ({ m: L.m, m0: L.m0, f: L.f, cleared: L.cleared, walls: L.walls.map((w) => ({ ...w })), jp: L.jp ? { ...L.jp } : null })),
          target: g.input.targetX, travel: travelPerU(g.sol), mode: g.mode,
        };
      },
      audio() { return g.audio.debug(); },
      pause() { g.pause(); },
      /** test helper: start a stage directly (no audio unlock: synthetic) */
      startStage(id: number, picks: Pick[] = []) { g.prepare({ stageId: id, picks }); g.begin(); },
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
