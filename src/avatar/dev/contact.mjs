// Contact sheet of screenshots: node src/avatar/dev/contact.mjs out.png a.png b.png ...
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const [out, ...files] = process.argv.slice(2);
const w = 300, h = Math.round(300 * 844 / 390);
const html = `<body style="margin:0;display:flex;flex-wrap:wrap;width:${w * Math.min(files.length, 4)}px;background:#222">` +
  files.map((f) => `<div style="position:relative"><img style="width:${w}px;height:${h}px;display:block" src="data:image/png;base64,${readFileSync(f).toString('base64')}">` +
    `<span style="position:absolute;left:4px;top:4px;color:#fff;background:#0008;font:12px sans-serif;padding:2px">${f.split(/[\\/]/).pop()}</span></div>`).join('') + '</body>';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: w * Math.min(files.length, 4), height: h * Math.ceil(files.length / 4) } });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
