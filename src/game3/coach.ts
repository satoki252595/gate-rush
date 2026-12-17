// What the result cards say (P2b points 4 and 5), pure and unit-tested (tests/game3-coach.test.ts).

/** what the player did in one attempt, as far as the loss card's tip cares */
export interface CoachStats {
  /** bodies that dug into a plug (the sim's st.dug, summed) */
  dug: number;
  /** longest stretch (s) the FEVER meter stood full without a pop */
  maxReadyIdleS: number;
  /** longest time (s) a squad was left standing in a mouth (the sim's standS: the clock that seizes the gate) */
  maxSquadStandS: number;
  /** share of landed bodies that were gold */
  goldShare: number;
  /** P2d: the big snow (x999 plug) was opened in this attempt (or the stage has none) */
  bigOpen?: boolean;
  /** P2d: the longest time (s) the gate in use stood at its FEVER cap with the meter not full */
  maxCapS?: number;
}

export type TipKey = 'dig' | 'fever' | 'stall' | 'squad' | 'glow' | 'big' | 'chase';

/** ONE tip for a loss, from what the player did not do, in this order. A loss always has a next step (P2d): someone
 *  who did the four taught things gets a fifth - break the big snow with FEVER if it never opened, else chase the glow. */
export function lossTipKey(c: CoachStats): TipKey {
  if (c.dug <= 0) return 'dig';
  if (c.maxReadyIdleS >= 5) return 'fever';
  if ((c.maxCapS ?? 0) > 10) return 'stall';
  if (c.maxSquadStandS >= 5) return 'squad';
  if (c.goldShare < 0.1) return 'glow';
  return c.bigOpen ? 'chase' : 'big';
}

/** the tip line (short, kana): `mult` = what a gold body is worth in this build of the rules */
export function tipText(k: TipKey, mult: number): string {
  switch (k) {
    case 'dig': return 'よこの ゆきを ほると ×99!';
    case 'fever': return 'FEVERは したに はじく!';
    case 'squad': return 'てきの ぶたいを うちかえそう!';
    case 'glow': return `ひかる ゲートは ${mult}ばい!`;
    case 'stall': return 'ほかの ゲートも つかおう!';
    case 'big': return 'おおきな ゆきに FEVER!';
    case 'chase': return 'ひかる ゲートを おいかけよう';
  }
}

/** share of the horde defeated (kills over everything that took the field: kills + what is left) */
export function defeatedShare(kills: number, left: number): number {
  const all = kills + left;
  return all > 0 ? Math.max(0, Math.min(1, kills / all)) : 0;
}

/** a share as a percentage with one decimal, ROUNDED DOWN: an unearned star never shows the target number */
export function pctDown(share: number): string {
  return (Math.floor(Math.max(0, share) * 1000 + 1e-9) / 10).toFixed(1) + '%';
}
