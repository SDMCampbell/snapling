/**
 * On-device subject segmentation (transformers.js 4.x), worker only. 2D needs no depth model.
 *
 * Which model runs is decided in models.ts (chooseModel): the small U^2-Net-p everywhere by default,
 * IS-Net fp16 only when the player opted in to the "Sharper cut-out" (WebGPU + shader-f16).
 *   - 'BritishWerewolf/U-2-Netp'   U^2-Net-p salient-object model, 4.4 MB fp32, Apache-2.0.
 *       Not a transformers.js model type, so it is loaded as a generic single-session model and
 *       pre/post-processed here (320x320 input, ImageNet normalisation, sigmoid map output).
 *   - 'onnx-community/ISNet-ONNX'   IS-Net (DIS general use), fp16 84 MB / q8 42 MB. HF card: AGPL-3.0.
 *   - 'briaai/RMBG-1.4'             IS-Net trained by BRIA, same sizes; non-commercial licence.
 *   - 'onnx-community/ormbg-ONNX'   IS-Net, Apache-2.0, weaker on non-human subjects.
 * Loaded models are cached in module scope (a warm-up and a later photo share one load); model
 * files and the ONNX runtime wasm are cached by transformers.js in the browser Cache API.
 *
 * Download progress is tracked per file in one shared table (model files through transformers.js
 * progress callbacks, the runtime wasm through a counting env.fetch), so a photo that arrives while
 * the warm-up is still downloading shows the real bytes instead of starting over.
 */
import { pipeline, env, RawImage, AutoModel, Tensor } from '@huggingface/transformers';
import type { MlConfig } from './protocol';
import type { MlOutput, MlRunner } from './core';
import { chooseModel, detectGpu, downloadProgress, fmtMB, isModelCached, RUNTIME_MB, RUNTIME_RAW_BYTES, type ModelChoice } from './models';

env.allowLocalModels = false;
env.useBrowserCache = true;

const MiB = 1048576;

// ---- shared download table ---------------------------------------------------------------------
type FileBytes = { loaded: number; total: number };
const files = new Map<string, FileBytes>(); // key: `${modelId}/${file}` or 'runtime', MiB
const listeners = new Set<() => void>();
let lastBytesAt = 0;
const touched = (key: string, loaded: number, total: number) => {
  files.set(key, { loaded, total });
  lastBytesAt = Date.now();
  for (const l of listeners) l();
};

/** Runtime wasm: count streamed (uncompressed) bytes and report them as transfer MiB. */
let runtimeLoaded = false;
const baseFetch = env.fetch.bind(env);
env.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await baseFetch(input as never, init as never) as Response;
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  if (!/\.wasm(\?|$)/.test(url) || !res.ok || !res.body) return res;
  // Content-Length is the transfer size; the stream gives uncompressed bytes. A length well under the
  // raw wasm size means it came compressed, so scale the streamed bytes by the raw size instead.
  const len = Number(res.headers.get('content-length')) || 0;
  const raw = len > RUNTIME_RAW_BYTES * 0.6 ? len : RUNTIME_RAW_BYTES;
  const total = len ? len / MiB : RUNTIME_MB;
  let seen = 0;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      seen += chunk.byteLength;
      touched('runtime', Math.min(total, (seen / raw) * total), total);
      ctl.enqueue(chunk);
    },
    flush() { touched('runtime', total, total); },
  });
  return new Response(res.body.pipeThrough(counter), { status: res.status, statusText: res.statusText, headers: res.headers });
}) as typeof env.fetch;

/** Is the runtime wasm already in transformers.js's cache (or loaded in this worker)? */
async function runtimeCached(): Promise<boolean> {
  if (runtimeLoaded) return true;
  try {
    const url = (env.backends.onnx as { wasm?: { wasmPaths?: { wasm?: string } | string } }).wasm?.wasmPaths;
    const wasm = typeof url === 'object' ? url?.wasm : undefined;
    if (!wasm || typeof caches === 'undefined') return false;
    return !!(await (await caches.open(env.cacheKey)).match(wasm));
  } catch { return false; }
}

type AnyModel = (...args: unknown[]) => Promise<unknown>;
const cache = new Map<string, Promise<AnyModel>>();
const ready = new Set<string>(); // loads that finished (cache may also hold in-flight ones)
const keyOf = (c: ModelChoice) => `${c.id}|${c.dtype}|${c.device}`;

function load(c: ModelChoice): Promise<AnyModel> {
  const key = keyOf(c);
  let p = cache.get(key);
  if (!p) {
    const opts = {
      ...(c.info.config ? { config: c.info.config as never } : {}),
      device: c.device,
      dtype: c.dtype as never,
      progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status === 'progress' && e.file && e.total) touched(`${c.id}/${e.file}`, (e.loaded ?? 0) / MiB, e.total / MiB);
      },
    };
    p = (c.info.kind === 'pipeline'
      ? pipeline('background-removal', c.id, opts)
      : AutoModel.from_pretrained(c.id, opts)) as unknown as Promise<AnyModel>;
    p.then(() => { runtimeLoaded = true; ready.add(key); }, () => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

async function choose(cfg: MlConfig): Promise<ModelChoice> {
  const gpu = await detectGpu();
  const wantsSharp = cfg.segModel === 'sharp-if-cached';
  return chooseModel(cfg, gpu, wantsSharp ? await isModelCached(chooseModel({ ...cfg, segModel: 'sharp' }, gpu)) : false);
}

/**
 * Load (download on first run) with live byte progress and a stall watchdog. Several callers may
 * wait on the same load; each gets progress over what is still needed when it started waiting.
 */
async function loadWithProgress(c: ModelChoice, emit: MlProgress): Promise<{ model: AnyModel; ms: number }> {
  const loaded = ready.has(keyOf(c));
  const [modelCached, rtCached] = loaded ? [true, true] : await Promise.all([isModelCached(c), runtimeCached()]);
  const expectMB = (modelCached ? 0 : c.mb) + (rtCached ? 0 : RUNTIME_MB);
  const name = c.sharp ? 'the sharper cutter' : 'the cutter';
  const mine = () => [...files].filter(([k]) => k === 'runtime' ? !rtCached : !modelCached && k.startsWith(`${c.id}/`)).map(([, v]) => v);
  let lastEmit = 0;
  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < 150) return;
    lastEmit = now;
    const d = downloadProgress(mine(), expectMB);
    if (d.loadedMB < 0.05) return;
    emit(d.frac, `Downloading ${name} (${fmtMB(d.loadedMB)} / ${fmtMB(d.totalMB)} MB, one-time)`, { loaded: Math.round(d.loadedMB * MiB), total: Math.round(d.totalMB * MiB) });
  };
  emit(0, expectMB > 0 ? `Downloading ${name} (${fmtMB(expectMB)} MB, one-time)` : `Waking up ${name}`, expectMB > 0 ? { loaded: 0, total: Math.round(expectMB * MiB) } : undefined);
  const t0 = performance.now();
  const loading = load(c);
  listeners.add(report);
  report(true); // a warm-up may already be part-way
  let iv = 0;
  try {
    const started = Date.now();
    const watchdog = new Promise<never>((_, reject) => {
      iv = setInterval(() => {
        // Stalled = nothing arrived for 45 s while one of our files is part-way (or none has started
        // 45 s in). Cached loads and session start-up after the download never trip this.
        if (expectMB <= 0) return;
        const fs = mine();
        const waiting = fs.length === 0 || fs.some((f) => f.loaded < f.total);
        if (waiting && Date.now() - Math.max(lastBytesAt, started) > 45000) reject(new Error('model download stalled'));
      }, 1000) as unknown as number;
    });
    const model = await Promise.race([loading, watchdog]);
    return { model, ms: performance.now() - t0 };
  } finally {
    clearInterval(iv);
    listeners.delete(report);
  }
}

type MlProgress = (frac: number, message: string, bytes?: { loaded: number; total: number }) => void;

/** Warm-up: resolve the model this config would use and load it (download + session), no inference. */
export async function warmMl(cfg: MlConfig): Promise<string> {
  const c = await choose(cfg);
  await loadWithProgress(c, () => {});
  return `${c.id.split('/')[1]} ${c.device}/${c.dtype}`;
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
  const c = await choose(cfg);
  const { info } = c;

  // ---- load (download on first run) ----------------------------------------------------------
  const { model, ms } = await loadWithProgress(c, (frac, message, bytes) =>
    emit({ stage: 'loading-models', progress: 0.05 + 0.4 * frac, message, ...(bytes ? { bytes } : {}) }));
  const timings: Record<string, number> = { load: ms };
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
  const result: MlOutput = { mask, timings, device: `${c.id.split('/')[1]} ${c.device}/${c.dtype}` };
  return result;
};
