/**
 * Photo cutout -> 2D pixel creature (VoxelModel with size.z === 1). Pure and DOM-free (runs in
 * Node, a Web Worker or the main thread).
 *
 *  1. Clean the full-res subject mask (largest parts, holes filled unless they show background),
 *     crop to its bounding box, area-resample onto a grid whose longest side is `resolution` px:
 *     coverage = mean mask over the cell (threshold for the silhouette), color = alpha-weighted
 *     mean over solidly-inside source pixels (no background halo), propagated into edge cells.
 *  2. Silhouette: close, drop specks, 1-px pixel-art smoothing, keep the largest part, fill small
 *     holes, tight crop so the bottom row is y = 0.
 *  3. Colors: toy grade (saturation/contrast) + median-cut to <= maxColors.
 *  4. Meta: archetype, eye hint (head detection + dark-spot pair search), friendly name, size.
 */
import type { Archetype, VoxelModel, Vec3 } from '../core/contracts';
import {
  close2D, dilate2D, distanceTransform2D, fillHolesByColor, fillSmallHoles2D, keepLargest2D, keepSignificant2D, erode2D,
} from './grid';
import { luma, medianCut, rgbToHsl, toyGrade } from './color';

export interface VoxelizeInput {
  width: number;
  height: number;
  /** RGBA (or RGB with `channels: 3`) photo pixels, straight (not premultiplied). */
  rgba: ArrayLike<number>;
  channels?: 3 | 4;
  /** Subject probability per pixel, 0..1 (or 0..255 when `maskScale` is 255). */
  mask: ArrayLike<number>;
  maskScale?: number;
  /** Longest side in pixels (default 40, clamped 8..48). */
  resolution?: number;
  /** Max palette size (default 40, clamped 2..64). */
  maxColors?: number;
  name?: string;
  createdAt?: number;
}

export interface VoxelizeResult {
  model: VoxelModel;
  /** Subject bounding box in source pixels (for thumbnails). */
  crop: { x: number; y: number; w: number; h: number };
  /** Debug: final pixel mask (w x h, row 0 = top). */
  debug: { w: number; h: number; mask: Uint8Array };
}

export class EmptyMaskError extends Error {
  constructor() { super('No subject found in the photo'); this.name = 'EmptyMaskError'; }
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export function voxelize(input: VoxelizeInput): VoxelizeResult {
  const { width: iw, height: ih } = input;
  const ch = input.channels ?? 4;
  const ms = input.maskScale ?? 1;
  const res = clamp(Math.round(input.resolution ?? 40), 8, 48);
  const maxColors = clamp(Math.round(input.maxColors ?? 40), 2, 64);

  // ---- 1. full-res mask cleanup ------------------------------------------------
  const soft = new Float32Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) soft[i] = clamp(input.mask[i] / ms, 0, 1);
  const bin = new Uint8Array(iw * ih);
  for (let i = 0; i < iw * ih; i++) bin[i] = soft[i] > 0.5 ? 1 : 0;
  keepSignificant2D(bin, iw, ih, 0.2);
  fillHolesByColor(bin, iw, ih, input.rgba, ch, iw * ih * 0.002);
  let area = 0, x0 = iw, y0 = ih, x1 = -1, y1 = -1;
  for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
    if (!bin[x + y * iw]) continue;
    area++;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (area < Math.max(16, iw * ih * 0.002)) throw new EmptyMaskError();
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const scale = res / Math.max(bw, bh);
  const W = Math.max(1, Math.round(bw * scale)), H = Math.max(1, Math.round(bh * scale));

  // Pixels used for color sampling: solidly inside, a little away from the cutout edge (no halo).
  const colorErode = clamp(Math.round(0.35 / scale), 0, 6);
  const colorMask = colorErode > 0 ? erode2D(bin, iw, ih, colorErode) : bin;

  // ---- area resample onto the grid --------------------------------------------
  const N = W * H;
  const cov = new Float32Array(N), cnt = new Float32Array(N);
  const cr = new Float32Array(N), cg = new Float32Array(N), cb = new Float32Array(N), cw = new Float32Array(N);
  const fr = new Float32Array(N), fg = new Float32Array(N), fb = new Float32Array(N), fw = new Float32Array(N);
  const sxScale = W / bw, syScale = H / bh;
  for (let y = y0; y <= y1; y++) {
    const gy = Math.min(H - 1, Math.floor((y - y0) * syScale));
    for (let x = x0; x <= x1; x++) {
      const gx = Math.min(W - 1, Math.floor((x - x0) * sxScale));
      const g = gx + gy * W, i = x + y * iw;
      const a = bin[i] ? Math.max(soft[i], 0.5) : soft[i] * 0.5;
      cov[g] += a; cnt[g] += 1;
      const r = input.rgba[i * ch], gg = input.rgba[i * ch + 1], b = input.rgba[i * ch + 2];
      if (colorMask[i]) {
        const wgt = soft[i] * soft[i];
        cr[g] += r * wgt; cg[g] += gg * wgt; cb[g] += b * wgt; cw[g] += wgt;
      } else if (bin[i]) {
        const wgt = soft[i] * soft[i];
        fr[g] += r * wgt; fg[g] += gg * wgt; fb[g] += b * wgt; fw[g] += wgt;
      }
    }
  }

  // Subject smaller than the grid (upsampling): cells that got no source pixel sample their centre.
  for (let gy = 0; gy < H; gy++) for (let gx = 0; gx < W; gx++) {
    const g = gx + gy * W;
    if (cnt[g] > 0) continue;
    const x = Math.min(x1, Math.floor(x0 + (gx + 0.5) / sxScale)), y = Math.min(y1, Math.floor(y0 + (gy + 0.5) / syScale));
    const i = x + y * iw;
    const a = bin[i] ? Math.max(soft[i], 0.5) : soft[i] * 0.5;
    cov[g] = a; cnt[g] = 1;
    const wgt = Math.max(1e-3, soft[i] * soft[i]);
    cr[g] = input.rgba[i * ch] * wgt; cg[g] = input.rgba[i * ch + 1] * wgt; cb[g] = input.rgba[i * ch + 2] * wgt; cw[g] = wgt;
  }

  // ---- grid mask ---------------------------------------------------------------
  let gm: Uint8Array = new Uint8Array(N);
  for (let i = 0; i < N; i++) gm[i] = cnt[i] > 0 && cov[i] / cnt[i] >= 0.42 ? 1 : 0;
  gm = close2D(gm, W, H, 1);
  keepSignificant2D(gm, W, H, 0.12);
  fillSmallHoles2D(gm, W, H, Math.max(4, Math.round(countOnes(gm) * 0.025)), false);
  if (countOnes(gm) < 3) throw new EmptyMaskError();

  // ---- colors per cell (sRGB 0..255), propagated into cells without clean samples
  const col = new Float32Array(N * 3);
  const known = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (cw[i] > 1e-3) { col[i * 3] = cr[i] / cw[i]; col[i * 3 + 1] = cg[i] / cw[i]; col[i * 3 + 2] = cb[i] / cw[i]; known[i] = 2; }
  }
  // Cells with only edge samples: keep them as a weak fallback.
  propagateColors(col, known, gm, W, H, fr, fg, fb, fw);

  removeHalo(col, gm, W, H, backgroundBins(bin, soft, iw, ih, input.rgba, ch));

  // ---- 2. silhouette cleanup: pixel-art smoothing, largest part, small holes, tight crop ----
  smoothPixels(gm, W, H);
  keepLargest2D(gm, W, H);
  fillSmallHoles2D(gm, W, H, Math.max(3, Math.round(countOnes(gm) * 0.02)), false);
  if (countOnes(gm) < 3) throw new EmptyMaskError();
  let gx0 = W, gy0 = H, gx1 = -1, gy1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (gm[x + y * W]) {
    if (x < gx0) gx0 = x; if (x > gx1) gx1 = x; if (y < gy0) gy0 = y; if (y > gy1) gy1 = y;
  }
  const SW = gx1 - gx0 + 1, SH = gy1 - gy0 + 1, SN = SW * SH;
  const sm = new Uint8Array(SN), scol = new Float32Array(SN * 3);
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const g = x + gx0 + (y + gy0) * W, o = x + y * SW;
    sm[o] = gm[g];
    scol[o * 3] = col[g * 3]; scol[o * 3 + 1] = col[g * 3 + 1]; scol[o * 3 + 2] = col[g * 3 + 2];
  }
  // Cells added by smoothing/hole filling may have no color: propagate from neighbours.
  const sknown = new Uint8Array(SN);
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const g = x + gx0 + (y + gy0) * W;
    if (known[g] && gm[g]) sknown[x + y * SW] = 1;
  }
  const zero = new Float32Array(SN);
  propagateColors(scol, sknown, sm, SW, SH, zero, zero, zero, zero);

  // ---- 3. colors: toy grade + median cut ---------------------------------------------------
  const graded = new Float32Array(SN * 3);
  const samples: number[] = [], weights: number[] = [], sampleOf = new Int32Array(SN).fill(-1);
  const dtS = distanceTransform2D(sm, SW, SH);
  for (let i = 0; i < SN; i++) {
    if (!sm[i]) continue;
    const c = toyGrade(scol[i * 3], scol[i * 3 + 1], scol[i * 3 + 2]);
    graded.set(c, i * 3);
    sampleOf[i] = samples.length / 3;
    samples.push(c[0], c[1], c[2]);
    weights.push(1);
  }
  const { palette, assign } = medianCut(samples, maxColors, weights);
  const data = new Uint16Array(SN); // y = 0 is the bottom row
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
    const i = x + y * SW;
    if (sm[i]) data[x + (SH - 1 - y) * SW] = assign[sampleOf[i]] + 1;
  }
  const size = { x: SW, y: SH, z: 1 };

  // ---- 4. meta ----------------------------------------------------------------------------
  const archetype = guessArchetype(sm, SW, SH);
  const eyeHint = findEyes(sm, SW, SH, graded, dtS, archetype);
  const targetH = archetype === 'quadruped' ? 0.55 : archetype === 'biped' ? 0.82 : 0.66;
  let voxelSize = targetH / SH;
  voxelSize = Math.min(voxelSize, 1.2 / SW);
  voxelSize = Math.max(voxelSize, 0.42 / SH);

  const model: VoxelModel = {
    size,
    voxelSize,
    data,
    palette,
    meta: {
      name: input.name ?? makeName(palette, data, archetype),
      source: 'photo',
      createdAt: input.createdAt ?? Date.now(),
      archetype,
      eyeHint,
    },
  };
  return { model, crop: { x: x0, y: y0, w: bw, h: bh }, debug: { w: SW, h: SH, mask: sm } };
}

/** 12-bit color bin (16 levels per channel). */
const bin12 = (r: number, g: number, b: number) => ((clamp(r, 0, 255) >> 4) << 8) | ((clamp(g, 0, 255) >> 4) << 4) | (clamp(b, 0, 255) >> 4);

/** Occupancy of background colors (+-1 bin) in a band just outside the cutout. */
function backgroundBins(bin: Uint8Array, soft: Float32Array, w: number, h: number, rgba: ArrayLike<number>, ch: number): Uint8Array {
  const r = Math.max(2, Math.round(Math.max(w, h) / 60));
  const ring = dilate2D(bin, w, h, r);
  const occ = new Uint8Array(4096);
  for (let i = 0; i < w * h; i++) {
    if (!ring[i] || bin[i] || soft[i] > 0.15) continue;
    const b = bin12(rgba[i * ch], rgba[i * ch + 1], rgba[i * ch + 2]);
    const R = b >> 8, G = (b >> 4) & 15, B = b & 15;
    for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
      const rr = R + dr, gg = G + dg, bb = B + db;
      if (rr >= 0 && gg >= 0 && bb >= 0 && rr < 16 && gg < 16 && bb < 16) occ[(rr << 8) | (gg << 4) | bb] = 1;
    }
  }
  return occ;
}

/**
 * Halo cleanup: an edge pixel whose color looks like the background and clearly differs from the
 * subject pixels next to it takes their color instead (wall or table bleeding into the outline).
 */
function removeHalo(col: Float32Array, gm: Uint8Array, W: number, H: number, bgOcc: Uint8Array): void {
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && gm[x + y * W] === 1;
  const edge = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (gm[x + y * W] && (!filled(x - 1, y) || !filled(x + 1, y) || !filled(x, y - 1) || !filled(x, y + 1))) edge[x + y * W] = 1;
  }
  const isBg = (i: number) => bgOcc[bin12(col[i * 3], col[i * 3 + 1], col[i * 3 + 2])] === 1;
  for (let pass = 0; pass < 2; pass++) {
    const out = col.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = x + y * W;
      if (!edge[i] || !isBg(i)) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (!filled(x + dx, y + dy)) continue;
        const j = x + dx + (y + dy) * W;
        if (j === i || isBg(j)) continue;
        const wgt = edge[j] ? 0.5 : 1;
        r += col[j * 3] * wgt; g += col[j * 3 + 1] * wgt; b += col[j * 3 + 2] * wgt; n += wgt;
      }
      if (n < 1) continue;
      r /= n; g /= n; b /= n;
      const d = Math.hypot(col[i * 3] - r, col[i * 3 + 1] - g, col[i * 3 + 2] - b);
      if (d > 40) { out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b; }
    }
    col.set(out);
  }
}

/**
 * 1-pixel silhouette smoothing for crisp pixel art: drop spurs (filled pixels with <= 1 filled
 * 4-neighbour) and fill notches (empty pixels with >= 3 filled 4-neighbours). In place.
 */
export function smoothPixels(m: Uint8Array, W: number, H: number, passes = 2): void {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? m[x + y * W] : 0);
  for (let p = 0; p < passes; p++) {
    const out = m.slice();
    let changed = false;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const n = (at(x - 1, y) ? 1 : 0) + (at(x + 1, y) ? 1 : 0) + (at(x, y - 1) ? 1 : 0) + (at(x, y + 1) ? 1 : 0);
      const i = x + y * W;
      if (m[i] && n <= 1 && W * H > 4) { out[i] = 0; changed = true; }
      else if (!m[i] && n >= 3) { out[i] = 1; changed = true; }
    }
    m.set(out);
    if (!changed) break;
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function countOnes(m: Uint8Array): number { let n = 0; for (let i = 0; i < m.length; i++) n += m[i] ? 1 : 0; return n; }



function propagateColors(
  col: Float32Array, known: Uint8Array, gm: Uint8Array, W: number, H: number,
  fr: Float32Array, fg: Float32Array, fb: Float32Array, fw: Float32Array,
): void {
  const N = W * H;
  // BFS from known cells into unknown mask cells; cells with only edge samples blend 30% of those.
  let frontier: number[] = [];
  for (let i = 0; i < N; i++) if (known[i]) frontier.push(i);
  if (!frontier.length) {
    // No clean samples at all: fall back to edge samples (or grey).
    for (let i = 0; i < N; i++) {
      if (fw[i] > 0) { col[i * 3] = fr[i] / fw[i]; col[i * 3 + 1] = fg[i] / fw[i]; col[i * 3 + 2] = fb[i] / fw[i]; }
      else { col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 160; }
      known[i] = 1;
    }
    return;
  }
  while (frontier.length) {
    const next: number[] = [];
    for (const p of frontier) {
      const x = p % W, y = (p / W) | 0;
      const nb = [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1];
      for (const q of nb) {
        if (q < 0 || known[q] || !gm[q]) continue;
        // average of known neighbours of q
        let r = 0, g = 0, b = 0, n = 0;
        const qx = q % W, qy = (q / W) | 0;
        const qn = [qx > 0 ? q - 1 : -1, qx < W - 1 ? q + 1 : -1, qy > 0 ? q - W : -1, qy < H - 1 ? q + W : -1];
        for (const s of qn) if (s >= 0 && known[s]) { r += col[s * 3]; g += col[s * 3 + 1]; b += col[s * 3 + 2]; n++; }
        r /= n; g /= n; b /= n;
        if (fw[q] > 0) {
          r = 0.7 * r + 0.3 * fr[q] / fw[q]; g = 0.7 * g + 0.3 * fg[q] / fw[q]; b = 0.7 * b + 0.3 * fb[q] / fw[q];
        }
        col[q * 3] = r; col[q * 3 + 1] = g; col[q * 3 + 2] = b;
        known[q] = 1;
        next.push(q);
      }
    }
    frontier = next;
  }
}




export function guessArchetype(gm: Uint8Array, W: number, H: number): Archetype {
  const area = countOnes(gm);
  const fill = area / (W * H);
  const aspect = H / W;
  if (fill > 0.84 && aspect > 0.55 && aspect < 1.9) return 'object';
  if (aspect >= 1.45) return 'biped';
  if (aspect <= 0.72) return 'quadruped';
  return 'blob';
}

/**
 * Eye placement. Finds the head (a neck in the width profile for upright shapes; the higher end
 * for wide shapes), then looks for a symmetric pair of dark spots in the photo colors there
 * (real eyes); falls back to a pleasant default in the upper-front of the head.
 * Grid row 0 is the top here; returns pixel-space points (x/y at pixel centers, y up, z = 0).
 */
function findEyes(
  gm: Uint8Array, W: number, H: number, colors: Float32Array, dt: Float32Array, archetype: Archetype,
): { left: Vec3; right: Vec3 } | undefined {
  // Row extents (grid rows, row 0 = top).
  const rowL = new Int32Array(H).fill(-1), rowR = new Int32Array(H).fill(-1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (gm[x + y * W]) { if (rowL[y] < 0) rowL[y] = x; rowR[y] = x; }
  let top = 0; while (top < H && rowL[top] < 0) top++;
  let bottom = H - 1; while (bottom > 0 && rowL[bottom] < 0) bottom--;
  if (top >= H) return undefined;
  const hgt = bottom - top + 1;

  // Head box in grid coords.
  let hx0 = 0, hx1 = W - 1, hy0 = top, hy1 = bottom;
  if (archetype === 'quadruped' && W >= 8) {
    // Column tops; head = the higher end.
    const colTop = new Int32Array(W).fill(H);
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (gm[x + y * W]) { colTop[x] = y; break; }
    const third = Math.max(2, Math.floor(W * 0.38));
    let lBest = H, rBest = H, lx = 0, rx = W - 1;
    for (let x = 0; x < third; x++) if (colTop[x] < lBest) { lBest = colTop[x]; lx = x; }
    for (let x = W - third; x < W; x++) if (colTop[x] < rBest) { rBest = colTop[x]; rx = x; }
    const hxC = lBest <= rBest ? lx : rx;
    const peak = Math.min(lBest, rBest);
    const headH = Math.max(3, Math.round(hgt * 0.5));
    hy0 = peak; hy1 = Math.min(bottom, peak + headH);
    hx0 = hxC; hx1 = hxC;
    while (hx0 > 0 && colTop[hx0 - 1] <= peak + headH * 0.5) hx0--;
    while (hx1 < W - 1 && colTop[hx1 + 1] <= peak + headH * 0.5) hx1++;
  } else {
    // Neck: the narrowest row between 15% and 55% of the height, if clearly narrower than the head above.
    let neck = -1, neckW = Infinity;
    const a = top + Math.max(2, Math.floor(hgt * 0.15)), b = top + Math.floor(hgt * 0.55);
    for (let y = a; y <= b && y < H; y++) {
      if (rowL[y] < 0) continue;
      const wdt = rowR[y] - rowL[y] + 1;
      if (wdt < neckW) { neckW = wdt; neck = y; }
    }
    if (neck > 0) {
      let wAbove = 0;
      for (let y = top; y < neck; y++) if (rowL[y] >= 0) wAbove = Math.max(wAbove, rowR[y] - rowL[y] + 1);
      let wBelow = 0;
      for (let y = neck + 1; y <= bottom; y++) if (rowL[y] >= 0) wBelow = Math.max(wBelow, rowR[y] - rowL[y] + 1);
      if (wAbove >= 4 && neckW < 0.78 * wAbove && neckW < 0.78 * wBelow) {
        hy1 = neck;
        hx0 = W; hx1 = 0;
        for (let y = top; y < neck; y++) if (rowL[y] >= 0) { hx0 = Math.min(hx0, rowL[y]); hx1 = Math.max(hx1, rowR[y]); }
      } else {
        hy1 = top + Math.round(hgt * (archetype === 'biped' ? 0.45 : 0.75));
      }
    }
  }
  const headW = hx1 - hx0 + 1, headH = hy1 - hy0 + 1;

  // Dark-spot pair search inside the head box.
  let best: [number, number, number, number] | null = null, bestScore = 0;
  const L = (x: number, y: number) => { const i = x + y * W; return luma(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]); };
  if (headW >= 5 && headH >= 4) {
    const cand: { x: number; y: number; c: number }[] = [];
    const headL: number[] = [];
    for (let y = hy0; y <= hy1; y++) for (let x = hx0; x <= hx1; x++) if (gm[x + y * W]) headL.push(L(x, y));
    headL.sort((p, q) => p - q);
    const medL = headL[headL.length >> 1] ?? 0.5;
    for (let y = hy0; y <= hy1; y++) for (let x = hx0; x <= hx1; x++) {
      const i = x + y * W;
      if (!gm[i] || dt[i] < 1.5) continue;
      const v = L(x, y);
      if (v > medL - 0.14) continue; // eyes are clearly darker than the head overall
      let s = 0, n = 0, isMin = true;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H || !gm[xx + yy * W]) continue;
        const u = L(xx, yy);
        s += u; n++;
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && (dx || dy) && u < v) isMin = false;
      }
      const c = s / n - v;
      if (isMin && c > 0.1) cand.push({ x, y, c });
    }
    const hcx = (hx0 + hx1) / 2;
    for (let a = 0; a < cand.length; a++) for (let b = a + 1; b < cand.length; b++) {
      const p = cand[a], q = cand[b];
      const sep = Math.abs(p.x - q.x);
      if (Math.abs(p.y - q.y) > Math.max(1, headH * 0.12)) continue;
      if (sep < Math.max(2, headW * 0.18) || sep > headW * 0.72) continue;
      const mid = (p.x + q.x) / 2;
      if (Math.abs(mid - hcx) > headW * 0.22) continue;
      const yRel = ((p.y + q.y) / 2 - hy0) / headH;
      if (yRel > 0.75) continue;
      const sim = 1 - Math.min(1, Math.abs(p.c - q.c) / Math.max(p.c, q.c));
      const score = (p.c + q.c) * (0.6 + 0.4 * sim) * (1 - 0.5 * Math.abs(mid - hcx) / (headW * 0.22));
      if (score > bestScore) { bestScore = score; best = [p.x, p.y, q.x, q.y]; }
    }
  }

  let ex0: number, ey0: number, ex1: number, ey1: number;
  if (best && bestScore > 0.28) {
    // Sub-pixel: darkness-weighted centroid around each spot (eyes often straddle two pixels).
    const refine = (x: number, y: number): [number, number] => {
      let ref = 0, n = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && gm[xx + yy * W]) { ref += L(xx, yy); n++; }
      }
      ref /= Math.max(1, n);
      let sw = 0, sx = 0, sy = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H || !gm[xx + yy * W]) continue;
        const wgt = Math.max(0, ref - L(xx, yy)) ** 2;
        sw += wgt; sx += wgt * xx; sy += wgt * yy;
      }
      return sw > 0 ? [sx / sw, sy / sw] : [x, y];
    };
    [ex0, ey0] = refine(best[0], best[1]);
    [ex1, ey1] = refine(best[2], best[3]);
  } else {
    const ey = Math.round(hy0 + headH * (hy1 < bottom ? 0.45 : 0.32));
    const yy = clamp(ey, top, bottom);
    // Body centre of the head band: dt^2-weighted centroid (ignores handles, arms, tails).
    let sw = 0, sx = 0;
    for (let y = Math.max(top, yy - 2); y <= Math.min(bottom, yy + 2); y++) for (let x = hx0; x <= hx1; x++) {
      const i = x + y * W;
      if (gm[i]) { const wgt = dt[i] * dt[i]; sw += wgt; sx += wgt * x; }
    }
    let cx = sw > 0 ? sx / sw : (hx0 + hx1) / 2;
    // Width of the run containing the centre on the eye row.
    let l = Math.round(cx), r = Math.round(cx);
    if (!gm[l + yy * W]) { l = rowL[yy] >= 0 ? rowL[yy] : hx0; r = rowR[yy] >= 0 ? rowR[yy] : hx1; cx = (l + r) / 2; }
    else {
      while (l > 0 && gm[l - 1 + yy * W]) l--;
      while (r < W - 1 && gm[r + 1 + yy * W]) r++;
    }
    const rw = r - l + 1;
    const half = clamp(rw * 0.19, 1, 5);
    ex0 = Math.round(cx - half); ex1 = Math.round(cx + half);
    if (ex1 - ex0 < 2) { ex0 = Math.floor(cx - 1); ex1 = ex0 + 2; }
    ey0 = ey1 = yy;
  }
  const toVoxel = (gx: number, gy: number): Vec3 => ({ x: clamp(gx, 0, W - 1) + 0.5, y: clamp(H - 1 - gy, 0, H - 1) + 0.5, z: 0 });
  const a = toVoxel(ex0, ey0), b = toVoxel(ex1, ey1);
  // "left" = the creature's left = viewer's right (+X; it faces the viewer).
  return a.x > b.x ? { left: a, right: b } : { left: b, right: a };
}

const ADJ: [number, string[]][] = [
  [0.03, ['Rosy', 'Cherry', 'Ruby']], [0.11, ['Tangy', 'Pumpkin', 'Toasty']], [0.18, ['Sunny', 'Honey', 'Buttery']],
  [0.45, ['Leafy', 'Mossy', 'Sprouty']], [0.55, ['Minty', 'Splashy']], [0.72, ['Bluey', 'Breezy', 'Puddle']],
  [0.85, ['Grapey', 'Plummy']], [0.95, ['Bubblegum', 'Peachy']], [1.01, ['Rosy', 'Cherry']],
];
const NOUN: Record<Archetype, string[]> = {
  blob: ['Mochi', 'Bloop', 'Dumpling', 'Gumdrop', 'Pudding'],
  biped: ['Sprout', 'Stretch', 'Noodle', 'Totem'],
  quadruped: ['Scoot', 'Paws', 'Waddle', 'Trotter'],
  object: ['Gizmo', 'Doodad', 'Thingy', 'Widget'],
};

function makeName(palette: number[], data: Uint16Array, archetype: Archetype): string {
  // Dominant (count-weighted) color decides the adjective; a hash of the shape picks variants.
  const counts = new Float64Array(palette.length);
  let hash = 2166136261;
  for (let i = 0; i < data.length; i++) {
    if (data[i]) counts[data[i] - 1]++;
    hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
  }
  let best = 0;
  for (let i = 1; i < counts.length; i++) {
    const [, s] = rgbToHsl(...unpack(palette[i]));
    const [, s0] = rgbToHsl(...unpack(palette[best]));
    if (counts[i] * (0.4 + s) > counts[best] * (0.4 + s0)) best = i;
  }
  const [h, s, l] = rgbToHsl(...unpack(palette[best]));
  let adjs: string[];
  if (s < 0.15) adjs = l > 0.7 ? ['Marshmallow', 'Cloudy', 'Snowy'] : l < 0.3 ? ['Inky', 'Shadow', 'Coal'] : ['Pebble', 'Dusty', 'Misty'];
  else adjs = ADJ.find(([lim]) => h < lim)![1];
  const nouns = NOUN[archetype];
  return `${adjs[hash % adjs.length]} ${nouns[(hash >>> 8) % nouns.length]}`;
}

const unpack = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
