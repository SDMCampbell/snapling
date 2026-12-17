// UI walkthrough with Playwright + local Chrome. Start a dev server first:
//   npx vite --port 5183 --strictPort
//   node src/ui/dev/walkthrough.mjs [baseUrl] [--mock-capture] [--only=portrait|landscape|camera]
// Screenshots -> tests/out/ui-*.png. Exits 1 on uncaught page errors or failed assertions.
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outDir = resolve(root, 'tests/out');
mkdirSync(outDir, { recursive: true });
const fixture = resolve(root, 'tests/fixtures/ui-photo.png');

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('http')) ?? 'http://localhost:5183/';
const mockCapture = args.includes('--mock-capture');
const only = args.find((a) => a.startsWith('--only='))?.slice(7);

const problems = [];
const shot = async (page, name) => {
  await page.screenshot({ path: resolve(outDir, `ui-${name}.png`) });
  console.log('  shot', `tests/out/ui-${name}.png`);
};
const expect = (cond, msg) => { if (!cond) { problems.push(msg); console.log('  FAIL', msg); } else console.log('  ok  ', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A fake capture module: honest-looking progress, then a voxel "fox" model. */
const MOCK_CAPTURE = `
const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')); });
});
export const photoToVoxel = async (img, opts = {}) => {
  const { onProgress, signal } = opts;
  const stages = [
    ['loading-image', 0.05, 'Reading photo'],
    ['loading-models', 0.15, 'Downloading brain (12 MB)'],
    ['segmenting', 0.4, 'Finding the edges'],
    ['estimating-depth', 0.65, 'Measuring bumps'],
    ['voxelizing', 0.9, '8,214 blocks'],
  ];
  for (const [stage, progress, message] of stages) { onProgress?.({ stage, progress, message }); await sleep(window.__mockDelay ?? 900, signal); }
  const sx = 24, sy = 30, sz = 16;
  const data = new Uint16Array(sx * sy * sz);
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    const nx = (x - 11.5) / 12, nz = (z - 7.5) / 8, t = y / (sy - 1);
    let inside = t < 0.82 && nx * nx + nz * nz < 1 - Math.max(0, t - 0.6) * 2;
    if (t >= 0.7 && Math.abs(Math.abs(x - 11.5) - 7) < (1 - t) * 14 && Math.abs(nz) < 0.5) inside = true;
    if (!inside) continue;
    let c = 1;
    if (z > sz * 0.65 && Math.abs(x - 11.5) < 6 && t < 0.45) c = 2;
    if (t > 0.42 && t < 0.5) c = 3;
    data[x + y * sx + z * sx * sy] = c;
  }
  onProgress?.({ stage: 'done', progress: 1, message: '' });
  return { size: { x: sx, y: sy, z: sz }, voxelSize: 0.7 / sy, data, palette: [0xff7a2f, 0xffd9a8, 0x2f8fff],
    meta: { name: '', source: 'photo', createdAt: Date.now(), archetype: 'biped' } };
};`;

async function newPage(browser, viewport, opts = {}) {
  const ctx = await browser.newContext({
    viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    reducedMotion: opts.reducedMotion ? 'reduce' : 'no-preference',
    permissions: opts.permissions ?? [],
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('  console.error', m.text());
    if (m.type() === 'warning' && /\[ui\]/.test(m.text())) console.log('  console.warn', m.text().slice(0, 160));
  });
  if (mockCapture) {
    await page.route(/\/src\/capture\/index\.ts(\?.*)?$/, (route) =>
      route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_CAPTURE }));
  }
  return { ctx, page };
}

async function portraitPass(browser) {
  console.log('\n== Portrait 390x844');
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 });
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await sleep(2500);
  await shot(page, '01-home');
  expect(await page.locator('[data-testid=snap-btn]').isVisible(), 'home: snap button visible');
  expect((await page.locator('[data-testid=creature-card]').count()) >= 1, 'home: Bean in gallery strip');

  // Storage round trip in the real page.
  const rt = await page.evaluate(async () => {
    const s = await import('/src/ui/storage.ts');
    const d = await import('/src/voxel/demo.ts');
    const m = d.createDemoModel();
    const rec = s.modelToRecord(m, 'x');
    const back = s.recordToModel(rec);
    let same = back.data.length === m.data.length;
    for (let i = 0; same && i < m.data.length; i++) same = back.data[i] === m.data[i];
    return { same, raw: m.data.byteLength, rle: rec.rle.byteLength };
  });
  expect(rt.same, `storage: RLE round trip (raw ${rt.raw} B -> ${rt.rle} B)`);

  // Capture (no camera in headless -> fallback)
  await page.click('[data-testid=snap-btn]');
  await page.waitForSelector('.screen-capture.is-active');
  await page.waitForFunction(() => document.querySelector('.screen-capture')?.dataset.mode !== 'starting', null, { timeout: 15000 });
  await sleep(600);
  await shot(page, '02-capture');
  const mode = await page.evaluate(() => document.querySelector('.screen-capture').dataset.mode);
  console.log('  capture mode:', mode);

  // Feed the photo through the file input (the camera fallback path).
  await page.setInputFiles('[data-testid=file-camera]', fixture);
  await page.waitForSelector('.screen-making.is-active');
  if (mockCapture) {
    await page.waitForFunction(() => document.querySelector('.screen-making')?.dataset.stage === 'estimating-depth', null, { timeout: 15000 });
    await sleep(400);
    await shot(page, '03-making');
    await page.waitForSelector('[data-testid=making-done]', { timeout: 20000 });
    await sleep(900);
    await shot(page, '04-reveal');
    await page.waitForSelector('.screen-play.is-active', { timeout: 10000 });
  } else {
    await sleep(1500);
    await shot(page, '03-making');
    const done = await page.locator('[data-testid=making-done]').isVisible().catch(() => false);
    const err = await page.locator('[data-testid=making-error]').isVisible().catch(() => false);
    console.log('  making result:', done ? 'done' : err ? 'error card' : 'still working');
    if (!done && !err) {
      await page.waitForSelector('[data-testid=making-done], [data-testid=making-error]', { timeout: 120000 }).catch(() => {});
    }
    if (await page.locator('[data-testid=making-error]').isVisible().catch(() => false)) {
      await shot(page, '04-making-error');
      await page.click('[data-testid=making-home]');
      await page.waitForSelector('.screen-home.is-active');
      await page.click('[data-testid=play-btn]');
    } else {
      await shot(page, '04-reveal');
      await page.waitForSelector('.screen-play.is-active', { timeout: 10000 });
    }
  }

  // Play
  await page.waitForSelector('.screen-play.is-active');
  await sleep(1800);
  await shot(page, '05-play');
  for (const a of ['jump', 'wave', 'spin', 'sleep']) {
    await page.click(`[data-testid=act-${a}]`, { force: true }).catch(() => {});
    await sleep(300);
  }
  await sleep(800);
  await shot(page, '06-play-actions');

  // Rename via name pill
  await page.click('[data-testid=name-pill]');
  await page.waitForSelector('[data-testid=rename-input]');
  await sleep(400);
  await page.fill('[data-testid=rename-input]', 'Sir Wobbles');
  await shot(page, '07-rename');
  await page.click('[data-testid=rename-save]');
  await sleep(500);
  expect((await page.textContent('.namepill__text'))?.trim() === 'Sir Wobbles', 'play: rename updates name pill');

  // Gallery
  await page.click('[data-testid=play-gallery]');
  await page.waitForSelector('[data-testid=gallery-grid]');
  await sleep(600);
  await shot(page, '08-gallery');
  const cards = await page.locator('[data-testid=gallery-card]').count();
  console.log('  gallery cards:', cards);

  if (cards >= 2) {
    // Delete the newest (first non-Bean) creature.
    await page.locator('.gallery-grid__item').nth(1).locator('[data-testid=card-more]').click();
    await page.waitForSelector('[data-testid=action-delete]');
    await sleep(400);
    await shot(page, '09-actions');
    await page.click('[data-testid=action-delete]');
    await page.waitForSelector('[data-testid=dialog-confirm]');
    await sleep(500);
    await shot(page, '10-delete-confirm');
    await page.click('[data-testid=dialog-confirm]');
    await sleep(600);
    const after = await page.locator('[data-testid=gallery-card]').count();
    expect(after === cards - 1, 'gallery: delete removes the card');
    await shot(page, '11-after-delete');
  }
  await page.click('[data-testid=sheet-close]');
  await sleep(400);

  // Persistence: reload and check the gallery survived.
  const before = await page.evaluate(() => localStorage.getItem('snapling.active'));
  await page.reload();
  await page.waitForSelector('.screen-home.is-active');
  await sleep(1500);
  const afterActive = await page.evaluate(() => localStorage.getItem('snapling.active'));
  expect(before === afterActive, 'prefs: active creature remembered across reload');
  await shot(page, '12-home-reload');
  await ctx.close();
}

async function landscapePass(browser) {
  console.log('\n== Landscape 844x390');
  const { ctx, page } = await newPage(browser, { width: 844, height: 390 });
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await sleep(2000);
  await shot(page, 'L1-home');
  await page.click('[data-testid=play-btn]');
  await sleep(1500);
  await shot(page, 'L2-play');
  await page.click('[data-testid=play-back]');
  await sleep(600);
  await page.click('[data-testid=snap-btn]');
  await page.waitForFunction(() => document.querySelector('.screen-capture')?.dataset.mode !== 'starting', null, { timeout: 15000 });
  await sleep(500);
  await shot(page, 'L3-capture');
  await page.setInputFiles('[data-testid=file-library]', fixture);
  await sleep(mockCapture ? 2200 : 1500);
  await shot(page, 'L4-making');
  await ctx.close();
}

async function cameraPass() {
  console.log('\n== Live camera (fake device)');
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 }, { permissions: ['camera'] });
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.click('[data-testid=snap-btn]');
  await page.waitForFunction(() => document.querySelector('.screen-capture')?.dataset.mode !== 'starting', null, { timeout: 15000 });
  await sleep(1200);
  const mode = await page.evaluate(() => document.querySelector('.screen-capture').dataset.mode);
  expect(mode === 'live', 'capture: live camera with fake device');
  await shot(page, '13-capture-live');
  if (mode === 'live') {
    await page.evaluate(() => { window.__mockDelay = 2500; });
    await page.click('[data-testid=shutter]');
    await page.waitForSelector('.screen-making.is-active', { timeout: 5000 });
    expect(true, 'capture: shutter goes to making');
    await sleep(800);
    await page.click('[data-testid=making-cancel]');
    await page.waitForSelector('.screen-home.is-active', { timeout: 5000 });
    expect(true, 'making: cancel returns home');
  }
  await ctx.close();
  await browser.close();
}

/** Other modules replaced by throwing stubs: the UI must stay friendly and never white-screen. */
async function brokenPass(browser) {
  console.log('\n== Broken modules (engine + capture throw)');
  const { ctx, page } = await newPage(browser, { width: 390, height: 844 });
  const stub = (what) => `export const ${what} = async () => { throw new Error('${what} not implemented'); };`;
  await page.route(/\/src\/engine\/index\.ts(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: stub('createGame') }));
  await page.unroute(/\/src\/capture\/index\.ts(\?.*)?$/).catch(() => {});
  await page.route(/\/src\/capture\/index\.ts(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: stub('photoToVoxel') }));
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world === 'failed', null, { timeout: 20000 });
  await sleep(1500);
  await shot(page, 'B1-home-broken');
  expect(await page.locator('[data-testid=engine-chip]').isVisible(), 'broken: home shows the "napping" chip');
  expect(await page.locator('[data-testid=stage-fallback]').isVisible(), 'broken: 2D portrait stands in for 3D');
  await page.click('[data-testid=play-btn]');
  await sleep(800);
  await shot(page, 'B2-play-broken');
  expect(await page.locator('[data-testid=play-error]').isVisible(), 'broken: play shows a friendly error card');
  await page.click('[data-testid=play-back]');
  await sleep(500);
  await page.setInputFiles('[data-testid=file-library]', fixture);
  await page.waitForSelector('[data-testid=making-error]', { timeout: 10000 });
  await sleep(700);
  await shot(page, 'B3-making-error');
  expect(true, 'broken: capture failure shows an error card');
  const text = (await page.textContent('body')) ?? '';
  expect(text.trim().length > 0, 'broken: never a white screen');
  await ctx.close();
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  if (!only || only === 'portrait') await portraitPass(browser);
  if (!only || only === 'landscape') await landscapePass(browser);
  if (!only || only === 'broken') await brokenPass(browser);
} finally {
  await browser.close();
}
if (!only || only === 'camera') await cameraPass();

console.log(problems.length ? `\n${problems.length} problem(s):\n - ${problems.join('\n - ')}` : '\nAll UI checks passed.');
process.exit(problems.length ? 1 : 0);
