// Home-screen install contract (R1 C12 / D14 / device finding): portrait manifest, v2 icons, and a status bar style
// that keeps the iOS 26 standalone web view full height.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8'));

describe('install metadata', () => {
  it('manifest is portrait, standalone, and lists only files that exist', () => {
    expect(manifest.orientation).toBe('portrait');
    expect(manifest.display).toBe('standalone');
    for (const ic of manifest.icons) expect(() => readFileSync(new URL('public/' + ic.src.replace(/^\.\//, ''), root))).not.toThrow();
  });

  it('status bar style is not black-translucent (iOS 26 cuts the bottom of the installed app with it)', () => {
    const m = html.match(/<meta\s+name="apple-mobile-web-app-status-bar-style"\s+content="([^"]+)"/);
    expect(m?.[1]).toBe('default');
  });

  it('apple-touch-icon points at the v2 icon in public/icons', () => {
    const m = html.match(/<link\s+rel="apple-touch-icon"\s+href="\.\/([^"]+)"/);
    expect(m?.[1]).toBe('icons/apple-touch-icon.png');
    expect(() => readFileSync(new URL('public/' + m![1], root))).not.toThrow();
  });
});
