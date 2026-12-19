/**
 * Photo -> 2D pixel creature (VoxelModel with size.z === 1).
 *
 * One-shot:
 *   photoToVoxel(image, { resolution?, quality?, onProgress?, signal? }) -> Promise<VoxelModel>
 *     Uses the best-scoring cutout candidate. Never throws on a normal photo; rejects with an
 *     AbortError (DOMException) when `signal` aborts.
 *
 * Touch-up flow (UI: "is this the right thing?" + brush fixes):
 *   const s = await prepareCutout(image, { onProgress?, signal?, quality?, maxCandidates? });
 *   s.candidates      // 1..3 alternative cutouts, best first:
 *                     //   { id, method, label, confidence 0..1, issues[], preview (PNG data URL) }
 *   s.selected        // index of the active candidate (0 = best)
 *   s.confidence      // the active candidate's confidence; below ~0.25 suggest touching up
 *   s.edited          // true once the player painted on the active candidate
 *   s.select(i)       // switch candidate (discards brush edits; undoable)
 *   s.brush(x, y, radius, 'add' | 'erase')
 *                     // paint at normalized image coords (0..1 of width / height); radius is a
 *                     // fraction of the image's longer side (e.g. 0.03). Successive calls with the
 *                     // same mode are joined into one interpolated stroke until s.endStroke()
 *                     // (call it on pointerup). One undo step per stroke.
 *   s.endStroke(); s.undo() -> boolean; s.reset()
 *   s.preview({ maxSize?, crop? }) -> PNG data URL of the cutout over a checkerboard. Full frame
 *                     // by default (overlay/brush coordinates match the photo); crop: true trims
 *                     // to the subject with a little padding.
 *   s.crop()          // subject bounds, normalized { x, y, w, h } (null when empty)
 *   s.width/height    // working image size in pixels (longest side <= 512, EXIF-rotated)
 *   await s.toModel({ resolution?, name? }) -> VoxelModel (same pixelizer as photoToVoxel)
 *   s.sharp           // true when the ML cut came from the sharp cutter (IS-Net)
 *   await s.sharpen({ onProgress?, signal? })
 *                     // re-cut with the sharp cutter (downloads 84 MB once; progress carries bytes).
 *                     // Replaces the candidates and drops brush edits ({ replacedEdits }). Throws
 *                     // (keeping the current cut) if it fails, stalls or is cancelled.
 *
 * Cutter lifecycle:
 *   warmUpCapture({ sharp? })  // capture screen opened: download + start the cutter in the worker
 *                              // (once; a photo arriving mid-way shares the same download)
 *   await cutterInfo()         // { sharpSupported, sharpCached, sharpMB } for the "Sharper cut-out" offer
 *   cutterStatus()             // warm-up state (tests)
 *
 * Main thread: decode (EXIF-aware) + downscale to <= 512 px. A module Web Worker runs the ML
 * segmenter (transformers.js, WebGPU or WASM), the heuristic segmenter and candidate scoring
 * (src/capture/cutout.ts). If the worker can't start, everything but ML runs on the main thread.
 */
import type { PhotoToVoxel, PhotoToVoxelOptions, PipelineProgress, VoxelModel } from '../core/contracts';
import { runPipeline, segmentCandidates, toSegmentResult } from './core';
import { voxelize, EmptyMaskError } from '../voxel/voxelize';
import type { InfoRequest, MlConfig, RunRequest, RunResult, SegmentRequest, SegmentResult, WarmRequest, WorkerResponse } from './protocol';
import type { CutterInfo } from './models';

export type { MlConfig, RunResult, SegmentResult, CandidateInfo } from './protocol';
export type { CutterInfo } from './models';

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

type Pending = { resolve: (r: unknown) => void; reject: (e: unknown) => void; onProgress?: (p: PipelineProgress) => void };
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
    if (msg.type === 'error') p.reject(msg.aborted ? abortError() : new Error(msg.message));
    else p.resolve(msg.result);
  };
  worker.onerror = (ev) => {
    console.warn('[capture] worker crashed', ev.message);
    workerBroken = true;
    worker?.terminate();
    worker = null;
    const err = new WorkerCrash(ev.message || 'worker crashed');
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    forgetWorkerState();
  };
  return worker;
}

/**
 * Stop the worker (and any model download in it) and start fresh on the next call. Used when the
 * player cancels the sharp cutter's download or it fails: a fetch inside transformers.js can't be
 * aborted any other way.
 */
function restartWorker(): void {
  if (!worker) return;
  worker.terminate();
  worker = null;
  for (const p of pending.values()) p.reject(abortError());
  pending.clear();
  forgetWorkerState();
}

function ask<T>(w: Worker, req: WarmRequest | InfoRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    pending.set(req.id, { resolve: (r) => resolve(r as T), reject });
    w.postMessage(req);
  });
}

function callWorker<T>(w: Worker, req: RunRequest | SegmentRequest, signal: AbortSignal | undefined, onProgress?: (p: PipelineProgress) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      pending.delete(req.id);
      w.postMessage({ type: 'cancel', id: req.id });
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(req.id, {
      resolve: (r) => { signal?.removeEventListener('abort', onAbort); resolve(r as T); },
      reject: (e) => { signal?.removeEventListener('abort', onAbort); reject(e); },
      onProgress,
    });
    w.postMessage(req, [req.pixels.buffer]);
  });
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

/** Bounds of mask > 0.5 (pixels), or null. */
function maskBounds(mask: ArrayLike<number>, w: number, h: number, scale = 1): { x: number; y: number; w: number; h: number } | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const t = 0.5 * scale;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[x + y * w] > t) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Cutout as a PNG data URL. `checker`: draw over a checkerboard (opaque), else transparent PNG.
 * `crop`: trim to the subject (+6% padding). Mask is 0..1 (scale 1) or 0..255 (scale 255).
 */
function renderCutout(img: Img, mask: ArrayLike<number>, scale: number, opts: { maxSize?: number; crop?: boolean; checker?: boolean }): string {
  const { width: w, height: h } = img;
  let bx = 0, by = 0, bw = w, bh = h;
  if (opts.crop) {
    const b = maskBounds(mask, w, h, scale);
    if (b) {
      const pad = Math.round(Math.max(b.w, b.h) * 0.06);
      bx = Math.max(0, b.x - pad); by = Math.max(0, b.y - pad);
      bw = Math.min(w, b.x + b.w + pad) - bx; bh = Math.min(h, b.y + b.h + pad) - by;
    }
  }
  const src = document.createElement('canvas');
  src.width = bw; src.height = bh;
  const sctx = src.getContext('2d')!;
  const id = sctx.createImageData(bw, bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const i = x + bx + (y + by) * w, o = (x + y * bw) * 4;
    id.data[o] = img.pixels[i * 4]; id.data[o + 1] = img.pixels[i * 4 + 1]; id.data[o + 2] = img.pixels[i * 4 + 2];
    id.data[o + 3] = Math.round(Math.min(1, Math.max(0, mask[i] / scale)) * 255);
  }
  sctx.putImageData(id, 0, 0);
  const k = Math.min(1, (opts.maxSize ?? 512) / Math.max(bw, bh));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(bw * k)); out.height = Math.max(1, Math.round(bh * k));
  const octx = out.getContext('2d')!;
  if (opts.checker) {
    const c = Math.max(4, Math.round(Math.max(out.width, out.height) / 32));
    for (let y = 0; y < out.height; y += c) for (let x = 0; x < out.width; x += c) {
      octx.fillStyle = ((x / c + y / c) & 1) ? '#d9d9d9' : '#f4f4f4';
      octx.fillRect(x, y, c, c);
    }
  }
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(src, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/** Cut-out PNG data URL (<= 160 px, transparent) for VoxelModel.meta.thumbnail. */
function makeThumbnail(img: Img, mask: ArrayLike<number>, scale: number): string | undefined {
  try { return renderCutout(img, mask, scale, { maxSize: 160, crop: true }); } catch { return undefined; }
}

// ---------------------------------------------------------------------------
// one-shot

/** Same as photoToVoxel, but also returns the cutout mask, timings, candidates and which path ran. */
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
      result = await callWorker<RunResult>(w, {
        type: 'run', id: nextId++, width: img.width, height: img.height, pixels: img.pixels.slice(), resolution, quality, ml: opts.ml,
      }, signal, onProgress);
    } catch (e) {
      if ((e instanceof DOMException && e.name === 'AbortError') || signal?.aborted) throw abortError();
      console.warn('[capture] falling back to main-thread heuristic:', e);
      result = await heuristicOnMain();
    }
  }
  if (signal?.aborted) throw abortError();

  const model: VoxelModel = result.model;
  if (typeof document !== 'undefined') model.meta.thumbnail = makeThumbnail(img, result.mask, 255);
  onProgress?.({ stage: 'done', progress: 1, message: `Say hi to ${model.meta.name}!` });
  return { ...result, model, image: img };
}

export const photoToVoxel: PhotoToVoxel = async (image, opts) => (await photoToVoxelDetailed(image, opts)).model;

// ---------------------------------------------------------------------------
// touch-up session

export interface CutoutCandidate {
  id: string;
  method: string;
  /** Short UI label, e.g. "Smart cut", "Colour cut", "Centre cut", "Best of all". */
  label: string;
  /** 0..1; below ~0.25 the UI should nudge the player to check / touch up. */
  confidence: number;
  /** Plausibility flags: empty, tiny, full-frame, touches-3-borders, low-contrast, weak-edges, fragmented. */
  issues: string[];
  /** Cutout over a checkerboard, full frame, <= 240 px (PNG data URL). */
  preview: string;
}

export interface PrepareCutoutOptions {
  quality?: 'auto' | 'heuristic';
  onProgress?: (p: PipelineProgress) => void;
  signal?: AbortSignal;
  /** Dev/tuning: override ML model choices. */
  ml?: MlConfig;
  /** How many candidates to offer (1..3, default 3). */
  maxCandidates?: number;
  /** Dev/eval: keep the full segment result incl. raw per-method masks (`session.debug`). */
  debug?: boolean;
}

export interface CutoutSession {
  readonly width: number;
  readonly height: number;
  readonly candidates: CutoutCandidate[];
  readonly selected: number;
  readonly confidence: number;
  readonly edited: boolean;
  select(index: number): void;
  brush(x: number, y: number, radius: number, mode: 'add' | 'erase'): void;
  endStroke(): void;
  undo(): boolean;
  reset(): void;
  preview(opts?: { maxSize?: number; crop?: boolean }): string;
  crop(): { x: number; y: number; w: number; h: number } | null;
  toModel(opts?: { resolution?: number; name?: string }): Promise<VoxelModel>;
  /** Current mask, 0..1 at width x height (dev tools; do not mutate). */
  readonly mask: Float32Array;
  /** Dev/eval only (with `debug: true`): full segment result incl. raw per-method masks. */
  readonly debug?: SegmentResult;
  /** The ML cut came from the sharp cutter (IS-Net). */
  readonly sharp: boolean;
  /**
   * Re-cut with the sharp cutter (one-time 84 MB download on WebGPU + shader-f16). On success the
   * candidates are replaced and brush edits dropped; throws and keeps the current cut otherwise.
   */
  sharpen(opts?: { onProgress?: (p: PipelineProgress) => void; signal?: AbortSignal }): Promise<{ replacedEdits: boolean }>;
}

class Session implements CutoutSession {
  readonly width: number;
  readonly height: number;
  candidates: CutoutCandidate[] = [];
  selected = 0;
  edited = false;
  mask: Float32Array = new Float32Array(0);
  sharp = false;
  debug?: SegmentResult;
  private masks: Float32Array[] = [];
  private readonly max: number;
  private readonly img: Img;
  private undoStack: { mask: Float32Array; selected: number; edited: boolean }[] = [];
  private last: { x: number; y: number; mode: string } | null = null;

  constructor(img: Img, seg: SegmentResult, max: number, debug: boolean) {
    this.img = img;
    this.width = img.width; this.height = img.height;
    this.max = max;
    this.adopt(seg);
    if (debug) this.debug = seg;
  }

  private adopt(seg: SegmentResult) {
    const top = seg.candidates.slice(0, Math.max(1, Math.min(3, this.max)));
    this.masks = top.map((c) => Float32Array.from(c.mask, (v) => v / 255));
    this.candidates = top.map((c, i) => ({
      id: c.id, method: c.method, label: c.label, confidence: c.confidence, issues: c.issues,
      preview: renderCutout(this.img, this.masks[i], 1, { maxSize: 240, checker: true }),
    }));
    this.selected = 0;
    this.edited = false;
    this.mask = this.masks[0].slice();
    this.undoStack = [];
    this.last = null;
    this.sharp = /^ISNet/.test(seg.device ?? '');
  }

  async sharpen(opts: { onProgress?: (p: PipelineProgress) => void; signal?: AbortSignal } = {}): Promise<{ replacedEdits: boolean }> {
    const { signal, onProgress } = opts;
    if (signal?.aborted) throw abortError();
    const w = getWorker();
    if (!w) throw new Error('The sharper cutter needs a background worker');
    let seg: SegmentResult;
    try {
      seg = await callWorker<SegmentResult>(w, {
        type: 'segment', id: nextId++, width: this.width, height: this.height, pixels: this.img.pixels.slice(), quality: 'auto', ml: { segModel: 'sharp' },
      }, signal, onProgress);
    } catch (e) {
      restartWorker(); // cancelled or crashed: stop a download that may still be running
      throw e;
    }
    if (!/^ISNet/.test(seg.device ?? '')) {
      restartWorker();
      throw new Error(seg.fallbackReason || 'the sharper cutter could not run here');
    }
    if (signal?.aborted) throw abortError();
    const replacedEdits = this.edited;
    this.adopt(seg);
    return { replacedEdits };
  }

  get confidence() { return this.candidates[this.selected]?.confidence ?? 0; }

  private snapshot() {
    this.undoStack.push({ mask: this.mask.slice(), selected: this.selected, edited: this.edited });
    if (this.undoStack.length > 30) this.undoStack.shift();
  }

  select(index: number) {
    if (index < 0 || index >= this.masks.length) return;
    this.snapshot();
    this.selected = index;
    this.mask = this.masks[index].slice();
    this.edited = false;
    this.last = null;
  }

  brush(x: number, y: number, radius: number, mode: 'add' | 'erase') {
    const { width: w, height: h } = this;
    const px = x * w, py = y * h, r = Math.max(1, radius * Math.max(w, h));
    if (!this.last || this.last.mode !== mode) this.snapshot();
    const from = this.last && this.last.mode === mode ? this.last : { x: px, y: py };
    this.last = { x: px, y: py, mode };
    const x0 = Math.max(0, Math.floor(Math.min(from.x, px) - r - 1)), x1 = Math.min(w - 1, Math.ceil(Math.max(from.x, px) + r + 1));
    const y0 = Math.max(0, Math.floor(Math.min(from.y, py) - r - 1)), y1 = Math.min(h - 1, Math.ceil(Math.max(from.y, py) + r + 1));
    const dx = px - from.x, dy = py - from.y, len2 = dx * dx + dy * dy;
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      // distance from the stroke segment
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((xx + 0.5 - from.x) * dx + (yy + 0.5 - from.y) * dy) / len2)) : 0;
      const d = Math.hypot(xx + 0.5 - (from.x + t * dx), yy + 0.5 - (from.y + t * dy));
      const a = Math.max(0, Math.min(1, r - d + 0.5)); // 1-px soft edge
      if (a <= 0) continue;
      const i = xx + yy * w;
      this.mask[i] = mode === 'add' ? Math.max(this.mask[i], a) : Math.min(this.mask[i], 1 - a);
    }
    this.edited = true;
  }

  endStroke() { this.last = null; }

  undo(): boolean {
    const s = this.undoStack.pop();
    if (!s) return false;
    this.mask = s.mask; this.selected = s.selected; this.edited = s.edited; this.last = null;
    return true;
  }

  reset() { this.select(this.selected); }

  preview(opts: { maxSize?: number; crop?: boolean } = {}): string {
    return renderCutout(this.img, this.mask, 1, { maxSize: opts.maxSize ?? 512, crop: opts.crop, checker: true });
  }

  crop() {
    const b = maskBounds(this.mask, this.width, this.height);
    return b ? { x: b.x / this.width, y: b.y / this.height, w: b.w / this.width, h: b.h / this.height } : null;
  }

  async toModel(opts: { resolution?: number; name?: string } = {}): Promise<VoxelModel> {
    const resolution = Math.max(8, Math.min(48, Math.round(opts.resolution ?? 32)));
    const { width, height, pixels } = this.img;
    let mask = this.mask;
    let res;
    try {
      res = voxelize({ width, height, rgba: pixels, mask, resolution, name: opts.name });
    } catch (e) {
      if (!(e instanceof EmptyMaskError)) throw e;
      // Everything erased: fall back to the best candidate rather than failing.
      mask = this.masks[0];
      res = voxelize({ width, height, rgba: pixels, mask, resolution, name: opts.name });
    }
    res.model.meta.thumbnail = makeThumbnail(this.img, mask, 1);
    return res.model;
  }
}

/** Decode the photo and compute 1..3 alternative cutouts the player can pick from and touch up. */
export async function prepareCutout(image: Blob | HTMLImageElement | ImageBitmap, opts: PrepareCutoutOptions = {}): Promise<CutoutSession> {
  const { signal, onProgress } = opts;
  if (signal?.aborted) throw abortError();
  const quality = opts.quality ?? 'auto';
  onProgress?.({ stage: 'loading-image', progress: 0.01, message: 'Reading your photo' });
  const img = await decode(image);
  if (signal?.aborted) throw abortError();
  onProgress?.({ stage: 'loading-image', progress: 0.04, message: 'Got it!' });

  const onMain = async (): Promise<SegmentResult> => {
    const seg = await segmentCandidates(img, { quality: 'heuristic' }, (p) => onProgress?.(p), () => !!signal?.aborted, null)
      .catch((err) => { throw signal?.aborted ? abortError() : err; });
    return toSegmentResult(seg, img.width, img.height, opts.debug);
  };
  let seg: SegmentResult;
  const w = getWorker();
  if (!w) seg = await onMain();
  else {
    try {
      seg = await callWorker<SegmentResult>(w, {
        type: 'segment', id: nextId++, width: img.width, height: img.height, pixels: img.pixels.slice(), quality, ml: opts.ml, raw: opts.debug,
      }, signal, onProgress);
    } catch (e) {
      if ((e instanceof DOMException && e.name === 'AbortError') || signal?.aborted) throw abortError();
      console.warn('[capture] falling back to main-thread segmentation:', e);
      seg = await onMain();
    }
  }
  if (signal?.aborted) throw abortError();
  const s = new Session(img, seg, opts.maxCandidates ?? 3, !!opts.debug);
  onProgress?.({ stage: 'done', progress: 1, message: 'Is this your thing?' });
  return s;
}

// ---------------------------------------------------------------------------
// cutter warm-up + sharp cutter info

export interface CutterStatus {
  /** warmUpCapture() calls / warm-ups actually started (at most one per worker). */
  requests: number;
  starts: number;
  state: 'idle' | 'warming' | 'ready' | 'failed';
  device?: string;
  error?: string;
}
const status: CutterStatus = { requests: 0, starts: 0, state: 'idle' };
let warming: Promise<unknown> | null = null;
let info: Promise<CutterInfo | null> | null = null;

function forgetWorkerState() {
  warming = null;
  info = null;
  if (status.state === 'warming') status.state = 'idle';
}

/** Warm-up state, for tests and the dev harness. */
export function cutterStatus(): Readonly<CutterStatus> { return { ...status }; }

/**
 * The player opened the camera / photo picker: download and start the cutter in the worker now
 * (runtime + model, no inference), so the first cut-out is near-instant. Runs at most once per
 * worker; a photo that arrives mid-way waits on the same download and shows its real progress.
 * `sharp`: the player chose the sharp cutter before (it is used only if it is still cached).
 */
export function warmUpCapture(opts: { sharp?: boolean } = {}): void {
  status.requests++;
  if (warming) return;
  const w = getWorker();
  if (!w) return;
  status.starts++;
  status.state = 'warming';
  const ml: MlConfig | undefined = opts.sharp ? { segModel: 'sharp-if-cached' } : undefined;
  const p = ask<{ ok: boolean; device?: string; error?: string }>(w, { type: 'warm', id: nextId++, ml });
  warming = p;
  p.then((r) => {
    if (warming !== p) return;
    status.state = r.ok ? 'ready' : 'failed';
    status.device = r.device;
    status.error = r.error;
    if (!r.ok) console.info('[capture] warm-up failed (the photo will retry):', r.error);
  }, () => { /* worker restarted */ });
}

/** Can this device use the sharp cutter (WebGPU + shader-f16), and is it downloaded already? */
export function cutterInfo(): Promise<CutterInfo | null> {
  if (info) return info;
  const w = getWorker();
  if (!w) return Promise.resolve(null);
  const p = ask<CutterInfo>(w, { type: 'info', id: nextId++ }).catch(() => null);
  info = p;
  return p;
}
