/**
 * On-device ML (transformers.js 4.x), worker only:
 *   segmentation: onnx-community/ISNet-ONNX (IS-Net / DIS general use), q8, 44 MB, run at 512x512
 *                 instead of 1024 (the voxel grid is <= 48 cells, so fine edges don't matter)
 *   depth:        onnx-community/depth-anything-v2-small, q4f16 (19 MB) on WebGPU with shader-f16,
 *                 q8 (27 MB) otherwise, run at 378px instead of 518.
 * Pipelines are cached in module scope, so only the first run downloads / compiles; the model
 * files themselves are cached by transformers.js in the browser Cache API (works offline after).
 */
import { pipeline, env, RawImage } from '@huggingface/transformers';
import type { PipelineProgress } from '../core/contracts';
import type { MlConfig } from './protocol';
import type { MlOutput, MlRunner } from './core';

env.allowLocalModels = false;
env.useBrowserCache = true;

export const ML_DEFAULTS: Required<Omit<MlConfig, 'segDtype' | 'depthDtype' | 'segDevice'>> & Pick<MlConfig, 'segDtype' | 'depthDtype' | 'segDevice'> = {
  device: 'auto',
  segModel: 'onnx-community/ISNet-ONNX',
  segDtype: undefined, // decided per device
  segDevice: undefined,
  segSize: 0, // 0 = model native (IS-Net graphs have a fixed 1024x1024 input)
  depthModel: 'onnx-community/depth-anything-v2-small',
  depthDtype: undefined,
  depthSize: 378,
  noDepth: false,
};

/** Approximate download sizes (MB) for progress messages, by model + dtype. */
const SIZES_MB: Record<string, number> = {
  'briaai/RMBG-1.4:q8': 44, 'briaai/RMBG-1.4:fp16': 88, 'briaai/RMBG-1.4:fp32': 176,
  'onnx-community/ISNet-ONNX:q8': 44, 'onnx-community/ISNet-ONNX:fp16': 88,
  'onnx-community/ormbg-ONNX:q8': 44, 'onnx-community/ormbg-ONNX:fp16': 88,
  'Xenova/modnet:q8': 7, 'Xenova/modnet:fp16': 13, 'Xenova/modnet:fp32': 26,
  'onnx-community/depth-anything-v2-small:q4f16': 19, 'onnx-community/depth-anything-v2-small:q8': 27,
  'onnx-community/depth-anything-v2-small:q4': 27, 'onnx-community/depth-anything-v2-small:fp16': 50,
  'onnx-community/depth-anything-v2-small:fp32': 99,
};
const sizeOf = (model: string, dtype: string) => SIZES_MB[`${model}:${dtype}`] ?? 30;

/**
 * Config overrides for repos whose config.json transformers.js v4 can't map to a model class.
 * RMBG-1.4 is an IS-Net but declares a Segformer model_type.
 */
const CONFIG_OVERRIDES: Record<string, Record<string, unknown>> = {
  'briaai/RMBG-1.4': { model_type: 'isnet' },
};

type AnyPipe = ((...args: unknown[]) => Promise<unknown>) & { processor?: { image_processor?: { size?: unknown } }; dispose?: () => Promise<void> };
const cache = new Map<string, Promise<AnyPipe>>();

let gpuInfo: Promise<{ ok: boolean; f16: boolean }> | null = null;
function detectGpu(): Promise<{ ok: boolean; f16: boolean }> {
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

interface LoadPlan { task: 'background-removal' | 'depth-estimation'; model: string; dtype: string; device: 'webgpu' | 'wasm'; mb: number }

function load(plan: LoadPlan, onBytes: (file: string, loaded: number, total: number) => void): Promise<AnyPipe> {
  const key = `${plan.task}|${plan.model}|${plan.dtype}|${plan.device}`;
  let p = cache.get(key);
  if (!p) {
    const config = CONFIG_OVERRIDES[plan.model];
    p = pipeline(plan.task, plan.model, {
      ...(config ? { config: config as never } : {}),
      device: plan.device,
      dtype: plan.dtype as never,
      progress_callback: (info: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (info.status === 'progress' && info.file && info.total) onBytes(`${plan.model}/${info.file}`, info.loaded ?? 0, info.total);
      },
    }) as unknown as Promise<AnyPipe>;
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

export const runMl: MlRunner = async (img, cfgIn, emit, check) => {
  const cfg = { ...ML_DEFAULTS, ...cfgIn };
  const gpu = await detectGpu();
  // Tiers (measured on desktop Chrome, warm): WebGPU + shader-f16: seg fp16 ~0.2 s, depth q4f16
  // ~0.05 s. Quantized (q8) IS-Net is ~5-7 s on both WebGPU and WASM, so without f16 everything
  // runs q8 on WASM (smaller download, predictable).
  const fast = cfg.device !== 'wasm' && gpu.ok && gpu.f16;
  const device: 'webgpu' | 'wasm' = cfg.device === 'wasm' ? 'wasm' : cfg.device === 'webgpu' ? 'webgpu' : fast ? 'webgpu' : 'wasm';
  const segDevice = cfg.segDevice ?? device;
  const segDtype = cfg.segDtype ?? (segDevice === 'webgpu' && gpu.f16 ? 'fp16' : 'q8');
  const depthDtype = cfg.depthDtype ?? (device === 'webgpu' && gpu.f16 ? 'q4f16' : 'q8');
  const plans: LoadPlan[] = [{ task: 'background-removal', model: cfg.segModel, dtype: segDtype, device: segDevice, mb: sizeOf(cfg.segModel, segDtype) }];
  if (!cfg.noDepth) plans.push({ task: 'depth-estimation', model: cfg.depthModel, dtype: depthDtype, device, mb: sizeOf(cfg.depthModel, depthDtype) });
  const totalMb = plans.reduce((s, p) => s + p.mb, 0);

  // ---- load (download on first run) with byte progress + a stall watchdog --------------------
  const files = new Map<string, { loaded: number; total: number }>();
  let lastBytes = Date.now();
  let downloading = false;
  let lastEmit = 0;
  const onBytes = (file: string, loaded: number, total: number) => {
    files.set(file, { loaded, total });
    lastBytes = Date.now();
    downloading = true;
    if (lastBytes - lastEmit < 150) return;
    lastEmit = lastBytes;
    let l = 0, t = 0;
    for (const f of files.values()) { l += f.loaded; t += f.total; }
    const expected = Math.max(t, totalMb * 1e6);
    const frac = Math.min(1, l / expected);
    emit({
      stage: 'loading-models', progress: 0.05 + 0.35 * frac,
      message: `Downloading brains (${(l / 1e6).toFixed(0)} / ${Math.round(expected / 1e6)} MB, one-time)`,
    });
  };
  emit({ stage: 'loading-models', progress: 0.05, message: `Waking up the brains (${totalMb} MB on first run)` });
  const loads = plans.map((p) => load(p, onBytes));
  const watchdog = new Promise<never>((_, reject) => {
    const iv = setInterval(() => {
      if (downloading && Date.now() - lastBytes > 45000) { clearInterval(iv); reject(new Error('model download stalled')); }
    }, 1000);
    Promise.allSettled(loads).then(() => clearInterval(iv));
  });
  const tLoad = performance.now();
  const pipes = await Promise.race([Promise.all(loads), watchdog]);
  const timings: Record<string, number> = { load: performance.now() - tLoad };
  check();

  const raw = new RawImage(img.pixels, img.width, img.height, 4);

  // ---- segmentation --------------------------------------------------------------------------
  emit({ stage: 'segmenting', progress: 0.45, message: 'Cutting out your thing' });
  const seg = pipes[0];
  const ip = seg.processor?.image_processor;
  if (ip && cfg.segSize) ip.size = { width: cfg.segSize, height: cfg.segSize };
  let t = performance.now();
  const cut = (await seg(raw)) as RawImage;
  timings.segment = performance.now() - t;
  check();
  const N = img.width * img.height;
  const mask = new Float32Array(N);
  const ch = cut.channels;
  if (cut.width === img.width && cut.height === img.height) {
    for (let i = 0; i < N; i++) mask[i] = cut.data[i * ch + ch - 1] / 255;
  } else {
    const resized = await cut.resize(img.width, img.height);
    for (let i = 0; i < N; i++) mask[i] = resized.data[i * resized.channels + resized.channels - 1] / 255;
  }

  // ---- depth ---------------------------------------------------------------------------------
  let depth: Float32Array | null = null;
  if (pipes[1]) {
    emit({ stage: 'estimating-depth', progress: 0.62, message: 'Guessing how chunky it is' });
    const dp = pipes[1];
    const dip = dp.processor?.image_processor;
    if (dip && cfg.depthSize) dip.size = { width: cfg.depthSize, height: cfg.depthSize };
    t = performance.now();
    const out = (await dp(raw)) as { predicted_depth: { data: Float32Array; dims: number[] } };
    timings.depth = performance.now() - t;
    check();
    const pd = out.predicted_depth;
    const [dh, dw] = pd.dims.slice(-2);
    if (dh === img.height && dw === img.width) depth = Float32Array.from(pd.data);
    else {
      depth = new Float32Array(N);
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        depth[x + y * img.width] = pd.data[Math.min(dw - 1, Math.floor((x * dw) / img.width)) + Math.min(dh - 1, Math.floor((y * dh) / img.height)) * dw];
      }
    }
  }
  const result: MlOutput = { mask, depth, timings, device: `seg:${segDevice}/${segDtype}${pipes[1] ? ` depth:${device}/${depthDtype}` : ''}` };
  return result;
};

export type { PipelineProgress };
