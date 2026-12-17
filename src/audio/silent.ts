// A 1 s silent PCM WAV built at runtime (no asset), looped by a hidden <audio playsinline> element.
// While an HTMLMediaElement is playing, iOS routes the page's audio as media playback, so the ringer (silent)
// switch no longer mutes Web Audio. navigator.audioSession.type = 'playback' does the same on Safari 16.4+.

export function silentWavBytes(seconds = 1, sampleRate = 22050): Uint8Array {
  const n = Math.round(seconds * sampleRate);
  const data = n * 2;
  const b = new Uint8Array(44 + data);
  const v = new DataView(b.buffer);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + data, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, data, true);
  return b; // samples are already zero
}

export function silentWavUrl(): string | null {
  try {
    return URL.createObjectURL(new Blob([silentWavBytes() as BlobPart], { type: 'audio/wav' }));
  } catch {
    return null;
  }
}

/** Hidden looping silent <audio> element. start() must be called inside a user gesture. Never throws. */
export class SilentKeeper {
  private el: HTMLAudioElement | null = null;
  playing = false;

  start(): void {
    try {
      if (!this.el) {
        const url = silentWavUrl();
        if (!url || typeof document === 'undefined') return;
        const a = document.createElement('audio');
        a.setAttribute('playsinline', '');
        a.setAttribute('webkit-playsinline', '');
        a.setAttribute('x-webkit-airplay', 'deny');
        (a as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
        a.loop = true;
        a.preload = 'auto';
        a.muted = false;
        a.src = url;
        a.style.display = 'none';
        a.setAttribute('aria-hidden', 'true');
        (document.body || document.documentElement).appendChild(a);
        this.el = a;
      }
      const p = this.el.play();
      this.playing = true;
      if (p && typeof p.then === 'function') p.then(() => { this.playing = true; }, () => { this.playing = false; });
    } catch {
      this.playing = false;
    }
  }

  stop(): void {
    try { this.el?.pause(); } catch { /* ignore */ }
    this.playing = false;
  }
}
