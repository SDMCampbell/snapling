// UI walkthrough with Playwright + local Chrome. Start a dev server first:
//   npx vite --port 5183 --strictPort
//   node src/ui/dev/walkthrough.mjs [baseUrl] [--mock-capture] [--only=portrait|landscape|camera|broken|beat]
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
    await page.fill('[data-testid=grudge-input]', 'Ate my last sock');
    await shot(page, '04-reveal');
    await page.click('[data-testid=meet-btn]');
    await page.waitForSelector('.screen-play.is-active', { timeout: 10000 });
    await sleep(400);
    expect(((await page.textContent('.pulp__grudge')) ?? '').includes('Ate my last sock'), 'reveal: grudge saved and shown in HUD');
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
      p.y += 0.12; p.z += 0.15;
      a.receiveHit({ kind: typeof kind === 'string' ? kind : kind[i % kind.length], point: p, direction: p.clone().set(0, 0, -1), speed: 6, strength: strength + (Math.random() - 0.5) * 0.2 });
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
  expect(((await page.textContent('[data-testid=controls-help]')) ?? '').includes('Click to punch'), 'beat: mouse controls wording');
  await shot(page, 'beat-01-help');

  // Nothing over the creature swallows the pointer; HUD buttons keep a normal pointer cursor.
  const hitTest = await page.evaluate(() => {
    const o = { x: 0, y: 0 };
    window.__snapling.app.world.bodyScreenPos(o);
    const m = document.querySelector('[data-testid=pulp-meter]').getBoundingClientRect();
    return {
      body: document.elementFromPoint(o.x, o.y)?.tagName,
      meter: document.elementFromPoint(m.left + m.width / 2, m.top + m.height / 2)?.tagName,
      muteCursor: getComputedStyle(document.querySelector('[data-testid=mute-btn]')).cursor,
    };
  });
  expect(hitTest.body === 'CANVAS', `beat: pointer over creature reaches the canvas (${hitTest.body})`);
  expect(hitTest.meter === 'CANVAS', `beat: meter is pointer-transparent (${hitTest.meter})`);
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
  expect(hud.hits >= 4, `beat: hits land (${hud.hits})`);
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
    await hitCreature(page, 5, { strength: 0.95, kind: ['punch', 'slap', 'smash'], gap: 90, mouse: via === 'hand' });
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
  expect(((await t.page.textContent('[data-testid=controls-help]')) ?? '').includes('Tap to punch'), 'beat: touch controls wording');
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

const browser = await chromium.launch({ channel: 'chrome' });
try {
  if (!only || only === 'portrait') await portraitPass(browser);
  if (!only || only === 'landscape') await landscapePass(browser);
  if (!only || only === 'broken') await brokenPass(browser);
  if (!only || only === 'beat') await beatPass(browser);
} finally {
  await browser.close();
}
if (!only || only === 'camera') await cameraPass();

console.log(problems.length ? `\n${problems.length} problem(s):\n - ${problems.join('\n - ')}` : '\nAll UI checks passed.');
process.exit(problems.length ? 1 : 0);
