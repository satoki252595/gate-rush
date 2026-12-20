// Gate Rush v3 - the fixed-script grammar (DIRECTION 6.2 "best fixed script over all orders x thresholds").
// A fixed script is the brain with every board-reading choice frozen to one rule: an open-loop dig order and dig
// times, one x999 route, one defend reflex, one FEVER rule, one feeder, one front threshold. It may read what any
// script needs to execute itself (is the plug gone, is FEVER full, is a squad standing, are the rings low), but it
// never weighs one situation against another. Enumerated in full; nothing is sampled.

export const GRAMMAR = {
  feeder: ['topup', 'rotate'],
  order: ['99-999', '999-99'],                  // which plug is dug first when both are dug by stream
  dig0: [0, 4, 8, 12, 16, 24, null],            // start digging x99 at t (s); null = never
  x999: ['s+0', 's20', 's30', 's40', 'fever', 'never'], // dig x999 by stream right after x99 / from t; FEVER blast; never
  defend: ['never', 'always', 'always+3', 'big'],
  pop: ['plug', 'here', 'never'],               // pop FEVER when full: walk to the plug first / where it is / never
  digMinF: [0, 0.35],                           // only start digging while the front is above this
  digQuiet: [false, true],                      // only start a dig while no squad stands and no horn is up
};

export function scriptParams(g) {
  const P = {
    feeder: g.feeder, digMinF: g.digMinF, digQuiet: g.digQuiet,
    defend: g.defend === 'always+3' ? 'always' : g.defend, defDelay: g.defend === 'always+3' ? 3 : 0,
    pop: g.pop === 'never' ? 'never' : 'full', popAim: g.pop === 'plug' ? 'plug' : 'here',
    digGuard: 2,
  };
  const order = [];
  const at = {};
  if (g.dig0 != null) { order.push(0); at[0] = g.dig0; }
  if (g.x999.startsWith('s')) {
    order.push(2);
    at[2] = g.x999 === 's+0' ? 0 : Number(g.x999.slice(1));
    P.x999 = 'stream';
  } else P.x999 = g.x999;
  if (g.order === '999-99') order.reverse();
  P.digOrder = order; P.digAt = at;
  return P;
}

// ---- open-loop schedules (the judge's "memorisable script that never reads the horn or the rings") ----
// x20 until t1, dig the left plug until it is gone, then cycle (x99 a s, x20 b s); x999 route: dig it by stream from
// t2 until gone / pop FEVER at its plug when the meter is full / never; then cycle (x999 c s, x99 a s, x20 b s).
// Its bodies hit whatever stands in the corridor (a squad takes them). It reads only: plug gone, FEVER full.
export const SCHED = {
  t1: [0, 3, 6, 10, 15],
  cyc: [[1, 2], [1.5, 2], [2, 3], [1, 4], [2, 1.5], [1, 1], [3, 3], [4, 2]], // the last three added for the golden gate
  route: ['s20', 's30', 's40', 'fever', 'never'],
  c: [0.8, 1.5, 3],
  pop: ['plug', 'never'],
};
const CXS = [-4.3, 0, 4.3];
export function schedAct(s, mem, G) {
  const fire = (c, pop = false) => ({ touch: true, x: CXS[c], pop });
  const full = s.feverT === 0 && s.mg[0] + s.mg[1] + s.mg[2] >= s.FILL;
  const here = Math.abs(s.cx - CXS[2]) < 1 ? 2 : Math.abs(s.cx - CXS[0]) < 1 ? 0 : 1;
  if (s.t < G.t1) return fire(1, full && G.pop !== 'never');
  if (s.plug[0] > 0) return fire(0);
  if (s.plug[2] > 0) {
    if (G.route === 'fever' && full) return here === 2 ? fire(2, true) : fire(2);
    if (G.route.startsWith('s') && s.t >= Number(G.route.slice(1))) return fire(2);
    const [a, b] = G.cyc, per = a + b, ph = (s.t - (mem.t0 ??= s.t)) % per;
    return fire(ph < a ? 0 : 1, full && G.pop !== 'never' && G.route !== 'fever');
  }
  const [a, b] = G.cyc, per = G.c + a + b, ph = (s.t - (mem.t1 ??= s.t)) % per;
  return fire(ph < G.c ? 2 : ph < G.c + a ? 0 : 1, full && G.pop !== 'never');
}
export function allSchedules() {
  const out = [];
  for (const t1 of SCHED.t1) for (const cyc of SCHED.cyc) for (const route of SCHED.route) for (const c of SCHED.c) for (const pop of SCHED.pop) {
    if (route === 'fever' && pop === 'never') continue;
    out.push({ id: `sched x20<${t1}|cyc${cyc.join('/')}|x999:${route}|c${c}|pop:${pop}`, G: { t1, cyc, route, c, pop } });
  }
  return out;
}

export function allScripts() {
  const out = [];
  const G = GRAMMAR;
  for (const feeder of G.feeder) for (const ord of G.order) for (const dig0 of G.dig0) for (const x999 of G.x999) for (const defend of G.defend)
    for (const pop of G.pop) for (const digMinF of G.digMinF) for (const digQuiet of G.digQuiet) {
      // a script that never pops FEVER cannot use the FEVER route: skip that dead combination
      if (x999 === 'fever' && pop !== 'plug') continue;
      if (digQuiet && dig0 == null && !x999.startsWith('s')) continue; // nothing to dig: the flag is moot
      if (ord === '999-99' && (dig0 == null || !x999.startsWith('s'))) continue; // order only matters when both are dug
      const g = { feeder, order: ord, dig0, x999, defend, pop, digMinF, digQuiet };
      out.push({ id: `${feeder}|${ord === '999-99' ? 'x999first|' : ''}x99@${dig0 ?? 'never'}|x999:${x999}|def:${defend}|pop:${pop}|minF${digMinF}${digQuiet ? '|quiet' : ''}`, g, P: scriptParams(g) });
    }
  return out;
}
