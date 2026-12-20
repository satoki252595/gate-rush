// Static build of the flat-renderer flow harness (dev/flow.html) for long QA runs without HMR reloads.
//   npx vite build --config dev/vite.flow.config.ts && npx vite preview --config dev/vite.flow.config.ts --port 4174
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(__dirname, '..'),
  base: './',
  publicDir: resolve(__dirname, '../public'),
  build: { outDir: (process.env.GR_QA_DIR || '.scratch/gamebot-qa/v2') + '/flow-dist', emptyOutDir: true, rollupOptions: { input: { flow: resolve(__dirname, 'flow.html') } } },
  preview: { host: '0.0.0.0' },
});
