/**
 * Pure 2D lattice math for the living pixel creature (no three.js / Jolt imports; unit tested).
 *
 * The creature is a 2D pixel picture (VoxelModel with size.z === 1; older 3D models are flattened
 * by `toPixels`). A coarse grid of square "cells" (CELL x CELL pixels) covers it; every cell with at
 * least one solid pixel is occupied and its 4 corners become soft-body vertices on z = 0. The crisp
 * pixel mesh is skinned to the lattice by bilinear interpolation of its cell's 4 corners, so pixels
 * stay crisp squares that bend.
 *
 * Coordinates:
 *   pixel space = lattice-corner coordinates of the picture (pixel (x,y) spans [x,x+1] x [y,y+1],
 *                 y = 0 is the bottom row)
 *   grid space  = (pixel - origin) / cell (integer at lattice vertices)
 *   local m     = ((x - w/2) * s, y * s, 0) like voxelToLocal (x centered, feet at y = 0)
 */
import type { VoxelModel } from '../core/contracts';

export const EDGE_STRUCTURAL = 0;
export const EDGE_SHEAR = 1;
export const EDGE_BEND = 2;

/** A flat pixel picture: data[x + y * w] = palette index + 1 (0 = empty). */
export interface Pixels {
  w: number;
  h: number;
  data: Uint16Array;
}

/**
 * The model as a 2D picture. size.z === 1 is used as is (copied); a 3D model is flattened to what
 * you'd see from the front (+Z), so the avatar still works with old 3D demo models.
 */
export function toPixels(model: VoxelModel): Pixels {
  const { x: w, y: h, z: d } = model.size;
  const data = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    for (let z = d - 1; z >= 0; z--) {
      const v = model.data[x + y * w + z * w * h];
      if (v !== 0) { data[x + y * w] = v; break; }
    }
  }
  return { w, h, data };
}

export const pixelAt = (p: Pixels, x: number, y: number): number =>
  x < 0 || y < 0 || x >= p.w || y >= p.h ? 0 : p.data[x + y * p.w];

/** Bounds of the solid pixels: [minX, minY, maxX, maxY] (inclusive), or null if empty. */
export function pixelBounds(p: Pixels): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    if (p.data[x + y * p.w] === 0) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

export interface Lattice {
  /** Pixels per cell edge. */
  cell: number;
  /** Pixel-space coordinate of grid vertex (0,0). Integers. */
  origin: [number, number];
  /** Cells per axis. */
  cellDims: [number, number];
  /** Grid vertices per axis (cellDims + 1). */
  dims: [number, number];
  /** Per cell (i + j*cx): number of solid pixels inside. */
  cellFill: Uint16Array;
  /** Indices of occupied cells. */
  occupiedCells: Int32Array;
  /** Per grid vertex (i + j*nx): compact soft-body vertex index, or -1. */
  gridToVertex: Int32Array;
  /** Per compact vertex: grid index. */
  vertexGrid: Int32Array;
  /** Per compact vertex: pixel-space position (xy, stride 2). */
  vertexPix: Float32Array;
  /** Per compact vertex: relative mass (adjacent cells' fill / 4, floored). */
  vertexMass: Float32Array;
  /** Edge pairs (compact indices) and their kind (EDGE_*). */
  edges: Uint32Array;
  edgeKind: Uint8Array;
  /** Per occupied cell: 4 compact vertex indices, counter-clockwise (00, 10, 11, 01). */
  quads: Uint32Array;
  /** Number of solid pixels. */
  pixelCount: number;
}

export interface LatticeOptions {
  /** Upper bound on soft-body vertices. Default 260. */
  maxVertices?: number;
  /** Force a cell size (pixels). */
  cell?: number;
  /** Smallest automatic cell size. Default 2. */
  minCell?: number;
}

function cellHasPixel(p: Pixels, cell: number, origin: [number, number], i: number, j: number): boolean {
  const x0 = origin[0] + i * cell, y0 = origin[1] + j * cell;
  for (let y = y0; y < y0 + cell; y++) for (let x = x0; x < x0 + cell; x++) if (pixelAt(p, x, y) !== 0) return true;
  return false;
}

function countVertices(p: Pixels, cell: number, origin: [number, number], cd: [number, number]): number {
  const nx = cd[0] + 1;
  const used = new Uint8Array(nx * (cd[1] + 1));
  let n = 0;
  for (let j = 0; j < cd[1]; j++) for (let i = 0; i < cd[0]; i++) {
    if (!cellHasPixel(p, cell, origin, i, j)) continue;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const g = i + a + (j + b) * nx;
      if (!used[g]) { used[g] = 1; n++; }
    }
  }
  return n;
}

function frame(p: Pixels, cell: number): { origin: [number, number]; cellDims: [number, number] } {
  const b = pixelBounds(p)!;
  const W = b[2] - b[0] + 1, H = b[3] - b[1] + 1;
  const cx = Math.ceil(W / cell), cy = Math.ceil(H / cell);
  // center the grid horizontally on the silhouette; feet on the bottom row
  const ox = b[0] - Math.floor((cx * cell - W) / 2);
  return { origin: [ox, b[1]], cellDims: [cx, cy] };
}

/** Smallest cell size (>= minCell) whose lattice fits the vertex budget. */
export function chooseCellSize(p: Pixels, opts: LatticeOptions = {}): number {
  if (opts.cell) return opts.cell;
  const max = opts.maxVertices ?? 260;
  let cell = Math.max(opts.minCell ?? 2, 2);
  for (; cell < 64; cell++) {
    const f = frame(p, cell);
    if (countVertices(p, cell, f.origin, f.cellDims) <= max) break;
  }
  return cell;
}

export function buildLattice(p: Pixels, opts: LatticeOptions = {}): Lattice {
  if (!pixelBounds(p)) throw new Error('buildLattice: empty picture');
  const cell = chooseCellSize(p, opts);
  const { origin, cellDims } = frame(p, cell);
  const [cx, cy] = cellDims;
  const dims: [number, number] = [cx + 1, cy + 1];
  const nx = dims[0];

  const cellFill = new Uint16Array(cx * cy);
  let pixelCount = 0;
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    if (p.data[x + y * p.w] === 0) continue;
    pixelCount++;
    const i = Math.floor((x - origin[0]) / cell), j = Math.floor((y - origin[1]) / cell);
    cellFill[i + j * cx]++;
  }
  const occ: number[] = [];
  for (let c = 0; c < cellFill.length; c++) if (cellFill[c] > 0) occ.push(c);

  const gridToVertex = new Int32Array(dims[0] * dims[1]).fill(-1);
  const vertexGrid: number[] = [];
  const massAcc: number[] = [];
  const minFill = 0.3 * cell * cell; // light corner vertices get shoved around (and fold) by contacts
  for (const c of occ) {
    const i = c % cx, j = Math.floor(c / cx);
    const share = Math.max(cellFill[c], minFill) / 4;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const g = i + a + (j + b) * nx;
      if (gridToVertex[g] < 0) { gridToVertex[g] = vertexGrid.length; vertexGrid.push(g); massAcc.push(0); }
      massAcc[gridToVertex[g]] += share;
    }
  }
  const n = vertexGrid.length;
  const vertexPix = new Float32Array(n * 2);
  for (let v = 0; v < n; v++) {
    const g = vertexGrid[v];
    vertexPix[v * 2] = origin[0] + (g % nx) * cell;
    vertexPix[v * 2 + 1] = origin[1] + Math.floor(g / nx) * cell;
  }

  const edges: number[] = [], kinds: number[] = [];
  const seen = new Set<number>();
  const vAt = (i: number, j: number) => (i < 0 || j < 0 || i >= dims[0] || j >= dims[1] ? -1 : gridToVertex[i + j * nx]);
  const add = (a: number, b: number, k: number) => {
    if (a < 0 || b < 0 || a === b) return;
    const key = a < b ? a * 100003 + b : b * 100003 + a;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push(a, b); kinds.push(k);
  };
  const quads: number[] = [];
  for (const c of occ) {
    const i = c % cx, j = Math.floor(c / cx);
    const v00 = vAt(i, j), v10 = vAt(i + 1, j), v11 = vAt(i + 1, j + 1), v01 = vAt(i, j + 1);
    add(v00, v10, EDGE_STRUCTURAL); add(v10, v11, EDGE_STRUCTURAL); add(v11, v01, EDGE_STRUCTURAL); add(v01, v00, EDGE_STRUCTURAL);
    add(v00, v11, EDGE_SHEAR); add(v10, v01, EDGE_SHEAR);
    quads.push(v00, v10, v11, v01);
  }
  // bend: skip-one along each axis and both diagonals (only through existing vertices). The
  // diagonals keep thin edge / corner cells from folding over onto their neighbours.
  for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
    const a = vAt(i, j);
    if (a < 0) continue;
    if (vAt(i + 1, j) >= 0) add(a, vAt(i + 2, j), EDGE_BEND);
    if (vAt(i, j + 1) >= 0) add(a, vAt(i, j + 2), EDGE_BEND);
    if (vAt(i + 1, j + 1) >= 0) add(a, vAt(i + 2, j + 2), EDGE_BEND);
    if (vAt(i - 1, j + 1) >= 0) add(a, vAt(i - 2, j + 2), EDGE_BEND);
  }

  return {
    cell, origin, cellDims, dims, cellFill, occupiedCells: Int32Array.from(occ),
    gridToVertex, vertexGrid: Int32Array.from(vertexGrid), vertexPix, vertexMass: Float32Array.from(massAcc),
    edges: Uint32Array.from(edges), edgeKind: Uint8Array.from(kinds), quads: Uint32Array.from(quads), pixelCount,
  };
}

export interface CellCoord {
  i: number;
  j: number;
  /** Grid index of the cell's (0,0) corner. */
  base: number;
  /** Position inside the cell (0..1; may extrapolate slightly). */
  u: number;
  v: number;
}

export const newCell = (): CellCoord => ({ i: 0, j: 0, base: 0, u: 0, v: 0 });

export const isCellOccupied = (lat: Lattice, i: number, j: number): boolean =>
  i >= 0 && j >= 0 && i < lat.cellDims[0] && j < lat.cellDims[1] && lat.cellFill[i + j * lat.cellDims[0]] > 0;

/** The occupied cell containing (or nearest to) a pixel-space point, with its local u,v. */
export function locate(lat: Lattice, x: number, y: number, out: CellCoord): CellCoord {
  const fx = (x - lat.origin[0]) / lat.cell, fy = (y - lat.origin[1]) / lat.cell;
  let bi = -1, bj = -1;
  const ci = Math.floor(fx), cj = Math.floor(fy);
  // on a boundary, prefer an occupied neighbour
  for (const di of [0, -1]) for (const dj of [0, -1]) {
    const ii = ci + (Number.isInteger(fx) ? di : 0), jj = cj + (Number.isInteger(fy) ? dj : 0);
    if (bi < 0 && isCellOccupied(lat, ii, jj)) { bi = ii; bj = jj; }
  }
  if (bi < 0) {
    let best = Infinity;
    for (const c of lat.occupiedCells) {
      const i = c % lat.cellDims[0], j = Math.floor(c / lat.cellDims[0]);
      const d = (i + 0.5 - fx) ** 2 + (j + 0.5 - fy) ** 2;
      if (d < best) { best = d; bi = i; bj = j; }
    }
  }
  out.i = bi; out.j = bj;
  out.base = bi + bj * lat.dims[0];
  out.u = fx - bi; out.v = fy - bj;
  return out;
}

/**
 * Bilinear interpolation of grid positions (stride 3) at (u, v) in the cell at `base`.
 * jac (optional, 4 floats): d/du (x,y) then d/dv (x,y).
 */
export function bilinear(
  pos: ArrayLike<number>, base: number, nx: number, u: number, v: number,
  out: Float32Array | number[], jac?: Float32Array | number[],
): void {
  const a = base * 3, b = (base + 1) * 3, c = (base + nx) * 3, d = (base + nx + 1) * 3;
  for (let k = 0; k < 3; k++) {
    const p00 = pos[a + k], p10 = pos[b + k], p01 = pos[c + k], p11 = pos[d + k];
    out[k] = (p00 * (1 - u) + p10 * u) * (1 - v) + (p01 * (1 - u) + p11 * u) * v;
    if (jac && k < 2) {
      jac[k] = (p10 - p00) * (1 - v) + (p11 - p01) * v;
      jac[2 + k] = (p01 - p00) * (1 - u) + (p11 - p10) * u;
    }
  }
}

/** Signed area of a lattice quad (CCW positive) from positions (stride 3, xy used). */
export function quadArea(pos: ArrayLike<number>, a: number, b: number, c: number, d: number): number {
  const ax = pos[a * 3], ay = pos[a * 3 + 1], bx = pos[b * 3], by = pos[b * 3 + 1];
  const cx = pos[c * 3], cy = pos[c * 3 + 1], dx = pos[d * 3], dy = pos[d * 3 + 1];
  return 0.5 * ((ax * by - bx * ay) + (bx * cy - cx * by) + (cx * dy - dx * cy) + (dx * ay - ax * dy));
}
