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
//   sortie    { first: [lo,hi] s of the first strike, every: [lo,hi] s between strikes, squad: [lo,hi], warn: s,
//             squad1: [lo,hi] the FIRST squad only (optional, P2f; else `squad`),
//             max: no strike after that many squads stood (optional; stage 0) }
//   swing     stage 2 only: { every: s } x20 / x99 arches swap the left and centre corridors
//   glow      golden gate { first: [lo,hi] s of the first burn, len: s burning, tele: s flicker before a burn,
//             gap: [lo,hi] s between a burn's end and the next burn, mult: gold body worth, open: only open gates glow }
//   goldStar  third star "gold rush": share of landed bodies that were gold (calibrated per stage on pick seeds)
//   K         constant overrides for this stage only (e.g. FEVER_FILL; stage 1 SEIZE; stage 0 also F0, FRONT_FALL_MAX)
//   look      stage 0 only: draw it like that stage (1 = noon snow)

// RULES-v2 2.1 "change to prove": an irregular glow clock with quiet windows; P1c round 1: mult 3 -> 4
export const GLOW = { first: [3, 8], len: 3, tele: 3, gap: [1.5, 4], mult: 4, open: true };

export const STAGES = {
  // P1e: the practice stage, the entry for a first-time player. Same rules and gates; drawn like stage 1 (noon snow,
  // `look: 1`). A weak castle (small mass, low frontage, slow front), a 3 s left plug, an x999 plug that one FEVER blast or
  // ~8 s of stream opens, at most two small sorties after 25 s with a long warning, a longer glow, a fast FEVER meter.
  0: {
    id: 0, name: 'れんしゅう', look: 1,
    R0: 13000, rho: 6, rhoT: 40, Fr: 790, guard: 0, arm: 0,
    plug: [18, 0, 48], plugVar: 0.1,
    sortie: { first: [25, 30], every: [14, 18], squad: [8, 12], warn: 6, max: 2 },
    glow: { ...GLOW, len: 4 }, goldStar: 0.31,
    K: { FEVER_FILL: 3000, F0: 0.6, FRONT_FALL_MAX: 0.013 },
  },
  1: {
    id: 1, name: 'Snow Break',
    R0: 32000, rho: 16, rhoT: 60, Fr: 588, guard: 0, arm: 0,                 // P1c: R0 26000, Fr 665
    plug: [36, 0, 160], plugVar: 0.12,
    // P2f A0: the first sortie later and small (12-18 x3 = 36-54 bodies, about 2.5 s of stream): a first-timer who
    // answers it as the practice teaches, with no army yet, is not drained; later sorties grow to the P1 squads.
    // P2g A1 - the ON-RAMP: later sorties rarer (17-22 s apart, was 10-14) so a first-timer who goes to every horn and
    // waits there still wins (the horn-goer 71% -> 100%, the newcomer 35% -> 64%); a squad LEFT standing is seized
    // after 5 s (K.SEIZE 150, was 9 s), so a player who never answers loses the second star.
    sortie: { first: [14, 17], every: [17, 22], squad1: [12, 18], squad: [23, 39], warn: 3 },    // P2f: every 10-14; P2e: first 11-14; P1c: first 15-18, squad 20-36
    // (R1: goldStar 0.31 -> 0.27 - the rarer sorties make runs longer and the gold share lower: the reading human at 10%
    // slips gets the third star in about 24% of its wins (the sim CI, 300 seeds; starcal.js had shown 28%); the glow-ignoring
    // plan in just over 5% (KNOWN in ci.js, R1.1))
    glow: GLOW, goldStar: 0.27, K: { FEVER_FILL: 6200, SEIZE: 150 },
  },
  2: {
    id: 2, name: 'Swinging Gates',
    // P2g A1 - the STEP: about half of stage 1's easing (later sorties 13-17 s apart, was 8-12) and a wider red front
    // (Fr 840, was 690): the slow centre-only hold that won 19% of runs at about 130 s now loses (1%)
    R0: 30000, rho: 16, rhoT: 60, Fr: 840, guard: 0, arm: 0,                 // P2f: Fr 690; P1c: R0 21600, Fr 592
    plug: [40, 0, 160], plugVar: 0.12,
    sortie: { first: [12, 15], every: [13, 17], squad1: [12, 18], squad: [20, 36], warn: 3 },    // P2f: every 8-12, squad1; P1c: every 6-9
    swing: { every: 12 },                                                    // author: 8 s
    glow: GLOW, goldStar: 0.31, K: { FEVER_FILL: 6000 },
  },
  3: {
    id: 3, name: "Giants' Gate",
    R0: 26500, rho: 16, rhoT: 60, Fr: 630, guard: 2400, arm: 26000,          // P1c: R0 18000, Fr 650
    plug: [44, 0, 150], plugVar: 0.12,
    // P2g A1: squads at full cost again - the P1 numbers (P2f's later, smaller first sortie let never-defend win 33%)
    sortie: { first: [13, 16], every: [11, 15], squad: [27, 43], warn: 3 },    // P2f: first 15-18, squad1 14-20; P1c: first 14-17, squad 18-34
    glow: GLOW, goldStar: 0.31, K: { FEVER_FILL: 5800 },
  },
};

export const STAGE_IDS = [1, 2, 3];
export const PRACTICE_STAGE = 0; // P1e: the entry for a first-time player (not in STAGE_IDS: the CI tables stay 1-3)
