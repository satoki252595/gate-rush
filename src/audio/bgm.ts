import { getStage } from "../game/stages";

export type BgmTrackName = "normal" | "fever";

export class BgmManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private seGain: GainNode | null = null;
  private seSlots: number[] = [];
  private step = 0;
  private timer: number | null = null;
  private track: BgmTrackName = "normal";
  private bar = 0;
  bgmOn = localStorage.getItem("gaterush_bgm") !== "off";
  seOn = localStorage.getItem("gaterush_se") !== "off";

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmOn ? 0.32 : 0;
      this.bgmGain.connect(this.master);
      this.seGain = this.ctx.createGain();
      this.seGain.gain.value = this.seOn ? 0.5 : 0;
      this.seGain.connect(this.master);
      this.seSlots = new Array(8).fill(0);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    this.startLoop();
  }

  private now(): number { return this.ctx ? this.ctx.currentTime : 0; }

  setBgm(on: boolean): void {
    this.bgmOn = on;
    localStorage.setItem("gaterush_bgm", on ? "on" : "off");
    if (this.bgmGain && this.ctx) this.bgmGain.gain.setTargetAtTime(on ? 0.32 : 0, this.ctx.currentTime, 0.1);
  }
  setSe(on: boolean): void {
    this.seOn = on;
    localStorage.setItem("gaterush_se", on ? "on" : "off");
    if (this.seGain && this.ctx) this.seGain.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05);
  }

  setTrack(name: BgmTrackName): void {
    if (this.track === name) return;
    this.track = name;
    // ~500ms crossfade via gain dip
    if (this.bgmGain && this.ctx) {
      const t = this.ctx.currentTime;
      const target = this.bgmOn ? 0.32 : 0;
      this.bgmGain.gain.cancelScheduledValues(t);
      this.bgmGain.gain.setValueAtTime(this.bgmGain.gain.value, t);
      this.bgmGain.gain.linearRampToValueAtTime(target * 0.2, t + 0.2);
      this.bgmGain.gain.linearRampToValueAtTime(target, t + 0.5);
    }
  }

  currentTrack(): BgmTrackName { return this.track; }

  pause(): void { if (this.ctx?.state === "running") void this.ctx.suspend(); }
  resume(): void { if (this.ctx?.state === "suspended") void this.ctx.resume(); }

  private startLoop(): void {
    if (this.timer !== null || !this.ctx) return;
    const tick = () => {
      if (!this.ctx || !this.bgmGain) return;
      const bpm = this.track === "normal" ? 128 : 146;
      const stepDur = 60 / bpm / 2; // 8th notes
      this.scheduleStep(this.step, this.now() + 0.05, stepDur);
      this.step++;
      if (this.step % 32 === 0) this.bar++;
      this.timer = window.setTimeout(() => { this.timer = null; tick(); }, (stepDur * 1000) - 40);
    };
    tick();
  }

  private scheduleStep(step: number, t: number, stepDur: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const s16 = step % 16;
    const bar = Math.floor(step / 32) % 4;
    const roots = this.track === "normal" ? [0, 0, -4, 5] : [0, 3, -4, 5];
    const root = roots[bar] ?? 0;
    // marimba-ish melody (pentatonic)
    const pent = [0, 2, 4, 7, 9, 12];
    const scale = this.track === "normal" ? pent : [0, 3, 5, 7, 10, 12, 15];
    if (s16 % 2 === 0) {
      const note = scale[(s16 / 2 + bar) % scale.length] + root + 12;
      this.tone(this.mtof(69 + note), t, stepDur * 0.9, "triangle", 0.5);
    }
    if (s16 % 4 === 0) this.tone(this.mtof(45 + root), t, stepDur * 3.4, "sine", 0.7);
    if (s16 % 8 === 4) this.tone(this.mtof(50 + root), t, stepDur * 2, "square", 0.12);
    // snare-ish noise on 4 and 12
    if (s16 === 4 || s16 === 12) this.noise(t, 0.06, 0.25);
    // kick on downbeats
    if (s16 === 0 || s16 === 8) this.tone(90, t, 0.1, "sine", 0.6);
    if (this.track === "fever" && s16 % 2 === 1) {
      const note = scale[(step * 7) % scale.length] + root + 24;
      this.tone(this.mtof(69 + note), t, stepDur * 0.5, "triangle", 0.22);
    }
  }

  private mtof(m: number): number { return 440 * Math.pow(2, (m - 69) / 12); }

  private tone(freq: number, t: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol * 0.18, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.bgmGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  private noise(t: number, dur: number, vol: number): void {
    if (!this.ctx || !this.bgmGain) return;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = vol * 0.3;
    const f = this.ctx.createBiquadFilter();
    f.type = "highpass"; f.frequency.value = 1200;
    src.connect(f); f.connect(g); g.connect(this.bgmGain);
    src.start(t);
  }

  private seOk(): boolean {
    if (!this.ctx || !this.seGain || !this.seOn) return false;
    const t = this.now();
    // throttle: max 1 SE per 30ms across slots; clash cluster limited
    const idx = Math.floor(Math.random() * this.seSlots.length);
    if (this.seSlots[idx] > t - 0.03) return false;
    this.seSlots[idx] = t;
    return true;
  }

  clash(strength: number): void {
    if (!this.seOk() || !this.ctx || !this.seGain) return;
    const t = this.now();
    const v = Math.min(1, 0.2 + strength * 0.05);
    this.toneSe(220 + Math.random() * 180, t, 0.08, "square", v * 0.25);
  }
  gateThrough(mult: number, pitch = 0): void {
    if (!this.seOk() || !this.ctx) return;
    const t = this.now();
    const base = 523 * Math.pow(1.25, Math.min(6, Math.log10(Math.max(2, mult)) * 2));
    const n = mult >= 500 ? 6 : mult >= 90 ? 5 : 4;
    for (let k = 0; k < n; k++) {
      this.toneSe(base * Math.pow(1.5, k * 0.5) * (1 + pitch), t + k * 0.04, 0.14, "triangle", 0.3);
    }
  }
  open(): void {
    if (!this.seOk() || !this.ctx) return;
    const t = this.now();
    this.toneSe(392, t, 0.18, "triangle", 0.35);
    this.toneSe(523, t + 0.1, 0.18, "triangle", 0.35);
    this.toneSe(659, t + 0.2, 0.3, "triangle", 0.4);
    this.noiseSe(t, 0.25, 0.18);
  }
  danger(): void {
    if (!this.seOk() || !this.ctx) return;
    const t = this.now();
    this.toneSe(440, t, 0.15, "square", 0.22);
    this.toneSe(440, t + 0.18, 0.15, "square", 0.22);
  }
  destroyed(): void {
    if (!this.seOk() || !this.ctx) return;
    const t = this.now();
    this.toneSe(120, t, 0.4, "sawtooth", 0.3);
    this.noiseSe(t, 0.4, 0.3);
  }
  fanfare(): void {
    if (!this.ctx || !this.seGain) return;
    const t = this.now();
    [523, 659, 784, 1046].forEach((f, i) => this.toneSe(f, t + i * 0.13, 0.35, "triangle", 0.35));
    this.toneSe(1318, t + 0.6, 0.7, "triangle", 0.3);
  }
  giant(): void {
    if (!this.seOk() || !this.ctx) return;
    const t = this.now();
    this.toneSe(196, t, 0.4, "sawtooth", 0.3);
    this.toneSe(392, t + 0.08, 0.4, "square", 0.2);
  }

  private toneSe(freq: number, t: number, dur: number, type: OscillatorType, vol: number): void {
    if (!this.ctx || !this.seGain) return;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol * 0.4, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.seGain);
    o.start(t); o.stop(t + dur + 0.02);
  }
  private noiseSe(t: number, dur: number, vol: number): void {
    if (!this.ctx || !this.seGain) return;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) * 0.5;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = vol * 0.4;
    src.connect(g); g.connect(this.seGain);
    src.start(t);
  }
}

export function tracksMeta(): { normal: null; fever: null } {
  return { normal: null, fever: null };
}

export function stageToTrack(stageId: number): BgmTrackName {
  void getStage(stageId);
  return "normal";
}
