// Save the current working tree as a self-contained, runnable version snapshot.
//
//   node scripts/snapshot.mjs <N> ["Short title"]
//
// Builds the game with a relative base (mode 'snapshot': no service worker), then writes
//   public/versions/v<N>/index.html   (the page, pointing at ../assets/)
//   public/versions/assets/*          (content-hashed chunks, shared by every snapshot, so an
//                                      unchanged 3.5 MB physics chunk is stored once)
// public/ is copied into dist/ by the normal build, so every snapshot deploys with the game and
// opens at /versions/v<N>/. A small badge on each snapshot links back to the live game.
import { build } from 'vite';
import { mkdtempSync, readdirSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const n = Number(process.argv[2]);
if (!Number.isInteger(n) || n < 0) {
  console.error('usage: node scripts/snapshot.mjs <version-number> ["title"]');
  process.exit(1);
}
const title = process.argv[3] ?? '';
const root = resolve(import.meta.dirname, '..');
const versionsDir = join(root, 'public', 'versions');
const poolDir = join(versionsDir, 'assets');
const outDir = mkdtempSync(join(tmpdir(), `snapling-v${n}-`));

await build({
  root,
  mode: 'snapshot',
  base: './',
  publicDir: false,
  logLevel: 'warn',
  build: { outDir, emptyOutDir: true },
});

mkdirSync(poolDir, { recursive: true });
let added = 0;
for (const f of readdirSync(join(outDir, 'assets'))) {
  const dest = join(poolDir, f);
  if (!existsSync(dest)) {
    copyFileSync(join(outDir, 'assets', f), dest);
    added++;
  }
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const badge = `
<style>
  .snap-version-badge{position:fixed;left:max(8px,env(safe-area-inset-left));bottom:max(8px,env(safe-area-inset-bottom));z-index:2147483647;
    display:flex;align-items:center;gap:6px;padding:5px 6px 5px 10px;border-radius:999px;background:rgba(20,16,30,.82);color:#fff;
    font:600 12px/1.2 system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);backdrop-filter:blur(6px)}
  .snap-version-badge a{color:#1b1426;background:#ffd84d;text-decoration:none;padding:4px 9px;border-radius:999px}
  .snap-version-badge a:focus-visible{outline:3px solid #fff;outline-offset:2px}
</style>
<div class="snap-version-badge" role="note" aria-label="Old version ${n}">
  <span title="${esc(title)}">Snapling v${n}${title ? ' · ' + esc(title) : ''}</span>
  <a href="/?timeline=${n}">Timeline</a><a href="/">Latest</a>
</div>`;

let html = readFileSync(join(outDir, 'index.html'), 'utf8');
html = html.replaceAll('"./assets/', '"../assets/').replace('</body>', `${badge}\n</body>`);
html = html.replace(/<title>([^<]*)<\/title>/, `<title>$1 · v${n}</title>`);
const vDir = join(versionsDir, `v${n}`);
mkdirSync(vDir, { recursive: true });
writeFileSync(join(vDir, 'index.html'), html);
rmSync(outDir, { recursive: true, force: true });
console.log(`snapshot v${n} -> public/versions/v${n}/index.html (${added} new shared asset${added === 1 ? '' : 's'})`);
