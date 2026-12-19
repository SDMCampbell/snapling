// Opens every version snapshot listed in public/versions/timeline.json from a production build
// (vite preview of dist/) and checks that it boots: the app mounts, the version badge shows, and
// there are no page errors. Then walks the in-game timeline viewer at desktop and phone size. Usage: npm run build && node tests/versions-check.mjs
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
  // The in-game timeline: preselect from ?timeline=N, step to the next version, open it, come back
  // with the snapshot's "Latest" badge, and return to the live game from the viewer.
  const featured = timeline.versions.filter((v) => v.featured);
  const pick = featured[Math.max(0, featured.length - 2)].version;
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844, hasTouch: true, isMobile: true }]) {
    const { width, height, ...rest } = vp;
    const ctx = await browser.newContext({ viewport: { width, height }, ...rest });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const step = async (label, fn) => { try { await fn(); } catch (e) { errors.push(`${label}: ${String(e).split('\n')[0]}`); } };
    await step('open viewer', async () => {
      await page.goto(`${base}/?timeline=${pick}`);
      await page.getByTestId('timeline').waitFor({ timeout: 20000 });
      await page.getByTestId('timeline-detail').filter({ hasText: `v${pick}` }).waitFor({ timeout: 5000 });
    });
    const next = timeline.versions.find((v) => v.version > pick)?.version ?? pick;
    await step('next', async () => {
      await page.getByTestId('timeline-next').click();
      await page.getByTestId('timeline-detail').filter({ hasText: `v${next}` }).waitFor({ timeout: 5000 });
    });
    await step('open version', async () => {
      await page.getByTestId('timeline-open').click();
      await page.waitForURL(new RegExp(`/versions/v${next}/`), { timeout: 10000 });
      await page.locator('.snap-version-badge').waitFor({ timeout: 20000 });
    });
    await step('badge back to latest', async () => {
      await page.locator('.snap-version-badge a', { hasText: 'Latest' }).click();
      await page.waitForURL(`${base}/`, { timeout: 10000 });
    });
    await step('return to best', async () => {
      await page.goto(`${base}/?timeline=0`);
      await page.getByTestId('timeline-best').click();
      await page.waitForURL((u) => u.pathname === '/' && !u.search.includes('timeline'), { timeout: 10000 });
    });
    const pass = errors.length === 0;
    if (!pass) failed++;
    console.log(`${pass ? 'PASS' : 'FAIL'} timeline flow ${width}x${height}${errors.length ? ' :: ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failed ? `VERSIONS FAIL (${failed})` : 'VERSIONS PASS');
process.exit(failed ? 1 : 0);
