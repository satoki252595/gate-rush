// FEVER show (R2 B5): the ~0.8 s moment when FEVER starts. Owns only the presentation state:
//   - a warm gold wash + white-gold flash on the screen overlay (0.8 s, edge-weighted, thin over the lanes, gone by 0.8 s)
//   - the snowman's gold look: golden rings, golden tint, bigger glowing barrel, an entry scale kick (cannon.setGold)
//   - a gold ground shockwave ring and a sparkle burst + rising glints around the snowman
//   - `gold` (0..1): how gold the soldiers are while FEVER lasts (the renderer tints every blue body with it)
// prefers-reduced-motion: no flash, no wash, no kick, no shockwave; the gold look still fades in (0.2 s) so the state
// stays readable. Hard rule: the wash never keeps the lanes hidden past SHOW_S.
import * as THREE from 'three';
import type { Cannon } from './models/cannon';
import type { Overlay } from './overlay';
import { PK, type Particles } from './particles';
import { PAL } from './palette';

export const SHOW_S = 0.8;
const SPARK_S = 0.6;

export class FeverShow {
  private t = -1;
  private reduced = false;
  private k = 0;
  private glint = 0;
  private x = 0;
  private readonly wave: THREE.Mesh;

  constructor(scene: THREE.Object3D, private readonly overlay: Overlay, private readonly cannon: Cannon, private readonly P: Particles) {
    const g = new THREE.RingGeometry(0.92, 1.08, 56, 1);
    g.rotateX(-Math.PI / 2);
    this.wave = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: PAL.goldHi, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.wave.renderOrder = 3;
    this.wave.visible = false;
    scene.add(this.wave);
  }

  /** soldier gold amount 0..1 (eased in / out around FEVER) */
  get gold(): number { return this.k; }
  /** seconds since the show started, -1 when idle */
  get age(): number { return this.t; }

  /** FEVER begins (feverStart event). x = cannon display x. */
  start(x: number, reduced: boolean): void {
    this.t = 0;
    this.x = x;
    this.reduced = reduced;
    this.glint = 0;
    if (!reduced) this.overlay.flash('#FFF3B8', 0.32);
    // sparkle burst: a ring of gold / white sparks thrown outward and up
    const P = this.P;
    const n = reduced ? 10 : 34;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const sp = 2.4 + Math.random() * 2.2;
      P.spawn({
        x, y: 1.1, z: 0, vx: Math.cos(a) * sp, vy: 1.6 + Math.random() * 2.2, vz: Math.sin(a) * sp * 0.7, drag: 1.6, g: 3,
        life: 0.7 + Math.random() * 0.3, size: 0.34 + Math.random() * 0.2, color: i % 3 === 0 ? '#FFFFFF' : i % 3 === 1 ? PAL.gold : PAL.goldHi,
        kind: PK.Spark, rot: Math.random() * 6.28, spin: 2,
      });
    }
  }

  update(dt: number, fever: boolean, cannonX: number): void {
    // gold look follows the FEVER state (fast in, slower out)
    const rate = fever ? (this.reduced || this.t < 0 ? 1 / 0.2 : 1 / 0.12) : -1 / 0.45;
    this.k = Math.max(0, Math.min(1, this.k + rate * dt));
    if (this.t < 0) {
      // FEVER that began without an event (debug jump): keep the look consistent
      this.cannon.setGold(this.k, 0);
      this.overlay.gold = 0;
      return;
    }
    this.t += dt;
    const u = this.t / SHOW_S;
    if (u >= 1) {
      this.t = -1;
      this.overlay.gold = 0;
      this.wave.visible = false;
      this.cannon.setGold(this.k, 0);
      return;
    }
    if (this.reduced) {
      this.overlay.gold = 0;
      this.wave.visible = false;
      this.cannon.setGold(this.k, 0);
      return;
    }
    // wash: starts strong, eases out, zero at SHOW_S
    this.overlay.gold = (1 - u) * (1 - u);
    // entry kick: 0 -> 1 -> 0 over 0.4 s (snowman swells and settles)
    const pk = this.t < 0.4 ? Math.sin((this.t / 0.4) * Math.PI) : 0;
    this.cannon.setGold(this.k, pk);
    // ground shockwave: 1 -> 7 units over 0.6 s, fading
    const w = Math.min(1, this.t / 0.6);
    this.wave.visible = w < 1;
    if (w < 1) {
      const s = 1 + 6 * (1 - Math.pow(1 - w, 3));
      this.wave.position.set(this.x, 0.3, 0);
      this.wave.scale.set(s, 1, s * 0.8);
      (this.wave.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - w) * (1 - w);
    }
    // rising glints around the snowman while the show lasts
    if (this.t < SPARK_S) {
      this.glint += dt * 40;
      while (this.glint >= 1) {
        this.glint -= 1;
        const a = Math.random() * Math.PI * 2, r = 0.5 + Math.random() * 0.9;
        this.P.spawn({
          x: cannonX + Math.cos(a) * r, y: 0.5 + Math.random() * 1.2, z: Math.sin(a) * r * 0.6, vy: 1.4 + Math.random(), drag: 0.8,
          life: 0.5, size: 0.26 + Math.random() * 0.16, color: Math.random() < 0.5 ? '#FFFFFF' : PAL.goldHi, kind: PK.Spark, rot: Math.random() * 6.28,
        });
      }
    }
  }

  /** stage change / retry: drop everything */
  reset(): void {
    this.t = -1;
    this.k = 0;
    this.overlay.gold = 0;
    this.wave.visible = false;
    this.cannon.setGold(0, 0);
  }
}
