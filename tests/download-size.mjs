// Measures what a first-time player downloads: opening the game, then making a first creature from
// a photo, and (with --sharp) opting in to the "Sharper cut-out". Serves dist/ (run `npm run build`
// first). Bytes are as transferred (compressed), in MiB. Each run is a fresh browser profile.
//   node tests/download-size.mjs [--gpu] [--sharp] [--wait=SECONDS] [--size=390x844] [--photo=path]
//     --gpu    let Chrome use WebGPU, like a desktop (default: no WebGPU, like many phones)
//     --sharp  after the first cut-out, take the "Sharper cut-out" offer (needs WebGPU + shader-f16)
//     --wait   seconds between opening the photo picker (which starts the cutter warm-up) and
//              picking the photo; 0 = photo arrives while the warm-up is still downloading
//     --headed show the browser
// Screenshots: tests/out/download/*.png
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
import { chromium } from 'playwright';

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const gpu = process.argv.includes('--gpu');
const sharp = process.argv.includes('--sharp');
const headed = process.argv.includes('--headed');
const wait = Number(arg('wait', '0'));
const [vw, vh] = arg('size', '390x844').split('x').map(Number);
const photo = arg('photo', 'tests/fixtures/real-synth/bear-table.jpg');
const phone = vw < 700;
const tag = `${gpu ? 'gpu' : 'nogpu'}-${vw}x${vh}`;
const outDir = 'tests/out/download';
mkdirSync(outDir, { recursive: true });
const shot = (page, name) => page.screenshot({ path: `${outDir}/${name}-${tag}.png` }).then(() => console.log(`  shot ${outDir}/${name}-${tag}.png`));

const server = await preview({ preview: { port: 4196, strictPort: true, host: '127.0.0.1' }, logLevel: 'warn' });
const browser = await chromium.launch({
  channel: 'chrome', headless: !headed,
  args: gpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU'] : ['--disable-gpu', '--disable-features=WebGPU'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, isMobile: phone, hasTouch: phone });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  PAGEERROR', e.message));
  let phase = 'open';
  const tally = { open: new Map(), photo: new Map(), sharp: new Map() };
  ctx.on('requestfinished', async (r) => {
    const ph = phase;
    let bytes = 0;
    try { const s = await r.sizes(); bytes = s.responseBodySize + s.responseHeadersSize; } catch { return; }
    const u = new URL(r.url());
    const key = `${u.host}${u.pathname.length > 70 ? u.pathname.slice(0, 35) + '…' + u.pathname.slice(-30) : u.pathname}`;
    tally[ph].set(key, (tally[ph].get(key) ?? 0) + bytes);
  });
  await page.goto('http://127.0.0.1:4196/');
  await page.waitForFunction(() => !document.getElementById('splash'), null, { timeout: 30000 });
  const hasGpu = await page.evaluate(async () => {
    const a = navigator.gpu && await navigator.gpu.requestAdapter();
    return a ? (a.features.has('shader-f16') ? 'webgpu+f16' : 'webgpu') : 'none';
  });
  await page.waitForTimeout(5000);
  // Everything the making screen says while it works (download progress text included).
  await page.evaluate(() => {
    window.__said = [];
    new MutationObserver(() => {
      const t = document.querySelector('.making__detail')?.textContent;
      if (t && window.__said.at(-1) !== t) window.__said.push(t);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  phase = 'photo';
  const [fc] = await Promise.all([page.waitForEvent('filechooser', { timeout: 15000 }), page.getByRole('button', { name: /upload/i }).first().click()]);
  if (wait > 0) await page.waitForTimeout(wait * 1000);
  const t0 = Date.now();
  await fc.setFiles(photo);
  await page.getByRole('button', { name: /bring it to life/i }).waitFor({ timeout: 300000 });
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  await page.waitForTimeout(1500);
  const said = await page.evaluate(() => window.__said);
  const offer = await page.evaluate(() => document.querySelector('[data-testid=cutout]')?.dataset.sharpOffer ?? 'none');
  await shot(page, 'cutout');

  let sharpSecs = null, sharpResult = null;
  if (sharp) {
    if (offer === 'none') throw new Error('no "Sharper cut-out" offer on this device');
    await page.click('[data-testid=cutout-sharp]');
    await page.waitForTimeout(400);
    await shot(page, 'sharp-offer');
    phase = 'sharp';
    const t1 = Date.now();
    await page.click('[data-testid=sharp-go]');
    await page.waitForFunction(() => Number(document.querySelector('[data-testid=sharp-progress]')?.getAttribute('aria-valuenow')) >= 30, null, { timeout: 300000 });
    await shot(page, 'sharp-progress');
    await page.waitForFunction(() => ['done', 'kept'].includes(document.querySelector('[data-testid=cutout]')?.dataset.sharp), null, { timeout: 600000 });
    sharpSecs = ((Date.now() - t1) / 1000).toFixed(1);
    sharpResult = await page.evaluate(() => ({ state: document.querySelector('[data-testid=cutout]').dataset.sharp, hint: document.querySelector('[data-testid=cutout-hint]').textContent }));
    await page.waitForTimeout(1200);
    await shot(page, 'sharp-done');
  }

  const mb = (b) => (b / 1048576).toFixed(2);
  for (const ph of sharp ? ['open', 'photo', 'sharp'] : ['open', 'photo']) {
    const rows = [...tally[ph]].sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((s, [, b]) => s + b, 0);
    console.log(`\n== ${{ open: 'Opening the game', photo: 'First photo to cut-out', sharp: 'Sharper cut-out (opt-in)' }[ph]}: ${mb(total)} MB`);
    for (const [k, b] of rows.slice(0, 12)) console.log(`  ${mb(b).padStart(7)} MB  ${k}`);
  }
  console.log(`\nWebGPU adapter: ${hasGpu}; photo picked ${wait}s after opening the picker; cut-out ready in ${secs}s`);
  console.log(`Making screen said: ${said.map((s) => JSON.stringify(s)).join(' -> ')}`);
  console.log(`Sharper cut-out offer: ${offer}`);
  if (sharp) console.log(`Sharper cut-out: ${sharpResult.state} in ${sharpSecs}s ("${sharpResult.hint}")`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
