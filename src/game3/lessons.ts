// The practice stage teaches by doing (P2c, P2d): one thing at a time, each line shown only until the player has done
// it WHILE or AFTER it was on screen (an accident before does not count), with the ghost finger and one short kana line.
// Pure: the game feeds the sim state, this picks the lesson, the cue and the gauge parts.

export type LessonKey = 'aim' | 'dig' | 'glow' | 'squad' | 'aimFever' | 'fever' | 'stall';
export type Ghost = { kind: 'drag'; c: number } | { kind: 'wiggle' } | { kind: 'flick' } | { kind: 'tap' } | null;
/** P2e B4: after this many answered up-flicks in a run, the gauge is pointed at ("ここを タップでも OK") */
export const MISSES_FOR_TAP_CUE = 2;
export const CUE_TAP = 'ここを タップでも OK';
/** R1: the FEVER step falls back to a tap on the bar when a first-timer has not popped this long (s) after the line */
export const FLICK_TO_TAP_S = 4;
export const CUE_TAP_NOW = 'ここを タップ!';
/** R1: a standing squad gets its pointer (line + arrow) until the player has answered this many squads in a save */
export const SQUAD_POINTER_UNTIL = 3;
/** U1: on the real stages, a full meter gets the FEVER step (the flick hand with its big arrow, the bar bouncing, the line
 *  "したに はじいて FEVER"; after FLICK_TO_TAP_S the tap on the bar) until the save holds this many FEVER pops in total
 *  (any stage, the practice included) - a player who skipped the practice is shown, one who knows is left alone */
export const FEVER_STEP_UNTIL = 3;
/** the horn's tag over its gate (P2g A1): a run's first horn only warns; the later ones say when to shoot. (R1.1) short
 *  words: two lines of at most four kana fit 1.5 gate widths on a 320 px page */
export const HORN_TAG_FIRST = 'てきが くる!';
export const HORN_TAG_LATER = 'でたら うとう!';
/** `preempt`: a squad or FEVER line may cut the 2.5 s of the line on screen; `target` (P2g A3): the corridor a dig /
 *  big-snow / stall / glow line sends the player to - the gold arrow stands over it while THIS line is up (the ghost may be
 *  off: the cart is already there) */
export interface Lesson { key: LessonKey; line: string; ghost: Ghost; preempt?: boolean; target?: number }

/** an undone lesson line stays at least this long (s) unless a squad or FEVER line pre-empts it */
export const LINE_MIN_S = 2.5;
/** the flick line beats the squad line once the meter has stood full this long (s): FEVER clears a squad too */
export const FLICK_OVER_SQUAD_S = 3;
/** the gate in use has stood at its cap this long (s) with the meter not full: the stall line */
export const CAP_STUCK_S = 2;
/** a full meter is never left idle: after this long (s) full, the flick line shows wherever the cannon is */
export const FLICK_FALLBACK_S = 5;
/** the aim lesson gives up this long (s) after the first touch (the dig line's drag ghost teaches the drag anyway) */
export const AIM_GIVE_UP_S = 5;
/** aiming is learned after this much finger travel (sim units) while the line is up */
export const AIM_TRAVEL_U = 0.6;
/** an unchanged, undone line gets a nudge cue after this long (s), for NUDGE_S */
export const NUDGE_AFTER_S = 8;
export const NUDGE_S = 2.5;
/** the thumb has been up this long (s) during play in the practice: the "keep the finger down" cue */
export const THUMB_UP_S = 1.5;
/** the "できた!" chip beside the line (s) */
export const CHIP_S = 2;

export const LINES = {
  aim: 'ゆびを おいて うごかす',
  dig: 'ひだりの ゆきを ほろう',
  digRight: 'みぎの ゆきを ほろう',
  glow: 'ひかる ゲートへ いこう',
  squad: 'てきを うちかえそう',
  aimFever: 'おおきな ゆきへ',
  fever: 'したに はじいて FEVER',
  stall: 'いっぱい! ほかの ゲートへ',
} as const;
export const CUE_THUMB = 'ゆびを おいたまま';

/** what the lessons look at, read from the sim each tick */
export interface LessonInput {
  t: number;
  /** s since the first touch of the run */
  sinceTouch: number;
  /** cannon corridor now (-1 over a wall band) */
  cannonC: number;
  /** plug HP per corridor */
  plug: number[];
  /** an OPEN gate glowing (flicker or burn) other than the cannon's corridor - or the one the player has moved into for
   *  the glow lesson and is waiting in for a gold body (`glowIn`); -1 none */
  glowC: number;
  glowIn?: boolean;
  /** corridor with a squad announced or standing, -1 none */
  squadC: number;
  ready: boolean;
  /** how long (s) the meter has stood full (0 when not full) */
  readyS?: number;
  /** what a gold body is worth */
  mult: number;
  /** the gate in use has stood at its cap CAP_STUCK_S with the meter not full */
  stalled?: boolean;
  /** then: the nearest OPEN gate whose part is not capped (-1 none) */
  stallC?: number;
  /** the cannon has stood in the big snow's corridor since this full meter began (the FEVER lines do not flip back
   *  to "おおきな ゆきへ" while it wobbles on the corridor edge) */
  atBig?: boolean;
}

/** what the player has done (persisted by the game) */
export type Done = Partial<Record<LessonKey, boolean>>;

export const drag = (c: number, cannonC: number): Ghost => (cannonC === c ? null : { kind: 'drag', c });

/** the lesson to show now (null: nothing to teach right now). Aim first (it gives up 5 s after the first touch); then
 *  the flick once the meter has stood full 3 s while a squad stands (FEVER clears it too); a squad; FEVER at a full
 *  meter (while the big snow stands and the cannon is not there: "おおきな ゆきへ" first, then the flick; a pop anywhere
 *  still teaches the flick, and the big snow comes back at the next full meter; a meter full 5 s gets the flick line
 *  wherever the cannon is, even once the flick is known); the left snow until it is OPEN; the
 *  glow (only once the left snow is open, only for a glowing open gate the cannon is not in); the stall (the gate in
 *  use is capped: another open gate, or the nearest snow when no other gate is open). */
export function pickLesson(i: LessonInput, done: Done): Lesson | null {
  if (!done.aim && i.sinceTouch < AIM_GIVE_UP_S) return { key: 'aim', line: LINES.aim, ghost: { kind: 'wiggle' } };
  const flick: Lesson = { key: 'fever', line: LINES.fever, ghost: { kind: 'flick' }, preempt: true };
  const bigStep: Lesson = { key: 'aimFever', line: LINES.aimFever, ghost: drag(2, i.cannonC), preempt: true, target: 2 };
  const bigSnow = i.plug[2] > 0;
  // the flick beats a standing squad after 3 s full (FEVER clears it too) - and after 5 s full, even once it is known
  if (i.ready && i.squadC >= 0 && ((!done.fever && (i.readyS ?? 0) >= FLICK_OVER_SQUAD_S) || (i.readyS ?? 0) >= FLICK_FALLBACK_S)) return flick;
  if (!done.squad && i.squadC >= 0) return { key: 'squad', line: LINES.squad, ghost: drag(i.squadC, i.cannonC), preempt: true };
  if (i.ready) {
    if ((i.readyS ?? 0) >= FLICK_FALLBACK_S) return flick;
    if (!done.fever) return bigSnow && i.cannonC !== 2 && !i.atBig ? bigStep : flick;
    if (!done.aimFever && bigSnow && i.cannonC !== 2) return bigStep;
  }
  if (!done.dig && i.plug[0] > 0) return i.t >= 1.5 ? { key: 'dig', line: LINES.dig, ghost: drag(0, i.cannonC), target: 0 } : null;
  if (!done.glow && i.plug[0] <= 0 && i.glowC >= 0) return { key: 'glow', line: LINES.glow, ghost: i.glowIn ? null : drag(i.glowC, i.cannonC), target: i.glowC };
  if (!done.stall && i.stalled) {
    if ((i.stallC ?? -1) >= 0) return { key: 'stall', line: LINES.stall, ghost: { kind: 'drag', c: i.stallC as number }, target: i.stallC as number };
    // no other gate open: the nearest snow
    const snow = [0, 2].filter((c) => i.plug[c] > 0).sort((a, b) => Math.abs(a - i.cannonC) - Math.abs(b - i.cannonC))[0];
    if (snow !== undefined) return { key: 'stall', line: snow === 0 ? LINES.dig : LINES.digRight, ghost: drag(snow, i.cannonC), target: snow };
  }
  return null;
}

/** the "できた!" chip of a lesson just done */
export function doneChip(key: LessonKey, mult: number): string {
  return key === 'glow' ? `できた! きんいろは ${mult}ばい` : 'できた!';
}

/** a nudge for a line that has stood unchanged and undone NUDGE_AFTER_S: how to do it, in other words */
export function nudgeText(l: Lesson, cannonC: number): string {
  const g = l.ghost;
  if (!g) return 'そのまま うちつづけよう';
  if (g.kind === 'flick') return 'ゆびを したへ シュッ!';
  if (g.kind === 'wiggle') return 'ゆびを よこへ うごかす';
  if (g.kind === 'tap') return CUE_TAP;
  return g.c < cannonC || (cannonC < 0 && g.c === 0) ? 'ゆびを ひだりへ' : 'ゆびを みぎへ';
}

/** what the player did since each lesson's line was first shown (the game keeps the baselines) */
export interface DoneInput {
  /** finger travel (u) since the aim line was first shown */
  aimTravel: number;
  /** the left snow is open (and the dig line was shown) */
  leftOpen: boolean;
  /** the player moved into the glowing gate the glow line pointed at and a gold body went through */
  glowTaught: boolean;
  /** stream bodies that hit a squad since the squad line was first shown */
  traded: number;
  /** pops since a FEVER line was first shown */
  pops: number;
  /** the big snow is open (and its line was shown) */
  bigOpen: boolean;
  /** since the stall line: the meter grew from another gate, or a plug broke */
  unstalled: boolean;
}
/** done, ONLY for lessons whose line has been on screen (`shown`): an accident before that does not count */
export function doneNow(d: DoneInput, shown: Partial<Record<LessonKey, boolean>>): Done {
  return {
    aim: !!shown.aim && d.aimTravel >= AIM_TRAVEL_U,
    dig: !!shown.dig && d.leftOpen,
    glow: !!shown.glow && d.glowTaught,
    squad: !!shown.squad && d.traded > 0,
    fever: !!(shown.fever || shown.aimFever) && d.pops > 0,
    aimFever: !!shown.aimFever && d.bigOpen,
    stall: !!shown.stall && d.unstalled,
  };
}

// ---------------------------------------------------------------- the FEVER gauge (P2d): the meter per gate type
export interface GaugePart {
  /** gate type index (the sim's s.mg / s.gt index) */
  g: number;
  /** left edge and width as shares of the gauge (0..1) */
  left: number; width: number;
  /** this type has reached its cap (it cannot fill the meter any further) */
  max: boolean;
}
/** the meter as three parts in gate-type order, each its type's share of FILL, stacked from the left. `mg` = s.mg,
 *  `fill` = s.FILL, `cap` = K.FEVER_GATE_CAP (the sim rounds the cap the same way). */
export function gaugeParts(mg: number[], fill: number, cap: number): GaugePart[] {
  const capN = Math.round(cap * fill);
  let left = 0;
  return mg.map((m, g) => {
    const width = Math.max(0, Math.min(1 - left, m / fill));
    const p = { g, left, width, max: m >= capN };
    left += width;
    return p;
  });
}
/** where the small "MAX" goes on the capped part and where the gauge text goes, so they never overlap: a part that
 *  starts near the left edge gets MAX at its left end and the text on the right; otherwise MAX at its right end and
 *  the text on the left */
export function maxPlacement(p: GaugePart): { maxAt: 'left' | 'right'; textAt: 'left' | 'right' } {
  return p.left < 0.11 ? { maxAt: 'left', textAt: 'right' } : { maxAt: 'right', textAt: 'left' };
}
