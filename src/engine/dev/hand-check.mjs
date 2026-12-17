// Playwright check for the hand (mouse + touch) with the real avatar in the room.
// Usage: (vite running on 5180) node src/engine/dev/hand-check.mjs [baseUrl]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5180';
const url = `${base}/src/engine/dev/index.html?avatar`;
mkdirSync('tests/out', { recursive: true });
const failures = [];
const expect = (cond, msg) => { if (!cond) { failures.push(msg); console.error('FAIL', msg); } else console.log('ok  ', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ channel: 'chrome' });

async function open(contextOpts) {
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  return { context, page, errors };
}
const H = (page, fn, arg) => page.evaluate(fn, arg);
const counts = (page) => H(page, () => ({
  hits: window.__harness.hits.map((h) => `${h.who}:${h.kind}`),
  events: window.__harness.handEvents.map((e) => e.type),
}));

// ------------------------------------------------------------------ mouse
{
  const { context, page, errors } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const [ax, ay] = await H(page, () => window.__harness.avatarScreen());

  // hover near the creature
  await page.mouse.move(ax + 90, ay + 120);
  for (let i = 1; i <= 8; i++) { await page.mouse.move(ax + 90 - i * 8, ay + 120 - i * 6); await sleep(16); }
  await sleep(500);
  const vis = await H(page, () => window.__harness.game.hand.model.root.visible);
  expect(vis, 'hand visible on mouse hover');
  await page.screenshot({ path: 'tests/out/hand-hover.png' });

  // hover over the creature -> anticipation
  await page.mouse.move(ax, ay);
  await sleep(400);
  await page.screenshot({ path: 'tests/out/hand-anticipate.png' });

  // single punch
  await page.mouse.down();
  await sleep(40);
  await page.mouse.up();
  await sleep(45);
  await page.screenshot({ path: 'tests/out/hand-punch.png' });
  await sleep(400);
  let c = await counts(page);
  expect(c.hits.includes('avatar:punch'), `click punches the creature (${c.hits})`);
  expect(c.events.includes('punch'), 'punch hand event');

  // flurry
  for (let i = 0; i < 5; i++) {
    const [x, y] = await H(page, () => window.__harness.avatarScreen());
    await page.mouse.move(x, y);
    await page.mouse.down(); await sleep(30); await page.mouse.up();
    await sleep(70);
  }
  await sleep(600);
  c = await counts(page);
  const punches = c.hits.filter((h) => h === 'avatar:punch').length;
  expect(punches >= 4, `rapid punches land (${punches})`);
  console.log('state after punches', JSON.stringify(await H(page, () => window.__harness.avatarState())));

  // whiff on empty space (high on the wall)
  await page.mouse.move(195, 120);
  await page.mouse.down(); await sleep(30); await page.mouse.up();
  await sleep(300);
  c = await counts(page);
  expect(c.events.includes('whiff'), 'click on empty space whiffs');

  // swipe slap across the creature
  await H(page, () => window.__harness.resetAvatar());
  await sleep(1500);
  {
    const [x, y] = await H(page, () => window.__harness.avatarScreen());
    // start above the creature (on the wall) so the press doesn't land on a box
    await page.mouse.move(x - 60, y - 190);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x - 60 + i * 10, y - 190 + i * 28);
      await sleep(16);
      if (i === 7) await page.screenshot({ path: 'tests/out/hand-slap.png' });
    }
    await page.mouse.up();
  }
  await sleep(400);
  c = await counts(page);
  expect(c.hits.includes('avatar:slap'), `swipe slaps (${c.hits.slice(-3)})`);
  expect(c.events.includes('swing'), 'fast swipe emits swing');

  // grab, lift, throw
  await H(page, () => window.__harness.resetAvatar());
  await sleep(1500);
  {
    const before = await H(page, () => window.__harness.avatarPosition());
    const [x, y] = await H(page, () => window.__harness.avatarScreen());
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++) { await page.mouse.move(x + i * 3, y - i * 12); await sleep(16); }
    await sleep(250);
    await page.screenshot({ path: 'tests/out/hand-grab.png' });
    const lifted = await H(page, () => window.__harness.avatarPosition());
    expect(lifted[1] - before[1] > 0.3, `grab lifts the creature (dy=${(lifted[1] - before[1]).toFixed(2)})`);
    for (let i = 1; i <= 5; i++) { await page.mouse.move(x + 42 + i * 45, y - 168 + i * 10); await sleep(16); }
    await page.mouse.up();
    await sleep(120);
    await page.screenshot({ path: 'tests/out/hand-throw.png' });
    await sleep(1200);
    c = await counts(page);
    expect(c.events.includes("grab") && c.events.includes("throw"), `grab + throw events (${JSON.stringify(await H(page, () => window.__harness.handEvents.slice(-4)))})`);
  }

  // right-drag orbits
  {
    const cam0 = await H(page, () => window.__harness.game.camera.position.toArray());
    await page.mouse.move(200, 300);
    await page.mouse.down({ button: 'right' });
    for (let i = 1; i <= 12; i++) { await page.mouse.move(200 - i * 12, 300); await sleep(16); }
    await page.mouse.up({ button: 'right' });
    await sleep(700);
    const cam1 = await H(page, () => window.__harness.game.camera.position.toArray());
    const d = Math.hypot(cam1[0] - cam0[0], cam1[2] - cam0[2]);
    expect(d > 0.3, `right-drag orbits (${d.toFixed(2)} m)`);
    await page.screenshot({ path: 'tests/out/hand-orbit.png' });
  }

  // desktop look
  await page.setViewportSize({ width: 1100, height: 720 });
  await sleep(600);
  {
    const [x, y] = await H(page, () => window.__harness.avatarScreen());
    await page.mouse.move(x + 60, y + 30);
    await sleep(500);
    await page.screenshot({ path: 'tests/out/hand-desktop.png' });
  }
  expect(errors.length === 0, `no console errors (mouse) ${errors.slice(0, 3)}`);
  await context.close();
}

// ------------------------------------------------------------------ touch
{
  const { context, page, errors } = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const cdp = await context.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });

  // tap the creature -> punch
  let [x, y] = await H(page, () => window.__harness.avatarScreen());
  await touch('touchStart', [{ x, y, id: 1 }]);
  await sleep(50);
  await page.screenshot({ path: 'tests/out/hand-touch-down.png' });
  await touch('touchEnd', []);
  await sleep(60);
  await page.screenshot({ path: 'tests/out/hand-touch-punch.png' });
  await sleep(400);
  let c = await counts(page);
  expect(c.hits.includes('avatar:punch'), 'touch tap punches');

  // swipe across -> slap
  await H(page, () => window.__harness.resetAvatar());
  await sleep(1500);
  [x, y] = await H(page, () => window.__harness.avatarScreen());
  await touch('touchStart', [{ x: x - 60, y: y - 190, id: 1 }]);
  for (let i = 1; i <= 12; i++) { await touch('touchMove', [{ x: x - 60 + i * 10, y: y - 190 + i * 28, id: 1 }]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(300);
  c = await counts(page);
  expect(c.hits.includes('avatar:slap'), 'touch swipe slaps');

  // press-drag grabs
  await H(page, () => window.__harness.resetAvatar());
  await sleep(1500);
  [x, y] = await H(page, () => window.__harness.avatarScreen());
  const before = await H(page, () => window.__harness.avatarPosition());
  await touch('touchStart', [{ x, y, id: 1 }]);
  for (let i = 1; i <= 12; i++) { await touch('touchMove', [{ x, y: y - i * 12, id: 1 }]); await sleep(16); }
  await sleep(250);
  const lifted = await H(page, () => window.__harness.avatarPosition());
  expect(lifted[1] - before[1] > 0.3, 'touch drag grabs');
  await touch('touchEnd', []);
  await sleep(1200);

  // two-finger orbit + pinch
  const cam0 = await H(page, () => window.__harness.game.camera.position.toArray());
  await touch('touchStart', [{ x: 150, y: 400, id: 1 }, { x: 240, y: 400, id: 2 }]);
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [{ x: 150 - i * 10 - i * 3, y: 400, id: 1 }, { x: 240 - i * 10 + i * 3, y: 400, id: 2 }]);
    await sleep(16);
  }
  await touch('touchEnd', []);
  await sleep(700);
  const cam1 = await H(page, () => window.__harness.game.camera.position.toArray());
  const moved = Math.hypot(cam1[0] - cam0[0], cam1[1] - cam0[1], cam1[2] - cam0[2]);
  expect(moved > 0.3, `two-finger orbit/pinch moves the camera (${moved.toFixed(2)})`);
  c = await counts(page);
  const slapsBefore = c.hits.filter((h) => h.endsWith('slap')).length;
  expect(errors.length === 0, `no console errors (touch) ${errors.slice(0, 3)}`);
  console.log('touch hits', c.hits.join(','), 'slaps', slapsBefore);
  await context.close();
}

await browser.close();
console.log(failures.length ? `\n${failures.length} FAILURES` : '\nALL OK');
process.exitCode = failures.length ? 1 : 0;
