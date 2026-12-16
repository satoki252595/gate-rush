// World-space DOM labels (positioned by the controller every frame, CSS px relative to #stage).
// Every label is pooled. Per frame only `transform: translate3d()` is written, and only when the position
// changed; text / class writes happen on change. Visual effects run on an inner element (WAAPI / CSS) so they
// never fight the positioning transform. Inner elements are centred with the `translate` property.
import { addTask, anim, easeOutCubic, h, now } from './dom';
import { formatInt, formatNum } from './format';
import { ICON } from './icons';

export type PopStyle = 'gate' | 'div' | 'plus' | 'big' | 'gold' | 'red';
export type BannerStyle = 'fever' | 'surge' | 'rage' | 'soldout' | 'x999' | 'stage' | 'hint';
export type HintIcon = 'hand' | 'shovel' | 'down' | 'regen' | 'arrow' | 'none';

export interface LabelsApi {
  lanePill(i: number, o: { x: number; y: number; value: number; visible: boolean; flash?: boolean; regen?: boolean }): void;
  chain(i: number, o: { x: number; y: number; text: string; visible: boolean; hot?: boolean }): void;
  wall(i: number, o: { x: number; y: number; hp: number; hp0: number; visible: boolean; overrun?: boolean }): void;
  /** text like "+999": a numeric change counts up over 0.6 s */
  jackpot(i: number, o: { x: number; y: number; text: string; visible: boolean }): void;
  pop(text: string, x: number, y: number, style: PopStyle): void;
  /** centred banner at y ~35%; dur in ms (values < 20 are taken as seconds), default 1400 ms */
  banner(text: string, style: BannerStyle, dur?: number): void;
  /** one-time hint bubble anchored ABOVE (x, y); defaults per id: drag, dig, flick, regen, x20, div */
  hint(id: string, o: { x: number; y: number; text?: string; icon?: HintIcon | string; visible: boolean }): void;
  ghostThumb(o: { mode: 'off' | 'press-drag' | 'drag-to'; fromX?: number; toX?: number; y?: number }): void;
  /** hide everything (stage change / retry) */
  clear(): void;
}

const HINT_DEFAULTS: Record<string, { icon: HintIcon; text: string }> = {
  drag: { icon: 'hand', text: 'ドラッグでねらう' },
  dig: { icon: 'shovel', text: 'ほって あけよう' },
  flick: { icon: 'down', text: 'したに はじく!' },
  regen: { icon: 'regen', text: 'かいふく中' },
  x20: { icon: 'arrow', text: '' },
  div: { icon: 'arrow', text: '' },
};
const HINT_ICON: Record<string, string> = {
  hand: ICON.hand, shovel: ICON.shovel, down: ICON.arrowDown, regen: ICON.regen, arrow: ICON.arrowDown, none: '',
};

interface Item { el: HTMLElement; inn: HTMLElement; x: number; y: number; vis: boolean }

export function createLabels(root: HTMLElement): LabelsApi {
  const layer = h('div', 'gr-ui gr-labels');
  root.appendChild(layer);
  const fxLayer = h('div', 'gr-fx'); // pops + banners above the pooled labels
  const ghostLayer = h('div', 'gr-ghost-layer');

  function make(cls: string, inner: string, attr?: [string, string]): Item {
    const el = h('div', `gr-lab ${cls} is-hidden`);
    const inn = h('div', `gr-lab-in ${cls}-in`, inner);
    el.appendChild(inn);
    if (attr) el.setAttribute(attr[0], attr[1]);
    layer.insertBefore(el, fxLayer); // pooled labels stay below pops / banners / ghost
    return { el, inn, x: NaN, y: NaN, vis: false };
  }
  function place(it: Item, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (Math.abs(x - it.x) < 0.1 && Math.abs(y - it.y) < 0.1) return;
    it.x = x; it.y = y;
    it.el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
  }
  function show(it: Item, v: boolean): void {
    if (v === it.vis) return;
    it.vis = v;
    it.el.classList.toggle('is-hidden', !v);
  }

  // ---- lane pills ----
  interface Pill extends Item { v: HTMLElement; val: string; regen: boolean; flashT: number }
  const pills = new Map<number, Pill>();
  function pill(i: number): Pill {
    let p = pills.get(i);
    if (!p) {
      const it = make('gr-pill', `<span class="gr-pill-v">0</span><span class="gr-pill-regen">${ICON.regen}</span>`, ['data-pill', String(i)]);
      p = Object.assign(it, { v: it.inn.querySelector('.gr-pill-v') as HTMLElement, val: '', regen: false, flashT: -1e9 });
      pills.set(i, p);
    }
    return p;
  }

  // ---- chains ----
  interface Chain extends Item { text: string; hot: boolean }
  const chains = new Map<number, Chain>();

  // ---- walls ----
  interface Wall extends Item { v: HTMLElement; bar: HTMLElement; hp: number; frac: number; over: boolean }
  const walls = new Map<number, Wall>();

  // ---- jackpot counters ----
  interface Jp extends Item { text: string; shown: number; target: number; prefix: string; suffix: string; stop: (() => void) | null }
  const jps = new Map<number, Jp>();

  // ---- hints ----
  interface Hint extends Item { key: string }
  const hints = new Map<string, Hint>();

  // ---- pops (pool) ----
  const POP_N = 24;
  const pops: { el: HTMLElement; a: Animation | null; t: number }[] = [];
  for (let i = 0; i < POP_N; i++) {
    const el = h('div', 'gr-pop');
    fxLayer.appendChild(el);
    pops.push({ el, a: null, t: -1e9 });
  }

  // ---- banners (2 slots) ----
  const banners = [0, 1].map(() => {
    const el = h('div', 'gr-banner');
    const inn = h('div', 'gr-banner-in');
    el.appendChild(inn);
    fxLayer.appendChild(el);
    return { el, inn, a: null as Animation | null, t: -1e9 };
  });

  // ---- ghost thumb ----
  const ghost = h('div', 'gr-ghost is-hidden',
    `<span class="gr-ghost-ring"></span><span class="gr-ghost-hand">${ICON.hand}</span>`);
  ghost.setAttribute('data-ghost', '');
  ghostLayer.appendChild(ghost);
  const ghostRing = ghost.querySelector('.gr-ghost-ring') as HTMLElement;
  const ghostHand = ghost.querySelector('.gr-ghost-hand') as HTMLElement;
  let ghostKey = 'off';
  let ghostAnims: (Animation | null)[] = [];

  layer.append(fxLayer, ghostLayer);

  const api: LabelsApi = {
    lanePill(i, o) {
      const p = pill(i);
      show(p, !!o.visible);
      if (!o.visible) return;
      place(p, o.x, o.y);
      const t = formatNum(o.value);
      if (t !== p.val) { p.val = t; p.v.textContent = t; }
      const rg = !!o.regen;
      if (rg !== p.regen) { p.regen = rg; p.el.classList.toggle('is-regen', rg); }
      if (o.flash) {
        const tn = now();
        if (tn - p.flashT > 220) {
          p.flashT = tn;
          anim(p.inn, [
            { transform: 'scale(1.16)', backgroundColor: '#1E8A45', boxShadow: '0 0 0 3px #46C46A, 0 0 14px 2px rgba(70,196,106,.9)' },
            { transform: 'scale(1)', backgroundColor: 'rgba(20,35,75,.88)', boxShadow: '0 0 0 2px rgba(255,255,255,.55), 0 0 0 0 rgba(70,196,106,0)' },
          ], { duration: 380, easing: 'ease-out' });
        }
      }
    },
    chain(i, o) {
      let c = chains.get(i);
      if (!c) {
        const it = make('gr-chain', '', ['data-chain', String(i)]);
        c = Object.assign(it, { text: '', hot: false });
        chains.set(i, c);
      }
      show(c, !!o.visible);
      if (!o.visible) return;
      place(c, o.x, o.y);
      if (o.text !== c.text) {
        const grew = c.text !== '' && o.text !== c.text;
        c.text = o.text; c.inn.textContent = o.text;
        if (grew) anim(c.inn, [{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' });
      }
      const hot = !!o.hot;
      if (hot !== c.hot) { c.hot = hot; c.el.classList.toggle('is-hot', hot); }
    },
    wall(i, o) {
      let w = walls.get(i);
      if (!w) {
        const it = make('gr-wall', `<span class="gr-wall-ico">${ICON.snowBlock}</span><span class="gr-wall-v">0</span><span class="gr-wall-bar"><i></i></span><span class="gr-wall-x"></span>`, ['data-wall', String(i)]);
        w = Object.assign(it, {
          v: it.inn.querySelector('.gr-wall-v') as HTMLElement, bar: it.inn.querySelector('.gr-wall-bar i') as HTMLElement,
          hp: -1, frac: -1, over: false,
        });
        walls.set(i, w);
      }
      show(w, !!o.visible);
      if (!o.visible) return;
      place(w, o.x, o.y);
      const hp = Math.max(0, Math.ceil(o.hp - 1e-6));
      if (hp !== w.hp) {
        if (w.hp > hp && w.hp >= 0) anim(w.inn, [{ transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: 120 });
        w.hp = hp; w.v.textContent = formatNum(hp);
      }
      const f = o.hp0 > 0 ? Math.round(Math.max(0, Math.min(1, o.hp / o.hp0)) * 100) / 100 : 0;
      if (f !== w.frac) {
        w.frac = f; w.bar.style.transform = `scaleX(${f})`;
        w.el.classList.toggle('is-low', f < 0.25);
      }
      const ov = !!o.overrun;
      if (ov !== w.over) { w.over = ov; w.el.classList.toggle('is-over', ov); }
    },
    jackpot(i, o) {
      let j = jps.get(i);
      if (!j) {
        const it = make('gr-jp', '');
        j = Object.assign(it, { text: '', shown: 0, target: 0, prefix: '', suffix: '', stop: null as (() => void) | null });
        jps.set(i, j);
      }
      const wasVis = j.vis;
      show(j, !!o.visible);
      if (!o.visible) { j.stop?.(); j.stop = null; j.text = ''; return; }
      place(j, o.x, o.y);
      if (o.text === j.text) return;
      j.text = o.text;
      const m = /^([^\d]*)(\d[\d,]*)(.*)$/.exec(o.text);
      if (!m) { j.stop?.(); j.stop = null; j.inn.textContent = o.text; return; }
      const target = Number(m[2].replace(/,/g, ''));
      j.prefix = m[1]; j.suffix = m[3];
      const from = wasVis ? j.shown : 0;
      j.target = target;
      j.stop?.();
      const t0 = now();
      const jj = j;
      if (!wasVis) anim(jj.inn, [{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.2)', opacity: 1, offset: 0.5 }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
      jj.stop = addTask((tn) => {
        const k = Math.min(1, (tn - t0) / 600);
        const v = Math.round(from + (jj.target - from) * easeOutCubic(k));
        if (v !== jj.shown || k === 1) { jj.shown = v; jj.inn.textContent = `${jj.prefix}${v >= 1000 ? formatInt(v) : v}${jj.suffix}`; }
        if (k >= 1) { jj.stop = null; return false; }
        return true;
      });
    },
    pop(text, x, y, style) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      let slot = pops[0];
      for (const p of pops) if (p.t < slot.t) slot = p; // oldest
      slot.a?.cancel();
      slot.t = now();
      slot.el.className = `gr-pop gr-pop--${style}`;
      slot.el.textContent = text;
      const big = style === 'big' || style === 'gold';
      const rise = big ? 54 : 40;
      const T = (dy: number, s: number): string => `translate3d(${x.toFixed(1)}px,${(y + dy).toFixed(1)}px,0) translate(-50%,-50%) scale(${s})`;
      slot.a = anim(slot.el, [
        { transform: T(0, 0.5), opacity: 0 },
        { transform: T(-6, big ? 1.3 : 1.18), opacity: 1, offset: 0.14 },
        { transform: T(-rise * 0.6, 1), opacity: 1, offset: 0.62 },
        { transform: T(-rise, 0.92), opacity: 0 },
      ], { duration: big ? 1000 : 780, easing: 'ease-out' });
    },
    banner(text, style, dur = 1400) {
      let slot = banners[0].t <= banners[1].t ? banners[0] : banners[1];
      const other = slot === banners[0] ? banners[1] : banners[0];
      if (other.a && other.a.playState === 'running') {
        anim(other.el, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' });
      }
      slot.a?.cancel();
      slot.t = now();
      slot.el.className = `gr-banner gr-banner--${style}`;
      slot.el.style.opacity = '';
      const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
      const icon = style === 'surge' ? ICON.horn : style === 'rage' ? ICON.angry : '';
      const cut = style === 'stage' ? text.lastIndexOf(' ') : -1; // "ステージ3 こおりのどうくつ" -> small label + big name
      slot.inn.innerHTML = style === 'soldout'
        ? `<span class="gr-stamp">${esc(text || 'SOLD OUT')}</span>`
        : cut > 0
          ? `<span class="gr-banner-sub">${esc(text.slice(0, cut))}</span><span class="gr-banner-t">${esc(text.slice(cut + 1))}</span>`
          : `${icon ? `<span class="gr-banner-ico">${icon}</span>` : ''}<span class="gr-banner-t">${esc(text)}</span>`;
      const stamp = style === 'soldout';
      const d = Math.max(400, dur < 20 ? dur * 1000 : dur); // seconds (< 20) or ms
      anim(slot.el, [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.86 }, { opacity: 0 }], { duration: d, fill: 'forwards' });
      slot.a = anim(slot.inn, stamp ? [
        { transform: 'scale(2.4) rotate(-14deg)' },
        { transform: 'scale(.92) rotate(-10deg)', offset: 0.1 },
        { transform: 'scale(1) rotate(-10deg)', offset: 0.16 },
        { transform: 'scale(1) rotate(-10deg)', offset: 0.86 },
        { transform: 'scale(1.06) rotate(-10deg)' },
      ] : [
        { transform: 'scale(.35)' },
        { transform: 'scale(1.14)', offset: 0.1 },
        { transform: 'scale(1)', offset: 0.18 },
        { transform: 'scale(1.03)', offset: 0.6 },
        { transform: 'translateY(-12px) scale(.96)' },
      ], { duration: d, easing: 'ease-out' });
    },
    hint(id, o) {
      let k = hints.get(id);
      const def = HINT_DEFAULTS[id] ?? { icon: 'none', text: '' };
      const icon = (o.icon ?? def.icon) as string;
      const text = o.text ?? def.text;
      const key = `${icon}|${text}`;
      if (!k) {
        const it = make('gr-hint', '', ['data-hint', id]);
        k = Object.assign(it, { key: '' });
        hints.set(id, k);
      }
      if (key !== k.key) {
        k.key = key;
        const ic = HINT_ICON[icon] ?? '';
        k.el.classList.toggle('is-icononly', !text);
        k.inn.innerHTML = `${ic ? `<span class="gr-hint-ico gr-hint-ico--${icon}">${ic}</span>` : ''}${text ? `<span class="gr-hint-t"></span>` : ''}`;
        const t = k.inn.querySelector('.gr-hint-t');
        if (t) t.textContent = text;
      }
      show(k, !!o.visible);
      if (o.visible) place(k, o.x, o.y);
    },
    ghostThumb(o) {
      const H = root.clientHeight || 549;
      const W = root.clientWidth || 375;
      const y = o.y ?? H * 0.88;
      const key = o.mode === 'off' ? 'off' : `${o.mode}|${Math.round(o.fromX ?? -1)}|${Math.round(o.toX ?? -1)}|${Math.round(y)}`;
      if (key === ghostKey) return;
      ghostKey = key;
      for (const a of ghostAnims) a?.cancel();
      ghostAnims = [];
      if (o.mode === 'off') { ghost.classList.add('is-hidden'); return; }
      ghost.classList.remove('is-hidden');
      const T = (x: number): string => `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
      if (o.mode === 'press-drag') {
        const cx = o.fromX ?? W / 2;
        const d = Math.max(36, Math.min(70, W * 0.15));
        const D = 2600;
        ghostAnims.push(anim(ghost, [
          { transform: T(cx), opacity: 0, offset: 0 },
          { transform: T(cx), opacity: 1, offset: 0.1 },
          { transform: T(cx), opacity: 1, offset: 0.22 },
          { transform: T(cx + d), offset: 0.42 },
          { transform: T(cx - d), offset: 0.68 },
          { transform: T(cx), opacity: 1, offset: 0.84 },
          { transform: T(cx), opacity: 0, offset: 1 },
        ], { duration: D, iterations: Infinity, easing: 'ease-in-out' }));
        ghostAnims.push(anim(ghostHand, [
          { transform: 'translateY(-10px) scale(1.08)', offset: 0 },
          { transform: 'translateY(-10px) scale(1.08)', offset: 0.12 },
          { transform: 'translateY(0) scale(.94)', offset: 0.2 },
          { transform: 'translateY(0) scale(.94)', offset: 0.86 },
          { transform: 'translateY(-10px) scale(1.08)', offset: 0.94 },
          { transform: 'translateY(-10px) scale(1.08)', offset: 1 },
        ], { duration: D, iterations: Infinity }));
        ghostAnims.push(anim(ghostRing, [
          { transform: 'scale(.3)', opacity: 0, offset: 0 },
          { transform: 'scale(.3)', opacity: 0, offset: 0.18 },
          { transform: 'scale(1)', opacity: 0.95, offset: 0.24 },
          { transform: 'scale(1)', opacity: 0.8, offset: 0.84 },
          { transform: 'scale(1.5)', opacity: 0, offset: 0.92 },
          { transform: 'scale(1.5)', opacity: 0, offset: 1 },
        ], { duration: D, iterations: Infinity }));
      } else {
        const fx = o.fromX ?? W / 2, tx = o.toX ?? W / 2;
        const D = 1900;
        ghostAnims.push(anim(ghost, [
          { transform: T(fx), opacity: 0, offset: 0 },
          { transform: T(fx), opacity: 1, offset: 0.12 },
          { transform: T(fx), opacity: 1, offset: 0.26, easing: 'ease-in-out' },
          { transform: T(tx), opacity: 1, offset: 0.7 },
          { transform: T(tx), opacity: 1, offset: 0.82 },
          { transform: T(tx), opacity: 0, offset: 1 },
        ], { duration: D, iterations: Infinity }));
        ghostAnims.push(anim(ghostHand, [
          { transform: 'translateY(-10px) scale(1.08)', offset: 0 },
          { transform: 'translateY(0) scale(.94)', offset: 0.22 },
          { transform: 'translateY(0) scale(.94)', offset: 0.76 },
          { transform: 'translateY(-10px) scale(1.08)', offset: 0.86 },
          { transform: 'translateY(-10px) scale(1.08)', offset: 1 },
        ], { duration: D, iterations: Infinity }));
        ghostAnims.push(anim(ghostRing, [
          { transform: 'scale(.3)', opacity: 0, offset: 0 },
          { transform: 'scale(1)', opacity: 0.9, offset: 0.24 },
          { transform: 'scale(1)', opacity: 0.8, offset: 0.76 },
          { transform: 'scale(1.5)', opacity: 0, offset: 0.86 },
          { transform: 'scale(1.5)', opacity: 0, offset: 1 },
        ], { duration: D, iterations: Infinity }));
      }
    },
    clear() {
      for (const m of [pills, chains, walls, jps] as Map<number, Item>[]) for (const it of m.values()) show(it, false);
      for (const j of jps.values()) { j.stop?.(); j.stop = null; j.text = ''; }
      for (const k of hints.values()) show(k, false);
      for (const p of pops) { p.a?.cancel(); p.a = null; }
      for (const b of banners) { b.a?.cancel(); b.a = null; b.el.style.opacity = '0'; }
      api.ghostThumb({ mode: 'off' });
    },
  };
  return api;
}
