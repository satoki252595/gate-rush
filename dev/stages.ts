// Stage gallery harness (renderer phase 2): builds a fake mid-game RenderView per stage and steps the
// renderer with a fixed 60 Hz clock so time-based effects (floods, stomp, lose, intro) can be captured.
//   ?stage=1..5   ?scene=mid|x999|fever|stomp|lose|win|intro|title   ?steps=N (frames)   ?hud=0
import { GameRenderer } from '../src/render/renderer';
import type { RenderView, LaneView, BodiesView, Face } from '../src/game/types';
import type { GameEvent } from '../src/game/events';
import { STAGES } from '../src/sim/stages.js';
import type { StageParams } from '../src/sim/sim';
import { laneCentre } from '../src/render/palette';

const q = new URLSearchParams(location.search);
const stage = Math.max(1, Math.min(5, Number(q.get('stage') ?? 1))) as 1 | 2 | 3 | 4 | 5;
const scene = q.get('scene') ?? 'mid';
const P = STAGES[stage] as StageParams;

// ---- per-stage mid-game state (fronts, masses, wall hp, jackpot charges, cannon x)
interface Mid { f: number[]; m: number[]; wallHp: number[][]; ch: number; cx: number; face: Face }
const MID: Record<number, Mid> = {
  1: { f: [10.6, 12.5, 11.0, 9.7], m: [404, 548, 451, 417], wallHp: [[], [], [], []], ch: 6, cx: -1.5, face: 'fire' },
  2: { f: [9.8, 11.4, 12.6, 10.4], m: [300, 380, 1100, 330], wallHp: [[], [], [52], []], ch: 28, cx: 1.5, face: 'fire' },
  3: { f: [10.2, 12.2, 11.2, 9.4], m: [470, 1300, 520, 480], wallHp: [[], [36], [], []], ch: 9, cx: -2.15, face: 'fire' },
  4: { f: [10.5, 11.8, 12.6, 9.9], m: [420, 650, 1400, 430], wallHp: [[], [], [0, 96], []], ch: 8, cx: 1.5, face: 'fire' },
  5: { f: [9.5, 12.4, 11.4, 9.0], m: [330, 1500, 700, 330], wallHp: [[], [0, 0], [], []], ch: 1, cx: -1.5, face: 'worried' },
};
const mid = MID[stage];

function gateXAt(i: number, t: number): number {
  if (P.gateType === 'moving' && P.moving) return laneCentre(i) + P.moving.amp * Math.sin((2 * Math.PI * (t + P.moving.phases[i])) / P.moving.periods[i]);
  return laneCentre(i);
}

const view: RenderView = {
  t: 20, stageId: stage, cannonX: mid.cx, firing: true, touch: true, face: mid.face,
  meter: 80, meterCap: P.cap, ready: false, fever: false, feverT: 0, activeLane: Math.floor((mid.cx + 6) / 3),
  bodies: { n: 0, id: new Uint32Array(2000), x: new Float32Array(2000), z: new Float32Array(2000), w: new Uint16Array(2000), fev: new Uint8Array(2000) },
  lanes: [0, 1, 2, 3].map((i): LaneView => ({
    m: mid.m[i], m0: P.m0[i], f: mid.f[i], cleared: false, tier: mid.f[i] < 9.9 ? 1 : 0, breached: false,
    walls: P.walls[i].map((w, k) => ({ hp: mid.wallHp[i][k] ?? w.hp, hp0: w.hp, z: w.z, live: (mid.wallHp[i][k] ?? w.hp) > 0 && w.z < mid.f[i] })),
    jp: P.jp && P.jp.lane === i ? { M: P.jp.M, ch: mid.ch, ch0: P.jp.ch, z: P.jp.z, live: P.jp.z < mid.f[i], open: !P.walls[i].some((w, k) => (mid.wallHp[i][k] ?? w.hp) > 0) } : null,
    gateX: laneCentre(i), gateHW: P.gateType === 'moving' ? (P.moving?.hw ?? 0.7) : 1.3, N: P.N[i],
    split: P.gateType === 'split' && P.split ? P.split[i] : 0,
    regen: P.boss.includes(i) && mid.m[i] < P.m0[i],
  })),
  surge: false, rage: 0, timeScale: 1, over: null, playing: true,
};

/** extra scripted bodies (x999 knights) */
let knightsT = -1;
/** intro: only bodies fired since the stage started */
let fireStart = -1e9;

function fillBodies(t: number) {
  const B: BodiesView = view.bodies;
  let n = 0;
  const lane = view.activeLane;
  const L = view.lanes[lane];
  const rate = view.fever ? 12 : 8;
  const sp = 11 / rate;
  const off = (t * 11) % sp;
  const N = L.N;
  const firing = view.firing && view.over === null;
  if (firing) {
    const maxZ = 1.2 + (t - fireStart) * 11;
    for (let z = 1.2 + off; z < Math.min(3.8, maxZ); z += sp) { B.id[n] = 1000 + Math.floor((t * 11 - z) / sp) * 32; B.x[n] = view.cannonX + Math.sin(z * 7) * 0.2; B.z[n] = z; B.w[n] = 1; B.fev[n] = view.fever ? 1 : 0; n++; }
    const wallLive = L.walls.some((w) => w.live);
    const stop = wallLive ? Math.min(...L.walls.filter((w) => w.live).map((w) => w.z)) : L.jp && L.jp.ch > 0 && L.jp.live && L.jp.open ? L.jp.z : L.f;
    let cx = gateXAt(lane, t), hw = L.gateHW;
    if (L.split) { cx = laneCentre(lane) + L.split * 0.65; hw = 0.65; }
    const k = Math.min(N, 20);
    for (let z = 3.8 + off; z < Math.min(stop, maxZ); z += sp) {
      const slot = Math.floor((t * 11 - z) / sp);
      for (let i = 0; i < k; i++) { B.id[n] = 5000 + slot * 32 + i; B.x[n] = cx - hw + ((i + 0.5) * 2 * hw) / k; B.z[n] = z + (i % 2) * 0.05; B.w[n] = 1; B.fev[n] = view.fever ? 1 : 0; n++; }
    }
  }
  if (knightsT >= 0) {
    const z0 = (P.jp?.z ?? 9.4) + knightsT * 11;
    if (z0 < view.lanes[1].f) for (let i = 0; i < 20; i++) { B.id[n] = 90000 + i; B.x[n] = laneCentre(1) - 1.3 + ((i + 0.5) * 2.6) / 20; B.z[n] = z0 + (i % 3) * 0.3; B.w[n] = i === 19 ? 49 : 50; B.fev[n] = 0; n++; }
  }
  B.n = n;
}

// ---------------------------------------------------------------------------------------------------
const canvas = document.getElementById('game') as HTMLCanvasElement;
const W = Math.min(window.innerWidth, 480), H = window.innerHeight;
(document.getElementById('stage') as HTMLDivElement).style.width = `${W}px`;
const r = new GameRenderer(canvas);
r.resize(W, H, 0);
r.setStage(stage, P, Number(q.get('hat') ?? stage - 1));

const DT = 1 / 60;
let t = 20;
const events: [number, GameEvent][] = [];
let steps = Number(q.get('steps') ?? 90);

if (scene === 'x999' && stage === 5) {
  // dig done, jackpot open: one charge swallowed -> 20 knights + >= 600 followers, front slammed back
  events.push([10, { type: 'jackpotOpen', lane: 1, M: 999 }]);
  events.push([10, { type: 'jackpotUse', lane: 1, M: 999, used: 1, ch: 0, ch0: 1, units: 999 }]);
  events.push([11, { type: 'soldOut', lane: 1, M: 999 }]);
  steps = Number(q.get('steps') ?? 70);
} else if (scene === 'fever') {
  view.fever = true; view.feverT = 1.1; view.meter = 0; view.face = 'cheer';
  view.lanes.forEach((l, i) => { l.N = Math.ceil(1.5 * P.N[i]); });
  events.push([1, { type: 'feverStart' }]);
} else if (scene === 'stomp') {
  view.fever = true; view.feverT = 0.2;
  events.push([60, { type: 'feverEnd' }]);
  events.push([60, { type: 'stomp', lane: view.activeLane, dmg: 60 }]);
  steps = 60 + Number(q.get('after') ?? 22);
} else if (scene === 'lose') {
  view.lanes.forEach((l) => { l.f = Math.max(1.6, l.f - 8.5); l.breached = l.f <= 2; l.tier = 2; });
  view.face = 'sad';
  events.push([20, { type: 'lose', result: null as never }]);
  steps = 20 + Number(q.get('after') ?? 80);
} else if (scene === 'win') {
  view.lanes.forEach((l) => { l.m = 0; l.cleared = true; });
  view.face = 'cheer';
  steps = 70;
} else if (scene === 'intro') {
  view.lanes.forEach((l, i) => { l.f = 16.5; l.m = P.m0[i]; l.tier = 0; if (l.jp) l.jp.ch = l.jp.ch0; l.walls.forEach((w) => { w.hp = w.hp0; w.live = true; }); if (l.jp) l.jp.open = !l.walls.some((w) => w.hp > 0); });
  view.meter = 0; view.face = 'normal'; view.touch = false;
  view.cannonX = P.startX; view.activeLane = 1;
  steps = Number(q.get('at') ?? 0);
  fireStart = t;
} else if (scene === 'title') {
  view.playing = false; view.firing = false; view.touch = false; view.face = 'normal';
  view.lanes.forEach((l, i) => { l.f = 16.5; l.m = P.m0[i]; l.tier = 0; });
} else if (scene === 'rage') {
  view.rage = 2.6; view.surge = false; view.face = 'worried';
  view.lanes.forEach((l) => { l.f = Math.max(3.2, l.f - 5); l.tier = l.f < 6 ? 2 : 1; });
} else if (scene === 'surge') {
  view.surge = true;
}

if (scene === 'intro') r.fx.intro(1.4);
// camera test: cannon fully on screen at x = +-5.6 while shaking 0.3 u + FOV +10 + dolly 8 % (and during the intro)
if (scene === 'camtest') {
  const res: { worst: number; fails: string[] } = { worst: 1e9, fails: [] };
  for (const cx of [-5.6, 5.6]) {
    for (const mode of ['fx', 'intro']) {
      view.cannonX = cx;
      if (mode === 'fx') { r.fx.shake(0.3, 2); r.fx.fovPunch(10, 2); r.fx.dolly(0.08, 2); } else r.fx.intro(1.4);
      for (let k = 0; k < 90; k++) {
        r.render(view, DT);
        for (const [px, py, pz] of [[cx - 0.85, 0.6, 0], [cx + 0.85, 0.6, 0], [cx, 1.9, 0]]) {
          const p = r.project(px, py, pz);
          const m = Math.min(p.x, W - p.x, p.y, H - p.y);
          res.worst = Math.min(res.worst, m);
          if (m < 0) res.fails.push(`${mode} x${cx} k${k} (${p.x.toFixed(1)},${p.y.toFixed(1)})`);
        }
      }
    }
  }
  (window as unknown as Record<string, unknown>).__cam = { worst: res.worst, fails: res.fails.slice(0, 8), nFail: res.fails.length };
  steps = 0;
}
// first frame establishes the fronts
fillBodies(t);
r.render(view, 0);
for (let s = 0; s < steps; s++) {
  t += DT;
  view.t = t;
  for (const [at, e] of events) if (at === s) {
    if (e.type === 'jackpotUse') {
      knightsT = 0;
      const L = view.lanes[1];
      L.jp!.ch = 0; L.m = 501; L.f = 16.5; L.regen = true;
      r.fx.fovPunch(10, 0.5); r.fx.dolly(0.08, 0.5); r.fx.flash('#FFE27A', 0.2);
      view.timeScale = 0.35; // the director slow-mo of Moment B
    }
    if (e.type === 'stomp') { const L = view.lanes[view.activeLane]; L.f = Math.min(16.5, L.f + 4); L.m -= 60; view.fever = false; view.feverT = 0; r.fx.shake(0.3, 0.4); }
    if (e.type === 'lose') { view.over = 'lose'; r.fx.shake(0.2, 0.6); }
    if (e.type === 'feverStart') r.fx.fovPunch(8, 0.15);
    r.fx.event(e);
  }
  if (knightsT >= 0) knightsT += DT * view.timeScale;
  if (scene === 'win' && s === 2) { view.over = 'win'; }
  if (P.gateType === 'moving') view.lanes.forEach((l, i) => { l.gateX = gateXAt(i, t); });
  if (view.firing && s % 7 === 0) r.fx.event({ type: 'shot', n: 1, x: view.cannonX });
  if (view.firing && s % 7 === 3) r.fx.event({ type: 'gate', lane: view.activeLane, N: view.lanes[view.activeLane].N, k: 6, fever: view.fever, x: view.cannonX });
  if (view.firing && s % 5 === 0 && scene === 'mid') {
    const L = view.lanes[view.activeLane];
    const xs = [laneCentre(view.activeLane) + (Math.random() - 0.5) * 2.2];
    if (!L.walls.some((w) => w.live)) r.fx.event({ type: 'redPop', lane: view.activeLane, d: 2, x: xs[0], xs, spill: false });
    else r.fx.event({ type: 'wallHit', lane: view.activeLane, wall: L.walls.findIndex((w) => w.live), hp: 50, hp0: 120, dmg: 2 });
  }
  fillBodies(t);
  r.render(view, DT);
}

// bench: CPU cost of render() (JS + command submission) and with glFinish (includes this machine's GPU)
if (q.get('bench') === '1') {
  const gl = r.gl.getContext();
  const cpu: number[] = [], full: number[] = [];
  for (let k = 0; k < 240; k++) {
    t += DT; view.t = t; fillBodies(t);
    const t0 = performance.now();
    r.render(view, DT);
    const t1 = performance.now();
    gl.finish();
    const t2 = performance.now();
    cpu.push(t1 - t0); full.push(t2 - t0);
  }
  const stat = (a: number[]) => { const b = a.slice(40).sort((x, y) => x - y); return { avg: +(b.reduce((p, c) => p + c, 0) / b.length).toFixed(2), p95: +b[Math.floor(b.length * 0.95)].toFixed(2) }; };
  (window as unknown as Record<string, unknown>).__bench = { cpu: stat(cpu), withGpu: stat(full) };
}
// lane pills (as the controller will place them: on the floor just in front of the front rank)
if (q.get('hud') !== '0' && scene !== 'title') {
  const labels = document.getElementById('labels') as HTMLDivElement;
  view.lanes.forEach((l, i) => {
    if (l.cleared) return;
    const p = r.project(laneCentre(i), 0, Math.min(r.drawnFront(i), 16.5) - 0.35);
    const d = document.createElement('div');
    d.className = 'pill';
    d.style.left = `${p.x}px`;
    d.style.top = `${p.y}px`;
    d.textContent = String(Math.round(l.m));
    labels.appendChild(d);
  });
}
(document.getElementById('tag') as HTMLDivElement).textContent = `S${stage} ${scene}`;
const st = r.stats();
(window as unknown as Record<string, unknown>).__stats = { ...st, aim: r.aimLands(), cam: (window as unknown as Record<string, unknown>).__cam, bench: (window as unknown as Record<string, unknown>).__bench };
(window as unknown as Record<string, unknown>).__ready = true;
