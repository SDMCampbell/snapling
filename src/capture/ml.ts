/**
 * On-device subject segmentation (transformers.js 4.x), worker only. 2D needs no depth model.
 *
 * Models (pick with MlConfig.segModel; default 'auto' = IS-Net fp16 on WebGPU+f16, else U^2-Net-p):
 *   - 'BritishWerewolf/U-2-Netp'   U^2-Net-p salient-object model, 4.6 MB fp32, Apache-2.0.
 *       Not a transformers.js model type, so it is loaded as a generic single-session model and
 *       pre/post-processed here (320x320 input, ImageNet normalisation, sigmoid map output).
 *   - 'onnx-community/ISNet-ONNX'   IS-Net (DIS general use), fp16 88 MB / q8 44 MB. HF card: AGPL-3.0.
 *   - 'briaai/RMBG-1.4'             IS-Net trained by BRIA, same sizes; non-commercial licence.
 *   - 'onnx-community/ormbg-ONNX'   IS-Net, Apache-2.0, weaker on non-human subjects.
 * Models are cached in module scope; model files are cached by transformers.js in the browser
 * Cache API (works offline after the first run).
 */
import { pipeline, env, RawImage, AutoModel, Tensor } from '@huggingface/transformers';
import type { MlConfig } from './protocol';
import type { MlOutput, MlRunner } from './core';

env.allowLocalModels = false;
env.useBrowserCache = true;

export const ML_DEFAULTS = {
  device: 'auto' as NonNullable<MlConfig['device']>,
  /**
   * 'auto': IS-Net fp16 (88 MB, best cutouts on the photo-like set) when WebGPU with shader-f16 is
   * available (~0.2 s per photo on a desktop GPU); otherwise U^2-Net-p (4.6 MB), which is fast
   * enough on WASM. See src/capture/dev/eval.mjs for the comparison.
   */
  segModel: 'auto',
};
const QUALITY_MODEL = 'onnx-community/ISNet-ONNX';
const LIGHT_MODEL = 'BritishWerewolf/U-2-Netp';

interface ModelInfo {
  /** 'pipeline' = transformers.js background-removal pipeline; 'u2net' = manual pre/post. */
  kind: 'pipeline' | 'u2net';
  /** MB per dtype, for progress messages. */
  mb: Record<string, number>;
  /** dtype on WebGPU with shader-f16 / everywhere else. */
  dtype: { gpu: string; cpu: string };
  config?: Record<string, unknown>;
}

const MODELS: Record<string, ModelInfo> = {
  'BritishWerewolf/U-2-Netp': { kind: 'u2net', mb: { fp32: 4.6 }, dtype: { gpu: 'fp32', cpu: 'fp32' }, config: { model_type: 'isnet' } },
  'onnx-community/ISNet-ONNX': { kind: 'pipeline', mb: { fp16: 88, q8: 44, fp32: 176 }, dtype: { gpu: 'fp16', cpu: 'q8' } },
  'briaai/RMBG-1.4': { kind: 'pipeline', mb: { fp16: 88, q8: 44, fp32: 176 }, dtype: { gpu: 'fp16', cpu: 'q8' }, config: { model_type: 'isnet' } },
  'onnx-community/ormbg-ONNX': { kind: 'pipeline', mb: { fp16: 88, q8: 44, fp32: 176 }, dtype: { gpu: 'fp16', cpu: 'q8' } },
};

type AnyModel = (...args: unknown[]) => Promise<unknown>;
const cache = new Map<string, Promise<AnyModel>>();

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

function load(id: string, info: ModelInfo, dtype: string, device: 'webgpu' | 'wasm', onBytes: (file: string, loaded: number, total: number) => void): Promise<AnyModel> {
  const key = `${id}|${dtype}|${device}`;
  let p = cache.get(key);
  if (!p) {
    const opts = {
      ...(info.config ? { config: info.config as never } : {}),
      device,
      dtype: dtype as never,
      progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status === 'progress' && e.file && e.total) onBytes(`${id}/${e.file}`, e.loaded ?? 0, e.total);
      },
    };
    p = (info.kind === 'pipeline'
      ? pipeline('background-removal', id, opts)
      : AutoModel.from_pretrained(id, opts)) as unknown as Promise<AnyModel>;
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** U^2-Net(-p): 320x320, rescale by max, ImageNet mean/std; output d0 (sigmoid), min-max normalised. */
async function runU2Net(model: AnyModel, img: { width: number; height: number; pixels: Uint8ClampedArray }): Promise<Float32Array> {
  const S = 320, { width: w, height: h, pixels: px } = img;
  const input = new Float32Array(3 * S * S);
  let maxv = 1;
  for (let i = 0; i < w * h; i++) maxv = Math.max(maxv, px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    // box-filter (or nearest when upsampling) the source area of this input pixel
    const sx0 = Math.floor((x * w) / S), sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * w) / S));
    const sy0 = Math.floor((y * h) / S), sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * h) / S));
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = sy0; yy < Math.min(h, sy1); yy++) for (let xx = sx0; xx < Math.min(w, sx1); xx++) {
      const i = (xx + yy * w) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
    }
    const o = x + y * S, k = 1 / (Math.max(1, n) * maxv);
    input[o] = (r * k - mean[0]) / std[0];
    input[S * S + o] = (g * k - mean[1]) / std[1];
    input[2 * S * S + o] = (b * k - mean[2]) / std[2];
  }
  const out = (await model({ 'input.1': new Tensor('float32', input, [1, 3, S, S]) })) as Record<string, { data: Float32Array }>;
  const d = (out['1959'] ?? Object.values(out)[0]).data; // fused saliency map d0
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < S * S; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
  const k = hi > lo ? 1 / (hi - lo) : 0;
  const mask = new Float32Array(w * h); // bilinear upsample back to the image
  for (let y = 0; y < h; y++) {
    const fy = Math.min(S - 1, Math.max(0, ((y + 0.5) * S) / h - 0.5)), y0 = Math.floor(fy), y1 = Math.min(S - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(S - 1, Math.max(0, ((x + 0.5) * S) / w - 0.5)), x0 = Math.floor(fx), x1 = Math.min(S - 1, x0 + 1), tx = fx - x0;
      const v = (d[x0 + y0 * S] * (1 - tx) + d[x1 + y0 * S] * tx) * (1 - ty) + (d[x0 + y1 * S] * (1 - tx) + d[x1 + y1 * S] * tx) * ty;
      mask[x + y * w] = (v - lo) * k;
    }
  }
  return mask;
}

export const runMl: MlRunner = async (img, cfg, emit, check) => {
  const gpu = await detectGpu();
  let id = cfg.segModel ?? ML_DEFAULTS.segModel;
  if (id === 'auto') id = gpu.ok && gpu.f16 && cfg.device !== 'wasm' && cfg.segDevice !== 'wasm' ? QUALITY_MODEL : LIGHT_MODEL;
  const info: ModelInfo = MODELS[id] ?? { kind: 'pipeline', mb: {}, dtype: { gpu: 'fp16', cpu: 'q8' } };
  const want = cfg.segDevice ?? cfg.device ?? ML_DEFAULTS.device;
  // IS-Net q8 is slow everywhere (~5 s desktop); fp16 on WebGPU is ~0.2 s. U2-Netp is small enough for either.
  const useGpu = want === 'webgpu' ? gpu.ok : want === 'wasm' ? false : gpu.ok && (info.kind === 'u2net' || gpu.f16);
  const device: 'webgpu' | 'wasm' = useGpu ? 'webgpu' : 'wasm';
  const dtype = cfg.segDtype ?? (useGpu && gpu.f16 ? info.dtype.gpu : info.dtype.cpu);
  const mb = info.mb[dtype] ?? 30;
  const mbText = mb < 10 ? mb.toFixed(1) : String(Math.round(mb));

  // ---- load (download on first run) with byte progress + a stall watchdog --------------------
  const files = new Map<string, { loaded: number; total: number }>();
  let lastBytes = Date.now(), lastEmit = 0, downloading = false;
  const onBytes = (file: string, loaded: number, total: number) => {
    files.set(file, { loaded, total });
    lastBytes = Date.now();
    downloading = true;
    if (lastBytes - lastEmit < 150) return;
    lastEmit = lastBytes;
    let l = 0, t = 0;
    for (const f of files.values()) { l += f.loaded; t += f.total; }
    const expected = Math.max(t, mb * 1e6);
    emit({
      stage: 'loading-models', progress: 0.05 + 0.4 * Math.min(1, l / expected),
      message: `Downloading the cutter (${(l / 1e6).toFixed(1)} / ${(expected / 1e6).toFixed(1)} MB, one-time)`,
    });
  };
  emit({ stage: 'loading-models', progress: 0.05, message: `Waking up the cutter (${mbText} MB on first run)` });
  const t0 = performance.now();
  const loading = load(id, info, dtype, device, onBytes);
  const watchdog = new Promise<never>((_, reject) => {
    const iv = setInterval(() => {
      if (downloading && Date.now() - lastBytes > 45000) { clearInterval(iv); reject(new Error('model download stalled')); }
    }, 1000);
    loading.finally(() => clearInterval(iv)).catch(() => {});
  });
  const model = await Promise.race([loading, watchdog]);
  const timings: Record<string, number> = { load: performance.now() - t0 };
  check();

  // ---- segmentation --------------------------------------------------------------------------
  emit({ stage: 'segmenting', progress: 0.5, message: 'Cutting out your thing' });
  const t1 = performance.now();
  const N = img.width * img.height;
  let mask: Float32Array;
  if (info.kind === 'u2net') {
    mask = await runU2Net(model, img);
  } else {
    const raw = new RawImage(img.pixels, img.width, img.height, 4);
    let cut = (await model(raw)) as RawImage;
    if (cut.width !== img.width || cut.height !== img.height) cut = await cut.resize(img.width, img.height);
    mask = new Float32Array(N);
    const ch = cut.channels;
    for (let i = 0; i < N; i++) mask[i] = cut.data[i * ch + ch - 1] / 255;
  }
  timings.segment = performance.now() - t1;
  check();
  const result: MlOutput = { mask, timings, device: `${id.split('/')[1]} ${device}/${dtype}` };
  return result;
};
