// AudioParam automation that remembers what it scheduled, so the current value can be computed at any time
// (AudioParam.value does not reliably reflect running automation in every engine) and a new move can start
// from exactly where the old one is, without a jump.

type Pt = { t: number; v: number; k: 'set' | 'lin' | 'exp' };

export class ParamEnv {
  private pts: Pt[];
  constructor(private readonly p: AudioParam, v0: number) {
    p.value = v0;
    this.pts = [{ t: 0, v: v0, k: 'set' }];
  }

  valueAt(t: number): number {
    const pts = this.pts;
    let i = pts.length - 1;
    while (i > 0 && pts[i].t > t) i--;
    const a = pts[i], b = pts[i + 1];
    if (!b || b.t <= a.t || t <= a.t) return a.v;
    const x = Math.min(1, (t - a.t) / (b.t - a.t));
    if (b.k === 'lin') return a.v + (b.v - a.v) * x;
    if (b.k === 'exp') return a.v * Math.pow(b.v / a.v, x);
    return a.v;
  }

  /** Cancel everything from `t` on and hold the value it has at `t`. Returns that value. */
  hold(t: number): number {
    const v = this.valueAt(t);
    try {
      this.p.cancelScheduledValues(t);
      this.p.setValueAtTime(v, t);
    } catch { /* ignore */ }
    this.pts = this.pts.filter((q) => q.t < t);
    this.pts.push({ t, v, k: 'set' });
    return v;
  }

  set(v: number, t: number): this {
    try { this.p.setValueAtTime(v, t); } catch { /* ignore */ }
    this.push({ t, v, k: 'set' });
    return this;
  }

  lin(v: number, t: number): this {
    try { this.p.linearRampToValueAtTime(v, t); } catch { /* ignore */ }
    this.push({ t, v, k: 'lin' });
    return this;
  }

  exp(v: number, t: number): this {
    const vv = Math.max(1e-4, v);
    try { this.p.exponentialRampToValueAtTime(vv, t); } catch { /* ignore */ }
    this.push({ t, v: vv, k: 'exp' });
    return this;
  }

  private push(q: Pt) {
    this.pts.push(q);
    if (this.pts.length > 64) this.pts.splice(0, this.pts.length - 64);
  }
}
