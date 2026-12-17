// Public audio types (docs/ARCHITECTURE.md "Audio" contract).
import type { Credit } from './manifest';

export type SoundStatus = 'on' | 'muted' | 'off';

export type SfxName = 'ui_tap' | 'game_start' | 'shot' | 'gate' | 'gate_div' | 'jackpot_x20' | 'jackpot_x99' | 'jackpot_x999'
  | 'snow_hit' | 'snow_crack' | 'snow_break' | 'red_pop' | 'front_push' | 'sprint_warn' | 'siren' | 'breach'
  | 'heart_lost' | 'surge_horn' | 'rage_horn' | 'fever_ready' | 'fever_start' | 'giant_stomp' | 'boss_roar'
  | 'boss_regen' | 'lane_clear' | 'win_sting' | 'lose_sting' | 'star_pop' | 'upgrade_pick' | 'countup_tick'
  | 'tempo_horn' | 'tempo_go' | 'ls_warn' | 'rally' | 'line_break'
  // v3 golden gate (RULES-v2 5): the telegraph chime (call it per flicker; pitch rises toward the burn), the held burn
  // sparkle, the gold pay-out tinkle when stored gold bodies pass the arch
  | 'glow_tele' | 'glow_burn' | 'glow_pay';

export const SFX_NAMES: readonly SfxName[] = ['ui_tap', 'game_start', 'shot', 'gate', 'gate_div', 'jackpot_x20', 'jackpot_x99',
  'jackpot_x999', 'snow_hit', 'snow_crack', 'snow_break', 'red_pop', 'front_push', 'sprint_warn', 'siren', 'breach', 'heart_lost',
  'surge_horn', 'rage_horn', 'fever_ready', 'fever_start', 'giant_stomp', 'boss_roar', 'boss_regen', 'lane_clear', 'win_sting',
  'lose_sting', 'star_pop', 'upgrade_pick', 'countup_tick',
  'tempo_horn', 'tempo_go', 'ls_warn', 'rally', 'line_break', 'glow_tele', 'glow_burn', 'glow_pay'];

/** n: gate multiplier N (x2..x9); tier: 1 WARN / 2 DANGER; frac: snow_hit wall damage 0 (fresh) .. 1 (broken), i.e. 1 - hp/hp0;
 *  pitch: extra semitones; star: 1..3 */
export interface SfxOpts { n?: number; tier?: number; frac?: number; pitch?: number; star?: 1 | 2 | 3 }

export interface AudioDebug {
  state: string;
  currentTime: number;
  track: string;
  buffers: string[];
  playing: boolean;
  [extra: string]: unknown;
}

export interface AudioEngine {
  /** Call synchronously inside the pointerup/click handler of a real user gesture (title tap, resume tap, speaker tap). */
  unlock(): void;
  /** 'off' = AudioContext not running, or the music files failed to load (the next unlock() / visibility return
   *  retries the load). A muted engine reports 'muted'. */
  readonly status: SoundStatus;
  onStatus(cb: (s: SoundStatus) => void): void;
  setMuted(m: boolean): void;
  /** fadeInS (default 0.06): fade-in of a fresh start; no-op while music is already playing */
  startMusic(fadeInS?: number): void;
  stopMusic(fadeS?: number): void;
  /** every frame during play; the engine owns the 3 s hysteresis and beat-aligned crossfade */
  update(dt: number, s: { fever: boolean; danger: boolean }): void;
  sfx(name: SfxName, o?: SfxOpts): void;
  /** FEVER show: immediate (not next-beat) music lift: fast crossfade into the pinch track + low-pass sweep open */
  feverLift(sweepS?: number): void;
  duck(seconds?: number): void;
  /** v3: near-silence of the music for `seconds` (default 0.22), e.g. the beat before an x999 release */
  hush(seconds?: number): void;
  lowpassDip(seconds?: number): void;
  setPaused(p: boolean): void;
  onHidden(): void;
  onVisible(): void;
  debug(): AudioDebug;
  credits(): Credit[];
}
