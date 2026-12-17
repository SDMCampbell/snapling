import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import type { VoxelModel } from '../src/core/contracts';
import { buildVoxelGeometry, voxelToLocal, localToVoxel } from '../src/voxel/mesh';
import { createDemoModel } from '../src/voxel/demo';

function boxModel(sx: number, sy: number, sz: number, fill: (x: number, y: number, z: number) => number): VoxelModel {
  const data = new Uint16Array(sx * sy * sz);
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    data[x + y * sx + z * sx * sy] = fill(x, y, z);
  }
  return {
    size: { x: sx, y: sy, z: sz }, voxelSize: 0.1, data, palette: [0xff0000, 0x00ff00],
    meta: { name: 't', source: 'demo', createdAt: 0, archetype: 'blob' },
  };
}

const quadCount = (g: THREE.BufferGeometry) => g.index!.count / 6;

describe('buildVoxelGeometry', () => {
  it('meshes a solid single-color cube as 6 quads', () => {
    const g = buildVoxelGeometry(boxModel(4, 4, 4, () => 1));
    expect(quadCount(g)).toBe(6);
    expect(g.getAttribute('position').count).toBe(24);
  });

  it('never emits internal faces (two adjacent voxels of different colors)', () => {
    const m = boxModel(2, 1, 1, (x) => x + 1);
    const g = buildVoxelGeometry(m, { ao: false });
    // 2 voxels, 12 faces minus the 2 shared ones; different colors prevent merging -> 10 quads.
    expect(quadCount(g)).toBe(10);
    // No quad lies on the shared plane x = 1 with a normal along x.
    const pos = g.getAttribute('aVoxel'), nrm = g.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(nrm.getX(i)) === 1) expect(pos.getX(i)).not.toBe(1);
    }
  });

  it('merges same-color faces when AO is off', () => {
    const g = buildVoxelGeometry(boxModel(3, 1, 1, () => 1), { ao: false });
    expect(quadCount(g)).toBe(6);
  });

  it('does not merge across different AO values', () => {
    // An L-shape: AO on the floor-facing top faces near the wall differs from far ones.
    const m = boxModel(4, 2, 1, (x, y) => (y === 0 || x === 0 ? 1 : 0));
    const withAo = buildVoxelGeometry(m, { ao: true });
    const noAo = buildVoxelGeometry(m, { ao: false });
    expect(quadCount(withAo)).toBeGreaterThan(quadCount(noAo));
  });

  it('respects maxMerge', () => {
    const g = buildVoxelGeometry(boxModel(8, 1, 1, () => 1), { ao: false, maxMerge: 4 });
    // top/bottom/front/back split in 2 each, plus 2 end caps
    expect(quadCount(g)).toBe(10);
  });

  it('provides aVoxel lattice coordinates consistent with positions', () => {
    const m = createDemoModel(16);
    const g = buildVoxelGeometry(m);
    const av = g.getAttribute('aVoxel'), pos = g.getAttribute('position');
    expect(av).toBeDefined();
    expect(av.itemSize).toBe(3);
    const v = new THREE.Vector3();
    for (let i = 0; i < av.count; i += 7) {
      expect(Number.isInteger(av.getX(i))).toBe(true);
      voxelToLocal(m, av.getX(i), av.getY(i), av.getZ(i), v);
      expect(v.x).toBeCloseTo(pos.getX(i), 5);
      expect(v.y).toBeCloseTo(pos.getY(i), 5);
      expect(v.z).toBeCloseTo(pos.getZ(i), 5);
    }
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 5);
    expect(g.boundingBox!.max.x).toBeCloseTo(-g.boundingBox!.min.x, 1);
  });

  it('has outward-facing triangles (positive signed volume)', () => {
    const g = buildVoxelGeometry(createDemoModel(12));
    const pos = g.getAttribute('position'), idx = g.index!;
    let vol = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < idx.count; i += 3) {
      a.fromBufferAttribute(pos, idx.getX(i)); b.fromBufferAttribute(pos, idx.getX(i + 1)); c.fromBufferAttribute(pos, idx.getX(i + 2));
      vol += a.dot(b.clone().cross(c)) / 6;
    }
    expect(vol).toBeGreaterThan(0);
  });

  it('voxelToLocal / localToVoxel round-trip', () => {
    const m = boxModel(10, 20, 6, () => 1);
    const v = voxelToLocal(m, 5, 0, 3, new THREE.Vector3());
    expect(v.x).toBeCloseTo(0); expect(v.y).toBeCloseTo(0); expect(v.z).toBeCloseTo(0);
    const back = localToVoxel(m, voxelToLocal(m, 1.5, 7.25, 4, new THREE.Vector3()), new THREE.Vector3());
    expect(back.x).toBeCloseTo(1.5); expect(back.y).toBeCloseTo(7.25); expect(back.z).toBeCloseTo(4);
  });
});
