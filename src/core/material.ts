/**
 * What a creature sounds like when you hit it, guessed from its colours: pale and grey things
 * (mugs, washers, robots) are hard and clink; tan and brown things (teddies, cats) are plush and
 * thump; very dark things (headphones, tyres) are rubbery and bwomp; everything else (and Bean) is
 * jelly and squishes. A guess, not a classifier: it only has to be funny and consistent.
 * Shared by audio routing and the hit words (pure).
 */
import type { VoxelModel } from './contracts';

export type Material = 'jelly' | 'hard' | 'plush' | 'rubber';

const cache = new WeakMap<object, Material>();

/** Average lightness/saturation and the dominant hue of the filled voxels' colours. */
export function colourStats(model: Pick<VoxelModel, 'data' | 'palette'>): { l: number; s: number; hue: number } {
  const counts = new Map<number, number>();
  const d = model.data;
  for (let i = 0; i < d.length; i++) if (d[i]) counts.set(d[i], (counts.get(d[i]) ?? 0) + 1);
  let n = 0, sl = 0, ss = 0, hx = 0, hy = 0;
  for (const [idx, c] of counts) {
    const rgb = model.palette[idx - 1];
    if (rgb === undefined) continue;
    const r = ((rgb >> 16) & 255) / 255, g = ((rgb >> 8) & 255) / 255, b = (rgb & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (max !== min) {
      if (max === r) h = ((g - b) / (max - min)) % 6;
      else if (max === g) h = (b - r) / (max - min) + 2;
      else h = (r - g) / (max - min) + 4;
      h *= 60; if (h < 0) h += 360;
    }
    n += c; sl += l * c; ss += s * c;
    // hue averaged as a vector, weighted by how colourful the voxel is
    hx += Math.cos((h * Math.PI) / 180) * s * c; hy += Math.sin((h * Math.PI) / 180) * s * c;
  }
  if (!n) return { l: 0.5, s: 0.5, hue: 0 };
  let hue = (Math.atan2(hy, hx) * 180) / Math.PI; if (hue < 0) hue += 360;
  return { l: sl / n, s: ss / n, hue };
}

export function materialOf(model: Pick<VoxelModel, 'data' | 'palette' | 'meta'> | null | undefined): Material {
  if (!model || model.meta?.source === 'demo') return 'jelly';
  const hit = cache.get(model);
  if (hit) return hit;
  const { l, s, hue } = colourStats(model);
  let m: Material = 'jelly';
  if (s < 0.22 && l > 0.55) m = 'hard';
  else if (hue >= 10 && hue <= 50 && s > 0.2 && l >= 0.15 && l < 0.6) m = 'plush'; // browns, tans, gingers
  else if (l < 0.27) m = 'rubber';
  cache.set(model, m);
  return m;
}
