/**
 * ML-free subject segmentation (DOM-free, runs in Node / workers):
 *   1. Border color model: k-means over the image frame in Lab; small clusters (the subject
 *      poking into the frame) are dropped.
 *   2. Flood fill from the border through pixels close to the background model -> seed cutout.
 *   3. GrabCut-lite: k-means color models for foreground and background, per-pixel likelihood
 *      ratio + spatial smoothing + soft center prior, iterated; drop cast shadows (same chroma as
 *      the background, just darker).
 *   4. Cleanup (largest part, holes, closing) and sanity fallbacks so it always returns something
 *      charming (worst case: a soft center ellipse).
 * Returns a soft mask (0..1) the same size as the input.
 */
import { close2D, fillHoles2D, fillSmallHoles2D, keepSignificant2D, boxBlur2D, open2D } from '../voxel/grid';

type Lab = Float32Array; // 3 per pixel

function srgbToLinear(c: number): number {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
const LIN = new Float32Array(256).map((_, i) => srgbToLinear(i));
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

export function toLab(rgba: ArrayLike<number>, w: number, h: number, ch = 4): Lab {
  const out = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const r = LIN[rgba[i * ch] | 0], g = LIN[rgba[i * ch + 1] | 0], b = LIN[rgba[i * ch + 2] | 0];
    const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    const fx = f(x), fy = f(y), fz = f(z);
    out[i * 3] = 116 * fy - 16;
    out[i * 3 + 1] = 500 * (fx - fy);
    out[i * 3 + 2] = 200 * (fy - fz);
  }
  return out;
}

export interface Cluster { c: [number, number, number]; weight: number; spread: number }

/** Small deterministic k-means (k-means++-ish farthest-point init) over Lab samples. */
export function kmeans(samples: Float32Array, k: number, iters = 8): Cluster[] {
  const n = samples.length / 3;
  if (n === 0) return [];
  k = Math.min(k, n);
  const cents: number[][] = [[samples[0], samples[1], samples[2]]];
  // mean as first centre for stability
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < n; i++) { mr += samples[i * 3]; mg += samples[i * 3 + 1]; mb += samples[i * 3 + 2]; }
  cents[0] = [mr / n, mg / n, mb / n];
  const dmin = new Float32Array(n).fill(Infinity);
  while (cents.length < k) {
    const c = cents[cents.length - 1];
    let far = 0, fd = -1;
    for (let i = 0; i < n; i++) {
      const d = (samples[i * 3] - c[0]) ** 2 + (samples[i * 3 + 1] - c[1]) ** 2 + (samples[i * 3 + 2] - c[2]) ** 2;
      if (d < dmin[i]) dmin[i] = d;
      if (dmin[i] > fd) { fd = dmin[i]; far = i; }
    }
    if (fd < 4) break;
    cents.push([samples[far * 3], samples[far * 3 + 1], samples[far * 3 + 2]]);
  }
  const K = cents.length;
  const assign = new Int32Array(n);
  for (let it = 0; it < iters; it++) {
    const sum = new Float64Array(K * 3), cnt = new Float64Array(K);
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < K; j++) {
        const d = (samples[i * 3] - cents[j][0]) ** 2 + (samples[i * 3 + 1] - cents[j][1]) ** 2 + (samples[i * 3 + 2] - cents[j][2]) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      assign[i] = best; cnt[best]++;
      sum[best * 3] += samples[i * 3]; sum[best * 3 + 1] += samples[i * 3 + 1]; sum[best * 3 + 2] += samples[i * 3 + 2];
    }
    for (let j = 0; j < K; j++) if (cnt[j]) cents[j] = [sum[j * 3] / cnt[j], sum[j * 3 + 1] / cnt[j], sum[j * 3 + 2] / cnt[j]];
  }
  const out: Cluster[] = cents.map((c) => ({ c: [c[0], c[1], c[2]] as [number, number, number], weight: 0, spread: 0 }));
  for (let i = 0; i < n; i++) {
    const cl = out[assign[i]];
    cl.weight++;
    cl.spread += (samples[i * 3] - cl.c[0]) ** 2 + (samples[i * 3 + 1] - cl.c[1]) ** 2 + (samples[i * 3 + 2] - cl.c[2]) ** 2;
  }
  for (const cl of out) { cl.spread = cl.weight ? Math.sqrt(cl.spread / cl.weight) : 0; cl.weight /= n; }
  return out.filter((c) => c.weight > 0);
}

/** Normalised Lab distance from pixel i to the nearest cluster (spread-aware). */
export function nearest(lab: Lab, i: number, cl: Cluster[], spreadK = 0.5): number {
  let bd = Infinity;
  for (const c of cl) {
    const d = Math.sqrt((lab[i * 3] - c.c[0]) ** 2 * 0.6 + (lab[i * 3 + 1] - c.c[1]) ** 2 + (lab[i * 3 + 2] - c.c[2]) ** 2);
    const dn = d / (4 + spreadK * c.spread);
    if (dn < bd) bd = dn;
  }
  return bd;
}

function otsu(vals: Float32Array, lo: number, hi: number, bins = 64): number {
  const hist = new Float64Array(bins);
  for (const v of vals) hist[Math.min(bins - 1, Math.max(0, Math.floor(((v - lo) / (hi - lo)) * bins)))]++;
  let total = 0, sumAll = 0;
  for (let i = 0; i < bins; i++) { total += hist[i]; sumAll += i * hist[i]; }
  let wB = 0, sumB = 0, best = 0, bestT = bins / 2;
  for (let t = 0; t < bins; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; bestT = t; }
  }
  return lo + ((bestT + 0.5) / bins) * (hi - lo);
}

export interface HeuristicOptions {
  /** Called between phases; throw from it to abort. */
  check?: () => void;
}

export function segmentHeuristic(rgba: ArrayLike<number>, w: number, h: number, opts: HeuristicOptions = {}): Float32Array {
  const check = opts.check ?? (() => {});
  const N = w * h;
  const lab = toLab(rgba, w, h);

  // ---- 1. border model -------------------------------------------------------------
  const bw = Math.max(2, Math.round(Math.min(w, h) * 0.03));
  const border: number[] = [];
  const isBorder = (x: number, y: number) => x < bw || y < bw || x >= w - bw || y >= h - bw;
  const step = Math.max(1, Math.round((2 * (w + h) * bw) / 4000));
  let k = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!isBorder(x, y)) continue;
    if (k++ % step) continue;
    const i = x + y * w;
    border.push(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]);
  }
  let bg = kmeans(new Float32Array(border), 6);
  const major = bg.filter((c) => c.weight >= 0.07);
  if (major.length) bg = major;
  check();

  // ---- 2. border flood fill -----------------------------------------------------------
  const dist = new Float32Array(N);
  let maxD = 0;
  for (let i = 0; i < N; i++) { dist[i] = nearest(lab, i, bg); if (dist[i] > maxD) maxD = dist[i]; }
  const sm = boxBlur2D(dist, w, h, 1);
  const T = Math.min(3.2, Math.max(1.2, otsu(sm, 0, Math.min(maxD, 12))));
  const bgReach = new Uint8Array(N);
  const stack: number[] = [];
  const seed = (i: number) => { if (!bgReach[i] && sm[i] < T) { bgReach[i] = 1; stack.push(i); } };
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
  let fg: Uint8Array = new Uint8Array(N);
  for (let i = 0; i < N; i++) fg[i] = bgReach[i] ? 0 : 1;
  fg = open2D(fg, w, h, 1);
  keepSignificant2D(fg, w, h, 0.25);
  fillSmallHoles2D(fg, w, h, N * 0.004);
  check();

  let area = 0;
  for (let i = 0; i < N; i++) area += fg[i];
  if (area < N * 0.01 || area > N * 0.97) {
    // Flood fill failed (busy background or subject filling the frame): use raw distance + center prior.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = x + y * w;
      const nx = (x / w - 0.5) / 0.38, ny = (y / h - 0.52) / 0.42;
      fg[i] = sm[i] > T * 1.2 && nx * nx + ny * ny < 1.4 ? 1 : 0;
    }
    keepSignificant2D(fg, w, h, 0.3);
    fillSmallHoles2D(fg, w, h, N * 0.004);
    area = 0;
    for (let i = 0; i < N; i++) area += fg[i];
  }

  // ---- 3. GrabCut-lite -------------------------------------------------------------------
  let prob: Float32Array = new Float32Array(N);
  for (let i = 0; i < N; i++) prob[i] = fg[i];
  if (area >= N * 0.01) {
    // Bounding box of the seed for the soft spatial prior.
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fg[x + y * w]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.08);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);

    for (let iter = 0; iter < 3; iter++) {
      check();
      const fgS: number[] = [], bgS: number[] = [];
      const sstep = Math.max(1, Math.floor(N / 12000));
      for (let i = 0; i < N; i += sstep) {
        (fg[i] ? fgS : bgS).push(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]);
      }
      if (fgS.length < 30 || bgS.length < 30) break;
      const fgM = kmeans(new Float32Array(fgS), 6, 6);
      const bgM = kmeans(new Float32Array(bgS), 6, 6).concat(bg);
      const raw = new Float32Array(N);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = x + y * w;
        const ef = nearest(lab, i, fgM, 0.35), eb = nearest(lab, i, bgM, 0.35);
        let s = (eb - ef) * 1.6;
        // Soft box prior: outside the (padded) seed box is unlikely foreground.
        if (x < x0 || x > x1 || y < y0 || y > y1) s -= 2.5;
        // Hysteresis toward the previous labelling.
        s += fg[i] ? 0.6 : -0.6;
        raw[i] = 1 / (1 + Math.exp(-s));
      }
      prob = boxBlur2D(raw, w, h, Math.max(1, Math.round(Math.min(w, h) / 160)));
      const next = new Uint8Array(N);
      for (let i = 0; i < N; i++) next[i] = prob[i] > 0.5 ? 1 : 0;
      removeShadows(lab, next, bg, w, h);
      fg = close2D(next, w, h, 1);
      keepSignificant2D(fg, w, h, 0.25);
      fillSmallHoles2D(fg, w, h, N * 0.004);
    }
  }

  // ---- 4. final soft mask + sanity -----------------------------------------------------------
  area = 0;
  for (let i = 0; i < N; i++) area += fg[i];
  if (area < N * 0.01) {
    // Nothing found: a friendly centered blob of whatever is in the middle.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const nx = (x / w - 0.5) / 0.32, ny = (y / h - 0.5) / 0.38;
      fg[x + y * w] = nx * nx + ny * ny < 1 ? 1 : 0;
    }
  }
  const soft = new Float32Array(N);
  for (let i = 0; i < N; i++) soft[i] = fg[i];
  return boxBlur2D(soft, w, h, 1);
}

/** Pixels whose chroma matches the background but are darker are cast shadows -> background. */
function removeShadows(lab: Lab, fg: Uint8Array, bg: Cluster[], w: number, h: number): void {
  const N = w * h;
  let y0 = h, y1 = -1, area = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (fg[x + y * w]) { area++; if (y < y0) y0 = y; y1 = y; }
  if (y1 < 0) return;
  const yStart = y0 + (y1 - y0) * 0.6; // shadows live at the feet
  const out = fg.slice();
  let removed = 0;
  for (let y = Math.ceil(yStart); y <= y1; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w;
    if (!fg[i]) continue;
    const L = lab[i * 3], a = lab[i * 3 + 1], b = lab[i * 3 + 2];
    for (const c of bg) {
      const dc = Math.hypot(a - c.c[1], b - c.c[2]);
      const ratio = L / Math.max(1, c.c[0]);
      // Same chroma as a background cluster, just moderately darker.
      if (dc < 5 + 6 * (1 - ratio) && ratio > 0.6 && ratio < 0.94) { out[i] = 0; removed++; break; }
    }
  }
  if (removed > area * 0.3) return; // that was the subject, not a shadow
  // Only keep removals that connect to the background (interior dark spots stay subject); never
  // add pixels that weren't foreground before (real holes such as mug handles stay open).
  const filled = out.slice();
  fillHoles2D(filled, w, h);
  for (let i = 0; i < N; i++) fg[i] = out[i] || (fg[i] && filled[i]) ? 1 : 0;
}
