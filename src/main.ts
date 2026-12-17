// Entry point: the real Three.js renderer + the game controller.
// If boot fails (no WebGL: Lockdown Mode, blocklisted GPU, old browser; or any other boot error), the
// 「よみこみ中…」 placeholder is replaced by a short Japanese message and a reload button instead of hanging forever.
import { boot } from './game/controller';
import { GameRenderer } from './render/renderer';
import type { RendererLike } from './game/types';

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

function showBootError(err: unknown): void {
  try { console.error('[boot]', err); } catch { /* ignore */ }
  try {
    const host = document.getElementById('stage') || document.body;
    let el = document.getElementById('boot');
    if (!el) {
      el = document.createElement('div');
      el.id = 'boot';
      host.appendChild(el);
    }
    const no3d = !hasWebGL();
    el.setAttribute('role', 'alert');
    el.setAttribute('data-state', 'error'); // stops the index.html 25 s fallback from overwriting this message
    el.style.cssText = 'position:absolute;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;text-align:center;color:#fff;background:#0b1a33;font:700 18px/1.5 "Hiragino Maru Gothic ProN","Hiragino Sans",system-ui,sans-serif;pointer-events:auto';
    el.textContent = '';
    const msg = document.createElement('div');
    msg.textContent = no3d ? 'この たんまつ では 3D が うごかないみたい…' : 'うまく よみこめなかったみたい…';
    const sub = document.createElement('div');
    sub.style.cssText = 'font-size:14px;font-weight:400;opacity:.8';
    sub.textContent = no3d ? 'べつの ブラウザ や たんまつ で ためしてね' : 'もういちど よみこんでみてね';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-action', 'boot-reload');
    btn.textContent = 'もういちど よみこむ';
    btn.style.cssText = 'min-height:52px;min-width:220px;padding:0 24px;border:0;border-radius:26px;background:#FFC93C;color:#14234B;font:inherit;font-size:18px;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent';
    btn.addEventListener('click', () => location.reload());
    el.append(msg, sub, btn);
    // a half-built game may have left screens/HUD behind: keep only the message visible
    for (const id of ['hud', 'screens', 'labels']) { const n = document.getElementById(id); if (n) n.style.display = 'none'; }
  } catch { /* nothing more we can do */ }
}

try {
  boot((canvas) => new GameRenderer(canvas) as unknown as RendererLike);
} catch (err) {
  showBootError(err);
}
