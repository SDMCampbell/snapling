/**
 * photoToVoxel: photo -> living-creature-ready VoxelModel.
 *
 * Main thread: decode (EXIF-aware) + downscale to <= 512 px, then hand the pixels to a module
 * Web Worker that runs segmentation + depth (transformers.js, WebGPU or WASM) and voxelization.
 * Any ML failure (offline, no model, bad output) falls back to the heuristic segmenter inside
 * the worker; if the worker itself can't start, the heuristic path runs on the main thread.
 * Never throws on a normal photo; rejects with an AbortError (DOMException) when `signal` aborts.
 */
import type { PhotoToVoxel, PhotoToVoxelOptions, PipelineProgress, VoxelModel } from '../core/contracts';
import { runPipeline } from './core';
import type { MlConfig, RunRequest, RunResult, WorkerResponse } from './protocol';

export type { MlConfig, RunResult } from './protocol';

const MAX_SIDE = 512;

export interface PhotoToVoxelDetailedOptions extends PhotoToVoxelOptions {
  /** Dev/tuning: override ML model choices. */
  ml?: MlConfig;
}

export interface DetailedResult extends RunResult {
  /** The decoded, downscaled photo the pipeline ran on (RGBA). */
  image: { width: number; height: number; pixels: Uint8ClampedArray };
}

// ---------------------------------------------------------------------------

type Pending = { resolve: (r: RunResult) => void; reject: (e: unknown) => void; onProgress?: (p: PipelineProgress) => void };
let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

class WorkerCrash extends Error {}

const abortError = () => new DOMException('Photo processing was cancelled', 'AbortError');

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'snapling-capture' });
  } catch (e) {
    console.warn('[capture] worker unavailable, using main thread', e);
    workerBroken = true;
    return null;
  }
  worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data;
    const p = pending.get(msg.id);
    if (!p) return;
    if (msg.type === 'progress') { p.onProgress?.(msg.progress); return; }
    pending.delete(msg.id);
    if (msg.type === 'result') p.resolve(msg.result);
    else p.reject(msg.aborted ? abortError() : new Error(msg.message));
  };
  worker.onerror = (ev) => {
    console.warn('[capture] worker crashed', ev.message);
    workerBroken = true;
    worker?.terminate();
    worker = null;
    const err = new WorkerCrash(ev.message || 'worker crashed');
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  return worker;
}

// ---------------------------------------------------------------------------

type Img = { width: number; height: number; pixels: Uint8ClampedArray };

async function decode(image: Blob | HTMLImageElement | ImageBitmap): Promise<Img> {
  let src: ImageBitmap | HTMLImageElement;
  let owned = false;
  if (typeof Blob !== 'undefined' && image instanceof Blob) {
    try {
      src = await createImageBitmap(image, { imageOrientation: 'from-image' });
      owned = true;
    } catch {
      // Some browsers can't decode certain blobs via createImageBitmap: try an <img>.
      const url = URL.createObjectURL(image);
      try {
        const el = new Image();
        el.src = url;
        await el.decode();
        src = el;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
  } else if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) {
    if (!image.complete || !image.naturalWidth) await image.decode();
    src = image;
  } else {
    src = image as ImageBitmap;
  }
  const sw = src instanceof ImageBitmap ? src.width : src.naturalWidth;
  const sh = src instanceof ImageBitmap ? src.height : src.naturalHeight;
  if (!sw || !sh) throw new Error('Could not read that image');
  const s = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  if (owned) (src as ImageBitmap).close();
  return { width: w, height: h, pixels: ctx.getImageData(0, 0, w, h).data };
}

/** Cut-out PNG data URL (<= 160 px) from the processed image, mask and crop. */
function makeThumbnail(img: Img, r: RunResult): string | undefined {
  try {
    const { width: mw, height: mh } = r.maskSize;
    const sx = img.width / mw, sy = img.height / mh;
    const pad = Math.round(Math.max(r.crop.w, r.crop.h) * 0.06);
    const cx = Math.max(0, Math.floor((r.crop.x - pad) * sx)), cy = Math.max(0, Math.floor((r.crop.y - pad) * sy));
    const cw = Math.min(img.width - cx, Math.ceil((r.crop.w + 2 * pad) * sx));
    const ch = Math.min(img.height - cy, Math.ceil((r.crop.h + 2 * pad) * sy));
    const src = document.createElement('canvas');
    src.width = cw; src.height = ch;
    const sctx = src.getContext('2d')!;
    const id = sctx.createImageData(cw, ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const i = (x + cx + (y + cy) * img.width) * 4, o = (x + y * cw) * 4;
      const mx = Math.min(mw - 1, Math.floor((x + cx) / sx)), my = Math.min(mh - 1, Math.floor((y + cy) / sy));
      id.data[o] = img.pixels[i]; id.data[o + 1] = img.pixels[i + 1]; id.data[o + 2] = img.pixels[i + 2];
      id.data[o + 3] = r.mask[mx + my * mw];
    }
    sctx.putImageData(id, 0, 0);
    const k = Math.min(1, 160 / Math.max(cw, ch));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(cw * k)); out.height = Math.max(1, Math.round(ch * k));
    const octx = out.getContext('2d')!;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(src, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------

function runInWorker(w: Worker, req: RunRequest, signal: AbortSignal | undefined, onProgress?: (p: PipelineProgress) => void): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const onAbort = () => {
      pending.delete(req.id);
      w.postMessage({ type: 'cancel', id: req.id });
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(req.id, {
      resolve: (r) => { signal?.removeEventListener('abort', onAbort); resolve(r); },
      reject: (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
      onProgress,
    });
    w.postMessage(req, [req.pixels.buffer]);
  });
}

/** Same as photoToVoxel, but also returns the cutout/depth, timings and which path ran (dev harness, UI previews). */
export async function photoToVoxelDetailed(image: Blob | HTMLImageElement | ImageBitmap, opts: PhotoToVoxelDetailedOptions = {}): Promise<DetailedResult> {
  const { signal, onProgress } = opts;
  if (signal?.aborted) throw abortError();
  const resolution = Math.max(8, Math.min(48, Math.round(opts.resolution ?? 32)));
  const quality = opts.quality ?? 'auto';

  onProgress?.({ stage: 'loading-image', progress: 0.01, message: 'Reading your photo' });
  const img = await decode(image);
  if (signal?.aborted) throw abortError();
  onProgress?.({ stage: 'loading-image', progress: 0.04, message: 'Got it!' });

  const heuristicOnMain = () => runPipeline(
    { type: 'run', id: 0, width: img.width, height: img.height, pixels: img.pixels, resolution, quality: 'heuristic' },
    (p) => onProgress?.(p), () => !!signal?.aborted, null,
  ).catch((err) => { throw signal?.aborted ? abortError() : err; });

  let result: RunResult;
  const w = getWorker();
  if (!w) {
    result = await heuristicOnMain();
  } else {
    try {
      result = await runInWorker(w, {
        type: 'run', id: nextId++, width: img.width, height: img.height, pixels: img.pixels.slice(), resolution, quality, ml: opts.ml,
      }, signal, onProgress);
    } catch (e) {
      if ((e instanceof DOMException && e.name === 'AbortError') || signal?.aborted) throw abortError();
      // Worker crashed or the pipeline errored: guaranteed heuristic path on the main thread.
      console.warn('[capture] falling back to main-thread heuristic:', e);
      result = await heuristicOnMain();
    }
  }
  if (signal?.aborted) throw abortError();

  const model: VoxelModel = result.model;
  if (typeof document !== 'undefined') model.meta.thumbnail = makeThumbnail(img, result);
  onProgress?.({ stage: 'done', progress: 1, message: `Say hi to ${model.meta.name}!` });
  return { ...result, model, image: img };
}

export const photoToVoxel: PhotoToVoxel = async (image, opts) => (await photoToVoxelDetailed(image, opts)).model;

/**
 * Optional: start downloading/compiling the ML models in the background (e.g. when the capture
 * screen opens) so the real photo is processed faster. Errors are ignored.
 */
export function warmUpCapture(): void {
  const w = getWorker();
  if (!w) return;
  const px = new Uint8ClampedArray(16 * 16 * 4).fill(128);
  const id = nextId++;
  pending.set(id, { resolve: () => {}, reject: () => {} });
  const req: RunRequest = { type: 'run', id, width: 16, height: 16, pixels: px, resolution: 8, quality: 'auto' };
  w.postMessage(req, [px.buffer]);
}
