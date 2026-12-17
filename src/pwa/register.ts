// Service worker registration + the page side of the "never reload a stage in progress" update protocol.
//
// When a new deploy's worker activates (public/sw.js), it posts {type:'gr-sw-activated'} to every window client
// with a reply port. A v2 page answers {type:'gr-sw-ack', safe} at once and reloads itself when it is on a safe
// screen (now, or as soon as the game reaches one: the controller calls notifySafeScreen()). A v2 page also says
// {type:'gr-sw-hello'} when it registers, so the worker remembers it and never navigates it, however late it
// answers (a busy page mid-stage). Pages that never said hello and do not answer within ~1.5 s are v1 pages; the
// worker navigates those itself, as before.
// The controller tells us what "safe" means through setReloadGuard().

type Guard = () => boolean;

let guard: Guard = () => true;
let pending = false;
let reloading = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const info = { pending: false, messages: 0, controllerChanges: 0, lastSafe: null as boolean | null, reloadAt: null as number | null };

function isSafe(): boolean {
  try { return !!guard(); } catch { return true; }
}

function reloadNow(): void {
  if (reloading) return;
  reloading = true;
  info.reloadAt = Math.round(performance.now());
  try { location.reload(); } catch { reloading = false; }
}

/** A newer build is active: reload now if safe, otherwise remember it for notifySafeScreen(). Returns "safe now". */
function updateArrived(): boolean {
  pending = true;
  info.pending = true;
  const safe = isSafe();
  info.lastSafe = safe;
  if (safe) setTimeout(reloadNow, 0); // after the ack has been posted
  return safe;
}

/** The controller's "is it OK to reload this page right now" test (true on menus, false during a stage). */
export function setReloadGuard(fn: Guard): void {
  guard = fn;
}

/** Call when the game reaches a safe screen; applies a pending update (after `afterMs`, if still safe then). */
export function notifySafeScreen(afterMs = 0): void {
  if (!pending) return;
  if (timer) { clearTimeout(timer); timer = null; }
  if (afterMs <= 0) { if (isSafe()) reloadNow(); return; }
  timer = setTimeout(() => { timer = null; if (pending && isSafe()) reloadNow(); }, afterMs);
}

/** debug view for QA drivers (window.__grSw) */
export function swUpdateState(): typeof info & { safeNow: boolean } {
  return { ...info, safeNow: isSafe() };
}

/** Registers the service worker. Safe to call unconditionally; never throws. */
export function registerSW(): void {
  try {
    (window as unknown as { __grSw?: () => unknown }).__grSw = swUpdateState;
    if (!('serviceWorker' in navigator)) return;
    if (!location.protocol.startsWith('http')) return;
    if (import.meta.env?.DEV) return;
    const sw = navigator.serviceWorker;
    // a page that already had a controller and sees it change is running an old build (backup for a lost message);
    // the very first install also fires controllerchange, but that page is already the current build
    const hadController = !!sw.controller;
    sw.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { type?: string } | null;
      if (!d || d.type !== 'gr-sw-activated') return;
      info.messages++;
      const safe = updateArrived();
      try { e.ports?.[0]?.postMessage({ type: 'gr-sw-ack', safe }); } catch { /* ignore */ }
    });
    sw.addEventListener('controllerchange', () => {
      info.controllerChanges++;
      if (hadController) updateArrived();
    });
    try { sw.startMessages(); } catch { /* old Safari: the queue starts on its own */ }
    // tell the worker this is a v2 page: it never navigates such a page itself (it reloads itself on a safe screen),
    // however late or busy it is when an update arrives (v1 pages never say hello)
    const hello = () => { try { sw.controller?.postMessage({ type: 'gr-sw-hello' }); } catch { /* ignore */ } };
    hello();
    sw.addEventListener('controllerchange', hello);
    sw.ready.then((reg) => { try { reg.active?.postMessage({ type: 'gr-sw-hello' }); } catch { /* ignore */ } }).catch(() => undefined);
    sw.register('./sw.js', { scope: './', updateViaCache: 'none' })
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
