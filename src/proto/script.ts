// P0 prototype: the scripted stage-1 timeline (DIRECTION 2.5). No rules: counts are keyframes, beats are timed
// events. The loop is 70 s. Everything here is a pure function of the script time t (so seek() is exact).
import { CORR_X } from './layout';

export const LOOP = 70;

type Key = [number, number];
function interp(keys: Key[], t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const u = (t - t0) / Math.max(1e-6, t1 - t0);
      return v0 + (v1 - v0) * u;
    }
  }
  return keys[keys.length - 1][1];
}
const smooth = (u: number) => u * u * (3 - 2 * u);

/** red count (castle horde, start 2,400) */
// each x999 surge hits the front 0.95 s after its pour: the count drops in a step there (the front jumps back)
const RED: Key[] = [[0, 2400], [5, 2400], [9, 2110], [15, 1990], [24, 1810], [33, 1660], [40, 1530], [45.8, 1440], [46.75, 1440], [46.95, 1365], [49.25, 1355], [49.45, 1290],
  [51.75, 1280], [51.95, 1215], [54.25, 1205], [54.45, 1150], [56.75, 1130], [57.25, 780], [59.25, 720], [59.75, 300], [61.5, 80], [62, 0], [70, 0]];
/** blue army (counted) */
const BLUE: Key[] = [[0, 0], [1.5, 0], [1.55, 20], [2.4, 60], [3.2, 100], [4, 140], [5, 200], [9, 240], [15, 280], [15.6, 380], [20, 860], [24, 1460], [30, 2080], [36, 2600], [40, 2980], [45.8, 3300], [46.3, 4300], [50, 7400], [55, 12350], [60, 16900], [62, 17480], [70, 17480]];
/** plug HP (bodies): x99 plug 36, x999 plug 100 */
const PLUG_L: Key[] = [[0, 36], [9.2, 36], [15, 0]];
const PLUG_R: Key[] = [[0, 100], [26.3, 100], [32, 66], [36.5, 66], [40, 45], [45.8, 45], [45.81, 0]];
/** autopilot cart position (corridor centres; eased moves) */
const AUTO: Key[] = [
  [0, 0], [8.4, 0], [9.0, CORR_X[0]], [17.4, CORR_X[0]], [17.9, 0], [21.2, 0], [21.7, CORR_X[0]], [25.4, CORR_X[0]], [26.1, CORR_X[2]],
  [32.4, CORR_X[2]], [33.0, CORR_X[0]], [36.0, CORR_X[0]], [36.6, CORR_X[2]], [51.5, CORR_X[2]], [52.3, 0], [70, 0],
];

export interface Beat { t: number; type: string; gate?: number; n?: number }

export const BEATS: Beat[] = (() => {
  const b: Beat[] = [
    { t: 0.05, type: 'intro' },
    { t: 1.55, type: 'firstFlood', gate: 1, n: 20 },
    { t: 5.2, type: 'clash' },
    { t: 11.05, type: 'crack1', gate: 0 },
    { t: 13.0, type: 'crack2', gate: 0 },
    { t: 15.0, type: 'break', gate: 0 },
    { t: 15.6, type: 'secondFlood', gate: 0, n: 99 },
    { t: 17.0, type: 'horn', gate: 1 },
    { t: 31.8, type: 'crack1', gate: 2 },
    { t: 32.0, type: 'horn', gate: 0 },
    { t: 40.0, type: 'ready' },
    { t: 45.0, type: 'feverPop' },
    { t: 45.55, type: 'silence' },
    { t: 45.8, type: 'break', gate: 2 },
    { t: 61.0, type: 'lastRed' },
    { t: 62.0, type: 'win' },
    { t: 62.35, type: 'doorBurst' },
  ];
  // x20 pops (every 0.7 s while the centre emits and is not held by a squad)
  for (let t = 2.3; t < 61; t += 0.7) if (!(t > 18 && t < 21.2)) b.push({ t, type: 'pop', gate: 1, n: 20 });
  for (let t = 16.4; t < 61; t += 1.0) if (!(t > 33 && t < 36.2)) b.push({ t, type: 'pop', gate: 0, n: 99 });
  for (let t = 46.3; t < 61; t += 2.5) b.push({ t, type: 'pop', gate: 2, n: 999 });
  // between the x999 pours the x99 / x20 mouths throw smaller surges (the flood never stands still)
  for (let t = 47.3; t < 59; t += 2.5) b.push({ t, type: 'surgeMini' });
  b.sort((p, q) => p.t - q.t);
  return b;
})();

export interface ScriptState {
  t: number;
  R: number; A: number;
  plugHp: [number, number];
  plugMax: [number, number];
  gateOpen: [boolean, boolean, boolean];
  /** emission weight per gate (L, C, R): where arriving bodies come from and how bright each gate glows */
  emit: [number, number, number];
  meter: number; ready: boolean; fever: boolean; feverK: number;
  /** sortie squad standing in a mouth (null = none): gate, bodies left, march-in progress (0..1), visibility */
  squad: { gate: number; n: number; t: number; show: number } | null;
  /** horn warning glow 0..1 and which mouth it lights */
  horn: number; hornGate: number;
  win: boolean; winT: number;
  autoX: number;
  churn: number;
  fire: boolean; fireRate: number;
  /** 0..1 white flash on the FEVER pop (short; FEVER itself is a rim glow + speed lines) */
  wash: number;
  /** red pressure: the front creeps toward the gates until the blue pushes back (u) */
  creep: number;
}

export function stateAt(t: number): ScriptState {
  const R = Math.max(0, Math.round(interp(RED, t)));
  let A = interp(BLUE, t);
  // the first floods arrive in whole gate passes (+20 at a time)
  if (t < 15.5) A = Math.floor(A / 20) * 20;
  A = Math.round(A);
  const hpL = Math.max(0, Math.round(interp(PLUG_L, t)));
  const hpR = Math.max(0, Math.round(interp(PLUG_R, t)));
  // eased autopilot between the keyframes
  let autoX = 0;
  for (let i = 1; i < AUTO.length; i++) {
    if (t <= AUTO[i][0]) {
      const [t0, v0] = AUTO[i - 1], [t1, v1] = AUTO[i];
      autoX = v0 + (v1 - v0) * smooth(Math.max(0, Math.min(1, (t - t0) / Math.max(1e-6, t1 - t0))));
      break;
    }
    autoX = AUTO[i][1];
  }
  const openL = t >= 15.0, openR = t >= 45.8;
  // squads: horn 1 at 17 (x20 mouth, 18-21), horn 2 at 32 (x99 mouth, 33-36)
  let squad: ScriptState['squad'] = null;
  let horn = 0, hornGate = 1;
  const sq = (h: number, gate: number, n: number) => {
    if (t >= h && t < h + 4.2) { horn = Math.max(horn, t < h + 1 ? (t - h) : 1 - Math.max(0, (t - h - 1)) / 3.2); hornGate = gate; }
    if (t >= h + 1 && t < h + 4.3) {
      const k = (t - h - 1);
      const left = k < 0.9 ? n : Math.max(0, Math.round(n * (1 - (k - 0.9) / 2.3)));
      squad = { gate, n: left, t: Math.min(1, k / 0.8), show: left > 0 ? 1 : 0 };
    }
  };
  sq(17, 1, 20);
  sq(32, 0, 24);
  const held = (g: number) => !!squad && (squad as { gate: number }).gate === g && (squad as { n: number }).n > 0;
  const fever = t >= 45 && t < 51;
  const emit: [number, number, number] = [
    openL && !held(0) ? (t > 46 ? 2.5 : 2) : 0,
    t >= 1.5 && !held(1) && t < 62 ? 1 : 0,
    openR && t < 62 ? 5 : 0,
  ];
  let meter = 0;
  if (t >= 15 && t < 40) meter = (t - 15) / 25;
  else if (t >= 40 && t < 45) meter = 1;
  else if (t >= 51 && t < 62) meter = Math.min(0.4, (t - 51) / 30);
  const win = t >= 62;
  const churn = t < 5 ? 0 : t < 45.8 ? 7 : t < 62 ? 230 : 0;
  const wash = t >= 45 && t < 45.25 ? 1 - (t - 45) / 0.25 : 0;
  const creep = t < 6 ? 0.55 * smooth(Math.min(1, t / 6)) : t < 12 ? 0.55 * (1 - smooth((t - 6) / 6)) : 0;
  return {
    t, R, A, plugHp: [hpL, hpR], plugMax: [36, 100], gateOpen: [openL, true, openR], emit,
    meter, ready: t >= 40 && t < 45, fever, feverK: fever ? 1 - (t - 45) / 6 : 0,
    squad, horn, hornGate,
    win, winT: win ? t - 62 : 0,
    autoX, churn,
    fire: t > 0.2 && t < 61.5, fireRate: fever ? 9 : 6,
    wash, creep,
  };
}

/** HUD format: exact up to 9,999, then 12.3K */
export function fmt(n: number): string {
  if (n < 10000) return n.toLocaleString('en-US');
  return (Math.floor(n / 100) / 10).toFixed(1) + 'K';
}
