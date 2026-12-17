/**
 * Dev harness for the photo -> voxel pipeline. Open /src/capture/dev/index.html on the dev server.
 * Shows photo, cutout, depth, thumbnail and the meshed model from four angles (+ eye hints).
 * Playwright hooks: window.__run(url, { quality, device, resolution }) -> summary; window.__ready.
 */
import * as THREE from 'three';
import { photoToVoxelDetailed, type DetailedResult, type MlConfig } from '../index';
import { buildVoxelGeometry, voxelToLocal } from '../../voxel/mesh';
import type { VoxelModel } from '../../core/contracts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status'), prog = $<HTMLProgressElement>('prog');
let controller: AbortController | null = null;

// ---- three.js view: 4 fixed angles in a 2x2 grid ------------------------------------------
const canvas = $<HTMLCanvasElement>('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe8e4de);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f74, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(1.5, 3, 2.2);
scene.add(sun);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.MeshStandardMaterial({ color: 0xd9d2c8 }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
const holder = new THREE.Group();
scene.add(holder);
const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 20);
let target = new THREE.Vector3(0, 0.3, 0), dist = 2;

function render() {
  const W = canvas.width, H = canvas.height, hw = W / 2, hh = H / 2;
  renderer.setScissorTest(true);
  const angles = [0, Math.PI / 4, Math.PI / 2, Math.PI];
  angles.forEach((a, k) => {
    const x = (k % 2) * hw, y = (1 - Math.floor(k / 2)) * hh;
    renderer.setViewport(x, y, hw, hh);
    renderer.setScissor(x, y, hw, hh);
    camera.aspect = 1; camera.updateProjectionMatrix();
    camera.position.set(target.x + Math.sin(a) * dist, target.y + dist * 0.35, target.z + Math.cos(a) * dist);
    camera.lookAt(target);
    renderer.render(scene, camera);
  });
  renderer.setScissorTest(false);
}
render();

function show(model: VoxelModel) {
  holder.clear();
  const geo = buildVoxelGeometry(model);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 }));
  holder.add(mesh);
  const v = new THREE.Vector3();
  if (model.meta.eyeHint) {
    for (const e of [model.meta.eyeHint.left, model.meta.eyeHint.right]) {
      const r = model.voxelSize * 1.6;
      const eye = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 }));
      voxelToLocal(model, e.x, e.y, e.z, v);
      eye.position.copy(v);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(r * 0.5, 12, 8), new THREE.MeshStandardMaterial({ color: 0x111111 }));
      pupil.position.set(0, 0, r * 0.7);
      eye.add(pupil);
      holder.add(eye);
    }
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  target = new THREE.Vector3(0, size.y * 0.5, 0);
  dist = Math.max(size.x, size.y, size.z) * 2.6;
  render();
  return { quads: geo.index!.count / 6, verts: geo.getAttribute('position').count };
}

function drawRgba(c: HTMLCanvasElement, w: number, h: number, px: Uint8ClampedArray) {
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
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
  const dc = $<HTMLCanvasElement>('depth');
  if (r.depth) {
    const d = new Uint8ClampedArray(mw * mh * 4);
    for (let i = 0; i < mw * mh; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = r.depth[i]; d[i * 4 + 3] = 255; }
    drawRgba(dc, mw, mh, d);
  } else {
    dc.width = 1; dc.height = 1;
  }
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
  const g = show(r.model);
  const m = r.model;
  const summary = {
    path: r.path, fallbackReason: r.fallbackReason, device: r.device, wallMs: Math.round(wall),
    timings: Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, Math.round(v)])),
    size: m.size, voxelSize: +m.voxelSize.toFixed(4), heightM: +(m.size.y * m.voxelSize).toFixed(2),
    voxels: m.data.reduce((n, v) => n + (v ? 1 : 0), 0), palette: m.palette.length,
    archetype: m.meta.archetype, name: m.meta.name, eyeHint: m.meta.eyeHint, ...g,
    thumbnailBytes: m.meta.thumbnail?.length ?? 0, progressLog: log,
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
    __ready: boolean;
  }
}
window.__run = async (url, opts) => run(await (await fetch(url)).blob(), opts);
window.__ready = true;
