// One speaker state shared by every speaker button (HUD, title, select, win, lose) and the pause sound row.
// GDD 14.5: ON = speaker with waves, MUTED = speaker with a slash, OFF (context not running) = speaker with a
// pulsing "?" ring.
import type { SoundState } from './data';
import { ICON } from './icons';

const LABEL: Record<SoundState, string> = { on: 'おと ON', muted: 'おと OFF', off: 'おと ? (タップで ON)' };

export class SoundHub {
  state: SoundState = 'off';
  private els = new Set<HTMLElement>();
  private cb: (() => void) | null = null;

  private listeners: ((s: SoundState) => void)[] = [];

  onTap(cb: () => void): void { this.cb = cb; }
  tap(): void { this.cb?.(); }
  /** called after every change of the shared state (the HUD's 「タップで おとを もどす」 hint follows it) */
  onChange(cb: (s: SoundState) => void): void { this.listeners.push(cb); }

  set(s: SoundState): void {
    if (s !== 'on' && s !== 'muted' && s !== 'off') return;
    if (s === this.state) return;
    this.state = s;
    for (const cb of this.listeners) { try { cb(s); } catch { /* ignore */ } }
    for (const el of Array.from(this.els)) {
      if (!el.isConnected) { this.els.delete(el); continue; }
      this.paint(el);
    }
  }

  /** Register an element containing `.gr-snd-ico` (and optionally `.gr-snd-txt`); painted now and on change. */
  register(el: HTMLElement): void {
    this.els.add(el);
    this.paint(el);
  }

  private paint(el: HTMLElement): void {
    const s = this.state;
    el.setAttribute('data-sound', s);
    el.setAttribute('aria-label', LABEL[s]);
    const ico = el.querySelector('.gr-snd-ico');
    if (ico) ico.innerHTML = s === 'on' ? ICON.speakerOn : s === 'muted' ? ICON.speakerMuted : ICON.speakerOff;
    const txt = el.querySelector('.gr-snd-txt');
    if (txt) txt.textContent = s === 'muted' ? 'おと OFF' : s === 'off' ? 'おと ?' : 'おと ON';
    el.setAttribute('aria-pressed', s === 'muted' ? 'false' : 'true');
  }
}
