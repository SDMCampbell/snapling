import { describe, it, expect } from 'vitest';
import {
  selectSubject, suppressShadows, growToEnclosure, imageContext, maskStats, scoreMask, buildCandidates,
  refineMask, morph, iou, binarize, type RawMask,
} from '../src/capture/cutout';
import { toLab } from '../src/capture/heuristic';
import { dilate2D } from '../src/voxel/grid';
import { runPipeline } from '../src/capture/core';

// ---- tiny synthetic "photo" toolkit -------------------------------------------------------------
type RGB = [number, number, number];
function canvas(w: number, h: number, bg: (x: number, y: number) => RGB, seed = 7) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  let s = seed;
  const noise = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s / 0x7fffffff - 0.5) * 6; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = bg(x, y), n = noise();
    rgba.set([c[0] + n, c[1] + n, c[2] + n, 255], (x + y * w) * 4);
  }
  return rgba;
}
function paint(rgba: Uint8ClampedArray, w: number, h: number, inside: (x: number, y: number) => boolean, col: (x: number, y: number) => RGB, mask?: Uint8Array) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) {
    const c = col(x, y);
    rgba.set([c[0], c[1], c[2], 255], (x + y * w) * 4);
    if (mask) mask[x + y * w] = 1;
  }
}
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 < r * r;
const ell = (cx: number, cy: number, rx: number, ry: number) => (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
const ones = (m: Uint8Array) => m.reduce((a, v) => a + (v ? 1 : 0), 0);
const toSoft = (m: Uint8Array) => Float32Array.from(m);

describe('selectSubject', () => {
  it('picks the central subject over a bigger blob hugging two frame sides, keeps a detached tail, drops far specks', () => {
    const w = 200, h = 150, m = new Uint8Array(w * h);
    const set = (f: (x: number, y: number) => boolean) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (f(x, y)) m[x + y * w] = 1; };
    set((x, y) => x < 50 && y > 60); // table corner touching left + bottom
    set(disc(110, 70, 28)); // subject
    set((x, y) => x >= 140 && x < 152 && y > 74 && y < 80); // tail, 2 px gap
    set(disc(185, 12, 4)); // far speck
    const out = selectSubject(m, w, h);
    expect(out[110 + 70 * w]).toBe(1);
    expect(out[145 + 77 * w]).toBe(1);
    expect(out[10 + 140 * w]).toBe(0);
    expect(out[185 + 12 * w]).toBe(0);
  });

  it('splits a subject merged into a frame-hugging floor band through a neck', () => {
    const w = 200, h = 160, m = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (y > 120) m[x + y * w] = 1; // floor band touching left, right and bottom
      if (disc(100, 70, 35)(x, y)) m[x + y * w] = 1; // subject
      if (x >= 98 && x < 102 && y >= 100 && y <= 121) m[x + y * w] = 1; // thin neck
    }
    const out = selectSubject(m, w, h);
    expect(out[100 + 70 * w]).toBe(1);
    expect(out[10 + 150 * w]).toBe(0);
    expect(ones(out)).toBeLessThan(Math.PI * 35 * 35 * 1.25);
  });
});

describe('suppressShadows', () => {
  it('removes a cast shadow on the floor but keeps the object', () => {
    const w = 240, h = 180;
    const floor: RGB = [196, 176, 150];
    const rgba = canvas(w, h, () => floor);
    const shadow = ell(150, 130, 60, 14);
    paint(rgba, w, h, shadow, () => [floor[0] * 0.55, floor[1] * 0.55, floor[2] * 0.56]);
    const obj = new Uint8Array(w * h);
    paint(rgba, w, h, ell(110, 80, 32, 50), () => [205, 40, 45], obj);
    const m = obj.slice();
    for (let i = 0; i < w * h; i++) if (shadow(i % w, (i / w) | 0)) m[i] = 1;
    const removed = suppressShadows(m, toLab(rgba, w, h), w, h);
    expect(removed).toBeGreaterThan(0);
    expect(iou(m, obj)).toBeGreaterThan(0.93);
  });

  it('keeps the smooth shading on the lower half of a white object on a white floor', () => {
    const w = 200, h = 200;
    const rgba = canvas(w, h, () => [236, 236, 233]);
    const obj = new Uint8Array(w * h);
    // lit top -> shaded bottom, no edge inside the object
    paint(rgba, w, h, ell(100, 100, 50, 70), (_x, y) => { const t = (y - 30) / 140; const v = 250 - 95 * t; return [v, v, v - 2]; }, obj);
    const m = obj.slice();
    suppressShadows(m, toLab(rgba, w, h), w, h);
    expect(iou(m, obj)).toBeGreaterThan(0.97);
  });
});

describe('growToEnclosure ("whole object")', () => {
  it('grows a salient door to the white machine around it, not into the wall', () => {
    const w = 240, h = 300;
    const rgba = canvas(w, h, (_x, y) => (y > 250 ? [120, 118, 115] : [228, 228, 226]));
    const body = new Uint8Array(w * h);
    paint(rgba, w, h, (x, y) => x >= 50 && x < 190 && y >= 60 && y < 262, () => [246, 246, 244], body);
    const door = new Uint8Array(w * h);
    paint(rgba, w, h, disc(120, 170, 45), () => [30, 38, 52], door);
    const ctx = imageContext(rgba, w, h);
    const g = growToEnclosure(door, ctx);
    expect(g).not.toBeNull();
    expect(iou(g!, body)).toBeGreaterThan(0.85);
  });

  it('returns null when the surroundings are open background (nothing encloses the subject)', () => {
    const w = 200, h = 150;
    const rgba = canvas(w, h, () => [200, 205, 210]);
    const m = new Uint8Array(w * h);
    paint(rgba, w, h, disc(100, 75, 30), () => [220, 60, 40], m);
    expect(growToEnclosure(m, imageContext(rgba, w, h))).toBeNull();
  });
});

describe('plausibility + confidence', () => {
  const w = 160, h = 120;
  const rgba = canvas(w, h, () => [210, 214, 220]);
  const subj = new Uint8Array(w * h);
  paint(rgba, w, h, ell(80, 62, 30, 40), () => [40, 120, 210], subj);
  const ctx = imageContext(rgba, w, h);

  it('flags empty / full-frame / border-hugging masks and scores them low', () => {
    const good = scoreMask(maskStats(subj, null, ctx), NaN, 'ml');
    const full = new Uint8Array(w * h).fill(1);
    const f = scoreMask(maskStats(full, null, ctx), NaN, 'ml');
    expect(f.issues).toContain('full-frame');
    expect(f.issues).toContain('touches-3-borders');
    const empty = scoreMask(maskStats(new Uint8Array(w * h), null, ctx), NaN, 'ml');
    expect(empty.issues).toContain('empty');
    expect(empty.confidence).toBe(0);
    expect(good.confidence).toBeGreaterThan(0.6);
    expect(good.confidence).toBeGreaterThan(f.confidence * 3);
  });

  it('falls back to the heuristic cut when the ML mask is implausible (full frame or empty)', () => {
    const heur: RawMask = { method: 'heuristic', label: 'Colour cut', soft: toSoft(subj) };
    for (const bad of [new Float32Array(w * h).fill(1), new Float32Array(w * h)]) {
      const cands = buildCandidates([{ method: 'ml', label: 'Smart cut', soft: bad }, heur], rgba, w, h);
      expect(cands[0].method).not.toBe('ml');
      expect(iou(binarize(cands[0].mask), subj)).toBeGreaterThan(0.9);
    }
  });

  it('ranks a good ML cut first and offers distinct alternatives', () => {
    const sloppy = dilate2D(subj, w, h, 6);
    const cands = buildCandidates([{ method: 'ml', label: 'Smart cut', soft: toSoft(subj) }, { method: 'heuristic', label: 'Colour cut', soft: toSoft(sloppy) }], rgba, w, h);
    expect(iou(binarize(cands[0].mask), subj)).toBeGreaterThan(0.93);
    for (let i = 1; i < cands.length; i++) expect(iou(binarize(cands[i].mask), binarize(cands[0].mask))).toBeLessThan(0.97);
    expect(cands[0].confidence).toBeGreaterThan(cands[cands.length - 1].confidence);
  });

  it('refineMask drops a distractor at the frame edge', () => {
    const r2 = rgba.slice();
    const m = subj.slice();
    paint(r2, w, h, (x, y) => x > 150 && y > 70 && y < 100, () => [200, 30, 30], m); // can cut by the right edge
    const out = refineMask(toSoft(m), imageContext(r2, w, h));
    expect(iou(out, subj)).toBeGreaterThan(0.93);
  });
});

describe('morph', () => {
  it('dilates and erodes with a square window', () => {
    const w = 21, h = 21, m = new Uint8Array(w * h);
    m[10 + 10 * w] = 1;
    const d = morph(m, w, h, 3, 'dilate');
    expect(ones(d)).toBe(49);
    expect(ones(morph(d, w, h, 3, 'erode'))).toBe(1);
  });
});

describe('pipeline', () => {
  it('one-shot path reports the chosen method, its confidence and the alternatives', async () => {
    const w = 160, h = 120;
    const rgba = canvas(w, h, () => [214, 210, 204]);
    paint(rgba, w, h, ell(80, 62, 34, 44), () => [230, 120, 40]);
    const r = await runPipeline({ type: 'run', id: 1, width: w, height: h, pixels: rgba, resolution: 24, quality: 'heuristic' }, () => {}, () => false, null);
    expect(r.model.size.z).toBe(1);
    expect(r.confidence).toBeGreaterThan(0.4);
    expect(r.candidates.length).toBeGreaterThanOrEqual(1);
    expect(r.candidates[0].confidence).toBe(r.confidence);
  });
});
