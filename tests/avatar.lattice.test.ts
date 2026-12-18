import { describe, expect, it } from 'vitest';
import type { VoxelModel } from '../src/core/contracts';
import { createDemoModel } from '../src/voxel/demo';
import {
  bilinear, buildLattice, EDGE_BEND, EDGE_SHEAR, EDGE_STRUCTURAL, isCellOccupied, locate, newCell, quadArea, toPixels,
  type Lattice, type Pixels,
} from '../src/avatar/lattice';
import { bestAngle, centerOfMass, wrapAngle } from '../src/avatar/frame';
import { computeEyeAnchors } from '../src/avatar/eyes';
import { buildPixelGeometry } from '../src/avatar/skin';

function rect(w: number, h: number): Pixels {
  return { w, h, data: new Uint16Array(w * h).fill(1) };
}

/** Rest grid positions in pixel space (stride 3, per grid vertex). */
function restGrid(lat: Lattice): Float32Array {
  const [nx, ny] = lat.dims;
  const out = new Float32Array(nx * ny * 3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const g = (i + j * nx) * 3;
    out[g] = lat.origin[0] + i * lat.cell; out[g + 1] = lat.origin[1] + j * lat.cell;
  }
  return out;
}

describe('2D pixel models', () => {
  it('the demo Bean is a 2D picture and toPixels copies it', () => {
    const m = createDemoModel();
    expect(m.size.z).toBe(1);
    const p = toPixels(m);
    expect(p.data).not.toBe(m.data);
    expect(Array.from(p.data)).toEqual(Array.from(m.data));
  });
  it('flattens an old 3D model to its front view', () => {
    const m: VoxelModel = { size: { x: 2, y: 1, z: 3 }, voxelSize: 0.1, data: new Uint16Array([1, 0, 0, 0, 0, 2]), palette: [1, 2],
      meta: { name: 'x', source: 'demo', createdAt: 0, archetype: 'blob' } };
    expect(Array.from(toPixels(m).data)).toEqual([1, 2]);
  });
});

describe('buildLattice (2D)', () => {
  it('builds a 2x2-cell sheet for an 8x8 square', () => {
    const lat = buildLattice(rect(8, 8), { cell: 4 });
    expect(lat.cellDims).toEqual([2, 2]);
    expect(lat.vertexGrid.length).toBe(9);
    expect(lat.quads.length / 4).toBe(4);
    const count = (k: number) => Array.from(lat.edgeKind).filter((e) => e === k).length;
    expect(count(EDGE_STRUCTURAL)).toBe(12);
    expect(count(EDGE_SHEAR)).toBe(8);
    expect(count(EDGE_BEND)).toBe(8); // 6 axis + 2 diagonal
    expect(lat.pixelCount).toBe(64);
  });

  it('quads wind counter-clockwise with the cell area', () => {
    const lat = buildLattice(toPixels(createDemoModel()));
    const pos = new Float32Array(lat.vertexGrid.length * 3);
    for (let v = 0; v < lat.vertexGrid.length; v++) { pos[v * 3] = lat.vertexPix[v * 2]; pos[v * 3 + 1] = lat.vertexPix[v * 2 + 1]; }
    for (let q = 0; q < lat.quads.length; q += 4) {
      expect(quadArea(pos, lat.quads[q], lat.quads[q + 1], lat.quads[q + 2], lat.quads[q + 3])).toBeCloseTo(lat.cell * lat.cell, 4);
    }
  });

  it('respects the vertex budget and covers every pixel with an occupied cell', () => {
    const p = toPixels(createDemoModel(40));
    const lat = buildLattice(p, { maxVertices: 120 });
    expect(lat.vertexGrid.length).toBeLessThanOrEqual(120);
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      if (!p.data[x + y * p.w]) continue;
      const i = Math.floor((x - lat.origin[0]) / lat.cell), j = Math.floor((y - lat.origin[1]) / lat.cell);
      expect(isCellOccupied(lat, i, j)).toBe(true);
    }
    let m = 0;
    for (const v of lat.vertexMass) { expect(v).toBeGreaterThan(0); m += v; }
    expect(m).toBeGreaterThan(0);
  });

  it('bilinear skinning reproduces rest positions exactly', () => {
    const p = toPixels(createDemoModel());
    const lat = buildLattice(p);
    const grid = restGrid(lat);
    const c = newCell(), out = [0, 0, 0];
    for (const [x, y] of [[5.5, 3.25], [10, 10], [12.75, 20.5], [p.w / 2, 1]]) {
      locate(lat, x, y, c);
      expect(isCellOccupied(lat, c.i, c.j)).toBe(true);
      bilinear(grid, c.base, lat.dims[0], c.u, c.v, out);
      expect(out[0]).toBeCloseTo(x, 5);
      expect(out[1]).toBeCloseTo(y, 5);
    }
  });
});

describe('2D frame', () => {
  it('recovers the rotation angle of a rotated, translated shape', () => {
    const rest = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, 0, 2, 0]);
    const mass = [1, 1, 1, 1, 1];
    const com0 = centerOfMass(rest, mass, 5, new Float64Array(3));
    for (let i = 0; i < 5; i++) { rest[i * 3] -= com0[0]; rest[i * 3 + 1] -= com0[1]; }
    for (const a of [0.3, -1.2, 2.9]) {
      const pos = new Float32Array(15);
      for (let i = 0; i < 5; i++) {
        pos[i * 3] = 4 + Math.cos(a) * rest[i * 3] - Math.sin(a) * rest[i * 3 + 1];
        pos[i * 3 + 1] = -2 + Math.sin(a) * rest[i * 3] + Math.cos(a) * rest[i * 3 + 1];
      }
      const com = centerOfMass(pos, mass, 5, new Float64Array(3));
      expect(com[0]).toBeCloseTo(4, 5);
      expect(bestAngle(pos, rest, mass, 5, com)).toBeCloseTo(a, 5);
    }
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(-Math.PI, 6);
  });
});

describe('pixel skin geometry + eyes', () => {
  it('one crisp quad per pixel plus an outline behind it, all inside occupied cells', () => {
    const m = createDemoModel();
    const p = toPixels(m);
    const lat = buildLattice(p);
    const g = buildPixelGeometry(p, m.palette, lat, m.voxelSize);
    const layer = g.getAttribute('aLayer'), frac = g.getAttribute('aFrac'), cell = g.getAttribute('aCell');
    let body = 0;
    for (let v = 0; v < layer.count; v++) {
      if (layer.getX(v) === 0) {
        body++;
        expect(frac.getX(v)).toBeGreaterThanOrEqual(-1e-6); expect(frac.getX(v)).toBeLessThanOrEqual(1 + 1e-6);
        expect(frac.getY(v)).toBeGreaterThanOrEqual(-1e-6); expect(frac.getY(v)).toBeLessThanOrEqual(1 + 1e-6);
      }
      const base = cell.getX(v);
      expect(isCellOccupied(lat, base % lat.dims[0], Math.floor(base / lat.dims[0]))).toBe(true);
    }
    expect(body / 4).toBe(lat.pixelCount);
    expect(layer.count).toBeGreaterThan(body); // outline present
    g.dispose();
  });
  it('places Bean\'s eyes from its eyeHint, inside the picture', () => {
    const m = createDemoModel();
    const a = computeEyeAnchors(m, toPixels(m));
    expect(a.left.x).toBeGreaterThan(a.right.x); // creature's left = viewer's right
    for (const e of [a.left, a.right]) { expect(e.x).toBeGreaterThan(0); expect(e.x).toBeLessThan(m.size.x); expect(e.y).toBeLessThan(m.size.y); }
    expect(a.radiusPx).toBeGreaterThan(1);
  });
});
