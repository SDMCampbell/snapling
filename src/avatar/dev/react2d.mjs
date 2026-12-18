// Playwright check for the toolbox reactions (receiveHit per kind/tool), then a mixed-tool torture.
// Usage: node src/avatar/dev/react2d.mjs [model] [tortureSeconds] [WxH] [extra query]
// Screenshots (mid-effect): tests/out/react-<kind>-<tool>-<model>.png
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const model = process.argv[2] ?? 'bean';
const tortureS = +(process.argv[3] ?? 30);
const [VW, VH] = (process.argv[4] ?? '390x844').split('x').map(Number);
const extra = process.argv[5] ?? '';
const BASE = process.env.BASE ?? 'http://127.0.0.1:5182';
const OUT = 'tests/out';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(`${BASE}/src/avatar/dev/index.html?model=${model}${extra}`);
await page.waitForFunction(() => !!window.__avatarHarness, null, { timeout: 30000 });
const H = (fn, arg) => page.evaluate(fn, arg);
const state = () => H(() => window.__avatarHarness.state(0));
const tool = (kind, t, s, side = 0, lift = 0.2, dy = 0) => H(([k, t, s, sd, l, dy]) => window.__avatarHarness.tool(0, k, t, s, sd, l, dy), [kind, t, s, side, lift, dy]);
const hold = (kind, t, ms, s = 0.5, rate = 10, side = 0) => H(([k, t, ms, s, r, sd]) => window.__avatarHarness.hold(0, k, t, ms, s, r, sd), [kind, t, ms, s, rate, side]);
const heal = async () => { await H(() => window.__avatarHarness.heal(0)); await page.waitForTimeout(900); };
const shot = (name) => page.screenshot({ path: `${OUT}/react-${name}-${model}.png` });
const st2 = (s) => `mood ${s.mood} dmg ${s.damage.toFixed(3)} wet ${s.status.wet.toFixed(2)} chg ${s.status.charged.toFixed(2)} flat ${s.status.flattened.toFixed(2)} scorch ${s.status.scorched.toFixed(2)} fl ${s.flatX.toFixed(2)}x${s.flatY.toFixed(2)} H ${(s.maxY - s.minY).toFixed(2)} W ${(s.maxX - s.minX).toFixed(2)} fin ${s.finite} inB ${s.inBounds} pops ${s.pops} unf ${s.unfolds} lost ${s.pixelsRemoved} debris ${s.debris} hits ${s.stats.hits} smash ${s.stats.smashes} shorts ${s.stats.shorts} HR ${s.stats.homeRuns}`;
let bad = 0;
const check = (s, where) => { if (!s.finite || !s.inBounds || s.debris > 60 || s.maxZ > 1e-3) { bad++; console.log('  !! BAD at', where, st2(s), JSON.stringify([s.minX, s.maxX, s.minY, s.maxY].map((v) => +v.toFixed(3))), 'speed', s.speed.toFixed(1)); } };
console.log('engine', await H(() => window.__avatarHarness.engine));
await page.waitForTimeout(2000);
console.log('idle     ', st2(await state()));

// --- boxing vs hand knockback ---
for (const t of ['hand', 'boxing']) {
  await heal();
  await H(() => window.__avatarHarness.placeAt(0, 0.5));
  await page.waitForTimeout(600);
  const x0 = (await state()).pos[0];
  await tool('punch', t, 0.9, 1, 0.2);
  await page.waitForTimeout(140);
  if (t === 'boxing') await shot('punch-boxing');
  await page.waitForTimeout(500);
  const s = await state();
  console.log(`punch ${t.padEnd(6)} dx ${(s.pos[0] - x0).toFixed(2)}  `, st2(s));
}

// --- mallet: pancake, spring back ---
await heal();
const h0 = await state();
console.log('rest H', (h0.maxY - h0.minY).toFixed(2), 'W', (h0.maxX - h0.minX).toFixed(2));
await tool('whack', 'mallet', 1);
await page.waitForTimeout(250);
await shot('whack-mallet');
console.log('mallet +0.25s', st2(await state()));
await page.waitForTimeout(1000);
console.log('mallet +1.25s', st2(await state()));
await page.waitForTimeout(700);
await shot('whack-mallet-boing');
await page.waitForTimeout(1300);
console.log('mallet +3.25s', st2(await state()));
await page.waitForTimeout(1000);
console.log('mallet +4.25s', st2(await state()));
// mallet hits to KO
await heal();
let n = 0;
while ((await state()).damage < 1 && n < 40) { await tool('whack', 'mallet', 1); n++; await page.waitForTimeout(350); check(await state(), 'mallet'); }
console.log(`mallet KO after ${n} hits`, st2(await state()));
await shot('whack-mallet-ko');

// --- bat: launch + spin, home run ---
await heal();
await H(() => window.__avatarHarness.placeAt(0, 0.6));
await page.waitForTimeout(600);
await tool('whack', 'bat', 1, 1, 0.45);
await page.waitForTimeout(110);
await shot('whack-bat');
await page.waitForTimeout(1600);
console.log('bat      ', st2(await state()));
console.log('  hits', JSON.stringify((await H(() => window.__avatarHarness.hits())).slice(-4)));

// --- pan: bonk ---
await heal();
await tool('whack', 'pan', 0.9, 1, 0.3, 0.1);
await page.waitForTimeout(600);
await shot('whack-pan');
console.log('pan      ', st2(await state()));

// --- taser dry ---
await heal();
const zp = hold('zap', 'taser', 2600, 0.6);
await page.waitForTimeout(700);
await shot('zap-a');
await page.waitForTimeout(90);
await shot('zap-b');
await page.waitForTimeout(1500);
await shot('zap-scorch');
await zp;
console.log('zap 2.6s ', st2(await state()));
await page.waitForTimeout(150);
await shot('zap-after');

// --- water ---
await heal();
await hold('splash', 'water', 2000, 0.7);
await page.waitForTimeout(300);
await shot('splash');
console.log('splash   ', st2(await state()));
// wet + zap = short circuit
const zw = hold('zap', 'taser', 1500, 0.6);
await page.waitForTimeout(120);
await shot('zap-short');
await zw;
console.log('wet zap  ', st2(await state()));

// --- rag whip ---
await heal();
await tool('whip', 'rag', 0.9, 1, 0.1, 0.05);
await page.waitForTimeout(150);
await shot('whip');
await page.waitForTimeout(500);
console.log('whip     ', st2(await state()));

// --- tickle (and calming anger) ---
await heal();
for (let i = 0; i < 5; i++) { await tool('punch', 'hand', 0.4); await page.waitForTimeout(150); }
console.log('angry?   ', (await state()).mood);
const tk = hold('tickle', 'feather', 2500, 0.5, 8);
await page.waitForTimeout(1300);
await shot('tickle');
await tk;
console.log('tickled  ', st2(await state()));

// --- KO timing: taser dry/wet (accelerated check of the rates) ---
for (const wet of [false, true]) {
  await heal();
  if (wet) await hold('splash', 'water', 1500, 1);
  const t0 = Date.now();
  while ((await state()).damage < 1 && Date.now() - t0 < 30000) {
    await hold('zap', 'taser', 1000, 0.6);
    if (wet && (await state()).status.wet < 0.3) await hold('splash', 'water', 300, 1);
  }
  console.log(`taser ${wet ? 'wet' : 'dry'} KO in ${((Date.now() - t0) / 1000).toFixed(1)} s`, st2(await state()));
}
await shot('zap-ko');

// --- heal clears status ---
await heal();
console.log('healed   ', st2(await state()));

// --- mixed torture ---
await heal();
const kinds = [['punch', 'hand'], ['punch', 'boxing'], ['whack', 'mallet'], ['whack', 'bat'], ['whack', 'pan'], ['whip', 'rag'], ['slap', 'hand']];
const t0 = Date.now();
let k = 0;
while (Date.now() - t0 < tortureS * 1000) {
  const r = Math.random();
  if (r < 0.15) await hold('zap', 'taser', 300 + Math.random() * 700, Math.random());
  else if (r < 0.25) await hold('splash', 'water', 300 + Math.random() * 500, Math.random());
  else if (r < 0.32) await hold('tickle', 'feather', 400, 0.5);
  else if (r < 0.38) await H(() => window.__avatarHarness.fling(0, (Math.random() - 0.5) * 30, 5 + Math.random() * 12, 150));
  else {
    const [kind, t] = kinds[Math.floor(Math.random() * kinds.length)];
    await tool(kind, t, 0.3 + Math.random() * 0.7, Math.random() < 0.5 ? -1 : 1, Math.random() * 0.6, (Math.random() - 0.3) * 0.2);
  }
  k++;
  if (k % 4 === 0) check(await state(), 'torture');
  if ((await state()).damage >= 1 && Math.random() < 0.1) await heal();
  await page.waitForTimeout(60 + Math.random() * 200);
}
await page.waitForTimeout(1500);
const fin = await state();
check(fin, 'end');
await shot('torture-end');
console.log('torture  ', k, 'actions', st2(fin), 'resets', fin.resets);
console.log('perf', JSON.stringify(await H(() => window.__avatarHarness.perf())));
console.log('BAD', bad, 'errors', errors.length);
for (const e of errors.slice(0, 15)) console.log('  ', e);
await browser.close();
