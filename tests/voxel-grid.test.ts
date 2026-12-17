import { describe, it, expect } from 'vitest';
import {
  components2D, keepLargest2D, fillHoles2D, erode2D, dilate2D, distanceTransform2D,
  components3D, keepLargest3D, fillHoles3D, removeSpecks3D, bounds3D, crop3D, erode3D,
} from '../src/voxel/grid';
import { medianCut } from '../src/voxel/color';

const mask2 = (rows: string[]) => {
  const h = rows.length, w = rows[0].length, m = new Uint8Array(w * h);
  rows.forEach((r, y) => [...r].forEach((c, x) => { m[x + y * w] = c === '#' ? 1 : 0; }));
  return { m, w, h };
};
const str2 = (m: Uint8Array, w: number) => Array.from({ length: m.length / w }, (_, y) => [...m.slice(y * w, y * w + w)].map((v) => (v ? '#' : '.')).join(''));

describe('2D grid helpers', () => {
  it('labels 4-connected components', () => {
    const { m, w, h } = mask2(['##..', '#..#', '...#', '#...']);
    const { sizes } = components2D(m, w, h);
    expect(sizes.slice(1).sort()).toEqual([1, 2, 3]);
  });

  it('keeps the largest component', () => {
    const { m, w, h } = mask2(['##..', '#..#', '...#', '#...']);
    expect(keepLargest2D(m, w, h)).toBe(3);
    expect(str2(m, w)).toEqual(['##..', '#...', '....', '....']);
  });

  it('fills enclosed holes only', () => {
    const { m, w, h } = mask2(['#####.', '#..#..', '#####.', '......']);
    fillHoles2D(m, w, h);
    expect(str2(m, w)).toEqual(['#####.', '####..', '#####.', '......']);
  });

  it('erodes and dilates', () => {
    const { m, w, h } = mask2(['.....', '.###.', '.###.', '.###.', '.....']);
    expect(str2(erode2D(m, w, h), w)).toEqual(['.....', '.....', '..#..', '.....', '.....']);
    expect(str2(dilate2D(erode2D(m, w, h), w, h), w)).toEqual(['.....', '..#..', '.###.', '..#..', '.....']);
  });

  it('computes an exact Euclidean distance transform with the border as outside', () => {
    const w = 9, h = 9, m = new Uint8Array(w * h).fill(1);
    const dt = distanceTransform2D(m, w, h);
    expect(dt[0]).toBeCloseTo(1);
    expect(dt[4 + 4 * w]).toBeCloseTo(5);
    const { m: m2 } = mask2(['.......', '.#####.', '.#####.', '.#####.', '.......']);
    const d2 = distanceTransform2D(m2, 7, 5);
    expect(d2[0]).toBe(0);
    expect(d2[3 + 2 * 7]).toBeCloseTo(2);
  });
});

describe('3D grid helpers', () => {
  const dims = { x: 5, y: 5, z: 5 };
  const idx = (x: number, y: number, z: number) => x + y * 5 + z * 25;

  it('keeps the largest 6-connected component and fills cavities', () => {
    const g = new Uint16Array(125);
    for (let z = 0; z < 3; z++) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) g[idx(x, y, z)] = 1;
    g[idx(1, 1, 1)] = 0; // cavity
    g[idx(4, 4, 4)] = 2; // speck
    expect(components3D(g, dims).sizes.length - 1).toBe(2);
    keepLargest3D(g, dims);
    expect(g[idx(4, 4, 4)]).toBe(0);
    fillHoles3D(g, dims);
    expect(g[idx(1, 1, 1)]).toBe(1);
    expect(erode3D(g, dims)[idx(1, 1, 1)]).toBe(1);
    expect(bounds3D(g, dims)).toEqual({ min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 2, z: 2 } });
    const c = crop3D(g, dims, { x: 0, y: 0, z: 0 }, { x: 2, y: 2, z: 2 });
    expect(c.size).toEqual({ x: 3, y: 3, z: 3 });
    expect([...c.data].every((v) => v === 1)).toBe(true);
  });

  it('removes isolated specks', () => {
    const g = new Uint8Array(125);
    g[idx(0, 0, 0)] = 1; g[idx(1, 0, 0)] = 1; g[idx(4, 4, 4)] = 1;
    removeSpecks3D(g, dims, 1, 1);
    expect(g[idx(4, 4, 4)]).toBe(0);
    expect(g[idx(0, 0, 0)]).toBe(1);
  });
});

describe('median cut', () => {
  it('quantizes to at most N colors and preserves distinct clusters', () => {
    const cols: number[] = [];
    for (let i = 0; i < 100; i++) cols.push(250, 10 + (i % 5), 10, 10, 10, 240 - (i % 7), 240, 240, 240);
    const { palette, assign } = medianCut(cols, 3);
    expect(palette.length).toBeLessThanOrEqual(3);
    expect(new Set(assign).size).toBe(3);
  });
});
