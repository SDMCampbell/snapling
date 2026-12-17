// Recovery stress: rounds of hard flings, then check it ends upright and untangled.
import { chromium } from 'playwright';
const model = process.argv[2] ?? 'bean', rounds = +(process.argv[3] ?? 4);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
await page.goto(`http://localhost:5182/src/avatar/dev/index.html?model=${model}`);
await page.waitForFunction(() => !!window.__avatarHarness);
await page.waitForTimeout(1000);
let fails = 0;
for (let r = 0; r < rounds; r++) {
  for (let k = 0; k < 8; k++) {
    const a = Math.random() * Math.PI * 2;
    await page.evaluate(([vx, vy, vz]) => window.__avatarHarness.fling(0, vx, vy, vz, 100), [Math.cos(a) * 14, Math.random() * 6, Math.sin(a) * 14]);
    await page.waitForTimeout(400);
  }
  const trace = [];
  for (let s = 0; s < 9; s++) {
    await page.waitForTimeout(1000);
    const st = await page.evaluate(() => window.__avatarHarness.state(0));
    const hp = await page.evaluate(() => window.__avatarHarness.avatars[0].debug.motor.hopPhase);
    trace.push(`${st.tilt.toFixed(2)}/${st.mood[0]}${hp[0]}`);
  }
  const st = await page.evaluate(() => window.__avatarHarness.state(0));
  const ok = st.finite && st.tilt < 0.3 && st.shapeError < 0.05;
  if (!ok) { fails++; await page.screenshot({ path: `tests/out/avatar-stress-${model}-fail-${r}.png` }); }
  console.log(`round ${r}: ${ok ? 'OK' : 'NOT RECOVERED'} tilt/mood+hop per s: ${trace.join(' ')} pos ${st.pos.map((x) => x.toFixed(2))} untangles ${st.untangles} pops ${st.pops} resets ${st.resets}`);
}
console.log(`fails ${fails}/${rounds}; console: ${errors.length ? errors.join(' | ') : 'clean'}`);
await browser.close();
