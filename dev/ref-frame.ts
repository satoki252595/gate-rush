// GDD 13.3 reference frame harness: a STATIC stage-1 scene built from a hand-made RenderView, with a rough
// HTML mock of the HUD so the composition can be judged. Query params:
//   ?t=0        fronts at the rim, full masses (the "army waiting beyond the rim" proof)
//   ?walls=1    QA: put stage-2/4 style walls on L1 (66 % / 20 %) to check the wall model
//   ?hud=0      hide the HUD mock     ?thumb=1  draw the 70 px thumb circle at 88 %
//   ?fever=1 / ?ready=1  ring states  ?face=cheer|worried|...  cannon face   ?tiers=0,0,0,2
import { GameRenderer } from '../src/render/renderer';
import type { RenderView, RenderLane } from '../src/render/types';
import { STAGES } from '../src/sim/stages.js';
import type { StageParams } from '../src/sim/sim';
import { laneCentre } from '../src/render/palette';
import type { Face as CannonFace } from '../src/game/types';

const q = new URLSearchParams(location.search);
const T0 = q.get('t') === '0';
const params = STAGES[1] as StageParams;

function lanesAt(): RenderLane[] {
  const m0 = params.m0;
  const f = T0 ? [16.5, 16.5, 16.5, 16.5] : [10.6, 12.5, 11.0, 9.7];
  const m = T0 ? [...m0] : [404, 548, 451, 417];
  const tiers = (q.get('tiers')?.split(',').map(Number) ?? (T0 ? [0, 0, 0, 0] : [0, 0, 0, 1])) as (0 | 1 | 2)[];
  return [0, 1, 2, 3].map((i) => ({
    m: m[i], m0: m0[i], f: f[i], cleared: false, tier: tiers[i], breached: false,
    walls: [],
    jp: params.jp && params.jp.lane === i ? { M: params.jp.M, ch: params.jp.ch, ch0: params.jp.ch, z: params.jp.z, live: params.jp.z < f[i], open: true } : null,
    gateX: laneCentre(i), gateHW: 1.3, N: params.N[i], split: 0, regen: false,
  }));
}

function bodies(): RenderView['bodies'] {
  const xs: number[] = [], zs: number[] = [], ws: number[] = [];
  const cx = -1.5;
  if (T0) {
    xs.push(cx + 0.1); zs.push(1.55); ws.push(1);
  } else {
    // stream up L2 through the x6 gate: singles before the gate, 6-wide fans after it (GDD 5.6)
    const sp = 11 / 8; // 8 shots/s at 11 u/s
    for (let z = 1.75; z < 3.8; z += sp) { xs.push(cx + (Math.sin(z * 7) * 0.2)); zs.push(z); ws.push(1); }
    const hw = 1.3;
    for (let k = 0; ; k++) {
      const z = 3.95 + k * sp;
      if (z > 12.35) break;
      for (let i = 0; i < 6; i++) { xs.push(cx - hw + ((i + 0.5) * 2 * hw) / 6); zs.push(z + (i % 2) * 0.05); ws.push(1); }
    }
  }
  const n = xs.length;
  return {
    n,
    id: Uint32Array.from({ length: n }, (_, i) => 100 + i),
    x: Float32Array.from(xs), z: Float32Array.from(zs), w: Uint16Array.from(ws), fev: new Uint8Array(n),
  };
}

function view(): RenderView {
  return {
    t: T0 ? 0.05 : 14,
    stageId: 1,
    cannonX: -1.5,
    firing: true,
    touch: !T0,
    face: (q.get('face') as CannonFace) ?? (T0 ? 'normal' : 'fire'),
    meter: T0 ? 0 : 62, meterCap: 140,
    ready: q.get('ready') === '1', fever: q.get('fever') === '1', feverT: 4.2,
    activeLane: 1,
    bodies: bodies(),
    lanes: lanesAt(),
    surge: false, rage: 0, timeScale: 1, over: null, playing: true,
  };
}

// ---------------------------------------------------------------------------------------------------
const stageEl = document.getElementById('stage') as HTMLDivElement;
const canvas = document.getElementById('game') as HTMLCanvasElement;
const W = Math.min(window.innerWidth, 480);
const H = window.innerHeight;
const r = new GameRenderer(canvas);
r.resize(W, H, 0);
const p = { ...params } as StageParams;
if (q.get('walls') === '1') p.walls = [[{ hp: 150, z: 7.2 }, { hp: 150, z: 8.2 }], [], [], []];
r.setStage(1, p, Number(q.get('hat') ?? 0));
if (T0) r.fx.intro(1.4); // the stage opens on the intro framing (army beyond the rim fills the upper half)
const v = view();
if (q.get('walls') === '1') {
  v.lanes[0].walls = [{ hp: 99, hp0: 150, z: 7.2, live: true }, { hp: 30, hp0: 150, z: 8.2, live: true }];
}
r.render(v, 0);
r.render(v, 0);

// ---------------------------------------------------------------------------------------------------
// HUD mock
const hud = document.getElementById('hud') as HTMLDivElement;
const labels = document.getElementById('labels') as HTMLDivElement;
const heart = '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.1C.9 8.6 2.7 4.8 6.4 4.5c2.2-.2 3.9 1 5.6 3 1.7-2 3.4-3.2 5.6-3 3.7.3 5.5 4.1 4 7.4C19.5 16.4 12 21 12 21z" fill="#FF4D6D" stroke="#fff" stroke-width="2.2"/></svg>';
const total = v.lanes.reduce((s, l) => s + l.m, 0);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
if (q.get('hud') !== '0') {
  hud.innerHTML = `
    <div class="hearts">${heart.repeat(5)}</div>
    <div class="horde"><div class="lab">HORDE</div><div class="num">${fmt(total)}</div><div class="bar"><i style="width:${(100 * total) / 2000}%"></i></div></div>
    <div class="btns">
      <div class="btn"><svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="#14234B"/><path d="M16 8.5c1.6 1.8 1.6 5.2 0 7M18.6 6c3 3.4 3 8.6 0 12" stroke="#14234B" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg></div>
      <div class="btn"><svg viewBox="0 0 24 24"><path d="M5 7h14M5 12h14M5 17h14" stroke="#14234B" stroke-width="2.8" stroke-linecap="round"/></svg></div>
    </div>`;
  // lane-clock bar at y 11-17 %, segments aligned to the lane columns at the rim row
  const clock = document.createElement('div');
  clock.className = 'clock';
  clock.style.top = `${0.11 * H + 2}px`;
  clock.style.height = `${0.06 * H - 4}px`;
  const tierCol = ['#46C46A', '#FFB020', '#E5352B'];
  const chev = ['⌄', '⌄⌄', '☠'];
  v.lanes.forEach((l, i) => {
    const frac = Math.max(0, Math.min(1, (l.f - 2) / (16.5 - 2)));
    const s = document.createElement('div');
    s.className = 'seg';
    s.innerHTML = `<i style="width:${frac * 100}%;background:${tierCol[l.tier]}"></i><span>L${i + 1}</span><b>${chev[l.tier]}</b>`;
    clock.appendChild(s);
  });
  hud.appendChild(clock);
  const mk = document.createElement('div');
  mk.className = 'marker';
  const segW = (W - 20 - 15) / 4;
  mk.style.left = `${10 + segW * 1 + 5 + segW / 2 - 7}px`;
  mk.style.top = `${0.17 * H - 1}px`;
  hud.appendChild(mk);
  // lane number pills over each front
  v.lanes.forEach((l, i) => {
    const pt = r.project(laneCentre(i), 0, Math.min(r.drawnFront(i), 16.5) - 0.35);
    const d = document.createElement('div');
    d.className = 'pill' + (l.tier === 1 ? ' warn' : '');
    d.style.left = `${pt.x}px`;
    d.style.top = `${pt.y}px`;
    d.textContent = fmt(l.m);
    labels.appendChild(d);
  });
}
if (q.get('thumb') === '1') {
  const t = document.createElement('div');
  t.className = 'thumb';
  t.style.left = `${W / 2}px`;
  t.style.top = `${0.88 * H}px`;
  hud.appendChild(t);
}
stageEl.style.width = `${W}px`;

const st = r.stats();
(window as unknown as Record<string, unknown>).__stats = { ...st, models: r.modelTris(), bodies: v.bodies.n, W, H };
(window as unknown as Record<string, unknown>).__ready = true;
console.log('ref-frame stats', JSON.stringify((window as unknown as Record<string, unknown>).__stats));
