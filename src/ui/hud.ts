// HUD (GDD 3.5, exactly 5 items; the 5th - the FEVER ring - is diegetic and drawn by the renderer):
// 1 hearts top-left, 2 HORDE total top-centre, 3 sound + menu buttons top-right, 4 lane-clock bar at y 11-17%.
// update() is called every frame: it diffs against cached values and only touches the DOM on change.
import { stageInfo, type SoundState, type StageId } from './data';
import { anim, bindTap, btn, h } from './dom';
import { clamp, formatInt, hexToRgba, shownInt } from './format';
import { ICON } from './icons';
import type { SoundHub } from './sound';

export type Tier = 0 | 1 | 2;
/** M3 tempo glyph of a lane: 0 none, 1 rushing (red double chevron), 2 sleeping (zzz); `ann` = it is the UPCOMING wave (blinks) */
export interface HudLane { tier: Tier; /** front distance: 1 = rim, 0 = breach */ frac: number; cleared: boolean; tempo?: 0 | 1 | 2; ann?: boolean }
export interface HudState {
  hearts: number; heartsMax: number; horde: number; hordeMax: number;
  lanes: HudLane[];
  /** cannon x in sim units (-6..6); mapped onto the columns when `markerX` is absent */
  marker: number;
  /** cannon marker x in CSS px relative to #stage (preferred when given) */
  markerX?: number;
  sound: SoundState;
  /** R2.2: another fort-band message (start / drag line) is shown: the silent-sound line waits (one fort-band message at a
   *  time; the first tap that starts the stage also brings the sound back, and the "?" badge stays on the speaker) */
  soundHintWait?: boolean;
}
export interface LaneColumn { x0: number; x1: number }
export interface HudTheme { fog: string; accent: string }

export interface HudApi {
  update(h: HudState): void;
  show(on: boolean): void;
  /** lane-clock segment x-ranges in CSS px relative to #stage (call on resize); 4 entries L1..L4 */
  setColumns(cols: LaneColumn[]): void;
  /** bar colours: a stage id (GDD 13.2 fog / accent) or explicit colours */
  setTheme(t: StageId | number | HudTheme): void;
  /** speaker icon state on every speaker button (HUD and screens) */
  setSound(s: SoundState): void;
  /** menu (≡) tapped; runs synchronously in the pointerup listener */
  onMenu(cb: () => void): void;
  /** any speaker button tapped (HUD, title, select, win, lose, pause row); synchronous in pointerup */
  onSound(cb: () => void): void;
  readonly visible: boolean;
}

const TIER_ICON = [ICON.chevron1, ICON.chevron2, ICON.skull];
const TIER_NAME = ['あんぜん', 'ちゅうい', 'きけん'];

interface Seg { el: HTMLElement; fill: HTMLElement; ico: HTMLElement; tm: HTMLElement; state: string; frac: number; tmKey: string }
interface Pip { el: HTMLElement; f: HTMLElement; v: number }

export function createHud(root: HTMLElement, hub: SoundHub): HudApi {
  const el = h('div', 'gr-ui gr-hud is-off');
  el.setAttribute('aria-hidden', 'false');
  root.appendChild(el);

  const hearts = h('div', 'gr-hearts');
  hearts.setAttribute('data-hud', 'hearts');
  hearts.setAttribute('role', 'img');

  const horde = h('div', 'gr-horde',
    `<span class="gr-horde-ico">${ICON.redHead}</span><span class="gr-horde-num">0</span><span class="gr-horde-bar"><i></i></span>`);
  horde.setAttribute('data-hud', 'horde');
  const hordeNum = horde.querySelector('.gr-horde-num') as HTMLElement;
  const hordeBar = horde.querySelector('.gr-horde-bar i') as HTMLElement;

  const corner = h('div', 'gr-corner');
  const sndB = btn('gr-ibtn gr-snd', '<span class="gr-snd-ico"></span><span class="gr-snd-ring"></span>', 'おと');
  sndB.setAttribute('data-hud', 'sound');
  hub.register(sndB);
  bindTap(sndB, () => hub.tap());
  const menuB = btn('gr-ibtn gr-menu', ICON.menu, 'メニュー');
  menuB.setAttribute('data-hud', 'menu');
  let menuCb: (() => void) | null = null;
  bindTap(menuB, () => menuCb?.());
  corner.append(sndB, menuB);

  const clock = h('div', 'gr-clock');
  clock.setAttribute('data-hud', 'laneclock');
  const segs: Seg[] = [0, 1, 2, 3].map((i) => {
    // slim read-only gauge (QA C11): lane number 1-4 (the lose screen says 「2ばんが とっぱされた」), a thin track
    // whose fill is the front distance, and the tier glyph; no button chrome
    const s = h('div', 'gr-seg',
      `<span class="gr-seg-num">${i + 1}</span><span class="gr-seg-track"><span class="gr-seg-fill"></span><span class="gr-seg-glow"></span></span><span class="gr-seg-ico"></span><span class="gr-seg-tm" data-tm=""></span>`);
    s.setAttribute('role', 'img');
    s.setAttribute('data-seg', String(i));
    clock.appendChild(s);
    return { el: s, fill: s.querySelector('.gr-seg-fill') as HTMLElement, ico: s.querySelector('.gr-seg-ico') as HTMLElement, tm: s.querySelector('.gr-seg-tm') as HTMLElement, state: '', frac: -1, tmKey: '' };
  });
  const marker = h('div', 'gr-marker',
    `<svg viewBox="0 0 22 16" aria-hidden="true"><path d="M11 1.5L20.5 14.5H1.5z" fill="#2F7DFF" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><path d="M11 1.5L20.5 14.5H1.5z" fill="none" stroke="#14234B" stroke-width="1" stroke-linejoin="round" opacity=".7"/></svg>`);
  marker.setAttribute('data-hud', 'marker');
  clock.appendChild(marker);

  // D11: while the stage runs silent (iOS interruption; a drag is not a gesture, so only a tap can bring the sound
  // back) one line in the fort band says so. It is shown after 0.4 s of continuous 'off' (no flicker on short
  // transitions), never when the player muted, and goes away as soon as audio runs. Not interactive (a tap anywhere
  // unlocks audio through the input / #app pointerup hooks).
  const hint = h('div', 'gr-snd-hint', 'タップで おとを もどす');
  hint.setAttribute('data-hud', 'sound-hint');
  hint.setAttribute('role', 'status');
  let hintTimer: ReturnType<typeof setTimeout> | null = null;
  let hintWait = false;
  const syncHint = (s: string): void => {
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
    if (s !== 'off' || hintWait) { hint.classList.remove('is-on'); return; }
    hintTimer = setTimeout(() => { hintTimer = null; if (hub.state === 'off' && !hintWait) hint.classList.add('is-on'); }, 400);
  };
  hub.onChange(syncHint);
  // R2.1: also from the state the HUD is built in (audio already 'off' before any change was announced)
  syncHint(hub.state);

  el.append(hearts, horde, corner, clock, hint);

  // ---- hearts ----
  let pips: Pip[] = [];
  let pipMax = -1;
  function buildHearts(n: number): void {
    hearts.innerHTML = '';
    pips = [];
    for (let i = 0; i < n; i++) {
      const p = h('span', 'gr-heart', `<span class="e">${ICON.heart}</span><span class="f">${ICON.heart}</span>`);
      hearts.appendChild(p);
      pips.push({ el: p, f: p.querySelector('.f') as HTMLElement, v: 1 });
    }
    hearts.setAttribute('data-n', String(n));
    // Thick Fort gives up to 8 hearts: more than 5 go into two rows (4+4, 4+3, 3+3) so the row stays clear of the
    // enemy counter on a 375 px page
    hearts.classList.toggle('is-2row', n > 5);
    hearts.style.setProperty('--cols', String(Math.ceil(n / 2)));
    pipMax = n;
  }
  function popHeart(p: Pip): void {
    const ghost = h('span', 'gr-heart-pop', ICON.heart);
    p.el.appendChild(ghost);
    const a = anim(ghost, [
      { transform: 'scale(1)', opacity: 1 },
      { transform: 'translateY(-6px) scale(1.9)', opacity: 0.85, offset: 0.35 },
      { transform: 'translateY(-14px) scale(2.4)', opacity: 0 },
    ], { duration: 480, easing: 'ease-out' });
    const rm = (): void => ghost.remove();
    if (a) a.onfinish = rm; else setTimeout(rm, 500);
    anim(p.el, [
      { transform: 'translateX(0)' }, { transform: 'translateX(-3px) rotate(-8deg)' }, { transform: 'translateX(3px) rotate(8deg)' },
      { transform: 'translateX(-2px)' }, { transform: 'translateX(0)' },
    ], { duration: 360, easing: 'ease-out' });
  }

  // ---- columns / marker ----
  let cols: LaneColumn[] | null = null;
  let autoCols = true;
  let lastMarkerPx = NaN;
  let autoCache: LaneColumn[] | null = null; // default columns, recomputed on resize only (no per-frame layout reads)
  function layoutCols(): void {
    if (!cols) autoCache = defaultCols();
    const c = cols ?? (autoCache as LaneColumn[]);
    for (let i = 0; i < 4; i++) {
      const { x0, x1 } = c[i];
      const w = Math.max(0, x1 - x0);
      const gap = clamp(w * 0.055, 2, 5);
      segs[i].el.style.left = `${(x0 + gap).toFixed(1)}px`;
      segs[i].el.style.width = `${Math.max(8, w - 2 * gap).toFixed(1)}px`;
    }
    lastMarkerPx = NaN;
  }
  function defaultCols(): LaneColumn[] {
    const W = el.clientWidth || 375;
    const m = W * 0.11, lw = (W - 2 * m) / 4;
    return [0, 1, 2, 3].map((i) => ({ x0: m + i * lw, x1: m + (i + 1) * lw }));
  }
  function simToPx(x: number): number {
    const c = cols ?? autoCache ?? (autoCache = defaultCols());
    const lane = clamp(Math.floor((x + 6) / 3), 0, 3);
    const t = clamp((x - (-6 + 3 * lane)) / 3, 0, 1);
    return c[lane].x0 + t * (c[lane].x1 - c[lane].x0);
  }
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (autoCols) layoutCols(); }).observe(el);
  }
  layoutCols();

  // ---- cached values ----
  let hordeShown = -1, hordeFrac = -1, heartsLabel = '';
  let visible = false;

  const api: HudApi = {
    update(s) {
      // R2.2: the silent-sound line waits while another fort-band message is shown
      const wait = !!s.soundHintWait;
      if (wait !== hintWait) { hintWait = wait; syncHint(hub.state); }
      // hearts
      const max = clamp(Math.round(s.heartsMax || 5), 1, 8);
      if (max !== pipMax) buildHearts(max);
      for (let i = 0; i < pips.length; i++) {
        const p = pips[i];
        const v = Math.round(clamp(s.hearts - i, 0, 1) * 20) / 20;
        if (v === p.v) continue;
        if (p.v > 0 && v === 0) popHeart(p);
        p.v = v;
        p.f.style.clipPath = v >= 1 ? '' : `inset(${((1 - v) * 100).toFixed(0)}% 0 0 0)`;
        p.el.classList.toggle('is-empty', v === 0);
      }
      const hl = `ハート ${Math.ceil(clamp(s.hearts, 0, max) - 1e-6)} / ${max}`;
      if (hl !== heartsLabel) { heartsLabel = hl; hearts.setAttribute('aria-label', hl); }
      // horde
      const n = shownInt(s.horde);
      if (n !== hordeShown) { hordeShown = n; hordeNum.textContent = formatInt(n); }
      const r = s.hordeMax > 0 ? Math.round(clamp(s.horde / s.hordeMax, 0, 1) * 200) / 200 : 0;
      if (r !== hordeFrac) { hordeFrac = r; hordeBar.style.transform = `scaleX(${r})`; }
      // lane clock
      for (let i = 0; i < 4; i++) {
        const L = s.lanes[i];
        if (!L) continue;
        const seg = segs[i];
        const st = L.cleared ? 'c' : String(clamp(L.tier | 0, 0, 2));
        if (st !== seg.state) {
          seg.state = st;
          seg.el.setAttribute('data-t', st);
          seg.ico.innerHTML = st === 'c' ? ICON.check : TIER_ICON[Number(st)];
          seg.el.setAttribute('aria-label', `${i + 1}ばん ${st === 'c' ? 'クリア' : TIER_NAME[Number(st)]}`);
        }
        // M3 tempo glyph (rush / zzz), blinking while it is the announced next wave
        const tk = L.cleared || !L.tempo ? '' : `${L.tempo}${L.ann ? 'a' : ''}`;
        if (tk !== seg.tmKey) {
          seg.tmKey = tk;
          seg.tm.setAttribute('data-tm', tk);
          seg.tm.innerHTML = tk[0] === '1' ? ICON.rush : tk[0] === '2' ? '<b>z</b><b>z</b><b>z</b>' : '';
          const nm = `${i + 1}ばん ${st === 'c' ? 'クリア' : TIER_NAME[Number(st)]}${tk[0] === '1' ? ' はやい' : tk[0] === '2' ? ' ねむい' : ''}`;
          seg.el.setAttribute('aria-label', nm);
        }
        const f = L.cleared ? 0 : Math.round(clamp(L.frac, 0, 1) * 100) / 100;
        if (f !== seg.frac) { seg.frac = f; seg.fill.style.transform = `scaleX(${f})`; }
      }
      // marker
      const mx = typeof s.markerX === 'number' && Number.isFinite(s.markerX) ? s.markerX : simToPx(s.marker || 0);
      if (!(Math.abs(mx - lastMarkerPx) < 0.25)) { // also true while lastMarkerPx is NaN
        lastMarkerPx = mx;
        marker.style.transform = `translate3d(${mx.toFixed(1)}px,0,0)`;
      }
      hub.set(s.sound);
    },
    show(on) {
      visible = on;
      el.classList.toggle('is-off', !on);
    },
    setColumns(c) {
      if (!Array.isArray(c) || c.length < 4) return;
      cols = c.slice(0, 4).map((k) => ({ x0: Math.min(k.x0, k.x1), x1: Math.max(k.x0, k.x1) }));
      autoCols = false;
      layoutCols();
    },
    setTheme(t) {
      const th: HudTheme = typeof t === 'number' ? { fog: stageInfo(t).fog, accent: stageInfo(t).accent } : t;
      el.style.setProperty('--bar-bg', hexToRgba(th.fog, 0.55));
      el.style.setProperty('--accent', th.accent);
    },
    setSound(s) { hub.set(s); },
    onMenu(cb) { menuCb = cb; },
    onSound(cb) { hub.onTap(cb); },
    get visible() { return visible; },
  };
  api.setTheme(1);
  return api;
}
