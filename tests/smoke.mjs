// End-to-end smoke test: boots a Vite dev server, then drives the real app in local Chrome
// at phone size through home -> upload photo -> making (real pipeline) -> play -> gallery.
//   npm run smoke            (portrait + landscape + camera passes)
//   npm run smoke -- --only=portrait
// Screenshots land in tests/out/ui-*.png. Exits non-zero on any page error or failed check.
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = 5190;
const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { port, strictPort: true, host: '127.0.0.1', watch: null, hmr: false }, logLevel: 'warn' });
await server.listen();
const url = `http://127.0.0.1:${port}/`;
console.log('dev server', url);

const code = await new Promise((res) => {
  const p = spawn(process.execPath, [resolve(root, 'src/ui/dev/walkthrough.mjs'), url, ...process.argv.slice(2)], { stdio: 'inherit', cwd: root });
  p.on('exit', (c) => res(c ?? 1));
});
await server.close();
console.log(code === 0 ? 'SMOKE PASS' : 'SMOKE FAIL');
process.exit(code);
