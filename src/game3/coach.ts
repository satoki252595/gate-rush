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
  /** P2g A1: seconds the cannon waited in an announced corridor it moved to after the horn, before the squad stood, and
   *  at how many horns it did that */
  hornWaitS?: number;
  horns?: number;
}

export type TipKey = 'dig' | 'fever' | 'wait' | 'stall' | 'squad' | 'glow' | 'big' | 'chase';

/** P2g A1: a run that went to the gate a horn named and waited there - at least this long in all, at this many counted
 *  horns or more. (R1.1 B2) Counting starts at the run's SECOND horn (the first one's tag says only "てきが くる!"), and
 *  a real stage's horn warns 3 s ahead: a run with two horns that waited at the second must reach the tip, so one
 *  counted horn and 2 s (it used to need 4 s at two counted horns - a third horn) */
export const WAIT_TOTAL_S = 2, WAIT_HORNS = 1;

/** (P2g A1 / R1) per tick: the time the cannon waits in the corridor a horn named, having MOVED there after the horn,
 *  before the squad stands - from the run's second horn on; `horns` = the counted horns it moved to and waited at */
export class HornWait {
  waitS = 0;
  horns = 0;
  private heard = 0;
  private fromC = -2;
  private moved = false;
  tick(annC: number, cannonC: number, dt: number): void {
    if (annC >= 0) {
      if (this.fromC === -2) { this.fromC = cannonC; this.heard++; }
      if (this.heard >= 2 && cannonC === annC && this.fromC !== annC) {
        this.waitS += dt;
        if (!this.moved) { this.moved = true; this.horns++; }
      }
    } else { this.fromC = -2; this.moved = false; }
  }
}

/** ONE tip for a loss, from what the player did not do, in this order. A loss always has a next step (P2d): someone
 *  who did the four taught things gets a fifth - break the big snow with FEVER if it never opened, else chase the glow. */
export function lossTipKey(c: CoachStats): TipKey {
  if (c.dug <= 0) return 'dig';
  if (c.maxReadyIdleS >= 5) return 'fever';
  // (P2g A1) waiting at the gate a horn named, before the squad stood: the meter starves there (the squad strikes the
  // busiest gate, so waiting pins the cannon to a gate whose share is already full)
  // (R1) a squad also left standing 5 s or more: the squad tip comes first
  if ((c.hornWaitS ?? 0) >= WAIT_TOTAL_S && (c.horns ?? 0) >= WAIT_HORNS) return c.maxSquadStandS >= 5 ? 'squad' : 'wait';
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
    case 'wait': return 'てきが でたら うとう!';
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
