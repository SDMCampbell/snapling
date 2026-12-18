// Renders the photo-like fixture set (tests/fixtures/real-gen/scenes.ts) in Chrome and writes
//   tests/fixtures/real-synth/<name>.jpg       the "phone photo" (EXIF orientation 6 for rotated ones)
//   tests/fixtures/real-synth/<name>.mask.png  ground-truth subject mask in display orientation
// Usage: (vite running on 5181)  node tests/fixtures/make-real-fixtures.mjs [name,...]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = 'tests/fixtures/real-synth';
mkdirSync(OUT, { recursive: true });

/** Insert an APP1/Exif segment with only the Orientation tag right after SOI. */
function withOrientation(jpeg, orientation) {
  const tiff = Buffer.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // MM, 42, IFD at 8
    0x00, 0x01, // 1 entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation SHORT
    0x00, 0x00, 0x00, 0x00, // next IFD
  ]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const len = payload.length + 2;
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, len >> 8, len & 255]), payload]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-gpu-blocklist', '--enable-unsafe-webgpu'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)); });
await page.goto('http://localhost:5181/tests/fixtures/real-gen/index.html');
await page.waitForFunction(() => Array.isArray(window.__scenes));
const names = process.argv[2] ? process.argv[2].split(',') : await page.evaluate(() => window.__scenes);
for (const name of names) {
  const r = await page.evaluate((n) => window.__render(n), name);
  let jpg = Buffer.from(r.photo.split(',')[1], 'base64');
  if (r.rotate) jpg = withOrientation(jpg, 6);
  writeFileSync(`${OUT}/${name}.jpg`, jpg);
  writeFileSync(`${OUT}/${name}.mask.png`, Buffer.from(r.mask.split(',')[1], 'base64'));
  console.log(name, `${r.w}x${r.h}`, `${(jpg.length / 1024).toFixed(0)} KB`, r.rotate ? '(EXIF 6)' : '');
}
await browser.close();
