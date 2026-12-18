// Playwright check for the 2D creature: idle look, punch/slap to the damage marks, throws into
// walls (smashes), KO, heal, then a torture loop; checks finite / in bounds / debris cap.
// Usage: node src/avatar/dev/beat2d.mjs [model] [tortureSeconds] [WxH] [extra query]
// Screenshots: tests/out/2d-avatar-<model>-<W>x<H>-*.png
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const model = process.argv[2] ?? 'bean';
const tortureS = +(process.argv[3] ?? 30);
const [VW, VH] = (process.argv[4] ?? '390x844').split('x').map(Number);
const extra = process.argv[5] ?? '';
const BASE = process.env.BASE ?? 'http://127.0.0.1:5182';
const OUT = 'tests/out';
mkdirSync(OUT, { recursive: true });
const tag = `${model}-${VW}x${VH}`;

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(`${BASE}/src/avatar/dev/index.html?model=${model}${extra}`);
await page.waitForFunction(() => !!window.__avatarHarness, null, { timeout: 30000 });
const H = (fn, arg) => page.evaluate(fn, arg);
const state = () => H(() => window.__avatarHarness.state(0));
const hit = (kind, s, side = 0, lift = 0.2, dy = 0) => H(([k, s, sd, l, dy]) => window.__avatarHarness.hit(0, k, s, sd, l, dy), [kind, s, side, lift, dy]);
const shot = async (name) => { await page.screenshot({ path: `${OUT}/2d-avatar-${tag}-${name}.png` }); };
const brief = (st) => `dmg ${st.damage.toFixed(2)} mood ${st.mood} finite ${st.finite} inB ${st.inBounds} tilt ${st.tilt.toFixed(2)} lost ${st.pixelsRemoved}/${st.pixelTotal} debris ${st.debris} smashes ${st.stats.smashes} pops ${st.pops} unfolds ${st.unfolds} resets ${st.resets} maxZ ${st.maxZ.toExponential(1)}`;
console.log('engine', await H(() => window.__avatarHarness.engine), 'bounds', JSON.stringify(await H(() => window.__avatarHarness.bounds())));

let bad = 0;
const check = (st, where) => { if (!st.finite || !st.inBounds || st.debris > 60 || st.maxZ > 1e-3) { bad++; console.log('  !! BAD at', where, brief(st), JSON.stringify([st.minX, st.maxX, st.minY, st.maxY])); } };

await page.waitForTimeout(2500);
console.log('idle   ', brief(await state()));
await shot('idle');
// hover the pointer near it (curious)
const [px, py] = await H(() => window.__avatarHarness.project(0, 0.6, 0.3));
await page.mouse.move(px, py);
await page.waitForTimeout(1500);
await shot('curious');

async function beatTo(target, label) {
  let n = 0;
  while ((await state()).damage < target && n < 220) {
    const side = Math.random() < 0.5 ? -1 : 1;
    const dy = (Math.random() - 0.3) * 0.15;
    if (n % 3 === 2) await hit('slap', 0.75, side, 0.1, dy);
    else await hit('punch', 0.7 + Math.random() * 0.3, side, 0.15 + Math.random() * 0.3, dy);
    n++;
    await page.waitForTimeout(140 + Math.random() * 120);
    if (n % 5 === 0) check(await state(), label);
  }
  console.log(`${label} after ${n} hits:`, brief(await state()));
}
await beatTo(0.3, 'd30');
await page.waitForTimeout(250);
await shot('angry');
await page.waitForTimeout(2500);
await shot('d30');
await beatTo(0.6, 'd60');
await page.waitForTimeout(3000);
await shot('d60');

// throws into the walls / ceiling / floor (smashes)
for (const [vx, vy] of [[9, 3], [-10, 2], [2, 11], [-8, -6]]) {
  await H(([vx, vy]) => window.__avatarHarness.fling(0, vx, vy, 200), [vx, vy]);
  await page.waitForTimeout(150);
  await shot(`throw-${vx}`);
  await page.waitForTimeout(1300);
  const st = await state(); check(st, 'throw'); console.log(`throw ${vx},${vy}`, brief(st));
}
await beatTo(1, 'ko');
await page.waitForTimeout(400);
await shot('ko');
await page.waitForTimeout(2500);
await shot('ko-settled');
await H(() => window.__avatarHarness.fling(0, 7, 6, 200));
await page.waitForTimeout(300);
await shot('ko-thrown');
await page.waitForTimeout(2500);
console.log('ko     ', brief(await state()));
await H(() => window.__avatarHarness.heal(0));
await page.waitForTimeout(200);
await shot('healed-poof');
await page.waitForTimeout(2500);
const healed = await state();
console.log('healed ', brief(healed));
await shot('healed');

// torture: random punches, slaps and throws
const t0 = Date.now();
let maxDebris = 0, ops = 0;
while (Date.now() - t0 < tortureS * 1000) {
  const r = Math.random();
  if (r < 0.15) await H(([vx, vy]) => window.__avatarHarness.fling(0, vx, vy, 120), [(Math.random() - 0.5) * 26, Math.random() * 14 - 4]);
  else await hit(r < 0.6 ? 'punch' : 'slap', 0.4 + Math.random() * 0.6, Math.random() < 0.5 ? -1 : 1, Math.random() * 0.8, (Math.random() - 0.4) * 0.2);
  ops++;
  await page.waitForTimeout(60 + Math.random() * 200);
  if (ops % 4 === 0) { const st = await state(); maxDebris = Math.max(maxDebris, st.debris); check(st, 'torture'); }
  if (ops % 60 === 0) await H(() => window.__avatarHarness.heal(0));
}
await page.waitForTimeout(3500);
const fin = await state();
check(fin, 'final');
console.log('torture', ops, 'ops; maxDebris', maxDebris, '|', brief(fin));
await shot('after-torture');
console.log('perf', JSON.stringify(await H(() => window.__avatarHarness.perf())));
console.log('bad states:', bad);
console.log('errors:', errors.length ? errors.slice(0, 12).join('\n') : 'none');
await browser.close();
