/** Registers the service worker. Safe to call unconditionally; never throws. */
export function registerSW(): void {
  try {
    if (!('serviceWorker' in navigator)) return;
    if (!location.protocol.startsWith('http')) return;
    if (import.meta.env?.DEV) return;
    navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => undefined);
        });
      })
      .catch(() => undefined);
  } catch {
    /* ignore */
  }
}
