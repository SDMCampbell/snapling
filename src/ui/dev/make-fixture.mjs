// Draws a synthetic "photo" (a colorful toy on a plain background) for UI tests.
//   node src/ui/dev/make-fixture.mjs   ->  tests/fixtures/ui-photo.png
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const out = resolve(root, 'tests/fixtures');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const dataUrl = await page.evaluate(() => {
  const c = document.createElement('canvas');
  c.width = 720; c.height = 960;
  const g = c.getContext('2d');
  // Plain, slightly uneven backdrop like a real table/wall photo.
  const bg = g.createLinearGradient(0, 0, 0, 960);
  bg.addColorStop(0, '#e9e6e1'); bg.addColorStop(1, '#d9d4cc');
  g.fillStyle = bg; g.fillRect(0, 0, 720, 960);
  // Soft shadow
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.beginPath(); g.ellipse(360, 760, 190, 34, 0, 0, Math.PI * 2); g.fill();
  // Body: an orange toy with a rounded top
  g.fillStyle = '#ff7a2f';
  g.beginPath();
  g.moveTo(190, 760); g.lineTo(190, 420);
  g.quadraticCurveTo(190, 250, 360, 250);
  g.quadraticCurveTo(530, 250, 530, 420);
  g.lineTo(530, 760); g.closePath(); g.fill();
  // Belly
  g.fillStyle = '#ffd9a8';
  g.beginPath(); g.ellipse(360, 610, 110, 120, 0, 0, Math.PI * 2); g.fill();
  // Ears
  g.fillStyle = '#e8581a';
  g.beginPath(); g.moveTo(220, 330); g.lineTo(250, 180); g.lineTo(320, 270); g.fill();
  g.beginPath(); g.moveTo(500, 330); g.lineTo(470, 180); g.lineTo(400, 270); g.fill();
  // Blue scarf
  g.fillStyle = '#2f8fff';
  g.fillRect(190, 470, 340, 46);
  g.fillRect(420, 470, 50, 130);
  // Eyes
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(300, 380, 34, 0, Math.PI * 2); g.arc(420, 380, 34, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#1d1d2b';
  g.beginPath(); g.arc(306, 386, 16, 0, Math.PI * 2); g.arc(426, 386, 16, 0, Math.PI * 2); g.fill();
  // A little sensor noise so it isn't perfectly flat.
  const img = g.getImageData(0, 0, 720, 960);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 8;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
});
writeFileSync(resolve(out, 'ui-photo.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
console.log('wrote tests/fixtures/ui-photo.png');
await browser.close();
