/**
 * 2D migration: creatures saved by the 3D version (size.z > 1) become flat pixel pictures by taking the
 * front-most voxel of every column (the photo side faces +Z), cropped to the occupied area.
 */
import type { VoxelModel } from '../core/contracts';

export function isFlat(m: Pick<VoxelModel, 'size'>): boolean {
  return m.size.z <= 1;
}

export function flattenModel(m: VoxelModel): VoxelModel {
  if (isFlat(m)) return m;
  const { x: sx, y: sy, z: sz } = m.size;
  const flat = new Uint16Array(sx * sy);
  let x0 = sx, x1 = -1, y0 = sy, y1 = -1;
  for (let y = 0; y < sy; y++) {
    for (let x = 0; x < sx; x++) {
      for (let z = sz - 1; z >= 0; z--) {
        const v = m.data[x + y * sx + z * sx * sy];
        if (!v) continue;
        flat[x + y * sx] = v;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        break;
      }
    }
  }
  if (x1 < 0) return { ...m, size: { x: sx, y: sy, z: 1 }, data: flat };
  // Crop horizontally to the silhouette; keep y from the bottom row so the feet stay on the floor.
  const w = x1 - x0 + 1, hgt = y1 + 1;
  const data = new Uint16Array(w * hgt);
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) data[x + y * w] = flat[x + x0 + y * sx];
  const meta = { ...m.meta };
  if (meta.eyeHint) {
    const shift = (e: { x: number; y: number; z?: number }) => ({ ...e, x: e.x - x0, z: 0 });
    meta.eyeHint = { ...meta.eyeHint, left: shift(meta.eyeHint.left), right: shift(meta.eyeHint.right) } as typeof meta.eyeHint;
  }
  return { ...m, size: { x: w, y: hgt, z: 1 }, data, meta };
}
