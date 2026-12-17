// Generates Snapling app icons from an SVG design.
//   node src/ui/dev/make-icons.mjs
// Writes public/favicon.svg, public/icons/*.png, public/apple-touch-icon.png (rendered with Playwright + local Chrome).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const pub = resolve(root, 'public');
mkdirSync(resolve(pub, 'icons'), { recursive: true });

const INK = '#2a2140';

/** @param {{ rounded: boolean }} o */
function iconSvg({ rounded }) {
  const bg = rounded
    ? `<rect x="0" y="0" width="512" height="512" rx="116" fill="#ffd23f"/>`
    : `<rect x="0" y="0" width="512" height="512" fill="#ffd23f"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  ${bg}
  <circle cx="256" cy="280" r="190" fill="#ffe27a"/>
  <ellipse cx="256" cy="414" rx="132" ry="17" fill="rgba(42,33,64,0.18)"/>
  <g stroke="${INK}" stroke-width="16" stroke-linejoin="round">
    <path d="M178 156 H334 V182 H360 V208 H386 V370 H360 V396 H152 V370 H126 V208 H152 V182 H178 Z" fill="#6ec6ff"/>
  </g>
  <path d="M186 172 H326 V190 H186 Z" fill="#a8ddff"/>
  <path d="M142 222 H160 V300 H142 Z" fill="#a8ddff"/>
  <rect x="330" y="300" width="26" height="26" fill="#4aa3e0"/>
  <rect x="160" y="330" width="26" height="26" fill="#4aa3e0"/>
  <rect x="356" y="234" width="18" height="26" fill="#4aa3e0"/>
  <path d="M222 322 H290 V336 H304 V374 H208 V336 H222 Z" fill="#fff1d6"/>
  <g stroke="${INK}" stroke-width="12">
    <circle cx="204" cy="246" r="42" fill="#fff"/>
    <circle cx="310" cy="246" r="42" fill="#fff"/>
  </g>
  <circle cx="218" cy="236" r="19" fill="${INK}"/>
  <circle cx="322" cy="232" r="19" fill="${INK}"/>
  <circle cx="225" cy="229" r="6" fill="#fff"/>
  <circle cx="329" cy="225" r="6" fill="#fff"/>
  <path d="M236 298 q20 20 40 0" fill="none" stroke="${INK}" stroke-width="12" stroke-linecap="round"/>
  <path d="M404 84 c5 30 18 43 48 48 c-30 5 -43 18 -48 48 c-5 -30 -18 -43 -48 -48 c30 -5 43 -18 48 -48 z" fill="#fff" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/>
  <path d="M110 96 c3 15 9 21 24 24 c-15 3 -21 9 -24 24 c-3 -15 -9 -21 -24 -24 c15 -3 21 -9 24 -24 z" fill="#ff8fb8" stroke="${INK}" stroke-width="8" stroke-linejoin="round"/>
</svg>`;
}

writeFileSync(resolve(pub, 'favicon.svg'), iconSvg({ rounded: true }));
writeFileSync(resolve(pub, 'icons', 'icon.svg'), iconSvg({ rounded: true }));

const outputs = [
  { file: 'icons/icon-192.png', size: 192, rounded: true },
  { file: 'icons/icon-512.png', size: 512, rounded: true },
  { file: 'icons/icon-maskable-512.png', size: 512, rounded: false, maskable: true },
  { file: 'icons/icon-maskable-192.png', size: 192, rounded: false, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, rounded: false },
];

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const o of outputs) {
  let svg = iconSvg({ rounded: o.rounded });
  if (o.maskable) {
    // Maskable: keep the art inside the central 80% safe zone.
    svg = svg.replace(/<svg([^>]*)>/, '<svg$1><rect width="512" height="512" fill="#ffd23f"/><g transform="translate(51.2 51.2) scale(0.8)">').replace('</svg>', '</g></svg>');
  }
  await page.setViewportSize({ width: o.size, height: o.size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('width="512" height="512"', `width="${o.size}" height="${o.size}"`)}</body></html>`);
  await page.screenshot({ path: resolve(pub, o.file), omitBackground: true, clip: { x: 0, y: 0, width: o.size, height: o.size } });
  console.log('wrote', o.file);
}
await browser.close();
