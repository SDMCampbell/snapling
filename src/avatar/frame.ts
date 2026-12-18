/**
 * Pure 2D rigid-frame helpers (unit tested): center of mass and the best-fit rotation angle of a
 * deformed lattice against its rest shape (exact in 2D: no polar decomposition needed).
 * Positions and rest offsets are stride 3 (x, y, z) with z ignored.
 */

export function centerOfMass(pos: ArrayLike<number>, mass: ArrayLike<number>, n: number, out: Float64Array): Float64Array {
  let x = 0, y = 0, m = 0;
  for (let i = 0; i < n; i++) {
    const w = mass[i];
    x += pos[i * 3] * w; y += pos[i * 3 + 1] * w; m += w;
  }
  out[0] = x / m; out[1] = y / m; out[2] = 0;
  return out;
}

/**
 * Angle (radians, CCW about +Z) of the rotation that best maps rest offsets onto the current
 * offsets from `com` (mass-weighted least squares).
 */
export function bestAngle(pos: ArrayLike<number>, rest: ArrayLike<number>, mass: ArrayLike<number>, n: number, com: ArrayLike<number>): number {
  let s = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const w = mass[i];
    const qx = pos[i * 3] - com[0], qy = pos[i * 3 + 1] - com[1];
    const rx = rest[i * 3], ry = rest[i * 3 + 1];
    s += w * (rx * qy - ry * qx);
    c += w * (rx * qx + ry * qy);
  }
  return Math.atan2(s, c);
}

/** Wrap to [-PI, PI). */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}
