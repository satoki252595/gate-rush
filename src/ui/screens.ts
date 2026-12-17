// Screens (GDD 13.5 + 8): title, stage select, pause, win, lose, tap-to-resume, toasts, first-launch sound line.
// Rules: every button >= 48x48 (primary >= 56 high) and fully above y = 80% of the page; text >= 16 px;
// titles >= 28 px. Every callback runs SYNCHRONOUSLY inside the DOM pointerup / click listener.
import {
  dailyBestToday, dailyConfig, dailyStreak, dateKey, copyText, shareText, type DailyConfig,
} from '../game/daily';
import {
  STAR_INPAR, STAR_NODAMAGE, bestStarBits, isDailyUnlocked, isStageUnlocked, sanitizeSave, totalStars, type SaveData,
} from '../game/storage';
import { HAT_INFO, PICK_INFO, STAGE_INFO, stageInfo, type PickId, type SoundState, type StageId } from './data';
import { TAP_GUARD_MS, addTask, anim, bindTap, btn, easeOutCubic, h, now } from './dom';
/** R2.1: the lose card's "tap anywhere retries" waits for the card's entrance (fade 220 ms, bar 250 + 700 ms) */
export const CARD_RETRY_ARM_MS = 700;
import { formatScore, formatTime, leftText, loseReason } from './format';
import { ICON, PICK_ICON, hatIcon, stageThumb } from './icons';
import type { SoundHub } from './sound';
import { creditsSheetHtml, type CreditsManifest } from './credits';
import creditsManifest from '../../public/audio/manifest.json';

export type ScreenName = 'title' | 'select' | 'pause' | 'win' | 'lose' | 'resume';

/** Progress fields accepted instead of a whole `save` (any missing field falls back to defaults). */
export interface LooseProgress {
  stars?: number[];
  bestTime?: (number | null)[];
  hats?: (boolean | number)[];
  hat?: number;
}
export interface TitleOptions extends LooseProgress {
  /** preferred: the save (stars, hats, hat, Daily streak, audioHintSeen are read from it) */
  save?: SaveData;
  /** Daily streak override (default: computed from save) */
  streak?: number;
  /** first launch: show 「おと: ON ♪ / マナーモードなら OFF にしてね」 for 3 s (default: !save.audioHintSeen) */
  soundLine?: boolean;
  /** alias of soundLine */
  firstLaunch?: boolean;
  /** "today" for the Daily streak chip (default: now) */
  date?: Date;
  /** key art URL override (default: <base>art/title-diorama.jpg, rendered in-engine by dev/art.ts) */
  art?: string;
  /** the whole screen is the tap target; called synchronously in pointerup/click, then the title fades 0.25 s */
  onTap(): void;
}
export interface DailyOverride {
  stage?: number; pick?: string | null; best?: number | null; stars?: number; streak?: number; unlocked?: boolean;
}
export interface StageSelectOptions extends LooseProgress {
  /** preferred: the save (stars, best times, hats, Daily best / streak are read from it) */
  save?: SaveData;
  /** Daily card overrides (default: computed from the save and today's date, GDD 5.12) */
  daily?: DailyOverride;
  date?: Date;
  onStage(id: StageId): void;
  onDaily(cfg: DailyConfig): void;
  /** hat chosen (-1 = none); the screen updates itself, the caller persists `save.hat` */
  onHat(hat: number): void;
  /** optional back button (top-left, data-action="back") */
  onBack?(): void;
  /** after the Daily share line was copied (the UI copies it) */
  onShare?(text: string): void;
}
export interface Credit { title: string; author: string; licence: string }
export interface PauseOptions {
  credits?: Credit[];
  /** current speaker state for the 「おと ON/OFF」 row (default: last hud.setSound) */
  sound?: SoundState;
  onResume(): void;
  onRetry(): void;
  onSelect(): void;
  /** sound row tapped (default: the hud.onSound callback) */
  onSound?(): void;
}
/** the three star conditions of one run (sim `result().starConds`); par / time in seconds */
export interface StarConds { clear: boolean; noDamage: boolean; inPar: boolean; par: number; time: number; heartsLost?: number }

/**
 * One short line per star (R2 A3): 1 クリア, 2 ノーダメージ, 3 「◯びょうまで」 with par read from the stage table / result.
 * A missed star says why in the same line: 「ダメージ あり」, 「あと ◯びょう」 (this run's time minus par).
 */
export function starCaption(n: 1 | 2 | 3, c: StarConds): { text: string; ok: boolean } {
  if (n === 1) return { text: 'クリア', ok: c.clear };
  if (n === 2) return { text: c.noDamage ? 'ノーダメージ' : 'ダメージ あり', ok: c.noDamage };
  const par = Math.round(c.par);
  return c.inPar ? { text: `${par}びょうまで`, ok: true } : { text: `あと ${Math.max(1, Math.ceil(c.time - c.par - 1e-9))}びょう`, ok: false };
}
/** the next star worth chasing on a stage card: first missing of クリア / ノーダメージ / par (null = all three) */
export function nextStarText(bits: number, par: number): string | null {
  if (!(bits & 1)) return 'クリア';
  if (!(bits & STAR_NODAMAGE)) return 'ノーダメージ';
  if (!(bits & STAR_INPAR)) return `${Math.round(par)}びょうまで`;
  return null;
}

export interface WinOptions {
  stage?: StageId | number;
  /** alias of stage */
  stageId?: number;
  stars: number;
  /** the three star conditions of this run (default: derived from `stars`, par from the stage table) */
  starConds?: StarConds;
  score: number;
  /** clear time in seconds */
  time: number;
  /** stored best time AFTER recording this run (null = none) */
  bestTime?: number | null;
  /** this run set a new best time */
  newBest?: boolean;
  /** hat index unlocked by this run (0..4); or `true` together with hatIndex; -1 / false / undefined = none */
  newHat?: number | boolean;
  hatIndex?: number;
  /** Snowpack offer; default: all three when `next` is true, none otherwise */
  picks?: PickId[] | null;
  /** a next stage exists (enables the default Snowpack offer) */
  next?: boolean;
  /** x999 teaser override (default: stage 3 or 4, not Daily) */
  teaser?: boolean;
  /** Daily result (truthy: title says デイリー クリア!, no teaser) */
  daily?: boolean | string | null;
  /** share line copied by the share button (data-action="share") */
  share?: string | null;
  /** alternative to `share`: called by the share button; a returned string is copied */
  onShare?(): unknown;
  onNext(pick: PickId | null): void;
  /** a Snowpack card was toggled (for the upgrade_pick SFX) */
  onPick?(pick: PickId | null): void;
  onRetry?(): void;
  onSelect?(): void;
  /** star n popped (for star_pop SFX) */
  onStar?(n: 1 | 2 | 3): void;
  /** score count-up tick, at most 20/s (for countup_tick SFX) */
  onCountTick?(): void;
  /** alias of onCountTick */
  onTick?(): void;
}
export interface LoseOptions {
  stage?: StageId | number;
  stageId?: number;
  /** remaining horde in % of the stage total (SimResult.leftPct) */
  leftPct: number;
  /** breached lanes 0..3 (SimResult.breached) */
  breached?: number[];
  timeout?: boolean;
  /** reason line override (default from breached/timeout, GDD 8) */
  reason?: string;
  /** 「おしい!」 override (default: leftPct < 15) */
  near?: boolean;
  onRetry(): void;
  onSelect(): void;
}
export interface ResumeOptions { onResume(): void }

export interface ScreensApi {
  title(o: TitleOptions): void;
  stageSelect(o: StageSelectOptions): void;
  pause(o: PauseOptions): void;
  win(o: WinOptions): void;
  lose(o: LoseOptions): void;
  /** also accepts the onResume function directly */
  resume(o: ResumeOptions | (() => void)): void;
  toast(text: string, ms?: number): void;
  /** first-launch sound line as a toast with the speaker icon (default 3000 ms) */
  soundLine(ms?: number): void;
  /** close any open screen (fade 0.2 s) and toasts */
  hideAll(): void;
  /** landscape: full-window 「たてにしてね」 overlay with a rotating-phone icon (swallows every touch) */
  rotate(on: boolean): void;
  readonly current: ScreenName | null;
}

interface Open { name: ScreenName; el: HTMLElement; armedAt: number; cleanups: (() => void)[]; closing: boolean }

const BASE: string = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
const starRow = (n: number): string =>
  [1, 2, 3].map((i) => `<span class="gr-ministar${i <= n ? ' is-on' : ''}">${ICON.star}</span>`).join('');
/** the given save, or one built (sanitised) from loose progress fields */
const asSave = (o: { save?: SaveData } & LooseProgress): SaveData =>
  o.save ?? sanitizeSave({ v: 3, stars: o.stars, bestTime: o.bestTime, hats: o.hats, hat: o.hat });
const stageOf = (o: { stage?: number; stageId?: number }): number =>
  Math.min(5, Math.max(1, Math.round(Number(o.stage ?? o.stageId) || 1)));

/**
 * Lose reason line (GDD 8, QA C11) in words a child reads: lanes are the numbers 1-4 shown on the lane clock.
 * [1] -> 「2ばんが とっぱされた」, [1,3] -> 「2ばんと 4ばんが とっぱされた」, [0,1,3] -> 「1・2・4ばんが とっぱされた」,
 * all four -> 「ぜんぶ とっぱされた」, timeout -> 「じかんぎれ」.
 */
export const loseReasonText = loseReason; // single implementation in format.ts (unit-tested)

/** rotate-the-phone glyph: a phone turning from landscape to portrait, with a curved arrow */
const ROTATE_SVG = `<svg viewBox="0 0 96 96" aria-hidden="true">
<path d="M18 30a34 34 0 0 1 30-16" fill="none" stroke="#14234B" stroke-width="9" stroke-linecap="round"/>
<path d="M18 30a34 34 0 0 1 30-16" fill="none" stroke="#FFC93C" stroke-width="5" stroke-linecap="round"/>
<path d="M44 6l9 8-10 7" fill="none" stroke="#14234B" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M44 6l9 8-10 7" fill="none" stroke="#FFC93C" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
<g class="gr-rotate-phone"><rect x="31" y="22" width="34" height="56" rx="7" fill="#fff" stroke="#14234B" stroke-width="4"/>
<rect x="36" y="29" width="24" height="38" rx="2.5" fill="#8FD3FF"/><circle cx="48" cy="72" r="2.6" fill="#14234B"/></g>
</svg>`;

/** a cheering blue toy soldier (cute, cheap: one SVG, arms up; CSS hops it) */
function cheerSvg(): string {
  return `<svg class="gr-cheer-svg" viewBox="0 0 48 56" aria-hidden="true">
<ellipse cx="24" cy="53" rx="14" ry="3" fill="#14234B" opacity=".25"/>
<g class="gr-cheer-arm gr-cheer-arm--l"><path d="M13 33L5 20" stroke="#14234B" stroke-width="9" stroke-linecap="round"/><path d="M13 33L5 20" stroke="#2F7DFF" stroke-width="5" stroke-linecap="round"/><circle cx="5" cy="19" r="4.2" fill="#fff" stroke="#14234B" stroke-width="2.4"/></g>
<g class="gr-cheer-arm gr-cheer-arm--r"><path d="M35 33L43 20" stroke="#14234B" stroke-width="9" stroke-linecap="round"/><path d="M35 33L43 20" stroke="#2F7DFF" stroke-width="5" stroke-linecap="round"/><circle cx="43" cy="19" r="4.2" fill="#fff" stroke="#14234B" stroke-width="2.4"/></g>
<rect x="15" y="42" width="7" height="9" rx="3" fill="#1B3E9E" stroke="#14234B" stroke-width="2.4"/><rect x="26" y="42" width="7" height="9" rx="3" fill="#1B3E9E" stroke="#14234B" stroke-width="2.4"/>
<rect x="10" y="22" width="28" height="24" rx="11" fill="#2F7DFF" stroke="#14234B" stroke-width="3"/>
<path d="M10 36h28" stroke="#fff" stroke-width="3" opacity=".55"/>
<circle cx="24" cy="18" r="12" fill="#FFE3C8" stroke="#14234B" stroke-width="3"/>
<path d="M11.5 16C12 6 36 6 36.5 16z" fill="#1B3E9E" stroke="#14234B" stroke-width="3" stroke-linejoin="round"/><rect x="21" y="3" width="6" height="6" rx="2" fill="#FFC93C" stroke="#14234B" stroke-width="2"/>
<path d="M18 19.5q2 2.6 4 0M26 19.5q2 2.6 4 0" fill="none" stroke="#14234B" stroke-width="2.4" stroke-linecap="round"/>
<path d="M19.5 24c2.6 3.4 6.4 3.4 9 0z" fill="#E5352B" stroke="#14234B" stroke-width="2" stroke-linejoin="round"/>
<circle cx="15.5" cy="23" r="2.6" fill="#FF9DB0" opacity=".7"/><circle cx="32.5" cy="23" r="2.6" fill="#FF9DB0" opacity=".7"/>
</svg>`;
}

function fortSvg(): string {
  return `<svg class="gr-fort-svg" viewBox="0 0 220 120" aria-hidden="true">
<ellipse cx="110" cy="112" rx="104" ry="14" fill="#14234B" opacity=".12"/>
<path d="M8 112c8-26 40-38 102-38s94 12 102 38z" fill="#F4FAFF" stroke="#BBD2EE" stroke-width="3"/>
<g fill="#E2EEFB" stroke="#BBD2EE" stroke-width="2"><rect x="30" y="86" width="26" height="16" rx="5"/><rect x="164" y="86" width="26" height="16" rx="5"/><rect x="58" y="94" width="24" height="14" rx="5"/><rect x="138" y="94" width="24" height="14" rx="5"/></g>
<circle cx="110" cy="66" r="34" fill="#fff" stroke="#14234B" stroke-width="3.5"/>
<path d="M78 74c10 8 54 8 64 0l3 9c-12 9-58 9-70 0z" fill="#E5352B" stroke="#14234B" stroke-width="3" stroke-linejoin="round"/>
<path d="M134 80l10 22-11-2z" fill="#E5352B" stroke="#14234B" stroke-width="2.5" stroke-linejoin="round"/>
<circle cx="98" cy="60" r="5.5" fill="#14234B"/><circle cx="122" cy="60" r="5.5" fill="#14234B"/><circle cx="99.6" cy="58.2" r="1.8" fill="#fff"/><circle cx="123.6" cy="58.2" r="1.8" fill="#fff"/>
<path d="M104 70c3.5 3 8.5 3 12 0" fill="none" stroke="#14234B" stroke-width="3" stroke-linecap="round"/>
<circle cx="90" cy="69" r="4" fill="#FF9DB0" opacity=".6"/><circle cx="130" cy="69" r="4" fill="#FF9DB0" opacity=".6"/>
<rect x="95" y="14" width="30" height="22" rx="7" fill="#2F7DFF" stroke="#14234B" stroke-width="3.5"/>
<rect x="91" y="8" width="38" height="10" rx="5" fill="#1B3E9E" stroke="#14234B" stroke-width="3"/>
<rect x="101" y="20" width="5" height="12" rx="2.5" fill="#8FC1FF"/>
</svg>`;
}

export function createScreens(root: HTMLElement, hub: SoundHub): ScreensApi {
  const layer = h('div', 'gr-ui gr-screens');
  root.appendChild(layer);
  const toastLayer = h('div', 'gr-toasts');
  layer.appendChild(toastLayer);

  // height class for layout rules (stage select grid < 600 px, emblem only when tall enough)
  const setHc = (): void => {
    const H = layer.clientHeight || root.clientHeight || window.innerHeight;
    layer.setAttribute('data-hc', H < 600 ? 's' : H < 720 ? 'm' : 'l');
    layer.style.setProperty('--h', `${H}px`);
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(setHc).observe(layer);
  else window.addEventListener('resize', setHc);
  setHc();

  let cur: Open | null = null;

  function open(name: ScreenName): Open {
    if (cur) closeCur(140);
    setHc();
    const el = h('div', `gr-scr gr-scr--${name}`);
    el.setAttribute('data-screen', name);
    layer.insertBefore(el, toastLayer);
    const o: Open = { name, el, armedAt: now() + TAP_GUARD_MS, cleanups: [], closing: false };
    cur = o;
    anim(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
    return o;
  }
  function closeCur(ms = 200): void {
    const c = cur;
    if (!c) return;
    cur = null;
    c.closing = true;
    for (const f of c.cleanups) { try { f(); } catch { /* ignore */ } }
    c.el.classList.add('is-leaving');
    anim(c.el, [{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in', fill: 'forwards' });
    setTimeout(() => c.el.remove(), ms + 40);
  }
  /** Bind a screen action: closes the screen, then calls fn synchronously (same pointerup stack). */
  function act(o: Open, el: HTMLElement, fn: () => void, close = true, fadeMs = 200): void {
    bindTap(el, () => {
      if (o.closing || cur !== o) return;
      if (close) closeCur(fadeMs);
      fn();
    }, { armedAt: () => o.armedAt });
  }
  /** Scrollable credits sheet over the pause screen (content: src/ui/credits.ts); 「とじる」 returns to the pause menu. */
  function openCreditsSheet(parent: HTMLElement): void {
    if (parent.querySelector('.gr-credits-sheet')) return;
    const sheet = h('div', 'gr-credits-sheet',
      '<div class="gr-cs-head"><h2>クレジット / Credits</h2></div><div class="gr-cs-body" data-scroll></div>');
    sheet.setAttribute('data-ui', '');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'クレジット');
    sheet.setAttribute('data-sheet', 'credits');
    const body = sheet.querySelector('.gr-cs-body') as HTMLElement;
    body.innerHTML = `<p class="gr-cs-game">ゆきのとりで (Gate Rush: Snow Line)</p>${creditsSheetHtml(creditsManifest as CreditsManifest)}<div class="gr-cs-end"></div>`;
    const close = btn('gr-btn gr-btn--text gr-cs-close','<span>とじる</span>');
    close.setAttribute('data-action', 'credits-close');
    bindTap(close, () => sheet.remove());
    sheet.querySelector('.gr-cs-head')?.appendChild(close);
    parent.appendChild(sheet);
  }
  function soundBtn(): HTMLButtonElement {
    const b = btn('gr-ibtn gr-snd gr-scr-snd', '<span class="gr-snd-ico"></span><span class="gr-snd-ring"></span>', 'おと');
    b.setAttribute('data-action', 'sound-toggle');
    hub.register(b);
    bindTap(b, () => hub.tap());
    return b;
  }
  function later(o: Open, ms: number, fn: () => void): void {
    const id = setTimeout(fn, ms);
    o.cleanups.push(() => clearTimeout(id));
  }

  // ---------------------------------------------------------------- toasts
  let toastEl: HTMLElement | null = null;
  function showToast(html: string, ms: number, cls = ''): void {
    if (toastEl) { const old = toastEl; anim(old, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }); setTimeout(() => old.remove(), 140); }
    const t = h('div', `gr-toast ${cls}`, html);
    t.setAttribute('role', 'status');
    toastLayer.appendChild(t);
    toastEl = t;
    anim(t, [{ opacity: 0, transform: 'translateY(-8px) scale(.92)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }], { duration: 220, easing: 'ease-out' });
    setTimeout(() => {
      if (!t.isConnected) return;
      anim(t, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 260, fill: 'forwards' });
      setTimeout(() => { t.remove(); if (toastEl === t) toastEl = null; }, 280);
    }, Math.max(600, ms));
  }

  let rotEl: HTMLElement | null = null; // landscape overlay (lazy)
  const api: ScreensApi = {
    // ------------------------------------------------------------ title
    title(o) {
      const s = open('title');
      const save = asSave(o);
      const today = dateKey(o.date ?? new Date());
      const streak = o.streak ?? dailyStreak(save, today);
      const total = totalStars(save);
      const anyHat = save.hats.some(Boolean);
      const line = o.soundLine ?? o.firstLaunch ?? !save.audioHintSeen;
      const art = o.art ?? `${BASE}art/title-diorama.jpg`;
      const flakes = Array.from({ length: 16 }, (_, i) => {
        const x = (i * 37 + 11) % 100, d = 6 + ((i * 7) % 6), dl = -((i * 1.3) % 7), sz = 5 + ((i * 5) % 6);
        return `<i style="left:${x}%;width:${sz}px;height:${sz}px;animation-duration:${d}s;animation-delay:${dl.toFixed(1)}s"></i>`;
      }).join('');
      s.el.setAttribute('data-action', 'start');
      s.el.setAttribute('role', 'button');
      s.el.setAttribute('aria-label', 'タップ ではじめる');
      s.el.innerHTML = `
<div class="gr-title-art"><img alt="" src="${esc(art)}" decoding="async" draggable="false"></div>
<div class="gr-title-shade"></div>
<div class="gr-flakes">${flakes}</div>
<div class="gr-logo">
  <div class="gr-logo-jp"><span class="gr-logo-flake gr-logo-flake--l">${ICON.snowflake}</span>ゆきのとりで<span class="gr-logo-flake gr-logo-flake--r">${ICON.snowflake}</span></div>
  <div class="gr-logo-en">GATE RUSH: SNOW LINE</div>
</div>
<div class="gr-title-tap"><span class="gr-title-tap-in"><span class="gr-title-hand">${ICON.hand}</span><span>タップ ではじめる</span></span></div>
${line ? `<div class="gr-soundline"><span class="gr-soundline-ico">${ICON.speakerOn}</span><span class="gr-soundline-t"><b>おと: ON ♪</b><span>マナーモードなら OFF にしてね</span></span></div>` : ''}
${total > 0 || anyHat ? `<div class="gr-title-row"><span class="gr-trow-stars">${ICON.star}<b>${total}</b><span>/15</span></span><span class="gr-trow-hats">${save.hats.map((u, i) => `<span class="gr-trow-hat${u ? '' : ' is-locked'}${save.hat === i ? ' is-sel' : ''}">${hatIcon(i)}</span>`).join('')}</span></div>` : ''}
${streak > 0 ? `<div class="gr-streak">${ICON.flame}<span>${streak}にち れんぞく</span></div>` : ''}`;
      s.el.appendChild(soundBtn());
      bindTap(s.el, () => {
        if (s.closing || cur !== s) return;
        closeCur(250);
        o.onTap();
      }, { armedAt: () => s.armedAt });
    },

    // ------------------------------------------------------------ stage select
    stageSelect(o) {
      const s = open('select');
      const save = asSave(o);
      const today = dateKey(o.date ?? new Date());
      const dov = o.daily ?? {};
      const base = dailyConfig(today);
      const cfg: DailyConfig = { ...base, stage: (dov.stage ? Math.min(5, Math.max(1, Math.round(dov.stage))) : base.stage) as DailyConfig['stage'], pick: dov.pick !== undefined ? ((dov.pick && dov.pick in PICK_INFO ? dov.pick : null) as DailyConfig['pick']) : base.pick };
      const dailyOpen = dov.unlocked ?? isDailyUnlocked(save);
      const best = dov.best !== undefined ? (dov.best == null ? null : { score: dov.best, stars: dov.stars ?? 0 }) : dailyBestToday(save, today);
      const streak = dov.streak ?? dailyStreak(save, today);
      let hat = save.hat >= 0 && save.hats[save.hat] ? save.hat : -1;
      const unlockedHats = [-1, ...[0, 1, 2, 3, 4].filter((i) => save.hats[i])];
      const firstOpen = [1, 2, 3, 4, 5].find((id) => isStageUnlocked(save, id) && save.stars[id - 1] === 0) ?? -1;

      s.el.innerHTML = `<div class="gr-sel-bg"></div>`;
      const wrap = h('div', 'gr-sel-wrap');

      // header
      const head = h('div', 'gr-sel-head');
      if (o.onBack) {
        const b = btn('gr-ibtn gr-ibtn--light gr-back', ICON.back, 'もどる');
        b.setAttribute('data-action', 'back');
        act(s, b, () => o.onBack?.());
        head.appendChild(b);
      }
      head.appendChild(h('div', 'gr-sel-title gr-title-text', 'ステージえらび'));
      head.appendChild(soundBtn());

      // daily
      const drow = h('div', 'gr-daily-row');
      const day = Number(cfg.date.slice(8, 10));
      const pick = cfg.pick ? `<i class="gr-daily-pick" aria-label="${PICK_INFO[cfg.pick].name}">${PICK_ICON[cfg.pick]}</i>` : '';
      const side = !dailyOpen
        ? `<span class="gr-daily-lock">${ICON.lock}</span>`
        : best
          ? `<span class="gr-daily-best"><span>ベスト</span><b>${formatScore(best.score)}</b></span>`
          : `<span class="gr-daily-play">${ICON.play}</span>`;
      const dbtn = btn(`gr-card gr-daily${dailyOpen ? '' : ' is-locked'}`,
        `<span class="gr-daily-cal">${ICON.calendar}<b class="gr-daily-day">${day}</b>${dailyOpen && streak > 0 ? `<span class="gr-daily-streak" aria-label="${streak}にち れんぞく">${ICON.flame}<b>${streak}</b></span>` : ''}</span>
<span class="gr-daily-txt"><b>きょうの チャレンジ</b><span>${dailyOpen ? `ステージ${cfg.stage}${pick}` : 'ステージ1 クリアで'}</span></span>
<span class="gr-daily-side">${side}</span>`,
        'きょうの チャレンジ');
      dbtn.setAttribute('data-daily', '');
      bindTap(dbtn, () => {
        if (s.closing || cur !== s) return;
        if (!dailyOpen) { api.toast('ステージ1 を クリアしてね'); return; }
        closeCur();
        o.onDaily(cfg);
      }, { armedAt: () => s.armedAt });
      drow.appendChild(dbtn);
      if (dailyOpen && best) {
        const sh = btn('gr-ibtn gr-ibtn--light gr-share', ICON.share, 'シェア');
        sh.setAttribute('data-action', 'share');
        const text = shareText(cfg, best.stars, best.score);
        bindTap(sh, () => {
          void copyText(text).then((ok) => api.toast(ok ? 'コピーしたよ!' : 'コピーできなかった…'));
          o.onShare?.(text);
        }, { armedAt: () => s.armedAt });
        drow.appendChild(sh);
      }

      // stage cards
      const list = h('div', 'gr-sel-list');
      for (const info of STAGE_INFO) {
        const id = info.id;
        const locked = !isStageUnlocked(save, id);
        const st = save.stars[id - 1];
        const bt = save.bestTime[id - 1];
        // R2 A3: the next star to earn, from the best run's condition bits (par from the stage table)
        // R2.1: no goal for a stage whose stars come from a pre-R2 save (bits unknown) until it is replayed
        const bits = bestStarBits(save, id);
        const nx = locked || st >= 3 || bits === null ? null : nextStarText(bits, info.par);
        const card = btn(`gr-card gr-stage${locked ? ' is-locked' : ''}${id === firstOpen ? ' is-next' : ''}`,
          `<span class="gr-stage-art">${stageThumb(id)}</span>
<span class="gr-stage-num">${id}</span>
<span class="gr-stage-name">${info.name}</span>
${nx ? `<span class="gr-stage-next">★ ${nx}</span>` : ''}
<span class="gr-stage-meta"><span class="gr-stars-mini">${starRow(st)}</span><span class="gr-stage-time">${bt != null ? formatTime(bt) : '-:--'}</span></span>
${locked ? `<span class="gr-stage-lock">${ICON.lock}</span>` : ''}`,
          `ステージ${id} ${info.name}${locked ? ' (ロック)' : ''}`);
        card.setAttribute('data-stage', String(id));
        card.style.setProperty('--sky-a', info.skyTop);
        card.style.setProperty('--sky-b', info.skyBot);
        bindTap(card, () => {
          if (s.closing || cur !== s) return;
          if (locked) { api.toast(`ステージ${id - 1} を クリアしてね`); return; }
          closeCur();
          o.onStage(id);
        }, { armedAt: () => s.armedAt });
        list.appendChild(card);
      }

      // hats: a cycling cell in the 2-column grid (short pages), a full row otherwise
      const cell = btn('gr-card gr-hatcell', '', 'ぼうし');
      cell.setAttribute('data-hat-cycle', '');
      list.appendChild(cell);
      const row = h('div', 'gr-hatrow');
      row.innerHTML = `<div class="gr-hatrow-lbl">ぼうし</div>`;
      const rowBtns = h('div', 'gr-hatrow-btns');
      row.appendChild(rowBtns);
      const hatBtns: HTMLButtonElement[] = [];
      for (const i of [-1, 0, 1, 2, 3, 4]) {
        const locked = i >= 0 && !save.hats[i];
        const b = btn(`gr-hatbtn${locked ? ' is-locked' : ''}`, `${hatIcon(i)}${locked ? `<span class="gr-hatbtn-lock">${ICON.lock}</span>` : ''}`,
          i < 0 ? 'ぼうし なし' : HAT_INFO[i].name);
        b.setAttribute('data-hat', String(i));
        bindTap(b, () => {
          if (s.closing || cur !== s) return;
          if (locked) { api.toast(`ステージ${i + 1} を ★3 で ゲット`); return; }
          hat = i; paintHat(); o.onHat(i);
        }, { armedAt: () => s.armedAt });
        hatBtns.push(b);
        rowBtns.appendChild(b);
      }
      bindTap(cell, () => {
        if (s.closing || cur !== s) return;
        if (unlockedHats.length <= 1) { api.toast('★3 で ぼうしが もらえるよ'); return; }
        const k = unlockedHats.indexOf(hat);
        hat = unlockedHats[(k + 1) % unlockedHats.length];
        paintHat(); o.onHat(hat);
      }, { armedAt: () => s.armedAt });

      const fort = h('div', 'gr-sel-fort', `${fortSvg()}<span class="gr-sel-fort-hat"></span>`);
      const fortHat = fort.querySelector('.gr-sel-fort-hat') as HTMLElement;
      function paintHat(): void {
        const got = unlockedHats.length > 1;
        cell.classList.toggle('is-empty', !got);
        cell.innerHTML = `<span class="gr-hatcell-lbl">ぼうし</span><span class="gr-hatcell-ico">${got ? hatIcon(hat) : ICON.lock}</span><span class="gr-hatcell-name">${got ? (hat < 0 ? 'なし' : HAT_INFO[hat].name) : '★3 で ゲット'}</span>`;
        for (const b of hatBtns) {
          const sel = Number(b.getAttribute('data-hat')) === hat;
          b.classList.toggle('is-sel', sel);
          b.setAttribute('aria-pressed', sel ? 'true' : 'false');
        }
        fortHat.innerHTML = hat >= 0 ? hatIcon(hat) : '';
      }
      paintHat();

      wrap.append(head, drow, list, row);
      s.el.append(wrap, fort);
    },

    // ------------------------------------------------------------ pause
    pause(o) {
      const s = open('pause');
      s.el.innerHTML = `<div class="gr-dim"></div><div class="gr-pause-title gr-title-text">ひとやすみ</div>`;
      const col = h('div', 'gr-pause-btns');
      const b1 = btn('gr-btn gr-btn--primary', `${ICON.play}<span>つづける</span>`);
      b1.setAttribute('data-action', 'resume');
      act(s, b1, o.onResume);
      const b2 = btn('gr-btn gr-btn--light', `${ICON.retry}<span>やりなおす</span>`);
      b2.setAttribute('data-action', 'pause-retry');
      act(s, b2, o.onRetry);
      const b3 = btn('gr-btn gr-btn--light', `${ICON.grid}<span>ステージえらび</span>`);
      b3.setAttribute('data-action', 'pause-select');
      act(s, b3, o.onSelect);
      col.append(b1, b2, b3);
      const snd = btn('gr-soundrow', `<span class="gr-snd-ico"></span><span class="gr-snd-txt">おと ON</span><span class="gr-switch"><i></i></span>`, 'おと');
      snd.setAttribute('data-action', 'sound-toggle');
      if (o.sound) hub.set(o.sound);
      hub.register(snd);
      bindTap(snd, () => (o.onSound ? o.onSound() : hub.tap()), { armedAt: () => s.armedAt });
      s.el.append(col, snd);
      // CC BY 4.0 attribution: title / author (licence) per line + a visible link to the full credits page
      // (sources, licence links, changes made); shown even if the audio manifest failed to load
      const cr = h('div', 'gr-credits');
      cr.innerHTML = (o.credits ?? []).map((c) => `<div>♪ ${esc(c.title)} / ${esc(c.author)} (${esc(c.licence)})</div>`).join('');
      // the full credits open as a sheet INSIDE the pause screen (a new tab would come back as a second game instance)
      // a text link (like the old <a>): not a chrome button, so no data-ui-button; data-ui keeps it off the steering input
      const crLink = h('button', 'gr-credits-link', 'クレジット・ライセンス');
      crLink.type = 'button';
      crLink.setAttribute('data-ui', '');
      crLink.setAttribute('data-action', 'credits');
      bindTap(crLink, () => openCreditsSheet(s.el), { armedAt: () => s.armedAt });
      cr.appendChild(crLink);
      s.el.appendChild(cr);
    },

    // ------------------------------------------------------------ win
    win(o) {
      const s = open('win');
      const id = stageOf(o);
      const stars = Math.max(0, Math.min(3, Math.round(o.stars)));
      // the three conditions (one star each, independent); without a result: the first N conditions, par from the stage table
      const conds: StarConds = o.starConds ?? { clear: stars >= 1, noDamage: stars >= 2, inPar: stars >= 3, par: stageInfo(id).par, time: o.time };
      const got = [conds.clear, conds.noDamage, conds.inPar];
      const offer: PickId[] = o.picks ?? (o.next ? ['rapid', 'thick', 'frost'] : []);
      const picks = offer.filter((p) => p in PICK_INFO).slice(0, 3);
      const teaser = o.teaser ?? (!o.daily && (id === 3 || id === 4));
      const hatWon = typeof o.newHat === 'boolean' ? (o.newHat ? o.hatIndex ?? id - 1 : -1) : o.newHat ?? -1;
      const tick = o.onCountTick ?? o.onTick;
      let pick: PickId | null = null;
      const confetti = Array.from({ length: 22 }, (_, i) => {
        const x = (i * 41 + 7) % 100, d = 2.6 + ((i * 3) % 5) * 0.45, dl = ((i * 0.37) % 2.2).toFixed(2);
        const c = ['#FFC93C', '#2F7DFF', '#FFFFFF', '#9BE564', '#FF8A7A'][i % 5];
        return `<i style="left:${x}%;background:${c};animation-duration:${d}s;animation-delay:-${dl}s"></i>`;
      }).join('');
      s.el.innerHTML = `<div class="gr-win-bg"></div><div class="gr-confetti">${confetti}</div>`;
      const col = h('div', `gr-col gr-win-col${picks.length ? ' has-picks' : ''}`);
      let lineHtml: string;
      if (hatWon >= 0 && hatWon < 5) {
        lineHtml = `<span class="gr-line-hat">${hatIcon(hatWon)}</span><span>ぼうし ゲット! <b>${HAT_INFO[hatWon].name}</b></span>`;
      } else if (o.newBest) {
        lineHtml = `<span class="gr-new">NEW</span><span>ベスト タイム <b>${formatTime(o.time)}</b></span>`;
      } else {
        lineHtml = `<span>タイム <b>${formatTime(o.time)}</b>${o.bestTime != null ? ` · ベスト ${formatTime(o.bestTime)}` : ''}</span>`;
      }
      col.innerHTML = `
<div class="gr-emblem-wrap"><img class="gr-emblem" alt="" src="${BASE}art/emblem-win.jpg" decoding="async" draggable="false"></div>
<div class="gr-win-title gr-title-text">${o.daily ? 'デイリー クリア!' : `ステージ${id} クリア!`}</div>
<div class="gr-stars${teaser ? ' has-teaser' : ''}">${teaser ?`<div class="gr-teaser"><span class="gr-teaser-gate">${ICON.gateArch}</span><span class="gr-teaser-t">x999 ???</span></div>` : ''}${[1, 2, 3].map((i) => `<span class="gr-star${got[i - 1] ? ' is-earned' : ''}" data-star="${i}"><span class="e">${ICON.star}</span><span class="f">${ICON.star}</span></span>`).join('')}</div>
<div class="gr-starcaps">${([1, 2, 3] as const).map((i) => { const c = starCaption(i, conds); return `<span class="gr-starcap${c.ok ? ' is-ok' : ' is-miss'}" data-cap="${i}">${c.text}</span>`; }).join('')}</div>
<div class="gr-scorerow"><span class="gr-cheer gr-cheer--l">${cheerSvg()}</span><div class="gr-score"><span class="gr-score-lbl">スコア</span><span class="gr-score-num">0</span></div><span class="gr-cheer gr-cheer--r">${cheerSvg()}</span></div>
<div class="gr-win-line">${lineHtml}</div>`;
      if (picks.length) {
        const pw = h('div', 'gr-picks-wrap', `<div class="gr-picks-lbl">ゆきパックを ひとつ えらぼう</div>`);
        const pr = h('div', 'gr-picks');
        const cards: HTMLButtonElement[] = [];
        for (const p of picks) {
          // a downside line only for a pick that has one (v2 r1: none of the shipped picks costs enemy mass)
          const cav = PICK_INFO[p].caveat ?? '';
          const c = btn('gr-pick', `<span class="gr-pick-ico">${PICK_ICON[p]}</span><span class="gr-pick-name">${PICK_INFO[p].name}</span><span class="gr-pick-eff">${PICK_INFO[p].effect}</span>${cav ? `<span class="gr-pick-cav">${esc(cav)}</span>` : ''}<span class="gr-pick-check">${ICON.check}</span>`,
            `${PICK_INFO[p].name} ${PICK_INFO[p].effect}${cav ? ` ${cav}` : ''}`);
          c.setAttribute('data-pick', p);
          c.setAttribute('aria-pressed', 'false');
          bindTap(c, () => {
            if (s.closing || cur !== s) return;
            pick = pick === p ? null : p;
            for (const k of cards) {
              const on = k.getAttribute('data-pick') === pick;
              k.classList.toggle('is-sel', on);
              k.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
            pr.classList.toggle('has-sel', pick !== null);
            o.onPick?.(pick);
          }, { armedAt: () => s.armedAt });
          cards.push(c);
          pr.appendChild(c);
        }
        pw.appendChild(pr);
        col.appendChild(pw);
      }
      const row = h('div', 'gr-btnrow');
      const left = o.onRetry ? btn('gr-btn gr-btn--light gr-btn--icon', ICON.retry, 'もういちど') : h('span', 'gr-btn-spacer');
      if (o.onRetry) { left.setAttribute('data-action', 'retry'); act(s, left, () => o.onRetry?.()); }
      const next = btn('gr-btn gr-btn--primary gr-btn--big', `<span>つぎへ</span>${ICON.play}`);
      next.setAttribute('data-action', 'next');
      act(s, next, () => o.onNext(pick));
      let right: HTMLElement = h('span', 'gr-btn-spacer');
      if (o.share || o.onShare) {
        right = btn('gr-btn gr-btn--light gr-btn--icon', ICON.share, 'シェア');
        right.setAttribute('data-action', 'share');
        bindTap(right, () => {
          const r = o.onShare?.();
          const text = typeof r === 'string' ? r : o.share;
          if (text) void copyText(text).then((ok) => api.toast(ok ? 'コピーしたよ!' : 'コピーできなかった…'));
          else if (r && typeof (r as Promise<unknown>).then === 'function') {
            void (r as Promise<unknown>).then((ok) => api.toast(ok !== false ? 'コピーしたよ!' : 'コピーできなかった…'));
          }
        }, { armedAt: () => s.armedAt });
      } else if (o.onSelect) {
        right = btn('gr-btn gr-btn--light gr-btn--icon', ICON.grid, 'ステージえらび');
        right.setAttribute('data-action', 'select');
        act(s, right, () => o.onSelect?.());
      }
      row.append(left, next, right);
      col.appendChild(row);
      s.el.append(col, soundBtn());

      // stars pop one by one 0.35 s apart, score counts up over 1.2 s
      const starEls = Array.from(col.querySelectorAll('.gr-star.is-earned')) as HTMLElement[];
      // captions of earned stars wait dim until their star pops; missed ones are readable at once (R2 A3)
      for (const c of Array.from(col.querySelectorAll('.gr-starcap.is-ok')) as HTMLElement[]) c.classList.add('is-wait');
      starEls.forEach((se, i) => later(s, 260 + i * 350, () => {
        const f = se.querySelector('.f') as HTMLElement;
        col.querySelector(`.gr-starcap[data-cap="${se.getAttribute('data-star')}"]`)?.classList.remove('is-wait');
        se.classList.add('is-popped');
        anim(f, [
          { transform: 'scale(0) rotate(-40deg)', opacity: 0 },
          { transform: 'scale(1.35) rotate(8deg)', opacity: 1, offset: 0.6 },
          { transform: 'scale(1) rotate(0)', opacity: 1 },
        ], { duration: 380, easing: 'ease-out', fill: 'forwards' });
        o.onStar?.((i + 1) as 1 | 2 | 3);
      }));
      const num = col.querySelector('.gr-score-num') as HTMLElement;
      const target = Math.max(0, Math.round(o.score));
      const t0 = now() + 200;
      let lastTick = 0;
      const stop = addTask((t) => {
        const k = Math.max(0, Math.min(1, (t - t0) / 1200));
        num.textContent = formatScore(target * easeOutCubic(k));
        if (k > 0 && k < 1 && t - lastTick >= 50) { lastTick = t; tick?.(); }
        return k < 1;
      });
      s.cleanups.push(() => { stop(); num.textContent = formatScore(target); });
    },

    // ------------------------------------------------------------ lose
    lose(o) {
      const s = open('lose');
      const left = Math.max(0, o.leftPct);
      const near = o.near ?? (left > 0 && left < 15);
      s.el.innerHTML = `<div class="gr-lose-bg"></div>
<div class="gr-emblem-wrap gr-emblem-wrap--lose"><img class="gr-emblem" alt="" src="${BASE}art/emblem-lose.jpg" decoding="async" draggable="false"></div>
<div class="gr-lose-title gr-title-text">ざんねん…</div>
<div class="gr-reason"><span>${esc(o.reason ?? loseReasonText(o.breached ?? [], !!o.timeout))}</span></div>
<div class="gr-left">${near ? '<span class="gr-oshii">おしい!</span>' : ''}<span class="gr-left-t">${leftText(left)}</span></div>
<div class="gr-left-bar"><i style="transform:scaleX(${(Math.min(100, left) / 100).toFixed(3)})"></i></div>
<div class="gr-beaten">${Math.max(0, Math.min(100, Math.round(100 - left)))}% たおした</div>`;
      // the red part shrinks to what is left (how much of the horde was beaten reads at a glance)
      const bar = s.el.querySelector('.gr-left-bar i') as HTMLElement | null;
      if (bar) anim(bar, [{ transform: 'scaleX(1)' }, { transform: `scaleX(${(Math.min(100, left) / 100).toFixed(3)})` }], { duration: 700, delay: 250, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
      const col = h('div', 'gr-lose-btns');
      const retry = btn('gr-btn gr-btn--primary gr-btn--big', `${ICON.retry}<span>もういちど</span>`);
      retry.setAttribute('data-action', 'retry');
      act(s, retry, o.onRetry);
      const sel = btn('gr-btn gr-btn--text', 'ステージえらび');
      sel.setAttribute('data-action', 'select');
      act(s, sel, o.onSelect);
      col.append(retry, sel);
      s.el.append(col, soundBtn());
      // one tap anywhere on the card retries (R2 B6); the stage-select button and the speaker stop propagation.
      // R2.1: armed only after the card's entrance (CARD_RETRY_ARM_MS), so a player still tapping when it appears reads
      // it first; the もういちど button itself keeps the normal 150 ms guard
      s.el.setAttribute('data-card-retry', '');
      const cardArmedAt = s.armedAt - TAP_GUARD_MS + CARD_RETRY_ARM_MS;
      s.el.setAttribute('data-card-armed-at', String(Math.round(cardArmedAt)));
      bindTap(s.el, () => { if (s.closing || cur !== s) return; closeCur(200); o.onRetry(); }, { armedAt: () => cardArmedAt });
    },

    // ------------------------------------------------------------ tap to resume
    resume(arg) {
      const o: ResumeOptions = typeof arg === 'function' ? { onResume: arg } : arg;
      const s = open('resume');
      s.el.setAttribute('data-action', 'resume');
      s.el.setAttribute('role', 'button');
      s.el.setAttribute('aria-label', 'タップで さいかい');
      s.el.innerHTML = `<div class="gr-dim"></div><div class="gr-resume-in"><span class="gr-resume-play">${ICON.play}</span><span class="gr-resume-t">タップで さいかい</span></div>`;
      bindTap(s.el, () => {
        if (s.closing || cur !== s) return;
        closeCur(180);
        o.onResume();
      }, { armedAt: () => s.armedAt });
    },

    toast(text, ms = 2200) {
      showToast(`<span class="gr-toast-t">${esc(text)}</span>`, ms);
    },
    soundLine(ms = 3000) {
      showToast(`<span class="gr-toast-ico">${ICON.speakerOn}</span><span class="gr-toast-t"><b>おと: ON ♪</b><br>マナーモードなら OFF にしてね</span>`, ms, 'gr-toast--sound');
    },
    hideAll() {
      closeCur(200);
      if (toastEl) { toastEl.remove(); toastEl = null; }
    },
    rotate(on) {
      if (!rotEl) {
        if (!on) return;
        // on <body>, not in the 480 px column: in landscape the column does not cover the window
        rotEl = h('div', 'gr-ui gr-rotate', `<span class="gr-rotate-ico">${ROTATE_SVG}</span><span class="gr-rotate-t">たてにしてね</span>`);
        rotEl.setAttribute('data-screen', 'rotate');
        rotEl.setAttribute('role', 'alertdialog');
        rotEl.setAttribute('aria-label', 'スマホを たてにしてね');
        for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchmove', 'click', 'contextmenu']) {
          rotEl.addEventListener(ev, (e) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }, { passive: false });
        }
        document.body.appendChild(rotEl);
      }
      rotEl.hidden = !on;
    },
    get current() { return cur ? cur.name : null; },
  };
  return api;
}
