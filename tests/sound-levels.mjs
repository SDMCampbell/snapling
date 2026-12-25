// Sound levels: every weapon sound rendered on its own, offline (no speakers), with its peak, its loudest 50 ms (RMS, dBFS),
// its energy and its length. Used in run 2 (v36) to set the level trims in src/audio/index.ts (LEVEL): payoff hits sit
// around -5 to -11 dB, a tool's signature cue around -13 to -20 dB, small cues around -28 to -36 dB. It measures; it
// cannot tell you how anything sounds.
//   node tests/sound-levels.mjs        (PORT=5361)
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = +(process.env.PORT || 5361);
const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'), server: { port, strictPort: true, host: '127.0.0.1', watch: null, hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.__snapling?.sfx, null, { timeout: 30000 });
  const rows = await page.evaluate(async () => {
    const sfx = window.__snapling.sfx;
    const S = {
      'whoosh 6': (s) => s.whoosh(6), 'toolWhoosh bat 8': (s) => s.toolWhoosh('bat', 8), 'grab': (s) => s.grab(), 'equip bat': (s) => s.equip('bat'), 'splashTick': (s) => s.splashTick(0.5), 'zapTick': (s) => s.zapTick(0.5, 0), 'tickle': (s) => s.tickle(), 'throwSwoosh 8': (s) => s.throwSwoosh(8),
      // old tools, as the yardstick
      'hand punch 0.7': (s) => s.punch(0.7), 'boxing 0.8': (s) => s.boxing(0.8), 'mallet boing 0.8': (s) => s.boing(0.8), 'bat crack 0.9': (s) => s.crack(0.9, true),
      'pan bong 0.8': (s) => s.bong(0.8), 'rag snap 0.8': (s) => s.snap(0.8), 'smash 0.8': (s) => s.smash(0.8), 'overkill 1 (chain 0)': (s) => s.overkill(1, 0),
      // run 2, cycles 1-2
      'anvil whistle': (s) => s.anvilWhistle(0.5), 'anvil land (chain 0)': (s) => s.anvil(0.95, 0), 'anvil thud (miss)': (s) => s.anvilThud(),
      'sling twang': (s) => s.slingTwang(12), 'sling hit 0.8': (s) => s.slingHit(0.8), 'plunger fire': (s) => s.plungerFire(), 'plunger stick': (s) => s.plungerStick(0.4), 'plunger pop': (s) => s.plungerPop(9),
      'hole open': (s) => s.holeOpen(1.1), 'hole spit': (s) => s.holeSpit(0.85), 'hole fizzle': (s) => s.holeFizzle(),
      'bubble blow': (s) => s.bubbleBlow(), 'bubble plip': (s) => s.bubblePlip(), 'bubble engulf': (s) => s.bubbleEngulf(), 'bubble pop 1': (s) => s.bubblePop(1),
      // run 2, cycle 3
      'peel toss': (s) => s.peelToss(), 'peel splat': (s) => s.peelSplat(), 'peel slip 0.6': (s) => s.peelSlip(0.6), 'peel slip 1': (s) => s.peelSlip(1),
      'track lay': (s) => s.trackLay(), 'train whistle 1.2s': (s) => s.trainWhistle(1.2), 'train hit 0.9': (s) => s.trainHit(0.9), 'train toot': (s) => s.trainToot(),
      'gravity charge': (s) => s.gravityCharge(), 'gravity flip 1s': (s) => s.gravityFlip(1), 'gravity back': (s) => s.gravityBack(), 'gravity rattle': (s) => s.gravityRattle(),
    };
    const out = [];
    const sr = 22050;
    for (const [name, fn] of Object.entries(S)) {
      let buf;
      try { buf = await sfx.renderOffline(2.6, (s, at) => { at(0.02); fn(s); }, sr); } catch (e) { out.push({ name, err: String(e) }); continue; }
      let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
      const win = Math.round(sr * 0.05); let best = 0;
      for (let i = 0; i + win <= buf.length; i += win >> 1) { let a = 0; for (let j = 0; j < win; j++) a += buf[i + j] * buf[i + j]; best = Math.max(best, Math.sqrt(a / win)); }
      let total = 0; for (let i = 0; i < buf.length; i++) total += buf[i] * buf[i];
      let last = 0; for (let i = buf.length - 1; i >= 0; i--) if (Math.abs(buf[i]) > 0.01) { last = i; break; }
      const db = (v) => (v > 0 ? 20 * Math.log10(v) : -99);
      out.push({ name, peak: +db(peak).toFixed(1), rms50: +db(best).toFixed(1), energy: +(10 * Math.log10(total / sr + 1e-12)).toFixed(1), len: +(last / sr).toFixed(2) });
    }
    return out;
  });
  for (const r of rows) console.log(r.err ? `${r.name.padEnd(24)} ERROR ${r.err}` : `${r.name.padEnd(24)} peak ${String(r.peak).padStart(6)} dB  loudest 50ms ${String(r.rms50).padStart(6)} dB  energy ${String(r.energy).padStart(6)} dB  length ${r.len}s`);
} finally { await browser.close(); await server.close(); }
