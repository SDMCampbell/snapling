// Cutout evaluation in real Chrome (Playwright). Needs vite on 5181.
//   node src/capture/dev/eval.mjs [configs] [fixtures]
//     configs: comma list of auto | u2net | isnet | heuristic   (default: auto,u2net,isnet,heuristic)
//     fixtures: comma list of names (default: all in tests/fixtures/real-synth + tests/fixtures/real)
// Photos: tests/fixtures/real-synth/<name>.jpg (+ <name>.mask.png ground truth) and any photo in
// tests/fixtures/real/ (ground truth optional: <name>.mask.png).
// Screenshots: tests/out/2d-real-<name>[-<config>].png (default config has no suffix).
// Prints a per-fixture IoU table (raw and refined/final) and a summary.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';

const CONFIGS = {
  auto: { quality: 'auto' },
  u2net: { quality: 'auto', ml: { segModel: 'BritishWerewolf/U-2-Netp' } },
  isnet: { quality: 'auto', ml: { segModel: 'onnx-community/ISNet-ONNX' } },
  heuristic: { quality: 'heuristic' },
};
const DEFAULT = process.env.DEFAULT_CONFIG ?? 'auto';
const configs = (process.argv[2] ?? 'auto,u2net,isnet,heuristic').split(',');
const want = process.argv[3]?.split(',');
const fixtures = [];
for (const dir of ['tests/fixtures/real-synth', 'tests/fixtures/real']) {
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir)) {
    if (!/\.(jpe?g|png|webp)$/i.test(f) || f.includes('.mask.')) continue;
    const name = f.replace(/\.\w+$/, '');
    if (want && !want.includes(name)) continue;
    const mask = `${dir}/${name}.mask.png`;
    fixtures.push({ name, url: `/${dir}/${f}`, mask: existsSync(mask) ? `/${mask}` : null });
  }
}
mkdirSync('tests/out', { recursive: true });

const ctx = await chromium.launchPersistentContext(process.env.PROFILE ?? 'C:/Users/samue/AppData/Local/Temp/claude/s/113723269290/scratchpad/chrome-eval', {
  channel: 'chrome', headless: true, viewport: { width: 1600, height: 420 },
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--ignore-gpu-blocklist'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.log('[console]', m.text().slice(0, 300)); });
await page.goto('http://localhost:5181/src/capture/dev/eval.html');
await page.waitForFunction(() => window.__ready === true);

const table = [];
for (const fx of fixtures) {
  const row = { name: fx.name };
  for (const cfg of configs) {
    let r;
    for (let attempt = 0; ; attempt++) {
      try { r = await page.evaluate(([u, m, o]) => window.__eval(u, m, o), [fx.url, fx.mask, { ...CONFIGS[cfg], title: `${fx.name} — ${cfg}` }]); break; }
      catch (e) {
        if (attempt >= 3 || !/context was destroyed|navigation/i.test(e.message)) throw e;
        await page.waitForFunction(() => window.__ready === true).catch(() => page.goto('http://localhost:5181/src/capture/dev/eval.html'));
      }
    }
    row[cfg] = r;
    await page.screenshot({ path: `tests/out/2d-real-${fx.name}${cfg === DEFAULT ? '' : '-' + cfg}.png`, fullPage: true });
    const raw = r.raws.map((x) => `${x.method}${x.detail ? '(' + x.detail.split(' ')[0] + ')' : ''}=${x.iou?.toFixed(2)}`).join(' ');
    const cands = r.candidates.map((c) => `${c.method}:${c.iou?.toFixed(2)}/c${c.confidence.toFixed(2)}${c.issues.length ? '[' + c.issues.join(',') + ']' : ''}`).join(' ');
    console.log(`${fx.name.padEnd(16)} ${cfg.padEnd(9)} final ${r.finalIou?.toFixed(3) ?? '  -  '} (${r.finalMethod})  ${r.ms}ms | raw ${raw} | ${cands}`);
  }
  table.push(row);
}
if (process.env.JSON) (await import('node:fs')).writeFileSync(process.env.JSON, JSON.stringify(table));

// summary
console.log('\nIoU summary (mean over fixtures with ground truth)');
const withGt = table.filter((r) => r[configs[0]].finalIou != null);
for (const cfg of configs) {
  const finals = withGt.map((r) => r[cfg].finalIou);
  const rawMl = withGt.map((r) => r[cfg].raws.find((x) => x.method === 'ml')?.iou).filter((v) => v != null);
  const rawH = withGt.map((r) => r[cfg].raws.find((x) => x.method === 'heuristic')?.iou).filter((v) => v != null);
  const mean = (a) => (a.length ? (a.reduce((s, v) => s + v, 0) / a.length).toFixed(3) : '  -  ');
  const best = withGt.map((r) => Math.max(...r[cfg].candidates.map((c) => c.iou)));
  console.log(`${cfg.padEnd(10)} final ${mean(finals)}  min ${finals.length ? Math.min(...finals).toFixed(3) : '-'}  >=0.85: ${finals.filter((v) => v >= 0.85).length}/${finals.length}  | raw ML ${mean(rawMl)}  raw heuristic ${mean(rawH)}  | oracle best candidate ${mean(best)}`);
}
await ctx.close();
