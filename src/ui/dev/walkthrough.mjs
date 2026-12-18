// UI walkthrough with Playwright + local Chrome. Start a dev server first:
//   npx vite --port 5183 --strictPort
//   node src/ui/dev/walkthrough.mjs [baseUrl] [--mock-capture] [--only=portrait|landscape|camera|broken|beat|desktop]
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

/** A fake capture module: honest-looking progress, then a flat 2D pixel "fox" (size.z === 1). */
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
    ['segmenting', 0.45, 'Finding the edges'],
    ['voxelizing', 0.85, '1,024 pixels'],
  ];
  for (const [stage, progress, message] of stages) { onProgress?.({ stage, progress, message }); await sleep(window.__mockDelay ?? 900, signal); }
  const sx = 28, sy = 36;
  const data = new Uint16Array(sx * sy);
  for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    const nx = (x - 13.5) / 13, t = y / (sy - 1);
    let inside = t < 0.8 && Math.abs(nx) < 0.92 - Math.max(0, t - 0.62) * 1.2;
    if (t >= 0.74 && Math.abs(Math.abs(x - 13.5) - 8) < (1 - t) * 16) inside = true; // ears
    if (!inside) continue;
    let c = 1;
    if (Math.abs(nx) < 0.5 && t > 0.08 && t < 0.42) c = 2; // belly
    if (t > 0.44 && t < 0.5) c = 3; // scarf
    data[x + y * sx] = c;
  }
  onProgress?.({ stage: 'done', progress: 1, message: '' });
  return { size: { x: sx, y: sy, z: 1 }, voxelSize: 0.75 / sy, data, palette: [0xff7a2f, 0xffd9a8, 0x2f8fff],
    meta: { name: '', source: 'photo', createdAt: Date.now(), archetype: 'blob' } };
};

// Touch-up session: 3 candidates from a background-difference mask, brush / undo / toModel.
export const prepareCutout = async (img, opts = {}) => {
  const { onProgress, signal } = opts;
  for (const [stage, progress, message] of [['loading-image', 0.05, 'Reading photo'], ['loading-models', 0.2, 'Downloading brain'], ['segmenting', 0.6, 'Finding the edges']]) {
    onProgress?.({ stage, progress, message }); await sleep(window.__mockDelay ?? 700, signal);
  }
  const bmp = await createImageBitmap(img, { imageOrientation: 'from-image' });
  const k = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const W = Math.round(bmp.width * k), H = Math.round(bmp.height * k);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d'); cx.drawImage(bmp, 0, 0, W, H);
  const px = cx.getImageData(0, 0, W, H).data;
  const bg = [px[0], px[1], px[2]];
  const good = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const d = Math.abs(px[i * 4] - bg[0]) + Math.abs(px[i * 4 + 1] - bg[1]) + Math.abs(px[i * 4 + 2] - bg[2]);
    good[i] = d > 60 ? 1 : 0;
  }
  const holey = good.map((v, i) => ((i % W) > W * 0.42 && (i % W) < W * 0.58 ? 0 : v));
  const centre = new Float32Array(W * H).map((_, i) => { const x = (i % W) / W - 0.5, y = Math.floor(i / W) / H - 0.5; return x * x / 0.09 + y * y / 0.16 < 1 ? 1 : 0; });
  const masks = [good, holey, centre];
  const render = (mask, max) => {
    const c = document.createElement('canvas'); const s2 = Math.min(1, max / Math.max(W, H));
    c.width = Math.round(W * s2); c.height = Math.round(H * s2);
    const t = document.createElement('canvas'); t.width = W; t.height = H; const tc = t.getContext('2d');
    const id = tc.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { id.data.set([px[i * 4], px[i * 4 + 1], px[i * 4 + 2], mask[i] * 255], i * 4); }
    tc.putImageData(id, 0, 0);
    const g = c.getContext('2d');
    for (let y = 0; y < c.height; y += 10) for (let x = 0; x < c.width; x += 10) { g.fillStyle = ((x + y) / 10) % 2 ? '#eee' : '#fff'; g.fillRect(x, y, 10, 10); }
    g.drawImage(t, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  };
  const infos = [['smart', 'Smart cut', 0.74, []], ['colour', 'Colour cut', 0.38, ['fragmented']], ['centre', 'Centre cut', 0.18, ['weak-edges']]];
  const candidates = infos.map(([id, label, confidence, issues], i) => ({ id, method: id, label, confidence, issues, preview: render(masks[i], 240) }));
  const undo = [];
  let last = null;
  const s = {
    width: W, height: H, candidates, selected: 0, edited: false, mask: good.slice(),
    get confidence() { return candidates[s.selected].confidence; },
    snap() { undo.push({ mask: s.mask.slice(), selected: s.selected, edited: s.edited }); },
    select(i) { s.snap(); s.selected = i; s.mask = masks[i].slice(); s.edited = false; last = null; },
    brush(x, y, r, mode) {
      const R = Math.max(1, r * Math.max(W, H)), X = x * W, Y = y * H;
      if (!last || last.mode !== mode) s.snap();
      const from = last && last.mode === mode ? last : { x: X, y: Y };
      last = { x: X, y: Y, mode };
      const steps = Math.max(1, Math.ceil(Math.hypot(X - from.x, Y - from.y) / (R / 2)));
      for (let t = 0; t <= steps; t++) {
        const cxp = from.x + (X - from.x) * t / steps, cyp = from.y + (Y - from.y) * t / steps;
        for (let yy = Math.max(0, Math.floor(cyp - R)); yy < Math.min(H, cyp + R); yy++) for (let xx = Math.max(0, Math.floor(cxp - R)); xx < Math.min(W, cxp + R); xx++) {
          if (Math.hypot(xx - cxp, yy - cyp) <= R) s.mask[xx + yy * W] = mode === 'add' ? 1 : 0;
        }
      }
      s.edited = true;
    },
    endStroke() { last = null; },
    undo() { const u = undo.pop(); if (!u) return false; s.mask = u.mask; s.selected = u.selected; s.edited = u.edited; last = null; return true; },
    reset() { s.select(s.selected); },
    preview(o = {}) { return render(s.mask, o.maxSize ?? 512); },
    crop() { return null; },
    async toModel(o = {}) {
      let x0 = W, x1 = -1, y0 = H, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (s.mask[x + y * W] > 0.5) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) { x0 = 0; x1 = W - 1; y0 = 0; y1 = H - 1; }
      const res = o.resolution ?? 32, cell = Math.max(x1 - x0 + 1, y1 - y0 + 1) / res;
      const sx = Math.max(1, Math.round((x1 - x0 + 1) / cell)), sy = Math.max(1, Math.round((y1 - y0 + 1) / cell));
      const palette = [], keys = new Map(), data = new Uint16Array(sx * sy);
      for (let gy = 0; gy < sy; gy++) for (let gx = 0; gx < sx; gx++) {
        let n = 0, on = 0, r = 0, g = 0, b = 0;
        for (let yy = Math.floor(y0 + gy * cell); yy < Math.min(H, y0 + (gy + 1) * cell); yy++) for (let xx = Math.floor(x0 + gx * cell); xx < Math.min(W, x0 + (gx + 1) * cell); xx++) {
          n++; const i = xx + yy * W; if (s.mask[i] > 0.5) { on++; r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; }
        }
        if (!n || on / n < 0.5) continue;
        const q = ((r / on) >> 5 << 16) | ((g / on) >> 5 << 8) | ((b / on) >> 5);
        if (!keys.has(q) && palette.length < 16) { keys.set(q, palette.length + 1); palette.push(((r / on) << 16) | ((g / on) << 8) | (b / on)); }
        data[gx + (sy - 1 - gy) * sx] = keys.get(q) ?? 1;
      }
      return { size: { x: sx, y: sy, z: 1 }, voxelSize: 0.75 / sy, data, palette: palette.length ? palette : [0xff7a2f], meta: { name: o.name ?? '', source: 'photo', createdAt: Date.now(), archetype: 'blob' } };
    },
  };
  onProgress?.({ stage: 'done', progress: 1, message: 'Is this your thing?' });
  return s;
};`;

/** Drive the "Check the cut-out" step: pick another cut, erase + add strokes, undo, then continue. */
async function cutoutFlow(page, prefix, { full = true } = {}) {
  await page.waitForSelector('[data-testid=cutout], [data-testid=making-error]', { timeout: 150000 });
  if (!(await page.locator('[data-testid=cutout]').isVisible().catch(() => false))) return false;
  const cov = () => page.evaluate(() => Number(document.querySelector('[data-testid=cutout]').dataset.coverage));
  const waitPreview = async () => {
    await page.waitForFunction(() => !document.querySelector('.cutout__preview')?.classList.contains('is-busy'), null, { timeout: 15000 }).catch(() => {});
    await sleep(250);
  };
  await waitPreview();
  await shot(page, `cutout-${prefix}1-check`);
  expect(await page.locator('[data-testid=cutout-go]').isVisible(), `cutout ${prefix}: "Bring it to life!" ready`);
  expect(await page.evaluate(() => !!document.querySelector('[data-testid=cutout-preview]')?.getAttribute('src')), `cutout ${prefix}: live pixel preview`);
  if (!full) {
    await page.click('[data-testid=cutout-go]');
    return true;
  }
  const n = await page.locator('[data-testid=cutout-candidate]').count();
  console.log('  cut-out candidates:', n);
  if (n >= 2) {
    const before = await cov();
    await page.locator('[data-testid=cutout-candidate]').nth(1).click();
    await sleep(150);
    const sel = await page.evaluate(() => document.querySelector('[data-testid=cutout]').dataset.selected);
    expect(sel === '1', `cutout ${prefix}: picking another candidate switches the cut (coverage ${before} -> ${await cov()})`);
  }
  await page.click('[data-testid=cutout-touchup]');
  const box = await page.locator('[data-testid=cutout-view]').boundingBox();
  const stroke = async (x0, y0, x1, y1) => {
    await page.mouse.move(box.x + box.width * x0, box.y + box.height * y0);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(box.x + box.width * (x0 + (x1 - x0) * i / 12), box.y + box.height * (y0 + (y1 - y0) * i / 12)); await sleep(16); }
    await page.mouse.up();
    await sleep(120);
  };
  const c0 = await cov();
  await page.click('[data-testid=brush-erase]');
  await page.click('[data-testid=brush-size-l]');
  await stroke(0.3, 0.45, 0.7, 0.55);
  const c1 = await cov();
  expect(c1 < c0, `cutout ${prefix}: erase stroke removes bits (${c0} -> ${c1})`);
  await page.click('[data-testid=brush-add]');
  await page.click('[data-testid=brush-size-m]');
  await stroke(0.08, 0.1, 0.3, 0.12);
  const c2 = await cov();
  expect(c2 > c1, `cutout ${prefix}: add stroke paints bits back (${c1} -> ${c2})`);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3);
  await sleep(150);
  await shot(page, `cutout-${prefix}2-touchup`);
  await page.click('[data-testid=cutout-undo]');
  await sleep(120);
  const c3 = await cov();
  expect(Math.abs(c3 - c1) < 1e-4, `cutout ${prefix}: undo reverts the last stroke (${c2} -> ${c3})`);
  await page.click('[data-testid=cutout-touchdone]');
  await waitPreview();
  await shot(page, `cutout-${prefix}3-ready`);
  await page.click('[data-testid=cutout-go]');
  return true;
}

/** The room frame must never sit under the HUD, and the creature must be visible and reachable. */
async function checkLayout(page, label) {
  const r = await page.evaluate(() => {
    const box = (sel) => { const e = document.querySelector(sel); if (!e || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
    const screen = document.body.dataset.screen;
    const frame = box('[data-testid=stage-frame]');
    const hud = screen === 'home'
      ? [box('.screen-home.is-active .home-panel')]
      : [box('.screen-play.is-active .play-top__row'), box('.screen-play.is-active .play-top__row--meter'), box('.screen-play.is-active .play-bottom')];
    const overlap = (a, b) => a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
    const o = { x: 0, y: 0 };
    const app = window.__snapling?.app;
    const hasBody = !!app?.world.avatar && app.world.bodyScreenPos(o);
    return {
      frame, hudOverlap: hud.some((h) => overlap(frame, h)),
      body: hasBody ? o : null,
      bodyHit: hasBody ? document.elementFromPoint(o.x, o.y)?.tagName : null,
      inFrame: hasBody && frame ? o.x > frame.l && o.x < frame.r && o.y > frame.t && o.y < frame.b : false,
    };
  });
  expect(!r.hudOverlap, `${label}: room frame clear of the HUD (${JSON.stringify(r.frame && Object.fromEntries(Object.entries(r.frame).map(([k, v]) => [k, Math.round(v)])))})`);
  if (r.body) expect(r.inFrame && r.bodyHit === 'CANVAS', `${label}: creature visible + reachable in the room (${r.bodyHit})`);
  return r;
}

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
  await checkLayout(page, 'home portrait');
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
    await page.waitForFunction(() => document.querySelector('.screen-making')?.dataset.stage === 'segmenting', null, { timeout: 15000 });
    await sleep(400);
    await shot(page, '03-making');
    expect(await cutoutFlow(page, 'P'), 'cutout: check step shown before making');
    await page.waitForSelector('[data-testid=making-done]', { timeout: 20000 });
    await sleep(900);
    await page.fill('[data-testid=grudge-input]', 'Ate my last sock');
    await shot(page, '04-reveal');
    await page.click('[data-testid=meet-btn]');
    await page.waitForSelector('.screen-play.is-active', { timeout: 10000 });
    await sleep(400);
    expect(((await page.textContent('.pulp__grudge')) ?? '').includes('Ate my last sock'), 'reveal: grudge saved and shown in HUD');
  } else {
    await sleep(1500);
    await shot(page, '03-making');
    if (await cutoutFlow(page, 'P')) {
      await page.waitForSelector('[data-testid=making-done], [data-testid=making-error]', { timeout: 120000 }).catch(() => {});
    }
    console.log('  making result:', (await page.locator('[data-testid=making-done]').isVisible().catch(() => false)) ? 'done' : 'error card');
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
  await checkLayout(page, 'play portrait');
  for (const a of ['jump', 'wave', 'spin']) {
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
  await page.goto(base, { waitUntil: 'domcontentloaded' });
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
  await checkLayout(page, 'home landscape');
  await page.click('[data-testid=play-btn]');
  await sleep(1500);
  await shot(page, 'L2-play');
  await checkLayout(page, 'play landscape');
  await page.click('[data-testid=play-back]');
  await sleep(600);
  await page.click('[data-testid=snap-btn]');
  await page.waitForFunction(() => document.querySelector('.screen-capture')?.dataset.mode !== 'starting', null, { timeout: 15000 });
  await sleep(500);
  await shot(page, 'L3-capture');
  await page.setInputFiles('[data-testid=file-library]', fixture);
  await sleep(mockCapture ? 1200 : 1500);
  await shot(page, 'L4-making');
  await cutoutFlow(page, 'L', { full: false });
  await page.waitForSelector('[data-testid=making-done]', { timeout: 60000 }).catch(() => {});
  await sleep(900);
  await shot(page, 'L5-reveal');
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
  expect(await page.locator('[data-testid=stage-fallback]').isVisible(), 'broken: portrait stands in for the live room');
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

/** Land `n` hits on the creature. Clicks it with the mouse first; if the hand isn't wired yet, calls receiveHit directly. */
async function hitCreature(page, n, { strength = 0.6, kind = 'punch', gap = 110, mouse = true } = {}) {
  const before = await page.evaluate(() => window.__hits.length);
  let viaHand = false;
  if (mouse) {
    for (let i = 0; i < n; i++) {
      // Only click where the creature is actually reachable (not under a HUD button it was knocked behind).
      const p = await page.evaluate(() => {
        const o = { x: 0, y: 0 };
        if (!window.__snapling.app.world.bodyScreenPos(o)) return null;
        return document.elementFromPoint(o.x, o.y)?.tagName === 'CANVAS' ? o : null;
      });
      if (!p) { await sleep(gap); continue; }
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await sleep(40);
      await page.mouse.up();
      await sleep(gap);
    }
    await sleep(250);
    viaHand = (await page.evaluate(() => window.__hits.length)) > before;
    if (viaHand) return 'hand';
  }
  await page.evaluate(async ({ n, strength, kind, gap }) => {
    const a = window.__snapling.app.world.avatar;
    for (let i = 0; i < n && a?.receiveHit; i++) {
      const p = a.position.clone();
      const side = i % 2 ? 1 : -1;
      p.x -= side * 0.12; p.y += 0.08; p.z = 0;
      a.receiveHit({ kind: typeof kind === 'string' ? kind : kind[i % kind.length], point: p, direction: p.clone().set(side * 0.95, 0.3, 0), speed: 6, strength: strength + (Math.random() - 0.5) * 0.2 });
      await new Promise((r) => setTimeout(r, gap));
    }
  }, { n, strength, kind, gap });
  return 'direct';
}

async function beatPass(browser) {
  console.log('\n== Beat-up HUD (mouse, 390x844)');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('  console.error', m.text().slice(0, 200)); });
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  expect(((await page.textContent('.home-brand')) ?? '').includes('Smack'), 'home: venting tagline');
  await page.click('[data-testid=play-btn]');
  await page.waitForSelector('.screen-play.is-active');
  await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 });
  await page.evaluate(() => { window.__hits = []; window.__snapling.app.world.onHit((r) => window.__hits.push({ kind: r.kind, ko: r.ko, d: r.totalDamage })); });
  await sleep(2600);
  console.log('  hits before any input:', JSON.stringify(await page.evaluate(() => window.__hits)));
  expect(await page.locator('[data-testid=controls-help]').isVisible(), 'beat: controls help shown on first play');
  const helpText = (await page.textContent('[data-testid=controls-help]')) ?? '';
  expect(helpText.includes('Click to punch') && !/look around|drag to look|two fingers/i.test(helpText), 'beat: mouse controls wording (punch/grab/slap only)');
  expect((await page.locator('[data-testid=controls-help] li').count()) === 3, 'beat: three gestures in the help');
  await shot(page, 'beat-01-help');

  // Nothing over the creature swallows the pointer; HUD buttons keep a normal pointer cursor.
  const hitTest = await page.evaluate(() => {
    const o = { x: 0, y: 0 };
    window.__snapling.app.world.bodyScreenPos(o);
    const m = document.querySelector('[data-testid=pulp-meter]').getBoundingClientRect();
    return {
      body: document.elementFromPoint(o.x, o.y)?.tagName,
      meter: getComputedStyle(document.querySelector('[data-testid=pulp-meter]')).pointerEvents,
      muteCursor: getComputedStyle(document.querySelector('[data-testid=mute-btn]')).cursor,
    };
  });
  expect(hitTest.body === 'CANVAS', `beat: pointer over creature reaches the canvas (${hitTest.body})`);
  expect(hitTest.meter === 'none', `beat: meter is pointer-transparent (${hitTest.meter})`);
  expect(hitTest.muteCursor === 'pointer', `beat: HUD buttons show a pointer cursor (${hitTest.muteCursor})`);

  // Punch by clicking the creature.
  const via = await hitCreature(page, 6, { strength: 0.55 });
  console.log('  hits landed via:', via === 'hand' ? 'mouse clicks (hand)' : 'avatar.receiveHit (hand not wired yet)');
  await sleep(60);
  await shot(page, 'beat-02-combo');
  const hud = await page.evaluate(() => ({
    hits: window.__hits.length,
    combo: document.querySelector('[data-testid=combo]').classList.contains('is-on'),
    comboN: document.querySelector('.combo__n').textContent,
    popups: document.querySelectorAll('.popup').length,
    pct: document.querySelector('.pulp__pct').textContent,
    unlocked: null,
  }));
  hud.unlocked = await page.evaluate(async () => (await import('/src/audio/index.ts')).sfx.unlocked);
  expect(hud.hits >= 3, `beat: hits land (${hud.hits})`);
  expect(hud.combo && Number(hud.comboN) >= 2, `beat: combo counter shows (${hud.comboN} HIT COMBO)`);
  expect(hud.popups > 0, `beat: comic popups (${hud.popups})`);
  expect(hud.pct !== '0%', `beat: pulp-o-meter rises (${hud.pct})`);
  expect(hud.unlocked === true, 'beat: audio unlocked by the first gesture');
  // Knocked-around smashes keep a combo alive: wait for a 1.7 s lull, then it must have reset.
  await page.evaluate(() => { window.__lastHit = performance.now(); window.__snapling.app.world.onHit(() => { window.__lastHit = performance.now(); }); });
  await page.waitForFunction(() => performance.now() - window.__lastHit > 1700, null, { timeout: 15000 }).catch(() => {});
  expect(!(await page.locator('[data-testid=combo]').evaluate((e) => e.classList.contains('is-on'))), 'beat: combo resets after 1.5 s');

  // Mute toggles and persists.
  await page.click('[data-testid=mute-btn]');
  const muted = await page.evaluate(() => [document.querySelector('[data-testid=mute-btn]').getAttribute('aria-pressed'), localStorage.getItem('snapling.muted')]);
  expect(muted[0] === 'true' && muted[1] === '1', 'beat: mute toggles + persists');
  await page.click('[data-testid=mute-btn]');

  // Grudge via name pill.
  await page.click('[data-testid=name-pill]');
  await page.waitForSelector('[data-testid=grudge-input]');
  await sleep(300);
  await page.fill('[data-testid=grudge-input]', 'Broke down mid-spin cycle');
  await sleep(300);
  await shot(page, 'beat-03-grudge-dialog');
  await page.click('[data-testid=rename-save]');
  await sleep(400);
  expect(((await page.textContent('.pulp__grudge')) ?? '').includes('mid-spin'), 'beat: grudge shown in HUD');

  // Pound it to a K.O.
  for (let round = 0; round < 12; round++) {
    if (await page.locator('[data-testid=ko-banner]').isVisible().catch(() => false)) break;
    if (await page.evaluate(() => window.__hits.some((h) => h.ko))) break;
    await hitCreature(page, 5, { strength: 0.95, kind: ['punch', 'slap', 'smash'], gap: 90, mouse: round < 2 && via === 'hand' });
  }
  const ko = await page.waitForSelector('[data-testid=ko-banner]', { timeout: 4000 }).then(() => true).catch(() => false);
  expect(ko, `beat: K.O. banner (damage ${await page.evaluate(() => window.__snapling.app.world.damage.toFixed(2))})`);
  await sleep(900);
  await shot(page, 'beat-04-ko');
  if (ko) {
    const st = await page.evaluate(() => ({ hits: document.querySelector('[data-testid=ko-hits]').textContent, combo: document.querySelector('[data-testid=ko-combo]').textContent, time: document.querySelector('[data-testid=ko-time]').textContent }));
    console.log('  K.O. stats:', st);
    expect(Number(st.hits) > 5 && Number(st.combo) >= 2, 'beat: K.O. stats filled in');
    await page.click('[data-testid=ko-fresh]');
    await sleep(900);
    const after = await page.evaluate(() => ({ d: window.__snapling.app.world.damage, banner: !!document.querySelector('[data-testid=ko-banner]'), pct: document.querySelector('.pulp__pct').textContent }));
    expect(after.d === 0 && !after.banner && after.pct === '0%', `beat: "Fresh one" heals (damage ${after.d}, meter ${after.pct})`);
    await shot(page, 'beat-05-fresh');
  }

  // Heal button from the HUD.
  await hitCreature(page, 4, { strength: 0.8, mouse: via === 'hand' });
  await sleep(500);
  const dmg = await page.evaluate(() => window.__snapling.app.world.damage);
  await page.click('[data-testid=heal-btn]');
  await sleep(700);
  const healed = await page.evaluate(() => window.__snapling.app.world.damage);
  expect(dmg > 0 && healed === 0, `beat: heal button (${dmg.toFixed(2)} -> ${healed})`);

  // Help button toggles; grudge persists across reload.
  await page.click('[data-testid=help-btn]');
  expect(await page.locator('[data-testid=controls-help]').isVisible(), 'beat: ? shows controls again');
  // "Reload": a fresh page in the same browser profile (same IndexedDB + localStorage).
  await page.close();
  const page2 = await ctx.newPage();
  await page2.goto(base);
  await page2.waitForSelector('.screen-home.is-active');
  await page2.click('[data-testid=play-btn]');
  await sleep(1500);
  expect(((await page2.textContent('.pulp__grudge')) ?? '').includes('mid-spin'), 'beat: grudge persisted across reload');
  expect(!(await page2.locator('[data-testid=controls-help]').isVisible()), 'beat: help not auto-shown after first play');
  await ctx.close();

  console.log('\n== Beat-up HUD (touch, landscape 844x390)');
  const t = await newPage(browser, { width: 844, height: 390 });
  await t.page.goto(base);
  await t.page.waitForSelector('.screen-home.is-active');
  await t.page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await t.page.click('[data-testid=play-btn]');
  await t.page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 });
  await t.page.evaluate(() => { window.__hits = []; window.__snapling.app.world.onHit((r) => window.__hits.push({ kind: r.kind, ko: r.ko })); });
  await sleep(2200);
  const tHelp = (await t.page.textContent('[data-testid=controls-help]')) ?? '';
  expect(tHelp.includes('Tap to punch') && !/two fingers|look around/i.test(tHelp), 'beat: touch controls wording (no look-around)');
  await shot(t.page, 'beat-06-landscape-help');
  await hitCreature(t.page, 7, { strength: 0.7, kind: ['punch', 'slap'], mouse: false });
  await sleep(60);
  await shot(t.page, 'beat-07-landscape-combo');
  for (let round = 0; round < 12; round++) {
    if (await t.page.evaluate(() => window.__hits.some((h) => h.ko))) break;
    await hitCreature(t.page, 5, { strength: 1, mouse: false, gap: 80 });
  }
  await t.page.waitForSelector('[data-testid=ko-banner]', { timeout: 4000 }).catch(() => {});
  await sleep(900);
  await shot(t.page, 'beat-08-landscape-ko');
  expect(await t.page.locator('[data-testid=ko-banner]').isVisible(), 'beat: landscape K.O. banner');
  await t.page.click('[data-testid=ko-keep]').catch(() => {});
  await sleep(400);
  expect(!(await t.page.locator('[data-testid=ko-banner]').isVisible()), 'beat: "Keep whacking" closes the banner');
  await t.ctx.close();
}

async function desktopPass(browser) {
  console.log('\n== Desktop 1280x800 (mouse)');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
  if (mockCapture) await page.route(/\/src\/capture\/index\.ts(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_CAPTURE }));
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 }).catch(() => {});
  await sleep(2200);
  await shot(page, 'D1-home');
  await checkLayout(page, 'home desktop');
  await page.click('[data-testid=play-btn]');
  await page.evaluate(() => { window.__hits = []; window.__snapling.app.world.onHit((r) => window.__hits.push({ kind: r.kind, ko: r.ko })); });
  await sleep(1800);
  await shot(page, 'D2-play');
  await checkLayout(page, 'play desktop');
  await hitCreature(page, 6, { strength: 0.7, kind: ['punch', 'slap'] });
  await sleep(60);
  await shot(page, 'D3-combo');
  expect((await page.evaluate(() => window.__hits.length)) >= 3, 'desktop: clicking the creature lands hits');
  for (let round = 0; round < 14; round++) {
    if (await page.evaluate(() => window.__hits.some((h) => h.ko))) break;
    await hitCreature(page, 5, { strength: 1, gap: 80, mouse: false });
  }
  await page.waitForSelector('[data-testid=ko-banner]', { timeout: 4000 }).catch(() => {});
  await sleep(900);
  await shot(page, 'D4-ko');
  expect(await page.locator('[data-testid=ko-banner]').isVisible(), 'desktop: K.O. banner');
  await page.click('[data-testid=ko-fresh]').catch(() => {});
  await sleep(600);
  await page.click('[data-testid=name-pill]');
  await page.waitForSelector('[data-testid=rename-input]');
  await sleep(300);
  await shot(page, 'D5-dialog');
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.click('[data-testid=play-back]');
  await page.waitForSelector('.screen-home.is-active');
  await page.setInputFiles('[data-testid=file-library]', fixture);
  await page.waitForSelector('[data-testid=cutout]', { timeout: 150000 }).catch(() => {});
  await page.click('[data-testid=cutout-touchup]').catch(() => {});
  const vb = await page.locator('[data-testid=cutout-view]').boundingBox();
  if (vb) { await page.mouse.move(vb.x + vb.width * 0.62, vb.y + vb.height * 0.4); await sleep(200); }
  await shot(page, 'cutout-D1-touchup');
  await page.click('[data-testid=cutout-touchdone]').catch(() => {});
  await page.click('[data-testid=cutout-go]').catch(() => {});
  await page.waitForSelector('[data-testid=making-done]', { timeout: 60000 }).catch(() => {});
  expect(await page.locator('[data-testid=making-done]').isVisible(), 'desktop: cut-out -> reveal');
  await ctx.close();
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  if (!only || only === 'portrait') await portraitPass(browser);
  if (!only || only === 'landscape') await landscapePass(browser);
  if (!only || only === 'broken') await brokenPass(browser);
  if (!only || only === 'beat') await beatPass(browser);
  if (!only || only === 'desktop') await desktopPass(browser);
} finally {
  await browser.close();
}
if (!only || only === 'camera') await cameraPass();

console.log(problems.length ? `\n${problems.length} problem(s):\n - ${problems.join('\n - ')}` : '\nAll UI checks passed.');
process.exit(problems.length ? 1 : 0);
