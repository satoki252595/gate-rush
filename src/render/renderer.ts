// GameRenderer (docs/ARCHITECTURE.md): the whole Three.js presentation for one stage.
// Static picture: environment per stage, gate row, jackpot, walls, cannon + hat, blue crowds by weight tier,
// red horde slabs on the grandstand, aim beam / ghost. Motion + FX: eased fronts (0.25 s pushes, 0.6 s jackpot
// slams), pops that knock holes in the front rank, cosmetic jackpot floods, particles (<= 600), gold trails,
// giant snowman stomp, lane-clear confetti, win / lose sequences, screen overlay (flash, RAGE, SURGE, FEVER).
// Camera: base pose from the GDD 3.2 solver; shake / FOV punch / dolly / stage intro are additive offsets.
import * as THREE from 'three';
import { FOV_DEG, projectSim, solveCamera, ZK, type CameraSolution } from './camera';
import { CameraRig } from './camera-rig';
import { Crowd } from './crowd';
import { Environment } from './env';
import { layoutBanners, layoutHorde, type Hole } from './horde';
import { shared } from './materials';
import { Cannon } from './models/cannon';
import { buildRail, GateRow, JackpotGate } from './models/gate';
import { GiantSnowman } from './models/giant';
import { buildBanner, buildBossBanner, buildSoldier, type SoldierModel } from './models/soldier';
import { SnowWall } from './models/wall';
import { ARENA, groundY, laneCentre, LOOKS, PAL, type StageLook } from './palette';
import { PK, Particles, Trails } from './particles';
import { Followers, FKind } from './flood';
import { Overlay } from './overlay';
import { Aim } from './aim';
import { Ambient } from './stage-dressing';
import { PlateAtlas } from './textures';
import type { RenderView } from '../game/types';
import type { GameEvent } from '../game/events';
import type { StageParams } from '../sim/sim';

export type { RenderView } from '../game/types';

const dz = (simZ: number) => -ZK * simZ;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInQuad = (t: number) => t * t;

function hash1(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** turn a soldier model to face the camera and lean it back so its face looks up at the player */
function leanBack(m: SoldierModel, a: number): SoldierModel {
  const geo = m.geo.clone().rotateY(Math.PI).rotateX(-a);
  const hl = m.hull.clone().rotateY(Math.PI).rotateX(-a);
  return { ...m, geo, hull: hl };
}

/** decorative reserve soldiers on the fort deck (sim x, sim z, bob phase) */
const FORT_RESERVES: [number, number, number][] = [[-6.3, -3.9, 0.3], [-2.95, -4.35, 1.9], [3.0, -4.35, 3.1], [6.3, -3.9, 4.4]];

export interface RendererOpts { maxDpr?: number }

interface Tween { from: number; to: number; t: number; dur: number; on: boolean }

export class GameRenderer {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 1, 200);
  private sol: CameraSolution | null = null;
  private readonly rig = new CameraRig();
  private maxDpr: number;
  private cssW = 375;
  private cssH = 549;
  private readonly atlas = new PlateAtlas();
  private readonly models: Record<'blue' | 'helmet' | 'gold' | 'red', SoldierModel>;
  private readonly crowds: { blue: Crowd; helmet: Crowd; gold: Crowd; redF: Crowd; redB: Crowd; banner: Crowd; boss: Crowd };
  private readonly crew: Crowd;
  private readonly cannon: Cannon;
  private readonly giant = new GiantSnowman();
  private readonly aim: Aim;
  private readonly particles = new Particles(600);
  private readonly trails = new Trails(400);
  private readonly overlay: Overlay;
  private readonly followers = new Followers(760);
  private env: Environment | null = null;
  private ambient: Ambient | null = null;
  private look: StageLook = LOOKS[1];
  private stageId = 1;
  private params: StageParams | null = null;
  private stageRoot = new THREE.Group();
  private gates: GateRow | null = null;
  private jackpots: (JackpotGate | null)[] = [null, null, null, null];
  private walls: SnowWall[][] = [[], [], [], []];
  // presentation state
  private drawnF: number[] = [ARENA.RIM, ARENA.RIM, ARENA.RIM, ARENA.RIM];
  private tw: Tween[] = [0, 1, 2, 3].map(() => ({ from: 0, to: 0, t: 0, dur: 0.25, on: false }));
  private slamUntil = [0, 0, 0, 0];
  private holes: Hole[][] = [[], [], [], []];
  private prevCleared = [false, false, false, false];
  private prevOver: null | 'win' | 'lose' = null;
  private loseT = -1;
  private loseFrom = [0, 0, 0, 0];
  private loseBurst = false;
  private winT = -1;
  private firstDiv = true;
  private dustAcc = [0, 0, 0, 0];
  private regenAcc = 0;
  private breachAcc = 0;
  private lastGateFx = [0, 0, 0, 0];
  private lastPushFx = [0, 0, 0, 0];
  private popBudget = 0;
  private time = 0;
  private now = 0;
  private fpsAcc = 0;
  private fpsN = 0;
  private fps = 60;
  private slow = 0;
  private level = 0;
  private hordeInfo = { drawn: 0, logical: 0 };
  private lastView: RenderView | null = null;
  private readonly v3 = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, opts: RendererOpts = {}) {
    THREE.ColorManagement.enabled = false;
    this.maxDpr = opts.maxDpr ?? 2;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace;

    this.models = { blue: buildSoldier('blue'), helmet: buildSoldier('helmet'), gold: buildSoldier('gold'), red: buildSoldier('red') };
    const blueBob = { freq: 14, amp: 0.06, tilt: (4 * Math.PI) / 180 };
    const redBob = { freq: 3 * Math.PI, amp: 0.05, tilt: (4 * Math.PI) / 180 };
    this.crowds = {
      redF: new Crowd(this.models.red, 700, { outlineColor: PAL.redOutline, outlineWidth: 0.05, bob: redBob, shadow: { alpha: 0.22 }, tint: '#5CFF7A' }),
      redB: new Crowd(this.models.red, 1400, { outlineColor: PAL.redOutline, outlineWidth: 0.05, bob: redBob, shadow: false, tint: '#5CFF7A' }),
      blue: new Crowd(this.models.blue, 2600, { outlineColor: PAL.navy, bob: blueBob, shadow: { alpha: 0.35 } }),
      helmet: new Crowd(this.models.helmet, 1200, { outlineColor: PAL.navy, bob: blueBob, shadow: { alpha: 0.35 } }),
      gold: new Crowd(this.models.gold, 300, { outlineColor: '#5A3A00', bob: blueBob, shadow: { alpha: 0.35 } }),
      banner: new Crowd(buildBanner(), 24, { outlineColor: PAL.redOutline, outlineWidth: 0.04, bob: { freq: 3 * Math.PI, amp: 0.03, tilt: 0.04 }, shadow: false }),
      boss: new Crowd(buildBossBanner(), 4, { outlineColor: '#120404', outlineWidth: 0.05, bob: { freq: 3 * Math.PI, amp: 0.02, tilt: 0.03 }, shadow: false }),
    };
    for (const c of Object.values(this.crowds)) this.scene.add(c.group);
    this.crew = new Crowd(leanBack(buildSoldier('blue'), 0.38), 8, { outlineColor: PAL.navy, bob: { freq: 8, amp: 0.1, tilt: 0.12 }, shadow: { alpha: 0.35 } });
    this.scene.add(this.crew.group);
    this.cannon = new Cannon(shared.uTime);
    this.scene.add(this.cannon.group);
    this.aim = new Aim(shared.uTime);
    this.scene.add(this.aim.group);
    this.scene.add(this.giant.group);
    this.giant.onLand = (x, z) => this.stompFx(x, z);
    this.scene.add(this.particles.mesh, this.trails.mesh);
    this.overlay = new Overlay(shared.uTime);
    this.scene.add(this.overlay.mesh);
    this.scene.add(this.stageRoot);
  }

  // ------------------------------------------------------------------------------------------------
  resize(cssW: number, cssH: number, safeTop: number): void {
    this.cssW = cssW;
    this.cssH = cssH;
    this.sol = solveCamera(cssW, cssH, safeTop);
    this.rig.setBase(this.sol);
    this.applyDpr();
    this.camera.aspect = cssW / cssH;
    this.rig.apply(this.camera, 0, 0);
  }

  private applyDpr() {
    const cap = this.level >= 3 ? Math.min(1.5, this.maxDpr) : this.maxDpr;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
    this.gl.setSize(this.cssW, this.cssH, false);
  }

  setStage(stageId: number, params: StageParams, hat: number): void {
    const id = (Math.min(5, Math.max(1, Math.round(stageId))) as 1 | 2 | 3 | 4 | 5);
    this.stageId = id;
    this.params = params;
    this.look = LOOKS[id];
    this.scene.remove(this.stageRoot);
    this.stageRoot = new THREE.Group();
    this.scene.add(this.stageRoot);
    this.env = new Environment(this.look, shared.uTime);
    this.stageRoot.add(this.env.group);
    this.scene.background = this.env.sky;
    shared.uFogColor.value.set(this.look.fog);
    shared.uDirColor.value.set(this.look.dir);
    shared.uFogMax.value = this.look.fogMax;
    this.ambient = new Ambient(id);
    const moving = params.gateType === 'moving';
    this.gates = new GateRow(this.atlas, shared.uTime, {
      hw: moving ? (params.moving?.hw ?? 0.7) : 1.3,
      split: params.gateType === 'split' ? (params.split ?? null) : null,
      frame: this.look.gateFrame,
      fixedPlates: moving,
    });
    this.stageRoot.add(this.gates.group);
    if (moving && params.moving) {
      this.stageRoot.add(buildRail(params.moving.amp, params.moving.hw, [0, 1, 2, 3].map(laneCentre), dz(ARENA.GATE_Z)));
    }
    this.jackpots = [null, null, null, null];
    if (params.jp) {
      const j = new JackpotGate(this.atlas, shared.uTime, params.jp.M, params.jp.ch);
      j.group.position.set(laneCentre(params.jp.lane), 0, dz(params.jp.z));
      this.jackpots[params.jp.lane] = j;
      this.stageRoot.add(j.group);
    }
    this.walls = params.walls.map((ws, li) =>
      ws.map((w, k) => {
        const s = new SnowWall(shared.uTime, this.look.wall, li * 10 + k + 1);
        s.group.position.set(laneCentre(li), 0, dz(w.z));
        this.stageRoot.add(s.group);
        return s;
      }),
    );
    // S5 red is slightly hotter (13.2)
    for (const c of [this.crowds.redF, this.crowds.redB]) (c.mat.uniforms.uMatTint.value as THREE.Vector4).set(1, 0.23, 0.17, id === 5 ? 0.18 : 0);
    this.cannon.setHat(hat);
    this.cannon.topple(0);
    // reset presentation state
    this.drawnF = [ARENA.RIM, ARENA.RIM, ARENA.RIM, ARENA.RIM];
    for (const t of this.tw) t.on = false;
    this.slamUntil = [0, 0, 0, 0];
    this.holes = [[], [], [], []];
    this.prevCleared = [false, false, false, false];
    this.prevOver = null;
    this.loseT = -1;
    this.winT = -1;
    this.firstDiv = true;
    this.followers.clear();
    this.particles.clear();
    this.overlay.wash = 0;
  }

  // ------------------------------------------------------------------------------------------------
  render(v: RenderView, dtReal: number): void {
    if (!this.sol || !this.env || !this.params) return;
    this.lastView = v;
    const ts = v.timeScale ?? 1;
    const dt = Math.min(0.1, dtReal) * ts;
    if (dtReal > 0) {
      this.time += dt;
      this.now += dtReal;
      this.fpsAcc += dtReal; this.fpsN++;
      if (this.fpsAcc > 0.5) { this.fps = this.fpsN / this.fpsAcc; this.fpsAcc = 0; this.fpsN = 0; }
      this.valve(dtReal);
    } else {
      this.time = v.t;
    }
    shared.uTime.value = this.time;
    const L = v.lanes;
    const playing = v.playing !== false;

    // ---- end states (state-driven so a missed event never breaks them)
    if (v.over !== this.prevOver) {
      if (v.over === 'lose') { this.loseT = 0; this.loseFrom = this.drawnF.slice(); this.loseBurst = false; }
      if (v.over === 'win') { this.winT = 0; this.cannon.hop(); this.confettiRain(); }
      if (v.over === null) { this.loseT = -1; this.winT = -1; this.cannon.topple(0); this.overlay.wash = 0; }
      this.prevOver = v.over;
    }
    if (this.loseT >= 0) this.loseT += dtReal;

    // ---- fronts: eased pushes, direct marches, lose flood
    for (let i = 0; i < 4; i++) {
      const target = L[i].f;
      const tw = this.tw[i];
      if (this.loseT >= 0 && !L[i].cleared) {
        this.drawnF[i] = this.loseFrom[i] + (-9 - this.loseFrom[i]) * easeInQuad(Math.min(1, this.loseT / 1.2));
        continue;
      }
      if (dtReal === 0) { this.drawnF[i] = target; tw.on = false; continue; }
      if (target > this.drawnF[i] + 0.005) {
        if (!tw.on || Math.abs(tw.to - target) > 0.001) {
          Object.assign(tw, { from: this.drawnF[i], to: target, t: 0, dur: this.now < this.slamUntil[i] ? 0.6 : 0.25, on: true });
        }
      } else if (target < this.drawnF[i]) { this.drawnF[i] = target; tw.on = false; }
      if (tw.on) {
        tw.t += dt;
        const u = Math.min(1, tw.t / tw.dur);
        this.drawnF[i] = tw.from + (tw.to - tw.from) * easeOutCubic(u);
        if (u >= 1) tw.on = false;
      }
    }

    // ---- lane cleared transitions: confetti
    for (let i = 0; i < 4; i++) {
      if (L[i].cleared && !this.prevCleared[i]) this.laneClearFx(i);
      this.prevCleared[i] = L[i].cleared;
    }

    const active = v.activeLane;
    const aiming = playing && !v.over && (v.touch || v.firing) && active >= 0 && !L[active]?.cleared;
    this.env.update(dt, {
      active: aiming ? active : -1,
      fronts: this.drawnF,
      tiers: L.map((l) => l.tier),
      cleared: L.map((l) => l.cleared),
      surge: v.surge ? 1 : 0,
      regen: L.map((l) => (l.regen && !l.cleared ? 1 : 0)),
      t: this.time,
    });

    // ---- gates (lv.N already includes the FEVER boost)
    if (this.gates) {
      const gd = [];
      for (let i = 0; i < 4; i++) {
        const l = L[i];
        const fed = aiming && i === active;
        this.gates.setLabel(i, '×' + l.N, fed || v.fever ? 'hot' : 'plain');
        gd.push({ x: l.gateX, cx: laneCentre(i), z: dz(ARENA.GATE_Z), hot: v.fever, fed, dim: l.cleared || this.drawnF[i] <= ARENA.GATE_Z });
      }
      this.gates.update(dt, gd);
    }
    for (let i = 0; i < 4; i++) {
      const l = L[i];
      const j = this.jackpots[i];
      if (j && l.jp) j.update(dt, { x: laneCentre(i), M: l.jp.M, ch: l.jp.ch, open: l.jp.open, overrun: !l.cleared && l.jp.ch > 0 && l.jp.z >= l.f, cleared: l.cleared });
      const ws = this.walls[i] ?? [];
      ws.forEach((w, k) => {
        const s = l.walls[k];
        if (!s) return;
        w.setHP(l.cleared ? 0 : s.hp, s.hp0);
        w.update(dt, this.time, { overrun: !s.live && s.hp > 0 && !l.cleared });
      });
    }

    // ---- cannon + aim + giant marker
    this.cannon.update(dt, { x: v.cannonX, firing: v.firing && playing, face: v.face, meter: v.meter, meterCap: v.meterCap, ready: v.ready, fever: v.fever, feverT: v.feverT });
    if (this.loseT >= 0) this.cannon.topple(easeOutCubic(Math.min(1, Math.max(0, (this.loseT - 0.5) / 0.6))));
    const aL = L[active];
    let ghostX: number | null = null;
    if (this.params.gateType === 'moving' && this.params.moving && aL) {
      const g = this.params.moving;
      const lead = 0.236 + 0.06;
      ghostX = laneCentre(active) + g.amp * Math.sin((2 * Math.PI * (v.t + lead + g.phases[active])) / g.periods[active]);
    }
    this.aim.update({
      on: aiming, cannonX: v.cannonX, gateX: aL ? aL.gateX : v.cannonX, gateHW: aL ? aL.gateHW : 1.3, split: aL ? aL.split : 0,
      laneCentre: laneCentre(Math.max(0, active)), ghostX, gateLive: !!aL && this.drawnF[active] > ARENA.GATE_Z,
    });
    const markerOn = v.fever && v.feverT < 1.5 && active >= 0 && !L[active]?.cleared;
    this.giant.showMarker(markerOn, laneCentre(Math.max(0, active)), dz(Math.min(this.drawnF[Math.max(0, active)], ARENA.RIM) + 0.7), this.time, 1 - v.feverT / 1.5);
    this.giant.update(dt);

    // ---- bodies, followers, trails, crew
    this.followers.update(dt, this.drawnF, L.map((l) => l.cleared), (lane, x, z, vanish) => this.followerPop(lane, x, z, vanish));
    this.fillBlue(v);

    // ---- red horde + banners
    const q = this.look.hordeQ * (this.level >= 2 ? 2 : 1);
    for (const hs of this.holes) for (let k = hs.length - 1; k >= 0; k--) { hs[k].t -= dt; if (hs[k].t <= 0) hs.splice(k, 1); }
    const regen = L.map((l) => (l.regen ? 0.5 + 0.5 * Math.sin(this.time * 6) : 0));
    this.hordeInfo = layoutHorde(this.crowds.redF, this.crowds.redB, L, this.drawnF, {
      q, zMax: this.loseT >= 0 ? 40 : ARENA.BACKDROP_Z + 0.4, holes: this.holes, regen, flood: this.loseT >= 0,
    });
    layoutBanners(this.crowds.banner, this.crowds.boss, L, this.drawnF, q, ARENA.BACKDROP_Z + 0.2, this.params.boss ?? []);
    const surgeK = v.surge ? 0.18 + 0.1 * Math.sin(this.time * 9) : 0;
    for (const c of [this.crowds.redF, this.crowds.redB]) {
      const t = c.mat.uniforms.uMatTint.value as THREE.Vector4;
      if (v.surge) t.set(1, 0.5, 0.12, surgeK);
      else t.set(1, 0.23, 0.17, this.stageId === 5 ? 0.18 : 0);
    }

    // ---- ambient + state-driven particles
    if (dt > 0) this.stateParticles(v, dt, playing);
    this.particles.update(dt);

    // ---- lose sequence: fort topples, red wash; overlay states
    if (this.loseT >= 0) {
      const k = Math.min(1, Math.max(0, (this.loseT - 0.35) / 0.85));
      this.env.fortPivot.rotation.x = easeInQuad(k) * 1.2;
      this.env.fortPivot.position.y = -k * 0.4;
      this.crew.group.visible = this.loseT < 0.45;
      if (!this.loseBurst && this.loseT > 0.55) { this.loseBurst = true; this.fortBurst(); }
      this.overlay.wash = 0.55 * Math.min(1, this.loseT / 1.2);
    } else {
      this.env.fortPivot.rotation.x = 0;
      this.env.fortPivot.position.y = 0;
      this.crew.group.visible = true;
    }
    this.overlay.rage = v.rage > 0 ? Math.min(0.62, 0.2 + (v.rage - 1.8) * 0.16) : 0;
    this.overlay.surge = v.surge ? 0.32 : 0;
    this.overlay.speed = v.fever ? 1 : 0;
    this.overlay.update(dtReal, this.cssW / this.cssH);

    // ---- camera (rumble while any lane is breached) + draw
    this.rig.rumble = L.some((l) => l.breached && !l.cleared) && this.loseT < 0 ? 0.06 : 0;
    this.rig.apply(this.camera, dtReal, dt);
    this.gl.render(this.scene, this.camera);
  }

  // ------------------------------------------------------------------------------------------------
  private fillBlue(v: RenderView) {
    const b = v.bodies;
    const { blue, helmet, gold } = this.crowds;
    const tr = this.trails;
    tr.begin();
    let nb = 0, nh = 0, ng = 0;
    const jpz = this.params?.jp?.z ?? 99;
    for (let i = 0; i < b.n; i++) {
      const w = b.w[i];
      const id = b.id[i];
      const z = b.z[i];
      // leave the barrel: hop from the muzzle height and grow 0 -> 1 over ~80 ms (0.88 u)
      const u = Math.min(1, Math.max(0, (z - ARENA.MUZZLE_Z) / 1.3));
      const y = 1.9 * (1 - u) * (1 - u) + 0.5 * Math.sin(Math.PI * u) * (1 - u);
      const grow = Math.min(1, 0.2 + ((z - ARENA.MUZZLE_Z) / 0.88) * 0.8);
      const scale = (w >= 200 ? 2.3 : w >= 50 ? 1.8 : w >= 10 ? 1.4 : w >= 2 ? 1.15 : 1.0) * Math.max(0.2, grow) * 0.94;
      // squash on landing at gate / jackpot exits: y 0.8 for ~70 ms, easeOutBack recovery
      const ex = z >= ARENA.GATE_Z && z < ARENA.GATE_Z + 0.77 ? (z - ARENA.GATE_Z) / 0.77 : z >= jpz && z < jpz + 0.77 ? (z - jpz) / 0.77 : -1;
      const squash = ex >= 0 ? 0.8 + 0.2 * (1 + 2.70158 * Math.pow(ex - 1, 3) + 1.70158 * Math.pow(ex - 1, 2)) : 1;
      // render-only stagger after the gate so 6-wide fans read as a crowd, not a grid
      const st = Math.min(1, Math.max(0, (z - ARENA.GATE_Z - 0.1) / 0.8));
      const zs = z + (hash1(id * 3 + 1) - 0.5) * 0.6 * st;
      const x = b.x[i] + (hash1(id * 7 + 2) - 0.5) * 0.16 * st;
      const phase = id * 2.399;
      const yaw = (hash1(id) - 0.5) * 0.5;
      const fevOn = b.fev[i] === 1 && v.fever;
      const tint = b.fev[i] ? 1 : 0;
      if (w >= 50) { if (ng < gold.capacity) gold.set(ng++, x, y, dz(zs), scale, phase, yaw, 0.15, squash); }
      else if (w >= 5) { if (nh < helmet.capacity) helmet.set(nh++, x, y, dz(zs), scale, phase, yaw, tint, squash); }
      else if (nb < blue.capacity) blue.set(nb++, x, y, dz(zs), scale, phase, yaw, tint, squash);
      if ((w >= 50 || fevOn) && u >= 1) tr.add(x, 0.18, dz(zs), w >= 50 ? 1.9 : 1.2, w >= 50 ? 0.7 : 0.42);
    }
    // cosmetic flood followers
    const F = this.followers;
    for (let i = 0; i < F.n; i++) {
      if (F.delay[i] > 0) continue;
      const id = F.id[i] + 100000;
      const x = F.x[i], z = F.z[i];
      const zl = jpz;
      const ex = z < zl + 0.77 ? (z - zl) / 0.77 : -1;
      const squash = ex >= 0 ? 0.8 + 0.2 * Math.min(1, ex * 1.4) : 1;
      if (F.kind[i] === FKind.Helmet) { if (nh < helmet.capacity) helmet.set(nh++, x, 0, dz(z), 1.0, id * 2.399, (hash1(id) - 0.5) * 0.5, 0, squash); }
      else if (nb < blue.capacity) blue.set(nb++, x, 0, dz(z), 0.82, id * 2.399, (hash1(id) - 0.5) * 0.5, 0, squash);
    }
    blue.commit(nb);
    helmet.commit(nh);
    gold.commit(ng);
    tr.end();
    let nc = 0;
    for (const [rx, rz, ph] of FORT_RESERVES) this.crew.set(nc++, rx, 0, dz(rz), 0.88, ph, (hash1(nc) - 0.5) * 0.5, 0);
    this.crew.commit(nc);
  }

  // ------------------------------------------------------------------------------------------------
  // particles driven by continuous state
  private stateParticles(v: RenderView, dt: number, playing: boolean) {
    const P = this.particles;
    this.ambient?.emit(P, dt);
    this.popBudget = Math.min(30, this.popBudget + dt * 40);
    const L = v.lanes;
    for (let i = 0; i < 4; i++) {
      const l = L[i];
      if (l.cleared || l.m <= 0) continue;
      const f = this.drawnF[i];
      // red march dust: a puff every 2nd step (3 Hz steps; doubled in the sprint zone)
      if (playing && !v.over) {
        this.dustAcc[i] += dt * (f <= ARENA.SPRINT ? 3 : 1.5);
        if (this.dustAcc[i] >= 1) {
          this.dustAcc[i] -= 1;
          for (let k = 0; k < 3; k++) {
            const x = laneCentre(i) + (Math.random() - 0.5) * 2.6;
            P.spawn({ x, y: 0.12, z: dz(f + 0.25), vx: (Math.random() - 0.5) * 0.4, vy: 0.35, vz: 0.5, drag: 2, life: 0.7, size: 0.38, grow: 1.8, color: this.stageId === 5 ? '#C9A69A' : '#EAE2DA', alpha: 0.75, kind: PK.Puff });
          }
        }
      }
      // boss regeneration: green '+' rising from the slab
      if (l.regen) {
        this.regenAcc += dt * 3;
        while (this.regenAcc >= 1) {
          this.regenAcc -= 1;
          P.spawn({ x: laneCentre(i) + (Math.random() - 0.5) * 2.4, y: groundY(f + 1) + 1.0, z: dz(f + 0.8 + Math.random() * 2), vy: 1.1, life: 1.0, size: 0.34, color: '#5CFF7A', kind: PK.Plus, fadeIn: 0.15 });
        }
      }
    }
    // breach: snow chips flying off the fort in the breached lanes
    if (L.some((l) => l.breached && !l.cleared) && this.loseT < 0) {
      this.breachAcc += dt * 8;
      while (this.breachAcc >= 1) {
        this.breachAcc -= 1;
        const lanes = L.map((l, i) => (l.breached && !l.cleared ? i : -1)).filter((i) => i >= 0);
        const i = lanes[Math.floor(Math.random() * lanes.length)];
        P.spawn({ x: laneCentre(i) + (Math.random() - 0.5) * 2.4, y: 0.8, z: dz(ARENA.FORT_Z) + 0.3, vx: (Math.random() - 0.5) * 2, vy: 2.5 + Math.random() * 1.5, vz: 1.5, g: 9, life: 0.9, size: 0.22, color: PAL.snow, kind: PK.Chunk, spin: 6 });
      }
    }
  }

  private followerPop(lane: number, x: number, z: number, vanish: boolean) {
    if (this.popBudget < 1) return;
    this.popBudget -= 1;
    this.particles.spawn({ x, y: groundY(z) + 0.6, z: dz(z), vy: 0.8, life: 0.35, size: 0.55, grow: 1.6, color: '#FFFFFF', alpha: vanish ? 0.6 : 0.95, kind: PK.Puff });
    if (!vanish && Math.random() < 0.35) this.particles.spawn({ x, y: groundY(z) + 0.7, z: dz(z + 0.4), vx: (Math.random() - 0.5) * 3, vy: 3.5, vz: -1.5, g: 10, life: 0.6, size: 0.3, color: PAL.red, kind: PK.Chunk, spin: 9 });
    void lane;
  }

  private laneClearFx(i: number) {
    const z = dz(Math.min(this.drawnF[i], ARENA.RIM) + 1);
    for (let k = 0; k < 70; k++) {
      this.particles.spawn({
        x: laneCentre(i) + (Math.random() - 0.5) * 2.6, y: 0.6 + Math.random() * 0.8, z: z - Math.random() * 1.5,
        vx: (Math.random() - 0.5) * 3, vy: 3 + Math.random() * 3, vz: (Math.random() - 0.5) * 2, g: 5, drag: 0.8, life: 1.6,
        size: 0.22, color: k % 3 ? PAL.red : '#FFFFFF', kind: PK.Confetti, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 14,
      });
    }
    this.particles.burst(8, { x: laneCentre(i), y: 0.5, z, life: 0.6, size: 0.8, grow: 1.8, color: '#FFFFFF', kind: PK.Puff, alpha: 0.9 }, 2, 0.6);
  }

  private confettiRain() {
    const cols = [PAL.blue, '#FFFFFF', PAL.gold, PAL.hot0, '#FF9AAE'];
    for (let k = 0; k < 140; k++) {
      this.particles.spawn({
        x: (Math.random() - 0.5) * 13, y: 4 + Math.random() * 3, z: dz(-1 + Math.random() * 16), vx: (Math.random() - 0.5) * 1.5, vy: -1 - Math.random(),
        g: 0.6, drag: 0.3, life: 3, size: 0.24, color: cols[k % cols.length], kind: PK.Confetti, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 12, sway: 0.8,
      });
    }
  }

  private fortBurst() {
    const zf = dz(ARENA.FORT_Z);
    for (let k = 0; k < 50; k++) {
      this.particles.spawn({ x: (Math.random() - 0.5) * 14, y: 0.6, z: zf + Math.random() * 0.6, vx: (Math.random() - 0.5) * 3, vy: 3 + Math.random() * 3, vz: 1 + Math.random() * 2, g: 9, life: 1.2, size: 0.3 + Math.random() * 0.2, color: k % 4 ? PAL.snow : this.look.brickB, kind: PK.Chunk, spin: 8 });
    }
  }

  private stompFx(x: number, z: number) {
    this.particles.burst(26, { x, y: 0.4, z, g: 6, drag: 1.2, life: 0.9, size: 0.7, grow: 1.7, color: '#FFFFFF', kind: PK.Puff, alpha: 0.9 }, 4.5, 0.6, 1.2);
    this.particles.burst(18, { x, y: 0.6, z, g: 10, life: 1.0, size: 0.28, color: PAL.snow, kind: PK.Chunk, spin: 8 }, 4, 1.5);
    this.particles.burst(14, { x, y: 1.2, z, g: 2, life: 0.8, size: 0.45, color: PAL.gold, kind: PK.Spark }, 3, 1.2);
  }

  // ------------------------------------------------------------------------------------------------
  private valve(dtReal: number) {
    if (this.level >= 3) return;
    this.slow = dtReal > 0.02 ? this.slow + 1 : 0;
    if (this.slow < 30) return;
    this.slow = 0;
    this.level++;
    if (this.level === 1) this.particles.cap = 300;
    if (this.level === 2) { this.followers.cap = Math.floor(this.followers.capacity / 2); this.crowds.redB.showOutline(false); }
    if (this.level === 3) this.applyDpr();
  }

  // ------------------------------------------------------------------------------------------------
  /** CSS px inside the canvas for a SIM-space point, using the CURRENT camera (shake / FOV / dolly / intro). */
  project(x: number, y: number, simZ: number): { x: number; y: number; s: number } {
    if (!this.sol) return { x: 0, y: 0, s: 1 };
    const W = this.cssW, H = this.cssH;
    const p = this.v3.set(x, y, dz(simZ)).project(this.camera);
    const px = ((p.x + 1) / 2) * W, py = ((1 - p.y) / 2) * H;
    const q = this.v3.set(x + 1, y, dz(simZ)).project(this.camera);
    return { x: px, y: py, s: Math.abs(((q.x + 1) / 2) * W - px) };
  }

  /** the un-shaken base framing (GDD 3.2 solver) */
  projectBase(x: number, y: number, simZ: number): { x: number; y: number; s: number } {
    if (!this.sol) return { x: 0, y: 0, s: 1 };
    return projectSim(this.sol, x, y, simZ);
  }

  drawnFront(lane: number): number {
    return this.drawnF[lane];
  }

  readonly fx = {
    shake: (amp: number, dur: number): void => this.rig.shake(amp, dur),
    fovPunch: (deg: number, dur: number): void => this.rig.fovPunch(deg, dur),
    dolly: (frac: number, dur: number): void => this.rig.dolly(frac, dur),
    flash: (color: string, dur: number): void => this.overlay.flash(color, dur),
    intro: (dur = 1.4): void => this.rig.startIntro(dur),
    event: (e: GameEvent): void => this.onEvent(e),
  };

  private onEvent(e: GameEvent): void {
    const P = this.particles;
    switch (e.type) {
      case 'shot': {
        this.cannon.shot();
        const m = this.cannon.muzzle;
        P.spawn({ x: m.x + this.cannon.group.position.x, y: m.y, z: m.z, vy: 0.6, vz: -1, drag: 3, life: 0.3, size: 0.42, grow: 1.6, color: '#FFFFFF', kind: PK.Puff, alpha: 0.9 });
        break;
      }
      case 'gate': {
        this.gates?.punch(e.lane);
        if (this.now - this.lastGateFx[e.lane] < 0.1) break;
        this.lastGateFx[e.lane] = this.now;
        const col = e.fever ? PAL.gold : '#BFE6FF';
        for (let k = 0; k < 6; k++) {
          P.spawn({ x: e.x, y: 0.9, z: dz(ARENA.GATE_Z), vx: (k - 2.5) * 1.1, vy: 1.6 + Math.random(), vz: -2.2 - Math.random() * 1.5, g: 7, life: 0.4, size: 0.24, color: col, kind: PK.Spark });
        }
        break;
      }
      case 'div': {
        this.gates?.flashDiv(e.lane, this.firstDiv);
        this.firstDiv = false;
        P.burst(6, { x: e.x, y: 0.7, z: dz(ARENA.GATE_Z), life: 0.45, size: 0.5, grow: 1.6, color: '#B48AE0', kind: PK.Puff, alpha: 0.9, drag: 2 }, 1.6, 0.4);
        break;
      }
      case 'wallHit': {
        const w = this.walls[e.lane]?.[e.wall];
        w?.hit();
        const z = this.params?.walls[e.lane]?.[e.wall]?.z ?? 7.6;
        if (this.popBudget >= 1) {
          this.popBudget -= 1;
          P.burst(3, { x: laneCentre(e.lane) + (Math.random() - 0.5) * 2, y: 0.7, z: dz(z) + 0.4, g: 9, life: 0.6, size: 0.2, color: PAL.snow, kind: PK.Chunk, spin: 8 }, 2.5, 1);
        }
        break;
      }
      case 'wallCrack': {
        const z = this.params?.walls[e.lane]?.[e.wall]?.z ?? 7.6;
        P.burst(10, { x: laneCentre(e.lane), y: 0.9, z: dz(z) + 0.4, g: 9, life: 0.8, size: 0.24, color: PAL.snow, kind: PK.Chunk, spin: 8 }, 3, 1.2);
        break;
      }
      case 'wallBreak': {
        const z = this.params?.walls[e.lane]?.[e.wall]?.z ?? 7.6;
        const x = laneCentre(e.lane);
        for (let k = 0; k < 40; k++) {
          P.spawn({ x: x + (Math.random() - 0.5) * 2.6, y: 0.4 + Math.random() * 0.8, z: dz(z) + (Math.random() - 0.5) * 0.6, vx: (Math.random() - 0.5) * 5, vy: 3 + Math.random() * 4, vz: (Math.random() - 0.3) * 3, g: 10, life: 1.2, size: 0.22 + Math.random() * 0.22, color: k % 5 ? PAL.snow : '#CFE0F6', kind: PK.Chunk, spin: 10 });
        }
        P.burst(18, { x, y: 1.0, z: dz(z), life: 1.6, size: 0.16, color: '#FFFFFF', kind: PK.Flake, g: 0.4, sway: 0.5, drag: 1.5 }, 3, 1.2);
        P.burst(10, { x, y: 1.0, z: dz(z), life: 0.8, size: 0.4, color: PAL.gold, kind: PK.Spark }, 3, 1);
        break;
      }
      case 'jackpotOpen':
      case 'jackpotUse': {
        const j = this.jackpots[e.lane];
        j?.hit();
        this.slamUntil[e.lane] = this.now + 1.4;
        const z = this.params?.jp?.z ?? 9;
        P.burst(e.type === 'jackpotOpen' ? 30 : 8, { x: laneCentre(e.lane), y: 1.8, z: dz(z), g: 3, life: 0.9, size: 0.42, color: PAL.gold, kind: PK.Spark, drag: 1 }, 3.5, 1, 1.2);
        if (e.type === 'jackpotUse') {
          const per = e.M >= 999 ? 600 : e.M >= 99 ? 79 : 0;
          if (per) this.followers.add(e.lane, laneCentre(e.lane), z, per * e.used, e.M >= 999 ? 1.5 : 0.45, e.M >= 999 ? FKind.Blue : FKind.Helmet);
        }
        break;
      }
      case 'soldOut': {
        const z = this.params?.jp?.z ?? 9;
        P.burst(16, { x: laneCentre(e.lane), y: 2.4, z: dz(z), g: 4, life: 1.0, size: 0.24, color: PAL.gold, kind: PK.Confetti, spin: 10 }, 3, 1);
        break;
      }
      case 'redPop': {
        const f = this.drawnF[e.lane];
        const xs = e.xs.length ? e.xs.slice(0, 6) : [laneCentre(e.lane) + (Math.random() - 0.5) * 2.4];
        for (const x of xs) {
          this.holes[e.lane].push({ x, t: 0.28 });
          if (this.holes[e.lane].length > 10) this.holes[e.lane].shift();
          if (this.popBudget < 1) continue;
          this.popBudget -= 1;
          P.spawn({ x, y: 0.7, z: dz(f + 0.3), vy: 0.6, life: 0.3, size: 0.55, grow: 1.7, color: '#FFFFFF', kind: PK.Puff, alpha: 0.95 });
          if (!e.spill && Math.random() < 0.5) P.spawn({ x, y: 0.8, z: dz(f + 0.4), vx: (Math.random() - 0.5) * 3, vy: 3.5, vz: -2, g: 10, life: 0.6, size: 0.28, color: PAL.red, kind: PK.Chunk, spin: 10 });
        }
        break;
      }
      case 'frontPush': {
        if (this.now - this.lastPushFx[e.lane] < 0.18) break;
        this.lastPushFx[e.lane] = this.now;
        for (let k = 0; k < 4; k++) {
          P.spawn({ x: laneCentre(e.lane) + (k - 1.5) * 0.7 + (Math.random() - 0.5) * 0.3, y: 0.15, z: dz(e.to + 0.1), vy: 0.5, vz: -0.8, drag: 2, life: 0.6, size: 0.5, grow: 2, color: '#F2EDE6', kind: PK.Puff, alpha: 0.8 });
        }
        break;
      }
      case 'breachStart': {
        P.burst(12, { x: laneCentre(e.lane), y: 0.8, z: dz(ARENA.FORT_Z) + 0.3, g: 9, life: 0.9, size: 0.26, color: PAL.snow, kind: PK.Chunk, spin: 8 }, 3, 1.4);
        break;
      }
      case 'heartLost':
        this.cannon.hurt();
        break;
      case 'feverReady':
        P.burst(14, { x: this.cannon.group.position.x, y: 0.4, z: 0, life: 0.8, size: 0.36, color: '#7FD0FF', kind: PK.Spark, drag: 1 }, 3, 0.6);
        break;
      case 'feverStart':
        P.burst(24, { x: this.cannon.group.position.x, y: 1.0, z: 0, life: 0.9, size: 0.42, color: PAL.gold, kind: PK.Spark, drag: 1 }, 4, 1, 1.2);
        break;
      case 'stomp': {
        const f = this.drawnF[e.lane];
        this.giant.drop(laneCentre(e.lane), dz(Math.min(f, ARENA.RIM) + 0.6));
        break;
      }
      case 'win':
      case 'lose':
      case 'laneCleared':
      case 'surge':
      case 'rage':
      case 'feverEnd':
      case 'breachEnd':
      case 'laneTier':
      default:
        break;
    }
  }

  stats(): { fps: number; instances: Record<string, number>; quality: number; calls: number; tris: number; hordeLogical: number } {
    const c = this.crowds;
    return {
      fps: this.fps,
      instances: {
        blue: c.blue.count, helmet: c.helmet.count, gold: c.gold.count, red: c.redF.count + c.redB.count,
        follower: this.followers.n, particles: this.particles.live, trails: this.trails.count,
      },
      quality: this.level,
      calls: this.gl.info.render.calls,
      tris: this.gl.info.render.triangles,
      hordeLogical: this.hordeInfo.logical,
    };
  }

  /** per-model triangle counts (perf notes) */
  modelTris(): Record<string, { tris: number; hull: number }> {
    const o: Record<string, { tris: number; hull: number }> = {};
    for (const [k, m] of Object.entries(this.models)) o[k] = { tris: m.tris, hull: m.hullTris };
    return o;
  }

  /** debug: what the aim beam lands in ('gate' | 'good' | 'div' | 'bypass') */
  aimLands(): string { return this.aim.lands; }
}

