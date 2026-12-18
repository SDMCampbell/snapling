// Trajectory probe after a tool hit: node src/avatar/dev/probe.mjs kind tool strength side lift [x0]
import { chromium } from 'playwright';
const [kind, tool, s, side, lift, x0] = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:5182/src/avatar/dev/index.html?model=bean&nofx');
await page.waitForFunction(() => !!window.__avatarHarness);
await page.waitForTimeout(1500);
console.log('bounds', JSON.stringify(await page.evaluate(() => window.__avatarHarness.bounds())));
await page.evaluate((x) => window.__avatarHarness.placeAt(0, x), +(x0 ?? 0.5));
await page.waitForTimeout(800);
const trace = await page.evaluate(async ([k, t, s, sd, l]) => {
  const h = window.__avatarHarness;
  h.tool(0, k, t, s, sd, l, 0);
  const out = [];
  const t0 = performance.now();
  while (performance.now() - t0 < 1500) {
    await new Promise((r) => requestAnimationFrame(r));
    const st = h.state(0);
    out.push([Math.round(performance.now() - t0), +st.pos[0].toFixed(2), +st.pos[1].toFixed(2), +st.speed.toFixed(1), +st.angle.toFixed(1), st.stats.smashes]);
  }
  return out.filter((_, i) => i % 6 === 0);
}, [kind, tool, +s, +side, +lift]);
for (const r of trace) console.log(r.join(' '));
console.log(JSON.stringify((await page.evaluate(() => window.__avatarHarness.hits())).slice(-3)));
await browser.close();
