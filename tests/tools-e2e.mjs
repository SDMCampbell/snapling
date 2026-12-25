// Integration check for the toolbox in the real app: equips every tool, uses it on the real creature
// with mouse (desktop) and touch (phone), and checks the hits and status effects that land.
//   node tests/tools-e2e.mjs
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { port: 5192, strictPort: true, host: '127.0.0.1', watch: null, hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let failed = false;

// tool -> gesture and what must land
const PLAN = [
  { tool: 'boxing', gesture: 'tap', kind: 'punch', min: 3 },
  { tool: 'mallet', gesture: 'tap', kind: 'whack', min: 3, status: 'flattened' },
  { tool: 'bat', gesture: 'swipe', kind: 'whack', min: 3 },
  { tool: 'pan', gesture: 'tap', kind: 'whack', min: 3 },
  { tool: 'taser', gesture: 'hold', kind: 'zap', min: 6, status: 'charged' },
  { tool: 'water', gesture: 'hold', kind: 'splash', min: 3, status: 'wet' },
  { tool: 'rag', gesture: 'swipe', kind: 'whip', min: 3 },
  { tool: 'feather', gesture: 'wiggle', kind: 'tickle', min: 3 },
  // every Overkill Fist hit plays an impact frame (each tap waits out its half-second cooldown; the
  // cooldown itself is checked after the plan)
  { tool: 'overkill', gesture: 'tap', kind: 'punch', min: 3, impactFrames: 3, cooldown: true },
  // the Sky Anvil: a tap drops an anvil out of the sky that pancakes it, with an impact frame per landing
  { tool: 'anvil', gesture: 'tap', kind: 'whack', min: 3, status: 'flattened', impactFrames: 3, cooldown: true, wait: 1100 },
  // the slingshot: press away from it, pull back (away from it) and let go; the ball flies across and hits
  { tool: 'slingshot', gesture: 'pull', kind: 'punch', min: 3 },
  // the bungee plunger: a tap shoots it, it sticks (THWUCK, a 'slap') and yanks; it has to come back first
  { tool: 'plunger', gesture: 'tap', kind: 'slap', min: 3, wait: 750 },
  // the pocket black hole: a tap opens it, it sucks it in and spits it out (a 'punch' with an impact frame)
  { tool: 'blackhole', gesture: 'tap', kind: 'punch', min: 3, impactFrames: 3, cooldown: true, wait: 1500 },
  // the bubble wand: hold beside it and blow until it floats off in a big bubble (soapy: wet), then tap to pop it (a 'slap')
  { tool: 'bubble', gesture: 'blowpop', kind: 'slap', min: 2, status: 'wet' },
  // the banana peel: a trap. Tap the floor beside it and it wanders over and slips (a 'slap'); tapped on it, the peel
  // lands at its feet. Each slip ends with a thud on its back (a 'smash' of the peel's, checked after the plan)
  { tool: 'peel', gesture: 'trap', kind: 'slap', min: 3 },
  // the Doodle Express: draw a line through it and let go; the train comes along the track and hits it (a 'whack'
  // with an impact frame), one train at a time
  { tool: 'express', gesture: 'draw', kind: 'whack', min: 3, impactFrames: 3 },
  // the Gravity Switch: hold anywhere to charge, let go and gravity flips: it slams into the ceiling and back into
  // the floor (its 'smash'es, each with an impact frame), and gravity is normal again after (checked after the plan)
  { tool: 'gravity', gesture: 'charge', kind: 'smash', min: 4, impactFrames: 4 },
];

async function run(label, ctxOpts, touch) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label} console: ${m.text()}`); });
  await page.goto('http://127.0.0.1:5192/');
  await page.waitForFunction(() => window.__snapling?.app?.world?.avatar, null, { timeout: 30000 });
  await page.getByRole('button', { name: /play with/i }).first().click();
  await sleep(2500);
  await page.evaluate(() => {
    window.__hits = [];
    window.__snapling.app.world.onHit((r) => window.__hits.push({ kind: r.kind, tool: r.tool }));
  });
  const cdp = touch ? await ctx.newCDPSession(page) : null;
  const body = () => page.evaluate(() => { const o = { x: 0, y: 0 }; window.__snapling.app.world.bodyScreenPos(o); return o; });
  const vw = ctxOpts.viewport.width;
  const clampX = (x) => Math.max(20, Math.min(vw - 20, x));
  const down = async (x, y) => touch ? cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }) : (await page.mouse.move(x, y), page.mouse.down());
  const move = async (x, y) => touch ? cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }) : page.mouse.move(x, y);
  const up = async () => touch ? cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) : page.mouse.up();

  for (const p of PLAN) {
    await page.evaluate((t) => { window.__snapling.app.world.heal(); window.__snapling.app.world.game.setTool(t); window.__hits = []; }, p.tool);
    await sleep(2200);
    const frames0 = await page.evaluate(() => window.__snapling.app.world.game.impactFrameCount ?? 0);
    let peak = 0;
    const sampleStatus = async () => { if (p.status) peak = Math.max(peak, await page.evaluate((k) => window.__snapling.app.world.avatar?.status?.[k] ?? 0, p.status)); };
    // (three gravity flips, not five: five can add up to a K.O., and its card would cover the room for the checks after)
    for (let i = 0; i < (p.gesture === 'hold' || p.gesture === 'wiggle' ? 1 : p.gesture === 'blowpop' || p.gesture === 'charge' ? 3 : 5); i++) {
      const b = await body();
      if (p.gesture === 'tap') {
        if (p.cooldown) {
          await page.waitForFunction(() => !window.__snapling.app.world.game.impactFrameActive && window.__snapling.app.world.toolCooldown === 0, null, { timeout: 4000 }).catch(() => {});
          await sleep(60);
        }
        const b2 = p.cooldown ? await body() : b;
        if (touch) await page.touchscreen.tap(b2.x, b2.y); else await page.mouse.click(b2.x, b2.y);
        await sleep(p.wait ?? (p.tool === 'mallet' ? 250 : p.tool === 'overkill' ? 800 : 450));
        await sampleStatus();
        await sleep(p.tool === 'mallet' ? 500 : 0);
      } else if (p.gesture === 'blowpop') {
        await page.waitForFunction(() => window.__snapling.app.world.toolCooldown === 0, null, { timeout: 3000 }).catch(() => {});
        const hx = clampX(b.x > vw / 2 ? b.x - 110 : b.x + 110);
        await down(hx, b.y - 30);
        for (let s = 0; s < 24; s++) { await move(hx + (s % 2) * 4, b.y - 30); await sleep(60); if (s % 6 === 0) await sampleStatus(); }
        await up(); await sampleStatus(); await sleep(700);
        const b2 = await body();
        if (touch) await page.touchscreen.tap(b2.x, b2.y); else await page.mouse.click(b2.x, b2.y);
        await sleep(1200);
      } else if (p.gesture === 'trap') {
        const fy = await page.evaluate(() => { const o = { x: 0, y: 0 }; window.__snapling.app.world.screenPos({ x: 0, y: 0.02, z: 0 }, o); return o.y; });
        const side = b.x > vw / 2 ? -1 : 1;
        if (i % 2) { if (touch) await page.touchscreen.tap(b.x, b.y); else await page.mouse.click(b.x, b.y); }
        else { const x = clampX(b.x + side * 75); if (touch) await page.touchscreen.tap(x, fy - 8); else await page.mouse.click(x, fy - 8); }
        await sleep(2600);
      } else if (p.gesture === 'draw') {
        await page.waitForFunction(() => !window.__snapling.app.world.game.impactFrameActive && window.__snapling.app.world.toolCooldown === 0, null, { timeout: 6000 }).catch(() => {});
        const b2 = await body();
        const dir = b2.x > vw / 2 ? 1 : -1, x0 = clampX(b2.x - dir * 150), x1 = clampX(b2.x + dir * 70);
        await down(x0, b2.y + 6);
        for (let s = 1; s <= 8; s++) { await move(x0 + (x1 - x0) * s / 8, b2.y + 6); await sleep(16); }
        await up(); await sleep(1500);
      } else if (p.gesture === 'charge') {
        await page.waitForFunction(() => !window.__snapling.app.world.game.impactFrameActive && window.__snapling.app.world.toolCooldown === 0, null, { timeout: 6000 }).catch(() => {});
        const hx = vw / 2, hy = ctxOpts.viewport.height * 0.4;
        await down(hx, hy); await sleep(i === 1 ? 1250 : 600); await up(); await sleep(2600);
      } else if (p.gesture === 'pull') {
        const side = b.x > vw / 2 ? -1 : 1, fx = clampX(b.x + side * vw * 0.25), fy = b.y - 20;
        await down(fx, fy);
        for (let s = 1; s <= 8; s++) { await move(clampX(fx + side * vw * 0.12 * s / 8), fy + 15 * s / 8); await sleep(20); }
        await up(); await sleep(900);
      } else if (p.gesture === 'swipe') {
        const dir = i % 2 ? -1 : 1, x0 = clampX(b.x - dir * 140), x1 = clampX(b.x + dir * 140);
        await down(x0, b.y);
        for (let s = 1; s <= 8; s++) { await move(x0 + (x1 - x0) * s / 8, b.y); await sleep(16); }
        await up(); await sleep(900);
      } else {
        await down(b.x, b.y);
        for (let s = 0; s < 30; s++) {
          const w = p.gesture === 'wiggle' ? Math.sin(s * 1.3) * 30 : 0;
          await move(b.x + w, b.y + (p.gesture === 'wiggle' ? Math.cos(s * 1.7) * 12 : 0)); await sleep(50);
          if (s % 6 === 0) await sampleStatus();
        }
        await up(); await sampleStatus();
      }
    }
    await sleep(300);
    const hits = await page.evaluate(() => window.__hits);
    const n = hits.filter((h) => h.kind === p.kind && h.tool === p.tool).length;
    const frames = (await page.evaluate(() => window.__snapling.app.world.game.impactFrameCount ?? 0)) - frames0;
    // a peel slip ends on its back: the landing is the peel's own 'smash'
    const lands = p.tool === 'peel' ? hits.filter((h) => h.kind === 'smash' && h.tool === 'peel').length : -1;
    const ok = n >= p.min && (!p.status || peak > 0.15) && (!p.impactFrames || frames >= p.impactFrames) && (lands < 0 || lands >= 2);
    if (!ok) failed = true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} ${p.tool}: ${n} ${p.kind}${p.status ? `, peak ${p.status} ${peak.toFixed(2)}` : ''}${p.impactFrames ? `, ${frames} impact frames` : ''}${lands >= 0 ? `, ${lands} landings` : ''}`);
    await page.screenshot({ path: resolve(root, `tests/out/tools-e2e-${label}-${p.tool}.png`) });
  }
  // the Gravity Switch put gravity back, and a tap (no charge) never flips it
  {
    await page.evaluate(() => { window.__snapling.app.world.heal(); window.__snapling.app.world.game.setTool('gravity'); window.__hits = []; });
    await sleep(2200);
    const before = await page.evaluate(() => window.__snapling.app.world.game.physics.gravityScale);
    const hx = vw / 2, hy = ctxOpts.viewport.height * 0.4;
    if (touch) await page.touchscreen.tap(hx, hy); else await page.mouse.click(hx, hy);
    await sleep(150);
    const tapped = await page.evaluate(() => window.__snapling.app.world.game.physics.gravityScale);
    await down(hx, hy); await sleep(700); await up(); await sleep(250);
    const flipped = await page.evaluate(() => window.__snapling.app.world.game.physics.gravityScale);
    await page.evaluate(() => window.__snapling.app.world.game.setTool('hand'));
    await sleep(100);
    const after = await page.evaluate(() => window.__snapling.app.world.game.physics.gravityScale);
    const ok = before === 1 && tapped === 1 && flipped < -1 && after === 1;
    if (!ok) failed = true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} gravity: normal ${before}, after a tap ${tapped}, flipped ${flipped.toFixed(2)}, tool put away mid-flip -> ${after}`);
    await sleep(1200);
  }
  // Overkill cooldown: a second press right after a super punch lands nothing; the cooldown shows on the
  // equipped tool's button (belt on phones, the toolbox window on desktop); once it's ready the next press lands
  {
    await page.evaluate(() => { window.__snapling.app.world.heal(); window.__snapling.app.world.game.setTool('overkill'); window.__hits = []; });
    await sleep(2200);
    const b = await body();
    const tap = async () => { if (touch) await page.touchscreen.tap(b.x, b.y); else await page.mouse.click(b.x, b.y); };
    await tap();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const cd = await page.evaluate(() => ({ c: window.__snapling.app.world.toolCooldown, ui: document.querySelector('.is-cooling')?.dataset.tool ?? document.querySelector('.is-cooling')?.className ?? null }));
    await sleep(90);
    await tap();
    await sleep(90);
    await tap();
    await page.waitForFunction(() => !window.__snapling.app.world.game.impactFrameActive, null, { timeout: 4000 }).catch(() => {});
    await sleep(250);
    const during = await page.evaluate(() => window.__hits.filter((h) => h.tool === 'overkill' && h.kind === 'punch').length);
    await page.waitForFunction(() => window.__snapling.app.world.toolCooldown === 0, null, { timeout: 4000 }).catch(() => {});
    const ready = await page.evaluate(() => ({ c: window.__snapling.app.world.toolCooldown, ui: document.querySelectorAll('.is-cooling').length }));
    await sleep(100);
    const b3 = await body();
    if (touch) await page.touchscreen.tap(b3.x, b3.y); else await page.mouse.click(b3.x, b3.y);
    await sleep(700);
    const after = await page.evaluate(() => window.__hits.filter((h) => h.tool === 'overkill' && h.kind === 'punch').length);
    const ok = cd.c > 0.5 && !!cd.ui && during === 1 && ready.c === 0 && ready.ui === 0 && after === 2;
    if (!ok) failed = true;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} overkill cooldown: right after a punch ${cd.c.toFixed(2)} (shown on ${cd.ui}), 3 quick presses -> ${during} hit, ready -> ${ready.c} (${ready.ui} shown), next press -> ${after} hits`);
  }
  // wet + zap short circuit must deal more damage than dry zapping
  const dmg = await page.evaluate(async () => {
    const w = window.__snapling.app.world, a = w.avatar, g = w.game;
    const zap = () => { const p = a.position.clone(); return a.receiveHit({ kind: 'zap', point: p, direction: p.clone().set(0, 1, 0), speed: 0, strength: 0.07, tool: 'taser' }); };
    w.heal(); await new Promise((r) => setTimeout(r, 1700));
    let dry = 0; for (let i = 0; i < 10; i++) dry += zap()?.damageDealt ?? 0;
    w.heal(); await new Promise((r) => setTimeout(r, 1700));
    const p = a.position.clone();
    for (let i = 0; i < 20; i++) a.receiveHit({ kind: 'splash', point: p, direction: p.clone().set(0, -1, 0), speed: 2, strength: 0.1, tool: 'water' });
    let wet = 0; for (let i = 0; i < 10; i++) wet += zap()?.damageDealt ?? 0;
    g.setTool('hand');
    return { dry, wet };
  });
  const sc = dmg.wet > dmg.dry * 1.5;
  if (!sc) failed = true;
  console.log(`${sc ? 'ok  ' : 'FAIL'} ${label} short circuit: dry ${dmg.dry.toFixed(3)} vs wet ${dmg.wet.toFixed(3)}`);
  await ctx.close();
}

try {
  await run('mouse', { viewport: { width: 1280, height: 800 } }, false);
  await run('touch', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, true);
} finally { await browser.close(); await server.close(); }
if (errors.length) { failed = true; console.log('ERRORS\n' + [...new Set(errors)].slice(0, 15).join('\n')); }
console.log(failed ? 'TOOLS E2E FAIL' : 'TOOLS E2E PASS');
process.exit(failed ? 1 : 0);
