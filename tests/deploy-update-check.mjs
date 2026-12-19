// Reproduces "the first launch after a deploy fails": a player has the game open/installed (service
// worker in control), a new deploy replaces every hashed asset, then the player launches again.
//
//   node tests/deploy-update-check.mjs            # current code for both deploys: must load first time
//   node tests/deploy-update-check.mjs --old-sw   # first deploy ships the previous service worker
//                                                 # (snapling-v5, stale-while-revalidate page)
//   node tests/deploy-update-check.mjs --html-asset # the launch's main script comes back as an HTML
//                                                 # page once: index.html's self-heal must recover
//
// Each "deploy" is a production build into dist/ (old files removed, as on Cloudflare), served by
// vite preview with missing files answered by an HTML page (as the old SPA fallback did).
import { build, preview } from 'vite';
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';

const oldSw = process.argv.includes('--old-sw');
const htmlAsset = process.argv.includes('--html-asset');
const PORT = 4197;
const base = `http://localhost:${PORT}`;

async function deploy(tag) {
  await build({
    logLevel: 'warn',
    plugins: [{ name: 'deploy-tag', transform: (code, id) => (/src[\\/]main\.ts$/.test(id) ? `${code}\n;globalThis.__snaplingDeploy = ${JSON.stringify(tag)};` : null) }],
  });
}

await deploy('one');
if (oldSw) {
  // The previous deploy: its service worker, and a page without the self-heal script.
  writeFileSync('dist/sw.js', execSync('git show 041d71a:public/sw.js'));
  writeFileSync('dist/index.html', readFileSync('dist/index.html', 'utf8').replace(/<script>\s*\/\/ Self-heal[\s\S]*?<\/script>/, ''));
}
const phaseOneJs = readFileSync('dist/index.html', 'utf8').match(/assets\/index-[^"]+\.js/)[0];
const server = await preview({ preview: { port: PORT, strictPort: true }, logLevel: 'warn' });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
let page = await ctx.newPage();
await page.goto(base);
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload(); // now controlled by the service worker, page cached
await page.waitForFunction(() => !!navigator.serviceWorker.controller);
await page.waitForTimeout(500);
await page.close();

await deploy('two');
const currentJs = readFileSync('dist/index.html', 'utf8').match(/assets\/index-[^"]+\.js/)[0];

page = await ctx.newPage();
if (htmlAsset) {
  let served = false;
  await ctx.route(/\/assets\/index-[^/]+\.js$/, (route) => {
    if (served) return route.fallback();
    served = true;
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>not found</title>' });
  });
}
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text().slice(0, 160)); });
page.on('pageerror', (e) => problems.push(String(e).slice(0, 160)));
let navigations = 0;
page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations++; });
const assetLog = [];
page.on('response', (r) => { if (r.request().isNavigationRequest()) assetLog.push(`page ${r.status()} sw=${r.fromServiceWorker()}`); if (r.url().includes('/assets/index-')) assetLog.push(`${r.status()} ${r.headers()['content-type']} ${r.url().split('/').pop()} sw=${r.fromServiceWorker()}`); });
await page.goto(base);
let mounted = true;
try {
  await page.waitForFunction(() => (document.getElementById('app')?.children.length ?? 0) > 0 && !document.getElementById('splash'), null, { timeout: 20000 });
} catch { mounted = false; }
const loadedJs = await page.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => s.includes('/assets/index-')) ?? '');
console.log(JSON.stringify({ phaseOneJs, oldSw, htmlAsset, mounted, navigations, assetLog, currentDeploy: loadedJs.endsWith(currentJs), problems }, null, 1));
await browser.close();
await new Promise((r) => server.httpServer.close(r));
const pass = mounted && loadedJs.endsWith(currentJs) && (!htmlAsset || navigations >= 2);
console.log(pass ? 'DEPLOY UPDATE PASS' : 'DEPLOY UPDATE FAIL');
process.exit(pass ? 0 : 1);
