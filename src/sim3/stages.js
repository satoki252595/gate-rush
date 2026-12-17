// Gate Rush v3 ("Tsunami") - stage data for the headless sim (stages 1-3).
// Every number here is a tuning value. DIRECTION 2.3 / 2.6 start values are noted where a value moved;
// the tuning log is src/sim3/TUNING.md.
//
// Corridors: 0 = left, 1 = centre, 2 = right. The gate ROW (types) is x99 left, x20 centre, x999 right
// (DIRECTION 1.4: the v1 picture, never swapped at random). Stage 2 swings the x20 and x99 arches.
//
// Fields
//   R0        red start (courtyard, int; includes the guard)   rho  reinforcements per s, for the first rhoT s
//   Fr        red frontage of this courtyard (DIRECTION 2.3 global Fr 180; per stage here)
//   guard     the armoured last reds (count)       arm      Arm of the guard factor G = min(1, (A/Arm)^2)
//   plug      plug HP per corridor (bodies), +-plugVar per attempt (seeded)
//   sortie    { first: [lo,hi] s of the first strike, every: [lo,hi] s between strikes, squad: [lo,hi], warn: s }
//   swing     stage 2 only: { every: s } x20 / x99 arches swap the left and centre corridors
//   par       par time for the third star: the planner's median x 1.15 (rounded), see TUNING.md

export const STAGES = {
  1: {
    id: 1, name: 'Snow Break',
    R0: 6000, rho: 6, rhoT: 60, Fr: 220, guard: 0, arm: 0,                   // start: R0 2400, Fr 180
    plug: [36, 0, 160], plugVar: 0.12,                                        // start: x999 plug 100
    sortie: { first: [15, 18], every: [10, 14], squad: [20, 36], warn: 3 },
    par: 70,
  },
  2: {
    id: 2, name: 'Swinging Gates',
    R0: 7000, rho: 7, rhoT: 60, Fr: 230, guard: 0, arm: 0,
    plug: [40, 0, 160], plugVar: 0.12,
    sortie: { first: [15, 18], every: [10, 14], squad: [22, 38], warn: 3 },
    swing: { every: 12 },
    par: 72,
  },
  3: {
    id: 3, name: "Giants' Gate",
    R0: 5500, rho: 7, rhoT: 60, Fr: 215, guard: 2400, arm: 26000,             // start: R0 ~2400-3400, guard 700, Arm 13000
    plug: [44, 0, 150], plugVar: 0.12,
    sortie: { first: [14, 17], every: [11, 15], squad: [18, 34], warn: 3 },
    par: 75,
  },
};

export const STAGE_IDS = [1, 2, 3];
