// Integration check for the beat-up loop in the real app: mouse punches, mouse slaps (swipes),
// grab-and-throw smashes, touch tap punches and touch swipe slaps. Prints hit counts by kind.
//   node tests/beat-e2e.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { port: 5191, strictPort: true, host: '127.0.0.1', watch: null, hmr: false }, logLevel: 'warn' });
await server.listen();
const url = 'http://127.0.0.1:5191/';
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];
let failed = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(label, ctxOpts, touch) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} console: ${m.text()}`); });
  await page.goto(url);
  await page.waitForFunction(() => window.__snapling?.app?.world?.avatar, null, { timeout: 30000 });
  await page.getByRole('button', { name: /play with/i }).first().click();
  await sleep(2500);
  await page.evaluate(() => {
    window.__hits = { punch: 0, slap: 0, smash: 0 }; window.__hand = {};
    const w = window.__snapling.app.world;
    w.onHit((r) => { window.__hits[r.kind]++; });
    w.onHand((e) => { window.__hand[e.type] = (window.__hand[e.type] ?? 0) + 1; });
  });
  const body = async () => page.evaluate(() => { const o = { x: 0, y: 0 }; window.__snapling.app.world.bodyScreenPos(o); return o; });
  const cdp = touch ? await ctx.newCDPSession(page) : null;
  const touchSwipe = async (x0, y0, x1, y1, steps = 8) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
    for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / steps, y: y0 + (y1 - y0) * i / steps }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  // punches
  for (let i = 0; i < 6; i++) {
    const b = await body();
    if (touch) await page.touchscreen.tap(b.x, b.y); else await page.mouse.click(b.x, b.y);
    await sleep(350);
  }
  await sleep(1500);
  // slaps: swipe horizontally through the body, starting well off it
  for (let i = 0; i < 6; i++) {
    const b = await body();
    const dir = i % 2 ? -1 : 1;
    // keep both ends on the game canvas (a touch that starts off it, e.g. on the frame or off
    // the viewport, never reaches the game)
    const cv = await page.evaluate(() => { const r = document.querySelector('canvas.snapling-canvas').getBoundingClientRect(); return { l: r.left, r: r.right }; });
    const clampX = (x) => Math.min(cv.r - 6, Math.max(cv.l + 6, x));
    const x0 = clampX(b.x - dir * 150), x1 = clampX(b.x + dir * 150);
    if (touch) await touchSwipe(x0, b.y, x1, b.y);
    else { await page.mouse.move(x0, b.y); await page.mouse.down(); await page.mouse.move(x1, b.y, { steps: 8 }); await page.mouse.up(); }
    await sleep(600);
  }
  await sleep(1500);
  // grab & throw into the wall (mouse only)
  if (!touch) {
    for (let i = 0; i < 2; i++) {
      const b = await body();
      await page.mouse.move(b.x, b.y); await page.mouse.down(); await sleep(320);
      await page.mouse.move(b.x - 40, b.y - 60, { steps: 4 }); await sleep(50);
      await page.mouse.move(b.x + 260, b.y - 200, { steps: 4 }); await page.mouse.up();
      await sleep(2500);
    }
  }
  const res = await page.evaluate(() => ({ hits: window.__hits, hand: window.__hand, damage: window.__snapling.app.world.damage }));
  console.log(label, JSON.stringify(res));
  await page.screenshot({ path: resolve(root, `tests/out/beat-e2e-${label}.png`) });
  if (res.hits.punch < 4) { failed = true; console.log(`FAIL ${label}: punches ${res.hits.punch}/6`); }
  if (res.hits.slap < 5) { failed = true; console.log(`FAIL ${label}: slaps ${res.hits.slap}/6`); }
  if (!touch && !(res.hand.throw >= 1)) { failed = true; console.log(`FAIL ${label}: no throw`); }
  await ctx.close();
}

try {
  await run('mouse', { viewport: { width: 1280, height: 800 } }, false);
  await run('touch', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, true);
} finally {
  await browser.close();
  await server.close();
}
if (errors.length) { failed = true; console.log('ERRORS\n' + errors.join('\n')); }
console.log(failed ? 'BEAT E2E FAIL' : 'BEAT E2E PASS');
process.exit(failed ? 1 : 0);
