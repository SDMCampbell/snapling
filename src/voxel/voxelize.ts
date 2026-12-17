/**
 * Photo cutout (+ optional depth) -> solid, rounded VoxelModel. Pure and DOM-free (runs in Node,
 * a Web Worker or the main thread).
 *
 * Pipeline:
 *  1. Clean the full-res subject mask, crop to its bounding box, area-resample mask / color / depth
 *     onto a grid whose longest axis is `resolution` voxels.
 *  2. Thickness: a "pillow" from the 2D distance transform and the local medial radius
 *     (so every part inflates like a tube/sphere of its own width), modulated by the detrended
 *     ML depth when available (closer parts bulge forward). The back is a smoothed, slightly
 *     flatter mirror of the pillow so the creature is solid and round, never a flat card.
 *  3. Extrude columns between back and front surfaces, keep the largest 6-connected component,
 *     fill cavities, crop so it stands on y = 0, front faces +Z.
 *  4. Colors: alpha-weighted photo samples (halo-free), propagated into edge cells, toy-graded,
 *     blurred on the back half (so faces and text are not printed on the back), median-cut
 *     quantized to <= maxColors.
 *  5. Meta: archetype, eye hint (head detection + dark-spot pair search), friendly name.
 */
import type { Archetype, VoxelModel, Vec3 } from '../core/contracts';
import {
  close2D, distanceTransform2D, fillHolesByColor, fillSmallHoles2D, keepSignificant2D, maskedBlur2D,
  keepLargest3D, fillHoles3D, bounds3D, crop3D, erode2D,
} from './grid';
import { hslToRgb, luma, medianCut, rgbToHsl, toyGrade } from './color';

export interface VoxelizeInput {
  width: number;
  height: number;
  /** RGBA (or RGB with `channels: 3`) photo pixels, straight (not premultiplied). */
  rgba: ArrayLike<number>;
  channels?: 3 | 4;
  /** Subject probability per pixel, 0..1 (or 0..255 when `maskScale` is 255). */
  mask: ArrayLike<number>;
  maskScale?: number;
  /** Optional relative inverse depth (larger = closer), any scale, same size as the image. */
  depth?: ArrayLike<number> | null;
  /** Longest axis in voxels (default 32, clamped 8..48). */
  resolution?: number;
  /** Max palette size (default 48, clamped 2..64). */
  maxColors?: number;
  name?: string;
  createdAt?: number;
}

export interface VoxelizeResult {
  model: VoxelModel;
  /** Subject bounding box in source pixels (for thumbnails). */
  crop: { x: number; y: number; w: number; h: number };
  /** Debug: grid-res cutout mask and thickness maps (W x H, row 0 = top). */
  debug: { w: number; h: number; mask: Uint8Array; front: Float32Array; back: Float32Array };
}

export class EmptyMaskError extends Error {
  constructor() { super('No subject found in the photo'); this.name = 'EmptyMaskError'; }
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export function voxelize(input: VoxelizeInput): VoxelizeResult {
  const { width: iw, height: ih } = input;
  const ch = input.channels ?? 4;
  const ms = input.maskScale ?? 1;
  const res = clamp(Math.round(input.resolution ?? 32), 8, 48);
  const maxColors = clamp(Math.round(input.maxColors ?? 48), 2, 64);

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
  const dep = new Float32Array(N), dw = new Float32Array(N);
  const hasDepth = !!input.depth && input.depth.length >= iw * ih;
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
      if (hasDepth && bin[i]) { dep[g] += input.depth![i] * soft[i]; dw[g] += soft[i]; }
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
    if (hasDepth && bin[i]) { dep[g] = input.depth![i]; dw[g] = 1; }
  }

  // ---- grid mask ---------------------------------------------------------------
  let gm: Uint8Array = new Uint8Array(N);
  for (let i = 0; i < N; i++) gm[i] = cnt[i] > 0 && cov[i] / cnt[i] >= 0.42 ? 1 : 0;
  gm = close2D(gm, W, H, 1);
  keepSignificant2D(gm, W, H, 0.12);
  fillSmallHoles2D(gm, W, H, Math.max(4, Math.round(countOnes(gm) * 0.025)));
  if (countOnes(gm) < 3) throw new EmptyMaskError();

  // ---- colors per cell (sRGB 0..255), propagated into cells without clean samples
  const col = new Float32Array(N * 3);
  const known = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (cw[i] > 1e-3) { col[i * 3] = cr[i] / cw[i]; col[i * 3 + 1] = cg[i] / cw[i]; col[i * 3 + 2] = cb[i] / cw[i]; known[i] = 2; }
  }
  // Cells with only edge samples: keep them as a weak fallback.
  propagateColors(col, known, gm, W, H, fr, fg, fb, fw);

  // ---- 2. thickness ----------------------------------------------------------------
  // Extend the bottom rows downward before the distance transform so the creature gets a flat,
  // stable base instead of a knife edge where it touches the floor.
  const ext = Math.max(2, Math.round(H * 0.25));
  const EH = H + ext;
  const em = new Uint8Array(W * EH);
  for (let y = 0; y < EH; y++) for (let x = 0; x < W; x++) em[x + y * W] = gm[x + Math.min(y, H - 1) * W];
  const dtE = distanceTransform2D(em, W, EH);
  const rlE = localRadius(dtE, em, W, EH);
  const dt = dtE.subarray(0, N), rl = rlE.subarray(0, N);
  let rMax = 0;
  for (let i = 0; i < N; i++) if (gm[i]) rMax = Math.max(rMax, dt[i]);

  const pillow = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (!gm[i]) continue;
    const R = Math.max(0.75, rl[i]);
    const d = Math.min(R, Math.max(0, dt[i] - 0.35));
    pillow[i] = Math.sqrt(Math.max(0, R * R - (R - d) * (R - d)));
  }
  const pillowS = maskedBlur2D(pillow, gm, W, H, 1);

  // Depth relief: robustly normalised, plane-detrended so camera tilt doesn't skew it.
  let relief: Float32Array | null = null;
  if (hasDepth) relief = depthRelief(dep, dw, gm, W, H);

  const THICK = 0.95; // overall depth vs. width (1 = round tube)
  const front = new Float32Array(N), back = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (!gm[i]) continue;
    const p = 0.5 * pillow[i] + 0.5 * pillowS[i];
    const rel = relief ? relief[i] : 0;
    front[i] = Math.max(0.6, p * THICK * (1 + 0.4 * rel) + rel * 0.1 * rMax);
  }
  // Back: a smoothed mirror of the pillow (no depth relief), slightly flatter.
  const backBase = maskedBlur2D(pillowS, gm, W, H, 2);
  for (let i = 0; i < N; i++) {
    if (!gm[i]) continue;
    back[i] = Math.max(0.6, (0.6 * backBase[i] + 0.4 * pillowS[i]) * THICK * 0.92);
  }

  // ---- 3. extrude -------------------------------------------------------------------
  let maxF = 0, maxB = 0;
  for (let i = 0; i < N; i++) if (gm[i]) { maxF = Math.max(maxF, front[i]); maxB = Math.max(maxB, back[i]); }
  let depthTotal = maxF + maxB;
  const zLimit = 48 - 2;
  if (depthTotal > zLimit) {
    const k = zLimit / depthTotal;
    for (let i = 0; i < N; i++) { front[i] *= k; back[i] *= k; }
    maxF *= k; maxB *= k; depthTotal = zLimit;
  }
  const zc = Math.ceil(maxB) + 1;
  const SZ = Math.min(48, Math.ceil(zc + maxF) + 1);
  const SX = W, SY = H;
  const vox = new Uint16Array(SX * SY * SZ); // palette index + 1, filled after quantization
  const cellOf = new Int32Array(SX * SY * SZ).fill(-1);
  const depthFrac = new Float32Array(SX * SY * SZ); // 0 at the front surface, 1 at the back
  for (let gy = 0; gy < H; gy++) for (let gx = 0; gx < W; gx++) {
    const g = gx + gy * W;
    if (!gm[g]) continue;
    const vy = H - 1 - gy;
    const zA = zc - back[g], zB = zc + front[g];
    let placed = false;
    for (let z = 0; z < SZ; z++) {
      const c = z + 0.5;
      if (c >= zA && c <= zB) {
        const vi = gx + vy * SX + z * SX * SY;
        vox[vi] = 1; cellOf[vi] = g; depthFrac[vi] = (zB - c) / Math.max(1e-3, zB - zA); placed = true;
      }
    }
    if (!placed) {
      const z = clamp(Math.floor(zc), 0, SZ - 1);
      const vi = gx + vy * SX + z * SX * SY;
      vox[vi] = 1; cellOf[vi] = g;
    }
  }
  const dims = { x: SX, y: SY, z: SZ };
  keepLargest3D(vox, dims);
  fillHoles3D(vox, dims, 1);

  // ---- 4. colors -> palette ------------------------------------------------------------
  // Front: the photo. Back and far sides: colors wrapped around from the left/right silhouette
  // edges (see rimColors), so faces, bellies, logos and text are not printed on the back.
  const rimCol = rimColors(col, gm, W, H);
  const graded = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) if (gm[i]) graded.set(toyGrade(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]), i * 3);
  const samples: number[] = [], weights: number[] = [], sampleOf = new Int32Array(vox.length).fill(-1);
  for (let i = 0; i < vox.length; i++) {
    if (!vox[i]) continue;
    let g = cellOf[i];
    if (g < 0) { g = nearestCellForFill(i, dims, cellOf); depthFrac[i] = 0.5; }
    cellOf[i] = g;
    const u = depthFrac[i];
    const wr = u <= 0.3 ? 0 : u >= 0.72 ? 1 : (u - 0.3) / 0.42;
    const r = col[g * 3] * (1 - wr) + rimCol[g * 3] * wr;
    const gg = col[g * 3 + 1] * (1 - wr) + rimCol[g * 3 + 1] * wr;
    const b = col[g * 3 + 2] * (1 - wr) + rimCol[g * 3 + 2] * wr;
    const c = wr === 0 ? [graded[g * 3], graded[g * 3 + 1], graded[g * 3 + 2]] : toyGrade(r, gg, b);
    sampleOf[i] = samples.length / 3;
    samples.push(c[0], c[1], c[2]);
    weights.push(u < 0.5 ? 1 : 0.5);
  }
  const { palette, assign } = medianCut(samples, maxColors, weights);
  for (let i = 0; i < vox.length; i++) if (vox[i]) vox[i] = assign[sampleOf[i]] + 1;

  // ---- crop so the model stands on y = 0 and has tight bounds ------------------------------
  const bb = bounds3D(vox, dims);
  if (!bb) throw new EmptyMaskError();
  const cropped = crop3D(vox, dims, bb.min, bb.max);
  const size = cropped.size;

  // ---- 5. meta ----------------------------------------------------------------------------
  const archetype = guessArchetype(gm, W, H);
  const eyeHint = findEyes(gm, W, H, graded, dt, cropped.data, size, bb.min, archetype);
  const targetH = archetype === 'quadruped' ? 0.5 : archetype === 'biped' ? 0.8 : 0.62;
  let voxelSize = targetH / size.y;
  voxelSize = Math.min(voxelSize, 1.05 / Math.max(size.x, size.z));
  voxelSize = Math.max(voxelSize, 0.4 / size.y);

  const model: VoxelModel = {
    size,
    voxelSize,
    data: cropped.data,
    palette,
    meta: {
      name: input.name ?? makeName(palette, cropped.data, archetype),
      source: 'photo',
      createdAt: input.createdAt ?? Date.now(),
      archetype,
      eyeHint,
    },
  };
  return { model, crop: { x: x0, y: y0, w: bw, h: bh }, debug: { w: W, h: H, mask: gm, front, back } };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function countOnes(m: Uint8Array): number { let n = 0; for (let i = 0; i < m.length; i++) n += m[i] ? 1 : 0; return n; }

/**
 * Local medial radius: for each inside pixel, the largest inscribed-disk radius among disks that
 * cover it. Gives each limb/part its own "tube" radius for the pillow profile.
 */
function localRadius(dt: Float32Array, mask: Uint8Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  // Candidate centres: local maxima-ish of dt (ridge pixels). Using all pixels is fine at <= 48^2.
  const centres: number[] = [];
  for (let i = 0; i < w * h; i++) if (mask[i] && dt[i] >= 1) centres.push(i);
  for (const c of centres) {
    const r = dt[c], cx = c % w, cy = (c / w) | 0;
    const rr = r - 0.25, r2 = rr * rr;
    const xa = Math.max(0, Math.floor(cx - rr)), xb = Math.min(w - 1, Math.ceil(cx + rr));
    const ya = Math.max(0, Math.floor(cy - rr)), yb = Math.min(h - 1, Math.ceil(cy + rr));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const i = x + y * w;
      if (!mask[i]) continue;
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r2 && r > out[i]) out[i] = r;
    }
  }
  for (let i = 0; i < w * h; i++) if (mask[i] && out[i] < dt[i]) out[i] = dt[i];
  return out;
}

/** Relief in roughly [-1, 1]: detrended, robustly normalised depth (positive = closer). */
function depthRelief(dep: Float32Array, dw: Float32Array, gm: Uint8Array, W: number, H: number): Float32Array | null {
  const N = W * H;
  const d = new Float32Array(N);
  const vals: number[] = [];
  for (let i = 0; i < N; i++) if (gm[i] && dw[i] > 0) { d[i] = dep[i] / dw[i]; vals.push(d[i]); }
  if (vals.length < 6) return null;
  // Fill mask cells without depth samples with the median.
  vals.sort((a, b) => a - b);
  const med = vals[vals.length >> 1];
  for (let i = 0; i < N; i++) if (gm[i] && !(dw[i] > 0)) d[i] = med;
  // Least-squares plane fit d ~ a + b x + c y over the mask; remove 75% of its tilt.
  let sx = 0, sy = 0, sd = 0, sxx = 0, syy = 0, sxy = 0, sxd = 0, syd = 0, n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = x + y * W;
    if (!gm[i]) continue;
    const v = d[i];
    n++; sx += x; sy += y; sd += v; sxx += x * x; syy += y * y; sxy += x * y; sxd += x * v; syd += y * v;
  }
  const mx = sx / n, my = sy / n, md = sd / n;
  const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
  const cxd = sxd / n - mx * md, cyd = syd / n - my * md;
  const det = cxx * cyy - cxy * cxy;
  let b = 0, c = 0;
  if (Math.abs(det) > 1e-9) { b = (cxd * cyy - cyd * cxy) / det; c = (cyd * cxx - cxd * cxy) / det; }
  const res: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = x + y * W;
    if (!gm[i]) continue;
    d[i] = d[i] - 0.75 * (b * (x - mx) + c * (y - my));
    res.push(d[i]);
  }
  res.sort((p, q) => p - q);
  const lo = res[Math.floor(res.length * 0.05)], hi = res[Math.floor(res.length * 0.95)], mid = res[res.length >> 1];
  const span = Math.max(1e-6, (hi - lo) / 2);
  // Depth models are scale-free; tiny spans are noise, so damp them.
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) if (gm[i]) out[i] = clamp((d[i] - mid) / span, -1.2, 1.2);
  return maskedBlur2D(out, gm, W, H, 1);
}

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

/**
 * Back-side colors: for every horizontal run of the silhouette, interpolate between the colors at
 * its left and right edges (the sides of the object wrap around to the back), then blur a little.
 */
function rimColors(col: Float32Array, gm: Uint8Array, W: number, H: number): Float32Array {
  const out = new Float32Array(W * H * 3);
  const edge = (x0: number, x1: number, y: number, dir: 1 | -1) => {
    // average of up to 2 cells inward from the run end
    let r = 0, g = 0, b = 0, n = 0;
    for (let k = 0; k < 2; k++) {
      const x = dir > 0 ? x0 + k : x1 - k;
      if (x < x0 || x > x1) break;
      const i = x + y * W;
      r += col[i * 3]; g += col[i * 3 + 1]; b += col[i * 3 + 2]; n++;
    }
    return [r / n, g / n, b / n];
  };
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      if (!gm[x + y * W]) { x++; continue; }
      let x1 = x;
      while (x1 + 1 < W && gm[x1 + 1 + y * W]) x1++;
      const L = edge(x, x1, y, 1), R = edge(x, x1, y, -1);
      for (let k = x; k <= x1; k++) {
        const t = x1 > x ? (k - x) / (x1 - x) : 0.5;
        const i = k + y * W;
        out[i * 3] = L[0] + (R[0] - L[0]) * t; out[i * 3 + 1] = L[1] + (R[1] - L[1]) * t; out[i * 3 + 2] = L[2] + (R[2] - L[2]) * t;
      }
      x = x1 + 1;
    }
  }
  // Keep the rim's hue/saturation but pull lightness toward the body's own (blurred) lightness,
  // so shaded silhouette edges don't make the whole back dark.
  const rim = blurColors(out, gm, W, H, 1), own = blurColors(col, gm, W, H, 3);
  for (let i = 0; i < W * H; i++) {
    if (!gm[i]) continue;
    const [h, s, l] = rgbToHsl(rim[i * 3], rim[i * 3 + 1], rim[i * 3 + 2]);
    const [, , l2] = rgbToHsl(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]);
    const c = hslToRgb(h, s, 0.45 * l + 0.55 * l2);
    rim[i * 3] = c[0]; rim[i * 3 + 1] = c[1]; rim[i * 3 + 2] = c[2];
  }
  return rim;
}

function blurColors(col: Float32Array, gm: Uint8Array, W: number, H: number, r: number): Float32Array {
  const N = W * H, out = new Float32Array(N * 3);
  const ch = new Float32Array(N);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < N; i++) ch[i] = col[i * 3 + c];
    const b = maskedBlur2D(ch, gm, W, H, r);
    for (let i = 0; i < N; i++) out[i * 3 + c] = b[i];
  }
  return out;
}

function nearestCellForFill(i: number, d: Vec3, cellOf: Int32Array): number {
  // Filled cavity voxel: use the column cell if any voxel of the column has one.
  const sxy = d.x * d.y, x = i % d.x, y = ((i / d.x) | 0) % d.y;
  for (let z = 0; z < d.z; z++) { const c = cellOf[x + y * d.x + z * sxy]; if (c >= 0) return c; }
  for (let r = 1; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const xx = x + dx, yy = y + dy;
    if (xx < 0 || yy < 0 || xx >= d.x || yy >= d.y) continue;
    for (let z = 0; z < d.z; z++) { const c = cellOf[xx + yy * d.x + z * sxy]; if (c >= 0) return c; }
  }
  return 0;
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
 * Returns voxel-space points on the front surface: x/y at voxel centers, z = front face lattice z.
 */
function findEyes(
  gm: Uint8Array, W: number, H: number, colors: Float32Array, dt: Float32Array,
  data: Uint16Array, size: Vec3, min: Vec3, archetype: Archetype,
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
    [ex0, ey0, ex1, ey1] = best;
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
  const toVoxel = (gx: number, gy: number): Vec3 => {
    const vx = clamp(gx - min.x, 0, size.x - 1);
    const vy = clamp(H - 1 - gy - min.y, 0, size.y - 1);
    let zf = -1;
    for (let z = size.z - 1; z >= 0; z--) if (data[vx + vy * size.x + z * size.x * size.y]) { zf = z; break; }
    if (zf < 0) zf = Math.floor(size.z / 2);
    return { x: vx + 0.5, y: vy + 0.5, z: zf + 1 };
  };
  const a = toVoxel(ex0, ey0), b = toVoxel(ex1, ey1);
  // "left" = the creature's left = viewer's right (+X when it faces +Z).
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
