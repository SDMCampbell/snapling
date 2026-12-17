// Dev-harness server for the avatar playtests: the project config, but with no file watching or
// HMR, so concurrent edits elsewhere in the repo can't reload the page mid-test.
// npx vite --config src/avatar/dev/vite.harness.config.mjs --port 5182 --strictPort
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('../../..', import.meta.url)),
  server: { host: '127.0.0.1', watch: null, hmr: false },
  optimizeDeps: { exclude: ['jolt-physics'] },
  worker: { format: 'es' },
});
