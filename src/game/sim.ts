import { getStage } from "./stages";
import type { GameEvent, GamePhase, GateState, StageDef, UnitSnapshot } from "./types";

export const FIELD_HALF_X = 10;
export const FIELD_HALF_Z = 14;
export const CANNON_Z = 8.5;
export const BREACH_Z = 7.2;
export const MAX_UNITS = 4000;
export const ELITE_THRESHOLD = 6;

export interface GateRuntime {
  id: string;
  x: number;
  z: number;
  mult: number;
  baseX: number;
  open: boolean;
  destroyed: boolean;
  hp: number;
  maxHp: number;
  phase: number;
  everThrough: boolean;
}

export interface SnowBlock {
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  cluster: number;
}

export class GameSim {
  stage: StageDef;
  phase: GamePhase = "playing";
  time = 0;
  cannonX = 0;
  cannonTargetX = 0;
  firing = false;
  autoFire = true;
  fireAcc = 0;
  enemySpawnAcc = 0;
  armyCap = 0;

  nAlly = 0;
  nEnemy = 0;
  ax = new Float32Array(MAX_UNITS);
  az = new Float32Array(MAX_UNITS);
  ap = new Float32Array(MAX_UNITS);
  avx = new Float32Array(MAX_UNITS);
  avz = new Float32Array(MAX_UNITS);
  ex = new Float32Array(MAX_UNITS);
  ez = new Float32Array(MAX_UNITS);
  ep = new Float32Array(MAX_UNITS);
  evx = new Float32Array(MAX_UNITS);
  evz = new Float32Array(MAX_UNITS);

  gates: GateRuntime[] = [];
  snow: SnowBlock[] = [];
  enemyGauge: number;
  enemyGaugeMax: number;
  kills = 0;
  breachCount = 0;

  giantCharge = 0; // 0..100
  giantReady = false;
  fever = 0; // 0..100
  feverTime = 0;
  feverActive = false;
  events: GameEvent[] = [];

  private rngState: number;
  private bossSpawned = false;

  constructor(stageId: number, seed = 1234567) {
    this.stage = getStage(stageId);
    this.rngState = seed;
    this.enemyGaugeMax = this.stage.enemyGauge * 3; // pressure volume (kills to clear stays stage.enemyGauge)
    this.enemyGauge = this.stage.enemyGauge;
    this.enemyGauge = this.stage.enemyGauge;
    this.gates = this.stage.gates.map((g) => ({
      id: g.id, x: g.x, z: g.z, mult: g.mult, baseX: g.x,
      open: g.initial, destroyed: false, hp: g.hp, maxHp: g.hp, phase: Math.random() * 6.28, everThrough: false,
    }));
    this.snow = [];
    this.stage.snowClusters.forEach((c, ci) => {
      for (let i = 0; i < c.w; i++) {
        for (let j = 0; j < 2; j++) {
          const x = c.x - (c.w - 1) / 2 + i * 1.0;
          const z = c.z + (j - 0.5) * 0.85;
          this.snow.push({ x, z, hp: c.hp, maxHp: c.hp, alive: true, cluster: ci });
        }
      }
    });
    this.armyCap = 400;
    for (let i = 0; i < 40; i++) this.spawnAlly((this.rnd() - 0.5) * 6, CANNON_Z - 1 - this.rnd() * 2, 1);
    // opening red sea: 500-900 shoulder-to-shoulder across the top
    for (let i = 0; i < 620; i++) {
      const col = i % 26;
      const row = Math.floor(i / 26);
      const x = -10 + col * (20 / 25) + (row % 2 ? 0.25 : -0.25);
      const z = -13.5 + row * 0.40 + this.rnd() * 0.2; // plaza only (z <= ~-4)
      this.spawnEnemy(x, z, 1);
    }
  }

  private rnd(): number {
    let t = (this.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  spawnAlly(x: number, z: number, power: number): boolean {
    if (this.nAlly >= MAX_UNITS) {
      this.mergeAlly(x, z, power);
      return false;
    }
    const i = this.nAlly++;
    this.ax[i] = clampX(x); this.az[i] = clampZ(z); this.ap[i] = power;
    this.avx[i] = 0; this.avz[i] = 0;
    return true;
  }

  private mergeAlly(x: number, z: number, power: number): void {
    // smart merge: fold into nearest low-power ally (keeps the tsunami look at cap)
    let best = -1; let bd = 1e9;
    for (let i = 0; i < this.nAlly; i++) {
      if (this.ap[i] >= 8) continue;
      const d = (this.ax[i] - x) ** 2 + (this.az[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) {
      this.ap[best] = Math.min(24, this.ap[best] + power);
      this.ax[best] = (this.ax[best] + x) / 2;
      this.az[best] = (this.az[best] + z) / 2;
    }
  }

  spawnEnemy(x: number, z: number, power: number): boolean {
    if (this.nEnemy >= MAX_UNITS) return false;
    const i = this.nEnemy++;
    this.ex[i] = clampX(x); this.ez[i] = clampZ(z); this.ep[i] = power;
    this.evx[i] = 0; this.evz[i] = 0;
    return true;
  }

  addFever(v: number): void {
    if (this.feverActive) return;
    this.fever = Math.min(100, this.fever + v);
    if (this.fever >= 100 && !this.feverActive) {
      this.feverActive = true;
      this.feverTime = 10;
      this.events.push({ kind: "fever_on" });
    }
  }

  setCannonX(x: number): void {
    this.cannonTargetX = clampX(x);
  }

  fireGiant(): boolean {
    if (!this.giantReady) return false;
    this.giantReady = false;
    this.giantCharge = 0;
    this.spawnAlly(this.cannonX, CANNON_Z - 1.4, 12);
    this.spawnAlly(this.cannonX - 0.8, CANNON_Z - 1.0, 8);
    this.spawnAlly(this.cannonX + 0.8, CANNON_Z - 1.0, 8);
    return true;
  }

  gateState(g: GateRuntime): GateState {
    if (g.destroyed) return "destroyed";
    if (g.open) return "running";
    // digging if any snow in its cluster lane destroyed
    const near = this.snow.some((s) => !s.alive && Math.abs(s.x - g.baseX) < 3.5 && s.z > g.z - 1);
    return near ? "digging" : "locked";
  }

  update(dt: number): void {
    if (this.phase !== "playing") return;
    this.time += dt;
    this.events.length = 0;

    // cannon
    this.cannonX += (this.cannonTargetX - this.cannonX) * Math.min(1, dt * 10);
    const fireRate = this.feverActive ? 16 : 10;
    if (this.firing || this.autoFire) {
      this.fireAcc += dt * fireRate;
      while (this.fireAcc >= 1) {
        this.fireAcc -= 1;
        this.spawnAlly(this.cannonX + (this.rnd() - 0.5) * 0.5, CANNON_Z - 1.2, 1);
        if (!this.giantReady) {
          this.giantCharge = Math.min(100, this.giantCharge + 2.2);
          if (this.giantCharge >= 100) { this.giantReady = true; this.events.push({ kind: "giant_ready" }); }
        }
      }
    }

    // fever timer
    if (this.feverActive) {
      this.feverTime -= dt;
      if (this.feverTime <= 0) { this.feverActive = false; this.fever = 0; this.events.push({ kind: "fever_off" }); }
      else this.fever = (this.feverTime / 10) * 100;
    }

    // enemy spawn
    this.enemySpawnAcc += dt * this.stage.enemyRate * (this.feverActive ? 0.6 : 1);
    while (this.enemySpawnAcc >= 1) {
      this.enemySpawnAcc -= 1;
      const elite = this.stage.eliteRate > 0 && this.rnd() < this.stage.eliteRate;
      this.spawnEnemy((this.rnd() - 0.5) * 17, -13.5, elite ? 8 : 1);
      if (this.stage.boss && !this.bossSpawned && this.enemyGauge < this.enemyGaugeMax * 0.55) {
        this.bossSpawned = true;
        for (let k = 0; k < 5; k++) this.spawnEnemy((this.rnd() - 0.5) * 8, -13, 30);
        this.events.push({ kind: "breach", x: 0, z: -12, amount: 0 });
      }
    }

    // moving gates
    for (const g of this.gates) {
      const def = this.stage.gates.find((d) => d.id === g.id);
      if (def?.moving && !g.destroyed && g.open) {
        g.phase += dt * (def.speed ?? 1);
        g.x = g.baseX + Math.sin(g.phase) * (def.range ?? 2);
      }
    }
    this.armyCap = Math.min(4000, 400 + Math.floor(this.time * 20) + this.kills);

    this.stepUnits(dt);
    this.resolveCombat();
    this.checkSnowAndGates(dt);
    this.checkBreach();
    this.checkWinLose();
  }

  private stepUnits(dt: number): void {
    const speedBase = 3.2;
    for (let i = 0; i < this.nAlly; i++) {
      // steer toward nearest locked-gate tunnel or forward; simple: go -z, drift to open gate lane if close
      let tx = this.ax[i];
      let nearest: GateRuntime | null = null; let nd = 1e9;
      for (const g of this.gates) {
        if (g.destroyed) continue;
        const d = (g.x - this.ax[i]) ** 2 + (g.z - this.az[i]) ** 2;
        if (d < nd) { nd = d; nearest = g; }
      }
      if (nearest) tx = this.ax[i] + (nearest.x - this.ax[i]) * 0.25;
      const dig = this.snow.some((s) => s.alive && Math.abs(s.x - this.ax[i]) < 0.7 && Math.abs(s.z - this.az[i]) < 0.7);
      const spd = speedBase * (this.ap[i] >= 12 ? 1.6 : 1) * (this.feverActive ? 1.3 : 1);
      this.avx[i] += (clampX(tx) - this.ax[i]) * dt * 2 - this.avx[i] * dt * 3;
      this.avz[i] += (-spd - this.avz[i]) * dt * 2;
      if (dig) { this.avz[i] *= 0.2; this.avx[i] *= 0.2; }
      this.ax[i] = clampX(this.ax[i] + this.avx[i] * dt);
      this.az[i] = clampZ(this.az[i] + this.avz[i] * dt);
    }
    for (let i = 0; i < this.nEnemy; i++) {
      const spd = 0.62 * (this.ep[i] >= 8 ? 0.7 : 1) * (this.feverActive ? 0.65 : 1);
      this.evx[i] += ((this.rnd() - 0.5) * 0.6 - this.evx[i]) * dt * 2;
      this.evz[i] += (spd - this.evz[i]) * dt * 2;
      this.ex[i] = clampX(this.ex[i] + this.evx[i] * dt);
      this.ez[i] = clampZ(this.ez[i] + this.evz[i] * dt);
      // C: snow-tunnel collision — enemies must never sit on / inside snow blocks
      for (const b of this.snow) {
        if (!b.alive) continue;
        if (Math.abs(this.ex[i] - b.x) < 0.6 && Math.abs(this.ez[i] - b.z) < 0.6) {
          this.ez[i] = b.z - 0.7; // bounce back north of the sealed tunnel
          this.evz[i] = -Math.abs(this.evz[i]);
          this.ex[i] += (this.rnd() - 0.5) * 0.3;
        }
      }
      // C: also keep enemies out of the tunnel lanes south of the plaza while gates are sealed
      if (this.ez[i] > -2) {
        let inClosedLane = false;
        for (const g of this.gates) {
          if (!g.open && Math.abs(this.ex[i] - g.baseX) < 2.2 && this.ez[i] > g.z) { inClosedLane = true; break; }
        }
        if (inClosedLane) { this.ez[i] = -2.2; this.evz[i] = Math.min(this.evz[i], 0); }
      }
    }
    // remove units that leave the top (allies) 
    for (let i = this.nAlly - 1; i >= 0; i--) {
      if (this.az[i] < -FIELD_HALF_Z - 1) this.removeAlly(i);
    }
  }

  removeAlly(i: number): void {
    this.nAlly--;
    if (i !== this.nAlly) {
      this.ax[i] = this.ax[this.nAlly]; this.az[i] = this.az[this.nAlly]; this.ap[i] = this.ap[this.nAlly];
      this.avx[i] = this.avx[this.nAlly]; this.avz[i] = this.avz[this.nAlly];
    }
  }
  removeEnemy(i: number): void {
    this.nEnemy--;
    if (i !== this.nEnemy) {
      this.ex[i] = this.ex[this.nEnemy]; this.ez[i] = this.ez[this.nEnemy]; this.ep[i] = this.ep[this.nEnemy];
      this.evx[i] = this.evx[this.nEnemy]; this.evz[i] = this.evz[this.nEnemy];
    }
  }

  private resolveCombat(): void {
    // spatial hash grid (cell 1.0) for O(n) 1v1 contact
    const CELL = 1.0;
    const W = Math.ceil((FIELD_HALF_X * 2 + 2) / CELL);
    const H = Math.ceil((FIELD_HALF_Z * 2 + 8) / CELL);
    const heads = new Int32Array(W * H).fill(-1);
    const next = new Int32Array(Math.max(1, this.nEnemy));
    for (let j = 0; j < this.nEnemy; j++) {
      const cx = Math.max(0, Math.min(W - 1, Math.floor((this.ex[j] + FIELD_HALF_X + 1) / CELL)));
      const cz = Math.max(0, Math.min(H - 1, Math.floor((this.ez[j] + FIELD_HALF_Z + 4) / CELL)));
      const id = cz * W + cx;
      next[j] = heads[id];
      heads[id] = j;
    }
    const deadEnemy = new Uint8Array(Math.max(1, this.nEnemy));
    for (let i = this.nAlly - 1; i >= 0; i--) {
      const cx = Math.max(0, Math.min(W - 1, Math.floor((this.ax[i] + FIELD_HALF_X + 1) / CELL)));
      const cz = Math.max(0, Math.min(H - 1, Math.floor((this.az[i] + FIELD_HALF_Z + 4) / CELL)));
      let bestJ = -1; let bd = 0.36;
      for (let oz = -1; oz <= 1 && bestJ < 0; oz++) {
        for (let ox = -1; ox <= 1 && bestJ < 0; ox++) {
          const nx = cx + ox; const nz = cz + oz;
          if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
          let j = heads[nz * W + nx];
          while (j >= 0) {
            if (!deadEnemy[j]) {
              const dx = this.ex[j] - this.ax[i]; const dz = this.ez[j] - this.az[i];
              const d = dx * dx + dz * dz;
              if (d < bd) { bd = d; bestJ = j; break; }
            }
            j = next[j];
          }
        }
      }
      if (bestJ < 0) continue;
      const j = bestJ;
      const allyDmg = this.ap[i];
      const enemyDmg = this.ep[j];
      this.ep[j] -= allyDmg;
      this.ap[i] -= enemyDmg;
      if (this.ep[j] <= 0 && !deadEnemy[j]) {
        deadEnemy[j] = 1;
        this.enemyGauge = Math.max(0, this.enemyGauge - 1);
        this.kills++;
        this.addFever(0.9);
      }
      if (this.ap[i] <= 0) this.removeAlly(i);
      else this.az[i] -= 0.12;
    }
    for (let j = this.nEnemy - 1; j >= 0; j--) {
      if (deadEnemy[j] || this.ep[j] <= 0) this.removeEnemy(j);
    }
  }

  private checkSnowAndGates(dt: number): void {
    // allies dig snow
    for (const s of this.snow) {
      if (!s.alive) continue;
      let digDps = 0;
      for (let i = 0; i < this.nAlly; i++) {
        if (Math.abs(this.ax[i] - s.x) < 0.75 && Math.abs(this.az[i] - s.z) < 0.75) {
          digDps += this.ap[i] >= 12 ? 26 : 5;
        }
      }
      if (digDps > 0) {
        s.hp -= digDps * dt;
        if (s.hp <= 0) {
          s.alive = false;
          this.events.push({ kind: "gate_through", x: s.x, z: s.z, amount: 1 });
          // tunnel cleared? dead snow in a column fully gone -> open the gate behind it
          for (const g of this.gates) {
            if (g.open || g.destroyed) continue;
            const blockers = this.snow.filter((b) => b.alive && Math.abs(b.x - g.baseX) < 1.6 && b.z > g.z);
            const frontBlockers = this.snow.filter((b) => b.alive && b.z > g.z && b.z < CANNON_Z);
            if (blockers.length === 0) {
              g.open = true;
              this.events.push({ kind: "gate_open", gateId: g.id, x: g.x, z: g.z, amount: g.mult });
              this.addFever(g.mult >= 300 ? 60 : g.mult >= 60 ? 35 : 12);
              if (frontBlockers.length === 0) { /* fully open */ }
            }
          }
        }
      }
    }
    // gate passage (only when open) + gate HP under enemy pressure
    for (const g of this.gates) {
      if (g.destroyed) continue;
      // enemy pressure on gate
      let enemiesNear = 0;
      for (let j = 0; j < this.nEnemy; j++) {
        if (Math.abs(this.ex[j] - g.x) < 1.4 && Math.abs(this.ez[j] - g.z) < 1.4) enemiesNear++;
      }
      if (enemiesNear > 0 && g.open) {
        g.hp -= enemiesNear * dt * 3;
        if (g.hp <= 0) {
          g.destroyed = true;
          this.events.push({ kind: "gate_destroyed", gateId: g.id, x: g.x, z: g.z });
        }
      } else if (g.open) {
        g.hp = Math.min(g.maxHp, g.hp + dt * 2);
      }
      if (!g.open || g.destroyed) continue;
      // allies pass through: swap position past gate and multiply (idempotent per unit via everThrough+mult cooldown)
      for (let i = 0; i < this.nAlly; i++) {
        if (this.az[i] > g.z && this.az[i] < g.z + 0.9 && Math.abs(this.ax[i] - g.x) < 1.15) {
          // only multiply once per gate per unit: teleport just past gate
          this.az[i] = g.z - 0.4;
          const total = this.ap[i] * g.mult;
          if (total <= 1) continue;
          if (this.ap[i] >= 1 && g.mult > 1) {
            this.ap[i] = total;
            if (total >= ELITE_THRESHOLD && !g.everThrough) { /* elite */ }
            g.everThrough = true;
            this.events.push({ kind: "gate_through", gateId: g.id, x: this.ax[i], z: g.z, amount: g.mult });
            this.addFever(1.2);
            // giants double to a real champion unit
          }
        }
      }
    }
  }

  private checkBreach(): void {
    for (let j = this.nEnemy - 1; j >= 0; j--) {
      if (this.ez[j] > BREACH_Z) {
        this.removeEnemy(j);
        this.breachCount++;
        this.enemyGauge = Math.min(this.enemyGaugeMax, this.enemyGauge + 2);
        this.events.push({ kind: "breach", x: this.ex[j], z: BREACH_Z });
        if (this.breachCount >= 150) this.phase = "lost";
      }
    }
  }

  private checkWinLose(): void {
    if (this.enemyGauge <= 0 && this.phase === "playing") {
      this.phase = "won";
      this.events.push({ kind: "won" });
    }
    if (this.phase === "lost") this.events.push({ kind: "lost" });
  }

  snapshots(): { allies: UnitSnapshot[]; enemies: UnitSnapshot[] } {
    const allies: UnitSnapshot[] = [];
    const enemies: UnitSnapshot[] = [];
    for (let i = 0; i < this.nAlly; i++) allies.push({ x: this.ax[i], z: this.az[i], power: this.ap[i], elite: this.ap[i] >= 6, giant: this.ap[i] >= 12 });
    for (let i = 0; i < this.nEnemy; i++) enemies.push({ x: this.ex[i], z: this.ez[i], power: this.ep[i], elite: this.ep[i] >= 8, giant: this.ep[i] >= 30 });
    return { allies, enemies };
  }

  storageKey(): string { return `gaterush_stage_${this.stage.id}`; }
}

function clampX(x: number): number { return Math.max(-FIELD_HALF_X, Math.min(FIELD_HALF_X, x)); }
function clampZ(z: number): number { return Math.max(-FIELD_HALF_Z - 2, Math.min(FIELD_HALF_Z, z)); }

export function rankFor(seconds: number, kills: number): string {
  const score = kills / Math.max(1, seconds);
  if (score >= 1.6) return "S";
  if (score >= 1.0) return "A";
  return "B";
}
