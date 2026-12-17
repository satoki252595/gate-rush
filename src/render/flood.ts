// Cosmetic jackpot floods (director override 2, render-only; the sim is untouched).
//   x20  = the sim's own 20-body fan per charge (no followers).
//   x99  = per charge the sim's 20 bodies + 79 blue followers burst out of the chest together (~99).
//   x999 = the sim's 20 golden knights lead 640 blue followers pouring out of the gate.
// Followers are FULL soldier size (same model + scale as a sim body of the same tier). They stream up the jackpot
// lane in a dense column that spills a little over the lane edges, then CRASH INTO the red slab: each one shoves
// a few ranks deep into the horde (the red soldier in its cell is knocked out, see knockMask), then pops and sends
// a red soldier flying. If the lane was cleared they charge on up the empty grandstand and burst into gold.
import { ARENA, laneCentre } from './palette';
import { HORDE } from './horde';

export const FKind = { Blue: 0, Helmet: 1 } as const;

/** instance scale of a follower: identical to the sim body scale of the same tier (renderer.fillBlue) */
export const FLOOD_SCALE = { [FKind.Blue]: 0.94, [FKind.Helmet]: 1.15 * 0.94 } as const;

export interface FloodOpts {
  /** seconds over which the followers leave the gate */
  spread: number;
  /** half width of the column once it has fanned out (lane half width is 1.5) */
  halfW: number;
  /** base run speed (u/s); each follower gets +-15 % */
  speed: number;
  /** fraction released at once (a burst out of the chest), the rest trickle out over `spread` */
  burst: number;
  /** how deep (u) a follower shoves into the red slab before it is used up: min + span * rnd^0.7 */
  depth: [number, number];
}

const ST_RUN = 0, ST_PUSH = 1;
const PUSH_V = 6;
export const KNOCK_RANKS = 128;

export class Followers {
  readonly capacity: number;
  cap: number;
  n = 0;
  readonly lane: Int8Array;
  readonly x: Float32Array;
  readonly x1: Float32Array;
  readonly z: Float32Array;
  readonly z0: Float32Array;
  readonly y: Float32Array;
  readonly v: Float32Array;
  readonly dep: Float32Array;
  readonly delay: Float32Array;
  readonly kind: Uint8Array;
  readonly st: Uint8Array;
  /** 0 = on the ground, 1..3 = piled on top (the column rears up into a wave of soldiers as it crashes) */
  readonly layer: Uint8Array;
  readonly id: Uint32Array;
  private nextId = 1;
  /** followers that have left the gate and are drawn this frame */
  live = 0;
  /** per lane: red slab cells (rank * 5 + file, ranks counted from the drawn front) knocked out by a follower */
  readonly knock: Uint8Array[] = [0, 1, 2, 3].map(() => new Uint8Array(KNOCK_RANKS * HORDE.perRank));
  readonly knocked = [false, false, false, false];

  constructor(capacity = 1000) {
    this.capacity = capacity;
    this.cap = capacity;
    this.lane = new Int8Array(capacity);
    this.x = new Float32Array(capacity);
    this.x1 = new Float32Array(capacity);
    this.z = new Float32Array(capacity);
    this.z0 = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.v = new Float32Array(capacity);
    this.dep = new Float32Array(capacity);
    this.delay = new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.st = new Uint8Array(capacity);
    this.layer = new Uint8Array(capacity);
    this.id = new Uint32Array(capacity);
  }

  /** `count` followers leave the jackpot gate at (cx, z0) */
  add(lane: number, cx: number, z0: number, count: number, kind: number, o: FloodOpts): number {
    const room = Math.max(0, this.cap - this.n);
    const k = Math.min(count, room);
    const nb = Math.round(k * o.burst);
    for (let i = 0; i < k; i++) {
      const j = this.n++;
      this.lane[j] = lane;
      // leave through the 2.6 u opening, fan out to the column width while running
      const a = Math.random() * 2 - 1;
      this.x[j] = cx + a * 1.15;
      this.x1[j] = cx + Math.sign(a) * Math.pow(Math.abs(a), 0.8) * o.halfW;
      this.z0[j] = z0;
      this.z[j] = z0 + Math.random() * 0.25;
      this.y[j] = 0;
      this.v[j] = o.speed * (0.85 + Math.random() * 0.3);
      this.dep[j] = o.depth[0] + o.depth[1] * Math.pow(Math.random(), 0.7);
      // burst share leaves within 0.08 s; the rest trickles out over `spread` (denser at the start)
      this.delay[j] = i < nb ? Math.random() * 0.08 : 0.08 + Math.pow((i - nb) / Math.max(1, k - nb), 1.25) * o.spread;
      this.kind[j] = kind;
      this.st[j] = ST_RUN;
      this.layer[j] = Math.min(3, Math.floor(Math.pow(Math.random(), 1.3) * 4));
      this.id[j] = this.nextId++;
    }
    return k;
  }

  clear(): void {
    this.n = 0;
    this.live = 0;
    for (let L = 0; L < 4; L++) if (this.knocked[L]) { this.knock[L].fill(0); this.knocked[L] = false; }
  }

  /**
   * advance; `pop(lane, x, z, vanish)` is called once per follower when it is used up inside the red slab
   * (vanish = the lane was cleared and it charged off up the empty grandstand). Rebuilds the knock masks.
   */
  update(dt: number, front: number[], cleared: boolean[], pop: (lane: number, x: number, z: number, vanish: boolean) => void): void {
    for (let L = 0; L < 4; L++) if (this.knocked[L]) { this.knock[L].fill(0); this.knocked[L] = false; }
    let w = 0, live = 0;
    for (let i = 0; i < this.n; i++) {
      const L = this.lane[i];
      let keep = true;
      if (this.delay[i] > 0) {
        this.delay[i] -= dt;
      } else {
        const f = front[L];
        let z = this.z[i];
        if (this.st[i] === ST_RUN) {
          z += this.v[i] * dt;
          // fan out over the first ~1.6 u after the gate, hop out of the gate mouth
          const e = z - this.z0[i];
          this.x[i] += (this.x1[i] - this.x[i]) * Math.min(1, dt * 6 * (0.3 + Math.min(1, e / 1.6)));
          // a dense column cannot stay flat: it rears up into a wave of soldiers on each other's shoulders as it
          // nears the red line (upper layers ride over the red heads; fewer caps hidden under caps)
          const near = Math.min(1, Math.max(0, (e - 0.8) / 2.2)) * Math.min(1, Math.max(0, 1 - (f - z - 1.5) / 4));
          const hop = e < 0.9 ? 0.55 * Math.sin((Math.PI * e) / 0.9) : 0;
          this.y[i] = Math.max(hop, this.layer[i] * 0.62 * near) + 0.07 * Math.abs(Math.sin(z * 4 + this.id[i]));
          if (!cleared[L] && z >= f + 0.05) this.st[i] = ST_PUSH;
        } else {
          // shoving through the ranks: slower, bouncing, carried back with the receding front
          z = Math.max(z + PUSH_V * (0.8 + 0.4 * ((this.id[i] * 0.618) % 1)) * dt, f + 0.05);
          const ly = this.layer[i];
          this.y[i] = (ly ? 0.45 + ly * 0.55 : 0) + 0.16 * Math.abs(Math.sin(z * 5 + this.id[i]));
        }
        this.z[i] = z;
        if (cleared[L]) {
          if (z >= Math.max(f, ARENA.RIM) + 0.6 + this.dep[i] * 0.5) { pop(L, this.x[i], z, true); keep = false; }
        } else if (this.st[i] === ST_PUSH) {
          if (z >= f + this.dep[i]) { pop(L, this.x[i], z, false); keep = false; }
          else if (this.layer[i] === 0) {
            // a ground-level follower knocks the red soldier standing in its cell (upper layers ride over them)
            const r = Math.round((z - f - HORDE.firstRank) / HORDE.rankDepth);
            const c = Math.round((this.x[i] - laneCentre(L) - (r % 2 ? 0.07 : -0.07)) / HORDE.fileSpacing + 2);
            if (r >= 0 && r < KNOCK_RANKS && c >= 0 && c < HORDE.perRank) { this.knock[L][r * HORDE.perRank + c] = 1; this.knocked[L] = true; }
          }
        }
      }
      if (!keep) continue;
      if (this.delay[i] <= 0) live++;
      if (w !== i) {
        this.lane[w] = this.lane[i]; this.x[w] = this.x[i]; this.x1[w] = this.x1[i]; this.z[w] = this.z[i]; this.z0[w] = this.z0[i];
        this.y[w] = this.y[i]; this.v[w] = this.v[i]; this.dep[w] = this.dep[i]; this.delay[w] = this.delay[i]; this.kind[w] = this.kind[i];
        this.st[w] = this.st[i]; this.layer[w] = this.layer[i]; this.id[w] = this.id[i];
      }
      w++;
    }
    this.n = w;
    this.live = live;
  }

  /** squash while shoving (0.85..1), 1 while running */
  squash(i: number): number { return this.st[i] === ST_PUSH ? 0.86 + 0.14 * Math.abs(Math.sin(this.z[i] * 7)) : 1; }
}

/** Red soldiers knocked out of the front by the flood: a short ballistic tumble up-field (render-only). */
export class Flyers {
  readonly capacity: number;
  n = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly spin: Float32Array;
  readonly t: Float32Array;

  constructor(capacity = 160) {
    this.capacity = capacity;
    this.x = new Float32Array(capacity); this.y = new Float32Array(capacity); this.z = new Float32Array(capacity);
    this.vx = new Float32Array(capacity); this.vy = new Float32Array(capacity); this.vz = new Float32Array(capacity);
    this.spin = new Float32Array(capacity); this.t = new Float32Array(capacity);
  }

  /** sim-space position / velocity (vz > 0 = up-field, away from the fort) */
  launch(x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    if (this.n >= this.capacity) return;
    const j = this.n++;
    this.x[j] = x; this.y[j] = y; this.z[j] = z; this.vx[j] = vx; this.vy[j] = vy; this.vz[j] = vz;
    this.spin[j] = (Math.random() < 0.5 ? -1 : 1) * (9 + Math.random() * 8);
    this.t[j] = 0;
  }

  clear(): void { this.n = 0; }

  update(dt: number, ground: (z: number) => number): void {
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      this.t[i] += dt;
      this.vy[i] -= 16 * dt;
      this.x[i] += this.vx[i] * dt; this.y[i] += this.vy[i] * dt; this.z[i] += this.vz[i] * dt;
      if (this.y[i] < ground(this.z[i]) - 0.6 || this.t[i] > 1.4) continue;
      if (w !== i) {
        this.x[w] = this.x[i]; this.y[w] = this.y[i]; this.z[w] = this.z[i]; this.vx[w] = this.vx[i]; this.vy[w] = this.vy[i];
        this.vz[w] = this.vz[i]; this.spin[w] = this.spin[i]; this.t[w] = this.t[i];
      }
      w++;
    }
    this.n = w;
  }
}
