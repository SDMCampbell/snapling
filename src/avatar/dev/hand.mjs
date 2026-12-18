// Real-input check through the engine's hand: clicks (punch), swipes (slap), grab + throw (smash).
// Usage: node src/avatar/dev/hand.mjs [model] [WxH]   (server on :5182)
import { chromium } from 'playwright';
const model = process.argv[2] ?? 'bean';
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const [VW, VH] = (process.argv[3] ?? '390x844').split('x').map(Number);
const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:5182/src/avatar/dev/index.html?model=${model}`);
await page.waitForFunction(() => !!window.__avatarHarness);
await page.waitForTimeout(1500);
const H = (fn, a) => page.evaluate(fn, a);
const at = () => H(() => window.__avatarHarness.project(0));
const kinds = (since) => H((s) => window.__avatarHarness.hits(s), since);

let n0 = await H(() => window.__avatarHarness.hitCount());
for (let k = 0; k < 8; k++) {
  const [x, y] = await at();
  await page.mouse.move(x + (Math.random() - 0.5) * 20, y + (Math.random() - 0.5) * 20);
  await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up();
  await page.waitForTimeout(500);
}
let hs = await kinds(n0);
console.log('clicks: 8 ->', hs.length, 'hits', JSON.stringify(hs.map((h) => [h.kind, h.s])));
await page.screenshot({ path: `tests/out/2d-avatar-${model}-${VW}x${VH}-hand-punch.png` });

await page.waitForTimeout(2500);
n0 = await H(() => window.__avatarHarness.hitCount());
for (let k = 0; k < 4; k++) {
  const [x, y] = await at();
  await page.mouse.move(x - 160, y - 10);
  await page.waitForTimeout(60);
  for (let s = 1; s <= 8; s++) { await page.mouse.move(x - 160 + s * 40, y - 10); await page.waitForTimeout(12); }
  await page.waitForTimeout(700);
}
hs = await kinds(n0);
console.log('swipes: 4 ->', JSON.stringify(hs.map((h) => [h.kind, h.s])));

await page.waitForTimeout(2500);
n0 = await H(() => window.__avatarHarness.hitCount());
const [gx, gy] = await at();
await page.mouse.move(gx, gy); await page.mouse.down();
for (let s = 1; s <= 10; s++) { await page.mouse.move(gx, gy - s * 12); await page.waitForTimeout(30); }
for (let s = 1; s <= 8; s++) { await page.mouse.move(gx + s * 30, gy - 120 - s * 6); await page.waitForTimeout(17); }
await page.mouse.up();
await page.waitForTimeout(150);
await page.screenshot({ path: `tests/out/2d-avatar-${model}-${VW}x${VH}-hand-throw.png` });
await page.waitForTimeout(1650);
hs = await kinds(n0);
console.log('grab+throw ->', JSON.stringify(hs.map((h) => [h.kind, h.s, h.speed])));
console.log('state', JSON.stringify(await H(() => { const s = window.__avatarHarness.state(0); return { finite: s.finite, damage: s.damage, mood: s.mood, resets: s.resets }; })));
console.log('console:', errors.length ? errors.slice(0, 5).join(' | ') : 'none');
await browser.close();
