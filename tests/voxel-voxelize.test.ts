import { describe, it, expect } from 'vitest';
import { voxelize, EmptyMaskError } from '../src/voxel/voxelize';
import { components2D } from '../src/voxel/grid';
import { segmentHeuristic } from '../src/capture/heuristic';
import type { VoxelModel } from '../src/core/contracts';
import { runPipeline } from '../src/capture/core';

/** Synthetic photo: colored ellipse "creature" (with a darker belly and two dark eyes) on a light background. */
function synth(w: number, h: number, rx: number, ry: number, opts: { bg?: [number, number, number]; gradient?: boolean } = {}) {
  const rgba = new Uint8ClampedArray(w * h * 4), mask = new Float32Array(w * h);
  const cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w;
    const nx = (x - cx) / rx, ny = (y - cy) / ry, r2 = nx * nx + ny * ny;
    let c: [number, number, number] = opts.bg ?? [235, 232, 228];
    if (opts.gradient) c = [c[0] - (y / h) * 30, c[1] - (y / h) * 30, c[2] - (y / h) * 25];
    if (r2 < 1) {
      c = [220, 60, 50];
      if (nx * nx + (ny - 0.35) ** 2 < 0.12) c = [250, 200, 170]; // belly
      for (const ex of [-0.33, 0.33]) if ((nx - ex) ** 2 + (ny + 0.4) ** 2 < 0.012) c = [20, 20, 25]; // eyes
      mask[i] = 1;
    }
    rgba[i * 4] = c[0]; rgba[i * 4 + 1] = c[1]; rgba[i * 4 + 2] = c[2]; rgba[i * 4 + 3] = 255;
  }
  return { rgba, mask, w, h };
}

const at = (m: VoxelModel, x: number, y: number) => m.data[x + y * m.size.x];

function checkSolidStanding(m: VoxelModel, minBottom = 3) {
  // a 2D picture: one layer, one connected silhouette
  expect(m.size.z).toBe(1);
  expect(m.data.length).toBe(m.size.x * m.size.y);
  const mask = Uint8Array.from(m.data, (v) => (v ? 1 : 0));
  expect(components2D(mask, m.size.x, m.size.y).sizes.length - 1).toBe(1);
  // tight bounds, stands on y = 0, all axes <= 48
  let bottom = 0, top = 0, left = 0, right = 0;
  for (let x = 0; x < m.size.x; x++) { if (at(m, x, 0)) bottom++; if (at(m, x, m.size.y - 1)) top++; }
  for (let y = 0; y < m.size.y; y++) { if (at(m, 0, y)) left++; if (at(m, m.size.x - 1, y)) right++; }
  expect(bottom).toBeGreaterThanOrEqual(minBottom);
  expect(top * left * right).toBeGreaterThan(0);
  for (const k of ['x', 'y'] as const) expect(m.size[k]).toBeLessThanOrEqual(48);
  // no lone spur pixels (pixel-art smoothing)
  for (let y = 0; y < m.size.y; y++) for (let x = 0; x < m.size.x; x++) {
    if (!at(m, x, y)) continue;
    const n = (x > 0 && at(m, x - 1, y) ? 1 : 0) + (x < m.size.x - 1 && at(m, x + 1, y) ? 1 : 0) + (y > 0 && at(m, x, y - 1) ? 1 : 0) + (y < m.size.y - 1 && at(m, x, y + 1) ? 1 : 0);
    expect(n).toBeGreaterThanOrEqual(1);
  }
  // height 0.4 - 0.9 m
  const hm = m.size.y * m.voxelSize;
  expect(hm).toBeGreaterThanOrEqual(0.39);
  expect(hm).toBeLessThanOrEqual(0.91);
  expect(m.palette.length).toBeLessThanOrEqual(64);
  for (let i = 0; i < m.data.length; i++) expect(m.data[i]).toBeLessThanOrEqual(m.palette.length);
}

describe('voxelize (2D pixel creature)', () => {
  it('keeps a see-through hole (ring) open but fills a hole with subject-like colors', () => {
    const w = 200, h = 200, rgba = new Uint8ClampedArray(w * h * 4), mask = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = x + y * w, r = Math.hypot(x - 100, y - 100);
      const ring = r < 80 && r > 40, inner = r <= 40;
      const c = ring ? [40, 90, 220] : inner && x < 100 ? [250, 230, 200] : [235, 232, 228];
      rgba.set([c[0], c[1], c[2], 255], i * 4);
      mask[i] = ring ? 1 : 0;
    }
    // right half of the hole shows the background, left half is "belly"-colored -> filled
    const { model: m } = voxelize({ width: w, height: h, rgba, mask, resolution: 32 });
    const cx = m.size.x >> 1, cy = m.size.y >> 1;
    expect(at(m, cx - 4, cy)).toBeGreaterThan(0);
    const bgOnly = new Uint8ClampedArray(rgba);
    for (let i = 0; i < w * h; i++) if (!mask[i]) bgOnly.set([235, 232, 228, 255], i * 4);
    const { model: m2 } = voxelize({ width: w, height: h, rgba: bgOnly, mask, resolution: 32 });
    expect(at(m2, m2.size.x >> 1, m2.size.y >> 1)).toBe(0);
  });

  it('turns an ellipse cutout into a solid, round, standing creature', () => {
    const s = synth(240, 320, 70, 110);
    const { model: m } = voxelize({ width: s.w, height: s.h, rgba: s.rgba, mask: s.mask, resolution: 32 });
    checkSolidStanding(m);
    expect(m.size.y).toBeGreaterThanOrEqual(30);
    expect(m.size.y).toBeLessThanOrEqual(33);
    expect(m.size.x).toBeGreaterThanOrEqual(18);
    expect(m.size.x).toBeLessThanOrEqual(23);
    // Mostly red.
    const counts = new Map<number, number>();
    for (const v of m.data) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const c = m.palette[top - 1];
    expect((c >> 16) & 255).toBeGreaterThan(150);
    expect((c >> 8) & 255).toBeLessThan(110);
    // Eyes found on the front, upper half, symmetric.
    const e = m.meta.eyeHint!;
    expect(e).toBeDefined();
    expect(e.left.y).toBeGreaterThan(m.size.y * 0.55);
    expect(Math.abs(e.left.y - e.right.y)).toBeLessThanOrEqual(1.01);
    expect(e.left.x).toBeGreaterThan(e.right.x);
    expect(Math.abs((e.left.x + e.right.x) / 2 - m.size.x / 2)).toBeLessThan(2.5);
    expect(e.left.z).toBe(0);
    expect(e.right.z).toBe(0);
    // the two dark eye spots were found (eyes sit ~40% of the radius above center)
    expect(e.left.y).toBeGreaterThan(m.size.y * 0.62);
    expect(e.left.y).toBeLessThan(m.size.y * 0.78);
    expect(m.meta.name.length).toBeGreaterThan(2);
  });

  it('respects resolution and keeps thin subjects solid', () => {
    const w = 300, h = 300, rgba = new Uint8ClampedArray(w * h * 4).fill(200), mask = new Float32Array(w * h);
    // a thin vertical stick with a ball on top (lollipop)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ball = (x - 150) ** 2 + (y - 70) ** 2 < 55 ** 2, stick = Math.abs(x - 150) < 9 && y > 100 && y < 290;
      if (ball || stick) mask[x + y * w] = 1;
    }
    const { model: m } = voxelize({ width: w, height: h, rgba, mask, resolution: 40 });
    checkSolidStanding(m, 1);
    expect(Math.max(m.size.x, m.size.y)).toBeLessThanOrEqual(40);
    expect(m.size.y).toBeGreaterThanOrEqual(38);
    expect(m.meta.archetype).toBe('biped');
  });

  it('throws EmptyMaskError on an empty mask', () => {
    const s = synth(64, 64, 20, 20);
    expect(() => voxelize({ width: 64, height: 64, rgba: s.rgba, mask: new Float32Array(64 * 64) })).toThrow(EmptyMaskError);
  });

  it('guesses archetypes from silhouettes', () => {
    const wide = synth(400, 200, 180, 60);
    expect(voxelize({ width: 400, height: 200, rgba: wide.rgba, mask: wide.mask }).model.meta.archetype).toBe('quadruped');
    const round = synth(200, 200, 80, 80);
    expect(voxelize({ width: 200, height: 200, rgba: round.rgba, mask: round.mask }).model.meta.archetype).toBe('blob');
  });
});

describe('heuristic segmentation', () => {
  it('cuts a subject from a plain, slightly graded background', () => {
    const s = synth(200, 260, 60, 90, { gradient: true });
    const soft = segmentHeuristic(s.rgba, s.w, s.h);
    let inter = 0, uni = 0;
    for (let i = 0; i < s.mask.length; i++) {
      const a = soft[i] > 0.5, b = s.mask[i] > 0.5;
      if (a && b) inter++;
      if (a || b) uni++;
    }
    expect(inter / uni).toBeGreaterThan(0.9);
  });

  it('never returns an empty mask', () => {
    const w = 64, h = 64, rgba = new Uint8ClampedArray(w * h * 4).fill(128);
    const soft = segmentHeuristic(rgba, w, h);
    expect(soft.some((v) => v > 0.5)).toBe(true);
  });
});

describe('pipeline robustness (heuristic path, no ML)', () => {
  const run = (w: number, h: number, fill: (x: number, y: number) => [number, number, number]) => {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = fill(x, y), i = (x + y * w) * 4;
      px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
    }
    const stages: string[] = [];
    return runPipeline({ type: 'run', id: 1, width: w, height: h, pixels: px, resolution: 32, quality: 'heuristic' }, (p) => stages.push(p.stage), () => false, null)
      .then((r) => ({ r, stages }));
  };

  it('never throws on noise, flat or tiny images and always yields a standing creature', async () => {
    let s = 7;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 255;
    for (const [w, h, f] of [
      [300, 200, () => [rnd(), rnd(), rnd()]],
      [200, 300, () => [120, 140, 160]],
      [12, 9, (x: number) => (x > 4 && x < 8 ? [200, 30, 30] : [240, 240, 240])],
      [512, 384, (x: number, y: number) => ((x >> 5) + (y >> 5)) % 2 ? [30, 30, 30] : [230, 230, 230]],
    ] as [number, number, (x: number, y: number) => [number, number, number]][]) {
      const { r, stages } = await run(w, h, f);
      expect(r.path).toBe('heuristic');
      checkSolidStanding(r.model);
      expect(stages).toContain('voxelizing');
    }
  });

  it('honours cancellation', async () => {
    const px = new Uint8ClampedArray(64 * 64 * 4).fill(200);
    await expect(runPipeline({ type: 'run', id: 1, width: 64, height: 64, pixels: px, resolution: 16, quality: 'heuristic' }, () => {}, () => true, null))
      .rejects.toThrow('Aborted');
  });
});
