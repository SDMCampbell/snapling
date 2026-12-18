/**
 * Pipeline orchestration shared by the worker (ML + heuristic) and the main-thread fallback
 * (heuristic only). DOM-free. segmentCandidates -> ranked cutouts; runPipeline -> best one -> pixels.
 */
import type { PipelineProgress } from '../core/contracts';
import { voxelize, EmptyMaskError } from '../voxel/voxelize';
import { segmentHeuristic } from './heuristic';
import { buildCandidates, type Candidate, type RawMask } from './cutout';
import type { MlConfig, RunRequest, RunResult, SegmentResult } from './protocol';

export interface MlOutput {
  /** Subject probability 0..1 per pixel. */
  mask: Float32Array;
  device: string;
  timings?: Record<string, number>;
}

/** Implemented by ml.ts (worker only). Emits its own loading/segmenting progress. */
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

/** Bilinear resample of a w x h float map to W x H. */
export function resampleMask(src: Float32Array, w: number, h: number, W: number, H: number): Float32Array {
  if (w === W && h === H) return src;
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / H - 0.5)), y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / W - 0.5)), x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      out[x + y * W] = (src[x0 + y0 * w] * (1 - tx) + src[x1 + y0 * w] * tx) * (1 - ty) + (src[x0 + y1 * w] * (1 - tx) + src[x1 + y1 * w] * tx) * ty;
    }
  }
  return out;
}

export interface SegmentOutput {
  candidates: Candidate[];
  /** Raw (unrefined) masks per method, for evaluation tools. */
  raws: RawMask[];
  timings: Record<string, number>;
  device?: string;
  fallbackReason?: string;
}

const ML_LABEL = 'Smart cut';

/**
 * Segment with every available method (ML models, heuristic colour segmentation, centre GrabCut)
 * and return refined, scored candidates, best first. Never throws except on cancel.
 */
export async function segmentCandidates(
  img: { width: number; height: number; pixels: Uint8ClampedArray },
  opts: { quality: 'auto' | 'heuristic'; ml?: MlConfig },
  emit: (p: PipelineProgress) => void,
  isCancelled: () => boolean,
  ml: MlRunner | null,
): Promise<SegmentOutput> {
  const check = () => { if (isCancelled()) throw new AbortedError(); };
  const timings: Record<string, number> = {};
  const raws: RawMask[] = [];
  let fallbackReason: string | undefined, device: string | undefined;
  const t0 = now();
  if (opts.quality !== 'heuristic' && ml) {
    const models = [opts.ml?.segModel, ...(opts.ml?.extraModels ?? [])].filter((m, i) => i === 0 || m) as (string | undefined)[];
    for (const model of models) {
      try {
        const out = await ml(img, { ...opts.ml, segModel: model }, emit, check);
        device = device ?? out.device;
        for (const [k, v] of Object.entries(out.timings ?? {})) timings[`${raws.length ? 'ml2' : 'ml'}.${k}`] = v;
        raws.push({ method: 'ml', label: raws.length ? `${ML_LABEL} (${out.device.split(' ')[0]})` : ML_LABEL, soft: out.mask, detail: out.device });
      } catch (e) {
        if (e instanceof AbortedError) throw e;
        fallbackReason = e instanceof Error ? e.message : String(e);
      }
    }
  } else {
    fallbackReason = opts.quality === 'heuristic' ? 'heuristic requested' : 'ML unavailable';
  }
  timings.ml = now() - t0;
  check();

  emit({ stage: 'segmenting', progress: 0.6, message: raws.length ? 'Double-checking the cut' : 'Finding the subject (offline mode)' });
  const t1 = now();
  const small = downscaleRgba(img.pixels, img.width, img.height, 320);
  const hm = segmentHeuristic(small.pixels, small.width, small.height, { check });
  raws.push({ method: 'heuristic', label: 'Colour cut', soft: resampleMask(hm, small.width, small.height, img.width, img.height) });
  timings.heuristic = now() - t1;
  check();

  const t2 = now();
  const candidates = buildCandidates(raws, img.pixels, img.width, img.height, { check, grabcut: true, fuse: true });
  timings.candidates = now() - t2;
  return { candidates, raws, timings, device, fallbackReason };
}

export async function runPipeline(
  req: RunRequest,
  emit: (p: PipelineProgress) => void,
  isCancelled: () => boolean,
  ml: MlRunner | null,
): Promise<RunResult> {
  const t0 = now();
  const img = { width: req.width, height: req.height, pixels: req.pixels };
  const seg = await segmentCandidates(img, { quality: req.quality, ml: req.ml }, emit, isCancelled, ml);
  if (isCancelled()) throw new AbortedError();

  emit({ stage: 'voxelizing', progress: 0.85, message: 'Pixelating' });
  const t2 = now();
  let result: ReturnType<typeof voxelize> | null = null;
  let chosen: Candidate | undefined;
  for (const c of seg.candidates) {
    try { result = voxelize({ width: img.width, height: img.height, rgba: img.pixels, mask: c.mask, resolution: req.resolution }); chosen = c; break; }
    catch (e) { if (!(e instanceof EmptyMaskError)) throw e; }
  }
  let mask: Float32Array;
  if (!result || !chosen) {
    // Last resort: centered ellipse so the player always gets a creature.
    mask = new Float32Array(img.width * img.height);
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const nx = (x / img.width - 0.5) / 0.32, ny = (y / img.height - 0.5) / 0.38;
      mask[x + y * img.width] = nx * nx + ny * ny < 1 ? 1 : 0;
    }
    result = voxelize({ width: img.width, height: img.height, rgba: img.pixels, mask, resolution: req.resolution });
  } else mask = chosen.mask;
  const timings = { ...seg.timings, voxelize: now() - t2, total: now() - t0 };

  const m8 = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) m8[i] = Math.round(Math.min(1, Math.max(0, mask[i])) * 255);
  const path: 'ml' | 'heuristic' = chosen && (chosen.method === 'ml' || chosen.method === 'ml-color' || ((chosen.method === 'fused' || chosen.method === 'expand') && seg.raws.some((r) => r.method === 'ml'))) ? 'ml' : 'heuristic';
  return {
    model: result.model, crop: result.crop, maskSize: { width: img.width, height: img.height },
    mask: m8, path, fallbackReason: seg.fallbackReason, timings, device: seg.device,
    method: chosen?.method ?? 'fallback', confidence: chosen?.confidence ?? 0,
    candidates: seg.candidates.map((c) => ({ id: c.id, method: c.method, label: c.label, confidence: c.confidence, issues: c.issues })),
  };
}

const to8 = (m: Float32Array) => { const o = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) o[i] = Math.round(Math.min(1, Math.max(0, m[i])) * 255); return o; };

/** Transferable form of a SegmentOutput (masks as 0..255). */
export function toSegmentResult(seg: SegmentOutput, width: number, height: number, withRaw = false): SegmentResult {
  return {
    width, height, timings: seg.timings, device: seg.device, fallbackReason: seg.fallbackReason,
    candidates: seg.candidates.map((c) => ({
      id: c.id, method: c.method, label: c.label, confidence: c.confidence, issues: c.issues,
      agreement: c.agreement, detail: c.detail, stats: { ...c.stats }, mask: to8(c.mask),
    })),
    raws: withRaw ? seg.raws.map((r) => ({ method: r.method, label: r.label, detail: r.detail, mask: to8(r.soft) })) : undefined,
  };
}
