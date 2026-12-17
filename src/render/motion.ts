// prefers-reduced-motion (R2): one place that asks. Cached MediaQueryList so per-frame callers can poll it cheaply.
let mq: MediaQueryList | null = null;
export function prefersReducedMotion(): boolean {
  try {
    if (!mq && typeof matchMedia === 'function') mq = matchMedia('(prefers-reduced-motion: reduce)');
    return !!mq && mq.matches;
  } catch { return false; }
}
