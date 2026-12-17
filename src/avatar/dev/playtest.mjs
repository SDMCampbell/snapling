// Playwright playtest for the living avatar harness.
// Usage: node src/avatar/dev/playtest.mjs [quick|full] [model]   (server on :5182)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const mode = process.argv[2] ?? 'quick';
const model = process.argv[3] ?? 'bean';
const BASE = process.env.BASE ?? 'http://localhost:5182';
const OUT = 'tests/out';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(`${BASE}/src/avatar/dev/index.html?model=${model}`);
await page.waitForFunction(() => !!window.__avatarHarness, null, { timeout: 30000 });
const H = (fn, arg) => page.evaluate(fn, arg);
const state = (i = 0) => H((i) => window.__avatarHarness.state(i), i);
// Poll until upright and settled; returns seconds taken or 'NOT within Ns'.
async function waitUpright(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await state();
    if (st.finite && st.tilt < 0.2 && st.grounded && st.speed < 0.5) return ((Date.now() - t0) / 1000).toFixed(1) + 's';
    await page.waitForTimeout(200);
  }
  return `NOT within ${ms / 1000}s`;
}
const shot = (name) => page.screenshot({ path: `${OUT}/avatar-${name}.png` });

await page.waitForTimeout(1200);
if (mode === 'visual') {
  // Close-ups of looks and moods.
  for (let k = 0; k < 6; k++) { await page.mouse.move(195, 300); await page.mouse.wheel(0, -300); await page.waitForTimeout(50); }
  await page.waitForTimeout(1500);
  await shot(`${model}-v1-closeup`);
  // slow lift: grab the top and pull up to see the stretch
  const [gx, gy] = await H(() => window.__avatarHarness.project(0));
  await page.mouse.move(gx, gy - 30); await page.mouse.down();
  for (let k = 1; k <= 20; k++) { await page.mouse.move(gx + k, gy - 30 - k * 9); await page.waitForTimeout(30); }
  await page.waitForTimeout(200);
  await shot(`${model}-v2-grab-hold`);
  for (let k = 0; k < 12; k++) { await page.mouse.move(gx + (k % 2 ? 90 : -90), gy - 200); await page.waitForTimeout(30); }
  await shot(`${model}-v3-shaken`);
  console.log('shaken', JSON.stringify(await state()));
  await page.mouse.up();
  await page.waitForTimeout(2500);
  await H(() => window.__avatarHarness.fling(0, 3, 9, 2, 120));
  await page.waitForTimeout(1600);
  await shot(`${model}-v4-dizzy`);
  console.log('dizzy?', JSON.stringify(await state()));
  await page.waitForTimeout(6000);
  const [px, py] = await H(() => window.__avatarHarness.project(0));
  await page.mouse.click(px, py); await page.waitForTimeout(400); await page.mouse.click(px, py);
  await page.waitForTimeout(300);
  await shot(`${model}-v5-happy`);
  console.log('happy?', JSON.stringify(await state()));
  await page.waitForTimeout(4500);
  await H(() => window.__avatarHarness.avatars[0].act('wave'));
  await page.waitForTimeout(500);
  await shot(`${model}-v6-wave`);
  await page.waitForTimeout(1500);
  await H(() => window.__avatarHarness.avatars[0].act('sleep'));
  await page.waitForTimeout(3000);
  await shot(`${model}-v7-sleep`);
  console.log('sleep?', JSON.stringify(await state()));
  await H(() => window.__avatarHarness.avatars[0].act('jump'));
  await page.waitForTimeout(330);
  await shot(`${model}-v8-jump`);
  await page.waitForTimeout(1500);
  await H(() => window.__avatarHarness.avatars[0].act('spin'));
  await page.waitForTimeout(400);
  await shot(`${model}-v9-spin`);
  await page.waitForTimeout(2500);
  console.log('end', JSON.stringify(await state()));
  console.log('console errors/warnings:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
  process.exit(0);
}
await shot(`${model}-01-spawn`);
await page.waitForTimeout(3800);
await shot(`${model}-02-idle5s`);
console.log('idle', JSON.stringify(await state()));

// Real mouse drag-fling through the engine input path.
const [sx, sy] = await H(() => window.__avatarHarness.project(0));
await page.mouse.move(sx, sy);
await page.mouse.down();
for (let k = 1; k <= 10; k++) { await page.mouse.move(sx + k * 4, sy - k * 14); await page.waitForTimeout(16); }
await shot(`${model}-03-grab-stretch`);
for (let k = 1; k <= 6; k++) { await page.mouse.move(sx + 40 + k * 30, sy - 140 - k * 22); await page.waitForTimeout(10); }
await page.mouse.up();
for (let k = 0; k < 6; k++) { await page.waitForTimeout(120); await shot(`${model}-04-fling-${k}`); }
console.log('after fling', JSON.stringify(await state()));
console.log('upright after fling in', await waitUpright(8000));
await shot(`${model}-05-recovered`);
const rec = await state();
console.log('recovered', JSON.stringify(rec));

// Tap poke
const [tx, ty] = await H(() => window.__avatarHarness.project(0));
await page.mouse.click(tx, ty);
await page.waitForTimeout(150);
await shot(`${model}-06-poke`);
await page.waitForTimeout(1200);
console.log('after poke', JSON.stringify(await state()));

await H(() => window.__avatarHarness.resetPerf());
await page.waitForTimeout(3000);
console.log('perf idle', JSON.stringify(await H(() => window.__avatarHarness.perf())));

if (mode === 'full') {
  // 60 s torture: hard programmatic flings + real mouse flings + act buttons.
  const t0 = Date.now();
  let n = 0, worst = { finite: true, resets: 0 };
  while (Date.now() - t0 < 60000) {
    const r = n % 4;
    if (r === 3) {
      const [x, y] = await H(() => window.__avatarHarness.project(0));
      await page.mouse.move(x, y); await page.mouse.down();
      for (let k = 1; k <= 5; k++) { await page.mouse.move(x + (k % 2 ? 80 : -80), y - k * 20); await page.waitForTimeout(12); }
      await page.mouse.up();
    } else {
      const a = Math.random() * Math.PI * 2, s = n % 2 ? 14 : 6 + Math.random() * 8;
      await H(([vx, vy, vz]) => window.__avatarHarness.fling(0, vx, vy, vz, 120), [Math.cos(a) * s, n % 2 ? 1 : 2 + Math.random() * 8, Math.sin(a) * s]);
    }
    if (n % 5 === 2) await H(() => window.__avatarHarness.avatars[0].act(['jump', 'spin', 'wave'][Math.floor(Math.random() * 3)]));
    await page.waitForTimeout(350 + Math.random() * 500);
    const s = await state();
    if (!s.finite) worst.finite = false;
    worst.resets = s.resets;
    if (n % 15 === 0) await shot(`${model}-07-torture-${String(n).padStart(3, '0')}`);
    n++;
  }
  console.log('torture flings', n, JSON.stringify(worst));
  console.log('upright after torture in', await waitUpright(10000));
  await shot(`${model}-08-after-torture`);
  console.log('after torture settle', JSON.stringify(await state()));
  await H(() => window.__avatarHarness.resetPerf());
  await page.waitForTimeout(3000);
  console.log('perf after', JSON.stringify(await H(() => window.__avatarHarness.perf())));
}

console.log('console errors/warnings:', errors.length ? errors.join('\n') : 'none');
await browser.close();
