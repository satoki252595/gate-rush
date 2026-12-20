// Gate Rush v3 - the real planner (best-response bot), DIRECTION 6.2: a depth-2 rollout search.
//   depth 2 (the plan): a brain parameter set for the rest of the stage, over
//            x99 dig timing (now / +6 s) x x999 route (dig by stream now / when the red line is above 0.35 /
//            FEVER blast) x defend threshold (always / big gates only / never, FEVER clears) x FEVER aim (plug / here),
//            plus the incumbent plan and any base plans (e.g. the best fixed scripts of the scan). Plans that cannot
//            differ any more (plug already open) are merged. A plan adopted with relative timings is frozen to absolute
//            times, so "dig in 6 s" chosen twice in a row really digs.
//   depth 1 (the next slice of D ticks): follow the plan, or a macro action feed c / dig c / defend c / pop FEVER
//            at c, then the plan.
//   evaluation: each pair is rolled out to the end of the stage on the certainty-equivalent future (the next sortie
//            in the middle of the window it can still come in, mean squad sizes and gaps) plus NS random futures
//            (common random numbers for every candidate). resampleHidden() re-rolls what the player cannot see, so the
//            planner never reads the seed's future (opts.oracle = diagnostic only).
//   choice: the best mean value; a challenger must beat the incumbent by `margin` (noise guard). Re-planned every
//            D ticks and at once on an event (horn, squad, plug open, FEVER full, arches swing).
// Restrictions (ablation rows): { ban: {c: true}, banPop: true, noDefend: true, glow: ['ignore'] } apply to both depths.
// D (decision slice) default 15 ticks; opts.D to trade strength for speed.

import { step, cloneLight, resampleHidden, corridorOf, meterFull, redTotal, CX } from './sim.js';
import { brainAct, newMem, cloneMem, DEFAULT, squadUp } from './brain.js';

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// value of a finished (or cut) rollout: any win beats any loss; faster wins and later, closer losses are better
export function value(s) {
  if (s.win) return 1e4 + (s.K.HARD_END - s.t) * 10;
  return -1e4 + s.t * 20 - (2000 * redTotal(s)) / Math.max(1, s.st.R0 || 3000);
}

const restrictP = (P, R) => ({ ...P, ban: R.ban || P.ban || null, banPop: !!(R.banPop || P.banPop), noDefend: !!(R.noDefend || P.noDefend), noSquadPop: !!(R.noSquadPop || P.noSquadPop), defend: R.noDefend ? 'never' : P.defend, glow: R.glow && !R.glow.includes(P.glow) ? R.glow[0] : P.glow });

// depth-2 plans at time t0
export function variants(s, R, base = [], incumbent = null) {
  const t0 = s.t;
  const open0 = s.plug[0] === 0 || (R.ban && R.ban[0]);
  const open2 = s.plug[2] === 0;
  const no2 = R.ban && R.ban[2];
  const seen = new Set();
  const v = [];
  const dig0s = open0 ? [0] : [0, 6];
  const q = s.K.REGROW ? ['sQ'] : []; // the quiet dig only matters when snow regrows (R1)
  const routes = open2 ? ['open'] : no2 ? ['none'] : R.banPop ? ['s0', 'sF', ...q] : ['s0', 'sF', ...q, 'fever'];
  const defs = R.noDefend ? ['never'] : ['always', 'big', 'never'];
  const aims = R.banPop || (open2 && open0) ? ['here'] : ['plug', 'here'];
  const gls = s.p.glow ? (R.glow || ['follow', 'idle', 'greedy']) : ['ignore']; // golden gate: how the plan reads the glow
  for (const d0 of dig0s) for (const rt of routes) for (const df of defs) for (const aim of aims) for (const gl of gls) {
    const key = `${d0}|${rt}|${df}|${aim}|${gl}`;
    if (seen.has(key)) continue; seen.add(key);
    const P = {
      ...DEFAULT,
      digOrder: rt[0] === 's' ? [0, 2] : [0], digAt: { 0: t0 + d0, 2: t0 }, digMinF: 0, digQuiet: rt === 'sQ',
      x999: rt[0] === 's' ? 'stream' : rt === 'fever' ? 'fever' : 'never',
      defend: df, defMinF: df === 'never' ? 0.2 : 0, popAim: aim, glow: gl, glowLead: 1.1,
    };
    if (rt === 'sF') P.digMinF = 0.35;
    P.tag = `x99${open0 ? '-' : '+' + d0}|${rt}|${df}|${aim}|${gl}`;
    v.push(restrictP(P, R));
  }
  // x999 first: dig the right plug now, then the left by stream or by the FEVER blast
  if (!open2 && !no2 && !open0) for (const left of R.banPop ? ['stream'] : ['stream', 'fever']) for (const df of defs) for (const gl of gls) {
    const P = { ...DEFAULT, digOrder: left === 'stream' ? [2, 0] : [2], digAt: { 0: t0, 2: t0 }, x999: 'stream', defend: df, defMinF: df === 'never' ? 0.2 : 0, popAim: 'plug', glow: gl, glowLead: 1.1 };
    P.tag = `x999first|${left}|${df}|${gl}`;
    v.push(restrictP(P, R));
  }
  for (const B of base) v.push(restrictP({ ...DEFAULT, ...B, tag: 'base' }, R));
  if (incumbent) v.push(incumbent);
  return v;
}

// depth-1 macro actions available now ('plan' = follow the plan)
function macros(s, R) {
  const a = [];
  for (let c = 0; c < 3; c++) {
    if (s.sq[c] > 0) { if (!R.noDefend) a.push({ k: 'def', c }); continue; }
    if (s.plug[c] > 0) { if (!(R.ban && R.ban[c])) a.push({ k: 'dig', c }); continue; }
    a.push({ k: 'feed', c });
  }
  if (meterFull(s) && !R.banPop && !(R.noSquadPop && squadUp(s))) {
    const here = corridorOf(s.cx);
    for (let c = 0; c < 3; c++) if (s.plug[c] > 0 && !(R.ban && R.ban[c])) a.push({ k: 'pop', c });
    a.push({ k: 'pop', c: here >= 0 ? here : 1 });
  }
  return a;
}

function macroInput(s, m, P, mem) {
  if (m.k === 'plan') return brainAct(s, mem, P);
  if (m.k === 'pop') return { touch: true, x: CX[m.c], pop: corridorOf(s.cx) === m.c && !(P.noSquadPop && squadUp(s)) };
  return { touch: true, x: CX[m.c], pop: false };
}

// "something happened": re-plan at once
const eventSig = (s) => `${s.annC}|${s.sq[0] > 0}${s.sq[1] > 0}${s.sq[2] > 0}|${s.plug[0] > 0}${s.plug[1] > 0}${s.plug[2] > 0}|${meterFull(s)}|${s.seized[0]}${s.seized[1]}${s.seized[2]}|${s.type[0]}|${s.glC}|${s.glFlk ? s.glNC : -1}`;

export function planner(opts = {}) {
  const D = opts.D || 15;              // decision slice (ticks)
  const NS = opts.samples ?? 0;        // random futures per decision, on top of the certainty-equivalent one
  const TOP = opts.top || 3;           // plans tried under every macro
  const MARGIN = opts.margin ?? 150;   // a challenger must beat the incumbent by this much (value units; 10 = 1 s)
  const H = opts.horizon || 999;
  const R = opts.restrict || {};
  const oracle = !!opts.oracle;
  const name = opts.name || 'planner';
  const rng = mulberry(opts.seed ?? 12345);
  let cur = null, curP = null, until = -1, sig = '';
  const mem = newMem();
  const st = { decisions: 0, changes: 0, lastChangeT: 0, gaps: [], rollouts: 0, kinds: {}, lastKey: '' };

  function rollout(s0, m, P, fut) {
    const s = cloneLight(s0);
    if (!oracle) resampleHidden(s, fut.seed, fut.mean);
    const mm = cloneMem(mem);
    const end = Math.min(s.K.HARD_END, s0.t + H);
    if (m.k !== 'plan') {
      let k = 0;
      while (!s.over && k < D) {
        if (m.k === 'pop' && s.feverT > 0 && s0.feverT === 0) break; // popped: hand over to the plan
        step(s, macroInput(s, m, P, mm)); k++;
      }
    }
    while (!s.over && s.t < end) step(s, brainAct(s, mm, P));
    st.rollouts++;
    return value(s);
  }

  function decide(s) {
    const futs = [{ seed: 1, mean: true }];
    for (let i = 0; i < NS; i++) futs.push({ seed: (rng() * 4294967296) | 0, mean: false });
    if (oracle) futs.length = 1;
    const evalPair = (m, P) => { let tot = 0; for (const f of futs) tot += rollout(s, m, P, f); return tot / futs.length; };
    const planM = { k: 'plan', c: -1 };
    const vs = variants(s, R, opts.base || [], curP);
    const scored = vs.map((P) => ({ P, v: evalPair(planM, P) }));
    // incumbent first, so ties and near-ties keep it
    let inc = curP ? scored[scored.length - 1] : null;
    scored.sort((a, b) => b.v - a.v);
    let bestP = scored[0].P, bv = scored[0].v;
    if (inc && bv < inc.v + MARGIN) { bestP = inc.P; bv = inc.v; }
    let best = planM;
    for (const m of macros(s, R)) {
      for (const { P } of scored.slice(0, TOP)) {
        const v = evalPair(m, P);
        if (v > bv + MARGIN) { bv = v; best = m; bestP = P; }
      }
    }
    // freeze relative timings: the adopted plan keeps its absolute times from now on
    if (bestP !== curP) bestP = { ...bestP, digAt: { ...bestP.digAt } };
    st.decisions++;
    const kNew = best.k === 'plan' ? 'plan:' + bestP.tag : `${best.k}${best.c}`;
    if (kNew !== st.lastKey) { if (st.lastKey) { st.changes++; st.gaps.push(s.t - st.lastChangeT); } st.lastChangeT = s.t; st.lastKey = kNew; }
    st.kinds[best.k] = (st.kinds[best.k] || 0) + 1;
    cur = best; curP = bestP; until = s.tick + D; sig = eventSig(s);
  }

  // what the player is doing, read from the input and the board: dig c / defend c / feed <gate> / pop / travel
  const act = { key: '', mode: '', t: 0, mt: 0, cand: '', candT: 0, mcand: '', mcandT: 0, gaps: [], modeGaps: [], endGaps: [], endTicks: { feed20: 0, feed99: 0, feed999: 0, defend: 0, dig: 0, other: 0 }, endT0: null };
  function track(s, inp) {
    const c = corridorOf(inp.x);
    let key, mode;
    if (inp.pop) { key = 'pop'; mode = 'pop'; }
    else if (c < 0) { key = 'travel'; mode = 'travel'; }
    else if (s.sq[c] > 0) { key = 'def' + c; mode = 'defend'; }
    else if (s.plug[c] > 0) { key = 'dig' + c; mode = 'dig'; }
    else { key = 'feed' + s.type[c]; mode = 'feed'; }
    const allOpen = s.plug[0] === 0 && s.plug[2] === 0;
    if (allOpen && act.endT0 == null) act.endT0 = s.t;
    // debounced: a new activity counts once it has lasted 0.3 s (flips at a full ring do not count as decisions)
    if (key !== act.cand) { act.cand = key; act.candT = s.t; }
    if (act.cand !== act.key && s.t - act.candT >= 0.3) { if (act.key) { act.gaps.push(act.candT - act.t); if (allOpen) act.endGaps.push(act.candT - act.t); } act.key = act.cand; act.t = act.candT; }
    if (mode !== act.mcand) { act.mcand = mode; act.mcandT = s.t; }
    if (act.mcand !== act.mode && s.t - act.mcandT >= 0.3) { if (act.mode) act.modeGaps.push(act.mcandT - act.mt); act.mode = act.mcand; act.mt = act.mcandT; }
    if (allOpen) {
      const e = act.endTicks;
      if (mode === 'feed') e[['feed99', 'feed20', 'feed999'][s.type[c]]]++; else if (mode === 'defend') e.defend++; else if (mode === 'dig') e.dig++; else e.other++;
    }
  }
  // endgame hand-over (diagnostic): once both plugs are open, play the plain ring-topping brain instead
  const endBrain = opts.endgame === 'topup' ? { ...DEFAULT, digOrder: [], defend: 'always', pop: 'full', popAim: 'here' } : null;
  const endMem = newMem();

  return {
    name,
    act(s) {
      if (endBrain && s.plug[0] === 0 && s.plug[2] === 0) return brainAct(s, endMem, endBrain);
      if (!cur || s.tick >= until || eventSig(s) !== sig) decide(s);
      const inp = macroInput(s, cur, curP, mem);
      track(s, inp);
      return inp;
    },
    stats: () => ({ decisions: st.decisions, changes: st.changes, gaps: st.gaps, rollouts: st.rollouts, kinds: st.kinds,
      actGaps: act.gaps, modeGaps: act.modeGaps, endGaps: act.endGaps, endTicks: act.endTicks, endT0: act.endT0 }),
  };
}
