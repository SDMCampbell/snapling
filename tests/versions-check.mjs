// Opens every version snapshot listed in public/versions/timeline.json from a production build
// (vite preview of dist/) and checks that it boots: the app mounts, the version badge shows, and
// there are no page errors. Usage: npm run build && node tests/versions-check.mjs
import { preview } from 'vite';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const timeline = JSON.parse(readFileSync(new URL('../public/versions/timeline.json', import.meta.url), 'utf8'));
const server = await preview({ preview: { port: 4198, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
const base = 'http://127.0.0.1:4198';
const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;
try {
  for (const v of timeline.versions) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(base)) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(`${base}/${v.path.replace(/index\.html$/, '')}`);
    let ok = true;
    try {
      await page.waitForFunction(() => (document.getElementById('app')?.children.length ?? 0) > 0 && !document.getElementById('splash'), null, { timeout: 20000 });
    } catch { ok = false; errors.push('app did not mount'); }
    const badge = await page.locator('.snap-version-badge').count();
    if (!badge) errors.push('no version badge');
    const pass = ok && badge && errors.length === 0;
    if (!pass) failed++;
    console.log(`${pass ? 'PASS' : 'FAIL'} v${v.version} ${v.title}${errors.length ? ' :: ' + errors.join(' | ') : ''}`);
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failed ? `VERSIONS FAIL (${failed})` : 'VERSIONS PASS');
process.exit(failed ? 1 : 0);
