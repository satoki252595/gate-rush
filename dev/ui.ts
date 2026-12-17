// UI harness: mounts the real UI over a plain stage-coloured field and shows any screen / HUD state from the
// query string. Not shipped. Examples:
//   ?s=title            ?s=title&line=1&p=0          (first launch: sound line, no progress)
//   ?s=select&p=1       ?s=select&p=0                ?s=select&h=549 (fixed preview size; also w=)
//   ?s=pause            ?s=win&stars=3&next=1&stage=3 ?s=win&stars=2&stage=5&hat=4   ?s=win&daily=1
//   ?s=lose&left=12&lane=2      ?s=lose&left=40&lane=-1
//   ?s=hud&tiers=0,1,2,3&fracs=1,.6,.3,0&hearts=3.5&max=6&horde=1234&marker=1.5&sound=off
//   ?s=play  ?s=labels  ?s=banner&b=fever|surge|rage|soldout|x999|stage|hint  ?s=hints  ?s=hints2
//   ?s=resume  ?s=toast  ?s=soundline              common: &stage=1..5
// window.__ui = the UI object; window.__log = callback log entries { name, ev } (ev = DOM event type at call time).
import { createUI, stageInfo, type PickId } from '../src/ui/index';
import { projectSim, solveCamera } from '../src/render/camera';
import { dateKey, dateLabel, shareText, dailyConfig } from '../src/game/daily';
import { defaultSave, type SaveData } from '../src/game/storage';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number): number => (q.has(k) && q.get(k) !== '' ? Number(q.get(k)) : d);
const nums = (k: string, d: number[]): number[] => (q.has(k) ? (q.get(k) as string).split(',').map(Number) : d);
const str = (k: string, d: string): string => q.get(k) ?? d;

const app = document.getElementById('app') as HTMLElement;
if (q.has('w') || q.has('h')) {
  app.style.width = `${num('w', 375)}px`;
  app.style.height = `${num('h', 549)}px`;
  app.style.left = '50%';
  app.style.top = '50%';
  app.style.transform = 'translate(-50%,-50%)';
  app.style.outline = '1px dashed rgba(255,255,255,.4)';
}
const stage = document.getElementById('stage') as HTMLElement;
const field = document.getElementById('field') as HTMLElement;
const W = stage.clientWidth, H = stage.clientHeight;
const stageId = Math.min(5, Math.max(1, num('stage', 1)));
const info = stageInfo(stageId);
const sol = solveCamera(W, H, 0);
const P = (x: number, z: number, y = 0): { x: number; y: number; s: number } => projectSim(sol, x, y, z);

// ---------------------------------------------------------------- plain field (sky, 4 lanes, gates, fort band)
function drawField(): void {
  const lane = (i: number, z0: number, z1: number, fill: string, op = 1): string => {
    const a = P(-6 + 3 * i, z0), b = P(-3 + 3 * i, z0), c = P(-3 + 3 * i, z1), d = P(-6 + 3 * i, z1);
    return `<path d="M${a.x} ${a.y}L${b.x} ${b.y}L${c.x} ${c.y}L${d.x} ${d.y}z" fill="${fill}" opacity="${op}"/>`;
  };
  const rimY = P(0, 16.5).y, fortY = P(0, -1.2).y;
  let s = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${info.skyTop}"/><stop offset="1" stop-color="${info.skyBot}"/></linearGradient></defs>`;
  s += `<rect width="${W}" height="${rimY + 2}" fill="url(#sky)"/>`;
  s += `<rect y="${rimY}" width="${W}" height="${H - rimY}" fill="${info.floorA}"/>`;
  for (let i = 0; i < 4; i++) s += lane(i, -1.4, 16.5, i % 2 ? info.floorB : info.floorA);
  const fronts = nums('fronts', [13.5, 12.2, 15.2, 10.4]);
  for (let i = 0; i < 4; i++) s += lane(i, fronts[i], 16.5, stageId === 5 ? '#FF3B2B' : '#E5352B', 0.55);
  for (let i = 0; i < 4; i++) {
    const g = P(-4.5 + 3 * i, 3.8, 0.9), w = 2.6 * g.s, hgt = 0.8 * g.s;
    s += `<rect x="${g.x - w / 2}" y="${g.y - hgt / 2}" width="${w}" height="${hgt}" rx="6" fill="#14234B" stroke="#E9F3FF" stroke-width="3"/>`;
    s += `<text x="${g.x}" y="${g.y + 7}" text-anchor="middle" font-size="20" font-weight="700" fill="#fff" font-family="Hiragino Maru Gothic ProN, sans-serif">x${[3, 6, 4, 3][i]}</text>`;
  }
  s += `<rect y="${fortY}" width="${W}" height="${H - fortY}" fill="#F4FAFF"/><rect y="${fortY}" width="${W}" height="6" fill="#BBD2EE"/>`;
  const c = P(-1.5, 0, 0.5);
  s += `<circle cx="${c.x}" cy="${c.y}" r="${0.8 * c.s}" fill="#fff" stroke="#14234B" stroke-width="3"/><rect x="${c.x - 7}" y="${c.y - 0.8 * c.s - 14}" width="14" height="18" rx="4" fill="#2F7DFF" stroke="#14234B" stroke-width="2.5"/>`;
  field.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${s}</svg>`;
}
drawField();

// ---------------------------------------------------------------- UI
const ui = createUI({
  labels: document.getElementById('labels') as HTMLElement,
  hud: document.getElementById('hud') as HTMLElement,
  screens: document.getElementById('screens') as HTMLElement,
});
const log: { name: string; ev: string | undefined; t: number }[] = [];
const rec = (name: string): void => {
  log.push({ name, ev: (window as unknown as { event?: Event }).event?.type, t: performance.now() });
  console.log('[ui]', name);
};
Object.assign(window, { __ui: ui, __log: log, __W: W, __H: H });

let sound: 'on' | 'muted' | 'off' = (str('sound', 'on') as 'on' | 'muted' | 'off');
ui.hud.setSound(sound);
ui.hud.onSound(() => { rec('sound'); sound = sound === 'muted' ? 'on' : 'muted'; ui.hud.setSound(sound); });
ui.hud.onMenu(() => { rec('menu'); showPause(); });
ui.hud.setTheme(stageId);
const cols = [0, 1, 2, 3].map((i) => ({ x0: P(-6 + 3 * i, 16.5).x, x1: P(-3 + 3 * i, 16.5).x }));
ui.hud.setColumns(cols);

// ---------------------------------------------------------------- fake saves
function fakeSave(level: number): SaveData {
  const d = defaultSave();
  const today = dateLabel(dateKey());
  if (level >= 1) {
    d.stars = [3, 2, 1, 0, 0];
    d.bestTime = [48.2, 61.5, 70.1, null, null];
    d.bestScore = [5230, 3890, 2410, 0, 0];
    d.hats = [true, false, false, false, false];
    d.hat = 0;
    d.dailyBest = { date: today, score: 4210, stars: 2 };
    d.dailyStreak = { date: today, count: 3 };
    d.audioHintSeen = true;
  }
  if (level >= 2) {
    d.stars = [3, 3, 3, 2, 3];
    d.bestTime = [47.5, 55.1, 61.9, 66.4, 79.8];
    d.hats = [true, true, true, false, true];
    d.hat = 2;
    d.dailyStreak = { date: today, count: 12 };
  }
  return d;
}
const save = fakeSave(num('p', 1));

function hudState(): void {
  const tiers = nums('tiers', [0, 1, 0, 2]);
  const fracs = nums('fracs', [0.78, 0.52, 0.9, 0.22]);
  ui.hud.update({
    hearts: num('hearts', 5), heartsMax: num('max', 5), horde: num('horde', 1734), hordeMax: num('hordeMax', 2000),
    lanes: [0, 1, 2, 3].map((i) => ({ tier: (Math.min(2, tiers[i] ?? 0) as 0 | 1 | 2), frac: fracs[i] ?? 1, cleared: tiers[i] === 3 })),
    marker: num('marker', -1.5), sound,
  });
  ui.hud.show(true);
}

function labelsDemo(full: boolean): void {
  const fronts = nums('fronts', [13.5, 12.2, 15.2, 10.4]);
  const masses = nums('mass', [298, 1234, 460, 87]);
  fronts.forEach((f, i) => {
    const p = P(-4.5 + 3 * i, f);
    ui.labels.lanePill(i, { x: p.x, y: p.y - 14, value: masses[i], visible: true, regen: full && stageId === 5 && (i === 1 || i === 2) });
  });
  // the active lane's chain label sits just above the gate row (GDD 3.4); FEVER variant with &fever=1
  const fever = q.get('fever') === '1';
  const c = P(-1.5, 5.8);
  ui.labels.chain(1, { x: c.x, y: c.y, text: fever ? 'FEVER x9' : 'x6', visible: true, hot: fever });
  if (full) {
    const c4 = P(4.5, 5.8);
    ui.labels.chain(3, { x: c4.x, y: c4.y, text: '+48/s', visible: true });
    const w = P(1.5, 7.6);
    ui.labels.wall(0, { x: w.x, y: w.y, hp: 84, hp0: 120, visible: true });
    const w2 = P(-4.5, 7.6);
    ui.labels.wall(1, { x: w2.x, y: w2.y, hp: 200, hp0: 240, visible: true, overrun: true });
    const j = P(4.5, 9.4);
    ui.labels.jackpot(0, { x: j.x, y: j.y, text: '+120', visible: true });
    ui.labels.pop('÷2!', P(-4.5, 4.4).x, P(-4.5, 4.4).y, 'div');
    ui.labels.pop('x6', P(-1.5, 3.0).x, P(-1.5, 3.0).y, 'gate');
    ui.labels.pop('+20', P(1.5, 10.6).x, P(1.5, 10.6).y, 'gold');
  }
}

function showPause(): void {
  ui.screens.pause({
    credits: [
      { title: 'Snow March (loop)', author: 'Example Composer', licence: 'CC BY 4.0' },
      { title: 'Red Alarm (loop)', author: 'Another Artist', licence: 'CC0' },
    ],
    onResume: () => rec('resume'), onRetry: () => rec('pause-retry'), onSelect: () => rec('pause-select'),
  });
}

// ---------------------------------------------------------------- states
const s = str('s', 'title');
switch (s) {
  case 'title': {
    const fresh = num('p', 1) === 0;
    ui.screens.title({
      save: fresh ? fakeSave(0) : save, soundLine: q.get('line') === '1' || undefined,
      onTap: () => { rec('start'); ui.screens.stageSelect({ save, onStage: (id) => rec(`stage${id}`), onDaily: () => rec('daily'), onHat: (h) => rec(`hat${h}`) }); },
    });
    break;
  }
  case 'select':
    ui.screens.stageSelect({
      save, onStage: (id) => rec(`stage${id}`), onDaily: (c) => rec(`daily${c.stage}`), onHat: (h) => rec(`hat${h}`),
      onBack: q.get('back') === '1' ? () => rec('back') : undefined, onShare: () => rec('share'),
    });
    break;
  case 'pause':
    hudState(); labelsDemo(false); showPause();
    break;
  case 'win': {
    const st = num('stage', 1);
    const daily = q.get('daily') === '1';
    const stars = num('stars', 3);
    const cfg = dailyConfig();
    // ?cond=1,0,1 = clear / noDamage / inPar of this run (default: the first N), par from the stage table
    const cb = (q.get('cond') ?? '').split(',');
    const time = num('time', 49.6);
    const starConds = q.get('cond') ? { clear: cb[0] === '1', noDamage: cb[1] === '1', inPar: cb[2] === '1', par: stageInfo(st).par, time } : undefined;
    if (q.get('hud') === '1') hudState();
    ui.screens.win({
      stage: st, stars: starConds ? cb.filter((x) => x === '1').length : stars, starConds, score: num('score', 5234), time: num('time', 49.6),
      bestTime: num('bestTime', 47.5), newBest: q.get('best') === '1', newHat: num('hat', -1),
      picks: q.get('next') === '1' && !daily ? (['rapid', 'thick', 'frost'] as PickId[]) : null,
      daily, share: daily ? shareText(cfg, stars, num('score', 5234)) : null,
      onNext: (p) => rec(`next:${p ?? 'none'}`), onPick: (p) => rec(`pick:${p ?? 'none'}`),
      onRetry: () => rec('retry'), onSelect: () => rec('select'),
    });
    break;
  }
  case 'lose': {
    const lane = num('lane', 2);
    if (q.get('hud') === '1') hudState(); // the controller hides the HUD on result screens; this shows what would sit behind
    ui.screens.lose({
      stage: stageId, leftPct: num('left', 12), breached: lane < 0 ? [0, 1, 2, 3] : [lane],
      onRetry: () => rec('retry'), onSelect: () => rec('select'),
    });
    break;
  }
  case 'resume':
    hudState(); labelsDemo(false);
    ui.screens.resume({ onResume: () => rec('resume') });
    break;
  case 'hud':
    hudState();
    break;
  case 'play':
    hudState(); labelsDemo(false);
    break;
  case 'labels':
    hudState(); labelsDemo(true);
    break;
  case 'banner': {
    hudState(); labelsDemo(false);
    const b = str('b', 'fever') as 'fever' | 'surge' | 'rage' | 'soldout' | 'x999' | 'stage' | 'hint';
    const text: Record<string, string> = {
      fever: 'FEVER!', surge: 'SURGE!', rage: 'いかり!', soldout: 'SOLD OUT', x999: '20 x 50 = 999',
      stage: `ステージ${stageId} ${info.name}`, hint: 'ほって あけよう',
    };
    ui.labels.banner(text[b], b, num('dur', 1400));
    break;
  }
  case 'hints': {
    hudState(); labelsDemo(false);
    const y = 0.88 * H;
    ui.labels.ghostThumb({ mode: (str('ghost', 'press-drag') as 'press-drag' | 'drag-to'), fromX: str('ghost', '') === 'drag-to' ? P(-1.5, 0).x : undefined, toX: P(4.5, 0).x, y });
    ui.labels.hint('drag', { x: W / 2, y: y - 44, visible: true });
    const j = P(1.5, 9.0, 1.2);
    ui.labels.hint('x20', { x: j.x, y: j.y - 8, visible: true });
    break;
  }
  case 'hints2': {
    hudState(); labelsDemo(false);
    const w = P(1.5, 7.6);
    ui.labels.wall(0, { x: w.x, y: w.y, hp: 120, hp0: 120, visible: true });
    ui.labels.hint('dig', { x: w.x, y: w.y - 18, visible: true });
    const c = P(-1.5, 0, 0.5);
    ui.labels.hint('flick', { x: c.x, y: c.y - 46, visible: true });
    break;
  }
  case 'toast':
    hudState(); labelsDemo(false);
    ui.screens.toast(str('text', 'タップで おとを ON'), 60000);
    break;
  case 'soundline':
    hudState(); labelsDemo(false);
    ui.screens.soundLine(60000);
    break;
}

if (q.get('note') === '1') (document.getElementById('devnote') as HTMLElement).textContent = `${s} ${W}x${H}`;
