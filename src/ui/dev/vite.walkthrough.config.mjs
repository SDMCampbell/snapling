// Dev server config for UI walkthroughs: same as the project config, but no HMR/file watching,
// so edits by other builders don't reload the page mid-test.
//   npx vite --config src/ui/dev/vite.walkthrough.config.mjs --port 5183 --strictPort --bypass-lock
import base from '../../../vite.config.ts';

export default (env) => {
  const cfg = typeof base === 'function' ? base(env) : base;
  return {
    ...cfg,
    root: process.cwd(),
    server: { ...(cfg.server ?? {}), hmr: false, watch: { ignored: ['**/*'] } },
  };
};
