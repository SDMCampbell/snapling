import type { PipelineProgress, VoxelModel } from '../core/contracts';

/** Model choices for the ML path (tunable from the dev harness; defaults in worker.ts). */
export interface MlConfig {
  /** 'auto' = WebGPU when an adapter is available, else WASM. */
  device?: 'auto' | 'webgpu' | 'wasm';
  segModel?: string;
  /** Override the device for segmentation only (q8 IS-Net runs faster on WASM than on WebGPU). */
  segDevice?: 'webgpu' | 'wasm';
  segDtype?: string;
  /** Square input size for the segmentation model; 0 = model default (only for dynamic-input models). */
  segSize?: number;
  depthModel?: string;
  depthDtype?: string;
  /** Depth model input size (multiple of 14; native 518). */
  depthSize?: number;
  /** Skip depth (pillow-only thickness). */
  noDepth?: boolean;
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
  /** Return the cutout mask / depth map for debugging views. */
  debug?: boolean;
}
export interface CancelRequest { type: 'cancel'; id: number }
export type WorkerRequest = RunRequest | CancelRequest;

export interface RunResult {
  model: VoxelModel;
  crop: { x: number; y: number; w: number; h: number };
  /** Size of the image the mask/depth/crop refer to (the heuristic path works on a smaller copy). */
  maskSize: { width: number; height: number };
  /** Subject mask 0..255 at maskSize. */
  mask: Uint8Array;
  /** Normalised depth 0..255 at the processed image size, when the ML depth ran. */
  depth: Uint8Array | null;
  /** Which path produced the model. */
  path: 'ml' | 'heuristic';
  /** Why the ML path was not used / failed, if it wasn't. */
  fallbackReason?: string;
  timings: Record<string, number>;
  device?: string;
}

export type WorkerResponse =
  | { type: 'progress'; id: number; progress: PipelineProgress }
  | { type: 'result'; id: number; result: RunResult }
  | { type: 'error'; id: number; message: string; aborted?: boolean };
