// Contact sheet of screenshots: node src/avatar/dev/contact.mjs out.png a.png b.png ...
// CROP=x0,y0,x1,y1 (fractions of each image) zooms into a region; COLS=n columns (default 4).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const [out, ...files] = process.argv.slice(2);
const [x0, y0, x1, y1] = (process.env.CROP ?? '0,0,1,1').split(',').map(Number);
const cols = +(process.env.COLS ?? 4);
const w = +(process.env.W ?? 300);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.setContent('<img id=i>');
const dims = await page.evaluate(async (src) => { const i = document.getElementById('i'); i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; },
  `data:image/png;base64,${readFileSync(files[0]).toString('base64')}`);
const cw = (x1 - x0) * dims[0], ch = (y1 - y0) * dims[1];
const k = w / cw, h = Math.round(ch * k);
const html = `<body style="margin:0;display:flex;flex-wrap:wrap;width:${w * Math.min(files.length, cols)}px;background:#222">` +
  files.map((f) => `<div style="position:relative;width:${w}px;height:${h}px;overflow:hidden"><img style="position:absolute;left:${-x0 * dims[0] * k}px;top:${-y0 * dims[1] * k}px;width:${dims[0] * k}px;height:${dims[1] * k}px" src="data:image/png;base64,${readFileSync(f).toString('base64')}">` +
    `<span style="position:absolute;left:4px;top:4px;color:#fff;background:#0008;font:11px sans-serif;padding:2px">${f.split(/[\\/]/).pop().replace(/^2d-avatar-/, '')}</span></div>`).join('') + '</body>';
await page.setViewportSize({ width: w * Math.min(files.length, cols), height: h * Math.ceil(files.length / cols) });
await page.setContent(html);
await page.waitForTimeout(200);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
