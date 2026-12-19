import { describe, expect, it } from 'vitest';
import { chooseModel, downloadProgress, fmtMB, LIGHT_MODEL, modelFileName, SHARP_MODEL, sharpSupported } from '../src/capture/models';

const NO_GPU = { ok: false, f16: false };
const GPU = { ok: true, f16: false };
const GPU_F16 = { ok: true, f16: true };

describe('cut-out model choice', () => {
  it('defaults to the small model on every device', () => {
    for (const gpu of [NO_GPU, GPU, GPU_F16]) {
      const c = chooseModel({}, gpu);
      expect(c.id).toBe(LIGHT_MODEL);
      expect(c.sharp).toBe(false);
      expect(c.mb).toBeLessThan(5);
      expect(chooseModel({ segModel: 'auto' }, gpu).id).toBe(LIGHT_MODEL);
    }
  });

  it('runs the small model on WebGPU (fp32) when there is any adapter, else on wasm', () => {
    expect(chooseModel({}, NO_GPU)).toMatchObject({ device: 'wasm', dtype: 'fp32' });
    expect(chooseModel({}, GPU)).toMatchObject({ device: 'webgpu', dtype: 'fp32' });
    expect(chooseModel({}, GPU_F16)).toMatchObject({ device: 'webgpu', dtype: 'fp32' });
    expect(chooseModel({ device: 'wasm' }, GPU_F16)).toMatchObject({ device: 'wasm' });
  });

  it('offers the sharp cutter only on WebGPU with shader-f16', () => {
    expect(sharpSupported(NO_GPU)).toBe(false);
    expect(sharpSupported(GPU)).toBe(false);
    expect(sharpSupported(GPU_F16)).toBe(true);
  });

  it("'sharp' picks IS-Net fp16 on WebGPU+f16 and falls back to the small model elsewhere", () => {
    expect(chooseModel({ segModel: 'sharp' }, GPU_F16)).toMatchObject({ id: SHARP_MODEL, device: 'webgpu', dtype: 'fp16', mb: 84, sharp: true });
    expect(chooseModel({ segModel: 'sharp' }, GPU).id).toBe(LIGHT_MODEL);
    expect(chooseModel({ segModel: 'sharp' }, NO_GPU).id).toBe(LIGHT_MODEL);
    expect(chooseModel({ segModel: 'sharp', segDevice: 'wasm' }, GPU_F16).id).toBe(LIGHT_MODEL);
  });

  it("'sharp-if-cached' uses IS-Net only once it is downloaded", () => {
    expect(chooseModel({ segModel: 'sharp-if-cached' }, GPU_F16, false).id).toBe(LIGHT_MODEL);
    expect(chooseModel({ segModel: 'sharp-if-cached' }, GPU_F16, true).id).toBe(SHARP_MODEL);
    expect(chooseModel({ segModel: 'sharp-if-cached' }, GPU, true).id).toBe(LIGHT_MODEL);
  });

  it('still honours explicit model ids (dev harness / eval)', () => {
    expect(chooseModel({ segModel: SHARP_MODEL }, NO_GPU)).toMatchObject({ id: SHARP_MODEL, device: 'wasm', dtype: 'q8' });
    expect(chooseModel({ segModel: 'some/model', segDtype: 'fp32' }, GPU_F16)).toMatchObject({ id: 'some/model', dtype: 'fp32' });
  });
});

describe('download helpers', () => {
  it('names the file transformers.js fetches per dtype', () => {
    expect(modelFileName('fp32')).toBe('model.onnx');
    expect(modelFileName('fp16')).toBe('model_fp16.onnx');
    expect(modelFileName('q8')).toBe('model_quantized.onnx');
  });

  it('formats sizes for people', () => {
    expect(fmtMB(4.44)).toBe('4.4');
    expect(fmtMB(8.9)).toBe('8.9');
    expect(fmtMB(83.9)).toBe('84');
  });

  it('measures progress against the expected size until real totals are known', () => {
    expect(downloadProgress([], 8.9)).toEqual({ loadedMB: 0, totalMB: 8.9, frac: 0 });
    const mid = downloadProgress([{ loaded: 2, total: 4.4 }], 8.9);
    expect(mid.totalMB).toBe(8.9);
    expect(mid.frac).toBeCloseTo(2 / 8.9);
    const done = downloadProgress([{ loaded: 4.4, total: 4.4 }, { loaded: 4.5, total: 4.5 }], 8.9);
    expect(done.frac).toBe(1);
    // A file bigger than the estimate grows the total instead of overshooting 100%.
    expect(downloadProgress([{ loaded: 50, total: 90 }], 84).totalMB).toBe(90);
    expect(downloadProgress([], 0).frac).toBe(1);
  });
});
