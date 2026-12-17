// Playwright check for the beat-up loop: punch / slap / smash to KO, heal, then a torture loop.
// Usage: node src/avatar/dev/beat.mjs [model] [tortureSeconds]   (server on :5182)
// Screenshots: tests/out/beat-<model>-*.png
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const model = process.argv[2] ?? 'bean';
const tortureS = +(process.argv[3] ?? 60);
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
const state = () => H(() => window.__avatarHarness.state(0));
const hit = (kind, s, yaw = 0, lift = 0.15) => H(([k, s, y, l]) => window.__avatarHarness.hit(0, k, s, y, l), [kind, s, yaw, lift]);
const shot = async (name) => { await page.mouse.move(30, 140); await page.waitForTimeout(80); await page.screenshot({ path: `${OUT}/beat-${model}-${name}.png` }); };
const brief = (st) => `dmg ${st.damage.toFixed(2)} mood ${st.mood} finite ${st.finite} tilt ${st.tilt.toFixed(2)} lost ${st.voxelsRemoved}/${st.voxelTotal} debris ${st.debris} smashes ${st.stats.smashes} remesh ${st.stats.lastRemeshMs.toFixed(1)}ms resets ${st.resets}`;

await page.waitForTimeout(1200);
// zoom in a bit so the wear is visible
for (let k = 0; k < 4; k++) { await page.mouse.move(195, 560); await page.mouse.wheel(0, -300); await page.waitForTimeout(50); }
await page.waitForTimeout(1500);
await shot('d00');

// --- punch / slap it up to the damage marks, screenshot after it settles at each ---
async function beatTo(target, label) {
  let n = 0;
  while ((await state()).damage < target && n < 200) {
    const yaw = (Math.random() - 0.5) * 1.6;
    const r = n % 3 === 2 ? await hit('slap', 0.75, yaw, 0.1) : await hit('punch', 0.7 + Math.random() * 0.3, yaw, 0.1 + Math.random() * 0.3);
    if (r && n % 6 === 0) console.log(' ', label, JSON.stringify(r));
    n++;
    await page.waitForTimeout(260);
  }
  console.log(`${label}: ${n} hits ->`, brief(await state()));
  return n;
}
let total = 0;
total += await beatTo(0.3, 'to 0.3');
await page.waitForTimeout(2600);
await shot('d30');
total += await beatTo(0.6, 'to 0.6');
await page.waitForTimeout(2600);
await shot('d60');

// --- smash: throw it into walls / floor ---
const before = await H(() => window.__avatarHarness.hitCount());
for (const [vx, vy, vz] of [[14, 2, 0], [-14, 3, 2], [0, 4, -14], [3, -10, 3], [0, 12, 0]]) {
  await H(([a, b, c]) => window.__avatarHarness.fling(0, a, b, c, 120), [vx, vy, vz]);
  await page.waitForTimeout(1700);
}
const smashes = (await H((s) => window.__avatarHarness.hits(s), before)).filter((h) => h.kind === 'smash');
console.log('smash hits from 5 throws:', smashes.length, JSON.stringify(smashes.slice(0, 8)));
console.log('after throws:', brief(await state()));

// --- KO ---
const pre = total;
total += await beatTo(1, 'to KO');
const koHit = (await H(() => window.__avatarHarness.hits(0))).filter((h) => h.ko);
console.log(`KO after ${total} hand hits (+${smashes.length} smashes); ko flags: ${koHit.length}`, pre);
await page.waitForTimeout(2500);
await shot('ko');
// face-on close-up of the KO face (teleport upright facing the camera, let it slump)
await H(() => {
  const h = window.__avatarHarness, a = h.avatars[0], cam = h.game.camera.position, p = a.position;
  a.debug.motor.teleport(p.clone().setY(0.4), Math.atan2(cam.x - p.x, cam.z - p.z));
});
await page.waitForTimeout(350);
await shot('ko-face');
const ko = await state();
console.log('ko state:', brief(ko));
// still throwable and hittable while KO
await H(() => window.__avatarHarness.fling(0, 4, 6, 0, 150));
await page.waitForTimeout(400);
const rk = await hit('punch', 1, 0.3, 0.3);
console.log('hit while KO ->', JSON.stringify(rk));
await page.waitForTimeout(2500);
await shot('ko-thrown');
console.log('ko after throw:', brief(await state()));

// --- heal ---
await H(() => window.__avatarHarness.heal(0));
await page.waitForTimeout(400);
await shot('healed-poof');
await page.waitForTimeout(2000);
await shot('healed');
console.log('healed:', brief(await state()));

// --- torture: max-strength hits + throws ---
await H(() => window.__avatarHarness.resetPerf());
const t0 = Date.now();
let hits = 0, throws = 0, maxDebris = 0, worstFinite = true, heals = 0;
while (Date.now() - t0 < tortureS * 1000) {
  const r = Math.random();
  if (r < 0.7) { await hit(Math.random() < 0.7 ? 'punch' : 'slap', 1, (Math.random() - 0.5) * 3, Math.random() * 0.8); hits++; await page.waitForTimeout(60 + Math.random() * 120); }
  else {
    const a = Math.random() * Math.PI * 2;
    await H(([a, b, c]) => window.__avatarHarness.fling(0, a, b, c, 90), [Math.cos(a) * 14, Math.random() * 10 - 2, Math.sin(a) * 14]);
    throws++;
    await page.waitForTimeout(300);
  }
  const st = await state();
  maxDebris = Math.max(maxDebris, st.debris);
  if (!st.finite) worstFinite = false;
  if (st.damage >= 1 && Math.random() < 0.08) { await H(() => window.__avatarHarness.heal(0)); heals++; }
}
console.log(`torture ${tortureS}s: hits ${hits} throws ${throws} heals ${heals} maxDebris ${maxDebris} finite ${worstFinite}`);
console.log('perf', JSON.stringify(await H(() => window.__avatarHarness.perf())));
const fin = await state();
console.log('after torture:', brief(fin), 'remeshes', fin.stats.remeshes, 'avg remesh', (fin.stats.remeshMs / Math.max(1, fin.stats.remeshes)).toFixed(1), 'ms');
await page.waitForTimeout(6000);
await shot('after-torture');
console.log('settled:', brief(await state()), 'upY', (await state()).upY.toFixed(2));
console.log('console errors/warnings:', errors.length ? errors.slice(0, 10).join('\n') : 'none');
await browser.close();
