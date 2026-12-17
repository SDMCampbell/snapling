/**
 * Pipeline orchestration shared by the worker (ML + heuristic) and the main-thread fallback
 * (heuristic only). DOM-free.
 */
import type { PipelineProgress } from '../core/contracts';
import { voxelize, EmptyMaskError } from '../voxel/voxelize';
import { segmentHeuristic } from './heuristic';
import type { MlConfig, RunRequest, RunResult } from './protocol';

export interface MlOutput {
  /** Subject probability 0..1 per pixel. */
  mask: Float32Array;
  /** Relative inverse depth per pixel (larger = closer), or null. */
  depth: Float32Array | null;
  device: string;
  timings?: Record<string, number>;
}

/** Implemented by ml.ts (worker only). Emits its own loading/segmenting/depth progress. */
export type MlRunner = (
  img: { width: number; height: number; pixels: Uint8ClampedArray },
  cfg: MlConfig,
  emit: (p: PipelineProgress) => void,
  check: () => void,
) => Promise<MlOutput>;

export class AbortedError extends Error {
  constructor() { super('Aborted'); this.name = 'AbortError'; }
}

/** Downscale RGBA (box filter) so the longest side is <= maxSide. */
export function downscaleRgba(src: Uint8ClampedArray, w: number, h: number, maxSide: number): { pixels: Uint8ClampedArray; width: number; height: number } {
  const s = maxSide / Math.max(w, h);
  if (s >= 1) return { pixels: src, width: w, height: h };
  const W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(h * s));
  const out = new Uint8ClampedArray(W * H * 4);
  const acc = new Float64Array(W * H * 5);
  for (let y = 0; y < h; y++) {
    const Y = Math.min(H - 1, Math.floor(y * s));
    for (let x = 0; x < w; x++) {
      const X = Math.min(W - 1, Math.floor(x * s));
      const i = (x + y * w) * 4, o = (X + Y * W) * 5;
      acc[o] += src[i]; acc[o + 1] += src[i + 1]; acc[o + 2] += src[i + 2]; acc[o + 3] += src[i + 3]; acc[o + 4]++;
    }
  }
  for (let i = 0; i < W * H; i++) {
    const n = acc[i * 5 + 4] || 1;
    out[i * 4] = acc[i * 5] / n; out[i * 4 + 1] = acc[i * 5 + 1] / n; out[i * 4 + 2] = acc[i * 5 + 2] / n; out[i * 4 + 3] = acc[i * 5 + 3] / n;
  }
  return { pixels: out, width: W, height: H };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export async function runPipeline(
  req: RunRequest,
  emit: (p: PipelineProgress) => void,
  isCancelled: () => boolean,
  ml: MlRunner | null,
): Promise<RunResult> {
  const check = () => { if (isCancelled()) throw new AbortedError(); };
  const timings: Record<string, number> = {};
  const t0 = now();
  let fallbackReason: string | undefined;
  let out: MlOutput | null = null;
  const img = { width: req.width, height: req.height, pixels: req.pixels };

  if (req.quality !== 'heuristic' && ml) {
    try {
      out = await ml(img, req.ml ?? {}, emit, check);
      timings.ml = now() - t0;
      Object.assign(timings, out.timings ?? {});
      // Sanity: an ML mask that's empty or the whole frame is useless -> heuristic.
      let area = 0;
      for (let i = 0; i < out.mask.length; i++) area += out.mask[i] > 0.5 ? 1 : 0;
      const frac = area / out.mask.length;
      if (frac < 0.004) { fallbackReason = 'ML found no subject'; out = { ...out, mask: new Float32Array(0) }; }
    } catch (e) {
      if (e instanceof AbortedError) throw e;
      fallbackReason = e instanceof Error ? e.message : String(e);
      out = null;
    }
  } else if (req.quality !== 'heuristic') {
    fallbackReason = 'ML unavailable';
  } else {
    fallbackReason = 'heuristic requested';
  }
  check();

  let path: 'ml' | 'heuristic' = 'ml';
  let work = img;
  let mask: Float32Array;
  let depth: Float32Array | null = null;
  if (out && out.mask.length === img.width * img.height) {
    mask = out.mask;
    depth = out.depth;
  } else {
    path = 'heuristic';
    if (out && out.depth) depth = null; // depth alone isn't worth keeping without a matching mask
    emit({ stage: 'segmenting', progress: 0.5, message: 'Finding the subject (offline mode)' });
    const t1 = now();
    work = downscaleRgba(img.pixels, img.width, img.height, 320);
    mask = segmentHeuristic(work.pixels, work.width, work.height, { check });
    timings.heuristicSegment = now() - t1;
    emit({ stage: 'estimating-depth', progress: 0.72, message: 'Imagining the back side' });
  }
  check();

  emit({ stage: 'voxelizing', progress: 0.86, message: 'Building voxels' });
  const t2 = now();
  let result;
  try {
    result = voxelize({
      width: work.width, height: work.height, rgba: work.pixels, mask, depth,
      resolution: req.resolution,
    });
  } catch (e) {
    if (!(e instanceof EmptyMaskError) || path === 'heuristic') {
      if (path === 'heuristic') {
        // Last resort: centered ellipse so the player always gets a creature.
        const m = new Float32Array(work.width * work.height);
        for (let y = 0; y < work.height; y++) for (let x = 0; x < work.width; x++) {
          const nx = (x / work.width - 0.5) / 0.32, ny = (y / work.height - 0.5) / 0.38;
          m[x + y * work.width] = nx * nx + ny * ny < 1 ? 1 : 0;
        }
        mask = m; depth = null;
        result = voxelize({ width: work.width, height: work.height, rgba: work.pixels, mask, resolution: req.resolution });
      } else throw e;
    } else {
      // ML mask was unusable after cleanup: redo with the heuristic.
      path = 'heuristic';
      fallbackReason = 'ML mask unusable';
      work = downscaleRgba(img.pixels, img.width, img.height, 320);
      mask = segmentHeuristic(work.pixels, work.width, work.height, { check });
      depth = null;
      result = voxelize({ width: work.width, height: work.height, rgba: work.pixels, mask, resolution: req.resolution });
    }
  }
  timings.voxelize = now() - t2;
  timings.total = now() - t0;

  const m8 = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) m8[i] = Math.round(Math.min(1, Math.max(0, mask[i])) * 255);
  let d8: Uint8Array | null = null;
  if (depth) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < depth.length; i++) { if (depth[i] < lo) lo = depth[i]; if (depth[i] > hi) hi = depth[i]; }
    d8 = new Uint8Array(depth.length);
    const k = hi > lo ? 255 / (hi - lo) : 0;
    for (let i = 0; i < depth.length; i++) d8[i] = (depth[i] - lo) * k;
  }
  return {
    model: result.model, crop: result.crop, maskSize: { width: work.width, height: work.height },
    mask: m8, depth: d8, path, fallbackReason, timings, device: out?.device,
  };
}
