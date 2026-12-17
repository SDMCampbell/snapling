// Dev-harness server config: the app's config without HMR, so concurrent edits by other
// builders don't reload the page in the middle of a Playwright run.
// Usage: npx vite --config src/engine/dev/vite.nohmr.config.mjs --port 5180 --strictPort
import { defineConfig, mergeConfig } from 'vite';
import base from '../../../vite.config.ts';

export default defineConfig((env) => {
  const b = typeof base === 'function' ? base(env) : base;
  return mergeConfig(b, {
    server: {
      hmr: false,
      // other builders' folders change constantly; don't let them invalidate our run
      watch: { ignored: ['**/src/avatar/**', '**/src/ui/**', '**/src/capture/**', '**/src/voxel/**', '**/src/audio/**'] },
    },
  });
});
