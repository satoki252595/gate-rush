// Gate Rush: Snow Line - per-stage data tables (TUNED values; see README "what I changed").
// Lane index 0..3 = L1..L4. Lane centre = -4.5 + 3*i.
// `design` fields in comments show the original GDD v3 value where I changed it.

export const STAGES = {
  1: {
    id: 1, name: 'Meadow',
    m0: [420, 700, 460, 420],
    N: [3, 6, 4, 3],
    gateType: 'plain',
    walls: [[], [], [], []],
    jp: { lane: 2, M: 20, ch: 6, z: 9.0 },
    vr: 0.42, ts: 30, tr: 62, cap: 140, par: 52, q: 18,
    startX: -1.5, autoFire: 1.5, boss: [],
  },
  2: {
    id: 2, name: 'Pine Forest',
    m0: [363, 440, 1210, 363],
    N: [3, 4, 4, 3],
    gateType: 'plain',
    walls: [[], [], [{ hp: 120, z: 7.6 }], []],
    jp: { lane: 2, M: 20, ch: 28, z: 9.0 },
    vr: 0.47, ts: 34, tr: 64, cap: 140, par: 58, q: 28,
    startX: -1.5, autoFire: 0, boss: [], pickMass: 1.05,          // v2 r1: 1.12 -> 1.05 (now only for the unshipped CI picks)
    tempo: { t0: 22, wall0: 1.0, per: [12, 18], ann: 3, ramp: 1, fade: 8, vec: [2.8, 1.0, 0.5, 0.15], band: [0.85, 1.15] },
    ls: { line: 8, push: 3, dmg: 1.5, slow: 0.3, need: 0.75, decay: 2, grace: 2, bleed: 0.4, entry: 0, cool: 8, dug: 1 },
  },
  3: {
    id: 3, name: 'Ice Cave',
    m0: [540, 1560, 600, 540],
    N: [4, 5, 4, 4],
    gateType: 'split', split: [1, -1, 1, -1],   // +1 = good half on the right; zig-zag R,L,R,L
    walls: [[], [{ hp: 240, z: 7.6 }], [], []],
    jp: { lane: 1, M: 99, ch: 9, z: 9.0 },       // design: 6 ch on a 900 lane (66% of lane); now 9 ch on a 1560 lane (57%)
    vr: 0.41, ts: 36, tr: 70, cap: 150, par: 64, q: 39,  // v2 r1 casual wall fix: vr 0.47 -> 0.41, tr 66 -> 70
    startX: -1.5, autoFire: 0, boss: [], pickMass: 1.05,          // v2 r1: 1.12 -> 1.05 (now only for the unshipped CI picks)
    tempo: { t0: 8, per: [12, 18], ann: 3, ramp: 1, fade: 8, vec: [3.5, 1.0, 0.45, 0.1], band: [0.85, 1.15] },
    ls: { line: 8, push: 3, dmg: 2, slow: 0.3, need: 0.6, decay: 2, grace: 2, bleed: 0.4, entry: 0, cool: 8, dug: 1 },
  },
  4: {
    id: 4, name: 'Aurora Night',
    m0: [479, 756, 1575, 479],
    N: [4, 6, 5, 4],
    gateType: 'moving',
    moving: { amp: 0.8, hw: 0.7, periods: [4.5, 4.0, 5.0, 4.5], phases: [0, 1, 2, 3] },
    walls: [[], [], [{ hp: 150, z: 7.2 }, { hp: 150, z: 8.2 }], []], // design 180+180
    jp: { lane: 2, M: 99, ch: 8, z: 9.4 },        // design: 4 ch = 396 vs 360 HP of walls (ratio 1.1); now 8 ch = 792 vs 300 HP
    vr: 0.42, ts: 38, tr: 70, cap: 170, par: 68, q: 40,  // v2 r1 casual wall fix: vr 0.47 -> 0.42
    startX: -1.5, autoFire: 0, boss: [], pickMass: 1.04,          // v2 r1: 1.08 -> 1.04 (now only for the unshipped CI picks)
    tempo: { t0: 8, per: [12, 18], ann: 3, ramp: 1, fade: 8, vec: [3.5, 1.0, 0.45, 0.1], band: [0.85, 1.15] },
    ls: { line: 8, push: 3, dmg: 1.5, slow: 0.3, need: 0.75, decay: 2, grace: 2, bleed: 0.4, entry: 1, cool: 8, dug: 1 },
  },
  5: {
    id: 5, name: 'Red Fortress',
    m0: [384, 1700, 768, 384],
    N: [4, 6, 5, 4],
    gateType: 'plain',
    walls: [[], [{ hp: 200, z: 7.2 }, { hp: 200, z: 8.2 }], [], []],
    jp: { lane: 1, M: 999, ch: 1, z: 9.4 },
    vr: 0.43, ts: 40, tr: 69, cap: 190, par: 84, q: 43,
    startX: -1.5, autoFire: 0, boss: [1, 2], regen: 12, pickMass: 1.02, // (now only for the unshipped CI picks)
    tempo: { t0: 8, per: [12, 18], ann: 3, ramp: 1, fade: 8, vec: [3.5, 1.0, 0.45, 0.1], band: [0.85, 1.15] },
    ls: { line: 7.5, push: 3, dmg: 1.5, slow: 0.3, need: 0.75, decay: 2, grace: 2, bleed: 0.4, entry: 1, cool: 8, dug: 1 },
  },
};

export const PICKS = ['rapid', 'thick', 'frost', 'slow', 'sharp', 'lucky'];

