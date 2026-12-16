// Camera rig: the BASE pose comes only from the GDD 3.2 solver (camera.ts); every effect (shake, FOV punch,
// dolly, stage intro, breach rumble) is an additive offset applied per frame and decayed to 0. Nothing here
// ever writes the base pose.
import * as THREE from 'three';
import { cameraPose, FOV_DEG, PITCH_DEG, ZK, type CameraSolution } from './camera';

const T = (deg: number) => Math.tan((deg * Math.PI) / 360);

/** Generalised projection (any pitch) used only to solve the intro pose. Returns y as a fraction of H. */
function projY(pitchDeg: number, D: number, zt: number, aspect: number, x: number, y: number, d: number): { x: number; y: number } {
  const P = (pitchDeg * Math.PI) / 180;
  const h = D * Math.sin(P), dc = zt - D * Math.cos(P);
  const vy = y - h, vd = d - dc;
  const zc = -vy * Math.sin(P) + vd * Math.cos(P);
  const yc = vy * Math.cos(P) + vd * Math.sin(P);
  const t = T(FOV_DEG);
  return { x: (x / (zc * t * aspect) + 1) / 2, y: (1 - yc / (zc * t)) / 2 };
}

export interface Pose { pos: THREE.Vector3; target: THREE.Vector3 }

/**
 * Stage-intro pose: a lower pitch, pulled back, aimed up-field so the massed horde beyond the rim fills the
 * upper half while the cannon (bottom) and the L2 gate stay on screen.
 */
export function solveIntroPose(W: number, H: number): Pose {
  const aspect = W / H;
  const pitch = 46;
  let best: { D: number; zt: number; err: number } | null = null;
  for (let D = 22; D <= 90; D += 0.5) {
    for (let zt = 2; zt <= 16; zt += 0.1) {
      const cannon = projY(pitch, D, zt, aspect, 0, 2.1, 0);
      const mound = projY(pitch, D, zt, aspect, 0, 0, -1.4);
      const rim = projY(pitch, D, zt, aspect, 0, 0, 16.5 * ZK);
      const edge = projY(pitch, D, zt, aspect, -6.6, 0, -1.0);
      if (mound.y > 0.965 || cannon.y > 0.9 || edge.x < 0.0) continue;
      // rim around 52 % of the height, cannon as low as allowed (bigger picture of the army)
      const err = Math.abs(rim.y - 0.52) + Math.max(0, 0.86 - cannon.y) * 0.5;
      if (!best || err < best.err) best = { D, zt, err };
    }
  }
  const b = best ?? { D: 48, zt: 9 };
  const P = (pitch * Math.PI) / 180;
  const target = new THREE.Vector3(0, 0, -b.zt);
  const pos = new THREE.Vector3(0, b.D * Math.sin(P), -b.zt + b.D * Math.cos(P));
  return { pos, target };
}

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

interface Env { amp: number; dur: number; t: number }

export class CameraRig {
  readonly basePos = new THREE.Vector3();
  readonly baseTarget = new THREE.Vector3();
  private intro: Pose = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private shakes: Env[] = [];
  private fov: Env = { amp: 0, dur: 1, t: 1 };
  private dollyE: Env = { amp: 0, dur: 1, t: 1 };
  private introT = 1;
  private introDur = 1.4;
  /** continuous rumble amplitude (breach): 0.06 u at 4 Hz */
  rumble = 0;
  private time = 0;
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpT = new THREE.Vector3();

  setBase(sol: CameraSolution): void {
    const p = cameraPose(sol);
    this.basePos.set(p.position[0], p.position[1], p.position[2]);
    this.baseTarget.set(p.target[0], p.target[1], p.target[2]);
    this.intro = solveIntroPose(sol.W, sol.H);
  }

  shake(amp: number, dur: number): void { this.shakes.push({ amp, dur: Math.max(0.01, dur), t: 0 }); if (this.shakes.length > 6) this.shakes.shift(); }
  fovPunch(deg: number, dur: number): void { if (deg >= this.fovNow()) this.fov = { amp: deg, dur: Math.max(0.05, dur), t: 0 }; }
  dolly(frac: number, dur: number): void { this.dollyE = { amp: frac, dur: Math.max(0.05, dur), t: 0 }; }
  startIntro(dur = 1.4): void { this.introDur = Math.max(0.05, dur); this.introT = 0; }
  get introActive(): boolean { return this.introT < 1; }

  /** attack 20 % then ease back to 0 */
  private env(e: Env): number {
    if (e.t >= e.dur) return 0;
    const u = e.t / e.dur;
    return u < 0.2 ? Math.sin((u / 0.2) * Math.PI * 0.5) : 1 - easeInOutCubic((u - 0.2) / 0.8);
  }
  private fovNow(): number { return this.fov.amp * this.env(this.fov); }

  /** dtReal drives the intro (real time); dtFx (presentation time) drives decays. */
  apply(cam: THREE.PerspectiveCamera, dtReal: number, dtFx: number): void {
    this.time += dtReal;
    for (const s of this.shakes) s.t += dtReal;
    this.shakes = this.shakes.filter((s) => s.t < s.dur);
    this.fov.t += dtReal;
    this.dollyE.t += dtReal;
    if (this.introT < 1) this.introT = Math.min(1, this.introT + dtReal / this.introDur);
    void dtFx;

    const pos = this.tmpP.copy(this.basePos), tgt = this.tmpT.copy(this.baseTarget);
    // intro: blend from the intro pose into the base pose
    if (this.introT < 1) {
      const k = 1 - easeInOutCubic(this.introT);
      pos.lerp(this.intro.pos, k);
      tgt.lerp(this.intro.target, k);
    }
    // dolly: pull back along the view axis
    const dl = this.dollyE.amp * this.env(this.dollyE);
    if (dl) {
      const dir = pos.clone().sub(tgt);
      pos.addScaledVector(dir, dl);
    }
    // shake: translate camera + target together (world-space amplitude at the target plane)
    let sx = 0, sy = 0;
    for (const s of this.shakes) {
      const a = s.amp * (1 - s.t / s.dur);
      const ph = this.time * 47 + s.dur * 13;
      sx += a * Math.sin(ph) * 0.8;
      sy += a * Math.sin(ph * 1.37 + 1.1) * 0.6;
    }
    if (this.rumble > 0) sx += this.rumble * Math.sin(this.time * Math.PI * 2 * 4);
    pos.x += sx; tgt.x += sx;
    pos.y += sy; tgt.y += sy;
    cam.position.copy(pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(tgt);
    cam.fov = FOV_DEG + this.fovNow();
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
  }
}

export { PITCH_DEG };
