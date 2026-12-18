/**
 * DOM-free 2D mask / 3D voxel grid helpers used by the photo -> voxel pipeline.
 *
 * 2D masks: Uint8Array of w*h, index = x + y*w, nonzero = inside.
 * 3D grids: Uint8Array/Uint16Array of sx*sy*sz, index = x + y*sx + z*sx*sy (same as VoxelModel).
 * All connectivity is 4-neighbour (2D) / 6-neighbour (3D).
 */

export interface Dims3 { x: number; y: number; z: number }
type Grid = Uint8Array | Uint16Array;

// ---------------------------------------------------------------------------
// 2D
// ---------------------------------------------------------------------------

/** Label 4-connected components of a 2D mask. Returns labels (0 = background) and sizes (index = label). */
export function components2D(mask: Uint8Array, w: number, h: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(w * h);
  const sizes = [0];
  const stack: number[] = [];
  let next = 1;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || labels[i]) continue;
    const label = next++;
    let count = 0;
    labels[i] = label;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      count++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = label; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = label; stack.push(p + 1); }
      if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = label; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = label; stack.push(p + w); }
    }
    sizes.push(count);
  }
  return { labels, sizes };
}

/** Keep only the largest connected component (in place). Returns its size. */
export function keepLargest2D(mask: Uint8Array, w: number, h: number): number {
  const { labels, sizes } = components2D(mask, w, h);
  let best = 0;
  for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[best]) best = i;
  for (let i = 0; i < w * h; i++) mask[i] = best && labels[i] === best ? 1 : 0;
  return best ? sizes[best] : 0;
}

/**
 * Keep components that are at least `minFrac` of the largest one (in place). Useful to keep a
 * subject made of a few big parts while dropping specks.
 */
export function keepSignificant2D(mask: Uint8Array, w: number, h: number, minFrac: number): void {
  const { labels, sizes } = components2D(mask, w, h);
  let max = 0;
  for (let i = 1; i < sizes.length; i++) max = Math.max(max, sizes[i]);
  for (let i = 0; i < w * h; i++) mask[i] = labels[i] && sizes[labels[i]] >= max * minFrac ? 1 : 0;
}

/** Fill holes: background regions not 4-connected to the border become inside (in place). */
export function fillHoles2D(mask: Uint8Array, w: number, h: number): void {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (i: number) => { if (!mask[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { seed(x); seed(x + (h - 1) * w); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(w - 1 + y * w); }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (y > 0) seed(p - w);
    if (y < h - 1) seed(p + w);
  }
  for (let i = 0; i < w * h; i++) if (!outside[i]) mask[i] = 1;
}

/**
 * Fill enclosed background regions that are small (<= maxArea) or sit near the middle of the
 * subject (likely a subject part that merely looks like background). Keeps real see-through holes
 * such as mug handles. In place.
 */
export function fillSmallHoles2D(mask: Uint8Array, w: number, h: number, maxArea: number, fillCentral = true): void {
  const inv = new Uint8Array(w * h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w;
    inv[i] = mask[i] ? 0 : 1;
    if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return;
  const { labels, sizes } = components2D(inv, w, h);
  const touches = new Uint8Array(sizes.length);
  for (let x = 0; x < w; x++) { touches[labels[x]] = 1; touches[labels[x + (h - 1) * w]] = 1; }
  for (let y = 0; y < h; y++) { touches[labels[y * w]] = 1; touches[labels[w - 1 + y * w]] = 1; }
  const cx = new Float64Array(sizes.length), cy = new Float64Array(sizes.length);
  for (let i = 0; i < w * h; i++) if (labels[i]) { cx[labels[i]] += i % w; cy[labels[i]] += (i / w) | 0; }
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const fill = new Uint8Array(sizes.length);
  for (let l = 1; l < sizes.length; l++) {
    if (touches[l]) continue;
    const hx = cx[l] / sizes[l], hy = cy[l] / sizes[l];
    const central = Math.abs(hx - mx) < bw * 0.18 && Math.abs(hy - my) < bh * 0.18;
    fill[l] = sizes[l] <= maxArea || (fillCentral && central) ? 1 : 0;
  }
  for (let i = 0; i < w * h; i++) if (fill[labels[i]]) mask[i] = 1;
}

/**
 * Fill enclosed holes of a cutout mask unless they show the background: a hole is kept open only
 * when it is not tiny, and most of its pixels (nearly all, for a central hole) have colors that occur in a ring
 * of background just outside the silhouette (e.g. the wall seen through a mug handle). Holes with
 * subject-like colors (a light belly an ML matte made translucent) are filled. In place.
 */
export function fillHolesByColor(
  mask: Uint8Array, w: number, h: number, rgb: ArrayLike<number>, ch: number, tinyArea: number,
): void {
  const inv = new Uint8Array(w * h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w;
    inv[i] = mask[i] ? 0 : 1;
    if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return;
  const { labels, sizes } = components2D(inv, w, h);
  const touches = new Uint8Array(sizes.length);
  for (let x = 0; x < w; x++) { touches[labels[x]] = 1; touches[labels[x + (h - 1) * w]] = 1; }
  for (let y = 0; y < h; y++) { touches[labels[y * w]] = 1; touches[labels[w - 1 + y * w]] = 1; }
  let anyHole = false;
  for (let l = 1; l < sizes.length; l++) if (!touches[l]) { anyHole = true; break; }
  if (!anyHole) return;
  // Background color occupancy (16 levels per channel), from a ring just outside the silhouette.
  const ringR = Math.max(2, Math.round(Math.max(w, h) / 100));
  const ring = dilate2D(mask, w, h, ringR);
  const occ = new Uint8Array(16 * 16 * 16);
  const bin = (i: number) => ((rgb[i * ch] >> 4) << 8) | ((rgb[i * ch + 1] >> 4) << 4) | (rgb[i * ch + 2] >> 4);
  for (let i = 0; i < w * h; i++) {
    if (ring[i] && !mask[i] && touches[labels[i]]) {
      const b = bin(i), r = b >> 8, g = (b >> 4) & 15, bl = b & 15;
      for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
        const rr = r + dr, gg = g + dg, bb = bl + db;
        if (rr >= 0 && gg >= 0 && bb >= 0 && rr < 16 && gg < 16 && bb < 16) occ[(rr << 8) | (gg << 4) | bb] = 1;
      }
    }
  }
  const bgLike = new Float64Array(sizes.length), cx = new Float64Array(sizes.length), cy = new Float64Array(sizes.length);
  for (let i = 0; i < w * h; i++) {
    const l = labels[i];
    if (!l || touches[l]) continue;
    if (occ[bin(i)]) bgLike[l]++;
    cx[l] += i % w; cy[l] += (i / w) | 0;
  }
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const fill = new Uint8Array(sizes.length);
  for (let l = 1; l < sizes.length; l++) {
    if (touches[l]) continue;
    const central = Math.abs(cx[l] / sizes[l] - mx) < bw * 0.15 && Math.abs(cy[l] / sizes[l] - my) < bh * 0.15;
    const bgFrac = bgLike[l] / sizes[l];
    fill[l] = sizes[l] <= tinyArea || bgFrac < (central ? 0.9 : 0.6) ? 1 : 0;
  }
  for (let i = 0; i < w * h; i++) if (fill[labels[i]]) mask[i] = 1;
}

/** Binary erosion by r passes of a 3x3 cross (4-neighbourhood). Out-of-bounds counts as outside. */
export function erode2D(mask: Uint8Array, w: number, h: number, r = 1): Uint8Array {
  let cur = mask;
  for (let it = 0; it < r; it++) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = x + y * w;
      out[i] = cur[i] && x > 0 && cur[i - 1] && x < w - 1 && cur[i + 1] && y > 0 && cur[i - w] && y < h - 1 && cur[i + w] ? 1 : 0;
    }
    cur = out;
  }
  return cur === mask ? mask.slice() : cur;
}

/** Binary dilation with r passes of a 3x3 cross. */
export function dilate2D(mask: Uint8Array, w: number, h: number, r = 1): Uint8Array {
  let cur = mask;
  for (let it = 0; it < r; it++) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = x + y * w;
      out[i] = cur[i] || (x > 0 && cur[i - 1]) || (x < w - 1 && cur[i + 1]) || (y > 0 && cur[i - w]) || (y < h - 1 && cur[i + w]) ? 1 : 0;
    }
    cur = out;
  }
  return cur === mask ? mask.slice() : cur;
}

/** Morphological opening (erode then dilate): removes thin protrusions and specks. */
export function open2D(mask: Uint8Array, w: number, h: number, r = 1): Uint8Array {
  return dilate2D(erode2D(mask, w, h, r), w, h, r);
}

/** Morphological closing (dilate then erode): bridges small gaps. Pads so borders are not eaten. */
export function close2D(mask: Uint8Array, w: number, h: number, r = 1): Uint8Array {
  const pw = w + 2 * r, ph = h + 2 * r;
  const padded = new Uint8Array(pw * ph);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) padded[x + r + (y + r) * pw] = mask[x + y * w];
  const closed = erode2D(dilate2D(padded, pw, ph, r), pw, ph, r);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x + y * w] = closed[x + r + (y + r) * pw];
  return out;
}

const INF = 1e20;

/** 1D squared-distance transform (Felzenszwalb & Huttenlocher). */
function dt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/**
 * Exact Euclidean distance transform: for every inside pixel, distance (in pixels) to the nearest
 * outside pixel; the image border counts as outside (distance to the edge pixel center + 0.5... i.e.
 * a pixel touching the border has distance 1). Outside pixels get 0.
 */
export function distanceTransform2D(mask: Uint8Array, w: number, h: number): Float32Array {
  // Pad by one pixel of "outside" so the border acts as background.
  const pw = w + 2, ph = h + 2;
  const grid = new Float64Array(pw * ph);
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
    const inside = x > 0 && y > 0 && x <= w && y <= h && mask[x - 1 + (y - 1) * w];
    grid[x + y * pw] = inside ? INF : 0;
  }
  const n = Math.max(pw, ph);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < pw; x++) {
    for (let y = 0; y < ph; y++) f[y] = grid[x + y * pw];
    dt1d(f, ph, d, v, z);
    for (let y = 0; y < ph; y++) grid[x + y * pw] = d[y];
  }
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) f[x] = grid[x + y * pw];
    dt1d(f, pw, d, v, z);
    for (let x = 0; x < pw; x++) grid[x + y * pw] = d[x];
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x + y * w] = Math.sqrt(grid[x + 1 + (y + 1) * pw]);
  return out;
}

/** Separable box blur of a float map (r passes approximate a gaussian when repeated). Edge-clamped. */
export function boxBlur2D(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r <= 0) return src.slice();
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += src[Math.min(w - 1, Math.max(0, x + k)) + y * w];
    tmp[x + y * w] = s * norm;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[x + Math.min(h - 1, Math.max(0, y + k)) * w];
    out[x + y * w] = s * norm;
  }
  return out;
}

/**
 * Masked blur: average of `src` over mask pixels only within radius r (so outside values never
 * bleed in). Pixels outside the mask get 0.
 */
export function maskedBlur2D(src: Float32Array, mask: Uint8Array, w: number, h: number, r: number): Float32Array {
  const val = new Float32Array(w * h), wt = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { if (mask[i]) { val[i] = src[i]; wt[i] = 1; } }
  const bv = boxBlur2D(boxBlur2D(val, w, h, r), w, h, r);
  const bw = boxBlur2D(boxBlur2D(wt, w, h, r), w, h, r);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = mask[i] && bw[i] > 1e-6 ? bv[i] / bw[i] : 0;
  return out;
}

// ---------------------------------------------------------------------------
// 3D
// ---------------------------------------------------------------------------

/** Label 6-connected components of nonzero voxels. */
export function components3D(grid: Grid, d: Dims3): { labels: Int32Array; sizes: number[] } {
  const { x: sx, y: sy, z: sz } = d;
  const sxy = sx * sy, n = sxy * sz;
  const labels = new Int32Array(n);
  const sizes = [0];
  const stack: number[] = [];
  let next = 1;
  for (let i = 0; i < n; i++) {
    if (!grid[i] || labels[i]) continue;
    const label = next++;
    let count = 0;
    labels[i] = label; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      count++;
      const x = p % sx, y = ((p / sx) | 0) % sy, z = (p / sxy) | 0;
      const visit = (q: number) => { if (grid[q] && !labels[q]) { labels[q] = label; stack.push(q); } };
      if (x > 0) visit(p - 1);
      if (x < sx - 1) visit(p + 1);
      if (y > 0) visit(p - sx);
      if (y < sy - 1) visit(p + sx);
      if (z > 0) visit(p - sxy);
      if (z < sz - 1) visit(p + sxy);
    }
    sizes.push(count);
  }
  return { labels, sizes };
}

/** Keep only the largest 6-connected component (in place). Returns its voxel count. */
export function keepLargest3D(grid: Grid, d: Dims3): number {
  const { labels, sizes } = components3D(grid, d);
  let best = 0;
  for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[best]) best = i;
  for (let i = 0; i < grid.length; i++) if (labels[i] !== best) grid[i] = 0;
  return best ? sizes[best] : 0;
}

/**
 * Fill enclosed cavities (empty voxels not 6-connected to the outside) with `fillValue`
 * (or, when fillValue is omitted, with the value of a solid neighbour). In place.
 */
export function fillHoles3D(grid: Grid, d: Dims3, fillValue?: number): void {
  const { x: sx, y: sy, z: sz } = d;
  const sxy = sx * sy, n = sxy * sz;
  const outside = new Uint8Array(n);
  const stack: number[] = [];
  const seed = (i: number) => { if (!grid[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    if (x === 0 || y === 0 || z === 0 || x === sx - 1 || y === sy - 1 || z === sz - 1) seed(x + y * sx + z * sxy);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % sx, y = ((p / sx) | 0) % sy, z = (p / sxy) | 0;
    if (x > 0) seed(p - 1);
    if (x < sx - 1) seed(p + 1);
    if (y > 0) seed(p - sx);
    if (y < sy - 1) seed(p + sx);
    if (z > 0) seed(p - sxy);
    if (z < sz - 1) seed(p + sxy);
  }
  // Fill cavities; repeat passes so neighbour-colour propagation reaches deep cavities.
  let pending = true;
  while (pending) {
    pending = false;
    let changed = false;
    for (let i = 0; i < n; i++) {
      if (grid[i] || outside[i]) continue;
      if (fillValue !== undefined) { grid[i] = fillValue; changed = true; continue; }
      const x = i % sx, y = ((i / sx) | 0) % sy, z = (i / sxy) | 0;
      const v = (x > 0 && grid[i - 1]) || (x < sx - 1 && grid[i + 1]) || (y > 0 && grid[i - sx]) ||
        (y < sy - 1 && grid[i + sx]) || (z > 0 && grid[i - sxy]) || (z < sz - 1 && grid[i + sxy]) || 0;
      if (v) { grid[i] = v; changed = true; } else pending = true;
    }
    if (!changed) break;
  }
}

/** Count of solid 6-neighbours of voxel i. */
export function solidNeighbours3D(grid: Grid, d: Dims3, x: number, y: number, z: number): number {
  const { x: sx, y: sy, z: sz } = d;
  const sxy = sx * sy, i = x + y * sx + z * sxy;
  return (x > 0 && grid[i - 1] ? 1 : 0) + (x < sx - 1 && grid[i + 1] ? 1 : 0) +
    (y > 0 && grid[i - sx] ? 1 : 0) + (y < sy - 1 && grid[i + sx] ? 1 : 0) +
    (z > 0 && grid[i - sxy] ? 1 : 0) + (z < sz - 1 && grid[i + sxy] ? 1 : 0);
}

/** Remove voxels with fewer than `minNeighbours` solid 6-neighbours, repeated `passes` times. In place. */
export function removeSpecks3D(grid: Grid, d: Dims3, minNeighbours = 2, passes = 2): number {
  let removed = 0;
  for (let pass = 0; pass < passes; pass++) {
    const kill: number[] = [];
    for (let z = 0; z < d.z; z++) for (let y = 0; y < d.y; y++) for (let x = 0; x < d.x; x++) {
      const i = x + y * d.x + z * d.x * d.y;
      if (grid[i] && solidNeighbours3D(grid, d, x, y, z) < minNeighbours) kill.push(i);
    }
    for (const i of kill) grid[i] = 0;
    removed += kill.length;
    if (!kill.length) break;
  }
  return removed;
}

/** 6-neighbour binary erosion (returns a new 0/1 grid). Out-of-bounds counts as empty. */
export function erode3D(grid: Grid, d: Dims3): Uint8Array {
  const out = new Uint8Array(grid.length);
  for (let z = 0; z < d.z; z++) for (let y = 0; y < d.y; y++) for (let x = 0; x < d.x; x++) {
    const i = x + y * d.x + z * d.x * d.y;
    if (grid[i] && solidNeighbours3D(grid, d, x, y, z) === 6) out[i] = 1;
  }
  return out;
}

/** 6-neighbour binary dilation (returns a new 0/1 grid). */
export function dilate3D(grid: Grid, d: Dims3): Uint8Array {
  const out = new Uint8Array(grid.length);
  for (let z = 0; z < d.z; z++) for (let y = 0; y < d.y; y++) for (let x = 0; x < d.x; x++) {
    const i = x + y * d.x + z * d.x * d.y;
    if (grid[i] || solidNeighbours3D(grid, d, x, y, z) > 0) out[i] = 1;
  }
  return out;
}

/** Tight bounding box of nonzero voxels, or null when empty. Max is inclusive. */
export function bounds3D(grid: Grid, d: Dims3): { min: Dims3; max: Dims3 } | null {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -1, y1 = -1, z1 = -1;
  for (let z = 0; z < d.z; z++) for (let y = 0; y < d.y; y++) for (let x = 0; x < d.x; x++) {
    if (!grid[x + y * d.x + z * d.x * d.y]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (x1 < 0) return null;
  return { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } };
}

/** Copy a sub-box (inclusive bounds) of a grid into a new tightly-sized grid. */
export function crop3D(grid: Uint16Array, d: Dims3, min: Dims3, max: Dims3): { data: Uint16Array; size: Dims3 } {
  const size = { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 };
  const data = new Uint16Array(size.x * size.y * size.z);
  for (let z = 0; z < size.z; z++) for (let y = 0; y < size.y; y++) for (let x = 0; x < size.x; x++) {
    data[x + y * size.x + z * size.x * size.y] = grid[x + min.x + (y + min.y) * d.x + (z + min.z) * d.x * d.y];
  }
  return { data, size };
}
