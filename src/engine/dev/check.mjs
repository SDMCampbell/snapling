// Playwright check for the engine harness.
// Usage: (vite running on 5180) node src/engine/dev/check.mjs [baseUrl]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5180';
const url = `${base}/src/engine/dev/index.html?debug`;
mkdirSync('tests/out', { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=default', '--enable-gpu', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(url);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
await page.waitForTimeout(2500); // let boxes settle
await page.screenshot({ path: 'tests/out/engine-room.png' });

// Drag box 0 with the mouse (pointer events) and verify it moved.
const before = await page.evaluate(() => window.__harness.boxPosition(0));
const [sx, sy] = await page.evaluate(() => window.__harness.project(0));
await page.mouse.move(sx, sy);
await page.mouse.down();
for (let i = 1; i <= 20; i++) {
  await page.mouse.move(sx + i * 6, sy - i * 12);
  await page.waitForTimeout(16);
}
await page.waitForTimeout(150);
const during = await page.evaluate(() => window.__harness.boxPosition(0));
await page.screenshot({ path: 'tests/out/engine-grab.png' });
// fling
for (let i = 1; i <= 6; i++) {
  await page.mouse.move(sx + 120 - i * 40, sy - 240 + i * 5);
  await page.waitForTimeout(16);
}
await page.mouse.up();
await page.waitForTimeout(120);
await page.evaluate(() => window.__harness.burstAll());
await page.waitForTimeout(180);
await page.screenshot({ path: 'tests/out/engine-particles.png' });
await page.waitForTimeout(1500);
const after = await page.evaluate(() => window.__harness.boxPosition(0));

// Orbit: right-drag (left-drag on empty space is now a slap swipe).
await page.mouse.move(195, 150);
await page.mouse.down({ button: 'right' });
for (let i = 1; i <= 15; i++) { await page.mouse.move(195 - i * 10, 150 + i * 2); await page.waitForTimeout(16); }
await page.mouse.up({ button: 'right' });
await page.waitForTimeout(1200);
await page.screenshot({ path: 'tests/out/engine-orbit.png' });

// Tap on the floor near the bottom -> dust
await page.mouse.click(195, 700);
await page.waitForTimeout(100);
const stats = await page.evaluate(() => document.querySelector('.snapling-debug-stats')?.textContent);

// Touch drag via CDP (real touch pointer events) on box 1.
const cdp = await context.newCDPSession(page);
const tBefore = await page.evaluate(() => window.__harness.boxPosition(1));
const [tx, ty] = await page.evaluate(() => window.__harness.project(1));
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] });
for (let i = 1; i <= 15; i++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx + i * 4, y: ty - i * 10 }] });
  await page.waitForTimeout(16);
}
await page.waitForTimeout(200);
const tDuring = await page.evaluate(() => window.__harness.boxPosition(1));
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
const touchMoved = Math.hypot(tDuring[0] - tBefore[0], tDuring[1] - tBefore[1], tDuring[2] - tBefore[2]);
console.log('touch drag moved', touchMoved.toFixed(3));
if (touchMoved < 0.2) { console.error('touch drag failed'); process.exitCode = 5; }

// Pinch zoom via two touch points
const camBefore = await page.evaluate(() => window.__harness.game.camera.position.toArray());
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 150, y: 300, id: 1 }, { x: 240, y: 300, id: 2 }] });
for (let i = 1; i <= 10; i++) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 150 - i * 8, y: 300, id: 1 }, { x: 240 + i * 8, y: 300, id: 2 }] });
  await page.waitForTimeout(16);
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await page.waitForTimeout(600);
const camAfter = await page.evaluate(() => window.__harness.game.camera.position.toArray());
console.log('pinch camera', JSON.stringify({ camBefore, camAfter }));

// Escape test: fling everything hard, repeatedly, and make sure nothing leaves the room.
let worst = { mxz: 0, minY: Infinity, maxY: -Infinity };
for (let k = 0; k < 6; k++) {
  await page.evaluate(() => window.__harness.stress(30));
  for (let t = 0; t < 10; t++) {
    await page.waitForTimeout(100);
    const e = await page.evaluate(() => window.__harness.extents());
    worst = { mxz: Math.max(worst.mxz, e.mxz), minY: Math.min(worst.minY, e.minY), maxY: Math.max(worst.maxY, e.maxY) };
  }
}
const rays = await page.evaluate(() => [[0, 0], [2.9, 0], [2.7, 0], [2.5, 0], [2.9, 2.9]].map(([x, z]) => window.__harness.raycastDown(x, z)));
await page.waitForTimeout(1500);
await page.screenshot({ path: 'tests/out/engine-after-stress.png' });
const settled = await page.evaluate(() => window.__harness.extents());
console.log(JSON.stringify({ worst, settled, rays }));
if (settled.mxz > 2.95 || settled.minY < 0.05 || settled.maxY > 3.9) { console.error('something escaped'); process.exitCode = 4; }

// Pause/resume + dispose must be clean.
await page.evaluate(() => { const g = window.__harness.game; g.pause(); g.resume(); });
await page.waitForTimeout(200);
await page.evaluate(() => window.__harness.game.dispose());
await page.waitForTimeout(200);

const moved = Math.hypot(during[0] - before[0], during[1] - before[1], during[2] - before[2]);
console.log(JSON.stringify({ before, during, after, moved, stats, errors }, null, 2));
await browser.close();
if (errors.length) process.exitCode = 2;
if (moved < 0.2) { console.error('box did not move enough'); process.exitCode = 3; }
