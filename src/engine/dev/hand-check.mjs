// Playwright check for the 2D engine + room + hand (mouse + touch) with the real avatar.
// Usage: (vite on 5180, e.g. `node node_modules/vite/bin/vite.js --config src/engine/dev/vite.nohmr.config.mjs --port 5180`)
//        node src/engine/dev/hand-check.mjs [baseUrl]
// Screenshots: tests/out/2d-engine-*.png
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5180';
const url = `${base}/src/engine/dev/index.html?avatar`;
mkdirSync('tests/out', { recursive: true });
const failures = [];
const expect = (cond, msg) => { if (!cond) { failures.push(msg); console.error('FAIL', msg); } else console.log('ok  ', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: 'chrome' });

const VIEWPORTS = [
  { name: 'portrait', width: 390, height: 844, dpr: 2 },
  { name: 'landscape', width: 844, height: 390, dpr: 2 },
  { name: 'desktop', width: 1280, height: 800, dpr: 1 },
];

async function open(vp, touch) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr,
    hasTouch: touch, isMobile: touch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await sleep(2200);
  return { context, page, errors };
}
const H = (page, fn, arg) => page.evaluate(fn, arg);
const hitsOf = (page) => H(page, () => window.__harness.hits.slice());
const events = (page) => H(page, () => window.__harness.handEvents.map((e) => e.type));
const avatarScreen = (page) => H(page, () => window.__harness.avatarScreen());
const resetAvatar = async (page) => { await H(page, () => window.__harness.resetAvatar()); await sleep(1300); };
for (const vp of VIEWPORTS) {
  const tag = `2d-engine-${vp.name}`;
  console.log(`\n=== ${vp.name} ${vp.width}x${vp.height} (mouse)`);
  const { context, page, errors } = await open(vp, false);
  const b = await H(page, () => window.__harness.bounds());
  expect(b.left < 0 && b.right > 0 && b.floor === 0 && b.ceiling > 1.5, `room bounds fitted ${JSON.stringify({ l: +b.left.toFixed(2), r: +b.right.toFixed(2), c: +b.ceiling.toFixed(2), ppm: +b.pxPerMeter.toFixed(0) })}`);

  // hover: the glove appears at the cursor
  let [ax, ay] = await avatarScreen(page);
  await page.mouse.move(ax + 120, ay - 140);
  for (let i = 1; i <= 6; i++) { await page.mouse.move(ax + 120 - i * 10, ay - 140 + i * 6); await sleep(16); }
  await sleep(350);
  expect(await H(page, () => window.__harness.handVisible()), 'glove visible on hover');
  await H(page, () => window.__harness.burstAll());
  await sleep(110);
  await page.screenshot({ path: `tests/out/${tag}-hover.png` });

  // anticipation over the creature, then a punch
  await resetAvatar(page);
  [ax, ay] = await avatarScreen(page);
  const half = await H(page, () => 0.2 * window.__harness.bounds().pxPerMeter);
  await page.mouse.move(ax - half * 0.6, ay);
  await sleep(300);
  let n0 = (await hitsOf(page)).length;
  await page.mouse.down(); await sleep(30); await page.mouse.up();
  await sleep(105);
  await page.screenshot({ path: `tests/out/${tag}-punch.png` });
  await sleep(400);
  let hs = (await hitsOf(page)).slice(n0);
  const p1 = hs.find((h) => h.who === 'avatar' && h.kind === 'punch');
  expect(!!p1, `click punches the creature (${hs.map((h) => h.kind)})`);
  expect(p1 && p1.dx > 0 && p1.dy > 0, `left-half punch knocks right + up (dx=${p1?.dx?.toFixed(2)}, dy=${p1?.dy?.toFixed(2)})`);
  expect((await events(page)).includes('punch'), 'punch hand event');

  // right half -> knocked left
  await resetAvatar(page);
  [ax, ay] = await avatarScreen(page);
  await page.mouse.move(ax + half * 0.6, ay);
  await sleep(250);
  n0 = (await hitsOf(page)).length;
  await page.mouse.down(); await sleep(30); await page.mouse.up();
  await sleep(450);
  hs = (await hitsOf(page)).slice(n0);
  const p2 = hs.find((h) => h.who === 'avatar' && h.kind === 'punch');
  expect(p2 && p2.dx < 0, `right-half punch knocks left (dx=${p2?.dx?.toFixed(2)})`);

  // flurry
  await resetAvatar(page);
  n0 = (await hitsOf(page)).length;
  for (let i = 0; i < 5; i++) {
    const [x, y] = await avatarScreen(page);
    await page.mouse.move(x, y);
    await page.mouse.down(); await sleep(30); await page.mouse.up();
    await sleep(80);
  }
  await sleep(600);
  const punches = (await hitsOf(page)).slice(n0).filter((h) => h.who === 'avatar' && h.kind === 'punch').length;
  expect(punches >= 4, `rapid punches land (${punches}/5) ${(await events(page)).slice(-6)}`);

  // whiff on the empty wall near the ceiling
  {
    const [wx, wy] = await H(page, () => { const b = window.__harness.bounds(); return window.__harness.worldToScreen(0, b.ceiling - 0.3); });
    await page.mouse.move(wx, wy);
    await page.mouse.down(); await sleep(30); await page.mouse.up();
    await sleep(300);
    expect((await events(page)).includes('whiff'), 'click on empty wall whiffs');
  }

  // swipe through the creature, starting on the empty wall above it
  await resetAvatar(page);
  [ax, ay] = await avatarScreen(page);
  n0 = (await hitsOf(page)).length;
  {
    const sx = ax - half * 3, sy = ay - half * 3.2;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++) {
      await page.mouse.move(sx + i * half * 0.42, sy + i * half * 0.3);
      await sleep(16);
      if (i === 9) await page.screenshot({ path: `tests/out/${tag}-slap.png` });
    }
    await page.mouse.up();
  }
  await sleep(400);
  hs = (await hitsOf(page)).slice(n0);
  expect(hs.some((h) => h.who === 'avatar' && h.kind === 'slap'), `swipe slaps (${hs.map((h) => `${h.who}:${h.kind}`)})`);
  expect((await events(page)).includes('swing'), 'fast swipe emits swing');

  // grab, lift, throw
  await resetAvatar(page);
  {
    const before = await H(page, () => window.__harness.avatarPosition());
    [ax, ay] = await avatarScreen(page);
    const evN = (await events(page)).length;
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    const lift = Math.min(vp.height * 0.3, 160);
    for (let i = 1; i <= 12; i++) { await page.mouse.move(ax + i * 2, ay - (i * lift) / 12); await sleep(16); }
    await sleep(300);
    await page.screenshot({ path: `tests/out/${tag}-grab.png` });
    const lifted = await H(page, () => window.__harness.avatarPosition());
    expect(lifted[1] - before[1] > 0.25, `grab lifts the creature (dy=${(lifted[1] - before[1]).toFixed(2)})`);
    for (let i = 1; i <= 5; i++) { await page.mouse.move(ax + 24 + i * 0.16 * b.pxPerMeter, ay - lift + i * 4); await sleep(16); }
    await page.mouse.up();
    await sleep(110);
    await page.screenshot({ path: `tests/out/${tag}-throw.png` });
    await sleep(1200);
    const ev = (await events(page)).slice(evN);
    expect(ev.includes('grab') && ev.includes('throw'), `grab + throw events (${ev})`);
  }

  // right-drag does nothing to the camera (2D: no orbit)
  {
    const cam0 = await H(page, () => window.__harness.game.camera.position.toArray());
    await page.mouse.move(vp.width / 2, vp.height / 3);
    await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 8; i++) { await page.mouse.move(vp.width / 2 - i * 15, vp.height / 3); await sleep(16); }
    await page.mouse.up({ button: 'right' });
    await sleep(500);
    const cam1 = await H(page, () => window.__harness.game.camera.position.toArray());
    expect(Math.hypot(cam1[0] - cam0[0], cam1[1] - cam0[1]) < 0.02, 'camera stays fixed (no orbit)');
  }

  // physics stays in the plane and inside the room
  {
    await H(page, () => window.__harness.stress(22));
    await sleep(1500);
    const e = await H(page, () => window.__harness.escape());
    expect(e.out < 0.05 && e.mz < 1e-3, `boxes stay inside + on z=0 (out=${e.out.toFixed(3)}, |z|=${e.mz.toExponential(1)})`);
    const ap = await H(page, () => { const h = window.__harness, b = h.bounds(), p = h.avatarPosition(); return { x: p[0], y: p[1], ok: p[0] > b.left && p[0] < b.right && p[1] > -0.05 && p[1] < b.ceiling }; });
    expect(ap.ok, `creature inside the room (${ap.x.toFixed(2)}, ${ap.y.toFixed(2)})`);
  }

  expect(errors.length === 0, `no console errors (${vp.name} mouse) ${errors.slice(0, 3)}`);
  await context.close();
}

// ------------------------------------------------------------------ touch
for (const vp of VIEWPORTS.slice(0, 2)) {
  const tag = `2d-engine-${vp.name}-touch`;
  console.log(`\n=== ${vp.name} ${vp.width}x${vp.height} (touch)`);
  const { context, page, errors } = await open(vp, true);
  const cdp = await context.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const half = await H(page, () => 0.2 * window.__harness.bounds().pxPerMeter);

  let [x, y] = await avatarScreen(page);
  let n0 = (await hitsOf(page)).length;
  await touch('touchStart', [{ x: x - half * 0.5, y, id: 1 }]);
  await sleep(60);
  await page.screenshot({ path: `tests/out/${tag}-down.png` });
  await touch('touchEnd', []);
  await sleep(70);
  await page.screenshot({ path: `tests/out/${tag}-punch.png` });
  await sleep(400);
  let hs = (await hitsOf(page)).slice(n0);
  expect(hs.some((h) => h.who === 'avatar' && h.kind === 'punch'), 'touch tap punches');

  await resetAvatar(page);
  [x, y] = await avatarScreen(page);
  n0 = (await hitsOf(page)).length;
  {
    const sx = x - half * 3, sy = y - half * 3.2;
    await touch('touchStart', [{ x: sx, y: sy, id: 1 }]);
    for (let i = 1; i <= 14; i++) { await touch('touchMove', [{ x: sx + i * half * 0.42, y: sy + i * half * 0.3, id: 1 }]); await sleep(16); }
    await touch('touchEnd', []);
  }
  await sleep(300);
  hs = (await hitsOf(page)).slice(n0);
  expect(hs.some((h) => h.who === 'avatar' && h.kind === 'slap'), `touch swipe slaps (${hs.map((h) => `${h.who}:${h.kind}`)} | ${(await events(page)).slice(-3)})`);

  await resetAvatar(page);
  [x, y] = await avatarScreen(page);
  const before = await H(page, () => window.__harness.avatarPosition());
  await touch('touchStart', [{ x, y, id: 1 }]);
  for (let i = 1; i <= 12; i++) { await touch('touchMove', [{ x, y: y - i * 11, id: 1 }]); await sleep(16); }
  await sleep(250);
  await page.screenshot({ path: `tests/out/${tag}-grab.png` });
  const lifted = await H(page, () => window.__harness.avatarPosition());
  expect(lifted[1] - before[1] > 0.25, `touch drag grabs (dy=${(lifted[1] - before[1]).toFixed(2)})`);
  await touch('touchEnd', []);
  await sleep(800);

  // two fingers: ignored (no camera change, no errors)
  const cam0 = await H(page, () => window.__harness.game.camera.position.toArray());
  await touch('touchStart', [{ x: 120, y: 200, id: 1 }, { x: 220, y: 200, id: 2 }]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: 120 - i * 8, y: 200, id: 1 }, { x: 220 + i * 8, y: 200, id: 2 }]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(400);
  const cam1 = await H(page, () => window.__harness.game.camera.position.toArray());
  expect(Math.hypot(cam1[0] - cam0[0], cam1[1] - cam0[1]) < 0.02, 'two-finger pinch/drag leaves the camera alone');

  // rotate: the room re-fits and everything is put back inside
  if (vp.name === 'portrait') {
    const v0 = await H(page, () => window.__harness.bounds());
    await page.setViewportSize({ width: 844, height: 390 });
    await sleep(900);
    const v1 = await H(page, () => window.__harness.bounds());
    expect(v1.version > v0.version && v1.width > v0.width, `rotation re-fits the room (${v0.width.toFixed(2)} -> ${v1.width.toFixed(2)} m wide)`);
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(1200);
    const e = await H(page, () => window.__harness.escape());
    const ap = await H(page, () => { const h = window.__harness, b = h.bounds(), p = h.avatarPosition(); return p[0] > b.left && p[0] < b.right; });
    expect(e.out < 0.05 && ap, `after rotating back everything is inside (out=${e.out.toFixed(3)})`);
    await page.screenshot({ path: `tests/out/${tag}-rotated.png` });
  }

  expect(errors.length === 0, `no console errors (${vp.name} touch) ${errors.slice(0, 3)}`);
  await context.close();
}

// ------------------------------------------------------------------ tool swipes (bat / rag)
// A normal swipe through the body must land a bat 'whack' / rag 'whip' (>= 5/6), whether the
// swipe starts on the creature or beside it.
const SWIPE_TOOLS = [['bat', 'whack'], ['rag', 'whip']];
for (const [vp, touchMode] of [[VIEWPORTS[0], false], [VIEWPORTS[0], true], [VIEWPORTS[2], false]]) {
  const label = `${vp.name} ${touchMode ? 'touch' : 'mouse'}`;
  console.log(`\n=== tool swipes: ${label}`);
  const { context, page, errors } = await open(vp, touchMode);
  const cdp = touchMode ? await context.newCDPSession(page) : null;
  const down = async (x, y) => (cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }) : (page.mouse.move(x, y).then(() => page.mouse.down())));
  const move = async (x, y) => (cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] }) : page.mouse.move(x, y));
  const up = async () => (cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }) : page.mouse.up());
  const half = await H(page, () => 0.2 * window.__harness.bounds().pxPerMeter);
  const cv = await H(page, () => { const r = document.querySelector('canvas.snapling-canvas').getBoundingClientRect(); return [r.left + 4, r.right - 4]; });
  for (const [tool, kind] of SWIPE_TOOLS) {
    await H(page, (t) => window.__harness.setTool(t), tool);
    let landed = 0;
    const log = [];
    for (let i = 0; i < 6; i++) {
      await H(page, () => window.__harness.healAvatar());
      await resetAvatar(page);
      const [x, y] = await avatarScreen(page);
      const dir = i % 2 ? -1 : 1;
      const onBody = i < 3;
      const span = Math.min(half * 5, (cv[1] - cv[0]) * 0.8);
      const x0 = Math.min(cv[1], Math.max(cv[0], onBody ? x - dir * half * 0.3 : x - dir * span * 0.5));
      const x1 = Math.min(cv[1], Math.max(cv[0], x0 + dir * span));
      const y0 = y - half * (onBody ? 0.1 : 0.4);
      if (!touchMode) { await page.mouse.move(x0, y0, { steps: 2 }); await sleep(250); }
      const n0 = (await hitsOf(page)).length;
      await down(x0, y0);
      await sleep(40);
      for (let k = 1; k <= 10; k++) { await move(x0 + (x1 - x0) * k / 10, y0 + half * 0.2 * Math.sin(k / 10 * Math.PI)); await sleep(16); }
      await sleep(60);
      await up();
      await sleep(350);
      const hs = (await hitsOf(page)).slice(n0).filter((h) => h.who === 'avatar' && h.kind === kind && h.tool === tool);
      if (hs.length) landed++;
      log.push(hs.length ? hs.reduce((m, h) => Math.max(m, h.strength), 0).toFixed(2) : '-');
    }
    expect(landed >= 5, `${label}: ${tool} swipes through the body land '${kind}' ${landed}/6 (strengths ${log.join(' ')})`);
  }
  // a still long-press on the creature still grabs it with the bat
  await H(page, () => window.__harness.setTool('bat'));
  await resetAvatar(page);
  const [gx, gy] = await avatarScreen(page);
  const before = await H(page, () => window.__harness.avatarPosition());
  const e0 = await H(page, () => window.__harness.handEvents.length);
  await down(gx, gy);
  await sleep(380);
  for (let i = 1; i <= 10; i++) { await move(gx, gy - i * 10); await sleep(16); }
  await sleep(200);
  const lifted = await H(page, () => window.__harness.avatarPosition());
  const grabbed = await H(page, (n) => window.__harness.handEvents.slice(n).some((e) => e.type === 'grab'), e0);
  await up();
  expect(grabbed && lifted[1] - before[1] > 0.08, `${label}: bat long-press still grabs (grab=${grabbed}, dy=${(lifted[1] - before[1]).toFixed(2)})`);
  await H(page, () => window.__harness.setTool('hand'));
  expect(errors.length === 0, `no console errors (tool swipes ${label}) ${errors.slice(0, 3)}`);
  await context.close();
}

await browser.close();
console.log(failures.length ? `\n${failures.length} FAILURES` : '\nALL OK');
process.exitCode = failures.length ? 1 : 0;
