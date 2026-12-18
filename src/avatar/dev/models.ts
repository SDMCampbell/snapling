/** Synthetic 2D test creatures (pixel pictures, size.z === 1) for the avatar harness. */
import type { VoxelModel } from '../../core/contracts';

function picture(w: number, h: number, paint: (x: number, y: number) => number): Uint16Array {
  const data = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[x + y * w] = paint(x, y);
  return data;
}

/** Tall, narrow "penguin bottle" (biped): capsule body, white belly, orange feet. */
export function createTallModel(): VoxelModel {
  const w = 15, h = 34;
  const cx = (w - 1) / 2;
  const data = picture(w, h, (x, y) => {
    const t = y / (h - 1), nx = (x - cx) / (w / 2);
    const r = t > 0.85 ? Math.sqrt(Math.max(0, 1 - ((t - 0.85) / 0.15) ** 2)) : t < 0.1 ? 0.85 : 1;
    if (Math.abs(nx) > r) return 0;
    if (t < 0.06) return Math.abs(nx) > 0.18 ? 3 : 0; // feet
    if (Math.abs(nx) < 0.55 && t > 0.1 && t < 0.62) return 2; // belly
    if ((x * 3 + y) % 11 === 0) return 4;
    return 1;
  });
  return {
    size: { x: w, y: h, z: 1 }, voxelSize: 0.75 / h, data, palette: [0x3b3f58, 0xf6f1e7, 0xff9f43, 0x2d3047],
    meta: { name: 'Pengo', source: 'demo', createdAt: Date.now(), archetype: 'biped' },
  };
}

/** Wide, flat "loaf" quadruped with stubby legs. */
export function createWideModel(): VoxelModel {
  const w = 36, h = 14;
  const cx = (w - 1) / 2;
  const data = picture(w, h, (x, y) => {
    const nx = (x - cx) / (w / 2);
    if (y >= 3) {
      const ny = (y - 3) / (h - 3);
      const r = Math.sqrt(Math.max(0, 1 - (ny - 0.35) ** 2 / 0.75));
      if (Math.abs(nx) * 0.95 > r) return 0;
      return (x + y) % 9 === 0 ? 2 : ny < 0.25 ? 3 : 1;
    }
    const a = Math.abs(nx);
    return (a > 0.5 && a < 0.72) || (a > 0.18 && a < 0.36) ? 4 : 0; // legs
  });
  return {
    size: { x: w, y: h, z: 1 }, voxelSize: 0.85 / w, data, palette: [0xffb4a2, 0xe5989b, 0xfff1e6, 0x6d6875],
    meta: { name: 'Loaf', source: 'demo', createdAt: Date.now(), archetype: 'quadruped' },
  };
}

/** A broken washing machine ("object"): boxy, porthole door with a see-through ring gap, knobs. */
export function createWasherModel(): VoxelModel {
  const w = 26, h = 30;
  const cx = 12.5, cy = 12.5;
  const data = picture(w, h, (x, y) => {
    if (y < 1) return x < 3 || x > w - 4 ? 6 : 0; // feet
    if ((x < 1 || x > w - 2) && y > h - 2) return 0; // rounded top corners
    if (y > h - 6) {
      if (y === h - 5) return 3;
      if ((x === 4 || x === 7) && y === h - 3) return 4; // knobs
      if (x >= 15 && x <= 21 && y >= h - 4 && y <= h - 3) return 5; // display
      return 2;
    }
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d < 6.2) return 5; // glass
    if (d < 7.3) return 3; // door ring
    if (d < 7.9) return 0; // gap (a hole: tests outlines around holes)
    return (x + y * 3) % 13 === 0 ? 2 : 1;
  });
  return {
    size: { x: w, y: h, z: 1 }, voxelSize: 0.7 / h, data,
    palette: [0xeef1f4, 0xd7dde3, 0x8d99a6, 0x3d4652, 0x5fa8d3, 0x4a4f57],
    meta: {
      name: 'Washer', source: 'demo', createdAt: Date.now(), archetype: 'object',
      eyeHint: { left: { x: 18, y: 22, z: 0 }, right: { x: 8, y: 22, z: 0 } },
    },
  };
}
