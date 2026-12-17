// Gate Rush v3 - the attackers' bots (ported from p1b/attack-golden-gate/sim3/attack.js), the REPORTED rows of P1c:
//   A. clock schedules: open loop; read only time (the glow clock as the attacker guesses it, the swing clock), "plug
//      gone" and "FEVER full". P1c widens the sampler to the irregular clock (periods 4-7 s, first burn 3-8 s).
//   B. the author's open-loop schedules made type aware (stage 2: the swing is a fixed clock a script may know).
//   C. small rules: TINY (dig x99 at t0, defend always|big, feed by ratio|count|biggest|top-up, pop at plug|here,
//      glow no|first) and the chase family (chase the glow, dig x99, pop at the plug).
// Counts in bodies are BASE units x s.sc.
import { CX, corridorOf, meterFull, isOpen } from './sim.js';
import { inFlight, corrOfType, capOf, nOf } from './brain.js';
import { allSchedules } from './scripts.js';

const fire = (c, pop = false) => ({ touch: true, x: CX[c], pop });
const here = (s) => { const c = corridorOf(s.cx); return c >= 0 ? c : 1; };
const fullQ = (s, c) => s.q[c] + inFlight(s, c) >= capOf(s, c);

function popStep(s, aimPlug) {
  if (!meterFull(s)) return null;
  if (aimPlug) {
    const r = corrOfType(s, 2);
    const tc = s.plug[r] > 0 ? r : s.plug[0] > 0 ? 0 : -1;
    if (tc >= 0) return here(s) === tc && corridorOf(s.cx) === tc ? fire(tc, true) : fire(tc);
  }
  return fire(here(s), true);
}
// the glow as a glow-reading rule sees it: the burning corridor, else the flickering one within 1.1 s
function glowSeen(s) {
  if (!s.p.glow) return -1;
  const tick = s.tick;
  if (s.glC >= 0 && s.glEnd - tick > s.K.FLIGHT) return s.glC;
  if (s.glNC >= 0 && s.glNT - tick <= 33 && s.glNT - tick <= Math.round(s.p.glow.tele * 30)) return s.glNC;
  return -1;
}

// ---------- A. CLOCK schedules ----------
// G: { t1, ta (type aware), f0, P, lead, k0, route, post, ph3, pop, cyc:[a,b], c }
export function clockAct(s, mem, G) {
  const gate = (g) => (G.ta ? corrOfType(s, g) : g);
  const full = meterFull(s);
  const popOK = G.pop !== 'never';
  const slot = (t) => Math.floor((t + G.lead - G.f0) / G.P);
  if (s.t < G.t1) return fire(gate(1), full && popOK);
  if (s.plug[0] > 0) return fire(0, false);
  if (mem.nOpen99 === undefined) mem.nOpen99 = slot(s.t);
  if (s.plug[2] > 0) {
    if (G.route === 'fever' && full) return here(s) === 2 ? fire(2, true) : fire(2);
    if (G.route.startsWith('s') && s.t >= Number(G.route.slice(1))) return fire(2);
    const n = slot(s.t);
    if (n < 0) return fire(gate(1), full && popOK && G.route !== 'fever');
    const k = n - mem.nOpen99;
    const g = k < G.k0 ? 1 : (k - G.k0) % 2 === 0 ? 0 : 1;
    return fire(gate(g), full && popOK && G.route !== 'fever');
  }
  if (mem.nOpen999 === undefined) mem.nOpen999 = slot(s.t);
  const n = slot(s.t);
  if (G.post === 'cyc') {
    const [a, b] = G.cyc, per = G.c + a + b, ph = (s.t - (mem.t1 ??= s.t)) % per;
    return fire(gate(ph < G.c ? 2 : ph < G.c + a ? 0 : 1), full && popOK);
  }
  const pat = G.post === 'clock3' ? [2, 0, 1] : G.post === 'clock4' ? [2, 0, 2, 1] : [2, 2, 0, 1];
  const k = Math.max(0, n - mem.nOpen999) + G.ph3;
  return fire(gate(pat[k % pat.length]), full && popOK);
}

function mul(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// deterministic sampler of the clock grammar. P1c: periods and first burns cover the irregular clock (mean ~6 s)
export function sampleClock(n, seed = 1) {
  const r = mul(seed), pick = (a) => a[Math.floor(r() * a.length)];
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      t1: pick([0, 2, 4, 6, 10]), ta: pick([true, false]), f0: pick([3, 4, 5, 6, 7, 8]), P: pick([4.0, 4.5, 5.0, 5.5, 5.75, 6.0, 6.5, 7.0]), lead: pick([0.2, 0.5, 0.8, 1.1]),
      k0: pick([0, 1, 2]), route: pick(['fever', 'fever', 's20', 's30', 's40']), post: pick(['clock3', 'clock4', 'clock4b', 'cyc']), ph3: pick([0, 1, 2, 3]),
      pop: pick(['plug', 'plug', 'never']), cyc: pick([[1, 2], [1.5, 2], [2, 3], [2, 1.5], [1, 1], [3, 3]]), c: pick([0.8, 1.5, 3]),
    });
  }
  return out;
}

// ---------- B. author's schedules, type aware ----------
export function typeSchedAct(s, mem, G) {
  const gc = (g) => corrOfType(s, g);
  const full = meterFull(s);
  if (s.t < G.t1) return fire(gc(1), full && G.pop !== 'never');
  if (s.plug[0] > 0) return fire(0);
  if (s.plug[2] > 0) {
    if (G.route === 'fever' && full) return here(s) === 2 ? fire(2, true) : fire(2);
    if (G.route.startsWith('s') && s.t >= Number(G.route.slice(1))) return fire(2);
    const [a, b] = G.cyc, per = a + b, ph = (s.t - (mem.t0 ??= s.t)) % per;
    return fire(gc(ph < a ? 0 : 1), full && G.pop !== 'never' && G.route !== 'fever');
  }
  const [a, b] = G.cyc, per = G.c + a + b, ph = (s.t - (mem.t1 ??= s.t)) % per;
  return fire(gc(ph < G.c ? 2 : ph < G.c + a ? 0 : 1), full && G.pop !== 'never');
}
export const typeScheds = () => allSchedules().map((x) => x.G);

// ---------- C. small rules ----------
/** chase gold, dig x99 first, pop at the plug, (optionally answer squads), else x20 (or the emptiest ring) */
export const chaseDigPop = (def, fallbackRings = false) => () => ({
  name: 'chase-dig-pop' + (def ? '-def' : '') + (fallbackRings ? '-rings' : ''),
  act: (s) => {
    const p = popStep(s, true); if (p) return p;
    if (def) { let dc = -1; for (let c = 0; c < 3; c++) if (s.sq[c] > 0 && (dc < 0 || s.sqT[c] > s.sqT[dc])) dc = c; if (dc >= 0) return fire(dc); }
    if (s.plug[0] > 0) return fire(0);
    const c = glowSeen(s);
    if (c >= 0 && isOpen(s, c) && s.sq[c] === 0 && !fullQ(s, c)) return fire(c);
    if (fallbackRings) {
      let best = -1, bv = 2;
      for (let k = 0; k < 3; k++) { if (!isOpen(s, k) || s.sq[k] > 0) continue; const v = (s.q[k] + inFlight(s, k)) / capOf(s, k); if (v < bv) { bv = v; best = k; } }
      return fire(best >= 0 ? best : 1);
    }
    return fire(corrOfType(s, 1));
  },
});

/** TINY: dig x99 at t0; defend (always|big); feed (emptiest ratio | emptiest count | biggest non-full | top-up);
 *  pop at the plug or where it is; glow: no | first (go to the glow before feeding) */
export const tiny = (o) => () => ({
  name: `tiny:${o.feed}|def:${o.def}|dig${o.dig}|pop:${o.pop}|glow:${o.glow || 'no'}`,
  act: (s) => {
    const p = popStep(s, o.pop === 'plug'); if (p) return p;
    let dc = -1;
    for (let c = 0; c < 3; c++) if (s.sq[c] > 0 && (o.def === 'always' || nOf(s, c) >= 99) && (dc < 0 || s.sqT[c] > s.sqT[dc])) dc = c;
    if (dc >= 0) return fire(dc);
    if (o.glow === 'first') { const c = glowSeen(s); if (c >= 0 && isOpen(s, c) && s.sq[c] === 0 && !fullQ(s, c)) return fire(c); }
    if (s.plug[0] > 0 && s.t >= o.dig) return fire(0);
    const open = [0, 1, 2].filter((c) => isOpen(s, c) && s.sq[c] === 0 && !fullQ(s, c));
    if (!open.length) return fire(1);
    const qf = (c) => s.q[c] + inFlight(s, c);
    if (o.feed === 'ratio') return fire(open.reduce((b, c) => (qf(c) / capOf(s, c) < qf(b) / capOf(s, b) ? c : b)));
    if (o.feed === 'count') return fire(open.reduce((b, c) => (qf(c) < qf(b) ? c : b)));
    if (o.feed === 'biggest') return fire(open.reduce((b, c) => (nOf(s, c) > nOf(s, b) ? c : b)));
    for (const [g, lo] of [[2, 4], [0, 5]]) { const c = corrOfType(s, g); if (open.includes(c) && qf(c) <= lo * s.sc) return fire(c); }
    const c1 = corrOfType(s, 1);
    return fire(open.includes(c1) ? c1 : open[0]);
  },
});
export const TINY = [];
for (const feed of ['ratio', 'count', 'biggest', 'topup']) for (const def of ['always', 'big']) for (const dig of [0, 6]) for (const pop of ['plug', 'here']) for (const glow of ['no', 'first'])
  TINY.push({ feed, def, dig, pop, glow });

export const ATK = {
  'chase-dig-pop': chaseDigPop(false), 'chase-dig-pop-def': chaseDigPop(true), 'chase-dig-pop-def-rings': chaseDigPop(true, true),
};
export function atkFactory(spec) {
  if (spec.name === 'tiny') return tiny(spec.o);
  if (spec.name === 'clock') return () => { const mem = {}; return { name: 'clock', act: (s) => clockAct(s, mem, spec.G) }; };
  if (spec.name === 'typesched') return () => { const mem = {}; return { name: 'typesched', act: (s) => typeSchedAct(s, mem, spec.G) }; };
  return ATK[spec.name];
}
