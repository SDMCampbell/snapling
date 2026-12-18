import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import type { VoxelModel } from '../src/core/contracts';
import { buildVoxelGeometry, buildPixelOutline, voxelToLocal, localToVoxel } from '../src/voxel/mesh';
import { createDemoModel } from '../src/voxel/demo';

function model(sx: number, sy: number, sz: number, fill: (x: number, y: number, z: number) => number): VoxelModel {
  const data = new Uint16Array(sx * sy * sz);
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    data[x + y * sx + z * sx * sy] = fill(x, y, z);
  }
  return {
    size: { x: sx, y: sy, z: sz }, voxelSize: 0.1, data, palette: [0xff0000, 0x00ff00],
    meta: { name: 't', source: 'demo', createdAt: 0, archetype: 'blob' },
  };
}
const pixels = (rows: string[]) => {
  const h = rows.length, w = rows[0].length;
  // rows[0] is the TOP row; y = 0 is the bottom.
  return model(w, h, 1, (x, y) => ({ '#': 1, 'o': 2 } as Record<string, number>)[rows[h - 1 - y][x]] ?? 0);
};
const quadCount = (g: THREE.BufferGeometry) => g.index!.count / 6;
const signedArea = (g: THREE.BufferGeometry) => {
  const p = g.getAttribute('position'), idx = g.index!;
  let a = 0;
  for (let i = 0; i < idx.count; i += 3) {
    const [i0, i1, i2] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
    a += ((p.getX(i1) - p.getX(i0)) * (p.getY(i2) - p.getY(i0)) - (p.getX(i2) - p.getX(i0)) * (p.getY(i1) - p.getY(i0))) / 2;
  }
  return a;
};

describe('buildVoxelGeometry (2D pixel models, size.z === 1)', () => {
  it('emits only front-facing quads at z = 0 with aVoxel lattice corners', () => {
    const m = pixels(['.##.', '####', '####']);
    const g = buildVoxelGeometry(m, { ao: false });
    expect(quadCount(g)).toBe(2); // 2x4 block + top run
    const pos = g.getAttribute('position'), nrm = g.getAttribute('normal'), av = g.getAttribute('aVoxel');
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getZ(i)).toBe(0);
      expect(nrm.getZ(i)).toBe(1);
      expect(av.getZ(i)).toBe(0);
      expect(Number.isInteger(av.getX(i)) && Number.isInteger(av.getY(i))).toBe(true);
    }
    // Area = 10 pixels of 0.1 m, all facing +Z (CCW).
    expect(signedArea(g)).toBeCloseTo(10 * 0.01, 6);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0);
    expect(g.boundingBox!.min.x).toBeCloseTo(-0.2);
  });

  it('never merges different colors and respects maxMerge', () => {
    expect(quadCount(buildVoxelGeometry(pixels(['#o#']), { ao: false }))).toBe(3);
    expect(quadCount(buildVoxelGeometry(pixels(['########']), { ao: false, maxMerge: 3 }))).toBe(3);
  });

  it('bakes flat pixel shading (lit top-left, darker bottom-right)', () => {
    const m = pixels(['#####', '#####', '#####', '#####', '#####']);
    const g = buildVoxelGeometry(m, { maxMerge: 1 });
    const col = g.getAttribute('color'), av = g.getAttribute('aVoxel');
    let tl = 0, br = 0;
    for (let i = 0; i < av.count; i++) {
      if (av.getX(i) <= 1 && av.getY(i) >= 4) tl = Math.max(tl, col.getX(i));
      if (av.getX(i) >= 4 && av.getY(i) <= 1) br = Math.max(br, col.getX(i));
    }
    expect(tl).toBeGreaterThan(br);
  });

  it('demo Bean is a 2D picture with eye hints on the front', () => {
    const m = createDemoModel();
    expect(m.size.z).toBe(1);
    expect(m.meta.eyeHint!.left.z).toBe(0);
    expect(m.meta.eyeHint!.left.x).toBeGreaterThan(m.meta.eyeHint!.right.x);
    const g = buildVoxelGeometry(m);
    expect(quadCount(g)).toBeGreaterThan(10);
    const h = m.size.y * m.voxelSize;
    expect(h).toBeGreaterThan(0.4); expect(h).toBeLessThan(0.9);
  });
});

describe('buildPixelOutline', () => {
  it('surrounds a single pixel with a closed ring', () => {
    const g = buildPixelOutline(pixels(['#']), { width: 0.5, z: -0.01 });
    expect(quadCount(g)).toBe(4);
    expect(signedArea(g)).toBeGreaterThan(3 * 0.01 - 1e-9); // ring covers the 2x2 square minus the pixel
    const pos = g.getAttribute('position'), av = g.getAttribute('aVoxel');
    let minX = Infinity, maxX = -Infinity;
    for (let i = 0; i < pos.count; i++) { expect(pos.getZ(i)).toBeCloseTo(-0.01); minX = Math.min(minX, av.getX(i)); maxX = Math.max(maxX, av.getX(i)); }
    expect(minX).toBeCloseTo(-0.5); expect(maxX).toBeCloseTo(1.5);
  });

  it('outlines holes too, merges runs and splits by maxMerge', () => {
    expect(quadCount(buildPixelOutline(pixels(['###', '#.#', '###'])))).toBe(8); // 4 outer + 4 inner
    expect(quadCount(buildPixelOutline(pixels(['######']), { maxMerge: 2 }))).toBe(3 + 3 + 2);
  });
});

describe('buildVoxelGeometry (3D models, size.z > 1, legacy)', () => {
  it('meshes a solid cube as 6 quads', () => {
    expect(quadCount(buildVoxelGeometry(model(4, 4, 4, () => 1)))).toBe(6);
  });
  it('does not merge across different colors or AO', () => {
    expect(quadCount(buildVoxelGeometry(model(2, 1, 2, (x) => x + 1), { ao: false }))).toBe(10);
    const l = model(4, 2, 2, (x, y) => (y === 0 || x === 0 ? 1 : 0));
    expect(quadCount(buildVoxelGeometry(l, { ao: true }))).toBeGreaterThan(quadCount(buildVoxelGeometry(l, { ao: false })));
  });
});

describe('voxelToLocal / localToVoxel', () => {
  it('maps 2D lattice coords to the z = 0 plane, centered on x, bottom at y = 0', () => {
    const m = model(10, 20, 1, () => 1);
    const v = voxelToLocal(m, 5, 0, 0.7, new THREE.Vector3());
    expect(v.x).toBeCloseTo(0); expect(v.y).toBeCloseTo(0); expect(v.z).toBe(0);
    const back = localToVoxel(m, voxelToLocal(m, 1.5, 7.25, 0, new THREE.Vector3()), new THREE.Vector3());
    expect(back.x).toBeCloseTo(1.5); expect(back.y).toBeCloseTo(7.25); expect(back.z).toBe(0);
  });
  it('keeps the 3D mapping for thick models', () => {
    const m = model(10, 20, 6, () => 1);
    expect(voxelToLocal(m, 5, 0, 3, new THREE.Vector3()).z).toBeCloseTo(0);
    expect(voxelToLocal(m, 5, 0, 6, new THREE.Vector3()).z).toBeCloseTo(0.3);
  });
});
