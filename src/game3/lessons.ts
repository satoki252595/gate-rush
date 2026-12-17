// The practice stage teaches by doing (P2c): one thing at a time, each line shown only until the player has done it,
// with the ghost finger and at most one short kana line. Pure: the game feeds the sim state, this picks the lesson.

export type LessonKey = 'aim' | 'dig' | 'glow' | 'squad' | 'aimFever' | 'fever';
export type Ghost = { kind: 'drag'; c: number } | { kind: 'wiggle' } | { kind: 'flick' } | null;
export interface Lesson { key: LessonKey; line: string; ghost: Ghost }

/** what the lessons look at, read from the sim each tick */
export interface LessonInput {
  t: number;
  /** cannon corridor now (-1 over a wall band) */
  cannonC: number;
  /** plug HP per corridor */
  plug: number[];
  /** corridor whose arch burns or flickers (open, not seized), -1 none */
  glowC: number;
  /** corridor with a squad announced or standing, -1 none */
  squadC: number;
  ready: boolean;
  /** what a gold body is worth */
  mult: number;
}

/** what the player has done (persisted by the game) */
export type Done = Partial<Record<LessonKey, boolean>>;

/** the lesson to show now (null: nothing to teach right now). Order: aim first; then whatever the field asks for,
 *  most urgent first: a squad in a mouth, FEVER (the flick at the first full meter, wherever the cannon points; aiming
 *  it at the big snow from the next full meter on), the glowing gate, the left snow. The flick comes first so nobody
 *  is left with a full meter and no way to fire it because they did not follow the ghost to the big snow. */
export function pickLesson(i: LessonInput, done: Done): Lesson | null {
  if (!done.aim) return { key: 'aim', line: 'ゆびを おいて うごかす', ghost: { kind: 'wiggle' } };
  if (!done.squad && i.squadC >= 0) return { key: 'squad', line: 'てきを うちかえそう', ghost: i.cannonC === i.squadC ? null : { kind: 'drag', c: i.squadC } };
  if (i.ready) {
    const bigSnow = i.plug[2] > 0;
    if (!done.fever) return { key: 'fever', line: 'したに はじいて FEVER', ghost: { kind: 'flick' } };
    if (!done.aimFever && bigSnow && i.cannonC !== 2) return { key: 'aimFever', line: 'おおきな ゆきを ねらおう', ghost: { kind: 'drag', c: 2 } };
  }
  if (!done.glow && i.glowC >= 0) return { key: 'glow', line: `ひかる ゲートは ${i.mult}ばい`, ghost: i.cannonC === i.glowC ? null : { kind: 'drag', c: i.glowC } };
  if (!done.dig && i.plug[0] > 0 && i.t >= 1.5) return { key: 'dig', line: 'ゆきを ほろう', ghost: i.cannonC === 0 ? null : { kind: 'drag', c: 0 } };
  return null;
}

/** what the sim says the player has done since the start of the run */
export interface DoneInput {
  /** the cannon has been steered away from where it started (>= 1.5 u) */
  moved: boolean;
  /** bodies dug into the left plug, or the left plug is open */
  dugLeft: number; leftOpen: boolean;
  goldArr: number;
  /** stream bodies that hit a squad */
  traded: number;
  pops: number;
  /** the big snow (x999 plug) has been blasted by FEVER or is open */
  bigOpen: boolean;
}
export function doneNow(d: DoneInput): Done {
  return {
    aim: d.moved,
    dig: d.dugLeft > 0 || d.leftOpen,
    glow: d.goldArr > 0,
    squad: d.traded > 0,
    fever: d.pops > 0,
    aimFever: d.bigOpen,
  };
}
