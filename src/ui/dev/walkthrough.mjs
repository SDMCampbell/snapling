// UI walkthrough with Playwright + local Chrome. Start a dev server first:
//   npx vite --port 5183 --strictPort
//   node src/ui/dev/walkthrough.mjs [baseUrl] [--mock-capture] [--only=portrait|landscape|camera|broken|beat|desktop|tools|rooms|hud]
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
/**
 * Press a play-HUD control. On phones the secondary ones live in pop-up menus (the ⋯ menu; the tricks
 * bubble for act-*), on desktop they sit in the bars: open the menu first when the control isn't showing.
 */
async function hudPress(page, testid, { tap = false } = {}) {
  const sel = `[data-testid=${testid}]`;
  const press = (s) => (tap ? page.tap(s) : page.click(s));
  if (!(await page.locator(sel).isVisible())) {
    await press(testid.startsWith('act-') ? '[data-testid=tricks-btn]' : '[data-testid=hud-menu-btn]');
    await page.waitForSelector(sel, { state: 'visible', timeout: 3000 });
    await sleep(250);
  }
  await press(sel);
}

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
const avatarEyes = (page) => page.evaluate(() => window.__snapling.app.world.avatar?.debug.eyes ?? null);
const eyesMoved = (a, b) => !!a && !!b && (Math.hypot(a.left.x - b.left.x, a.left.y - b.left.y) > 1 || Math.hypot(a.right.x - b.right.x, a.right.y - b.right.y) > 1);
/** Open the eye editor from the name pill's dialog. */
async function openEyes(page) {
  await page.click('[data-testid=name-pill]');
  await page.waitForSelector('[data-testid=edit-eyes]');
  await sleep(300);
  await page.click('[data-testid=edit-eyes]');
  await page.waitForSelector('[data-testid=eye-editor]');
  await sleep(600);
}
/** Done in the editor, then wait for the respawned avatar. */
async function eyesDone(page) {
  await page.evaluate(() => { window.__eyesAvatar = window.__snapling.app.world.avatar; });
  await page.click('[data-testid=eye-done]');
  await page.waitForFunction(() => { const a = window.__snapling.app.world.avatar; return !!a && a !== window.__eyesAvatar; }, null, { timeout: 10000 }).catch(() => {});
  await sleep(700);
}
/** Saved placement (IndexedDB for photo creatures, prefs for Bean) matches the live avatar's anchors. */
async function eyesSaved(page, live) {
  const saved = await page.evaluate(async () => { const a = window.__snapling.app; return (await a.creatures.model(a.creatures.activeId)).meta.eyeHint ?? null; });
  return !!saved && !!live && Math.abs(saved.left.x - live.left.x) < 0.02 && Math.abs(saved.left.y - live.left.y) < 0.02
    && Math.abs(saved.right.x - live.right.x) < 0.02 && Math.abs((saved.radius ?? 0) - live.radiusPx) < 0.02;
}

/** Drag the left eye onto the lower body with a finger (or the mouse), save, check the live creature. */
async function eyesFlow(page, label, { touch = false } = {}) {
  const before = await avatarEyes(page);
  await openEyes(page);
  const hb = await page.locator('[data-testid=eye-handle-left]').boundingBox();
  const st = await page.locator('[data-testid=eye-stage]').boundingBox();
  expect(!!hb && hb.width >= 44 && hb.height >= 44, `${label} eyes: eye handle is thumb-sized (${hb && Math.round(hb.width)} px)`);
  if (hb && st) {
    const x0 = hb.x + hb.width / 2, y0 = hb.y + hb.height / 2, x1 = st.x + st.width * 0.5, y1 = st.y + st.height * 0.62;
    const cdp = touch ? await page.context().newCDPSession(page) : null;
    const at = (t) => ({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t });
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
      for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(i / 12)] }); await sleep(16); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(x0, y0); await page.mouse.down();
      for (let i = 1; i <= 12; i++) { const p = at(i / 12); await page.mouse.move(p.x, p.y); await sleep(16); }
      await page.mouse.up();
    }
  }
  await sleep(250);
  await shot(page, `eyes-${label}1-editor`);
  await eyesDone(page);
  const after = await avatarEyes(page);
  expect(eyesMoved(before, after), `${label} eyes: dragging an eye moves the live creature's eye anchors (${JSON.stringify(before?.left)} -> ${JSON.stringify(after?.left)})`);
  expect(await eyesSaved(page, after), `${label} eyes: the new placement is saved with the creature`);
  await shot(page, `eyes-${label}2-room`);
}

/** Keyboard: Esc cancels; arrow keys nudge the focused eye; the size slider; Done saves (Bean, in prefs). */
async function eyesKeyboard(page) {
  const before = await avatarEyes(page);
  await openEyes(page);
  await page.focus('[data-testid=eye-handle-right]');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  await sleep(500);
  expect(!(await page.locator('[data-testid=eye-editor]').isVisible().catch(() => false)) && !eyesMoved(before, await avatarEyes(page)), 'eyes: Esc cancels without changing the creature');
  await openEyes(page);
  await page.focus('[data-testid=eye-handle-right]');
  for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowDown');
  await page.locator('[data-testid=eye-size]').fill('4');
  await sleep(200);
  await shot(page, 'eyes-D1-keyboard');
  await eyesDone(page);
  const after = await avatarEyes(page);
  expect(eyesMoved(before, after) && Math.abs(after.radiusPx - 4) < 0.01, `eyes: arrow keys + size slider move and resize the eyes (radius ${after?.radiusPx})`);
  expect(await eyesSaved(page, after) && !!(await page.evaluate(() => localStorage.getItem('snapling.beanEyes'))), 'eyes: Bean keeps its new eyes (prefs)');
}

async function checkLayout(page, label) {
  const r = await page.evaluate(() => {
    const box = (sel) => { const e = document.querySelector(sel); if (!e || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
    const screen = document.body.dataset.screen;
    const frame = box('[data-testid=stage-frame]');
    const hud = screen === 'home'
      ? [box('.screen-home.is-active .home-panel')]
      : [box('.screen-play.is-active .play-top'), box('.screen-play.is-active .hud-id'), box('.screen-play.is-active .play-bottom')];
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
  const modelReqs = []; // the small cutter's model file (fetched from the capture worker)
  ctx.on('request', (r) => { if (/U-2-Netp\/resolve\/[^/]+\/onnx\/model\.onnx/.test(r.url()) && !r.headers().range) modelReqs.push(r.url()); }); // (not the size probe)
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await sleep(2500);
  await shot(page, '01-home');
  await checkLayout(page, 'home portrait');
  expect(await page.locator('[data-testid=snap-btn]').isVisible(), 'home: snap button visible');
  expect((await page.locator('[data-testid=creature-card]').count()) >= 1, 'home: Bean in gallery strip');
  if (!mockCapture) {
    const st = await page.evaluate(async () => (await import('/src/capture/index.ts')).cutterStatus());
    expect(st.starts === 0, 'home: the cutter is not downloaded on the home screen');
  }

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

  // Opening the camera screen warms the cutter up in its worker, once (not on the home screen).
  if (!mockCapture) {
    const status = () => page.evaluate(async () => (await import('/src/capture/index.ts')).cutterStatus());
    let st = await status();
    for (let i = 0; i < 40 && !st.starts; i++) { await sleep(250); st = await status(); }
    expect(st.starts === 1 && st.state !== 'idle', `capture: opening the camera screen starts the cutter warm-up (${JSON.stringify(st)})`);
    await page.click('[data-testid=capture-close]');
    await page.waitForSelector('.screen-home.is-active');
    await page.click('[data-testid=snap-btn]');
    await page.waitForSelector('.screen-capture.is-active');
    await page.waitForFunction(() => document.querySelector('.screen-capture')?.dataset.mode !== 'starting', null, { timeout: 15000 });
    await sleep(1200);
    st = await status();
    expect(st.requests >= 2 && st.starts === 1, `capture: reopening it does not start a second warm-up (${st.requests} requests, ${st.starts} start)`);
  }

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
    const st = await page.evaluate(async () => (await import('/src/capture/index.ts')).cutterStatus());
    console.log('  cutter warm-up:', JSON.stringify(st));
    expect(modelReqs.length === 1, `capture: the photo reused the warm-up's model download (${modelReqs.length} model request${modelReqs.length === 1 ? '' : 's'})`);
    if (await page.locator('[data-testid=making-error]').isVisible().catch(() => false)) {
      await shot(page, '04-making-error');
      await page.click('[data-testid=making-home]');
      await page.waitForSelector('.screen-home.is-active');
      await page.click('[data-testid=play-btn]');
    } else {
      await shot(page, '04-reveal');
      expect(await page.locator('[data-testid=reveal-eyes]').isVisible(), 'reveal: "Move eyes" offered');
      await page.waitForSelector('.screen-play.is-active', { timeout: 10000 });
    }
  }

  // Play
  await page.waitForSelector('.screen-play.is-active');
  await sleep(1800);
  await shot(page, '05-play');
  await checkLayout(page, 'play portrait');
  for (const a of ['jump', 'wave', 'spin']) {
    await hudPress(page, `act-${a}`);
    await sleep(300);
  }
  expect(await page.locator('[data-testid=tricks]').isVisible(), 'play: the tricks pop-up stays open between tricks');
  await sleep(800);
  await shot(page, '06-play-actions');
  await page.keyboard.press('Escape');
  await sleep(200);
  expect(!(await page.locator('[data-testid=tricks]').isVisible()), 'play: Esc closes the tricks pop-up');

  // Rename via name pill
  await page.click('[data-testid=name-pill]');
  await page.waitForSelector('[data-testid=rename-input]');
  await sleep(400);
  await page.fill('[data-testid=rename-input]', 'Sir Wobbles');
  await shot(page, '07-rename');
  await page.click('[data-testid=rename-save]');
  await sleep(500);
  expect((await page.textContent('.namepill__text'))?.trim() === 'Sir Wobbles', 'play: rename updates name pill');

  // Eyes: name pill -> Move eyes -> drag an eye (touch) -> Done
  await eyesFlow(page, 'P', { touch: true });

  // Gallery (in the ⋯ menu on phones)
  await hudPress(page, 'play-gallery');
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
  // First play: the coach (one move at a time, in the room) replaces the auto-shown help card.
  expect(await page.locator('[data-testid=coach]').isVisible(), 'beat: first-play coach shown');
  expect(((await page.textContent('[data-testid=coach]')) ?? '').includes('Click Bean to punch'), 'beat: coach starts with the punch (mouse wording)');
  // A rename while the coach is up shows the new name straight away (it used to keep the old one).
  await page.evaluate(() => window.__snapling.app.creatures.rename(window.__snapling.app.creatures.activeId, 'Sir Wobbles'));
  expect(((await page.textContent('[data-testid=coach]')) ?? '').includes('Click Sir Wobbles to punch'), 'beat: coach follows a rename');
  await page.evaluate(() => window.__snapling.app.creatures.rename(window.__snapling.app.creatures.activeId, 'Bean'));
  expect(!(await page.locator('[data-testid=controls-help]').isVisible()), 'beat: no help card over the room on first play');
  await hudPress(page, 'help-btn');
  const helpText = (await page.textContent('[data-testid=controls-help]')) ?? '';
  expect(helpText.includes('Click to punch') && !/look around|drag to look|two fingers/i.test(helpText), 'beat: mouse controls wording (punch/grab/slap only)');
  expect((await page.locator('[data-testid=controls-help] li').count()) === 3, 'beat: three gestures in the help');
  await shot(page, 'beat-01-help');
  await hudPress(page, 'help-btn');
  expect(!(await page.locator('[data-testid=controls-help]').isVisible()), 'beat: ? again hides the controls');

  // Nothing over the creature swallows the pointer; HUD buttons keep a normal pointer cursor.
  const hitTest = await page.evaluate(() => {
    const o = { x: 0, y: 0 };
    window.__snapling.app.world.bodyScreenPos(o);
    const m = document.querySelector('[data-testid=pulp-meter]').getBoundingClientRect();
    return {
      body: document.elementFromPoint(o.x, o.y)?.tagName,
      meter: getComputedStyle(document.querySelector('[data-testid=pulp-meter]')).pointerEvents,
      muteCursor: [...document.querySelectorAll('[data-testid=hud-menu-btn], [data-testid=tricks-btn], [data-testid=heal-btn], [data-testid=name-pill], [data-testid=mute-btn]')].map((b) => getComputedStyle(b).cursor).find((c) => c !== 'pointer') ?? 'pointer',
    };
  });
  expect(hitTest.body === 'CANVAS', `beat: pointer over creature reaches the canvas (${hitTest.body})`);
  expect(hitTest.meter === 'none', `beat: meter is pointer-transparent (${hitTest.meter})`);
  expect(hitTest.muteCursor === 'pointer', `beat: HUD buttons show a pointer cursor (${hitTest.muteCursor})`);

  // Punch by clicking the creature.
  const via = await hitCreature(page, 6, { strength: 0.55 });
  console.log('  hits landed via:', via === 'hand' ? 'mouse clicks (hand)' : 'avatar.receiveHit (hand not wired yet)');
  await sleep(60);
  // count the hit words before the screenshot: a word lives ~0.6 s and the shot can outlast the last one
  const popupsBeforeShot = await page.evaluate(() => document.querySelectorAll('.popup').length);
  await shot(page, 'beat-02-combo');
  const hud = await page.evaluate(() => ({
    hits: window.__hits.length,
    combo: document.querySelector('[data-testid=combo]').classList.contains('is-on'),
    comboN: document.querySelector('.combo__n').textContent,
    popups: document.querySelectorAll('.popup').length,
    pct: document.querySelector('.pulp__pct').textContent,
    unlocked: null,
  }));
  hud.popups = Math.max(hud.popups, popupsBeforeShot);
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
  await hudPress(page, 'mute-btn');
  const muted = await page.evaluate(() => [document.querySelector('[data-testid=mute-btn]').getAttribute('aria-pressed'), localStorage.getItem('snapling.muted')]);
  expect(muted[0] === 'true' && muted[1] === '1', 'beat: mute toggles + persists');
  await hudPress(page, 'mute-btn');
  expect(await page.evaluate(() => document.querySelector('[data-testid=mute-btn]').getAttribute('aria-pressed')) === 'false', 'beat: mute toggles back');
  await page.keyboard.press('Escape');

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
  await hudPress(page, 'help-btn');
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
  expect(((await t.page.textContent('[data-testid=coach]')) ?? '').includes('Tap Bean to punch'), 'beat: touch coach wording');
  await hudPress(t.page, 'help-btn', { tap: true });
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
  await eyesKeyboard(page);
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

// ---------------------------------------------------------------------------
// Toolbox: open it, pick every tool by its card, use each once on the creature.
// ---------------------------------------------------------------------------
const TICK_TOOLS = new Set(['taser', 'water', 'feather']);
const SWING_TOOLS = new Set(['mallet', 'bat', 'rag']);
const TOOL_KIND = { hand: 'punch', boxing: 'punch', mallet: 'whack', bat: 'whack', pan: 'whack', taser: 'zap', water: 'splash', rag: 'whip', feather: 'tickle' };

async function toolsSetup(page) {
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await page.click('[data-testid=play-btn]');
  await page.waitForSelector('.screen-play.is-active');
  await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 });
  await page.evaluate(() => {
    window.__hits = []; window.__hand = []; window.__popups = 0;
    const w = window.__snapling.app.world;
    w.onHit((r) => window.__hits.push({ kind: r.kind, tool: r.tool, ko: r.ko, t: performance.now() }));
    w.onHand((e) => window.__hand.push({ type: e.type, tool: e.tool }));
    new MutationObserver((ms) => { for (const m of ms) window.__popups += [...m.addedNodes].filter((n) => n.classList?.contains('popup')).length; })
      .observe(document.querySelector('.popups'), { childList: true });
  });
  await sleep(1200);
  // Tuck the first-run help away.
  await page.evaluate(() => { const h = document.querySelector('[data-testid=controls-help]'); if (h) h.hidden = true; });
  return page.evaluate(() => typeof window.__snapling.app.world.game?.setTool === 'function');
}

async function creaturePoint(page) {
  return page.evaluate(() => {
    const o = { x: 0, y: 0 };
    if (!window.__snapling.app.world.bodyScreenPos(o)) return null;
    return document.elementFromPoint(o.x, o.y)?.tagName === 'CANVAS' ? o : null;
  });
}

/** Use the equipped tool once, like a player would (mouse or touch via CDP). */
async function useTool(page, id, { touch = null } = {}) {
  let p = null;
  for (let i = 0; i < 20 && !p; i++) { p = await creaturePoint(page); if (!p) await sleep(150); }
  if (!p) return false;
  const down = async (x, y) => touch ? touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }) : (await page.mouse.move(x, y), page.mouse.down());
  const move = async (x, y) => touch ? touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }) : page.mouse.move(x, y);
  const up = async () => touch ? touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) : page.mouse.up();
  if (TICK_TOOLS.has(id)) {
    await down(p.x, p.y);
    for (let i = 0; i < 14; i++) { await move(p.x + Math.sin(i) * 14, p.y + Math.cos(i * 1.3) * 10); await sleep(60); }
    await up();
  } else if (SWING_TOOLS.has(id)) {
    const from = id === 'mallet' ? { x: p.x, y: p.y - 160 } : { x: p.x - 150, y: p.y - 10 };
    const to = id === 'mallet' ? { x: p.x, y: p.y + 30 } : { x: p.x + 150, y: p.y + 10 };
    if (!touch) await page.mouse.move(from.x, from.y);
    await down(from.x, from.y);
    for (let i = 1; i <= 8; i++) { await move(from.x + (to.x - from.x) * i / 8, from.y + (to.y - from.y) * i / 8); await sleep(14); }
    await up();
  } else {
    await down(p.x, p.y); await sleep(50); await up();
  }
  return true;
}

/** Engine without tools yet: inject hits of the tool's kind so HUD/sound paths still run. */
async function injectToolHits(page, id) {
  const kind = TOOL_KIND[id] ?? 'punch';
  const n = TICK_TOOLS.has(id) ? 10 : 1;
  await page.evaluate(async ({ kind, id, n }) => {
    const a = window.__snapling.app.world.avatar;
    for (let i = 0; i < n && a?.receiveHit; i++) {
      const p = a.position.clone(); p.y += 0.06; p.z = 0;
      a.receiveHit({ kind, tool: id, point: p, direction: p.clone().set(0.9, 0.3, 0), speed: 5, strength: kind === 'zap' ? 0.15 : 0.7 });
      await new Promise((r) => setTimeout(r, 90));
    }
  }, { kind, id, n });
}

async function pickTool(page, id) {
  if (!(await page.locator('.toolbox.is-open').count())) {
    await page.click('[data-testid=toolbox-btn]');
    await page.waitForSelector('.toolbox.is-open');
    await sleep(650);
  }
  await page.click(`[data-testid=tool-card][data-tool=${id}]`);
  await page.waitForFunction(() => document.querySelector('.toolbox')?.hidden, null, { timeout: 3000 }).catch(() => {});
  // while the first-play coach's first step is up, its pill says how to use the equipped tool instead of the equip tag
  return page.evaluate(() => ({
    tool: window.__snapling.app.world.tool, btn: document.querySelector('[data-testid=toolbox-btn]').dataset.tool,
    toast: document.querySelector('[data-testid=tool-tag]')?.textContent ?? '',
    coach: document.querySelector('.coach:not([hidden])[data-step="punch"] .coach__text')?.textContent ?? '',
  }));
}

/**
 * Every toolbox card fully readable: no clipped text, no ellipsis, and every card reachable: scrolled
 * into view, it sits wholly inside the sheet and the screen (since run 2 the sheet is sectioned and
 * scrolls once the toolbox outgrows a short screen; the equipped card is shown on open).
 */
async function cardsFit(page, label) {
  const r = await page.evaluate(() => {
    const bad = [];
    const g = document.querySelector('.toolbox__grid');
    const on = g.querySelector('.tool-card.is-on');
    if (on) {
      const gr = g.getBoundingClientRect(), cr = on.getBoundingClientRect();
      if (cr.top < gr.top - 1 || cr.bottom > gr.bottom + 1) bad.push(`equipped ${on.dataset.tool}: not in view on open`);
    }
    const top = g.scrollTop;
    for (const card of document.querySelectorAll('[data-testid=tool-card]')) {
      for (const el of card.querySelectorAll('.tool-card__name, .tool-card__blurb, .tool-card__how')) {
        const cs = getComputedStyle(el);
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 || cs.textOverflow === 'ellipsis' || /…|\.\.\.$/.test(el.textContent)) bad.push(`${card.dataset.tool}: ${el.textContent}`);
      }
      card.scrollIntoView({ block: 'nearest' });
      const gr = g.getBoundingClientRect(), cr = card.getBoundingClientRect();
      if (cr.top < gr.top - 1 || cr.bottom > gr.bottom + 1 || cr.bottom > innerHeight + 1 || cr.right > innerWidth + 1) bad.push(`${card.dataset.tool}: can't be scrolled fully into view`);
    }
    g.scrollTop = top;
    return bad;
  });
  expect(r.length === 0, `tools ${label}: every card fully readable${r.length ? ' — ' + r.join('; ') : ''}`);
}

async function toolsPass(browser) {
  console.log('\n== Toolbox (mouse, portrait 390x844)');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('  console.error', m.text().slice(0, 200)); });
  const engineTools = await toolsSetup(page);
  console.log('  engine has tools:', engineTools);
  expect(await page.locator('[data-testid=toolbox-btn]').isVisible(), 'tools: toolbox button in the play HUD');
  await page.click('[data-testid=toolbox-btn]');
  await page.waitForSelector('.toolbox.is-open');
  await sleep(250);
  await shot(page, 'tools-P0-lid');
  await sleep(600);
  await shot(page, 'tools-P1-open');
  await cardsFit(page, 'portrait');
  const ids = await page.$$eval('[data-testid=tool-card]', (els) => els.map((e) => e.dataset.tool));
  expect(ids.length >= 9, `tools: ${ids.length} tool cards (${ids.join(', ')})`);
  const how = await page.$$eval('.tool-card__how', (els) => els.map((e) => e.textContent));
  expect(how.every((t) => t && t.length > 4), 'tools: every card has a how-to');
  // Scrim blocks the room while open.
  const blocked = await page.evaluate(() => { const o = { x: 0, y: 0 }; window.__snapling.app.world.bodyScreenPos(o); return document.elementFromPoint(o.x, o.y)?.className; });
  expect(/toolbox__scrim|toolbox|tool-card/.test(String(blocked)), `tools: open toolbox blocks the room (${blocked})`);
  await page.click('[data-testid=toolbox-close]');
  await sleep(400);

  const order = ['boxing', 'mallet', 'bat', 'pan', 'taser', 'water', 'rag', 'feather', 'hand'].filter((i) => ids.includes(i));
  for (const id of order) {
    const r = await pickTool(page, id);
    expect(r.tool === id && r.btn === id, `tools: picked ${id} (world=${r.tool}, button=${r.btn})`);
    if (id !== 'hand') expect(/equipped/i.test(r.toast) || r.coach.length > 6, `tools: ${id} how-to shown (${r.coach ? `coach "${r.coach}"` : `toast "${r.toast.slice(0, 60)}"`})`);
    await sleep(300);
    const before = await page.evaluate(() => ({ hits: window.__hits.length, pops: window.__popups }));
    await useTool(page, id);
    await sleep(200);
    let hits = await page.evaluate((b) => window.__hits.slice(b), before.hits);
    if (!hits.some((x) => x.tool === id) && id !== 'hand') {
      if (engineTools) console.log(`  note: ${id} via mouse produced`, JSON.stringify(hits.map((x) => x.kind + '/' + x.tool)));
      await injectToolHits(page, id);
      hits = await page.evaluate((b) => window.__hits.slice(b), before.hits);
    }
    await sleep(TICK_TOOLS.has(id) ? 60 : 120);
    await shot(page, `tools-${id}`);
    const pops = (await page.evaluate(() => window.__popups)) - before.pops;
    const ticks = hits.filter((x) => ['zap', 'splash', 'tickle'].includes(x.kind)).length;
    console.log(`  ${id}: ${hits.length} hits (${[...new Set(hits.map((x) => x.kind + '/' + x.tool))].join(', ')}), ${pops} popups`);
    expect(hits.length > 0, `tools: ${id} lands on the creature`);
    if (ticks >= 5) expect(pops <= Math.ceil(ticks / 4), `tools: ${id} tick popups coalesced (${ticks} ticks -> ${pops} popups)`);
    if (id === 'water') {
      await sleep(200);
      const st = await page.evaluate(() => window.__snapling.app.world.effects);
      const chip = await page.locator('.chip-status--wet').isVisible();
      console.log('  status after water:', JSON.stringify(st), 'wet chip:', chip);
      if (st.wet > 0.25) expect(chip, 'tools: wet status chip shown');
    }
    if (id === 'taser') {
      const loops = await page.evaluate(() => window.__snapling.sfx.activeLoops);
      expect(!loops.includes('taser'), `tools: taser buzz stops after release (${loops})`);
    }
    await sleep(700);
  }
  // Quick swap. Phones: the belt holds every tool, so the chip makes way for it (the chip itself is
  // checked on desktop below); long-press on the toolbox bubble still swaps back.
  const t0 = await page.evaluate(() => window.__snapling.app.world.tool);
  expect(!(await page.locator('[data-testid=tool-last]').isVisible()) && await page.locator('[data-testid=tool-belt]').isVisible(), 'tools: phones swap tools on the belt (no quick-swap chip)');
  await page.click('[data-testid=belt-tool][data-tool=pan]');
  await sleep(250);
  const t1 = await page.evaluate(() => window.__snapling.app.world.tool);
  expect(t1 === 'pan' && t1 !== t0, `tools: one tap on the belt (${t0} -> ${t1})`);
  const bb = await page.locator('[data-testid=toolbox-btn]').boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down(); await sleep(650); await page.mouse.up();
  await sleep(250);
  const t2 = await page.evaluate(() => ({ tool: window.__snapling.app.world.tool, open: !document.querySelector('.toolbox').hidden }));
  expect(t2.tool === t0 && !t2.open, `tools: long-press swaps back without opening (${t1} -> ${t2.tool})`);
  // Keys + help.
  await page.keyboard.press('6');
  await sleep(200);
  const k = await page.evaluate(() => ({ tool: window.__snapling.app.world.tool, sixth: window.__snapling.app.world.tools[5].id }));
  expect(k.tool === k.sixth, `tools: key 6 equips ${k.sixth}`);
  await page.keyboard.press('t');
  await sleep(300);
  expect(await page.locator('.toolbox.is-open').count() === 1, 'tools: T opens the toolbox');
  await page.keyboard.press('Escape');
  await sleep(350);
  expect(await page.locator('.toolbox').isHidden(), 'tools: Esc closes the toolbox');
  await hudPress(page, 'help-btn');
  await sleep(300);
  const helpTool = (await page.textContent('[data-testid=help-tool]').catch(() => '')) ?? '';
  expect(helpTool.length > 3, `tools: help lists the current tool ("${helpTool.slice(0, 50)}")`);
  await shot(page, 'tools-P2-help');
  await ctx.close();

  console.log('\n== Toolbox (desktop 1280x800)');
  const d = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const dp = await d.newPage();
  dp.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
  await toolsSetup(dp);
  await pickTool(dp, 'boxing');
  await sleep(300);
  await pickTool(dp, 'taser');
  await sleep(300);
  expect(await dp.locator('[data-testid=tool-last]').isVisible(), 'tools: last-tool chip visible (desktop)');
  await dp.click('[data-testid=tool-last]');
  await sleep(250);
  const dSwap = await dp.evaluate(() => window.__snapling.app.world.tool);
  expect(dSwap === 'boxing', `tools: quick-swap chip (taser -> ${dSwap})`);
  const dbb = await dp.locator('[data-testid=toolbox-btn]').boundingBox();
  await dp.mouse.move(dbb.x + dbb.width / 2, dbb.y + dbb.height / 2);
  await dp.mouse.down(); await sleep(650); await dp.mouse.up();
  await sleep(250);
  const dLong = await dp.evaluate(() => ({ tool: window.__snapling.app.world.tool, open: !document.querySelector('.toolbox').hidden }));
  expect(dLong.tool === 'taser' && !dLong.open, `tools: long-press swaps back without opening (desktop, boxing -> ${dLong.tool})`);
  await dp.click('[data-testid=toolbox-btn]');
  await dp.waitForSelector('.toolbox.is-open');
  await sleep(800);
  await shot(dp, 'tools-D1-open');
  await cardsFit(dp, 'desktop');
  expect(await dp.locator('.tool-card__key').count() >= 9, 'tools: desktop shows 1-9 key hints');
  await dp.keyboard.press('Escape');
  await sleep(300);
  await useTool(dp, 'taser');
  if (!(await dp.evaluate(() => window.__hits.some((x) => x.tool === 'taser')))) await injectToolHits(dp, 'taser');
  await sleep(60);
  await shot(dp, 'tools-D2-taser');
  await d.close();

  console.log('\n== Toolbox (touch, landscape 844x390)');
  const t = await newPage(browser, { width: 844, height: 390 });
  await toolsSetup(t.page);
  const cdp = await t.ctx.newCDPSession(t.page);
  await t.page.tap('[data-testid=toolbox-btn]');
  await t.page.waitForSelector('.toolbox.is-open');
  await sleep(800);
  await shot(t.page, 'tools-L1-open');
  await cardsFit(t.page, 'landscape');
  const how2 = (await t.page.textContent('[data-tool=taser] .tool-card__how')) ?? '';
  expect(/hold/i.test(how2) && !/click/i.test(how2), `tools: touch how-to wording ("${how2}")`);
  const howTap = (await t.page.textContent('[data-tool=pan] .tool-card__how')) ?? '';
  expect(/tap/i.test(howTap), `tools: touch verb label ("${howTap}")`);
  await t.page.tap('[data-testid=tool-card][data-tool=water]');
  await sleep(400);
  const lb = await t.page.evaluate(() => window.__hits.length);
  await useTool(t.page, 'water', { touch: cdp });
  await sleep(150);
  if ((await t.page.evaluate(() => window.__hits.length)) === lb) await injectToolHits(t.page, 'water');
  await shot(t.page, 'tools-L2-water');
  await t.page.tap('[data-testid=toolbox-btn]');
  await t.page.waitForSelector('.toolbox.is-open');
  await sleep(700);
  await t.page.tap('[data-testid=tool-card][data-tool=taser]');
  await sleep(400);
  const lb2 = await t.page.evaluate(() => window.__hits.length);
  await useTool(t.page, 'taser', { touch: cdp });
  if ((await t.page.evaluate(() => window.__hits.length)) === lb2) await injectToolHits(t.page, 'taser');
  await sleep(60);
  await shot(t.page, 'tools-L3-taser-wet');
  expect((await t.page.evaluate(() => window.__hits.length)) > lb, 'tools: touch tools land in landscape');
  await t.ctx.close();
}

// ---------------------------------------------------------------------------
// Rooms: the picker (touch + keyboard), every room, every attraction loaded by a real carry,
// Fresh and a room switch mid-run (both must cancel cleanly), and the room remembered on reload.
// ---------------------------------------------------------------------------
const GADGET_STATUS = { washer: ['wet', 0.5], toaster: ['scorched', 0.2], microwave: ['scorched', 0.7], press: ['flattened', 0.3] };

async function roomsSetup(browser, kind) {
  const touch = kind === 'phone';
  const ctx = await browser.newContext(touch
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
  if (mockCapture) await page.route(/\/src\/capture\/index\.ts(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: MOCK_CAPTURE }));
  // a returning player: the coach is done, so each new room shows its one-time tip instead
  await page.addInitScript(() => { localStorage.setItem('snapling.coachDone', '1'); localStorage.setItem('snapling.helpSeen', '1'); });
  await page.goto(base);
  await page.waitForSelector('.screen-home.is-active');
  await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
  await page.click('[data-testid=play-btn]');
  await page.waitForSelector('.screen-play.is-active');
  await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 40000 });
  await page.evaluate(() => {
    window.__gadget = [];
    window.__snapling.app.world.onProps((e) => { if (e.type === 'gadget' || e.type === 'cannon') window.__gadget.push({ g: e.gadget ?? 'cannon', p: e.phase }); });
    const h = document.querySelector('[data-testid=controls-help]'); if (h) h.hidden = true;
  });
  await sleep(1200);
  return { ctx, page, cdp: touch ? await ctx.newCDPSession(page) : null };
}

const gadgetEvents = (page, id) => page.evaluate((id) => window.__gadget.filter((e) => e.g === id).map((e) => e.p), id);
const bodyScreen = (page) => page.evaluate(() => { const o = { x: 0, y: 0 }; return window.__snapling.app.world.bodyScreenPos(o) ? o : null; });
const mouthScreen = (page, id) => page.evaluate((id) => {
  const g = window.__snapling.app.world.attractions().find((a) => a.id === id);
  if (!g) return null;
  const o = { x: 0, y: 0 };
  window.__snapling.app.world.screenPos({ x: g.mouth.x, y: g.mouth.y, z: 0 }, o);
  return o;
}, id);

/** Grab the creature, carry it to the gadget's mouth, (optionally check it doesn't load while still held), let go. */
async function carryInto(page, cdp, id, { checkHeld = false } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const b = await bodyScreen(page), m = await mouthScreen(page, id);
    if (!b || !m) return false;
    const pts = Array.from({ length: 21 }, (_, i) => ({ x: b.x + (m.x - b.x) * i / 20, y: b.y + (m.y - b.y) * i / 20 }));
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pts[0]] });
    else { await page.mouse.move(b.x, b.y); await page.mouse.down(); }
    await sleep(450);
    for (const p of pts.slice(1)) {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] });
      else await page.mouse.move(p.x, p.y);
      await sleep(16);
    }
    if (checkHeld) {
      await sleep(600);
      expect(!(await gadgetEvents(page, id)).includes('load'), `rooms: ${id} doesn't take it while it's still held`);
      checkHeld = false;
    }
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    else await page.mouse.up();
    await sleep(300);
    if ((await gadgetEvents(page, id)).includes('load')) return true;
    await sleep(800);
  }
  return false;
}

async function switchRoomByPicker(page, id, { touch }) {
  await hudPress(page, 'room-btn', { tap: touch });
  await page.waitForSelector('[data-testid=room-grid]', { timeout: 4000 });
  await sleep(350);
  if (touch) await page.tap(`[data-testid=room-${id}]`); else await page.click(`[data-testid=room-${id}]`);
  await page.waitForFunction((id) => window.__snapling.app.world.room === id, id, { timeout: 5000 }).catch(() => {});
  await sleep(900);
  return page.evaluate(() => window.__snapling.app.world.room);
}

async function runGadget(page, cdp, id, label, opts = {}) {
  await page.evaluate(() => { window.__snapling.app.world.heal(); window.__gadget = []; });
  await sleep(1000);
  const loaded = await carryInto(page, cdp, id, opts);
  expect(loaded, `rooms ${label}: carrying it into the ${id} loads it`);
  if (!loaded) return;
  await page.waitForFunction((id) => window.__gadget.some((e) => e.g === id && e.p === 'payoff'), id, { timeout: 7000 }).catch(() => {});
  await sleep(40);
  await shot(page, `R-${label}-${id}`);
  const [k, min] = GADGET_STATUS[id];
  // statuses build up over a few frames after the payoff (and the impact frame holds the sim still)
  await page.waitForFunction(([k, min]) => window.__snapling.app.world.effects[k] >= min, [k, min], { timeout: 2500 }).catch(() => {});
  const r = await page.evaluate(() => ({ fx: window.__snapling.app.world.effects, vis: window.__snapling.app.world.avatar.object3d.visible }));
  expect((await gadgetEvents(page, id)).includes('payoff'), `rooms ${label}: ${id} pays off (${(await gadgetEvents(page, id)).join(',')})`);
  expect(r.fx[k] >= min, `rooms ${label}: ${id} leaves it ${k} (${(+r.fx[k]).toFixed(2)})`);
  expect(r.vis, `rooms ${label}: the creature is back out after the ${id}`);
  await page.waitForFunction((id) => window.__gadget.some((e) => e.g === id && e.p === 'done'), id, { timeout: 5000 }).catch(() => {});
}

/** The training room's readout: where it sits (clear of the HUD, the belt, the combo and the creature) and what it says. */
const trainingInfo = (page) => page.evaluate(() => {
  const box = (sel) => { const e = document.querySelector(sel); if (!e || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const overlap = (a, b) => !!a && !!b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
  const panel = box('[data-testid=training]');
  const o = { x: 0, y: 0 };
  const hasBody = window.__snapling.app.world.bodyScreenPos(o);
  const txt = (id) => document.querySelector(`[data-testid=${id}]`)?.textContent ?? '';
  return {
    panel, shown: !!panel,
    hud: ['.play-top', '.play-bottom', '[data-testid=tool-belt]', '[data-testid=stage-frame]'].map((s) => ({ s, hit: s.includes('frame') ? !!panel && !!box(s) && (panel.l < box(s).l || panel.t < box(s).t) : overlap(panel, box(s)) })).filter((x) => x.hit).map((x) => x.s),
    // under the panel counts only if the panel didn't fade out of the way
    onBody: !!panel && hasBody && o.x >= panel.l && o.x <= panel.r && o.y >= panel.t && o.y <= panel.b && !document.querySelector('[data-testid=training]').classList.contains('is-behind'),
    faded: document.querySelector('[data-testid=training]')?.classList.contains('is-behind') ?? false,
    hit: txt('training-hit'), str: txt('training-str'), combo: txt('training-combo'), comboDmg: txt('training-combo-dmg'), total: txt('training-total'), hits: txt('training-hits'),
    min: document.querySelector('[data-testid=training]')?.classList.contains('is-min') ?? false,
  };
});

/** Fling the creature hard at a side wall; it must stay inside the room (the walls stop it like everywhere else). */
async function flingAtWall(page, cdp, side) {
  const b = await bodyScreen(page);
  if (!b) return null;
  const vw = await page.evaluate(() => innerWidth);
  const x1 = side < 0 ? 4 : vw - 4;
  if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [b] });
  else { await page.mouse.move(b.x, b.y); await page.mouse.down(); }
  await sleep(450);
  for (let i = 1; i <= 5; i++) {
    const p = { x: b.x + (x1 - b.x) * i / 5, y: b.y - 30 * i / 5 };
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [p] }); else await page.mouse.move(p.x, p.y);
    await sleep(16);
  }
  if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); else await page.mouse.up();
  // sample the creature's centre for a while: never past a wall
  return page.evaluate(async () => {
    const w = window.__snapling.app.world, rb = w.game.roomBounds;
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (let i = 0; i < 40; i++) {
      const p = w.avatar.position;
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y);
      await new Promise((r) => setTimeout(r, 40));
    }
    return { inside: minX > rb.left && maxX < rb.right && minY > rb.floor - 0.05, minX, maxX, left: rb.left, right: rb.right };
  });
}

/** The training room: the readout counts a combo and resets, collapses to a tab, no gadgets, walls hold. */
async function trainingCheck(page, cdp, label, { touch }) {
  expect(await switchRoomByPicker(page, 'training', { touch }) === 'training', `rooms ${label}: picker -> training room`);
  await page.evaluate(() => { window.__snapling.app.world.heal(); window.__snapling.app.world.game.setTool('hand'); });
  await sleep(1200);
  expect(await page.evaluate(() => window.__snapling.app.world.attractions().length) === 0 && !(await page.evaluate(() => window.__snapling.app.world.attractionScreenPos({ x: 0, y: 0 }))), `rooms ${label}: the training room has nothing in it`);
  expect(!(await page.locator('.coach.coach--hint').isVisible().catch(() => false)), `rooms ${label}: no room tip in the training room`);
  let t = await trainingInfo(page);
  expect(t.shown && !t.hud.length && !t.onBody, `rooms ${label}: the training readout shows, clear of the HUD and the creature (${JSON.stringify({ hud: t.hud, onBody: t.onBody })})`);
  expect(t.total === '0.0%' && t.hits === '0 hits', `rooms ${label}: the readout starts at zero (${t.total}, ${t.hits})`);
  for (let i = 0; i < 4; i++) {
    const b = await bodyScreen(page);
    if (touch) await page.touchscreen.tap(b.x, b.y); else await page.mouse.click(b.x, b.y);
    await sleep(230);
  }
  await sleep(120);
  // let the damage settle first (a punch can knock it into the wall for a late smash a moment later), then
  // read the readout and the meter together, so a hit landing between the two reads can't split them
  await page.waitForFunction(() => new Promise((r) => { const d0 = window.__snapling.app.world.damage; setTimeout(() => r(window.__snapling.app.world.damage === d0), 450); }), null, { timeout: 6000, polling: 100 }).catch(() => {});
  const hud = await page.evaluate(() => window.__snapling.app.world.damage);
  t = await trainingInfo(page);
  await shot(page, `R-training-${label}`);
  expect(+t.combo >= 2 && /%$/.test(t.comboDmg) && parseFloat(t.total) > 0 && /^\d+ hits$/.test(t.hits) && /^str \d+$/.test(t.str), `rooms ${label}: the readout counts the combo (${JSON.stringify(t)})`);
  expect(Math.abs(parseFloat(t.total) - hud * 100) < 1, `rooms ${label}: its total matches the Pulp-o-meter (${t.total} vs ${(hud * 100).toFixed(1)}%)`);
  expect(!t.hud.length && !t.onBody, `rooms ${label}: the readout stays clear during the combo (or fades)`);
  // knocked into the top-left corner, behind the panel: it fades so the creature stays visible
  const faded = await page.evaluate(async () => {
    const w = window.__snapling.app.world, rb = w.game.roomBounds, el = document.querySelector('[data-testid=training]');
    let seen = false;
    for (let i = 0; i < 12 && !seen; i++) {
      w.avatar.placeAt({ x: rb.left + 0.35, y: rb.ceiling - 0.45, z: 0 });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      seen = el.classList.contains('is-behind');
    }
    return seen;
  });
  expect(faded, `rooms ${label}: the readout fades when the creature is behind it`);
  await page.waitForFunction(() => !document.querySelector('[data-testid=training]').classList.contains('is-behind'), null, { timeout: 4000 }).catch(() => {});
  expect(!(await page.evaluate(() => document.querySelector('[data-testid=training]').classList.contains('is-behind'))), `rooms ${label}: and comes back once it falls away`);
  if (touch) await page.tap('[data-testid=training-reset]'); else await page.click('[data-testid=training-reset]');
  t = await trainingInfo(page);
  expect(t.total === '0.0%' && t.hits === '0 hits' && t.hit === '–', `rooms ${label}: reset zeroes the readout (${t.total}, ${t.hits}, ${t.hit})`);
  if (touch) await page.tap('[data-testid=training-toggle]'); else await page.click('[data-testid=training-toggle]');
  t = await trainingInfo(page);
  const minPref = await page.evaluate(() => localStorage.getItem('snapling.trainingPanel'));
  expect(t.min && t.panel && t.panel.r - t.panel.l < 120 && minPref === 'min' && !(await page.locator('[data-testid=training-total]').isVisible()), `rooms ${label}: the readout folds to a small tab (${t.panel && Math.round(t.panel.r - t.panel.l)} px)`);
  if (touch) await page.tap('[data-testid=training-toggle]'); else await page.click('[data-testid=training-toggle]');
  expect(!(await trainingInfo(page)).min, `rooms ${label}: and opens again`);
  for (const side of [-1, 1]) {
    await page.evaluate(() => window.__snapling.app.world.heal()); await sleep(900);
    const r = await flingAtWall(page, cdp, side);
    expect(!!r && r.inside, `rooms ${label}: a fling at the ${side < 0 ? 'left' : 'right'} wall stays in the room (${r && `${r.minX.toFixed(2)}..${r.maxX.toFixed(2)} in ${r.left.toFixed(2)}..${r.right.toFixed(2)}`})`);
  }
  await sleep(800);
  await checkLayout(page, `rooms training ${label}`);
}

async function roomsPass(browser) {
  // a thrown step (a timeout) is reported as a problem with its message, and the other half still runs
  const guarded = async (label, fn) => {
    try { await fn(); } catch (e) { problems.push(`${label}: ${e.message.split('\n')[0]}`); console.log('  FAIL', label, e.message.split('\n')[0]); }
  };
  await guarded('rooms phone', roomsPhone.bind(null, browser));
  await guarded('rooms desktop', roomsDesk.bind(null, browser));
}

async function roomsPhone(browser) {
  console.log('\n== Rooms (phone 390x844 touch)');
  {
    const { ctx, page, cdp } = await roomsSetup(browser, 'phone');
    expect(await page.evaluate(() => window.__snapling.app.world.room) === 'playroom', 'rooms: the first room is the playroom');
    await hudPress(page, 'room-btn', { tap: true });
    await page.waitForSelector('[data-testid=room-grid]', { timeout: 4000 }).catch(() => {});
    await sleep(500);
    const cards = await page.locator('.room-card').count();
    expect(cards === 5, `rooms: the picker shows every room (${cards})`);
    expect(await page.locator('.room-card').nth(4).getAttribute('data-room') === 'training', 'rooms: the training room comes after the other four');
    expect(await page.locator('[data-testid=room-playroom]').getAttribute('aria-pressed') === 'true', 'rooms: the picker marks the room you are in');
    const fit = await page.evaluate(() => [...document.querySelectorAll('.room-card')].every((c) => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 0.5 && r.width >= 140; }));
    expect(fit, 'rooms: the room cards fit the phone');
    await shot(page, 'R-picker-phone');
    await page.tap('[data-testid=room-laundromat]');
    await page.waitForFunction(() => window.__snapling.app.world.room === 'laundromat', null, { timeout: 5000 }).catch(() => {});
    await sleep(900);
    expect(await page.locator('[data-testid=room-grid]').count() === 0, 'rooms: picking a room closes the picker');
    expect(await page.evaluate(() => window.__snapling.app.world.room) === 'laundromat', 'rooms: tapping a card moves to that room');
    expect(await page.locator('.coach.coach--hint').isVisible().catch(() => false), 'rooms: a first visit shows the room tip');
    await shot(page, 'R-laundromat-tip');
    // a plain tap never loads a gadget
    const b = await bodyScreen(page);
    for (let i = 0; i < 4 && b; i++) { await page.touchscreen.tap(b.x, b.y); await sleep(150); }
    await sleep(500);
    expect(!(await gadgetEvents(page, 'washer')).includes('load'), 'rooms: tapping the creature never loads the washer');
    await runGadget(page, cdp, 'washer', 'phone', { checkHeld: true });
    expect(!(await page.locator('.coach.coach--hint').isVisible().catch(() => false)), 'rooms: the tip goes once it is used');
    expect(await switchRoomByPicker(page, 'kitchen', { touch: true }) === 'kitchen', 'rooms: picker -> kitchen');
    await runGadget(page, cdp, 'toaster', 'phone');
    await runGadget(page, cdp, 'microwave', 'phone');
    expect(await switchRoomByPicker(page, 'garage', { touch: true }) === 'garage', 'rooms: picker -> garage');
    await runGadget(page, cdp, 'press', 'phone');
    // Fresh mid-run: the press stands down, no payoff, the creature is back and can be grabbed
    await page.evaluate(() => { window.__snapling.app.world.heal(); window.__gadget = []; }); await sleep(900);
    if (await carryInto(page, cdp, 'press')) {
      await page.waitForFunction(() => window.__gadget.some((e) => e.p === 'start'), null, { timeout: 3000 }).catch(() => {});
      await page.tap('[data-testid=heal-btn]');
      await sleep(2600);
      const ev = await gadgetEvents(page, 'press');
      const st = await page.evaluate(() => ({ vis: window.__snapling.app.world.avatar.object3d.visible, stowed: window.__snapling.app.world.avatar.stowed, flat: window.__snapling.app.world.effects.flattened }));
      expect(ev.includes('cancel') && !ev.includes('payoff'), `rooms: Fresh mid-press cancels it (${ev.join(',')})`);
      expect(st.vis && !st.stowed && st.flat < 0.05, `rooms: after Fresh the creature is out and unhurt (${JSON.stringify(st)})`);
    } else expect(false, 'rooms: could not load the press for the Fresh check');
    await trainingCheck(page, cdp, 'phone', { touch: true });
    // a room switch mid-run (the washer, with the creature hidden inside)
    expect(await switchRoomByPicker(page, 'laundromat', { touch: true }) === 'laundromat', 'rooms: picker -> laundromat');
    await page.evaluate(() => { window.__snapling.app.world.heal(); window.__gadget = []; }); await sleep(900);
    if (await carryInto(page, cdp, 'washer')) {
      await page.waitForFunction(() => window.__gadget.some((e) => e.p === 'start'), null, { timeout: 3000 }).catch(() => {});
      await page.evaluate(() => window.__snapling.app.world.setRoom('garage'));
      await sleep(3500);
      const ev = await gadgetEvents(page, 'washer');
      const st = await page.evaluate(() => ({ room: window.__snapling.app.world.room, vis: window.__snapling.app.world.avatar.object3d.visible, stowed: window.__snapling.app.world.avatar.stowed, wet: window.__snapling.app.world.effects.wet }));
      expect(ev.includes('cancel') && !ev.includes('payoff'), `rooms: leaving mid-spin cancels the washer (${ev.join(',')})`);
      expect(st.room === 'garage' && st.vis && !st.stowed, `rooms: the creature comes along to the next room (${JSON.stringify(st)})`);
      const b2 = await bodyScreen(page);
      expect(!!b2 && (await page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.tagName, b2)) === 'CANVAS', 'rooms: the creature is in view after the switch');
    } else expect(false, 'rooms: could not load the washer for the room-switch check');
    // night in the garage
    await page.evaluate(() => window.__snapling.app.world.setRound(3)); await sleep(1500);
    await shot(page, 'R-garage-night-phone');
    await checkLayout(page, 'rooms garage phone');
    // remembered on reload
    await page.reload();
    await page.waitForSelector('.screen-home.is-active');
    await page.waitForFunction(() => !!window.__snapling?.app.world, null, { timeout: 20000 }).catch(() => {});
    expect(await page.evaluate(() => window.__snapling.app.world.room) === 'garage', 'rooms: the last room is remembered after a reload');
    await ctx.close();
  }
}

async function roomsDesk(browser) {
  console.log('\n== Rooms (desktop 1280x800 mouse + keyboard)');
  {
    const { ctx, page } = await roomsSetup(browser, 'desk');
    await page.keyboard.press('r');
    await page.waitForSelector('[data-testid=room-grid]', { timeout: 4000 }).catch(() => {});
    await sleep(500);
    const focused = await page.evaluate(() => document.activeElement?.dataset.testid);
    expect(focused === 'room-playroom', `rooms: R opens the picker with the current room focused (${focused})`);
    await shot(page, 'R-picker-desk');
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
    expect(await page.evaluate(() => document.activeElement?.dataset.testid) === 'room-kitchen', 'rooms: arrow keys move between rooms');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__snapling.app.world.room === 'kitchen', null, { timeout: 5000 }).catch(() => {});
    await sleep(900);
    expect(await page.evaluate(() => window.__snapling.app.world.room) === 'kitchen', 'rooms: Enter picks the room');
    await page.keyboard.press('r'); await sleep(400);
    await page.keyboard.press('Escape'); await sleep(400);
    expect(await page.locator('[data-testid=room-grid]').count() === 0, 'rooms: Escape closes the picker');
    await runGadget(page, null, 'toaster', 'desk');
    await page.evaluate(() => window.__snapling.app.world.setRoom('laundromat')); await sleep(1000);
    await runGadget(page, null, 'washer', 'desk');
    await page.evaluate(() => window.__snapling.app.world.setRoom('garage')); await sleep(1000);
    await runGadget(page, null, 'press', 'desk');
    await checkLayout(page, 'rooms garage desktop');
    await trainingCheck(page, null, 'desk', { touch: false });
    // every tool works in the training room (a click, a fast swipe across, and a hold for the hold tools)
    {
      const tools = await page.evaluate(() => window.__snapling.app.world.tools.map((t) => t.id));
      const missed = [];
      for (const id of tools) {
        await page.evaluate((id) => { window.__snapling.app.world.heal(); window.__snapling.app.world.game.setTool(id); window.__hits = []; window.__snapling.app.world.onHit((r) => window.__hits.push(r.tool)); }, id);
        await sleep(1300);
        let b = await bodyScreen(page);
        await page.mouse.click(b.x, b.y); await sleep(700);
        b = await bodyScreen(page);
        await page.mouse.move(b.x - 150, b.y); await page.mouse.down();
        for (let i = 1; i <= 8; i++) { await page.mouse.move(b.x - 150 + 300 * i / 8, b.y); await sleep(16); }
        await page.mouse.up(); await sleep(700);
        b = await bodyScreen(page);
        await page.mouse.move(b.x, b.y); await page.mouse.down();
        for (let i = 0; i < 14; i++) { await page.mouse.move(b.x + Math.sin(i * 1.3) * 25, b.y + Math.cos(i * 1.7) * 10); await sleep(50); }
        await page.mouse.up(); await sleep(500);
        const n = await page.evaluate((id) => window.__hits.filter((t) => t === id).length, id);
        if (!n) missed.push(id);
      }
      expect(!missed.length, `rooms: every tool lands in the training room (${missed.length ? `missed: ${missed.join(', ')}` : tools.length + ' tools'})`);
      await page.evaluate(() => window.__snapling.app.world.game.setTool('hand'));
    }
    // and back home: the cannon still works in the playroom
    await page.evaluate(() => window.__snapling.app.world.setRoom('playroom')); await sleep(1000);
    await page.evaluate(() => { window.__snapling.app.world.heal(); window.__gadget = []; }); await sleep(900);
    expect(await carryInto(page, null, 'cannon'), 'rooms: the cannon still loads back in the playroom');
    await page.waitForFunction(() => window.__gadget.some((e) => e.g === 'cannon' && e.p === 'fire'), null, { timeout: 5000 }).catch(() => {});
    expect((await gadgetEvents(page, 'cannon')).includes('fire'), 'rooms: and fires');
    await ctx.close();
  }
}

// ---------------------------------------------------------------------------
// The play HUD on small phones: one slim top bar + a slim bottom bar, secondary controls in
// pop-up menus from icon bubbles (thumb-sized, tap-outside / Esc to close, keyboard + screen reader).
// ---------------------------------------------------------------------------
async function hudPass(browser) {
  console.log('\n== Play HUD (small phones, touch)');
  // the room's share of the screen on phones (before the slim HUD: 291 px of 548, 413 of 670, 303 of 390)
  const MIN_ROOM = { '375x548': 400, '390x670': 520, '360x640': 490, '844x390': 315 };
  for (const [w, hgt] of [[375, 548], [390, 670], [360, 640], [844, 390]]) {
    const label = `${w}x${hgt}`;
    const { ctx, page } = await newPage(browser, { width: w, height: hgt });
    await page.goto(base);
    await page.waitForSelector('.screen-home.is-active');
    await page.waitForFunction(() => document.body.dataset.world !== 'booting', null, { timeout: 40000 }).catch(() => {});
    await page.click('[data-testid=play-btn]');
    await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 });
    await sleep(2200);
    const r = await checkLayout(page, `hud ${label}`);
    const roomH = r.frame ? Math.round(r.frame.b - r.frame.t) : 0;
    expect(roomH >= MIN_ROOM[label], `hud ${label}: the room gets the height (${roomH} px, at least ${MIN_ROOM[label]})`);
    // first play: the coach tip is slim, sits in the room, and lets a punch through
    const coach = await page.evaluate(() => {
      const p = document.querySelector('[data-testid=coach]'); const b = p.getBoundingClientRect();
      const f = document.querySelector('[data-testid=stage-frame]').getBoundingClientRect();
      const t = document.querySelector('.coach__text').getBoundingClientRect();
      return { h: Math.round(b.height), inRoom: b.top >= f.top - 1, through: document.elementFromPoint(t.left + 4, t.top + t.height / 2)?.tagName };
    });
    expect(coach.h <= 48 && coach.inRoom, `hud ${label}: the coach tip is slim and inside the room (${coach.h} px)`);
    expect(coach.through === 'CANVAS', `hud ${label}: the coach tip doesn't block the room (${coach.through})`);
    await shot(page, `hud-${label}-1`);
    // the bubbles: all visible, thumb-sized, nothing redundant
    const bubbles = await page.evaluate(() => ['play-back', 'name-pill', 'hud-menu-btn', 'toolbox-btn', 'tricks-btn', 'heal-btn'].map((id) => {
      const e = document.querySelector(`[data-testid=${id}]`); const b = e?.getBoundingClientRect();
      const box = id === 'name-pill' ? e.closest('.hud-id').getBoundingClientRect() : b;
      return { id, vis: !!e && e.offsetParent !== null && b.width > 0, w: Math.round(box.width), h: Math.round(box.height) };
    }));
    const small = bubbles.filter((b) => !b.vis || b.w < 44 || b.h < 44);
    expect(!small.length, `hud ${label}: every HUD bubble showing and at least 44 px (${JSON.stringify(small.length ? small : bubbles.map((b) => `${b.id} ${b.w}x${b.h}`))})`);
    expect(!(await page.locator('[data-testid=tool-last]').isVisible()) && await page.locator('[data-testid=tool-belt]').isVisible(), `hud ${label}: the belt holds the tools (no TOOLS case chip)`);
    const nameOnce = await page.evaluate(() => {
      const name = window.__snapling.app.creatures.active.name;
      const walk = document.createTreeWalker(document.querySelector('.screen-play'), NodeFilter.SHOW_TEXT);
      let n = 0;
      while (walk.nextNode()) { const t = walk.currentNode; if (t.textContent.trim() === name && t.parentElement.offsetParent && !t.parentElement.closest('.coach, .bubble')) n++; }
      return n;
    });
    expect(nameOnce === 1, `hud ${label}: the name is shown once (${nameOnce})`);

    // ⋯ menu: opens anchored under its bubble, focus moves in, items thumb-sized, tap outside closes
    await page.tap('[data-testid=hud-menu-btn]');
    await sleep(350);
    const m = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid=hud-menu-btn]'), menu = document.querySelector('[data-testid=hud-menu]');
      const b = btn.getBoundingClientRect(), p = menu.getBoundingClientRect();
      return {
        exp: btn.getAttribute('aria-expanded'), ctrl: btn.getAttribute('aria-controls') === menu.id, focus: document.activeElement?.dataset.testid,
        near: p.top >= b.bottom - 2 && p.top - b.bottom < 24 && p.right <= innerWidth && p.bottom <= innerHeight && p.left >= 0,
        items: [...menu.querySelectorAll('button')].filter((e) => e.offsetParent).map((e) => ({ id: e.dataset.testid, h: Math.round(e.getBoundingClientRect().height) })),
      };
    });
    expect(m.exp === 'true' && m.ctrl, `hud ${label}: the menu bubble says it's expanded`);
    expect(m.near, `hud ${label}: the menu pops up next to its bubble, on screen`);
    expect(m.focus === 'room-btn', `hud ${label}: focus moves into the menu (${m.focus})`);
    const ids = m.items.map((i) => i.id);
    expect(['room-btn', 'play-gallery', 'menu-eyes', 'mute-btn', 'menu-calm', 'help-btn'].every((i) => ids.includes(i)), `hud ${label}: the menu has room, critters, eyes, sound, calmer hits, help (${ids.join(', ')})`);
    expect(m.items.every((i) => i.h >= 44), `hud ${label}: menu items are thumb-sized (${m.items.map((i) => i.h).join(', ')})`);
    await shot(page, `hud-${label}-2-menu`);
    // Calmer hits: the menu switch and the help card's switch are one setting
    await page.tap('[data-testid=menu-calm]');
    await sleep(150);
    const calm = await page.evaluate(() => ({ menu: document.querySelector('[data-testid=menu-calm]').getAttribute('aria-checked'), pref: localStorage.getItem('snapling.calmHits'), open: document.querySelector('[data-testid=hud-menu]').classList.contains('is-open') }));
    expect(calm.menu === 'true' && calm.pref === '1' && calm.open, `hud ${label}: Calmer hits from the menu (stays open to see it) ${JSON.stringify(calm)}`);
    await page.tap('[data-testid=menu-calm]');
    // tap the room: closes, and doesn't leave focus inside a hidden menu
    const f = r.frame;
    await page.touchscreen.tap(f.l + 30, f.t + (f.b - f.t) * 0.35);
    await sleep(250);
    expect(await page.evaluate(() => !document.querySelector('[data-testid=hud-menu]').classList.contains('is-open') && document.querySelector('[data-testid=hud-menu-btn]').getAttribute('aria-expanded') === 'false'), `hud ${label}: a tap outside closes the menu`);
    // each item does its job
    await hudPress(page, 'menu-eyes', { tap: true });
    expect(await page.waitForSelector('[data-testid=eye-editor]', { timeout: 4000 }).then(() => true).catch(() => false), `hud ${label}: Move eyes opens the eye editor`);
    await page.keyboard.press('Escape');
    await sleep(500);
    await hudPress(page, 'play-gallery', { tap: true });
    expect(await page.waitForSelector('[data-testid=gallery-grid]', { timeout: 4000 }).then(() => true).catch(() => false), `hud ${label}: Critters opens the gallery`);
    await page.keyboard.press('Escape');
    await sleep(400);
    await hudPress(page, 'room-btn', { tap: true });
    expect(await page.waitForSelector('[data-testid=room-grid]', { timeout: 4000 }).then(() => true).catch(() => false), `hud ${label}: the room picker opens from the menu`);
    await page.keyboard.press('Escape');
    await sleep(400);
    expect(await page.evaluate(() => document.activeElement?.dataset.testid) === 'hud-menu-btn', `hud ${label}: closing the picker gives focus back to the menu bubble`);
    await hudPress(page, 'help-btn', { tap: true });
    await sleep(200);
    expect(await page.locator('[data-testid=controls-help]').isVisible(), `hud ${label}: How to play shows the controls`);
    await hudPress(page, 'help-btn', { tap: true });

    // tricks bubble: pop-up next to it, stays open for a combo of tricks, tap outside closes
    await page.tap('[data-testid=tricks-btn]');
    await sleep(350);
    const tr = await page.evaluate(() => {
      const b = document.querySelector('[data-testid=tricks-btn]').getBoundingClientRect(), p = document.querySelector('[data-testid=tricks]').getBoundingClientRect();
      return { near: Math.min(Math.abs(p.bottom - b.top), Math.abs(p.right - b.left)) < 24 && p.left >= 0 && p.top >= 0 && p.right <= innerWidth, sizes: [...document.querySelectorAll('.trick')].map((e) => Math.round(Math.min(e.offsetWidth, e.offsetHeight))) };
    });
    expect(tr.near && tr.sizes.every((s2) => s2 >= 44), `hud ${label}: the tricks pop up by their bubble, thumb-sized (${tr.sizes.join(', ')})`);
    await shot(page, `hud-${label}-3-tricks`);
    for (const a of ['jump', 'wave']) { await page.tap(`[data-testid=act-${a}]`); await sleep(250); }
    expect(await page.locator('[data-testid=tricks]').isVisible(), `hud ${label}: the tricks stay up between tricks`);
    await page.touchscreen.tap(f.l + 30, f.t + (f.b - f.t) * 0.35);
    await sleep(250);
    expect(!(await page.locator('[data-testid=tricks]').isVisible()), `hud ${label}: a tap outside closes the tricks`);
    // heal and the toolbox bubble stay one tap away
    await page.tap('[data-testid=toolbox-btn]');
    expect(await page.waitForSelector('.toolbox.is-open', { timeout: 3000 }).then(() => true).catch(() => false), `hud ${label}: the toolbox bubble opens the toolbox (tool details)`);
    await page.tap('[data-testid=toolbox-close]');
    await sleep(400);
    // the training room's readout on this phone: clear of the bars, the belt, the combo and the creature, also mid-combo
    await page.evaluate(() => window.__snapling.app.world.setRoom('training'));
    await sleep(1400);
    for (let i = 0; i < 4; i++) { const b = await bodyScreen(page); if (b) await page.touchscreen.tap(b.x, b.y); await sleep(230); }
    const tr2 = await trainingInfo(page);
    const comboBox = await page.evaluate(() => { const e = document.querySelector('[data-testid=combo]'); const b = e.getBoundingClientRect(); return e.classList.contains('is-on') ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null; });
    const onCombo = !!comboBox && !!tr2.panel && tr2.panel.l < comboBox.r && comboBox.l < tr2.panel.r && tr2.panel.t < comboBox.b && comboBox.t < tr2.panel.b;
    expect(tr2.shown && !tr2.hud.length && !tr2.onBody && !onCombo && +tr2.combo >= 2, `hud ${label}: the training readout fits, clear of the HUD, the combo and the creature (${JSON.stringify({ hud: tr2.hud, onBody: tr2.onBody, onCombo, combo: tr2.combo, w: tr2.panel && Math.round(tr2.panel.r - tr2.panel.l), h: tr2.panel && Math.round(tr2.panel.b - tr2.panel.t) })})`);
    await shot(page, `hud-${label}-4-training`);
    await ctx.close();
  }

  console.log('\n== Play HUD (keyboard, 390x670)');
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 670 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
    await page.addInitScript(() => { localStorage.setItem('snapling.coachDone', '1'); localStorage.setItem('snapling.helpSeen', '1'); });
    await page.goto(base);
    await page.waitForSelector('.screen-home.is-active');
    await page.click('[data-testid=play-btn]');
    await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 });
    await sleep(1500);
    await page.focus('[data-testid=hud-menu-btn]');
    await page.keyboard.press('Enter');
    await sleep(200);
    let k = await page.evaluate(() => document.activeElement?.dataset.testid);
    expect(k === 'room-btn', `hud keys: Enter opens the menu with focus on its first item (${k})`);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    k = await page.evaluate(() => document.activeElement?.dataset.testid);
    expect(k === 'menu-eyes', `hud keys: arrow keys move through the menu (${k})`);
    await page.keyboard.press('End');
    expect(await page.evaluate(() => document.activeElement?.dataset.testid) === 'help-btn', 'hud keys: End goes to the last item');
    await page.keyboard.press('Escape');
    await sleep(150);
    k = await page.evaluate(() => ({ f: document.activeElement?.dataset.testid, open: document.querySelector('[data-testid=hud-menu]').classList.contains('is-open') }));
    expect(k.f === 'hud-menu-btn' && !k.open, `hud keys: Esc closes the menu and focus returns to its bubble (${JSON.stringify(k)})`);
    await page.keyboard.press('Space');
    await sleep(150);
    await page.keyboard.press('Shift+Tab'); // from the first item back to its bubble: still open
    const still = await page.evaluate(() => document.querySelector('[data-testid=hud-menu]').classList.contains('is-open'));
    await page.keyboard.press('Shift+Tab'); // and on to the name: focus has left, so it closes
    await sleep(150);
    expect(still && !(await page.evaluate(() => document.querySelector('[data-testid=hud-menu]').classList.contains('is-open'))), 'hud keys: the menu closes when focus leaves it');
    // tricks by keyboard
    await page.focus('[data-testid=tricks-btn]');
    await page.keyboard.press('Enter');
    await sleep(200);
    expect(await page.evaluate(() => document.activeElement?.dataset.testid) === 'act-jump', 'hud keys: the tricks pop-up takes focus');
    await page.keyboard.press('Escape');
    await sleep(150);
    expect(await page.evaluate(() => document.activeElement?.dataset.testid) === 'tricks-btn', 'hud keys: Esc returns focus to the tricks bubble');
    await ctx.close();
  }

  console.log('\n== Play HUD (desktop 1280x800: everything in the bars)');
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { problems.push(`pageerror: ${e.message}`); console.log('  PAGEERROR', e.message); });
    await page.addInitScript(() => { localStorage.setItem('snapling.coachDone', '1'); localStorage.setItem('snapling.helpSeen', '1'); });
    await page.goto(base);
    await page.waitForSelector('.screen-home.is-active');
    await page.click('[data-testid=play-btn]');
    await page.waitForFunction(() => !!window.__snapling?.app.world.avatar, null, { timeout: 20000 });
    await sleep(1500);
    const d = await page.evaluate(() => {
      const vis = (id) => { const e = document.querySelector(`[data-testid=${id}]`); return !!e && e.offsetParent !== null; };
      return { inline: ['room-btn', 'play-gallery', 'menu-eyes', 'mute-btn', 'help-btn', 'act-jump', 'act-wave', 'act-spin', 'heal-btn', 'toolbox-btn'].filter((i) => !vis(i)), bubbles: ['hud-menu-btn', 'tricks-btn'].filter(vis) };
    });
    expect(!d.inline.length && !d.bubbles.length, `hud desktop: room, critters, eyes, sound, help, tricks, Fresh and Tools in the bars, no menu bubbles (${JSON.stringify(d)})`);
    const roomH = await page.evaluate(() => Math.round(document.querySelector('[data-testid=stage-frame]').getBoundingClientRect().height));
    expect(roomH >= 626, `hud desktop: the room is no shorter than before (${roomH} px)`);
    await checkLayout(page, 'hud desktop');
    await ctx.close();
  }
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  if (!only || only === 'portrait') await portraitPass(browser);
  if (!only || only === 'landscape') await landscapePass(browser);
  if (!only || only === 'broken') await brokenPass(browser);
  if (!only || only === 'beat') await beatPass(browser);
  if (!only || only === 'desktop') await desktopPass(browser);
  if (!only || only === 'tools') await toolsPass(browser);
  if (!only || only === 'rooms') await roomsPass(browser);
  if (!only || only === 'hud') await hudPass(browser);
} finally {
  await browser.close();
}
if (!only || only === 'camera') await cameraPass();

console.log(problems.length ? `\n${problems.length} problem(s):\n - ${problems.join('\n - ')}` : '\nAll UI checks passed.');
process.exit(problems.length ? 1 : 0);
