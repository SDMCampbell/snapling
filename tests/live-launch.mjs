// Launch the live site in a persistent browser profile (like a returning player) and report what
// loaded. Usage: node tests/live-launch.mjs <label>   (profile in tests/out/live-profile)
import { chromium } from 'playwright';
const url = process.env.SNAPLING_URL ?? 'https://snapling.dooged.com/';
const ctx = await chromium.launchPersistentContext('tests/out/live-profile', { channel: 'chrome', viewport: { width: 390, height: 844 } });
const page = ctx.pages()[0] ?? await ctx.newPage();
const problems = [], assets = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text().slice(0, 140)); });
page.on('response', (r) => { if (/\/assets\/index-/.test(r.url())) assets.push(`${r.status()} ${(r.headers()['content-type'] ?? '').split(';')[0]} ${r.url().split('/').pop()} sw=${r.fromServiceWorker()}`); });
let navs = 0;
page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs++; });
await page.goto(url);
let mounted = true;
try { await page.waitForFunction(() => (document.getElementById('app')?.children.length ?? 0) > 0 && !document.getElementById('splash'), null, { timeout: 25000 }); } catch { mounted = false; }
await page.waitForTimeout(2500);
const sw = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return r?.active?.scriptURL ? 'active' : 'none'; });
console.log(JSON.stringify({ label: process.argv[2], mounted, navs, sw, assets, problems }));
await ctx.close();
