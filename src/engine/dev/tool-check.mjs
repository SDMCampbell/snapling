// Playwright check for the toolbox (every tool, mouse + touch) against the real avatar.
// Usage: (vite on 5180, e.g. `node node_modules/vite/bin/vite.js --config src/engine/dev/vite.nohmr.config.mjs --port 5180`)
//        node src/engine/dev/tool-check.mjs [baseUrl]
// Screenshots: tests/out/tool-<id>-idle.png, tests/out/tool-<id>-action.png (+ -touch variants)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5180';
const only = process.argv[3] ? process.argv[3].split(',') : null;
const url = `${base}/src/engine/dev/index.html?avatar`;
mkdirSync('tests/out', { recursive: true });
const failures = [];
const expect = (cond, msg) => { if (!cond) { failures.push(msg); console.error('FAIL', msg); } else console.log('ok  ', msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: 'chrome' });

async function open(vp, touch) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, hasTouch: touch, isMobile: touch,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await sleep(2000);
  const cdp = touch ? await context.newCDPSession(page) : null;
  return { context, page, errors, cdp };
}

const H = (page, fn, arg) => page.evaluate(fn, arg);

/** Pointer driver: same calls for mouse and touch (CDP). */
function driver(page, cdp) {
  let last = [0, 0];
  if (!cdp) {
    return {
      hover: async (x, y) => { await page.mouse.move(x, y, { steps: 3 }); last = [x, y]; },
      down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); last = [x, y]; },
      move: async (x, y) => { await page.mouse.move(x, y); last = [x, y]; },
      up: async () => { await page.mouse.up(); },
      get last() { return last; },
    };
  }
  return {
    hover: async (x, y) => { last = [x, y]; },
    down: async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); last = [x, y]; },
    move: async (x, y) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] }); last = [x, y]; },
    up: async () => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); },
    get last() { return last; },
  };
}

async function tap(d, x, y) { await d.down(x, y); await sleep(40); await d.up(); }
async function swipe(d, x0, y0, x1, y1, steps = 9, gap = 16) {
  await d.down(x0, y0);
  for (let i = 1; i <= steps; i++) { await d.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps); await sleep(gap); }
  await d.up();
}

const fresh = async (page) => {
  await H(page, () => { window.__harness.healAvatar(); window.__harness.resetAvatar(); });
  await sleep(1300);
};
const avatar = (page) => H(page, () => window.__harness.avatarScreen());
const mark = (page) => H(page, () => ({ h: window.__harness.hits.length, e: window.__harness.handEvents.length }));
const since = (page, m) => H(page, (mm) => ({
  hits: window.__harness.hits.slice(mm.h).filter((x) => x.who === 'avatar'),
  events: window.__harness.handEvents.slice(mm.e),
}), m);
const kinds = (hs) => [...new Set(hs.map((h) => h.kind))].join(',');

/**
 * Per tool: an action that should produce hits of `kind` on the creature.
 * `shot` (ms after starting) is when the action screenshot is taken.
 */
const TOOLS = {
  hand: async (ctx) => {
    await ctx.click(-0.4); await sleep(450);
    await ctx.swipeThrough(); await sleep(400);
    return { kinds: ['punch', 'slap'] };
  },
  boxing: async (ctx) => {
    await ctx.click(-0.4, 115); await sleep(500);
    await ctx.click(0.4); await sleep(500);
    await ctx.swipeThrough(); await sleep(400);
    return { kinds: ['punch'], minStrength: { punch: 0.65 } };
  },
  mallet: async (ctx) => {
    await ctx.click(0, 270); await sleep(700);
    await ctx.swipeThrough(); await sleep(500);
    return { kinds: ['whack'], down: true };
  },
  bat: async (ctx) => {
    await ctx.swingThrough(70); await sleep(600);
    await ctx.click(0.4); await sleep(400);
    return { kinds: ['whack'] };
  },
  pan: async (ctx) => {
    await ctx.click(0, 175); await sleep(600);
    await ctx.swipeThrough(); await sleep(400);
    return { kinds: ['whack'] };
  },
  taser: async (ctx) => {
    const m = await mark(ctx.page);
    await ctx.hold(0.3, 1200, 600);
    const r = await since(ctx.page, m);
    const zaps = r.hits.filter((h) => h.kind === 'zap').length;
    expect(zaps >= 8, `${ctx.tag}: taser zaps ~10/s while held (${zaps} in 1.2 s)`);
    const ev = r.events.map((e) => e.type);
    expect(ev.includes('tool-start') && ev.includes('tool-stop'), `${ctx.tag}: taser tool-start/tool-stop (${ev})`);
    if (!ctx.touch) {
      // overheat: ~3 s of buzzing, then it stops by itself
      await fresh(ctx.page);
      const m2 = await mark(ctx.page);
      const t0 = Date.now();
      let stopsHeld = -1;
      await ctx.hold(0.3, 3600, -1, async (pg) => {
        await pg.screenshot({ path: `tests/out/tool-taser-overheat.png` });
        stopsHeld = (await since(pg, m2)).events.filter((e) => e.type === 'tool-stop').length;
      }, 3400);
      expect(stopsHeld >= 1, `${ctx.tag}: taser overheats by itself after ~3 s (tool-stop while still held: ${stopsHeld}, ${Date.now() - t0} ms)`);
    }
    return { kinds: ['zap'] };
  },
  water: async (ctx) => {
    await ctx.hold(0.0, 1300, 700);
    return { kinds: ['splash'] };
  },
  rag: async (ctx) => {
    await ctx.flick(); await sleep(400);
    return { kinds: ['whip'] };
  },
  feather: async (ctx) => {
    await ctx.wiggle(1300, 700);
    return { kinds: ['tickle'], noDamage: true };
  },
};

async function runTools(vp, touch) {
  const { context, page, errors, cdp } = await open(vp, touch);
  const d = driver(page, cdp);
  const ppm = await H(page, () => window.__harness.bounds().pxPerMeter);
  const half = 0.2 * ppm; // ~ half the creature's width (px)
  const suffix = touch ? '-touch' : '';
  const ids = await H(page, () => window.__harness.tools());
  expect(ids.length === 9, `9 tools (${ids})`);

  for (const id of ids) {
    if (only && !only.includes(id)) continue;
    const tag = `${id}${suffix}`;
    await H(page, (t) => window.__harness.setTool(t), id);
    expect((await H(page, () => window.__harness.tool())) === id, `${tag}: equipped`);
    await fresh(page);
    let [ax, ay] = await avatar(page);
    // idle cursor near the creature
    await d.hover(ax - half * 1.6, ay - half * 1.2);
    if (!touch) {
      for (let i = 1; i <= 4; i++) { await page.mouse.move(ax - half * 1.6 + i * 4, ay - half * 1.2 + i * 2); await sleep(16); }
      await sleep(450);
      await page.screenshot({ path: `tests/out/tool-${id}-idle.png` });
    }
    const m = await mark(page);
    let shotDone = false;
    const shot = async () => { if (!shotDone) { shotDone = true; await page.screenshot({ path: `tests/out/tool-${id}-action${suffix}.png` }); } };
    const ctx = {
      page, tag, touch,
      /** Click / tap at (fx * half) from the creature centre; screenshot after `shotMs`. */
      click: async (fx, shotMs = 90) => {
        [ax, ay] = await avatar(page);
        await d.hover(ax + fx * half, ay);
        await sleep(120);
        await tap(d, ax + fx * half, ay);
        if (shotMs >= 0) { await sleep(shotMs); await shot(); }
      },
      swipeThrough: async () => {
        [ax, ay] = await avatar(page);
        const cv = await H(page, () => { const r = document.querySelector('canvas.snapling-canvas').getBoundingClientRect(); return [r.left, r.right]; });
        const x0 = Math.max(cv[0] + 6, ax - 150), x1 = Math.min(cv[1] - 6, ax + 150);
        await swipe(d, x0, ay - half * 0.2, x1, ay - half * 0.2);
      },
      /** A bat swing: start beside it, sweep across and through. */
      swingThrough: async (shotMs) => {
        [ax, ay] = await avatar(page);
        const x0 = ax - half * 3.2, y0 = ay + half * 0.6;
        await d.down(x0, y0);
        await sleep(200);
        const steps = 10;
        for (let i = 1; i <= steps; i++) {
          await d.move(x0 + (half * 6.4) * i / steps, y0 - half * 0.2 * Math.sin(i / steps * Math.PI));
          await sleep(16);
          if (i === 7 && shotMs >= 0) await shot();
        }
        await sleep(120);
        await d.up();
      },
      /** Press at (fx * half) from the centre, hold `ms` (tracking the creature), screenshot at `shotMs`. */
      hold: async (fx, ms, shotMs, onShot, onShotAt) => {
        [ax, ay] = await avatar(page);
        const offX = id === 'water' ? -half * 0.2 : fx * half;
        await d.hover(ax + offX, ay);
        await sleep(100);
        await d.down(ax + offX, ay);
        const t0 = Date.now();
        let shotTaken = false;
        while (Date.now() - t0 < ms) {
          await sleep(50);
          const p = await avatar(page);
          await d.move(p[0] + offX, p[1]);
          if (!shotTaken && shotMs >= 0 && Date.now() - t0 >= shotMs) { shotTaken = true; await shot(); }
          if (onShot && onShotAt && !shotTaken && Date.now() - t0 >= onShotAt) { shotTaken = true; await onShot(page); }
        }
        await d.up();
        await sleep(200);
      },
      /** Towel snap: flick back and forth across the creature. */
      flick: async () => {
        [ax, ay] = await avatar(page);
        const y = ay - half * 1.4;
        await d.down(ax - half * 2.5, y);
        await sleep(60);
        const seq = [[ax + half * 1.5, y - half * 0.6], [ax - half * 1.2, y + half * 0.4], [ax + half * 2.2, y - half * 0.4],
          [ax - half * 1.8, y + half * 0.3], [ax + half * 2, y]];
        let k = 0;
        for (const [tx, ty] of seq) {
          const [sx, sy] = d.last;
          for (let i = 1; i <= 5; i++) { await d.move(sx + (tx - sx) * i / 5, sy + (ty - sy) * i / 5); await sleep(16); }
          if (++k === 3) await shot();
        }
        await sleep(150);
        await d.up();
      },
      wiggle: async (ms, shotMs) => {
        [ax, ay] = await avatar(page);
        await d.down(ax, ay - half * 0.2);
        const t0 = Date.now();
        let i = 0;
        while (Date.now() - t0 < ms) {
          const p = await avatar(page);
          await d.move(p[0] + Math.sin(i * 1.3) * half * 0.35, p[1] - half * 0.2 + Math.cos(i * 1.7) * half * 0.2);
          i++;
          await sleep(30);
          if (!shotDone && Date.now() - t0 >= shotMs) await shot();
        }
        await d.up();
        await sleep(200);
      },
    };
    let spec;
    try {
      spec = await TOOLS[id](ctx);
    } catch (err) {
      expect(false, `${tag}: action threw ${err.message}`);
      continue;
    }
    await shot();
    const r = await since(page, m);
    // (smashes are the creature hitting the room; they carry the launching tool only for a short window)
    const allTool = r.hits.filter((h) => h.kind !== 'smash').every((h) => h.tool === id);
    for (const k of spec.kinds) {
      const hs = r.hits.filter((h) => h.kind === k);
      const max = hs.reduce((a, h) => Math.max(a, h.strength), 0);
      expect(hs.length > 0, `${tag}: ${k} hits on the creature (${hs.length}, max strength ${max.toFixed(2)}; all kinds: ${kinds(r.hits)})`);
      if (spec.minStrength?.[k]) expect(max >= spec.minStrength[k], `${tag}: ${k} strength >= ${spec.minStrength[k]} (${max.toFixed(2)})`);
    }
    expect(allTool, `${tag}: every tool HitInfo carries tool='${id}' (${[...new Set(r.hits.filter((h) => h.kind !== 'smash').map((h) => h.tool))]})`);
    const evTools = [...new Set(r.events.map((e) => e.tool))];
    expect(evTools.every((t) => t === id), `${tag}: hand events carry the tool (${evTools}; ${[...new Set(r.events.map((e) => e.type))]})`);
    if (spec.down) {
      const slam = r.hits.find((h) => h.kind === 'whack' && h.strength >= 0.75);
      expect(slam && slam.dy < 0, `${tag}: mallet slam comes down (dy=${slam?.dy?.toFixed(2)})`);
    }
  }
  expect(errors.length === 0, `no console errors (${touch ? 'touch' : 'mouse'}) ${errors.slice(0, 3).join(' | ')}`);
  return { context, page };
}

// --- mouse, desktop --------------------------------------------------------------------
console.log('\n=== tools: mouse 1280x800');
{
  const { context, page } = await runTools({ width: 1280, height: 800, dpr: 1 }, false);
  if (!only) {
    // number keys + persistence
    await page.mouse.move(400, 300);
    await page.keyboard.press('3');
    await sleep(100);
    expect((await H(page, () => window.__harness.tool())) === 'mallet', 'key 3 equips the mallet');
    const eq = await H(page, () => window.__harness.handEvents.filter((e) => e.type === 'equip').pop());
    expect(eq?.tool === 'mallet', `'equip' event (${eq?.tool})`);
    await page.reload();
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    expect((await H(page, () => window.__harness.tool())) === 'mallet', 'tool persisted across reload');
    await page.keyboard.press('1');
    const cov = await H(page, () => window.__harness.iconCoverage());
    expect(cov.every(([, c]) => c > 0.08), `drawToolIcon paints every icon (${cov.map(([i, c]) => `${i}:${c}`).join(' ')})`);
  }
  await context.close();
}

// --- touch, phone ------------------------------------------------------------------------
console.log('\n=== tools: touch 390x844');
{
  const { context } = await runTools({ width: 390, height: 844, dpr: 2 }, true);
  await context.close();
}

await browser.close();
console.log(failures.length ? `\n${failures.length} FAILURE(S)` : '\nALL OK');
process.exit(failures.length ? 1 : 0);
