/** Photo -> voxel worker: ML (transformers.js) + heuristic fallback + voxelization off the UI thread. */
import { runPipeline, AbortedError } from './core';
import type { MlRunner } from './core';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface WorkerScope {
  postMessage(msg: unknown, transfer: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
}
const scope = self as unknown as WorkerScope;
const cancelled = new Set<number>();
let mlPromise: Promise<MlRunner | null> | null = null;

// transformers.js is loaded lazily so the heuristic path works even if it fails to load.
function getMl(): Promise<MlRunner | null> {
  if (!mlPromise) mlPromise = import('./ml').then((m) => m.runMl).catch((e) => { console.warn('[capture] ML unavailable', e); return null; });
  return mlPromise;
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);

scope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'cancel') { cancelled.add(msg.id); return; }
  if (msg.type !== 'run') return;
  const { id } = msg;
  try {
    const ml = msg.quality === 'heuristic' ? null : await getMl();
    const result = await runPipeline(msg, (progress) => post({ type: 'progress', id, progress }), () => cancelled.has(id), ml);
    const transfer: Transferable[] = [result.model.data.buffer as ArrayBuffer, result.mask.buffer as ArrayBuffer];
    if (result.depth) transfer.push(result.depth.buffer as ArrayBuffer);
    post({ type: 'result', id, result }, transfer);
  } catch (e) {
    post({ type: 'error', id, message: e instanceof Error ? e.message : String(e), aborted: e instanceof AbortedError });
  } finally {
    cancelled.delete(id);
  }
};
