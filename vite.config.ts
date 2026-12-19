import { defineConfig, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

/**
 * transformers.js loads the ONNX Runtime WASM (~27 MB) from jsDelivr at runtime
 * (env.backends.onnx.wasm.wasmPaths, set by transformers.js itself), but Vite still emits a copy
 * into dist/assets because onnxruntime-web references it with `new URL(..., import.meta.url)`.
 * That copy is never requested, and it is larger than Cloudflare's 25 MiB per-file asset limit,
 * so drop it from the build output.
 */
function dropBundledOrtWasm(): Plugin {
  return {
    name: 'snapling:drop-bundled-ort-wasm',
    apply: 'build',
    generateBundle(_opts, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm[^/]*\.wasm$/.test(name)) delete bundle[name];
      }
    },
  };
}

// `npm run dev`        -> http://localhost:5173 (desktop testing, Playwright)
// `npm run dev:phone`  -> https://<lan-ip>:5173 (camera + PWA need HTTPS on phones)
/**
 * Dev server only: /versions/v<N>/ (as the timeline and the snapshot badges link it) would fall
 * back to the live game's index.html; serve the snapshot page instead, as production does.
 */
function serveVersionSnapshots(): Plugin {
  return {
    name: 'snapling:serve-version-snapshots',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const m = req.url?.match(/^\/versions\/(v\d+)\/(\?.*)?$/);
        if (m) req.url = `/versions/${m[1]}/index.html${m[2] ?? ''}`;
        next();
      });
    },
  };
}

// `npm run build`      -> dist/ (deployed to Cloudflare Workers static assets, see wrangler.jsonc)
// `npm run snapshot`   -> mode 'snapshot': a relative-base build saved as public/versions/v<N>/ (scripts/snapshot.mjs)
export default defineConfig(({ mode }) => ({
  plugins: [...(mode === 'phone' ? [basicSsl()] : []), dropBundledOrtWasm(), serveVersionSnapshots()],
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  optimizeDeps: { exclude: ['jolt-physics'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rolldownOptions: {
      output: {
        // Big third-party code gets its own long-lived chunks: they rarely change between
        // deploys (better caching), and version snapshots share them instead of duplicating MBs.
        codeSplitting: {
          groups: [
            { name: 'vendor-jolt', test: /node_modules[\\/]jolt-physics/ },
            { name: 'vendor-three', test: /node_modules[\\/]three/ },
          ],
        },
      },
    },
  },
  worker: { format: 'es', plugins: () => [dropBundledOrtWasm()] },
}));
