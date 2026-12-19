import type { PipelineProgress, VoxelModel } from '../core/contracts';
import type { CutterInfo } from './models';

/** Model choices for the ML path (tunable from the dev harness; defaults in worker.ts). */
export interface MlConfig {
  /** 'auto' = WebGPU when it helps (see ml.ts), else WASM. */
  device?: 'auto' | 'webgpu' | 'wasm';
  /**
   * 'auto' (default: small U^2-Net-p everywhere), 'sharp' (IS-Net on WebGPU+f16, downloads 84 MB if
   * needed), 'sharp-if-cached' (IS-Net only if already downloaded), or a Hugging Face model id
   * (see models.ts / ml.ts).
   */
  segModel?: string;
  segDtype?: string;
  /** Override the device for segmentation. */
  segDevice?: 'webgpu' | 'wasm';
  /** Evaluation: also run these models and add them as candidates. */
  extraModels?: string[];
}

export interface RunRequest {
  type: 'run';
  id: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray; // RGBA
  resolution: number;
  quality: 'auto' | 'heuristic';
  ml?: MlConfig;
  /** Return the cutout mask for debugging views. */
  debug?: boolean;
}
export interface CancelRequest { type: 'cancel'; id: number }
/** Download + start the cutter this config would use, without running it (capture screen opened). */
export interface WarmRequest { type: 'warm'; id: number; ml?: MlConfig }
/** Can this device use the sharp cutter, and is it downloaded already? */
export interface InfoRequest { type: 'info'; id: number }
export type WorkerRequest = RunRequest | SegmentRequest | CancelRequest | WarmRequest | InfoRequest;

export interface RunResult {
  model: VoxelModel;
  crop: { x: number; y: number; w: number; h: number };
  /** Size of the image the mask/crop refer to (the heuristic path works on a smaller copy). */
  maskSize: { width: number; height: number };
  /** Subject mask 0..255 at maskSize. */
  mask: Uint8Array;
  /** Which path produced the model. */
  path: 'ml' | 'heuristic';
  /** Why the ML path was not used / failed, if it wasn't. */
  fallbackReason?: string;
  timings: Record<string, number>;
  device?: string;
  /** Method of the cutout that was used, and its confidence 0..1. */
  method: string;
  confidence: number;
  /** All candidates that were considered (best first), without masks. */
  candidates: CandidateInfo[];
}

export interface CandidateInfo { id: string; method: string; label: string; confidence: number; issues: string[] }

export interface SegmentRequest {
  type: 'segment';
  id: number;
  width: number;
  height: number;
  pixels: Uint8ClampedArray; // RGBA
  quality: 'auto' | 'heuristic';
  ml?: MlConfig;
  /** Also return the raw per-method masks (evaluation). */
  raw?: boolean;
}

export interface SegmentResult {
  width: number;
  height: number;
  candidates: (CandidateInfo & { mask: Uint8Array; agreement: number; detail?: string; stats: Record<string, unknown> })[];
  raws?: { method: string; label: string; detail?: string; mask: Uint8Array }[];
  timings: Record<string, number>;
  device?: string;
  fallbackReason?: string;
}

export type WorkerResponse =
  | { type: 'progress'; id: number; progress: PipelineProgress }
  | { type: 'result'; id: number; result: RunResult }
  | { type: 'segmented'; id: number; result: SegmentResult }
  | { type: 'warmed'; id: number; result: { ok: boolean; device?: string; error?: string } }
  | { type: 'info'; id: number; result: CutterInfo }
  | { type: 'error'; id: number; message: string; aborted?: boolean };
