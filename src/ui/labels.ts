// World-space DOM labels (positioned by the controller every frame, CSS px relative to #stage).
// Every label is pooled. Per frame only `transform: translate3d()` is written, and only when the position
// changed; text / class writes happen on change. Visual effects run on an inner element (WAAPI / CSS) so they
// never fight the positioning transform. Inner elements are centred with the `translate` property.
//
// Readability contract (QA C10): every label gets a reserved screen slot. The controller fills a SlotBoard each
// frame with the numeral plates (gate row + jackpot, projected by the renderer) and then places each label at
// the free spot nearest to where it wants to be. Pops are placed against the same board when they spawn (or
// dropped when there is no room) and are cut short when a label later moves onto them. Banners sit in the band
// between the lane clock and the first plate. Label sizes come from a per-shape cache (no per-frame layout reads).
import { addTask, anim, easeOutCubic, h, now } from './dom';
import { formatInt, formatNum } from './format';
import { ICON } from './icons';

export type PopStyle = 'gate' | 'div' | 'plus' | 'big' | 'gold' | 'red';
export type BannerStyle = 'fever' | 'surge' | 'rage' | 'soldout' | 'x999' | 'stage' | 'hint';
export type HintIcon = 'hand' | 'shovel' | 'down' | 'regen' | 'arrow' | 'none';
/** label kinds that can be measured (size cache) */
export type LabelKind = 'pill' | 'chain' | 'chainHot' | 'wall' | 'jp' | 'sold' | `pop-${PopStyle}`;

export interface Rect { x0: number; y0: number; x1: number; y1: number }
export const rectsHit = (a: Rect, b: Rect, pad = 0): boolean =>
  a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;

export interface PlaceOpts {
  /** allowed range for the label CENTRE y */
  y0: number; y1: number;
  /** candidate centre x values in preference order (default: the desired x) */
  xs?: number[];
  /** last frame's centre: a label stays on its side of an obstacle until the other side is clearly better */
  prev?: { x: number; y: number } | null;
  /** clearance to every occupied rect (px) */
  pad?: number;
  /** null when the best free spot is further than this from the desired y */
  maxShift?: number;
}

/**
 * Screen-space slot board: occupied rects (plates, then every label placed so far this frame). `place` finds the
 * free centre nearest to the desired one by sliding the label vertically (and across the candidate x values).
 * Pure arithmetic over a handful of rects; no DOM access.
 */
export class SlotBoard {
  private rs: Rect[] = [];
  private kinds: number[] = [];
  private n = 0;
  private iv: number[] = [];
  /** number of occupied rects */
  get size(): number { return this.n; }
  reset(): void { this.n = 0; }
  /** kind: 0 = plate / fixed obstacle, 1 = label, 2 = pop */
  add(x0: number, y0: number, x1: number, y1: number, kind = 1): Rect {
    let r = this.rs[this.n];
    if (!r) { r = { x0, y0, x1, y1 }; this.rs[this.n] = r; } else { r.x0 = x0; r.y0 = y0; r.x1 = x1; r.y1 = y1; }
    this.kinds[this.n] = kind;
    this.n++;
    return r;
  }
  rect(i: number): Rect { return this.rs[i]; }
  kind(i: number): number { return this.kinds[i]; }
  /** true when r (padded) touches an occupied rect of one of the given kinds */
  hits(r: Rect, pad = 0, kinds = 7): boolean {
    for (let i = 0; i < this.n; i++) if ((kinds >> this.kinds[i]) & 1 && rectsHit(r, this.rs[i], pad)) return true;
    return false;
  }
  /** Nearest free centre for a w x h label wanting (x, y); also occupies it. null when nothing fits. */
  place(x: number, y: number, w: number, h: number, o: PlaceOpts, kind = 1): { x: number; y: number } | null {
    const pad = o.pad ?? 3;
    const xs = o.xs ?? [x];
    const hh = h / 2, hw = w / 2;
    let bx = NaN, by = NaN, best = Infinity;
    for (let k = 0; k < xs.length; k++) {
      const cx = xs[k];
      const lx = cx - hw - pad, rx = cx + hw + pad;
      const iv = this.iv;
      iv.length = 0;
      for (let i = 0; i < this.n; i++) {
        const r = this.rs[i];
        if (r.x1 <= lx || r.x0 >= rx) continue;
        iv.push(r.y0 - hh - pad, r.y1 + hh + pad);
      }
      // sort the forbidden intervals by start (insertion sort on pairs; a dozen entries at most)
      for (let i = 2; i < iv.length; i += 2) {
        const a = iv[i], b = iv[i + 1];
        let j = i - 2;
        while (j >= 0 && iv[j] > a) { iv[j + 2] = iv[j]; iv[j + 3] = iv[j + 1]; j -= 2; }
        iv[j + 2] = a; iv[j + 3] = b;
      }
      // sweep the free gaps inside [y0, y1]
      let cur = o.y0;
      const xCost = k * 6 + Math.abs(cx - x) * 0.25;
      const consider = (a: number, b: number): void => {
        if (b < a) return;
        const yy = y < a ? a : y > b ? b : y;
        let c = Math.abs(yy - y) + xCost;
        // mild hysteresis: enough to stop a label flipping sides of an obstacle every frame, small enough that a
        // pill follows a front that was slammed back (jackpot) within a few frames
        if (o.prev) c += 0.3 * Math.abs(yy - o.prev.y) + (Math.abs(cx - o.prev.x) > 3 ? 8 : 0);
        if (c < best) { best = c; bx = cx; by = yy; }
      };
      for (let i = 0; i < iv.length; i += 2) {
        if (iv[i] > cur) consider(cur, Math.min(iv[i], o.y1));
        if (iv[i + 1] > cur) cur = iv[i + 1];
        if (cur >= o.y1) break;
      }
      if (cur < o.y1) consider(cur, o.y1);
    }
    if (!Number.isFinite(by)) return null;
    if (o.maxShift !== undefined && Math.abs(by - y) > o.maxShift) return null;
    this.add(bx - hw, by - hh, bx + hw, by + hh, kind);
    return { x: bx, y: by };
  }
}

/** per-frame layout handed over by the controller */
export interface LabelFrame {
  /** label band: centres stay inside [top, bottom] (below the lane clock, above the thumb band) */
  top: number; bottom: number;
  /** banner band: between the lane clock and the first numeral plate */
  bannerTop: number; bannerBottom: number;
}

export interface LabelsApi {
  /** ls: the lane is in LAST STAND and can rally (a red empty ring around the pill); rally 0..1 fills it; rallied turns it gold */
  lanePill(i: number, o: { x: number; y: number; value: number; visible: boolean; flash?: boolean; regen?: boolean; ls?: boolean; rally?: number; rallied?: boolean }): void;
  /** a red "-1 heart" that rises 22 px from (x0, y0), then flies to (x1, y1) (the hearts) and fades; icon-only transient, not a label slot */
  /** a flying -N heart from (x0, y0) to (x1, y1); R2.1: `caption` (e.g. 「とっぱ!」) names the reason under the heart while it
   *  holds at its start, then fades as the heart flies to the HUD */
  fly(text: string, x0: number, y0: number, x1: number, y1: number, caption?: string): void;
  chain(i: number, o: { x: number; y: number; text: string; visible: boolean; hot?: boolean }): void;
  wall(i: number, o: { x: number; y: number; hp: number; hp0: number; visible: boolean; overrun?: boolean }): void;
  /** text like "+999": a numeric change counts up over 0.6 s from the shown value; sold = small SOLD OUT stamp */
  jackpot(i: number, o: { x: number; y: number; text: string; visible: boolean; sold?: boolean }): void;
  /** pop rising from (x, y); with a frame layout set it moves to the nearest free slot or is dropped */
  pop(text: string, x: number, y: number, style: PopStyle): void;
  /** banner in the banner band (default: centred at y ~35%); dur in ms (values < 20 are seconds) */
  banner(text: string, style: BannerStyle, dur?: number): void;
  /** one-time hint bubble anchored ABOVE (x, y); defaults per id: drag, dig, flick, regen, x20, div */
  hint(id: string, o: { x: number; y: number; text?: string; icon?: HintIcon | string; visible: boolean }): void;
  ghostThumb(o: { mode: 'off' | 'press-drag' | 'drag-to'; fromX?: number; toX?: number; y?: number }): void;
  /** label size in CSS px (layout box, before animation scale), cached per text shape */
  measure(kind: LabelKind, text: string): { w: number; h: number };
  /** the shared slot board (the controller resets and fills it every frame) */
  readonly board: SlotBoard;
  /** controller: start of the per-frame layout (bands) */
  frame(f: LabelFrame): void;
  /** controller: end of the per-frame layout: cut pops that collide with this frame's labels / plates, then
   *  reserve the remaining pops on the board so new pops avoid them; move running banners to the band */
  endFrame(): void;
  /** hide everything (stage change / retry) */
  clear(): void;
}

const HINT_DEFAULTS: Record<string, { icon: HintIcon; text: string }> = {
  drag: { icon: 'hand', text: 'ドラッグでねらう' },
  dig: { icon: 'shovel', text: 'ほって あけよう' },
  flick: { icon: 'down', text: 'したに はじく!' },
  regen: { icon: 'regen', text: 'かいふく中' },
  stand: { icon: 'hand', text: 'うちつづけて!' },
  line: { icon: 'none', text: 'せんを こえると ♥-1' },
  x20: { icon: 'arrow', text: '' },
  div: { icon: 'arrow', text: '' },
};
const HINT_ICON: Record<string, string> = {
  hand: ICON.hand, shovel: ICON.shovel, down: ICON.arrowDown, regen: ICON.regen, arrow: ICON.arrowDown, none: '',
};

/** pop rise in px (kept short: the free bands between plate rows are ~50 px on a 375x549 page) */
const POP_RISE = 14, POP_RISE_BIG = 22;
/** SOLD OUT stamp tilt (deg); the reserved box is the rotated bounding box */
const SOLD_TILT = 4;

interface Item { el: HTMLElement; inn: HTMLElement; x: number; y: number; vis: boolean }

export function createLabels(root: HTMLElement): LabelsApi {
  const layer = h('div', 'gr-ui gr-labels');
  root.appendChild(layer);
  const fxLayer = h('div', 'gr-fx'); // pops + banners above the pooled labels
  const ghostLayer = h('div', 'gr-ghost-layer');
  const board = new SlotBoard();
  let fr: LabelFrame | null = null;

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

  // ---- size cache (one hidden probe per kind; a probe is laid out only on a cache miss) ----
  const sizes = new Map<string, { w: number; h: number }>();
  const probes = new Map<string, { el: HTMLElement; set: (t: string) => void }>();
  const probeLayer = h('div', 'gr-probe');
  probeLayer.setAttribute('aria-hidden', 'true');
  function probe(kind: LabelKind): { el: HTMLElement; set: (t: string) => void } {
    let p = probes.get(kind);
    if (p) return p;
    if (kind.startsWith('pop-')) {
      const el = h('div', `gr-pop gr-pop--${kind.slice(4)}`);
      el.style.opacity = '1';
      probeLayer.appendChild(el);
      p = { el, set: (t) => { el.textContent = t; } };
    } else {
      const cls = kind === 'pill' ? 'gr-pill' : kind === 'chain' || kind === 'chainHot' ? 'gr-chain' : kind === 'wall' ? 'gr-wall' : 'gr-jp';
      const it = make(cls, '');
      it.el.classList.remove('is-hidden');
      if (kind === 'chainHot') it.el.classList.add('is-hot');
      if (kind === 'sold') it.el.classList.add('is-sold');
      probeLayer.appendChild(it.el);
      const inn = it.inn;
      if (kind === 'pill') inn.innerHTML = `<span class="gr-pill-v"></span>`;
      if (kind === 'wall') inn.innerHTML = wallHtml;
      const v = kind === 'pill' ? inn.querySelector('.gr-pill-v') as HTMLElement : kind === 'wall' ? inn.querySelector('.gr-wall-v') as HTMLElement : inn;
      p = { el: inn, set: (t) => { v.textContent = t; } };
    }
    probes.set(kind, p);
    return p;
  }
  // a late web-font swap changes text metrics: drop the cache
  try { document.fonts?.addEventListener?.('loadingdone', () => sizes.clear()); } catch { /* no font loading API */ }
  function measure(kind: LabelKind, text: string): { w: number; h: number } {
    const key = kind + '|' + text.replace(/\d/g, '0');
    let s = sizes.get(key);
    if (s) return s;
    const p = probe(kind);
    p.set(text);
    const w = p.el.offsetWidth, hh = p.el.offsetHeight;
    if (kind === 'sold') {
      const a = (SOLD_TILT * Math.PI) / 180;
      s = { w: w * Math.cos(a) + hh * Math.sin(a), h: w * Math.sin(a) + hh * Math.cos(a) };
    } else s = { w, h: hh };
    if (w > 0 && hh > 0) sizes.set(key, s); // not laid out yet (hidden root): measure again next time
    else s = { w: 10 + text.length * 12, h: 30 };
    return s;
  }

  // ---- lane pills ----
  interface Pill extends Item { v: HTMLElement; ring: HTMLElement; rs: string; rv: number; val: string; regen: boolean; flashT: number }
  const pills = new Map<number, Pill>();
  function pill(i: number): Pill {
    let p = pills.get(i);
    if (!p) {
      const it = make('gr-pill', `<span class="gr-pill-v">0</span><span class="gr-pill-regen">${ICON.regen}</span><span class="gr-ring" data-ring></span>`, ['data-pill', String(i)]);
      p = Object.assign(it, { v: it.inn.querySelector('.gr-pill-v') as HTMLElement, ring: it.inn.querySelector('.gr-ring') as HTMLElement, rs: '', rv: -1, val: '', regen: false, flashT: -1e9 });
      pills.set(i, p);
    }
    return p;
  }

  // ---- chains ----
  interface Chain extends Item { text: string; hot: boolean }
  const chains = new Map<number, Chain>();

  // ---- walls (compact: block icon + number, the HP bar is a strip along the pill's bottom edge) ----
  const wallHtml = `<span class="gr-wall-ico">${ICON.snowBlock}</span><span class="gr-wall-v">0</span><span class="gr-wall-bar"><i></i></span><span class="gr-wall-x"></span>`;
  interface Wall extends Item { v: HTMLElement; bar: HTMLElement; hp: number; frac: number; over: boolean }
  const walls = new Map<number, Wall>();

  // ---- jackpot counters ----
  interface Jp extends Item { text: string; shown: number; target: number; prefix: string; suffix: string; stop: (() => void) | null; sold: boolean }
  const jps = new Map<number, Jp>();

  // ---- hints ----
  interface Hint extends Item { key: string }
  const hints = new Map<string, Hint>();

  // ---- pops (pool) ----
  const POP_N = 24;
  interface Pop { el: HTMLElement; a: Animation | null; t: number; end: number; r: Rect }
  const pops: Pop[] = [];
  for (let i = 0; i < POP_N; i++) {
    const el = h('div', 'gr-pop');
    el.setAttribute('data-pop', '');
    fxLayer.appendChild(el);
    pops.push({ el, a: null, t: -1e9, end: -1e9, r: { x0: 0, y0: 0, x1: 0, y1: 0 } });
  }
  function killPop(p: Pop): void {
    p.a?.cancel();
    p.a = null;
    p.end = -1e9;
    p.el.style.opacity = '0';
  }

  // ---- flying -1 hearts (3 slots) ----
  const flies = [0, 1, 2].map(() => {
    const el = h('div', 'gr-fly', `<span class="gr-fly-ico">${ICON.heart}</span><span class="gr-fly-t"></span><span class="gr-fly-cap"></span>`);
    el.setAttribute('data-fly', '');
    el.style.opacity = '0';
    fxLayer.appendChild(el);
    return { el, t: el.querySelector('.gr-fly-t') as HTMLElement, cap: el.querySelector('.gr-fly-cap') as HTMLElement, a: null as Animation | null, ca: null as Animation | null, at: -1e9 };
  });

  // ---- banners (2 slots) ----
  const banners = [0, 1].map(() => {
    const el = h('div', 'gr-banner');
    el.setAttribute('data-banner', '');
    const inn = h('div', 'gr-banner-in');
    el.appendChild(inn);
    fxLayer.appendChild(el);
    return { el, inn, a: null as Animation | null, t: -1e9, end: -1e9, hgt: 0, y: NaN, top: false };
  });
  function bannerSlot(b: (typeof banners)[number]): void {
    if (!fr) return;
    const avail = Math.max(24, fr.bannerBottom - fr.bannerTop);
    // fit: the 1.14 entry overshoot must stay inside the band too
    const k = b.hgt > 0 ? Math.min(1, avail / (b.hgt * 1.14)) : 1;
    // R2: the band is never left through its top edge (the HUD sits above it); the FEVER title hugs the top edge of the
    // band so it stays clear of the wall-HP pills lower down (they sit on the wall faces, not under the lane clock)
    const half = b.hgt > 0 ? (b.hgt * 1.14 * k) / 2 : 0;
    const mid = (fr.bannerTop + fr.bannerBottom) / 2;
    const y = Math.max(b.top ? fr.bannerTop + half : mid, fr.bannerTop + half);
    if (Math.abs(y - b.y) < 0.5) return;
    b.y = y;
    b.el.style.top = `${y.toFixed(1)}px`;
    b.el.style.scale = k < 0.999 ? k.toFixed(3) : '';
  }

  // ---- ghost thumb ----
  const ghost = h('div', 'gr-ghost is-hidden',
    `<span class="gr-ghost-ring"></span><span class="gr-ghost-hand">${ICON.hand}</span>`);
  ghost.setAttribute('data-ghost', '');
  ghostLayer.appendChild(ghost);
  const ghostRing = ghost.querySelector('.gr-ghost-ring') as HTMLElement;
  const ghostHand = ghost.querySelector('.gr-ghost-hand') as HTMLElement;
  let ghostKey = 'off';
  let ghostAnims: (Animation | null)[] = [];

  layer.append(fxLayer, ghostLayer, probeLayer);

  const api: LabelsApi = {
    board,
    measure,
    frame(f) { fr = f; },
    endFrame() {
      const tn = now();
      // pops: a label or plate that moved onto a running pop wins; survivors stay reserved for new pops
      for (const p of pops) {
        if (tn >= p.end) continue;
        if (board.hits(p.r, 1, 0b011)) { killPop(p); continue; }
      }
      for (const p of pops) if (tn < p.end) board.add(p.r.x0, p.r.y0, p.r.x1, p.r.y1, 2);
      for (const b of banners) if (tn < b.end) bannerSlot(b);
      // banners are allowed over labels but never over a numeral plate: the band ends above the first plate
    },
    lanePill(i, o) {
      const p = pill(i);
      show(p, !!o.visible);
      if (!o.visible) return;
      place(p, o.x, o.y);
      const t = formatNum(o.value);
      if (t !== p.val) { p.val = t; p.v.textContent = t; }
      // M3 rally ring: '' none, 'l' last stand (empty red track), 'r' RALLIED (solid gold); the fill is quantised to 1/20
      const rs = o.rallied ? 'r' : o.ls ? 'l' : '';
      if (rs !== p.rs) { p.rs = rs; p.el.classList.toggle('is-ls', rs === 'l'); p.el.classList.toggle('is-rallied', rs === 'r'); if (rs === 'r') p.ring.style.setProperty('--rally', '1'); }
      if (rs === 'l') { const rv = Math.round(Math.max(0, Math.min(1, o.rally ?? 0)) * 20) / 20; if (rv !== p.rv) { p.rv = rv; p.ring.style.setProperty('--rally', String(rv)); } }
      const rg = !!o.regen;
      if (rg !== p.regen) { p.regen = rg; p.el.classList.toggle('is-regen', rg); }
      if (o.flash) {
        const tn = now();
        if (tn - p.flashT > 220) {
          p.flashT = tn;
          anim(p.inn, [
            { transform: 'scale(1.06)', backgroundColor: '#1E8A45', boxShadow: '0 0 0 3px #46C46A, 0 0 14px 2px rgba(70,196,106,.9)' },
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
      const hot = !!o.hot;
      if (hot !== c.hot) { c.hot = hot; c.el.classList.toggle('is-hot', hot); }
      if (o.text !== c.text) {
        const grew = c.text !== '';
        c.text = o.text; c.inn.textContent = o.text;
        if (grew) anim(c.inn, [{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'ease-out' });
      }
    },
    wall(i, o) {
      let w = walls.get(i);
      if (!w) {
        const it = make('gr-wall', wallHtml, ['data-wall', String(i)]);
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
        if (w.hp > hp && w.hp >= 0) anim(w.inn, [{ transform: 'scale(1.05)' }, { transform: 'scale(1)' }], { duration: 120 });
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
        const it = make('gr-jp', '', ['data-jp', String(i)]);
        j = Object.assign(it, { text: '', shown: 0, target: 0, prefix: '', suffix: '', stop: null as (() => void) | null, sold: false });
        jps.set(i, j);
      }
      const wasVis = j.vis;
      show(j, !!o.visible);
      if (!o.visible) { j.stop?.(); j.stop = null; j.text = ''; j.shown = 0; return; }
      place(j, o.x, o.y);
      const sold = !!o.sold;
      if (sold !== j.sold) {
        j.sold = sold;
        j.el.classList.toggle('is-sold', sold);
        // grow in from below 1x: an overshoot would push the stamp outside its reserved slot onto the jackpot plate
        if (sold) anim(j.inn, [{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 180, easing: 'ease-out' });
      }
      if (o.text === j.text) return;
      j.text = o.text;
      const m = /^([^\d]*)(\d[\d,]*)(.*)$/.exec(o.text);
      if (sold || !m) { j.stop?.(); j.stop = null; j.inn.textContent = o.text; return; }
      const target = Number(m[2].replace(/,/g, ''));
      j.prefix = m[1]; j.suffix = m[3];
      // count from what is on screen now (0 for a fresh counter) up to the new total; never below 0
      const from = wasVis ? Math.max(0, Math.min(j.shown, target)) : 0;
      j.shown = from;
      j.target = target;
      j.stop?.();
      const t0 = now();
      const jj = j;
      const paint = (v: number): void => { jj.inn.textContent = `${jj.prefix}${v >= 1000 ? formatInt(v) : v}${jj.suffix}`; };
      paint(from);
      if (!wasVis) anim(jj.inn, [{ transform: 'scale(.5)', opacity: 0 }, { transform: 'scale(1.05)', opacity: 1, offset: 0.5 }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
      jj.stop = addTask(() => {
        // performance.now(), not the rAF timestamp: that one can be older than t0 (negative progress = "+-52")
        const k = Math.max(0, Math.min(1, (now() - t0) / 600));
        const v = Math.max(0, Math.round(from + (jj.target - from) * easeOutCubic(k)));
        if (v !== jj.shown || k === 1) { jj.shown = v; paint(v); }
        if (k >= 1) { jj.stop = null; return false; }
        return true;
      });
    },
    fly(text, x0, y0, x1, y1, caption) {
      if (![x0, y0, x1, y1].every(Number.isFinite)) return;
      let slot = flies[0];
      for (const f of flies) if (f.at < slot.at) slot = f;
      slot.a?.cancel(); slot.ca?.cancel();
      slot.at = now();
      slot.t.textContent = text;
      slot.cap.textContent = caption ?? '';
      // R2.1: with a caption the heart holds longer at the lane (the reason must be readable) and never starts off the page
      const hold = caption ? 0.5 : 0.34, dur = caption ? 1400 : 900;
      const lw = layer.clientWidth || window.innerWidth;
      if (caption) x0 = Math.max(64, Math.min(lw - 64, x0));
      // R2.2: the captioned heart holds at 1.05x (its 16 px caption above it stays a 16-17 px text, not 24 px)
      const sc = caption ? 1.05 : 1.5;
      const T = (x: number, y: number, s: number): string => `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%) scale(${s})`;
      slot.el.style.opacity = '';
      slot.a = anim(slot.el, [
        { transform: T(x0, y0, 0.5), opacity: 0 },
        { transform: T(x0, y0 - 6, sc), opacity: 1, offset: 0.12 },
        { transform: T(x0, y0 - 22, sc), opacity: 1, offset: hold },
        { transform: T(x1, y1, 0.8), opacity: 1, offset: 0.9 },
        { transform: T(x1, y1, 0.6), opacity: 0 },
      ], { duration: dur, easing: 'ease-in-out' });
      slot.ca = caption ? anim(slot.cap, [
        { opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: hold }, { opacity: 0, offset: hold + 0.15 }, { opacity: 0 },
      ], { duration: dur, easing: 'linear' }) : null;
    },
    pop(text, x, y, style) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const big = style === 'big' || style === 'gold';
      const rise = big ? POP_RISE_BIG : POP_RISE;
      const sz = measure(`pop-${style}`, text);
      const sc = big ? 1.3 : 1.18; // peak scale of the entry punch
      const w = sz.w * sc, hh = sz.h * sc;
      // swept box of the whole animation, relative to the anchor: [y - rise - hh/2, y + hh/2]
      // R2.1: every candidate keeps the whole (punched) pop on the page: the slot board could pick x + 0.6 w for a lane-4
      // pop and push it off the right edge (seen on a device with 「とっぱ! ♥-1」)
      const lw = layer.clientWidth || window.innerWidth;
      const cx = (v: number): number => Math.max(w / 2 + 4, Math.min(lw - w / 2 - 4, v));
      x = cx(x);
      let ax = x, ay = y;
      if (fr) {
        const sh = rise + hh;
        const q = board.place(x, y - rise / 2, w, sh, { y0: fr.top + sh / 2, y1: Math.max(fr.top + sh / 2, fr.bottom - sh / 2), pad: 4, maxShift: 80, xs: [x, cx(x + w * 0.6), cx(x - w * 0.6)] }, 2);
        if (!q) return; // no room: a dropped pop is better than one that merges with other text
        ax = q.x; ay = q.y + rise / 2;
      }
      let slot = pops[0];
      for (const p of pops) if (p.t < slot.t) slot = p; // oldest
      slot.a?.cancel();
      const tn = now();
      slot.t = tn;
      const dur = big ? 900 : 700;
      slot.end = tn + dur;
      slot.r.x0 = ax - w / 2; slot.r.x1 = ax + w / 2; slot.r.y0 = ay - rise - hh / 2; slot.r.y1 = ay + hh / 2;
      slot.el.className = `gr-pop gr-pop--${style}`;
      slot.el.style.opacity = '';
      slot.el.textContent = text;
      const T = (dy: number, s: number): string => `translate3d(${ax.toFixed(1)}px,${(ay + dy).toFixed(1)}px,0) translate(-50%,-50%) scale(${s})`;
      slot.a = anim(slot.el, [
        { transform: T(0, 0.5), opacity: 0 },
        { transform: T(-3, sc), opacity: 1, offset: 0.14 },
        { transform: T(-rise * 0.6, 1), opacity: 1, offset: 0.62 },
        { transform: T(-rise, 0.92), opacity: 0 },
      ], { duration: dur, easing: 'ease-out' });
    },
    banner(text, style, dur = 1400) {
      let slot = banners[0].t <= banners[1].t ? banners[0] : banners[1];
      const other = slot === banners[0] ? banners[1] : banners[0];
      const tn = now();
      if (other.a && other.a.playState === 'running') {
        anim(other.el, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' });
        other.end = Math.min(other.end, tn + 120);
      }
      slot.a?.cancel();
      slot.t = tn;
      slot.top = style === 'fever';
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
      // in play a banner is a quick flash (QA C10: gone within ~0.6 s); the stage name gets a little longer
      let d = Math.max(400, dur < 20 ? dur * 1000 : dur); // seconds (< 20) or ms
      if (style !== 'hint') d = Math.min(d, style === 'stage' ? 800 : 650);
      slot.end = tn + d;
      slot.hgt = slot.inn.offsetHeight; // one layout read per banner
      slot.y = NaN;
      slot.el.style.top = ''; slot.el.style.scale = ''; // CSS default (35%) until a frame layout exists
      bannerSlot(slot);
      anim(slot.el, [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: d, fill: 'forwards' });
      slot.a = anim(slot.inn, stamp ? [
        { transform: 'scale(2.4) rotate(-14deg)' },
        { transform: 'scale(.92) rotate(-10deg)', offset: 0.1 },
        { transform: 'scale(1) rotate(-10deg)', offset: 0.16 },
        { transform: 'scale(1) rotate(-10deg)', offset: 0.86 },
        { transform: 'scale(1.06) rotate(-10deg)' },
      ] : [
        { transform: 'scale(.35)' },
        { transform: 'scale(1.14)', offset: 0.12 },
        { transform: 'scale(1)', offset: 0.22 },
        { transform: 'scale(1.02)', offset: 0.6 },
        { transform: 'translateY(-6px) scale(.96)' },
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
      for (const j of jps.values()) { j.stop?.(); j.stop = null; j.text = ''; j.shown = 0; }
      for (const k of hints.values()) show(k, false);
      for (const p of pops) killPop(p);
      for (const f of flies) { f.a?.cancel(); f.a = null; f.el.style.opacity = '0'; }
      for (const b of banners) { b.a?.cancel(); b.a = null; b.el.style.opacity = '0'; b.end = -1e9; }
      board.reset();
      api.ghostThumb({ mode: 'off' });
    },
  };
  return api;
}
