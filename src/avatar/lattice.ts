/**
 * Pure lattice math for the living avatar (no three.js / Jolt imports, unit tested).
 *
 * A VoxelModel is covered by a coarse regular grid of "cells" (CELL x CELL x CELL voxels).
 * Every cell that contains at least one solid voxel is "occupied"; the corners of occupied cells
 * become the soft-body vertices. The crisp voxel mesh is skinned to this lattice by trilinear
 * interpolation of the 8 corners of the cell that contains each mesh vertex.
 *
 * Coordinates:
 *   voxel space  = lattice-corner coordinates of the VoxelModel (voxel (x,y,z) spans [x,x+1]...)
 *   grid space   = (voxel - origin) / cell  (integer at lattice vertices)
 *   local meters = voxelToLocal (x,z centered on the model grid, y = 0 at the bottom)
 */
import type { VoxelModel } from '../core/contracts';

export const EDGE_STRUCTURAL = 0;
export const EDGE_SHEAR = 1;
export const EDGE_BEND = 2;

export interface Lattice {
  /** Voxels per cell edge. */
  cell: number;
  /** Voxel-space coordinate of grid vertex (0,0,0). Integers. */
  origin: [number, number, number];
  /** Number of cells per axis. */
  cellDims: [number, number, number];
  /** Number of grid vertices per axis (cellDims + 1). */
  dims: [number, number, number];
  /** Per cell (x + y*cx + z*cx*cy): number of solid voxels inside (0 = unoccupied). */
  cellFill: Uint16Array;
  /** Indices of occupied cells. */
  occupiedCells: Int32Array;
  /** Per grid vertex (x + y*nx + z*nx*ny): compact soft-body vertex index, or -1. */
  gridToVertex: Int32Array;
  /** Per compact vertex: grid index. */
  vertexGrid: Int32Array;
  /** Per compact vertex: voxel-space position (xyz). */
  vertexVoxel: Float32Array;
  /** Per compact vertex: relative mass (sum of the fill of adjacent cells / 8, floored). */
  vertexMass: Float32Array;
  /** Edge pairs (compact vertex indices) and their kind (EDGE_*). */
  edges: Uint32Array;
  edgeKind: Uint8Array;
  /** Tetrahedra (4 compact indices each), 6 per occupied cell. */
  tets: Uint32Array;
  /** Boundary triangles (3 compact indices each), wound CCW seen from outside. */
  faces: Uint32Array;
  /** Number of solid voxels in the model. */
  voxelCount: number;
}

export interface LatticeOptions {
  /** Upper bound on soft-body vertices (mobile budget). Default 260. */
  maxVertices?: number;
  /** Force a cell size (voxels); otherwise chosen automatically. */
  cell?: number;
  /** Smallest / largest automatic cell size. Defaults 3 / 10. */
  minCell?: number;
  maxCell?: number;
}

/** Bounds of the solid voxels: [minX, minY, minZ, maxX, maxY, maxZ] (inclusive), or null if empty. */
export function solidBounds(model: VoxelModel): [number, number, number, number, number, number] | null {
  const { x: sx, y: sy, z: sz } = model.size;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -1, y1 = -1, z1 = -1;
  const d = model.data;
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) {
    const row = y * sx + z * sx * sy;
    for (let x = 0; x < sx; x++) {
      if (d[row + x] === 0) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
  }
  return x1 < 0 ? null : [x0, y0, z0, x1, y1, z1];
}

// Tetrahedra filling a cube (same split as Jolt's SoftBodySharedSettings::sCreateCube).
const TETS: ReadonlyArray<ReadonlyArray<readonly [number, number, number]>> = [
  [[0, 0, 0], [0, 1, 1], [0, 0, 1], [1, 1, 1]],
  [[0, 0, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]],
  [[0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1]],
  [[0, 0, 0], [1, 0, 1], [1, 0, 0], [1, 1, 1]],
  [[0, 0, 0], [1, 1, 0], [0, 1, 0], [1, 1, 1]],
  [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]],
];

function layoutFor(model: VoxelModel, b: [number, number, number, number, number, number], cell: number) {
  const ext = [b[3] - b[0] + 1, b[4] - b[1] + 1, b[5] - b[2] + 1];
  const cellDims: [number, number, number] = [
    Math.max(1, Math.ceil(ext[0] / cell)),
    Math.max(1, Math.ceil(ext[1] / cell)),
    Math.max(1, Math.ceil(ext[2] / cell)),
  ];
  // Center the grid over the solid bounds on x/z; align the bottom exactly with the feet.
  const origin: [number, number, number] = [
    b[0] - Math.floor((cellDims[0] * cell - ext[0]) / 2),
    b[1],
    b[2] - Math.floor((cellDims[2] * cell - ext[2]) / 2),
  ];
  const [cx, cy, cz] = cellDims;
  const cellFill = new Uint16Array(cx * cy * cz);
  const { x: sx, y: sy, z: sz } = model.size;
  const d = model.data;
  let voxelCount = 0;
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    if (d[x + y * sx + z * sx * sy] === 0) continue;
    voxelCount++;
    const i = Math.floor((x - origin[0]) / cell);
    const j = Math.floor((y - origin[1]) / cell);
    const k = Math.floor((z - origin[2]) / cell);
    cellFill[i + j * cx + k * cx * cy]++;
  }
  // Count lattice vertices.
  const nx = cx + 1, ny = cy + 1, nz = cz + 1;
  const used = new Uint8Array(nx * ny * nz);
  let verts = 0;
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    if (cellFill[i + j * cx + k * cx * cy] === 0) continue;
    for (let c = 0; c < 8; c++) {
      const g = (i + (c & 1)) + (j + ((c >> 1) & 1)) * nx + (k + ((c >> 2) & 1)) * nx * ny;
      if (!used[g]) { used[g] = 1; verts++; }
    }
  }
  return { cellDims, origin, cellFill, used, verts, voxelCount };
}

/** Pick the cell size: the smallest one (>= minCell) whose lattice fits the vertex budget. */
export function chooseCellSize(model: VoxelModel, opts: LatticeOptions = {}): number {
  const b = solidBounds(model);
  if (!b) return 1;
  const maxV = opts.maxVertices ?? 260;
  const maxDim = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]) + 1;
  const minCell = Math.max(1, opts.minCell ?? Math.min(3, Math.ceil(maxDim / 3)));
  const maxCell = Math.max(minCell, opts.maxCell ?? 10);
  // Aim for ~6-8 cells on the longest axis, then grow until the budget fits.
  let c = Math.max(minCell, Math.min(maxCell, Math.ceil(maxDim / 7)));
  while (c < maxCell && layoutFor(model, b, c).verts > maxV) c++;
  return c;
}

export function buildLattice(model: VoxelModel, opts: LatticeOptions = {}): Lattice {
  const b = solidBounds(model);
  if (!b) throw new Error('buildLattice: model has no solid voxels');
  const cell = opts.cell ?? chooseCellSize(model, opts);
  const { cellDims, origin, cellFill, used, voxelCount } = layoutFor(model, b, cell);
  const [cx, cy, cz] = cellDims;
  const nx = cx + 1, ny = cy + 1, nz = cz + 1;
  const nGrid = nx * ny * nz;

  const gridToVertex = new Int32Array(nGrid).fill(-1);
  const vertexGridList: number[] = [];
  for (let g = 0; g < nGrid; g++) if (used[g]) { gridToVertex[g] = vertexGridList.length; vertexGridList.push(g); }
  const nV = vertexGridList.length;
  const vertexGrid = Int32Array.from(vertexGridList);
  const vertexVoxel = new Float32Array(nV * 3);
  for (let v = 0; v < nV; v++) {
    const g = vertexGrid[v];
    const i = g % nx, j = Math.floor(g / nx) % ny, k = Math.floor(g / (nx * ny));
    vertexVoxel[v * 3] = origin[0] + i * cell;
    vertexVoxel[v * 3 + 1] = origin[1] + j * cell;
    vertexVoxel[v * 3 + 2] = origin[2] + k * cell;
  }

  const occupied: number[] = [];
  for (let c = 0; c < cellFill.length; c++) if (cellFill[c] > 0) occupied.push(c);

  // Mass: each occupied cell spreads its voxel count over its 8 corners.
  const vertexMass = new Float32Array(nV);
  const cellVol = cell * cell * cell;
  for (const c of occupied) {
    const i = c % cx, j = Math.floor(c / cx) % cy, k = Math.floor(c / (cx * cy));
    // Light floor so sparse cells are not weightless (keeps the solver well conditioned).
    const m = Math.max(cellFill[c], cellVol * 0.15) / 8;
    for (let q = 0; q < 8; q++) {
      const g = (i + (q & 1)) + (j + ((q >> 1) & 1)) * nx + (k + ((q >> 2) & 1)) * nx * ny;
      vertexMass[gridToVertex[g]] += m;
    }
  }

  const gIdx = (i: number, j: number, k: number) => i + j * nx + k * nx * ny;
  const edgeSet = new Map<number, number>(); // key -> kind (lowest kind wins)
  const addEdge = (ga: number, gb: number, kind: number) => {
    const a = gridToVertex[ga], b2 = gridToVertex[gb];
    if (a < 0 || b2 < 0 || a === b2) return;
    const lo = Math.min(a, b2), hi = Math.max(a, b2);
    const key = lo * nV + hi;
    const prev = edgeSet.get(key);
    if (prev === undefined || kind < prev) edgeSet.set(key, kind);
  };

  const tets: number[] = [];
  const faces: number[] = [];
  const isOcc = (i: number, j: number, k: number) =>
    i >= 0 && j >= 0 && k >= 0 && i < cx && j < cy && k < cz && cellFill[i + j * cx + k * cx * cy] > 0;

  for (const c of occupied) {
    const i = c % cx, j = Math.floor(c / cx) % cy, k = Math.floor(c / (cx * cy));
    const corner = (a: number, b2: number, d: number) => gIdx(i + a, j + b2, k + d);
    // 12 structural edges.
    for (let a = 0; a < 2; a++) for (let b2 = 0; b2 < 2; b2++) {
      addEdge(corner(0, a, b2), corner(1, a, b2), EDGE_STRUCTURAL);
      addEdge(corner(a, 0, b2), corner(a, 1, b2), EDGE_STRUCTURAL);
      addEdge(corner(a, b2, 0), corner(a, b2, 1), EDGE_STRUCTURAL);
    }
    // Face diagonals (2 per face, 6 faces) + 4 body diagonals = shear.
    for (let s = 0; s < 2; s++) {
      addEdge(corner(s, 0, 0), corner(s, 1, 1), EDGE_SHEAR); addEdge(corner(s, 1, 0), corner(s, 0, 1), EDGE_SHEAR);
      addEdge(corner(0, s, 0), corner(1, s, 1), EDGE_SHEAR); addEdge(corner(1, s, 0), corner(0, s, 1), EDGE_SHEAR);
      addEdge(corner(0, 0, s), corner(1, 1, s), EDGE_SHEAR); addEdge(corner(1, 0, s), corner(0, 1, s), EDGE_SHEAR);
    }
    addEdge(corner(0, 0, 0), corner(1, 1, 1), EDGE_SHEAR);
    addEdge(corner(1, 0, 0), corner(0, 1, 1), EDGE_SHEAR);
    addEdge(corner(0, 1, 0), corner(1, 0, 1), EDGE_SHEAR);
    addEdge(corner(0, 0, 1), corner(1, 1, 0), EDGE_SHEAR);
    // Volume tetrahedra.
    for (const t of TETS) for (const p of t) tets.push(gridToVertex[corner(p[0], p[1], p[2])]);
    // Boundary faces.
    for (let d = 0; d < 3; d++) for (let sgn = -1; sgn <= 1; sgn += 2) {
      const n = [0, 0, 0]; n[d] = sgn;
      if (isOcc(i + n[0], j + n[1], k + n[2])) continue;
      const u = (d + 1) % 3, w = (d + 2) % 3;
      const quad: number[] = [];
      const off = [0, 0, 0];
      // (u,w) corners CCW seen from +d.
      const uw = [[0, 0], [1, 0], [1, 1], [0, 1]];
      for (const [cu, cw] of uw) {
        off[d] = sgn > 0 ? 1 : 0; off[u] = cu; off[w] = cw;
        quad.push(gridToVertex[corner(off[0], off[1], off[2])]);
      }
      if (sgn > 0) faces.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]);
      else faces.push(quad[0], quad[2], quad[1], quad[0], quad[3], quad[2]);
    }
  }

  // Bend edges: skip-one along each axis where both halves are structural edges.
  const structural = new Set<number>();
  for (const [key, kind] of edgeSet) if (kind === EDGE_STRUCTURAL) structural.add(key);
  const hasStruct = (ga: number, gb: number) => {
    const a = gridToVertex[ga], b2 = gridToVertex[gb];
    if (a < 0 || b2 < 0) return false;
    return structural.has(Math.min(a, b2) * nV + Math.max(a, b2));
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const g = gIdx(i, j, k);
    if (gridToVertex[g] < 0) continue;
    if (i + 2 < nx && hasStruct(g, gIdx(i + 1, j, k)) && hasStruct(gIdx(i + 1, j, k), gIdx(i + 2, j, k))) addEdge(g, gIdx(i + 2, j, k), EDGE_BEND);
    if (j + 2 < ny && hasStruct(g, gIdx(i, j + 1, k)) && hasStruct(gIdx(i, j + 1, k), gIdx(i, j + 2, k))) addEdge(g, gIdx(i, j + 2, k), EDGE_BEND);
    if (k + 2 < nz && hasStruct(g, gIdx(i, j, k + 1)) && hasStruct(gIdx(i, j, k + 1), gIdx(i, j, k + 2))) addEdge(g, gIdx(i, j, k + 2), EDGE_BEND);
  }

  const edges = new Uint32Array(edgeSet.size * 2);
  const edgeKind = new Uint8Array(edgeSet.size);
  let e = 0;
  for (const [key, kind] of edgeSet) {
    edges[e * 2] = Math.floor(key / nV);
    edges[e * 2 + 1] = key % nV;
    edgeKind[e] = kind;
    e++;
  }

  return {
    cell, origin, cellDims, dims: [nx, ny, nz], cellFill,
    occupiedCells: Int32Array.from(occupied),
    gridToVertex, vertexGrid, vertexVoxel, vertexMass,
    edges, edgeKind, tets: Uint32Array.from(tets), faces: Uint32Array.from(faces), voxelCount,
  };
}

export function isCellOccupied(lat: Lattice, i: number, j: number, k: number): boolean {
  const [cx, cy, cz] = lat.cellDims;
  return i >= 0 && j >= 0 && k >= 0 && i < cx && j < cy && k < cz && lat.cellFill[i + j * cx + k * cx * cy] > 0;
}

export interface CellCoord {
  /** Cell coords. */
  i: number; j: number; k: number;
  /** Grid index of the cell's (0,0,0) corner. */
  base: number;
  /** Fractional position inside the cell, each in [0,1]. */
  u: number; v: number; w: number;
}

/**
 * Locate a voxel-space point in an occupied cell. Points on shared cell faces/edges are valid in
 * either neighbour (trilinear interpolation agrees there), so any occupied candidate is used.
 * Points outside every occupied cell snap to the nearest occupied cell (clamped).
 */
export function locate(lat: Lattice, x: number, y: number, z: number, out: CellCoord): CellCoord {
  const c = lat.cell;
  const g = [(x - lat.origin[0]) / c, (y - lat.origin[1]) / c, (z - lat.origin[2]) / c];
  const cand: number[][] = [[], [], []];
  for (let a = 0; a < 3; a++) {
    const r = Math.round(g[a]);
    if (Math.abs(g[a] - r) < 1e-4) cand[a].push(r - 1, r); else cand[a].push(Math.floor(g[a]));
  }
  for (const i of cand[0]) for (const j of cand[1]) for (const k of cand[2]) {
    if (isCellOccupied(lat, i, j, k)) return fill(lat, i, j, k, g, out);
  }
  // Fallback: nearest occupied cell center.
  let best = -1, bestD = Infinity;
  const [cx, cy] = lat.cellDims;
  for (let n = 0; n < lat.occupiedCells.length; n++) {
    const cc = lat.occupiedCells[n];
    const i = cc % cx, j = Math.floor(cc / cx) % cy, k = Math.floor(cc / (cx * cy));
    const d = (i + 0.5 - g[0]) ** 2 + (j + 0.5 - g[1]) ** 2 + (k + 0.5 - g[2]) ** 2;
    if (d < bestD) { bestD = d; best = cc; }
  }
  const i = best % cx, j = Math.floor(best / cx) % cy, k = Math.floor(best / (cx * cy));
  return fill(lat, i, j, k, g, out);
}

function fill(lat: Lattice, i: number, j: number, k: number, g: number[], out: CellCoord): CellCoord {
  const [nx, ny] = lat.dims;
  out.i = i; out.j = j; out.k = k;
  out.base = i + j * nx + k * nx * ny;
  out.u = Math.min(1, Math.max(0, g[0] - i));
  out.v = Math.min(1, Math.max(0, g[1] - j));
  out.w = Math.min(1, Math.max(0, g[2] - k));
  return out;
}

/** Grid-index offsets of the 8 corners of a cell, ordered (dx + 2*dy + 4*dz). */
export function cornerOffsets(lat: Lattice): Int32Array {
  const [nx, ny] = lat.dims;
  const o = new Int32Array(8);
  for (let q = 0; q < 8; q++) o[q] = (q & 1) + ((q >> 1) & 1) * nx + ((q >> 2) & 1) * nx * ny;
  return o;
}

/**
 * Trilinear interpolation of a cell. `pos` holds xyz per *grid* vertex (stride 3).
 * Writes the point to out[0..2] and, if jac is given, the 3 Jacobian columns d/du, d/dv, d/dw
 * (jac[0..8], column-major).
 */
export function trilinear(
  pos: ArrayLike<number>, base: number, offs: Int32Array, u: number, v: number, w: number,
  out: Float32Array | number[], jac?: Float32Array | number[],
): void {
  for (let a = 0; a < 3; a++) {
    const p000 = pos[(base + offs[0]) * 3 + a], p100 = pos[(base + offs[1]) * 3 + a];
    const p010 = pos[(base + offs[2]) * 3 + a], p110 = pos[(base + offs[3]) * 3 + a];
    const p001 = pos[(base + offs[4]) * 3 + a], p101 = pos[(base + offs[5]) * 3 + a];
    const p011 = pos[(base + offs[6]) * 3 + a], p111 = pos[(base + offs[7]) * 3 + a];
    const x00 = p000 + (p100 - p000) * u, x10 = p010 + (p110 - p010) * u;
    const x01 = p001 + (p101 - p001) * u, x11 = p011 + (p111 - p011) * u;
    const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
    out[a] = y0 + (y1 - y0) * w;
    if (jac) {
      // d/du
      const du00 = p100 - p000, du10 = p110 - p010, du01 = p101 - p001, du11 = p111 - p011;
      const du0 = du00 + (du10 - du00) * v, du1 = du01 + (du11 - du01) * v;
      jac[a] = du0 + (du1 - du0) * w;
      // d/dv
      const dv0 = x10 - x00, dv1 = x11 - x01;
      jac[3 + a] = dv0 + (dv1 - dv0) * w;
      // d/dw
      jac[6 + a] = y1 - y0;
    }
  }
}
