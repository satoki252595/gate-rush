// Pure formatting helpers (unit-tested in tests/ui-format.test.ts).

/** Displayed integer for a sim quantity: ceiled so a live lane (0 < m < 1) never reads 0. */
export function shownInt(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.ceil(v - 1e-6));
}

/**
 * Compact number for lane pills (GDD 3.5, 4 chars max): < 1000 as is, >= 1000 as "1.2k",
 * >= 10000 as "1.2万" (>= 100000 as "12万"). Truncates (never rounds up) so a count-down never jumps early.
 */
export function formatNum(v: number): string {
  const n = shownInt(v);
  if (n < 1000) return String(n);
  if (n < 10000) return (Math.floor(n / 100) / 10).toFixed(1) + 'k';
  if (n < 100000) return (Math.floor(n / 1000) / 10).toFixed(1) + '万';
  return Math.floor(n / 10000) + '万';
}

/** Exact integer with thousands separators ("2,376"); >= 10000 as "1.2万". Used where the count must tick. */
export function formatInt(v: number): string {
  const n = shownInt(v);
  if (n >= 10000) return formatNum(n);
  return n.toLocaleString('en-US');
}

/** Score with separators, never abbreviated ("12,345"). */
export function formatScore(v: number): string {
  return Math.max(0, Math.round(v)).toLocaleString('en-US');
}

/** Seconds as m:ss ("0:51"); null / invalid as "--:--". */
export function formatTime(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '-:--';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** "#RRGGBB" (or "#RGB") to "rgba(r,g,b,a)". Invalid input falls back to white. */
export function hexToRgba(hex: string, a: number): string {
  let h = (hex || '').trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = /^[0-9a-fA-F]{6}$/.test(h) ? parseInt(h, 16) : 0xffffff;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Lose screen remaining-percentage text: "あと 12%" (at least 1% while anything is left). */
export function leftText(leftPct: number): string {
  const p = Number.isFinite(leftPct) ? leftPct : 0;
  const shown = p <= 0 ? 0 : Math.max(1, Math.round(p));
  return `あと ${shown}%`;
}

/** Lose reason line (GDD 8, R1 C11) in words a child reads; lanes are the numbers 1-4 shown on the lane clock.
 *  [1] -> 「2ばんが とっぱされた」, [1,3] -> 「2ばんと 4ばんが とっぱされた」, [0,1,3] -> 「1・2・4ばんが とっぱされた」,
 *  all four -> 「ぜんぶ とっぱされた」, timeout -> 「じかんぎれ」. */
export function loseReason(breached: readonly number[], timeout = false): string {
  if (timeout) return 'じかんぎれ';
  const n = [...new Set(breached.filter((b) => b >= 0 && b <= 3))].sort((x, y) => x - y).map((b) => b + 1);
  if (n.length === 1) return `${n[0]}ばんが とっぱされた`;
  if (n.length === 2) return `${n[0]}ばんと ${n[1]}ばんが とっぱされた`;
  if (n.length === 3) return `${n.join('・')}ばんが とっぱされた`;
  if (n.length === 4) return 'ぜんぶ とっぱされた';
  return 'とりでが とっぱされた';
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
