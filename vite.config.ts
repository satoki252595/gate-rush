import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Stamps dist/sw.js with a content-hash build id + precache list, and the HTML with the same id in
 *  <meta name="gr-build"> (R1: a page that is already this build ignores the worker's update message). */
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
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'gr-build', content: '__GR_BUILD__' }, injectTo: 'head' }],
    closeBundle() {
      const swPath = join(outDir, 'sw.js');
      if (!existsSync(swPath)) return;
      const files = walk(outDir).map((p) => relative(outDir, p).split(sep).join('/')).filter((f) => f !== 'sw.js').sort();
      const h = createHash('sha256');
      for (const f of files) { h.update(f); h.update(readFileSync(join(outDir, f))); }
      const id = h.digest('hex').slice(0, 12);
      // Precache the shell + hashed assets + small static files; big audio is cached lazily at runtime.
      // (R1) exactly what the game needs offline: the shell, its hashed assets, the icons + manifest, the credits page.
      // Not: the audio (its own cache below), docs, the social card (crawlers only). (U1 B4) The v3.html redirect for old
      // links IS precached (an old bookmark opened offline lands on the game).
      const NOT_PRE = new Set(['social-card.jpg']);
      const pre = ['./', ...files.filter((f) => !f.startsWith('audio/') && !f.endsWith('.map') && !f.endsWith('.md') && !NOT_PRE.has(f))].map((f) => (f === './' ? f : './' + f));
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
      // the pages carry the same id (hashed above with the placeholder in place, so the stamp does not feed back)
      for (const f of files.filter((x) => x.endsWith('.html'))) {
        const hp = join(outDir, f);
        const html = readFileSync(hp, 'utf8');
        if (html.includes('__GR_BUILD__')) writeFileSync(hp, html.split('__GR_BUILD__').join(id));
      }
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
    // R1 (release): the v3 game is the front page and the only page built. public/v3.html redirects old links to ./;
    // the v2 page and the diorama prototype (proto.html) are no longer built (their sources stay for the tests).
    rollupOptions: { input: { main: 'index.html' } },
  },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
