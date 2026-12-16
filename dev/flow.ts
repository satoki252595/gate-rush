// Flow harness: the real controller, UI and audio with a flat 2D debug renderer (no Three.js).
// Lets screens, HUD, labels, input and audio be tested while the 3D renderer is being worked on.
import { boot } from '../src/game/controller';
import type { RendererLike, RenderView } from '../src/game/types';
import { solveCamera, projectSim, type CameraSolution } from '../src/render/camera';

class FlatRenderer implements RendererLike {
  private ctx: CanvasRenderingContext2D;
  private sol: CameraSolution = solveCamera(375, 549, 0);
  private fronts = [16.5, 16.5, 16.5, 16.5];
  private shakeT = 0;
  private shakeA = 0;
  constructor(private canvas: HTMLCanvasElement) { this.ctx = canvas.getContext('2d')!; }
  resize(w: number, h: number, safeTop: number) {
    this.sol = solveCamera(w, h, safeTop);
    const d = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = w * d; this.canvas.height = h * d;
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  setStage() { this.fronts = [16.5, 16.5, 16.5, 16.5]; }
  project(x: number, y: number, z: number) {
    const p = projectSim(this.sol, x, y, z);
    if (this.shakeT > 0) { p.x += Math.sin(performance.now() / 17) * this.shakeA * p.s; }
    return p;
  }
  drawnFront(i: number) { return this.fronts[i]; }
  fx = {
    shake: (a: number, d: number) => { this.shakeA = a; this.shakeT = d; },
    fovPunch: () => {}, dolly: () => {}, flash: () => {}, event: () => {},
  };
  stats() { return { fps: 0, instances: {}, quality: 0 }; }
  render(v: RenderView, dt: number) {
    this.shakeT = Math.max(0, this.shakeT - dt);
    const c = this.ctx, W = this.sol.W, H = this.sol.H;
    c.fillStyle = '#dff1ff'; c.fillRect(0, 0, W, H);
    const P = (x: number, z: number, y = 0) => this.project(x, y, z);
    for (let i = 0; i < 4; i++) {
      const L = v.lanes[i];
      this.fronts[i] += (L.f - this.fronts[i]) * Math.min(1, dt * 8);
      const a = P(-6 + 3 * i, -1.8), b = P(-3 + 3 * i, -1.8), c2 = P(-3 + 3 * i, 16.5), d = P(-6 + 3 * i, 16.5);
      c.fillStyle = i === v.activeLane ? '#ffffff' : i % 2 ? '#eef7e8' : '#f6fbff';
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(c2.x, c2.y); c.lineTo(d.x, d.y); c.fill();
      if (!L.cleared) {
        const f0 = P(-6 + 3 * i, this.fronts[i]), f1 = P(-3 + 3 * i, this.fronts[i]), top = P(-3 + 3 * i, 26);
        c.fillStyle = ['#E5352B', '#ff7a6e', '#c4242b'][L.tier]; c.fillRect(f0.x, top.y, f1.x - f0.x, f0.y - top.y);
      }
      const g = P(L.gateX, 3.8);
      c.fillStyle = '#14234B'; c.fillRect(g.x - 26, g.y - 22, 52, 22);
      c.fillStyle = '#fff'; c.font = 'bold 15px sans-serif'; c.textAlign = 'center'; c.fillText('x' + L.N, g.x, g.y - 6);
      for (const w of L.walls) if (w.hp > 0) { const q = P(-4.5 + 3 * i, w.z); c.fillStyle = w.live ? '#ffffff' : '#bbbbbb'; c.fillRect(q.x - 34, q.y - 10, 68, 12); c.strokeStyle = '#88a'; c.strokeRect(q.x - 34, q.y - 10, 68, 12); }
      if (L.jp) { const q = P(-4.5 + 3 * i, L.jp.z); c.fillStyle = L.jp.ch > 0 ? '#FFC93C' : '#999'; c.fillRect(q.x - 30, q.y - 20, 60, 18); c.fillStyle = '#000'; c.fillText('x' + L.jp.M, q.x, q.y - 6); }
    }
    const B = v.bodies;
    for (let k = 0; k < B.n; k++) { const q = P(B.x[k], B.z[k]); c.fillStyle = B.w[k] >= 50 ? '#FFC93C' : B.fev[k] ? '#ffe27a' : '#2F7DFF'; c.fillRect(q.x - 2, q.y - 4, 4, 5); }
    const cn = P(v.cannonX, 0, 0.6);
    c.fillStyle = v.fever ? '#FFC93C' : v.ready ? '#8FC1FF' : '#ffffff'; c.beginPath(); c.arc(cn.x, cn.y, 0.8 * cn.s, 0, 7); c.fill();
    c.strokeStyle = '#14234B'; c.lineWidth = 2; c.stroke();
    c.fillStyle = '#14234B'; c.fillText(v.face, cn.x, cn.y + 4);
  }
}

boot((canvas) => new FlatRenderer(canvas));
