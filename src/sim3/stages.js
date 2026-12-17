// Gate Rush v3 ("Tsunami") - stage data for the headless sim (stages 1-3), P1c tuned values.
// Values are in BASE units (the P1 6 bodies/s game); createStage multiplies every body count by K.SCALE (3):
// R0, rho, Fr, guard, arm, plug HP, squad sizes (and K.FEVER_FILL). Tuning log: src/sim3/TUNING.md (P1c section).
//
// Corridors: 0 = left, 1 = centre, 2 = right. The gate ROW (types) is x99 left, x20 centre, x999 right
// (DIRECTION 1.4: the v1 picture, never swapped at random). Stage 2 swings the x20 and x99 arches.
//
// Fields
//   R0        red start (courtyard, incl. the guard)   rho  reinforcements per s, for the first rhoT s
//   Fr        red frontage of this courtyard            guard / arm   armoured last reds and Arm of G = min(1, (A/Arm)^2)
//   plug      plug HP per corridor (bodies), +-plugVar per attempt (seeded)
//   sortie    { first: [lo,hi] s of the first strike, every: [lo,hi] s between strikes, squad: [lo,hi], warn: s }
//   swing     stage 2 only: { every: s } x20 / x99 arches swap the left and centre corridors
//   glow      golden gate { first: [lo,hi] s of the first burn, len: s burning, tele: s flicker before a burn,
//             gap: [lo,hi] s between a burn's end and the next burn, mult: gold body worth, open: only open gates glow }
//   goldStar  third star "gold rush": share of landed bodies that were gold (calibrated per stage on pick seeds)
//   K         constant overrides for this stage only (e.g. FEVER_FILL)

// RULES-v2 2.1 "change to prove": an irregular glow clock with quiet windows; P1c round 1: mult 3 -> 4
export const GLOW = { first: [3, 8], len: 3, tele: 3, gap: [1.5, 4], mult: 4, open: true };

export const STAGES = {
  1: {
    id: 1, name: 'Snow Break',
    R0: 32000, rho: 16, rhoT: 60, Fr: 588, guard: 0, arm: 0,                 // P1c: R0 26000, Fr 665
    plug: [36, 0, 160], plugVar: 0.12,
    sortie: { first: [11, 14], every: [10, 14], squad: [23, 39], warn: 3 },    // P1c: first 15-18, squad 20-36
    glow: GLOW, goldStar: 0.31, K: { FEVER_FILL: 6200 },
  },
  2: {
    id: 2, name: 'Swinging Gates',
    R0: 30000, rho: 16, rhoT: 60, Fr: 690, guard: 0, arm: 0,                 // P1c: R0 21600, Fr 592
    plug: [40, 0, 160], plugVar: 0.12,
    sortie: { first: [12, 15], every: [8, 12], squad: [20, 36], warn: 3 },    // P1c: every 6-9
    swing: { every: 12 },                                                    // author: 8 s
    glow: GLOW, goldStar: 0.31, K: { FEVER_FILL: 6000 },
  },
  3: {
    id: 3, name: "Giants' Gate",
    R0: 26500, rho: 16, rhoT: 60, Fr: 630, guard: 2400, arm: 26000,          // P1c: R0 18000, Fr 650
    plug: [44, 0, 150], plugVar: 0.12,
    sortie: { first: [13, 16], every: [11, 15], squad: [27, 43], warn: 3 },    // P1c: first 14-17, squad 18-34
    glow: GLOW, goldStar: 0.31, K: { FEVER_FILL: 5800 },
  },
};

export const STAGE_IDS = [1, 2, 3];
