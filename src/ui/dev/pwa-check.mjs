// Checks the production PWA: manifest, service worker control, and an offline relaunch.
//   npx vite build && npx vite preview --port 5184 --strictPort
//   node src/ui/dev/pwa-check.mjs [http://localhost:5184/]
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const base = process.argv[2] ?? 'http://localhost:5184/';
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let ok = true;
const check = (c, m) => { console.log(c ? '  ok  ' : '  FAIL', m); ok &&= !!c; };

await page.goto(base);
await page.waitForSelector('.screen-home.is-active');
const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
check(manifest.name === 'Snapling' && manifest.icons.some((i) => i.purpose === 'maskable'), 'manifest served with maskable icon');
await page.evaluate(() => navigator.serviceWorker.ready);
await page.reload();
await page.waitForSelector('.screen-home.is-active');
check(await page.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page');
await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
await page.waitForTimeout(1500);
const cached = await page.evaluate(async () => {
  const keys = await caches.keys();
  const c = await caches.open(keys.find((k) => k.startsWith('snapling-')));
  return (await c.keys()).map((r) => new URL(r.url).pathname + (new URL(r.url).host.includes('font') ? ' (font)' : ''));
});
console.log('  cached:', cached.length, 'entries');
check(!cached.some((p) => /huggingface/.test(p)), 'no Hugging Face files in the SW cache');

await ctx.setOffline(true);
await page.reload();
await page.waitForSelector('.screen-home.is-active', { timeout: 15000 });
await page.waitForTimeout(3000);
await page.screenshot({ path: resolve(root, 'tests/out/ui-14-offline.png') });
check(await page.evaluate(() => document.body.dataset.world === 'ready'), 'offline relaunch: app shell + 3D world boot from cache');
check(errors.length === 0, `no page errors (${errors.join('; ')})`);
await browser.close();
process.exit(ok ? 0 : 1);
