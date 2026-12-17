/** Synthetic test creatures for the avatar harness. */
import type { VoxelModel } from '../../core/contracts';

/** Tall, narrow "penguin bottle" (biped): capsule body, white belly, orange feet. */
export function createTallModel(): VoxelModel {
  const sx = 14, sy = 34, sz = 12;
  const data = new Uint16Array(sx * sy * sz);
  const palette = [0x3b3f58, 0xf6f1e7, 0xff9f43, 0x2d3047];
  const cx = (sx - 1) / 2, cz = (sz - 1) / 2;
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    const t = y / (sy - 1);
    const r = t < 0.12 ? 0.8 : t > 0.85 ? Math.sqrt(Math.max(0, 1 - ((t - 0.85) / 0.15) ** 2)) : 1;
    const nx = (x - cx) / (sx / 2), nz = (z - cz) / (sz / 2);
    if (nx * nx + nz * nz > r * r) continue;
    let c = 1;
    if (t < 0.06) { if (Math.abs(nx) > 0.15) c = 3; else continue; }
    else if (z > sz * 0.62 && Math.abs(nx) < 0.55 && t > 0.1 && t < 0.62) c = 2;
    else if ((x * 3 + y + z * 5) % 11 === 0) c = 4;
    data[x + y * sx + z * sx * sy] = c;
  }
  return {
    size: { x: sx, y: sy, z: sz }, voxelSize: 0.75 / sy, data, palette,
    meta: { name: 'Pengo', source: 'demo', createdAt: Date.now(), archetype: 'biped' },
  };
}

/** Wide, flat "loaf" quadruped with four stubby legs. */
export function createWideModel(): VoxelModel {
  const sx = 34, sy = 13, sz = 20;
  const data = new Uint16Array(sx * sy * sz);
  const palette = [0xffb4a2, 0xe5989b, 0xfff1e6, 0x6d6875];
  const cx = (sx - 1) / 2, cz = (sz - 1) / 2;
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) {
    const nx = (x - cx) / (sx / 2), nz = (z - cz) / (sz / 2);
    let c = 0;
    if (y >= 3) {
      const ny = (y - 3) / (sy - 3);
      const r = Math.sqrt(Math.max(0, 1 - (ny - 0.35) ** 2 / 0.75));
      if (nx * nx * 0.9 + nz * nz <= r * r) c = (x + z) % 9 === 0 ? 2 : ny < 0.25 ? 3 : 1;
    } else {
      // legs
      const lx = Math.abs(nx) > 0.45 && Math.abs(nx) < 0.75, lz = Math.abs(nz) > 0.3 && Math.abs(nz) < 0.75;
      if (lx && lz) c = 4;
    }
    if (c) data[x + y * sx + z * sx * sy] = c;
  }
  return {
    size: { x: sx, y: sy, z: sz }, voxelSize: 0.85 / sx, data, palette,
    meta: { name: 'Loaf', source: 'demo', createdAt: Date.now(), archetype: 'quadruped' },
  };
}
