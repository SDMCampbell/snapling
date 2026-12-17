import type { VoxelModel } from '../core/contracts';

/**
 * A procedural demo creature (a chubby egg-shaped "bean" with a belly patch).
 * Used for development and as the starter avatar before the player takes a photo.
 * Owned by the voxel module; others may import it freely.
 */
export function createDemoModel(res = 24): VoxelModel {
  const sx = res, sy = Math.round(res * 1.15), sz = Math.round(res * 0.8);
  const data = new Uint16Array(sx * sy * sz);
  const palette = [0x6ec6ff, 0x4aa3e0, 0xfff1d6, 0x2b6cb0];
  const cx = (sx - 1) / 2, cz = (sz - 1) / 2;
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    const nx = (x - cx) / (sx / 2), nz = (z - cz) / (sz / 2);
    const t = y / (sy - 1);
    // egg profile: wider at the bottom
    const r = Math.sin(Math.PI * Math.min(1, t * 1.02 + 0.02)) * (1.0 - 0.18 * t);
    if (nx * nx + nz * nz > r * r) continue;
    let c = 1;
    if (z > sz * 0.72 && Math.abs(x - cx) < sx * 0.22 && t > 0.15 && t < 0.5) c = 3; // belly
    else if ((x + y + z) % 7 === 0) c = 2; // speckles
    else if (t < 0.08) c = 4; // feet shade
    data[x + y * sx + z * sx * sy] = c;
  }
  return {
    size: { x: sx, y: sy, z: sz },
    voxelSize: 0.6 / sy,
    data,
    palette,
    meta: { name: 'Bean', source: 'demo', createdAt: Date.now(), archetype: 'blob' },
  };
}
