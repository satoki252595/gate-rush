// DOM user interface of Gate Rush: Snow Line (ARCHITECTURE.md "UI" contract).
//   const ui = createUI({ labels: #labels, hud: #hud, screens: #screens });
// All three roots are full-size layers inside #stage (the centred <= 480 px column); every position is CSS px
// relative to #stage. Buttons carry `data-ui-button` and stop pointer propagation, so steering input never
// sees a button press; QA drivers find elements by data-* attributes (see README of this module below).
import './styles.css';
import { createHud, type HudApi } from './hud';
import { createLabels, type LabelsApi } from './labels';
import { createScreens, type ScreensApi } from './screens';
import { SoundHub } from './sound';

export type { HudApi, HudState, HudLane, HudTheme, LaneColumn, Tier } from './hud';
export type { LabelsApi, PopStyle, BannerStyle, HintIcon } from './labels';
export type {
  ScreensApi, ScreenName, TitleOptions, StageSelectOptions, PauseOptions, WinOptions, LoseOptions, ResumeOptions, Credit,
} from './screens';
export type { StageId, PickId, SoundState, StageInfo, HatInfo } from './data';
export { STAGE_INFO, HAT_INFO, PICK_INFO, stageInfo } from './data';
export { formatNum, formatInt, formatTime, formatScore } from './format';

export interface UIRoots { labels: HTMLElement; hud: HTMLElement; screens: HTMLElement }

export interface UIDebugRects {
  buttons: { name: string; rect: DOMRect }[];
  pills: DOMRect[];
  segments: DOMRect[];
}

export interface UI {
  hud: HudApi;
  labels: LabelsApi;
  screens: ScreensApi;
  /** visible interactive rects, lane pills and lane-clock segments relative to the viewport (for CI hooks) */
  debugRects(): UIDebugRects;
}

export function createUI(root: UIRoots): UI {
  const hub = new SoundHub();
  const labels = createLabels(root.labels);
  const hud = createHud(root.hud, hub);
  const screens = createScreens(root.screens, hub);
  // R2 B6: the result cards own the whole page, so the HUD (horde counter, hearts, buttons) is hidden behind them: the
  // lose emblem used to sit on the horde counter. begin() shows the HUD again when the next attempt starts.
  for (const k of ['win', 'lose'] as const) {
    const orig = screens[k].bind(screens) as (o: never) => void;
    (screens as unknown as Record<string, (o: never) => void>)[k] = (o) => { hud.show(false); orig(o); };
  }
  const all = [root.labels, root.hud, root.screens];
  const visibleRect = (el: Element): DOMRect | null => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return null;
    return r;
  };
  return {
    hud,
    labels,
    screens,
    debugRects() {
      const buttons: UIDebugRects['buttons'] = [];
      for (const r of all) {
        r.querySelectorAll('[data-ui-button]').forEach((b) => {
          if (b.closest('.is-off, .is-leaving, .is-hidden')) return;
          const rect = visibleRect(b);
          if (rect) buttons.push({ name: b.getAttribute('data-action') ?? b.getAttribute('data-hud') ?? b.getAttribute('aria-label') ?? '', rect });
        });
      }
      const pills = Array.from(root.labels.querySelectorAll('[data-pill]:not(.is-hidden) .gr-lab-in')).map((e) => e.getBoundingClientRect());
      const segments = root.hud.querySelector('.gr-hud.is-off') ? [] : Array.from(root.hud.querySelectorAll('[data-seg]')).map((e) => e.getBoundingClientRect());
      return { buttons, pills, segments };
    },
  };
}
