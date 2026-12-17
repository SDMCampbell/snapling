/**
 * Pure rigid-frame math for the soft body (no allocations in the hot path, unit tested).
 *
 * The soft body has no rotation of its own (Jolt keeps soft bodies at identity rotation), so the
 * creature's orientation is recovered each step by shape matching: the rotation R that best maps
 * the rest shape onto the current vertex cloud (polar decomposition of the covariance matrix),
 * using Müller et al. 2016 "A Robust Method to Extract the Rotational Part of Deformations",
 * warm-started from the previous step's quaternion.
 */

/** Quaternion as [x, y, z, w]. */
export type Quat4 = Float64Array;

/** Mass-weighted center of `n` points (stride 3). */
export function centerOfMass(pos: ArrayLike<number>, mass: ArrayLike<number>, n: number, out: Float64Array): Float64Array {
  let x = 0, y = 0, z = 0, m = 0;
  for (let i = 0; i < n; i++) {
    const w = mass[i];
    x += pos[i * 3] * w; y += pos[i * 3 + 1] * w; z += pos[i * 3 + 2] * w; m += w;
  }
  const inv = m > 0 ? 1 / m : 0;
  out[0] = x * inv; out[1] = y * inv; out[2] = z * inv;
  return out;
}

/**
 * Covariance A = sum m_i (x_i - c)(r_i)^T, with r_i the rest offsets from the rest COM.
 * Stored row-major in out[0..8].
 */
export function covariance(
  pos: ArrayLike<number>, rest: ArrayLike<number>, mass: ArrayLike<number>, n: number,
  com: ArrayLike<number>, out: Float64Array,
): Float64Array {
  out.fill(0);
  for (let i = 0; i < n; i++) {
    const w = mass[i];
    const px = (pos[i * 3] - com[0]) * w, py = (pos[i * 3 + 1] - com[1]) * w, pz = (pos[i * 3 + 2] - com[2]) * w;
    const rx = rest[i * 3], ry = rest[i * 3 + 1], rz = rest[i * 3 + 2];
    out[0] += px * rx; out[1] += px * ry; out[2] += px * rz;
    out[3] += py * rx; out[4] += py * ry; out[5] += py * rz;
    out[6] += pz * rx; out[7] += pz * ry; out[8] += pz * rz;
  }
  return out;
}

/** Rotation matrix (row-major 3x3) from quaternion. */
export function quatToMat(q: ArrayLike<number>, m: Float64Array): Float64Array {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  m[0] = 1 - (yy + zz); m[1] = xy - wz; m[2] = xz + wy;
  m[3] = xy + wz; m[4] = 1 - (xx + zz); m[5] = yz - wx;
  m[6] = xz - wy; m[7] = yz + wx; m[8] = 1 - (xx + yy);
  return m;
}

const tmpR = new Float64Array(9);

/**
 * Extract the rotation of A (row-major) into q (in/out, used as the warm start).
 * Returns the number of iterations used.
 */
export function extractRotation(A: ArrayLike<number>, q: Quat4, maxIter = 12): number {
  let it = 0;
  for (; it < maxIter; it++) {
    const R = quatToMat(q, tmpR);
    // omega = (sum_i r_i x a_i) / (|sum_i r_i . a_i| + eps), columns of R and A.
    let ox = 0, oy = 0, oz = 0, dot = 0;
    for (let c = 0; c < 3; c++) {
      const rx = R[c], ry = R[3 + c], rz = R[6 + c];
      const ax = A[c], ay = A[3 + c], az = A[6 + c];
      ox += ry * az - rz * ay; oy += rz * ax - rx * az; oz += rx * ay - ry * ax;
      dot += rx * ax + ry * ay + rz * az;
    }
    const inv = 1 / (Math.abs(dot) + 1e-9);
    ox *= inv; oy *= inv; oz *= inv;
    const wlen = Math.hypot(ox, oy, oz);
    if (!(wlen > 1e-9)) break;
    const h = 0.5 * Math.min(wlen, 1.5);
    const s = Math.sin(h) / wlen;
    const dx = ox * s, dy = oy * s, dz = oz * s, dw = Math.cos(h);
    // q = d * q
    const x = q[0], y = q[1], z = q[2], w = q[3];
    q[0] = dw * x + dx * w + dy * z - dz * y;
    q[1] = dw * y - dx * z + dy * w + dz * x;
    q[2] = dw * z + dx * y - dy * x + dz * w;
    q[3] = dw * w - dx * x - dy * y - dz * z;
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
    if (wlen < 1e-6) break;
  }
  if (!Number.isFinite(q[0] + q[1] + q[2] + q[3])) { q[0] = 0; q[1] = 0; q[2] = 0; q[3] = 1; }
  return it;
}

/** Rotate vector (x,y,z) by quaternion q into out. */
export function rotate(q: ArrayLike<number>, x: number, y: number, z: number, out: Float64Array | number[]): void {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + qy * tz - qz * ty;
  out[1] = y + qw * ty + qz * tx - qx * tz;
  out[2] = z + qw * tz + qx * ty - qy * tx;
}

/** Yaw (radians, around +Y, 0 = facing +Z) of the quaternion's forward (+Z) axis. */
const yawTmp = [0, 0, 0];
export function yawOf(q: ArrayLike<number>): number {
  const f = yawTmp;
  rotate(q, 0, 0, 1, f);
  // If the forward axis is near vertical, fall back to the up axis' horizontal lean.
  if (f[0] * f[0] + f[2] * f[2] < 1e-4) { rotate(q, 0, -1, 0, f); }
  return Math.atan2(f[0], f[2]);
}

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}
