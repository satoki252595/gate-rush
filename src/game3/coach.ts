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
   *  at how many horns it did that (U1 B2: only waits of WAIT_EACH_S or more count) */
  hornWaitS?: number;
  horns?: number;
  /** U1 B2: the counted horns heard (from the run's second) - the waits must be the player's habit, not one slip */
  hornsHeard?: number;
}

export type TipKey = 'dig' | 'fever' | 'wait' | 'stall' | 'squad' | 'glow' | 'big' | 'chase';

/** P2g A1: a run that went to the gate a horn named and waited there before the squad stood. Counting starts at the
 *  run's SECOND horn (the first one's tag says only "てきが くる!"). (U1 B2) The tip is for a player who is really stuck
 *  in that habit, not for one who followed the tag ("でたら うとう!": go there as the squad comes out): a horn counts
 *  only when the cart moved to the named gate after the horn and waited there WAIT_EACH_S or more (a real stage's horn
 *  warns 3 s ahead, so arriving in its last second is following the tag); the tip needs WAIT_HORNS such horns, at
 *  least WAIT_SHARE of the counted horns heard, and WAIT_TOTAL_S of waiting in all. (R1.1 had one horn and 2 s.) */
export const WAIT_EACH_S = 1.5, WAIT_TOTAL_S = 4, WAIT_HORNS = 2, WAIT_SHARE = 0.5;

/** (P2g A1 / R1 / U1 B2) per tick: the time the cannon waits in the corridor a horn named, having MOVED there after the
 *  horn, before the squad stands - from the run's second horn on. `horns` = the counted horns at which it waited
 *  WAIT_EACH_S or more, `waitS` = those waits in all, `heard` = the counted horns heard */
export class HornWait {
  waitS = 0;
  horns = 0;
  heard = 0;
  private all = 0;
  private fromC = -2;
  private cur = 0;
  tick(annC: number, cannonC: number, dt: number): void {
    if (annC >= 0) {
      if (this.fromC === -2) { this.fromC = cannonC; this.all++; this.cur = 0; if (this.all >= 2) this.heard++; }
      if (this.all >= 2 && cannonC === annC && this.fromC !== annC) {
        this.cur += dt;
        if (this.cur >= WAIT_EACH_S) {
          if (this.cur - dt < WAIT_EACH_S) { this.horns++; this.waitS += this.cur; } else this.waitS += dt;
        }
      }
    } else { this.fromC = -2; this.cur = 0; }
  }
}

/** U1 B2: the run waited at announced gates as a habit (see WAIT_EACH_S) */
export function waitedHabit(c: CoachStats): boolean {
  const h = c.horns ?? 0;
  return h >= WAIT_HORNS && (c.hornWaitS ?? 0) >= WAIT_TOTAL_S && h >= WAIT_SHARE * Math.max(h, c.hornsHeard ?? h);
}

/** ONE tip for a loss, from what the player did not do, in this order. A loss always has a next step (P2d): someone
 *  who did the four taught things gets a fifth - break the big snow with FEVER if it never opened, else chase the glow. */
export function lossTipKey(c: CoachStats): TipKey {
  if (c.dug <= 0) return 'dig';
  if (c.maxReadyIdleS >= 5) return 'fever';
  if ((c.maxCapS ?? 0) > 10) return 'stall';
  if (c.maxSquadStandS >= 5) return 'squad';
  // (P2g A1) waiting at the gate a horn named, before the squad stood: the meter starves there (the squad strikes the
  // busiest gate, so waiting pins the cannon to a gate whose share is already full). (U1 B2) only as a habit
  // (waitedHabit), and after the stall and the squad left standing
  if (waitedHabit(c)) return 'wait';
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
