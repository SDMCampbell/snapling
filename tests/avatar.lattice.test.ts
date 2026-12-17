import { describe, expect, it } from 'vitest';
import type { VoxelModel } from '../src/core/contracts';
import { createDemoModel } from '../src/voxel/demo';
import { buildVoxelGeometry } from '../src/voxel/mesh';
import {
  buildLattice, cornerOffsets, EDGE_STRUCTURAL, isCellOccupied, locate, trilinear, type CellCoord, type Lattice,
} from '../src/avatar/lattice';
import { centerOfMass, covariance, extractRotation, rotate, yawOf } from '../src/avatar/frame';
import { prepareSkinnedGeometry } from '../src/avatar/skin';

function boxModel(sx: number, sy: number, sz: number): VoxelModel {
  const data = new Uint16Array(sx * sy * sz).fill(1);
  return { size: { x: sx, y: sy, z: sz }, voxelSize: 0.05, data, palette: [0xff0000],
    meta: { name: 'box', source: 'demo', createdAt: 0, archetype: 'blob' } };
}

/** Rest grid positions in voxel space (stride 3, per grid vertex). */
function restGrid(lat: Lattice): Float32Array {
  const [nx, ny, nz] = lat.dims;
  const out = new Float32Array(nx * ny * nz * 3);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const g = (i + j * nx + k * nx * ny) * 3;
    out[g] = lat.origin[0] + i * lat.cell; out[g + 1] = lat.origin[1] + j * lat.cell; out[g + 2] = lat.origin[2] + k * lat.cell;
  }
  return out;
}
const cc = (): CellCoord => ({ i: 0, j: 0, k: 0, base: 0, u: 0, v: 0, w: 0 });

describe('buildLattice', () => {
  it('builds a 2x2x2-cell lattice for an 8^3 box', () => {
    const lat = buildLattice(boxModel(8, 8, 8), { cell: 4 });
    expect(lat.cellDims).toEqual([2, 2, 2]);
    expect(lat.vertexGrid.length).toBe(27);
    expect(lat.occupiedCells.length).toBe(8);
    let structural = 0;
    for (const k of lat.edgeKind) if (k === EDGE_STRUCTURAL) structural++;
    expect(structural).toBe(54);
    expect(lat.tets.length / 4).toBe(48);
    expect(lat.faces.length / 3).toBe(48); // 6 sides x 4 quads x 2 triangles
  });

  it('winds boundary faces outward and tetrahedra consistently', () => {
    const lat = buildLattice(createDemoModel(), {});
    const p = lat.vertexVoxel;
    const n = lat.vertexGrid.length;
    const c = [0, 0, 0];
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c[a] += p[i * 3 + a] / n;
    let outward = 0;
    for (let f = 0; f < lat.faces.length; f += 3) {
      const [a, b, d] = [lat.faces[f], lat.faces[f + 1], lat.faces[f + 2]];
      const e1 = [0, 1, 2].map((k) => p[b * 3 + k] - p[a * 3 + k]);
      const e2 = [0, 1, 2].map((k) => p[d * 3 + k] - p[a * 3 + k]);
      const nrm = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const cen = [0, 1, 2].map((k) => (p[a * 3 + k] + p[b * 3 + k] + p[d * 3 + k]) / 3 - c[k]);
      if (nrm[0] * cen[0] + nrm[1] * cen[1] + nrm[2] * cen[2] > 0) outward++;
    }
    // The egg is convex-ish: practically every boundary face points away from the center.
    expect(outward / (lat.faces.length / 3)).toBeGreaterThan(0.95);
    const signs = new Set<number>();
    for (let t = 0; t < lat.tets.length; t += 4) {
      const v = [0, 1, 2, 3].map((q) => [0, 1, 2].map((k) => p[lat.tets[t + q] * 3 + k]));
      const a = v[1].map((x, k) => x - v[0][k]), b = v[2].map((x, k) => x - v[0][k]), d = v[3].map((x, k) => x - v[0][k]);
      const vol = a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
      expect(Math.abs(vol)).toBeGreaterThan(1e-6);
      signs.add(Math.sign(vol));
    }
    expect(signs.size).toBe(1);
  });

  it('stays within the mobile vertex budget and covers every solid voxel', () => {
    const m = createDemoModel(32);
    const lat = buildLattice(m, { maxVertices: 240 });
    expect(lat.vertexGrid.length).toBeLessThanOrEqual(240);
    expect(lat.cell).toBeGreaterThanOrEqual(3);
    const { x: sx, y: sy, z: sz } = m.size;
    let covered = 0, solid = 0;
    for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
      if (!m.data[x + y * sx + z * sx * sy]) continue;
      solid++;
      const i = Math.floor((x - lat.origin[0]) / lat.cell), j = Math.floor((y - lat.origin[1]) / lat.cell), k = Math.floor((z - lat.origin[2]) / lat.cell);
      if (isCellOccupied(lat, i, j, k)) covered++;
    }
    expect(covered).toBe(solid);
    // Feet sit exactly on the lattice bottom.
    expect(lat.origin[1]).toBe(0);
    let mass = 0;
    for (const w of lat.vertexMass) { expect(w).toBeGreaterThan(0); mass += w; }
    expect(mass).toBeGreaterThan(0);
  });
});

describe('trilinear skinning math', () => {
  it('reproduces rest positions and a cell-sized Jacobian', () => {
    const lat = buildLattice(createDemoModel(), {});
    const grid = restGrid(lat), offs = cornerOffsets(lat);
    const out = new Float32Array(3), jac = new Float32Array(9);
    const c = cc();
    for (let s = 0; s < 200; s++) {
      const x = 4 + ((s * 7.31) % 16), y = 2 + ((s * 3.77) % 20), z = 3 + ((s * 5.13) % 12);
      locate(lat, x, y, z, c);
      if (!isCellOccupied(lat, c.i, c.j, c.k)) continue;
      trilinear(grid, c.base, offs, c.u, c.v, c.w, out, jac);
      if (c.u > 0 && c.u < 1 && c.v > 0 && c.v < 1 && c.w > 0 && c.w < 1) {
        expect(out[0]).toBeCloseTo(x, 4); expect(out[1]).toBeCloseTo(y, 4); expect(out[2]).toBeCloseTo(z, 4);
      }
      expect(jac[0]).toBeCloseTo(lat.cell, 5); expect(jac[4]).toBeCloseTo(lat.cell, 5); expect(jac[8]).toBeCloseTo(lat.cell, 5);
      expect(jac[1]).toBeCloseTo(0, 5); expect(jac[3]).toBeCloseTo(0, 5);
    }
  });

  it('agrees across shared cell faces under deformation (crack-free)', () => {
    const lat = buildLattice(boxModel(8, 8, 8), { cell: 4 });
    const grid = restGrid(lat), offs = cornerOffsets(lat);
    for (let g = 0; g < grid.length; g++) grid[g] += Math.sin(g * 12.9898) * 0.7; // random-ish deformation
    const a = new Float32Array(3), b = new Float32Array(3);
    const [nx, ny] = lat.dims;
    // Point on the plane x = 4 shared by cells (0,j,k) and (1,j,k).
    const y = 2.3, z = 5.1;
    const fy = y / 4, fz = (z - 4) / 4;
    trilinear(grid, 0 + 0 * nx + 1 * nx * ny, offs, 1, fy, fz, a);
    trilinear(grid, 1 + 0 * nx + 1 * nx * ny, offs, 0, fy, fz, b);
    for (let k = 0; k < 3; k++) expect(a[k]).toBeCloseTo(b[k], 5);
  });

  it('skins every mesh vertex from an occupied cell back to its voxel position', () => {
    const m = createDemoModel();
    const lat = buildLattice(m, {});
    const geo = prepareSkinnedGeometry(buildVoxelGeometry(m, { maxMerge: lat.cell }), lat);
    const grid = restGrid(lat), offs = cornerOffsets(lat);
    const vox = geo.getAttribute('aVoxel'), cell = geo.getAttribute('aCell'), frac = geo.getAttribute('aFrac');
    const out = new Float32Array(3);
    const [nx, ny] = lat.dims;
    expect(geo.getAttribute('position').count % 3).toBe(0);
    for (let v = 0; v < vox.count; v++) {
      const base = cell.getX(v);
      const i = base % nx, j = Math.floor(base / nx) % ny, k = Math.floor(base / (nx * ny));
      expect(isCellOccupied(lat, i, j, k)).toBe(true);
      trilinear(grid, base, offs, frac.getX(v), frac.getY(v), frac.getZ(v), out);
      expect(out[0]).toBeCloseTo(vox.getX(v), 4);
      expect(out[1]).toBeCloseTo(vox.getY(v), 4);
      expect(out[2]).toBeCloseTo(vox.getZ(v), 4);
    }
  });
});

describe('rigid frame extraction', () => {
  it('recovers large rotations from a deformed point cloud', () => {
    const lat = buildLattice(createDemoModel(), {});
    const n = lat.vertexGrid.length;
    const com = centerOfMass(lat.vertexVoxel, lat.vertexMass, n, new Float64Array(3));
    const rest = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) rest[i] = lat.vertexVoxel[i] - com[i % 3];
    for (const [ax, ang] of [[[0, 1, 0], 2.9], [[1, 0, 0], 1.6], [[0.3, 0.8, -0.52], -2.2]] as const) {
      const l = Math.hypot(...ax);
      const s = Math.sin(ang / 2) / l;
      const qTrue = new Float64Array([ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]);
      const pos = new Float32Array(n * 3);
      const t = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        rotate(qTrue, rest[i * 3] * 1.1, rest[i * 3 + 1] * 0.85, rest[i * 3 + 2] * 1.05, t); // + squash
        pos[i * 3] = t[0] + 5; pos[i * 3 + 1] = t[1] + 1; pos[i * 3 + 2] = t[2] - 2;
      }
      const c = centerOfMass(pos, lat.vertexMass, n, new Float64Array(3));
      const A = covariance(pos, rest, lat.vertexMass, n, c, new Float64Array(9));
      const q = new Float64Array([0, 0, 0, 1]);
      extractRotation(A, q, 40);
      const dot = Math.abs(q[0] * qTrue[0] + q[1] * qTrue[1] + q[2] * qTrue[2] + q[3] * qTrue[3]);
      expect(dot).toBeGreaterThan(0.999);
    }
  });

  it('measures yaw of the forward axis', () => {
    const a = 0.7;
    expect(yawOf([0, Math.sin(a / 2), 0, Math.cos(a / 2)])).toBeCloseTo(a, 6);
  });
});
