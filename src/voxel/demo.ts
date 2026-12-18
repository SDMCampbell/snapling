import type { VoxelModel } from '../core/contracts';

/**
 * A procedural demo creature: Bean, a chubby, round-topped 2D pixel buddy (size.z === 1) with a
 * cream belly, a shine spot, rosy cheeks, a little smile and two stubby feet. The googly eyes
 * come from meta.eyeHint (the avatar draws them). Used before the player takes a photo.
 * Owned by the voxel module; others may import it freely.
 */
export function createDemoModel(res = 30): VoxelModel {
  const H = Math.max(14, Math.round(res)), W = Math.round(H * 0.86);
  const data = new Uint16Array(W * H);
  // palette: 1 body, 2 shine, 3 body shade, 4 belly, 5 cheek, 6 mouth, 7 feet, 8 freckle
  const palette = [0x5cb8ff, 0xc9ecff, 0x3f97e0, 0xfff1d6, 0xff9fb4, 0x3b2440, 0x2f74b8, 0x4aa6f0];
  const cx = (W - 1) / 2;
  const feetH = Math.max(1, Math.round(H * 0.08));
  const bodyH = H - feetH;
  const set = (x: number, y: number, c: number) => { if (x >= 0 && y >= 0 && x < W && y < H) data[x + y * W] = c; };
  // Body: a superellipse, slightly wider low down (a bean / gumdrop), above the feet.
  const bodyAt = (x: number, y: number) => {
    const t = (y + 0.5 - feetH) / bodyH; // 0 bottom .. 1 top
    if (t < 0 || t > 1) return null;
    const ny = t * 2 - 1;
    const halfW = (W / 2) * (1.0 - 0.1 * t);
    const nx = (x + 0.5 - W / 2) / halfW;
    const e = Math.abs(nx) ** 2.4 + Math.abs(ny) ** 2.2;
    return e <= 1 ? { nx, t, e } : null;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = bodyAt(x, y);
    if (!p) continue;
    let c = 1;
    if (p.e > 0.5 && p.nx > 0.25 && p.t < 0.8) c = 3; // shaded lower-right rim
    const bx = p.nx / 0.5, by = (p.t - 0.3) / 0.23;
    if (bx * bx + by * by < 1) c = 4; // belly
    const sx = (p.nx + 0.5) / 0.16, sy = (p.t - 0.82) / 0.07;
    if (sx * sx + sy * sy < 1) c = 2; // shine spot
    if (c === 1 && (x * 7 + y * 11) % 37 === 0 && Math.abs(p.nx) < 0.75 && p.t > 0.15 && p.t < 0.92) c = 8; // freckles
    set(x, y, c);
  }
  // feet
  const fw = Math.max(2, Math.round(W * 0.24)), off = Math.round(W * 0.2);
  for (const fx of [Math.round(cx - off - fw / 2 + 0.5), Math.round(cx + off - fw / 2 + 0.5)]) {
    for (let y = 0; y < feetH + 1; y++) for (let x = fx; x < fx + fw; x++) if (!data[x + y * W] || y < feetH) set(x, y, 7);
  }
  // face: eyes row, cheeks, smile
  const ey = feetH + Math.round(bodyH * 0.7);
  const dx = Math.max(2, Math.round(W * 0.17));
  const cheekY = ey - Math.max(2, Math.round(H * 0.08));
  for (const s of [-1, 1]) {
    const chx = Math.round(cx + s * (dx + 1.5));
    set(chx, cheekY, 5); set(chx + s, cheekY, 5);
  }
  const my = cheekY - 1, mx = Math.round(cx);
  set(mx, my, 6); set(mx - 1, my, 6); set(mx + 1, my, 6);
  set(mx - 2, my + 1, 6); set(mx + 2, my + 1, 6);

  return {
    size: { x: W, y: H, z: 1 },
    voxelSize: 0.62 / H,
    data,
    palette,
    meta: {
      name: 'Bean', source: 'demo', createdAt: Date.now(), archetype: 'blob',
      // creature's left = viewer's right (+X)
      eyeHint: { left: { x: cx + dx + 0.5, y: ey + 0.5, z: 0 }, right: { x: cx - dx + 0.5, y: ey + 0.5, z: 0 } },
    },
  };
}
