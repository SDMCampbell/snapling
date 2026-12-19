/** Photo -> pixel-creature worker: ML (transformers.js) + heuristic + cutout candidates + pixelation off the UI thread. */
import { runPipeline, segmentCandidates, toSegmentResult, AbortedError } from './core';
import type { MlRunner } from './core';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { chooseModel, detectGpu, isModelCached, sharpSupported } from './models';

interface WorkerScope {
  postMessage(msg: unknown, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const cancelled = new Set<number>();
type MlModule = typeof import('./ml');
let mlPromise: Promise<MlModule | null> | null = null;

// transformers.js is loaded lazily so the heuristic path works even if it fails to load.
function getMlModule(): Promise<MlModule | null> {
  if (!mlPromise) mlPromise = import('./ml').catch((e) => { console.warn('[capture] ML unavailable', e); return null; });
  return mlPromise;
}
const getMl = (): Promise<MlRunner | null> => getMlModule().then((m) => m?.runMl ?? null);

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);

scope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'cancel') { cancelled.add(msg.id); return; }
  const { id } = msg;
  if (msg.type === 'info') {
    const gpu = await detectGpu();
    const sharp = chooseModel({ segModel: 'sharp' }, gpu);
    const ok = sharpSupported(gpu);
    post({ type: 'info', id, result: { sharpSupported: ok, sharpCached: ok && sharp.sharp && await isModelCached(sharp), sharpMB: sharp.mb } });
    return;
  }
  if (msg.type === 'warm') {
    try {
      const m = await getMlModule();
      if (!m) throw new Error('ML unavailable');
      post({ type: 'warmed', id, result: { ok: true, device: await m.warmMl(msg.ml ?? {}) } });
    } catch (e) {
      post({ type: 'warmed', id, result: { ok: false, error: e instanceof Error ? e.message : String(e) } });
    }
    return;
  }
  if (msg.type === 'segment') {
    try {
      const ml = msg.quality === 'heuristic' ? null : await getMl();
      const img = { width: msg.width, height: msg.height, pixels: msg.pixels };
      const seg = await segmentCandidates(img, { quality: msg.quality, ml: msg.ml }, (progress) => post({ type: 'progress', id, progress }), () => cancelled.has(id), ml);
      const result = toSegmentResult(seg, msg.width, msg.height, msg.raw);
      const transfer: Transferable[] = result.candidates.map((c) => c.mask.buffer as ArrayBuffer);
      for (const r of result.raws ?? []) transfer.push(r.mask.buffer as ArrayBuffer);
      post({ type: 'segmented', id, result }, transfer);
    } catch (e) {
      post({ type: 'error', id, message: e instanceof Error ? e.message : String(e), aborted: e instanceof AbortedError });
    } finally {
      cancelled.delete(id);
    }
    return;
  }
  try {
    const ml = msg.quality === 'heuristic' ? null : await getMl();
    const result = await runPipeline(msg, (progress) => post({ type: 'progress', id, progress }), () => cancelled.has(id), ml);
    const transfer: Transferable[] = [result.model.data.buffer as ArrayBuffer, result.mask.buffer as ArrayBuffer];
    post({ type: 'result', id, result }, transfer);
  } catch (e) {
    post({ type: 'error', id, message: e instanceof Error ? e.message : String(e), aborted: e instanceof AbortedError });
  } finally {
    cancelled.delete(id);
  }
};
