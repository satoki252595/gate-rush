// Front-feel metrics (P1d), computed from the per-run front telemetry (result.frontTrace: f at 2 Hz, sample i at
// t = (i + 1) * 0.5 s). Definitions (the director's lines, made measurable):
//   below      share of a run with the red edge below the gate row (f < OVERRUN): median over WINS <= 10%
//   belowEnd   a win has a sample below the gate row in its last 10 s: share of wins (must be 0: "never")
//   afterX99   per run, the median f from the first x99 emission to the end; median over wins >= 0.45
//   after10    per x999 opening / FEVER pop, the highest f within the next 10 s; median over those events >= 0.6
//   atEnd      f when the last red falls (wins); median >= 0.85
//   still      per run, the longest stretch with f inside a 0.02 band ("sits still"); p90 over runs <= 8 s
//   slide      per loss, the time from the last sample at or above the gate row to the loss; p10 over losses >= 8 s
//   lossMin    earliest loss (s); >= 25 s
import { median, quant } from './agg.js';

const DTS = 0.5;
const tOf = (i) => (i + 1) * DTS;

export function stillMax(tr) {
  let best = 0, i0 = 0, lo = Infinity, hi = -Infinity;
  for (let i = 0; i < tr.length; i++) {
    lo = Math.min(lo, tr[i]); hi = Math.max(hi, tr[i]);
    while (hi - lo > 0.02 && i0 < i) {
      i0++;
      lo = Infinity; hi = -Infinity;
      for (let j = i0; j <= i; j++) { lo = Math.min(lo, tr[j]); hi = Math.max(hi, tr[j]); }
    }
    best = Math.max(best, (i - i0) * DTS);
  }
  return best;
}

export function frontMetrics(rs, ovr = 0.3) {
  const wins = rs.filter((r) => r.win && r.frontTrace), losses = rs.filter((r) => !r.win && r.frontTrace);
  const below = wins.map((r) => r.frontBelowShare);
  const belowEnd = wins.filter((r) => r.frontTrace.some((f, i) => f < ovr && tOf(i) > r.time - 10)).length;
  const afterX99 = wins.filter((r) => r.first.x99 != null).map((r) => median(r.frontTrace.filter((f, i) => tOf(i) >= r.first.x99)));
  const ev = [];
  for (const r of rs) {
    if (!r.frontTrace) continue;
    const ts = [...(r.first.x999 != null ? [r.first.x999] : []), ...(r.popT || [])];
    for (const te of ts) {
      const w = r.frontTrace.filter((f, i) => tOf(i) >= te && tOf(i) <= te + 10);
      if (w.length) ev.push(Math.max(...w));
    }
  }
  const atEnd = wins.map((r) => r.frontEnd);
  const still = rs.filter((r) => r.frontTrace).map((r) => stillMax(r.frontTrace));
  const slide = losses.filter((r) => r.reason === 'front').map((r) => {
    let last = -1;
    for (let i = r.frontTrace.length - 1; i >= 0; i--) if (r.frontTrace[i] >= ovr) { last = i; break; }
    return last < 0 ? r.time : r.time - tOf(last);
  });
  const lossMin = losses.length ? Math.min(...losses.map((r) => r.time)) : null;
  return {
    wins: wins.length, n: rs.length,
    below: median(below), belowP90: quant(below, 0.9), belowEnd: wins.length ? belowEnd / wins.length : 0,
    afterX99: median(afterX99), after10: median(ev), atEnd: median(atEnd),
    still: median(still), stillP90: quant(still, 0.9), stillMax: still.length ? Math.max(...still) : null,
    slide: median(slide), slideP10: quant(slide, 0.1), slideMin: slide.length ? Math.min(...slide) : null, lossMin,
    at30: median(rs.map((r) => r.frontAt30).filter((x) => x != null)), at60: median(rs.map((r) => r.frontAt60).filter((x) => x != null)),
  };
}

// the director's front-feel lines for a set of human-model runs: [name, value text, ok]
export function frontLines(m, mLoss) {
  const f2 = (x) => (x == null || !Number.isFinite(x) ? '-' : x.toFixed(2));
  const pc = (x) => (x == null || !Number.isFinite(x) ? '-' : (100 * x).toFixed(0) + '%');
  return [
    ['below the gate row, median share of a win (p90)', `${pc(m.below)} (${pc(m.belowP90)})`, m.below <= 0.1, '<= 10%'],
    ['wins with the line below the gate row in their last 10 s', pc(m.belowEnd), m.belowEnd === 0, 'none', 100 * m.belowEnd],
    ['median front once x99 is open (wins)', f2(m.afterX99), m.afterX99 >= 0.45, '>= 0.45'],
    ['highest front within 10 s of x999 opening or a FEVER pop (median)', f2(m.after10), m.after10 >= 0.6, '>= 0.6', m.after10],
    ['front when the last red falls (median)', f2(m.atEnd), m.atEnd >= 0.85, '>= 0.85'],
    ['longest still stretch (front inside 0.02), p90 of runs (max)', `${f2(m.stillP90)} s (${f2(m.stillMax)} s)`, m.stillP90 <= 8, '<= 8 s', m.stillP90],
    ['losses: slide from the gate row to the fort, p10 (min)', mLoss.slideP10 == null ? 'no losses' : `${f2(mLoss.slideP10)} s (${f2(mLoss.slideMin)} s)`, mLoss.slideP10 == null || mLoss.slideP10 >= 8, '>= 8 s'],
  ];
}
