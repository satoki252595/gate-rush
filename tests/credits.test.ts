// The in-game credits sheet is generated from public/audio/manifest.json and must stay complete and in step with the
// standalone public/credits.html (titles, authors, licences, links, changes made).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import manifest from '../public/audio/manifest.json';
import { ART_EN, ART_JA, CC0_NOTE, MUSIC_CHANGES_EN, MUSIC_CHANGES_JA, SFX_INTRO_EN, SFX_INTRO_JA, creditsSheetHtml, type CreditsManifest } from '../src/ui/credits';

const sheet = creditsSheetHtml(manifest as CreditsManifest);
const page = readFileSync(new URL('../public/credits.html', import.meta.url), 'utf8').replace(/\s+/g, ' ');
const flat = (s: string) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('credits sheet', () => {
  it('lists every manifest item with title, author, source link and licence link', () => {
    const items = [...Object.values(manifest.tracks), ...Object.values(manifest.sfx)];
    for (const it of items) {
      const pack = it.title.replace(/\s*\([^)]*\)\s*$/, '');
      expect(sheet, it.title).toContain(pack.replace(/"/g, '&quot;'));
      expect(sheet).toContain(it.author);
      expect(sheet).toContain(`href="${it.url}"`);
      expect(sheet).toContain(`href="${it.licenceUrl}"`);
      expect(sheet).toContain(it.licence);
    }
    for (const t of Object.values(manifest.tracks)) expect(sheet).toContain(`"${t.title}"`.replace(/"/g, '&quot;'));
  });

  it('names every sample file of a pack (e.g. footstep_snow_000 / 002 / 004)', () => {
    for (const it of Object.values(manifest.sfx)) {
      const sample = /\(([^)]*)\)\s*$/.exec(it.title)?.[1];
      if (sample) expect(sheet).toContain(sample);
    }
  });

  it('carries the same prose and the same links as public/credits.html', () => {
    for (const s of [MUSIC_CHANGES_JA, MUSIC_CHANGES_EN, SFX_INTRO_JA, SFX_INTRO_EN, ART_JA, ART_EN, CC0_NOTE, 'Changes made', 'Sound effects', 'three.js']) {
      expect(flat(page), s.slice(0, 40)).toContain(flat(s).replace(/\(/g, '(').trim());
    }
    const hrefs = (s: string) => new Set([...s.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]));
    const inPage = hrefs(page), inSheet = hrefs(sheet);
    for (const u of inPage) expect(inSheet.has(u), u).toBe(true);
    for (const u of inSheet) expect(inPage.has(u), u).toBe(true);
  });

  it('escapes the manifest text', () => {
    const html = creditsSheetHtml({ tracks: { x: { title: '<b>"A"</b>', author: 'a&b', url: 'https://x/?a=1&b=2', licence: 'CC BY 4.0', licenceUrl: 'https://y/' } } });
    expect(html).not.toContain('<b>"A"');
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain('a&amp;b');
  });
});

describe('U1 B6: the three.js licence', () => {
  it('credits.html reproduces the MIT permission notice of the shipped three.js word for word', () => {
    const lic = readFileSync(new URL('../node_modules/three/LICENSE', import.meta.url), 'utf8').replace(/\s+/g, ' ').trim();
    const box = /<div class="item lic" id="three-license"[^>]*>([\s\S]*?)<\/div>/.exec(readFileSync(new URL('../public/credits.html', import.meta.url), 'utf8'));
    expect(box).not.toBeNull();
    const text = (box as RegExpExecArray)[1].replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    expect(text).toBe(lic);
    expect(text).toContain('Permission is hereby granted, free of charge');
    expect(text).toContain('The above copyright notice and this permission notice shall be included');
  });
});
