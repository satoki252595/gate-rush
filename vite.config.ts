import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Stamps dist/sw.js with a content-hash build id + precache list, and the HTML with <meta name="gr-build">. */
function swBuildPlugin(): Plugin {
  let outDir = 'dist';
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  return {
    name: 'gr-sw-build',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'gr-build', content: 'v2' }, injectTo: 'head' }],
    closeBundle() {
      const swPath = join(outDir, 'sw.js');
      if (!existsSync(swPath)) return;
      const files = walk(outDir).map((p) => relative(outDir, p).split(sep).join('/')).filter((f) => f !== 'sw.js').sort();
      const h = createHash('sha256');
      for (const f of files) { h.update(f); h.update(readFileSync(join(outDir, f))); }
      const id = h.digest('hex').slice(0, 12);
      // Precache the shell + hashed assets + small static files; big audio is cached lazily at runtime.
      const pre = ['./', ...files.filter((f) => !f.startsWith('audio/') && !f.endsWith('.map'))].map((f) => (f === './' ? f : './' + f));
      // The music is not content-hashed: its cache is named after a hash of the audio files (manifest + m4a), so a
      // deploy that does not touch audio keeps the player's cached copy and one that does gets a fresh cache.
      const audio = files.filter((f) => f.startsWith('audio/') && /\.(m4a|json)$/.test(f));
      const ah = createHash('sha256');
      for (const f of audio) { ah.update(f); ah.update(readFileSync(join(outDir, f))); }
      const audioId = ah.digest('hex').slice(0, 12);
      const src = readFileSync(swPath, 'utf8')
        .replace("const BUILD_ID = '__BUILD_ID__'", `const BUILD_ID = '${id}'`)
        .replace("const PRECACHE = /*__PRECACHE__*/ ['./']", `const PRECACHE = ${JSON.stringify(pre)}`)
        .replace("const AUDIO_ID = '__AUDIO_ID__'", `const AUDIO_ID = '${audioId}'`)
        .replace('const AUDIO_FILES = /*__AUDIO_FILES__*/ []', `const AUDIO_FILES = ${JSON.stringify(audio.map((f) => './' + f))}`);
      if (src.includes('__BUILD_ID__')) throw new Error('sw.js build id token was not replaced');
      if (src.includes('/*__PRECACHE__*/')) throw new Error('sw.js precache token was not replaced');
      if (src.includes('__AUDIO_ID__') || src.includes('/*__AUDIO_FILES__*/')) throw new Error('sw.js audio tokens were not replaced');
      writeFileSync(swPath, src);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [swBuildPlugin()],
  build: {
    outDir: 'dist', sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 900,
    // v3 P0: the throwaway diorama prototype is a second page; the game entry is unchanged
    // v3 P2: the real v3 game is a third page (v3.html); index.html (the live v2 game) and its service worker are unchanged
    rollupOptions: { input: { main: 'index.html', proto: 'proto.html', v3: 'v3.html' } },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
