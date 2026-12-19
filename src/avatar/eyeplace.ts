/**
 * Where the googly eyes sit, as pure pixel-space math (no three.js, so the UI's portrait and the eye
 * editor can use it without loading the 3D stack; unit tested).
 *
 * Pixel space: pixel (x, y) spans [x, x+1] x [y, y+1], y = 0 is the bottom row (y is UP, unlike a canvas).
 * left = the creature's left = the viewer's right (+X).
 */
import type { EyeHint, VoxelModel } from '../core/contracts';
import { pixelAt, pixelBounds, type Pixels } from './lattice';

export interface Pt { x: number; y: number }

export interface EyePlace {
  left: Pt;
  right: Pt;
  /** Eye radius in pixels. */
  radiusPx: number;
}

/** The sane range for an eye radius (pixels). */
export const EYE_R_MIN = 1.3;
export const EYE_R_MAX = 5;

export function clampEyeRadius(r: number): number {
  return Math.max(EYE_R_MIN, Math.min(EYE_R_MAX, r));
}

/**
 * Placement from a hint: an explicit radius (the player picked a size) is clamped to the sane range,
 * otherwise the radius follows the eye spacing. Returns null for an unusable hint.
 */
export function placeFromHint(hint: EyeHint): EyePlace | null {
  const l = { x: hint.left.x, y: hint.left.y }, r = { x: hint.right.x, y: hint.right.y };
  if (!Number.isFinite(l.x + l.y + r.x + r.y)) return null;
  if (typeof hint.radius === 'number' && Number.isFinite(hint.radius)) return { left: l, right: r, radiusPx: clampEyeRadius(hint.radius) };
  const sep = Math.hypot(l.x - r.x, l.y - r.y);
  if (sep > 0.5) return { left: l, right: r, radiusPx: clampEyeRadius(sep * 0.36) };
  return null;
}

/** Automatic placement from the silhouette alone: two eyes across the upper part of the body. */
export function autoEyes(p: Pixels): EyePlace {
  const b = pixelBounds(p);
  if (!b) return { left: { x: p.w / 2 + 2, y: p.h / 2 }, right: { x: p.w / 2 - 2, y: p.h / 2 }, radiusPx: 1.5 };
  const H = b[3] - b[1] + 1;
  for (let attempt = 0; attempt < 12; attempt++) {
    const y = Math.min(b[3], Math.max(b[1], Math.round(b[1] + H * (0.7 - attempt * 0.04))));
    let x0 = Infinity, x1 = -1;
    for (let x = 0; x < p.w; x++) if (pixelAt(p, x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
    if (x1 < 0) continue;
    const W = x1 - x0 + 1;
    const rPx = clampEyeRadius(Math.min(EYE_R_MAX, W * 0.13, H * 0.14));
    const cx = (x0 + x1 + 1) / 2;
    const half = Math.max(rPx * 1.15, W * 0.2);
    if (!pixelAt(p, Math.floor(cx - half), y) || !pixelAt(p, Math.floor(cx + half - 1e-3), y)) continue;
    const top = Math.min(y + 0.5, b[3] + 1 - rPx * 0.9);
    return { left: { x: cx + half, y: top }, right: { x: cx - half, y: top }, radiusPx: rPx };
  }
  const cx = (b[0] + b[2] + 1) / 2, y = b[1] + H * 0.7;
  return { left: { x: cx + 2, y }, right: { x: cx - 2, y }, radiusPx: 1.5 };
}

/** Eye placement for a model: meta.eyeHint if usable, else the silhouette. */
export function placeEyes(model: Pick<VoxelModel, 'meta'>, p: Pixels): EyePlace {
  const hint = model.meta.eyeHint;
  return (hint && placeFromHint(hint)) || autoEyes(p);
}

/**
 * The automatic placement for this model, ignoring any placement the player chose: the hint it was
 * born with (meta.eyeHintAuto, or the current eyeHint if the player never moved the eyes), else the silhouette.
 */
export function autoPlaceEyes(model: Pick<VoxelModel, 'meta'>, p: Pixels): EyePlace {
  const born = model.meta.eyeHintAuto !== undefined ? model.meta.eyeHintAuto : model.meta.eyeHint;
  return (born && placeFromHint(born)) || autoEyes(p);
}

/**
 * Keep an eye center on the body: a point over a solid pixel stays put, anything else moves to the
 * nearest point inside the nearest solid pixel (a hair inside its edge).
 */
export function snapToBody(p: Pixels, x: number, y: number): Pt {
  if (pixelAt(p, Math.floor(x), Math.floor(y))) return { x, y };
  const e = 0.02;
  let best = Infinity, bx = x, by = y;
  for (let py = 0; py < p.h; py++) for (let px = 0; px < p.w; px++) {
    if (!p.data[px + py * p.w]) continue;
    const cx = Math.min(px + 1 - e, Math.max(px + e, x)), cy = Math.min(py + 1 - e, Math.max(py + e, y));
    const d = (cx - x) ** 2 + (cy - y) ** 2;
    if (d < best) { best = d; bx = cx; by = cy; }
  }
  return { x: bx, y: by };
}

/** Name two eyes: the one further to +X is the creature's left. */
export function orderEyes(a: Pt, b: Pt): { left: Pt; right: Pt } {
  return a.x >= b.x ? { left: a, right: b } : { left: b, right: a };
}

/** A hint from a placement the player chose (eyes ordered, radius clamped, z = 0). */
export function hintFromPlace(e: EyePlace): EyeHint {
  const { left, right } = orderEyes(e.left, e.right);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    left: { x: r2(left.x), y: r2(left.y), z: 0 },
    right: { x: r2(right.x), y: r2(right.y), z: 0 },
    radius: r2(clampEyeRadius(e.radiusPx)),
  };
}
