// Balance bot: time to K.O. for every tool, each played as fast as it allows with its own gesture (phone touch, 390x670,
// Training Room). Reports the damage after 3 s and 8 s and when the K.O. came (cap 45 s). Since run 2 this replaces the
// 8-second damage bot, which had saturated (eight tools reached 100%).
//   node tests/time-to-ko.mjs [tools...]        e.g. node tests/time-to-ko.mjs boxing mallet anvil
//   CHARGE=420 node tests/time-to-ko.mjs gravity   (hold time in ms for the charge gesture)   CAP=20000 (ms)   PORT=5350
// Read it with care: tap tools without a cadence limit (mallet, pan) are tapped about 12 times a second, twice what a
// person manages; tools with a cooldown, a reload or a gesture (the 'way too much' ones) are close to real play.
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PHONE = { viewport: { width: 390, height: 670 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

async function openPlay(browser, url, errors) {
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__snapling?.app?.world?.avatar, null, { timeout: 30000 });
  await page.getByRole('button', { name: /play with/i }).first().click();
  await sleep(1500);
  await page.evaluate(() => window.__snapling.app.world.setRoom('training'));
  await sleep(1800);
  const cdp = await ctx.newCDPSession(page);
  return {
    ctx, page,
    body: () => page.evaluate(() => { const o = { x: 0, y: 0 }; window.__snapling.app.world.bodyScreenPos(o); return o; }),
    down: (x, y) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }),
    move: (x, y) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }),
    up: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
    tap: (x, y) => page.touchscreen.tap(x, y),
    tool: (t) => page.evaluate((id) => { window.__snapling.app.world.heal(); window.__snapling.app.world.game.setTool(id); }, t),
  };
}

const port = +(process.env.PORT || 5350);
const GEST = { hand: 'tap', boxing: 'tap', mallet: 'tap', pan: 'tap', overkill: 'tap', anvil: 'tap', blackhole: 'tap', plunger: 'tap', peel: 'tap', bat: 'swipe', rag: 'swipe', taser: 'hold', water: 'hold', feather: 'wiggle', slingshot: 'pull', bubble: 'blowpop', express: 'draw', gravity: 'charge' };
const CAP = +(process.env.CAP || 45000);
const tools = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(GEST);
const server = process.env.BASE ? null : await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { port, strictPort: true, host: '127.0.0.1', watch: null, hmr: false }, logLevel: 'warn' });
if (server) await server.listen();
const browser = await chromium.launch({ channel: 'chrome' }); const errors = [];
const base = process.env.BASE || `http://127.0.0.1:${port}/`;
const rows = [];
try {
  const vw = 390, clampX = (x) => Math.max(20, Math.min(vw - 20, x));
  for (const t of tools) {
    const p = await openPlay(browser, base, errors);
    const known = await p.page.evaluate((id) => window.__snapling.app.world.tools.some((x) => x.id === id), t);
    if (!known) { await p.ctx.close(); continue; }
    await p.page.evaluate(() => document.querySelector('[data-testid="coach-skip"]')?.click());
    await p.tool(t); await sleep(1800);
    await p.page.evaluate(() => { window.__h = []; window.__t0 = performance.now(); window.__snapling.app.world.onHit((r) => window.__h.push({ t: performance.now() - window.__t0, d: r.damageDealt, ko: r.ko, tool: r.tool })); });
    const g = GEST[t]; const t0 = Date.now(); let acts = 0;
    const left = () => CAP - (Date.now() - t0);
    const ko = () => p.page.evaluate(() => window.__h.some((h) => h.ko));
    const fy = await p.page.evaluate(() => { const o = { x: 0, y: 0 }; window.__snapling.app.world.screenPos({ x: 0, y: 0.02, z: 0 }, o); return o.y; });
    while (left() > 0 && !(await ko())) {
      const b = await p.body();
      if (g === 'tap') {
        await p.page.waitForFunction(() => window.__snapling.app.world.toolCooldown === 0, null, { timeout: 3000 }).catch(() => {});
        const b2 = await p.body(); await p.tap(b2.x, b2.y); await sleep(t === 'hand' || t === 'boxing' ? 180 : 60);
      } else if (g === 'swipe') {
        const dir = acts % 2 ? -1 : 1, x0 = clampX(b.x - dir * 140), x1 = clampX(b.x + dir * 140);
        await p.down(x0, b.y); for (let s = 1; s <= 8; s++) { await p.move(x0 + (x1 - x0) * s / 8, b.y); await sleep(16); } await p.up(); await sleep(120);
      } else if (g === 'hold' || g === 'wiggle') {
        await p.down(b.x, b.y);
        for (let i = 0; i < 40 && left() > 0; i++) { const bb = await p.body(); const w = g === 'wiggle' ? Math.sin(Date.now() / 60) * 30 : 0; await p.move(bb.x + w, bb.y); await sleep(50); }
        await p.up();
      } else if (g === 'pull') {
        const side = b.x > vw / 2 ? -1 : 1, fx = clampX(b.x + side * vw * 0.25), fyy = b.y - 20;
        await p.down(fx, fyy); for (let s = 1; s <= 6; s++) { await p.move(clampX(fx + side * vw * 0.12 * s / 6), fyy + 15 * s / 6); await sleep(20); } await p.up(); await sleep(80);
      } else if (g === 'blowpop') {
        await p.page.waitForFunction(() => window.__snapling.app.world.toolCooldown === 0, null, { timeout: 3000 }).catch(() => {});
        const hx = clampX(b.x > vw / 2 ? b.x - 110 : b.x + 110);
        await p.down(hx, b.y - 30); for (let s = 0; s < 16 && left() > 0; s++) { await p.move(hx + (s % 2) * 4, b.y - 30); await sleep(50); } await p.up();
        await sleep(650); const b2 = await p.body(); await p.tap(b2.x, b2.y); await sleep(100);
      } else if (g === 'draw') {
        // a short stroke through it, as soon as the last train has gone
        await p.page.waitForFunction(() => window.__snapling.app.world.toolCooldown === 0, null, { timeout: 4000 }).catch(() => {});
        const bb = await p.body(); const dir = bb.x > vw / 2 ? 1 : -1, x0 = clampX(bb.x - dir * 120), x1 = clampX(bb.x + dir * 60);
        await p.down(x0, bb.y + 10); for (let s = 1; s <= 6; s++) { await p.move(x0 + (x1 - x0) * s / 6, bb.y + 10); await sleep(16); } await p.up(); await sleep(60);
      } else if (g === 'charge') {
        await p.page.waitForFunction(() => window.__snapling.app.world.toolCooldown === 0, null, { timeout: 5000 }).catch(() => {});
        await p.down(vw / 2, fy - 200); await sleep(+(process.env.CHARGE || 1250)); await p.up(); await sleep(60);
      }
      acts++;
    }
    await sleep(900);
    const hs = await p.page.evaluate(() => window.__h);
    const at = (ms) => hs.filter((h) => h.t <= ms).reduce((a, h) => a + h.d, 0) * 100;
    const k = hs.find((h) => h.ko);
    rows.push({ tool: t, gesture: g, actions: acts, d3: +at(3000).toFixed(1), d8: +at(8000).toFixed(1), ko: k ? +(k.t / 1000).toFixed(1) : null });
    await p.ctx.close();
    console.log(`${t.padEnd(10)} ${g.padEnd(8)} ${String(acts).padStart(4)} acts  3s ${at(3000).toFixed(1).padStart(5)}%  8s ${at(8000).toFixed(1).padStart(6)}%  K.O. ${k ? (k.t / 1000).toFixed(1) + ' s' : '-'}`);
  }
} finally { await browser.close(); if (server) await server.close(); }
console.log(JSON.stringify(rows));
console.log('errors', errors.slice(0, 4));
