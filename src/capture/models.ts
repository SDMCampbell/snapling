/**
 * Which cut-out model runs where (pure, DOM-free, no transformers.js import, so it is unit-tested
 * and the worker can answer "can this device use the sharp cutter?" without loading the ML stack).
 *
 * Default ('auto') is the small U^2-Net-p everywhere (4.4 MB, Apache-2.0): a first photo costs about
 * 9 MB with the ONNX runtime. The sharp cutter (IS-Net fp16, 84 MB, AGPL-3.0 per its model card) is
 * only fetched when the player opts in ("Sharper cut-out" on the check step), and only offered on
 * WebGPU with shader-f16, where it runs in ~0.2 s. Once downloaded, 'sharp-if-cached' keeps using it.
 * Sizes are MiB as transferred (what the player's data plan sees), labelled "MB" in the UI.
 */
import type { MlConfig } from './protocol';

export const LIGHT_MODEL = 'BritishWerewolf/U-2-Netp';
export const SHARP_MODEL = 'onnx-community/ISNet-ONNX';

/** ONNX Runtime web (asyncify wasm from jsDelivr), compressed transfer size, MiB: 4.5 to 5.3 depending on the encoding jsDelivr serves; Content-Length wins when known. */
export const RUNTIME_MB = 4.5;
/** Uncompressed size of that wasm (onnxruntime-web 1.31), to turn streamed bytes into transfer bytes. */
export const RUNTIME_RAW_BYTES = 26_861_777;

export interface ModelInfo {
  /** 'pipeline' = transformers.js background-removal pipeline; 'u2net' = manual pre/post. */
  kind: 'pipeline' | 'u2net';
  /** MiB per dtype, for progress messages and the opt-in offer. */
  mb: Record<string, number>;
  /** dtype on WebGPU with shader-f16 / everywhere else. */
  dtype: { gpu: string; cpu: string };
  config?: Record<string, unknown>;
}

export const MODELS: Record<string, ModelInfo> = {
  'BritishWerewolf/U-2-Netp': { kind: 'u2net', mb: { fp32: 4.4 }, dtype: { gpu: 'fp32', cpu: 'fp32' }, config: { model_type: 'isnet' } },
  'onnx-community/ISNet-ONNX': { kind: 'pipeline', mb: { fp16: 84, q8: 42, fp32: 168 }, dtype: { gpu: 'fp16', cpu: 'q8' } },
  'briaai/RMBG-1.4': { kind: 'pipeline', mb: { fp16: 84, q8: 42, fp32: 168 }, dtype: { gpu: 'fp16', cpu: 'q8' }, config: { model_type: 'isnet' } },
  'onnx-community/ormbg-ONNX': { kind: 'pipeline', mb: { fp16: 84, q8: 42, fp32: 168 }, dtype: { gpu: 'fp16', cpu: 'q8' } },
};
const UNKNOWN: ModelInfo = { kind: 'pipeline', mb: {}, dtype: { gpu: 'fp16', cpu: 'q8' } };

export interface GpuInfo { ok: boolean; f16: boolean }

/** The sharp cutter is only worth offering where it is fast: WebGPU with shader-f16. */
export const sharpSupported = (gpu: GpuInfo): boolean => gpu.ok && gpu.f16;

export interface ModelChoice {
  id: string;
  info: ModelInfo;
  device: 'webgpu' | 'wasm';
  dtype: string;
  /** Download size of the model file(s), MiB (estimate until the real byte totals arrive). */
  mb: number;
  sharp: boolean;
}

/**
 * segModel: 'auto' (default) = small model; 'sharp' = IS-Net fp16 when sharpSupported (else small);
 * 'sharp-if-cached' = IS-Net only if it is already downloaded (`sharpCached`), else small;
 * any other value = that Hugging Face model id (dev harness / eval).
 */
export function chooseModel(cfg: MlConfig, gpu: GpuInfo, sharpCached = false): ModelChoice {
  const req = cfg.segModel ?? 'auto';
  const forcedWasm = cfg.device === 'wasm' || cfg.segDevice === 'wasm';
  let id: string;
  if (req === 'auto') id = LIGHT_MODEL;
  else if (req === 'sharp') id = sharpSupported(gpu) && !forcedWasm ? SHARP_MODEL : LIGHT_MODEL;
  else if (req === 'sharp-if-cached') id = sharpSupported(gpu) && !forcedWasm && sharpCached ? SHARP_MODEL : LIGHT_MODEL;
  else id = req;
  const info = MODELS[id] ?? UNKNOWN;
  const want = cfg.segDevice ?? cfg.device ?? 'auto';
  // IS-Net q8 is slow everywhere (~5 s desktop); fp16 on WebGPU is ~0.2 s. U2-Netp is small enough for either.
  const useGpu = want === 'webgpu' ? gpu.ok : want === 'wasm' ? false : gpu.ok && (info.kind === 'u2net' || gpu.f16);
  const dtype = cfg.segDtype ?? (useGpu && gpu.f16 ? info.dtype.gpu : info.dtype.cpu);
  return { id, info, device: useGpu ? 'webgpu' : 'wasm', dtype, mb: info.mb[dtype] ?? 30, sharp: id === SHARP_MODEL };
}

/** File name transformers.js fetches for a dtype (onnx/model{suffix}.onnx). */
export function modelFileName(dtype: string): string {
  const suffix: Record<string, string> = { fp32: '', fp16: '_fp16', q8: '_quantized', int8: '_int8', uint8: '_uint8', q4: '_q4', q4f16: '_q4f16', bnb4: '_bnb4' };
  return `model${suffix[dtype] ?? `_${dtype}`}.onnx`;
}

/** Megabytes for people: one decimal under 10, whole numbers above. */
export function fmtMB(mib: number): string {
  return mib < 10 ? mib.toFixed(1) : String(Math.round(mib));
}

/**
 * Download progress over the files one load needs. `files` are the byte counts seen so far (MiB);
 * `expectMB` the size we expect in total. Totals reported by the network win once they are known
 * (they can only grow the estimate for files we have seen).
 */
export function downloadProgress(files: { loaded: number; total: number }[], expectMB: number): { loadedMB: number; totalMB: number; frac: number } {
  let l = 0, t = 0;
  for (const f of files) { l += f.loaded; t += f.total; }
  const total = Math.max(t, expectMB);
  return { loadedMB: l, totalMB: total, frac: total > 0 ? Math.min(1, l / total) : 1 };
}

/** What the check step needs to decide whether to offer the sharp cutter. */
export interface CutterInfo {
  /** WebGPU + shader-f16 in the capture worker. */
  sharpSupported: boolean;
  /** IS-Net is already in the browser's model cache (no download needed). */
  sharpCached: boolean;
  /** Download size of the sharp cutter, MiB. */
  sharpMB: number;
}

// ---- device + cache probes (browser/worker only; no ML stack needed) ----------------------------

let gpuInfo: Promise<GpuInfo> | null = null;
export function detectGpu(): Promise<GpuInfo> {
  if (!gpuInfo) {
    gpuInfo = (async () => {
      try {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
        if (!gpu) return { ok: false, f16: false };
        const adapter = await gpu.requestAdapter();
        if (!adapter) return { ok: false, f16: false };
        return { ok: true, f16: adapter.features.has('shader-f16') };
      } catch {
        return { ok: false, f16: false };
      }
    })();
  }
  return gpuInfo;
}

/** transformers.js's Cache API bucket (env.cacheKey default). */
const HF_CACHE = 'transformers-cache';

/** Is this choice's model file already in the browser's model cache? */
export async function isModelCached(c: Pick<ModelChoice, 'id' | 'dtype'>): Promise<boolean> {
  try {
    if (typeof caches === 'undefined') return false;
    const cache = await caches.open(HF_CACHE);
    const file = `/onnx/${modelFileName(c.dtype)}`;
    const prefix = `/${c.id}/resolve/`;
    return (await cache.keys()).some((r) => { const u = new URL(r.url); return u.pathname.startsWith(prefix) && u.pathname.endsWith(file); });
  } catch {
    return false;
  }
}
