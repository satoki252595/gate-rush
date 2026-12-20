// Gate Rush v3 entry (index.html, the release front page; v3.html redirects here).
import { Game, installDebug } from './game';
import { registerSW, setReloadGuard, notifySafeScreen } from '../pwa/register';
import { setBlankBirth } from './render/canvases';

/** R1: the debug API (window.__dbg, window.__grSw) only with ?dbg=1 in the URL, and in dev */
const DEBUG = (() => { try { return !!import.meta.env.DEV || new URLSearchParams(location.search).get('dbg') === '1'; } catch { return false; } })();

// (debug only: the heal test sets window.__blankBirth before the page loads - every canvas built at boot is born blank)
if (DEBUG && (window as unknown as { __blankBirth?: boolean }).__blankBirth) setBlankBirth(true);
const game = new Game();
if (DEBUG) installDebug(game);
// the service worker (same URL and scope as the live game's, so installed copies update in place); a new build takes the
// page over only on a safe screen
setReloadGuard(() => game.safeForUpdate());
game.onSafeScreen = (ms) => notifySafeScreen(ms);
registerSW({ debug: DEBUG });
