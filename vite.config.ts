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
      const src = readFileSync(swPath, 'utf8')
        .replace("const BUILD_ID = '__BUILD_ID__'", `const BUILD_ID = '${id}'`)
        .replace("const PRECACHE = /*__PRECACHE__*/ ['./']", `const PRECACHE = ${JSON.stringify(pre)}`);
      if (src.includes('__BUILD_ID__')) throw new Error('sw.js build id token was not replaced');
      if (src.includes('/*__PRECACHE__*/')) throw new Error('sw.js precache token was not replaced');
      writeFileSync(swPath, src);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [swBuildPlugin()],
  build: { outDir: 'dist', sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
