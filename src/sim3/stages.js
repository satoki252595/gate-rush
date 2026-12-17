// Gate Rush v3 ("Tsunami") - stage data for the headless sim (stages 1-3).
// Every number here is a tuning value. DIRECTION 2.3 / 2.6 start values are noted where a value moved;
// the tuning log is src/sim3/TUNING.md.
//
// Corridors: 0 = left, 1 = centre, 2 = right. The gate ROW (types) is x99 left, x20 centre, x999 right
// (DIRECTION 1.4: the v1 picture, never swapped at random). Stage 2 swings the x20 and x99 arches.
//
// Fields
//   R0        red start (courtyard, int)          rho      reinforcements per s, for the first rhoT s
//   guard     the armoured last reds (count)       arm      Arm of the guard factor G = min(1, (A/Arm)^2)
//   plug      plug HP per corridor (bodies), +-plugVar per attempt (seeded)
//   sortie    { first: [lo,hi] s of the first strike, every: [lo,hi] s between strikes, squad: [lo,hi], warn: s }
//   swing     stage 2 only: { every: s, flash: s } x20 / x99 arches swap the left and centre corridors
//   par       par time for the third star (set from the planner median x 1.15, see TUNING.md)

export const STAGES = {
  1: {
    id: 1, name: 'Snow Break',
    R0: 2400, rho: 6, rhoT: 60, guard: 0, arm: 0,
    plug: [36, 0, 100], plugVar: 0.12,
    sortie: { first: [15, 18], every: [10, 14], squad: [20, 36], warn: 3 },
    par: 80,
  },
  2: {
    id: 2, name: 'Swinging Gates',
    R0: 2900, rho: 7, rhoT: 60, guard: 0, arm: 0,
    plug: [40, 0, 100], plugVar: 0.12,
    sortie: { first: [15, 18], every: [10, 14], squad: [22, 38], warn: 3 },
    swing: { every: 12, flash: 2 },
    par: 80,
  },
  3: {
    id: 3, name: "Giants' Gate",
    R0: 3400, rho: 8, rhoT: 60, guard: 700, arm: 13000,
    plug: [40, 0, 110], plugVar: 0.12,
    sortie: { first: [14, 17], every: [9, 13], squad: [24, 40], warn: 3 },
    par: 85,
  },
};

export const STAGE_IDS = [1, 2, 3];
