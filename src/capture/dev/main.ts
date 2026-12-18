/**
 * Dev harness for the photo -> 2D pixel creature pipeline. Open /src/capture/dev/index.html on
 * the dev server. Shows photo, cutout, raw pixels, thumbnail and the in-game look (greedy mesh +
 * outline + googly eyes at eyeHint, orthographic camera).
 * Playwright hooks: window.__run(url, { quality, device, resolution, ml }) -> summary; window.__ready.
 */
import * as THREE from 'three';
import { photoToVoxelDetailed, type DetailedResult, type MlConfig } from '../index';
import { buildVoxelGeometry, buildPixelOutline, voxelToLocal } from '../../voxel/mesh';
import { createDemoModel } from '../../voxel/demo';
import type { VoxelModel } from '../../core/contracts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status'), prog = $<HTMLProgressElement>('prog');
let controller: AbortController | null = null;

// ---- three.js view: orthographic, pastel backdrop with a floor line -----------------------
const canvas = $<HTMLCanvasElement>('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xfde9d9);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 1), new THREE.MeshBasicMaterial({ color: 0xf2b8a0 }));
floor.position.set(0, -0.5, -0.1);
scene.add(floor);
const holder = new THREE.Group();
scene.add(holder);
const camera = new THREE.OrthographicCamera(-0.6, 0.6, 1.0, -0.2, -10, 10);
camera.position.z = 5;

function render() { renderer.render(scene, camera); }

function show(model: VoxelModel) {
  holder.clear();
  const geo = buildVoxelGeometry(model);
  const outline = buildPixelOutline(model);
  holder.add(new THREE.Mesh(outline, new THREE.MeshBasicMaterial({ vertexColors: true })));
  holder.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true })));
  // soft drop shadow
  const w = model.size.x * model.voxelSize;
  const sh = new THREE.Mesh(new THREE.CircleGeometry(0.5, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.15 }));
  sh.scale.set(w * 0.6, 0.05, 1); sh.position.set(0, 0, -0.05);
  holder.add(sh);
  const v = new THREE.Vector3();
  if (model.meta.eyeHint) {
    const r = Math.max(model.voxelSize * 1.5, model.size.x * model.voxelSize * 0.075);
    for (const e of [model.meta.eyeHint.left, model.meta.eyeHint.right]) {
      voxelToLocal(model, e.x, e.y, e.z, v);
      const ring = new THREE.Mesh(new THREE.CircleGeometry(r * 1.12, 32), new THREE.MeshBasicMaterial({ color: 0x2b1d2a }));
      ring.position.set(v.x, v.y, 0.01);
      const eye = new THREE.Mesh(new THREE.CircleGeometry(r, 32), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      eye.position.set(v.x, v.y, 0.02);
      const pupil = new THREE.Mesh(new THREE.CircleGeometry(r * 0.5, 24), new THREE.MeshBasicMaterial({ color: 0x111111 }));
      pupil.position.set(v.x + r * 0.2, v.y - r * 0.15, 0.03);
      holder.add(ring, eye, pupil);
    }
  }
  const h = model.size.y * model.voxelSize, half = Math.max(w, h) * 0.65;
  camera.left = -half; camera.right = half; camera.bottom = -half * 0.25; camera.top = half * 1.75;
  camera.updateProjectionMatrix();
  render();
  return { quads: geo.index!.count / 6, outlineQuads: outline.index!.count / 6 };
}

function drawRgba(c: HTMLCanvasElement, w: number, h: number, px: Uint8ClampedArray) {
  c.width = w; c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
}

function drawPixels(model: VoxelModel) {
  const { x: W, y: H } = model.size, k = Math.max(1, Math.floor(220 / Math.max(W, H)));
  const c = $<HTMLCanvasElement>('pix');
  c.width = W * k; c.height = H * k;
  const ctx = c.getContext('2d')!;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = model.data[x + y * W];
    if (!v) continue;
    ctx.fillStyle = '#' + model.palette[v - 1].toString(16).padStart(6, '0');
    ctx.fillRect(x * k, (H - 1 - y) * k, k, k);
  }
}

function showMaps(r: DetailedResult) {
  const { width: iw, height: ih, pixels } = r.image;
  drawRgba($('photo'), iw, ih, pixels);
  const { width: mw, height: mh } = r.maskSize;
  const cut = new Uint8ClampedArray(mw * mh * 4);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
    const sx = Math.min(iw - 1, Math.floor((x * iw) / mw)), sy = Math.min(ih - 1, Math.floor((y * ih) / mh));
    const i = (sx + sy * iw) * 4, o = (x + y * mw) * 4;
    cut[o] = pixels[i]; cut[o + 1] = pixels[i + 1]; cut[o + 2] = pixels[i + 2]; cut[o + 3] = r.mask[x + y * mw];
  }
  drawRgba($('cutout'), mw, mh, cut);
  $<HTMLImageElement>('thumb').src = r.model.meta.thumbnail ?? '';
}

type RunOpts = { quality?: 'auto' | 'heuristic'; device?: 'auto' | 'webgpu' | 'wasm'; resolution?: number; ml?: MlConfig };
async function run(blob: Blob, opts: RunOpts = {}) {
  controller?.abort();
  controller = new AbortController();
  const quality = opts.quality ?? ($<HTMLSelectElement>('quality').value as 'auto' | 'heuristic');
  const device = opts.device ?? ($<HTMLSelectElement>('device').value as 'auto' | 'webgpu' | 'wasm');
  const resolution = opts.resolution ?? Number($<HTMLInputElement>('res').value);
  const t0 = performance.now();
  const log: string[] = [];
  const r = await photoToVoxelDetailed(blob, {
    quality, resolution, signal: controller.signal, ml: { device, ...opts.ml },
    onProgress: (p) => {
      prog.value = p.progress;
      status.textContent = `${p.stage}: ${p.message}`;
      log.push(`${(performance.now() - t0).toFixed(0)}ms ${p.stage} ${p.message}`);
    },
  });
  const wall = performance.now() - t0;
  showMaps(r);
  drawPixels(r.model);
  const g = show(r.model);
  const m = r.model;
  const summary = {
    path: r.path, fallbackReason: r.fallbackReason, device: r.device, wallMs: Math.round(wall),
    timings: Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, Math.round(v)])),
    size: m.size, voxelSize: +m.voxelSize.toFixed(4), heightM: +(m.size.y * m.voxelSize).toFixed(2),
    pixels: m.data.reduce((n, v) => n + (v ? 1 : 0), 0), palette: m.palette.length,
    archetype: m.meta.archetype, name: m.meta.name, eyeHint: m.meta.eyeHint, ...g,
    thumbnailBytes: m.meta.thumbnail?.length ?? 0, stages: [...new Set(log.map((l) => l.split(' ')[1]))], progressLog: log,
  };
  status.textContent = JSON.stringify({ ...summary, progressLog: undefined, eyeHint: undefined });
  return summary;
}

$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) run(f).catch((err) => { status.textContent = String(err); });
});
document.querySelectorAll<HTMLButtonElement>('[data-fx]').forEach((b) => b.addEventListener('click', async () => {
  const blob = await (await fetch(`/tests/fixtures/${b.dataset.fx}.jpg`)).blob();
  run(blob).catch((err) => { status.textContent = String(err); });
}));
$('cancel').addEventListener('click', () => controller?.abort());

declare global {
  interface Window {
    __run: (url: string, opts?: RunOpts) => Promise<unknown>;
    __demo: () => void;
    __ready: boolean;
  }
}
window.__run = async (url, opts) => run(await (await fetch(url)).blob(), opts);
window.__demo = () => { const m = createDemoModel(); drawPixels(m); show(m); };
window.__demo();
window.__ready = true;
