// Cosmetic jackpot floods (director override 2, render-only): x99 adds ~79 helmeted followers per charge to
// the sim's 20 weight-5 bodies; x999 pours >= 600 little soldiers out behind the 20 golden knights over ~1.5 s.
// Followers run up the lane at body speed and pop at the drawn front (or vanish if the lane clears).

export const FKind = { Blue: 0, Helmet: 1 } as const;

export class Followers {
  readonly capacity: number;
  cap: number;
  n = 0;
  readonly lane: Int8Array;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly v: Float32Array;
  readonly delay: Float32Array;
  readonly kind: Uint8Array;
  readonly id: Uint32Array;
  private nextId = 1;

  constructor(capacity = 760) {
    this.capacity = capacity;
    this.cap = capacity;
    this.lane = new Int8Array(capacity);
    this.x = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.v = new Float32Array(capacity);
    this.delay = new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.id = new Uint32Array(capacity);
  }

  /** count followers leaving a jackpot gate at (cx, z0) over `spread` seconds */
  add(lane: number, cx: number, z0: number, count: number, spread: number, kind: number): void {
    const room = Math.max(0, this.cap - this.n);
    const k = Math.min(count, room);
    for (let i = 0; i < k; i++) {
      const j = this.n++;
      this.lane[j] = lane;
      // a wedge: early ones near the centre, later ones spread across the 2.6 u opening
      const u = i / Math.max(1, k - 1);
      this.x[j] = cx + (Math.random() - 0.5) * (1.2 + 1.4 * Math.min(1, u * 3));
      this.z[j] = z0 + (Math.random() - 0.5) * 0.3;
      this.v[j] = 10 + Math.random() * 2.5;
      this.delay[j] = spread * u + Math.random() * 0.05;
      this.kind[j] = kind;
      this.id[j] = this.nextId++;
    }
  }

  clear(): void { this.n = 0; }

  /** advance; `pop(lane, x, z)` is called for each follower that reaches the drawn front */
  update(dt: number, front: number[], cleared: boolean[], pop: (lane: number, x: number, z: number, vanish: boolean) => void): void {
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const L = this.lane[i];
      let keep = true;
      if (this.delay[i] > 0) this.delay[i] -= dt;
      else {
        this.z[i] += this.v[i] * dt;
        if (cleared[L]) { pop(L, this.x[i], this.z[i], true); keep = false; }
        else if (this.z[i] >= front[L] - 0.1) { pop(L, this.x[i], front[L], false); keep = false; }
      }
      if (!keep) continue;
      if (w !== i) {
        this.lane[w] = this.lane[i]; this.x[w] = this.x[i]; this.z[w] = this.z[i]; this.v[w] = this.v[i];
        this.delay[w] = this.delay[i]; this.kind[w] = this.kind[i]; this.id[w] = this.id[i];
      }
      w++;
    }
    this.n = w;
  }
}
