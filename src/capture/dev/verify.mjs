// Playwright check of the photo -> voxel pipeline in real Chrome.
// 1) npx vite --port 5181 --strictPort   2) node src/capture/dev/verify.mjs [fixture,...] [auto|heuristic|both] [device]
// Screenshots -> tests/out/2d-pixel-<fixture>-<path>.png (DEMO=1 also shoots Bean) ; prints a JSON summary per run.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const fixtures = (process.argv[2] ?? 'cat,mug,plant,duck').split(',');
const mode = process.argv[3] ?? 'both';
const device = process.argv[4] ?? 'auto';
const qualities = mode === 'both' ? ['heuristic', 'auto'] : [mode];
mkdirSync('tests/out', { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: process.env.HEADED ? false : true,
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1100, height: 660 } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[browser ${m.type()}]`, m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5181/src/capture/dev/index.html');
await page.waitForFunction(() => window.__ready === true);
const gpu = await page.evaluate(async () => { const a = await navigator.gpu?.requestAdapter(); return a ? { ok: true, f16: a.features.has('shader-f16') } : { ok: false }; });
console.log('webgpu:', JSON.stringify(gpu));
if (process.env.DEMO) { await page.screenshot({ path: 'tests/out/2d-pixel-demo-bean.png' }); }

for (const q of qualities) {
  for (const fx of fixtures) {
    const url = fx.includes('/') ? fx : `/tests/fixtures/${fx}.jpg`;
    const name = fx.split('/').pop().replace(/\.\w+$/, '');
    const ml = process.env.ML ? JSON.parse(process.env.ML) : undefined; // e.g. ML='{"segModel":"Xenova/modnet"}'
    const summary = await page.evaluate(([u, quality, dev, mlc]) => window.__run(u, { quality, device: dev, ml: mlc }), [url, q, device, ml]);
    const { progressLog, ...rest } = summary;
    console.log(`\n=== ${name} (${q})`, JSON.stringify(rest));
    if (process.env.LOG) console.log(progressLog.join('\n'));
    await page.screenshot({ path: `tests/out/2d-pixel-${name}-${summary.path}${process.env.TAG ? '-' + process.env.TAG : ''}.png`, fullPage: false });
  }
}
await browser.close();
