// 2D extras: drop-in grace, resize/rotation following the room bounds, acts. Usage: node src/avatar/dev/extras2d.mjs [model]
import { chromium } from 'playwright';
const model = process.argv[2] ?? 'bean';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:5182/src/avatar/dev/index.html?model=${model}`);
await page.waitForFunction(() => !!window.__avatarHarness);
await page.waitForTimeout(1500);
const H = (fn, a) => page.evaluate(fn, a);
const st = () => H(() => { const s = window.__avatarHarness.state(0); return { inB: s.inBounds, finite: s.finite, x: +s.pos[0].toFixed(2), y: +s.pos[1].toFixed(2), tilt: +s.tilt.toFixed(2), mood: s.mood, clamps: s.stats.boundsClamps, hits: s.stats.hits }; });
// drop from high: no damage
await H(() => { const a = window.__avatarHarness.avatars[0]; a.placeAt({ x: 0.5, y: 1.6, z: 0 }); });
await page.waitForTimeout(2500);
console.log('drop-in', JSON.stringify(await st()), 'damage', await H(() => window.__avatarHarness.avatars[0].damage));
// move it to the right edge, then rotate to portrait (room shrinks)
await H(() => { const h = window.__avatarHarness; const B = h.bounds(); h.avatars[0].placeAt({ x: B.right - 0.3, y: 0, z: 0 }); });
await page.waitForTimeout(1500);
console.log('right edge', JSON.stringify(await st()), JSON.stringify(await H(() => window.__avatarHarness.bounds())));
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(200);
console.log('after resize (0.2s)', JSON.stringify(await st()), JSON.stringify(await H(() => window.__avatarHarness.bounds())));
await page.waitForTimeout(2000);
console.log('after resize (2s)', JSON.stringify(await st()));
await page.screenshot({ path: `tests/out/2d-avatar-${model}-resize-portrait.png` });
await page.setViewportSize({ width: 844, height: 390 });
await page.waitForTimeout(2000);
console.log('landscape', JSON.stringify(await st()), JSON.stringify(await H(() => window.__avatarHarness.bounds())));
await page.screenshot({ path: `tests/out/2d-avatar-${model}-844x390-landscape.png` });
for (const act of ['jump', 'wave', 'spin', 'sleep']) {
  await H((a) => window.__avatarHarness.avatars[0].act(a), act);
  await page.waitForTimeout(act === 'sleep' ? 3000 : 450);
  await page.screenshot({ path: `tests/out/2d-avatar-${model}-844x390-${act}.png` });
  await page.waitForTimeout(act === 'sleep' ? 0 : 1500);
  console.log(act, JSON.stringify(await st()));
}
console.log('errors:', errors.length ? errors.slice(0, 6).join(' | ') : 'none');
await browser.close();
