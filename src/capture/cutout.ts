/**
 * Cutout refinement, plausibility and scoring (pure, DOM-free: runs in the worker, Node or the
 * main thread). Turns raw subject masks from different methods (ML saliency, heuristic colour
 * segmentation, a centre-seeded GrabCut) into ranked candidates:
 *
 *   raw soft mask -> threshold -> subject selection (the most central/salient component, not the
 *   biggest blob hugging the frame; border-hugging blobs are split by erosion) -> cast-shadow
 *   suppression (floor pixels that are a darker copy of the nearby background and unlike the
 *   subject's own colours) -> hole fill (unless the hole shows background) -> light smoothing
 *   -> stats + plausibility issues + confidence (0..1).
 *
 * Confidence combines method-independent evidence: plausible area, how many frame sides the
 * cutout touches, how well its outline follows image edges, how different the inside colours
 * are from the surrounding ring, how decisive the soft mask is, and agreement with the other
 * methods. Candidates are sorted by confidence (best first); near-duplicates are dropped.
 */
import { components2D, dilate2D, close2D, open2D, boxBlur2D, fillHolesByColor, keepSignificant2D } from '../voxel/grid';
import { toLab, kmeans, nearest, type Cluster } from './heuristic';

export type CandidateMethod = 'ml' | 'ml-color' | 'expand' | 'heuristic' | 'grabcut' | 'fused' | 'manual';

export interface RawMask {
  method: CandidateMethod;
  /** Human-friendly name for the UI ("Smart cut", "Colour cut", ...). */
  label: string;
  /** Soft mask 0..1 at the image size. */
  soft: Float32Array;
  /** Model / detail for dev tools. */
  detail?: string;
}

export interface MaskStats {
  areaFrac: number;
  bbox: { x: number; y: number; w: number; h: number };
  /** Frame sides the cutout touches with more than 4% of that side's length. */
  sides: number;
  /** 1 = centroid in the middle of the frame, 0 = in a corner. */
  centrality: number;
  /** Fraction of the soft mask that is undecided (0.2..0.8). */
  uncertainty: number;
  /** 0..1: fraction of the outline lying on strong image edges (> 80th percentile gradient). */
  edge: number;
  /** 0..1: colour difference between inside and a ring just outside. */
  colorSep: number;
  /** Connected parts kept. */
  parts: number;
}

export interface Candidate {
  id: string;
  method: CandidateMethod;
  label: string;
  /** Refined soft mask 0..1 at the image size. */
  mask: Float32Array;
  confidence: number;
  issues: string[];
  stats: MaskStats;
  /** Mean IoU with the other methods' refined masks (NaN when alone). */
  agreement: number;
  detail?: string;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * clamp(t, 0, 1);

export function binarize(soft: ArrayLike<number>, thr = 0.5): Uint8Array {
  const b = new Uint8Array(soft.length);
  for (let i = 0; i < soft.length; i++) b[i] = soft[i] > thr ? 1 : 0;
  return b;
}

export function iou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0, uni = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] ? 1 : 0, y = b[i] ? 1 : 0; inter += x & y; uni += x | y; }
  return uni ? inter / uni : 1;
}

function countOnes(m: Uint8Array): number { let n = 0; for (let i = 0; i < m.length; i++) n += m[i] ? 1 : 0; return n; }

/** Which frame sides a mask touches (bitmask L=1,R=2,T=4,B=8) with > minFrac of the side length. */
export function sidesTouched(m: Uint8Array, w: number, h: number, minFrac = 0.04, margin = 0): number {
  let l = 0, r = 0, t = 0, b = 0;
  for (let y = 0; y < h; y++) {
    let hl = 0, hr = 0;
    for (let k = 0; k <= margin; k++) { hl |= m[k + y * w]; hr |= m[w - 1 - k + y * w]; }
    l += hl ? 1 : 0; r += hr ? 1 : 0;
  }
  for (let x = 0; x < w; x++) {
    let ht = 0, hb = 0;
    for (let k = 0; k <= margin; k++) { ht |= m[x + k * w]; hb |= m[x + (h - 1 - k) * w]; }
    t += ht ? 1 : 0; b += hb ? 1 : 0;
  }
  return (l > h * minFrac ? 1 : 0) | (r > h * minFrac ? 2 : 0) | (t > w * minFrac ? 4 : 0) | (b > w * minFrac ? 8 : 0);
}
const bits = (v: number) => (v & 1) + ((v >> 1) & 1) + ((v >> 2) & 1) + ((v >> 3) & 1);

/**
 * Square dilation / erosion of radius r in O(N) (separable running window sums), for the large
 * radii used by trimaps and rings. Erosion treats outside the frame as background.
 */
export function morph(m: Uint8Array, w: number, h: number, r: number, mode: 'dilate' | 'erode'): Uint8Array {
  if (r <= 0) return m.slice();
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const full = 2 * r + 1;
  const pass = (src: Uint8Array, dst: Uint8Array, len: number, lines: number, at: (line: number, k: number) => number) => {
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      for (let k = 0; k < Math.min(r, len); k++) sum += src[at(l, k)];
      for (let k = 0; k < len; k++) {
        if (k + r < len) sum += src[at(l, k + r)];
        if (k - r - 1 >= 0) sum -= src[at(l, k - r - 1)];
        dst[at(l, k)] = mode === 'dilate' ? (sum > 0 ? 1 : 0) : (sum === full ? 1 : 0);
      }
    }
  };
  pass(m, tmp, w, h, (y, x) => x + y * w);
  pass(tmp, out, h, w, (x, y) => x + y * w);
  return out;
}

// ---------------------------------------------------------------------------------------------
// subject selection

interface Comp { label: number; area: number; cx: number; cy: number; sides: number; soft: number; score: number }

function scoreComponents(m: Uint8Array, w: number, h: number, soft?: ArrayLike<number>): { labels: Int32Array; comps: Comp[] } {
  const { labels, sizes } = components2D(m, w, h);
  const n = sizes.length;
  const sx = new Float64Array(n), sy = new Float64Array(n), ss = new Float64Array(n);
  const L = new Int32Array(n), R = new Int32Array(n), T = new Int32Array(n), B = new Int32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w, l = labels[i];
    if (!l) continue;
    sx[l] += x; sy[l] += y; ss[l] += soft ? soft[i] : 1;
    if (x === 0) L[l]++; if (x === w - 1) R[l]++; if (y === 0) T[l]++; if (y === h - 1) B[l]++;
  }
  const N = w * h, comps: Comp[] = [];
  for (let l = 1; l < n; l++) {
    const area = sizes[l], cx = sx[l] / area, cy = sy[l] / area;
    const sides = (L[l] > h * 0.04 ? 1 : 0) | (R[l] > h * 0.04 ? 2 : 0) | (T[l] > w * 0.04 ? 4 : 0) | (B[l] > w * 0.04 ? 8 : 0);
    const d = Math.hypot((cx / w - 0.5) / 0.5, (cy / h - 0.5) / 0.5) / Math.SQRT2;
    const central = 1 - 0.8 * clamp(d, 0, 1);
    const sideW = [1, 0.75, 0.4, 0.15, 0.05][bits(sides)];
    const meanSoft = ss[l] / area;
    comps.push({ label: l, area, cx, cy, sides, soft: meanSoft, score: Math.pow(area / N, 0.6) * central * sideW * (0.5 + 0.5 * meanSoft) });
  }
  comps.sort((a, b) => b.score - a.score);
  return { labels, comps };
}

/**
 * Keep the subject: the best-scoring component (big, central, not hugging the frame, confident)
 * plus nearby significant parts (a tail separated by a thin gap). A huge blob touching 2+ sides
 * (subject merged with the table or wall) is split by erosion and the central core regrown.
 */
export function selectSubject(m: Uint8Array, w: number, h: number, soft?: ArrayLike<number>): Uint8Array {
  const N = w * h;
  const { labels, comps } = scoreComponents(m, w, h, soft);
  if (!comps.length) return new Uint8Array(N);
  const best = comps[0];
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (labels[i] === best.label) out[i] = 1;
  const gap = Math.max(2, Math.round(Math.max(w, h) * 0.03));
  const near = morph(out, w, h, gap, 'dilate');
  const keep = new Set<number>([best.label]);
  for (const c of comps.slice(1)) {
    if (c.area < best.area * 0.01 || bits(c.sides) > bits(best.sides)) continue;
    let touches = false;
    for (let i = 0; i < N && !touches; i++) if (labels[i] === c.label && near[i]) touches = true;
    if (touches) keep.add(c.label);
  }
  if (keep.size > 1) for (let i = 0; i < N; i++) if (keep.has(labels[i])) out[i] = 1;

  // Split a frame-hugging blob: erode, pick the best core, regrow inside the original.
  if (bits(best.sides) >= 2 && best.area > N * 0.25) {
    const r = Math.max(2, Math.round(Math.max(w, h) * 0.025));
    const core = morph(out, w, h, r, 'erode');
    const sc = scoreComponents(core, w, h, soft);
    const c0 = sc.comps.find((c) => bits(c.sides) < bits(best.sides) && c.area > N * 0.004);
    if (c0) {
      const seed = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (sc.labels[i] === c0.label) seed[i] = 1;
      const grown = morph(seed, w, h, r + 1, 'dilate');
      for (let i = 0; i < N; i++) grown[i] = grown[i] && out[i] ? 1 : 0;
      const g = countOnes(grown);
      if (g > N * 0.01 && g < best.area * 0.9 && bits(sidesTouched(grown, w, h)) < bits(best.sides)) return grown;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// cast shadows

/**
 * Remove cast shadows from the lower part of a cutout: pixels whose colour is a darker version of
 * a background colour from the ring around the cutout, that are not like the subject's own
 * (upper-part) colours, and whose region touches the outside. Never removes more than 40%.
 * Returns the number of pixels removed (mask edited in place).
 */
export function suppressShadows(m: Uint8Array, lab: Float32Array, w: number, h: number): number {
  const N = w * h;
  let y0 = h, y1 = -1, area = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[x + y * w]) { area++; if (y < y0) y0 = y; y1 = y; }
  if (area < 50) return 0;
  const r = Math.max(3, Math.round(Math.max(w, h) * 0.025));
  const ring = morph(m, w, h, r, 'dilate');
  const bgS: number[] = [], fgS: number[] = [];
  const yTop = y0 + (y1 - y0) * 0.55;
  const step = Math.max(1, Math.floor(N / 40000));
  for (let i = 0; i < N; i += step) {
    if (ring[i] && !m[i]) bgS.push(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]);
    else if (m[i] && ((i / w) | 0) < yTop) fgS.push(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]);
  }
  if (bgS.length < 30 || fgS.length < 30) return 0;
  const bg = kmeans(new Float32Array(bgS), 5, 6).filter((c) => c.weight >= 0.05);
  const fg = kmeans(new Float32Array(fgS), 6, 6);
  const cand = new Uint8Array(N);
  const yStart = Math.ceil(y0 + (y1 - y0) * 0.45);
  for (let y = yStart; y <= y1; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w;
    if (!m[i]) continue;
    const L = lab[i * 3], a = lab[i * 3 + 1], b = lab[i * 3 + 2];
    let dShadow = Infinity;
    for (const c of bg) {
      const ratio = L / Math.max(1, c.c[0]);
      if (ratio < 0.25 || ratio > 0.96) continue;
      // chroma shrinks with the light; allow a cool shift for sky-lit shadows
      const k = clamp(ratio, 0.4, 1);
      const dc = Math.hypot(a - c.c[1] * k, b - c.c[2] * k);
      if (dc < 6 + 12 * (1 - ratio)) dShadow = Math.min(dShadow, dc);
    }
    if (dShadow === Infinity) continue;
    let dSubj = Infinity;
    for (const c of fg) dSubj = Math.min(dSubj, Math.hypot((L - c.c[0]) * 0.7, a - c.c[1], b - c.c[2]));
    if (dSubj > dShadow + 6) cand[i] = 1;
  }
  // Keep only candidate regions connected to the outside of the cutout.
  const { labels, sizes } = components2D(cand, w, h);
  const outside = new Uint8Array(sizes.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = x + y * w, l = labels[i];
    if (!l || outside[l]) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) outside[l] = 1;
  }
  // A cast shadow is separated from the object by an edge; the object's own shading blends
  // smoothly into its lit part. Measure the colour step across each region's interface with the
  // kept subject (one pixel deeper on each side, robust to blur) and keep smooth ones.
  const stepSum = new Float64Array(sizes.length), stepN = new Float64Array(sizes.length);
  const dE = (i: number, j: number) => Math.hypot(lab[i * 3] - lab[j * 3], lab[i * 3 + 1] - lab[j * 3 + 1], lab[i * 3 + 2] - lab[j * 3 + 2]);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = x + y * w, l = labels[i];
    if (!l || !outside[l]) continue;
    for (const d of [1, -1, w, -w]) {
      const q = i - d; // neighbour on the subject side
      if (!m[q] || cand[q]) continue;
      stepSum[l] += dE(i + d, q - d); stepN[l]++;
    }
  }
  const remove = (l: number) => !!l && outside[l] === 1 && sizes[l] > area * 0.002 && (stepN[l] === 0 || stepSum[l] / stepN[l] > 9);
  let removed = 0;
  for (let i = 0; i < N; i++) if (remove(labels[i])) removed++;
  if (removed === 0 || removed > area * 0.4) return 0;
  for (let i = 0; i < N; i++) if (remove(labels[i])) m[i] = 0;
  return removed;
}

// ---------------------------------------------------------------------------------------------
// colour refinement (GrabCut-lite on a trimap)

/**
 * Refine a rough mask with colour models: an eroded core is sure foreground, everything beyond a
 * dilated band is sure background; band pixels are decided by fg/bg colour likelihood plus a
 * prior from the rough mask. Fixes blurry ML edges and seeds GrabCut from a box.
 */
export function refineWithColor(rough: Float32Array, lab: Float32Array, w: number, h: number, band: number, iters = 2, priorK = 1.2): Float32Array {
  const N = w * h;
  let bin = binarize(rough);
  let prob: Float32Array = new Float32Array(N);
  for (let it = 0; it < iters; it++) {
    const core = morph(bin, w, h, band, 'erode'), outer = morph(bin, w, h, band, 'dilate');
    const far = morph(bin, w, h, band * 5, 'dilate');
    const fgS: number[] = [], bgS: number[] = [];
    const step = Math.max(1, Math.floor(N / 30000));
    for (let i = 0; i < N; i += step) {
      if (core[i]) fgS.push(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]);
      else if (!outer[i] && far[i]) bgS.push(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]);
    }
    if (fgS.length < 30 || bgS.length < 30) { for (let i = 0; i < N; i++) prob[i] = bin[i]; break; }
    const fgM: Cluster[] = kmeans(new Float32Array(fgS), 8, 6), bgM: Cluster[] = kmeans(new Float32Array(bgS), 8, 6);
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (core[i]) { raw[i] = 1; continue; }
      if (!outer[i]) { raw[i] = 0; continue; }
      const s = (nearest(lab, i, bgM, 0.35) - nearest(lab, i, fgM, 0.35)) * 1.6 + (rough[i] - 0.5) * 2 * priorK;
      raw[i] = 1 / (1 + Math.exp(-s));
    }
    prob = boxBlur2D(raw, w, h, 1);
    bin = binarize(prob);
  }
  return prob;
}

// ---------------------------------------------------------------------------------------------
// stats + confidence

export interface ImageCtx { w: number; h: number; rgba: ArrayLike<number>; lab: Float32Array; grad: Float32Array; gradMean: number; /** 80th percentile of grad */ gradP80: number }

export function imageContext(rgba: ArrayLike<number>, w: number, h: number): ImageCtx {
  const lab = toLab(rgba, w, h);
  // Gradients on a lightly blurred copy: sensor noise averages out, faint but consistent edges
  // (a white washer against a white wall) survive.
  const r = Math.max(1, Math.round(Math.max(w, h) / 256));
  const ch = [0, 1, 2].map((c) => boxBlur2D(Float32Array.from({ length: w * h }, (_, i) => lab[i * 3 + c]), w, h, r));
  const grad = new Float32Array(w * h);
  let sum = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = x + y * w;
    let g = 0;
    for (let c = 0; c < 3; c++) {
      const gx = ch[c][i + 1] - ch[c][i - 1], gy = ch[c][i + w] - ch[c][i - w];
      g += (gx * gx + gy * gy) * (c === 0 ? 1 : 0.7);
    }
    grad[i] = Math.sqrt(g);
    sum += grad[i];
  }
  // Max over a 3x3 so a 1-px offset between outline and edge still counts.
  const gm = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = x + y * w;
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.max(m, grad[i + dx + dy * w]);
    gm[i] = m;
  }
  const sample: number[] = [];
  for (let i = 0; i < w * h; i += 7) sample.push(gm[i]);
  sample.sort((a, b) => a - b);
  return { w, h, rgba, lab, grad: gm, gradMean: sum / Math.max(1, (w - 2) * (h - 2)), gradP80: sample[Math.floor(sample.length * 0.8)] ?? 0 };
}

export function maskStats(m: Uint8Array, soft: ArrayLike<number> | null, ctx: ImageCtx): MaskStats {
  const { w, h, lab, grad } = ctx;
  const N = w * h;
  let area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[x + y * w]) {
    area++; sx += x; sy += y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (!area) return { areaFrac: 0, bbox: { x: 0, y: 0, w: 0, h: 0 }, sides: 0, centrality: 0, uncertainty: 1, edge: 0, colorSep: 0, parts: 0 };
  const d = Math.hypot((sx / area / w - 0.5) / 0.5, (sy / area / h - 0.5) / 0.5) / Math.SQRT2;
  // uncertainty of the soft mask
  let undecided = 0, present = 0;
  if (soft) for (let i = 0; i < N; i++) { if (soft[i] > 0.1) { present++; if (soft[i] > 0.2 && soft[i] < 0.8) undecided++; } }
  // outline vs edges (frame border pixels are not outline)
  let eHit = 0, eN = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = x + y * w;
    if (m[i] && (!m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w])) { eN++; if (grad[i] > ctx.gradP80) eHit++; }
  }
  // colour separation: Lab histograms inside vs ring outside
  const r = Math.max(3, Math.round(Math.max(w, h) * 0.03));
  const ring = morph(m, w, h, r, 'dilate');
  const hi = new Float64Array(512), ho = new Float64Array(512);
  let ni = 0, no = 0;
  const bin = (i: number) => (clamp(Math.floor(lab[i * 3] / 12.5), 0, 7) << 6) | (clamp(Math.floor((lab[i * 3 + 1] + 64) / 16), 0, 7) << 3) | clamp(Math.floor((lab[i * 3 + 2] + 64) / 16), 0, 7);
  for (let i = 0; i < N; i++) {
    if (m[i]) { hi[bin(i)]++; ni++; } else if (ring[i]) { ho[bin(i)]++; no++; }
  }
  let bc = 0;
  if (ni && no) for (let k = 0; k < 512; k++) bc += Math.sqrt((hi[k] / ni) * (ho[k] / no));
  const { sizes } = components2D(m, w, h);
  return {
    areaFrac: area / N,
    bbox: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
    sides: sidesTouched(m, w, h),
    centrality: 1 - clamp(d, 0, 1),
    uncertainty: present ? undecided / present : 0,
    edge: eN ? eHit / eN : 0,
    colorSep: no ? clamp(1 - bc, 0, 1) : 0,
    parts: sizes.length - 1,
  };
}

/** How much each method is trusted a priori (measured on the photo-like fixture set). */
export const METHOD_PRIOR: Record<CandidateMethod, number> = { ml: 1, 'ml-color': 0.98, fused: 1, expand: 0.9, heuristic: 0.88, grabcut: 0.72, manual: 1 };

/**
 * Plausibility issues + confidence 0..1 for a refined mask. Evidence: plausible area, frame sides
 * touched, colour separation from the surrounding ring, outline-on-edges, centrality, agreement
 * with independent methods, the method's prior, and extra flags from the caller (e.g. the cutout
 * is only part of a larger enclosed object).
 */
export function scoreMask(s: MaskStats, agreement: number, method: CandidateMethod = 'manual', flags: string[] = []): { confidence: number; issues: string[] } {
  const issues: string[] = [...flags];
  if (s.areaFrac < 0.004) issues.push('empty');
  else if (s.areaFrac < 0.02) issues.push('tiny');
  if (s.areaFrac > 0.85) issues.push('full-frame');
  const nSides = bits(s.sides);
  if (nSides >= 3) issues.push('touches-3-borders');
  if (s.colorSep < 0.25) issues.push('low-contrast');
  if (s.edge < 0.3) issues.push('weak-edges');
  if (s.parts > 3) issues.push('fragmented');
  const fArea = s.areaFrac < 0.004 ? 0 : s.areaFrac < 0.03 ? lerp(0.25, 1, (s.areaFrac - 0.004) / 0.026)
    : s.areaFrac <= 0.6 ? 1 : s.areaFrac <= 0.92 ? lerp(1, 0.15, (s.areaFrac - 0.6) / 0.32) : 0.05;
  const fSides = [1, 0.9, 0.55, 0.2, 0.06][nSides];
  const fParts = s.parts <= 1 ? 1 : s.parts <= 3 ? 0.92 : 0.7;
  const ag = Number.isFinite(agreement) ? agreement : 0.6;
  const q = 0.45 * s.colorSep + 0.25 * s.edge + 0.3 * ag;
  const fPart = flags.includes('part-of-larger-object') ? 0.75 : 1;
  const confidence = clamp(fArea * fSides * fParts * fPart * METHOD_PRIOR[method] * (0.2 + 0.8 * q) * (0.8 + 0.2 * s.centrality), 0, 1);
  return { confidence, issues };
}

/** Fraction of `inner`'s pixels that are at least a few pixels inside `outer`. */
function interiorFrac(inner: Uint8Array, outer: Uint8Array, w: number, h: number): number {
  const core = morph(outer, w, h, Math.max(2, Math.round(Math.max(w, h) / 100)), 'erode');
  let a = 0, n = 0;
  for (let i = 0; i < inner.length; i++) if (inner[i]) { n++; if (core[i]) a++; }
  return n ? a / n : 0;
}

// ---------------------------------------------------------------------------------------------
// the whole thing

/** Threshold, select, de-shadow, fill holes (unless they show background), smooth. */
export function refineMask(soft: Float32Array, ctx: ImageCtx, opts: { shadows?: boolean; thr?: number } = {}): Uint8Array {
  const { w, h } = ctx;
  let m = binarize(soft, opts.thr ?? 0.5);
  m = open2D(m, w, h, 1);
  m = selectSubject(m, w, h, soft);
  if (opts.shadows !== false && suppressShadows(m, ctx.lab, w, h) > 0) {
    m = open2D(m, w, h, 1);
    m = selectSubject(m, w, h, soft);
  }
  fillHolesByColor(m, w, h, ctx.rgba, 4, w * h * 0.002);
  m = close2D(m, w, h, 1);
  keepSignificant2D(m, w, h, 0.02);
  return m;
}

function centreSeed(w: number, h: number): Float32Array {
  const s = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = (x / w - 0.5) / 0.3, ny = (y / h - 0.52) / 0.34;
    s[x + y * w] = nx * nx + ny * ny < 1 ? 0.75 : 0.25;
  }
  return s;
}

/**
 * "Whole object": when a cutout is only a salient part of something bigger (the door of a white
 * washer, the logo on a mug), grow it to the region enclosed by the strongest surrounding edges.
 * Priority flood from the seed gives every pixel its minimax edge "barrier" cost; among the
 * nested regions {cost <= t} we take the most stable one (MSER-like: its area changes least over
 * the widest range of t) that grows the seed >= 1.5x, touches no more frame sides than the seed
 * and stays under 60% of the photo. Null when nothing qualifies.
 */
export function growToEnclosure(m: Uint8Array, ctx: ImageCtx, diag?: Record<string, unknown>): Uint8Array | null {
  const { w, h, grad } = ctx;
  const N = w * h;
  const area = countOnes(m);
  if (area < 30 || area > N * 0.4) return null;
  const seedSides = sidesTouched(m, w, h);
  // minimax barrier cost via a binary-heap priority flood
  const cost = new Float32Array(N).fill(Infinity);
  const heapI = new Int32Array(N * 4 + 16), heapC = new Float32Array(N * 4 + 16);
  let hn = 0;
  const push = (i: number, c: number) => {
    let k = hn++;
    while (k > 0) { const p = (k - 1) >> 1; if (heapC[p] <= c) break; heapI[k] = heapI[p]; heapC[k] = heapC[p]; k = p; }
    heapI[k] = i; heapC[k] = c;
  };
  const pop = () => {
    const i = heapI[0], c = heapC[0];
    const li = heapI[--hn], lc = heapC[hn];
    let k = 0;
    for (;;) {
      let ch = 2 * k + 1;
      if (ch >= hn) break;
      if (ch + 1 < hn && heapC[ch + 1] < heapC[ch]) ch++;
      if (heapC[ch] >= lc) break;
      heapI[k] = heapI[ch]; heapC[k] = heapC[ch]; k = ch;
    }
    heapI[k] = li; heapC[k] = lc;
    return [i, c] as const;
  };
  // start just outside the seed's own outline (its edge is not a barrier to the bigger object)
  const start = dilate2D(m, w, h, Math.max(3, Math.round(Math.max(w, h) / 128)));
  for (let i = 0; i < N; i++) if (start[i]) { cost[i] = 0; push(i, 0); }
  while (hn > 0 && hn < heapI.length - 4) {
    const [p, c] = pop();
    if (c > cost[p]) continue;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) { const q = p - 1, nc = Math.max(c, grad[q]); if (nc < cost[q]) { cost[q] = nc; push(q, nc); } }
    if (x < w - 1) { const q = p + 1, nc = Math.max(c, grad[q]); if (nc < cost[q]) { cost[q] = nc; push(q, nc); } }
    if (y > 0) { const q = p - w, nc = Math.max(c, grad[q]); if (nc < cost[q]) { cost[q] = nc; push(q, nc); } }
    if (y < h - 1) { const q = p + w, nc = Math.max(c, grad[q]); if (nc < cost[q]) { cost[q] = nc; push(q, nc); } }
  }
  // area and frame sides as a function of the threshold, on 96 levels
  let cmax = 0;
  for (let i = 0; i < N; i++) if (cost[i] < Infinity && cost[i] > cmax) cmax = cost[i];
  if (cmax <= 0) return null;
  const L = 96, hist = new Float64Array(L + 1), sideAt = new Int32Array(4).fill(L + 1);
  // log-scaled levels above the noise floor, so faint-but-real edges get resolution
  const c0 = Math.max(1e-3, ctx.gradMean * 0.5), lmax = Math.log1p(cmax / c0);
  const lvl = (c: number) => Math.min(L, Math.ceil((Math.log1p(c / c0) / lmax) * L));
  for (let i = 0; i < N; i++) {
    if (cost[i] === Infinity) continue;
    const l = lvl(cost[i]);
    hist[l]++;
    const x = i % w, y = (i / w) | 0;
    if (x === 0 && !(seedSides & 1)) sideAt[0] = Math.min(sideAt[0], l);
    if (x === w - 1 && !(seedSides & 2)) sideAt[1] = Math.min(sideAt[1], l);
    if (y === 0 && !(seedSides & 4)) sideAt[2] = Math.min(sideAt[2], l);
    if (y === h - 1 && !(seedSides & 8)) sideAt[3] = Math.min(sideAt[3], l);
  }
  const firstLeak = Math.min(...sideAt); // regions at levels < firstLeak touch no new side
  const A = new Float64Array(L + 1);
  let acc = 0;
  for (let l = 0; l <= L; l++) { acc += hist[l]; A[l] = acc; }
  let best = -1, bestStab = 0;
  for (let l = 1; l < Math.min(firstLeak, L + 1); l++) {
    if (A[l] < area * 1.5 || A[l] > N * 0.6) continue;
    // how far the threshold can rise before the region grows by 15%
    let e = l;
    while (e + 1 < firstLeak && e + 1 <= L && A[e + 1] <= A[l] * 1.15) e++;
    const stab = (e - l + 1) / L;
    if (stab > bestStab) { bestStab = stab; best = l; }
  }
  if (diag) Object.assign(diag, { area, N, firstLeak, A: Array.from(A, (v) => Math.round(v)), best, bestStab, cmax });
  if (best < 0 || bestStab < 0.03) return null;
  let g: Uint8Array = new Uint8Array(N);
  for (let i = 0; i < N; i++) g[i] = cost[i] !== Infinity && lvl(cost[i]) <= best ? 1 : 0;
  g = close2D(g, w, h, 2);
  g = open2D(g, w, h, 2);
  for (let i = 0; i < N; i++) if (m[i]) g[i] = 1;
  fillHolesByColor(g, w, h, ctx.rgba, 4, N * 0.002);
  g = selectSubject(g, w, h);
  const gs = countOnes(g);
  const margin = Math.max(2, Math.round(Math.max(w, h) * 0.02));
  if (gs < area * 1.5 || gs > N * 0.6 || (sidesTouched(g, w, h, 0.04, margin) & ~seedSides)) return null;
  if (diag) diag.result = { gs, stab: bestStab };
  return g;
}

export interface BuildOptions {
  /** Add the colour-refined variant of each ML mask (default true). */
  colorRefine?: boolean;
  /** Add a centre-seeded GrabCut candidate (default true). */
  grabcut?: boolean;
  /** Add "whole object" growths of the ML cutouts (default true). */
  expand?: boolean;
  /** Add a confidence-weighted vote when >= 3 independent methods exist (default true). */
  fuse?: boolean;
  check?: () => void;
}

/** Raw masks from different methods -> refined, scored, de-duplicated candidates (best first). */
export function buildCandidates(raws: RawMask[], rgba: ArrayLike<number>, w: number, h: number, opts: BuildOptions = {}): Candidate[] {
  const check = opts.check ?? (() => {});
  const ctx = imageContext(rgba, w, h);
  const band = Math.max(2, Math.round(Math.max(w, h) * 0.015));
  // family: candidates derived from the same raw mask share one (agreement and votes only count
  // independent opinions); grabcut is too unreliable to vote.
  type Item = { method: CandidateMethod; label: string; detail?: string; bin: Uint8Array; soft: Float32Array | null; family: number; flags?: string[]; inherit?: Uint8Array };
  const items: Item[] = [];
  raws.forEach((r, fam) => {
    check();
    const bin = refineMask(r.soft, ctx);
    items.push({ method: r.method, label: r.label, detail: r.detail, bin, soft: r.soft, family: fam });
    if ((r.method !== 'ml' && r.method !== 'heuristic') || countOnes(bin) < 50) return;
    if (opts.colorRefine !== false && r.method === 'ml') {
      const rough = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) rough[i] = bin[i] ? 0.85 : 0.15;
      const ref = refineWithColor(rough, ctx.lab, w, h, band);
      items.push({ method: 'ml-color', label: 'Smart cut + colour', detail: r.detail, bin: refineMask(ref, ctx), soft: ref, family: fam });
    }
    if (opts.expand !== false) {
      const g = growToEnclosure(bin, ctx);
      if (g) {
        const ex: Item = { method: 'expand', label: 'Whole object', detail: r.detail, bin: g, soft: null, family: fam };
        items.push(ex);
        // The ML cut sits well inside a clearly enclosed, much bigger region (door of a washer,
        // label of a bottle): it is likely only a part. Flag it (and look-alike cuts) and let the
        // bigger region inherit its evidence.
        if (countOnes(g) > countOnes(bin) * 2 && interiorFrac(bin, g, w, h) > 0.85) {
          ex.inherit = bin;
          for (const it of items) if (it !== ex && iou(it.bin, bin) > 0.6) (it.flags ??= []).push('part-of-larger-object');
        }
      }
    }
  });
  if (opts.grabcut !== false) {
    check();
    const g = refineWithColor(centreSeed(w, h), ctx.lab, w, h, Math.max(4, Math.round(Math.max(w, h) * 0.06)), 3, 0.6);
    items.push({ method: 'grabcut', label: 'Centre cut', bin: refineMask(g, ctx), soft: g, family: -1 });
  }
  check();
  // representative of each voting family: its first (raw-derived) item
  const reps = new Map<number, Item>();
  for (const it of items) if (it.family >= 0 && !reps.has(it.family)) reps.set(it.family, it);
  const score = (it: Item) => {
    const others = [...reps.values()].filter((o) => o.family !== it.family);
    const ag = others.length ? others.reduce((s, o) => s + iou(it.bin, o.bin), 0) / others.length : NaN;
    const stats = maskStats(it.bin, it.soft, ctx);
    return { stats, agreement: ag, ...scoreMask(stats, ag, it.method, it.flags) };
  };
  // flag look-alikes from families processed after the expansion too
  for (const ex of items) if (ex.inherit) for (const it of items) {
    if (it !== ex && iou(it.bin, ex.inherit) > 0.6 && !(it.flags ?? []).includes('part-of-larger-object')) (it.flags ??= []).push('part-of-larger-object');
  }
  let cands: Candidate[] = items.map((it, k) => ({
    id: `${it.method}-${k}`, method: it.method, label: it.label, detail: it.detail,
    mask: boxBlur2D(Float32Array.from(it.bin), w, h, 1), ...score(it),
  }));
  // a "whole object" that encloses a flagged part inherits the part's (unflagged) evidence
  items.forEach((it, k) => {
    if (!it.inherit) return;
    const part = reps.get(it.family);
    if (!part) return;
    const st = maskStats(part.bin, part.soft, ctx);
    const others = [...reps.values()].filter((o) => o.family !== part.family);
    const ag = others.length ? others.reduce((s2, o) => s2 + iou(part.bin, o.bin), 0) / others.length : NaN;
    const base = scoreMask(st, ag, part.method).confidence;
    if (base * 0.92 > cands[k].confidence) cands[k].confidence = base * 0.92;
  });
  if (opts.fuse !== false && reps.size >= 3) {
    const vote = new Float32Array(w * h);
    let tw = 0;
    for (const it of reps.values()) {
      const c = cands[items.indexOf(it)];
      const wt = c.confidence ** 2; tw += wt;
      for (let i = 0; i < w * h; i++) vote[i] += it.bin[i] * wt;
    }
    if (tw > 0) {
      for (let i = 0; i < w * h; i++) vote[i] /= tw;
      const it: Item = { method: 'fused', label: 'Best of all', bin: refineMask(vote, ctx), soft: null, family: -2 };
      cands.push({ id: 'fused', method: 'fused', label: it.label, mask: boxBlur2D(Float32Array.from(it.bin), w, h, 1), ...score(it) });
    }
  }
  cands.sort((a, b) => b.confidence - a.confidence);
  // drop near-duplicates of better candidates
  const kept: Candidate[] = [];
  const bins: Uint8Array[] = [];
  for (const c of cands) {
    const b = binarize(c.mask);
    if (bins.some((o) => iou(o, b) > 0.97)) continue;
    kept.push(c); bins.push(b);
  }
  cands = kept;
  return cands;
}
