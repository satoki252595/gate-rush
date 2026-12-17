// Gate Rush v3 - aggregation helpers for result arrays.
export const mean = (a, f = (x) => x) => (a.length ? a.reduce((x, y) => x + f(y), 0) / a.length : NaN);
export function quant(a, q) { const b = a.filter((x) => x != null && Number.isFinite(x)).sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(q * b.length))] : null; }
export const median = (a) => quant(a, 0.5);

export function agg(rs) {
  const w = rs.filter((r) => r.win);
  const l = rs.filter((r) => !r.win);
  return {
    n: rs.length, win: w.length / rs.length,
    tMed: median(rs.map((r) => r.time)), tWinMed: median(w.map((r) => r.time)), tWinMax: w.length ? Math.max(...w.map((r) => r.time)) : null,
    tMax: Math.max(...rs.map((r) => r.time)), tLossMin: l.length ? Math.min(...l.map((r) => r.time)) : null,
    timeouts: rs.filter((r) => r.reason === 'timeout').length,
    over90: rs.filter((r) => r.time > 90).length,
    A: median(rs.map((r) => r.A)), Awin: median(w.map((r) => r.A)),
    gateShare: mean(rs, (r) => r.gateShare),
    x20: median(rs.map((r) => r.first.x20)), x99: median(rs.map((r) => r.first.x99)), x999: median(rs.map((r) => r.first.x999)),
    seized: mean(rs, (r) => r.seized), pops: mean(rs, (r) => r.pops), stars: mean(rs, (r) => r.stars),
    star3: rs.filter((r) => r.stars === 3).length / rs.length, inPar: rs.filter((r) => r.inPar).length / rs.length,
    redLeft: median(l.map((r) => r.redLeft)),
  };
}

const f = (v, d = 1, w = 6) => (v == null || !Number.isFinite(v) ? '-' : v.toFixed(d)).padStart(w);
export const HEAD = 'bot'.padEnd(26) + '  win%' + '  tMed' + '  tWin' + ' lossMin' + '  tMax' + '   >90' + '   A_med' + ' gate%' + '   x20' + '   x99' + '  x999' + ' seiz' + ' pops' + ' star';
export function line(name, a) {
  return name.padEnd(26) + f(100 * a.win, 0) + f(a.tMed) + f(a.tWinMed) + f(a.tLossMin, 1, 8) + f(a.tMax) + String(a.over90).padStart(6) + String(Math.round(a.A ?? 0)).padStart(8) +
    f(100 * a.gateShare, 0) + f(a.x20) + f(a.x99) + f(a.x999) + f(a.seized, 2, 5) + f(a.pops, 2, 5) + f(a.stars, 2, 5);
}
