/**
 * Cutout evaluation page (driven by src/capture/dev/eval.mjs). For one photo it runs
 * prepareCutout (debug: raw masks + all candidates), scores every mask against an optional
 * ground-truth PNG (IoU), and lays out photo | top candidates | final pixel creature for a screenshot.
 * window.__eval(photoUrl, maskUrl | null, { quality, ml, title }) -> metrics.
 */
import { prepareCutout, type MlConfig } from '../index';
import type { VoxelModel } from '../../core/contracts';

const row = document.getElementById('row')!;
const title = document.getElementById('title')!;

async function loadGt(url: string, w: number, h: number): Promise<Uint8Array | null> {
  const r = await fetch(url);
  if (!r.ok) return null;
  const bmp = await createImageBitmap(await r.blob());
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) m[i] = d[i * 4] > 127 ? 1 : 0;
  return m;
}

function iou(mask: ArrayLike<number>, scale: number, gt: Uint8Array): number {
  let inter = 0, uni = 0;
  for (let i = 0; i < gt.length; i++) {
    const a = mask[i] > 0.5 * scale ? 1 : 0, b = gt[i];
    inter += a & b; uni += a | b;
  }
  return uni ? inter / uni : 1;
}

function card(label: string, el: HTMLElement, cls = '') {
  const d = document.createElement('div');
  d.className = 'card';
  d.innerHTML = `<b class="${cls}">${label}</b>`;
  d.appendChild(el);
  row.appendChild(d);
}

function creatureCanvas(m: VoxelModel): HTMLCanvasElement {
  const { x: W, y: H } = m.size;
  const k = Math.max(2, Math.floor(260 / Math.max(W, H)));
  const pad = k * 2;
  const c = document.createElement('canvas');
  c.width = W * k + pad * 2; c.height = H * k + pad * 2;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fde9d9'; ctx.fillRect(0, 0, c.width, c.height);
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? m.data[x + y * W] : 0);
  ctx.fillStyle = '#2b1d2a';
  const o = Math.max(1, Math.round(k * 0.55));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (at(x, y)) ctx.fillRect(pad + x * k - o, pad + (H - 1 - y) * k - o, k + 2 * o, k + 2 * o);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = at(x, y);
    if (!v) continue;
    ctx.fillStyle = '#' + m.palette[v - 1].toString(16).padStart(6, '0');
    ctx.fillRect(pad + x * k, pad + (H - 1 - y) * k, k, k);
  }
  if (m.meta.eyeHint) {
    const r = Math.max(k * 1.5, W * k * 0.075);
    for (const e of [m.meta.eyeHint.left, m.meta.eyeHint.right]) {
      const ex = pad + e.x * k, ey = pad + (H - e.y) * k;
      ctx.fillStyle = '#2b1d2a'; ctx.beginPath(); ctx.arc(ex, ey, r * 1.12, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, ey, r, 0, 7); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(ex + r * 0.2, ey + r * 0.15, r * 0.5, 0, 7); ctx.fill();
    }
  }
  return c;
}

async function evaluate(photoUrl: string, maskUrl: string | null, opts: { quality?: 'auto' | 'heuristic'; ml?: MlConfig; title?: string } = {}) {
  row.innerHTML = '';
  title.textContent = opts.title ?? photoUrl;
  const t0 = performance.now();
  const blob = await (await fetch(photoUrl)).blob();
  const s = await prepareCutout(blob, { quality: opts.quality ?? 'auto', ml: opts.ml, debug: true });
  const ms = performance.now() - t0;
  const dbg = s.debug!;
  const gt = maskUrl ? await loadGt(maskUrl, s.width, s.height) : null;

  const photo = new Image();
  photo.src = URL.createObjectURL(blob);
  photo.style.imageOrientation = 'from-image';
  await photo.decode().catch(() => {});
  card(`photo ${s.width}x${s.height}`, photo);

  const raws = (dbg.raws ?? []).map((r) => ({ method: r.method, detail: r.detail, iou: gt ? iou(r.mask, 255, gt) : null }));
  const cands = dbg.candidates.map((c) => ({
    id: c.id, method: c.method, label: c.label, confidence: +c.confidence.toFixed(3), issues: c.issues,
    agreement: +c.agreement.toFixed(3), iou: gt ? +iou(c.mask, 255, gt).toFixed(3) : null, stats: c.stats,
  }));
  s.candidates.forEach((c, i) => {
    const img = new Image();
    img.src = c.preview;
    const q = cands[i];
    const tag = `${i === 0 ? '★ ' : ''}${c.label} · conf ${c.confidence.toFixed(2)}${q.iou != null ? ` · IoU ${q.iou.toFixed(2)}` : ''}${c.issues.length ? ' · ' + c.issues.join(',') : ''}`;
    card(tag, img, q.iou == null ? '' : q.iou >= 0.85 ? 'good' : q.iou < 0.6 ? 'bad' : '');
  });
  const model = await s.toModel({ resolution: 40 });
  card(`${model.meta.name} (${model.size.x}x${model.size.y})`, creatureCanvas(model));
  return {
    ms: Math.round(ms), size: [s.width, s.height], timings: dbg.timings, device: dbg.device, fallbackReason: dbg.fallbackReason,
    raws, candidates: cands, finalIou: cands[0]?.iou ?? null, finalMethod: cands[0]?.method,
  };
}

declare global { interface Window { __eval: typeof evaluate; __ready: boolean } }
window.__eval = evaluate;
window.__ready = true;

// ---- debug: gradient map + whole-object growth at several thresholds for the best ML cutout
import { imageContext, binarize, growToEnclosure } from '../cutout';
async function expandDebug(photoUrl: string) {
  row.innerHTML = '';
  const blob = await (await fetch(photoUrl)).blob();
  const s = await prepareCutout(blob, { debug: true });
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const c = document.createElement('canvas');
  c.width = s.width; c.height = s.height;
  const cx = c.getContext('2d', { willReadFrequently: true })!;
  cx.drawImage(bmp, 0, 0, s.width, s.height);
  const px = cx.getImageData(0, 0, s.width, s.height).data;
  const ctx = imageContext(px, s.width, s.height);
  const show = (label: string, f: (i: number) => [number, number, number]) => {
    const cv = document.createElement('canvas'); cv.width = s.width; cv.height = s.height;
    const g = cv.getContext('2d')!; const id = g.createImageData(s.width, s.height);
    for (let i = 0; i < s.width * s.height; i++) { const [r, gg, b] = f(i); id.data.set([r, gg, b, 255], i * 4); }
    g.putImageData(id, 0, 0); card(label, cv);
  };
  let gmax = 0; for (const v of ctx.grad) gmax = Math.max(gmax, v);
  show('grad', (i) => { const v = Math.min(255, (ctx.grad[i] / gmax) * 255 * 3); return [v, v, v]; });
  const ml = s.debug!.raws!.find((r) => r.method === 'ml')!;
  const seed = binarize(ml.mask, 127);
  show('seed', (i) => (seed[i] ? [255, 80, 80] : [px[i * 4] * 0.5, px[i * 4 + 1] * 0.5, px[i * 4 + 2] * 0.5]));
  const diag: Record<string, unknown> = {};
  const g = growToEnclosure(seed, ctx, diag);
  (window as unknown as { __diag: unknown }).__diag = diag;
  show(g ? 'grown' : 'grown: null', (i) => (g && g[i] ? [80, 200, 80] : [px[i * 4] * 0.5, px[i * 4 + 1] * 0.5, px[i * 4 + 2] * 0.5]));
  return diag;
}
(window as unknown as { __expandDebug: typeof expandDebug }).__expandDebug = expandDebug;
