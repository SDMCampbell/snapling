import * as THREE from 'three';
import type { VoxelModel } from '../core/contracts';

/**
 * Voxel -> local-space mapping (the avatar module relies on this exactly).
 *
 * Voxel coordinates are *lattice* coordinates: voxel (x, y, z) occupies the unit cube
 * [x, x+1] x [y, y+1] x [z, z+1]. A lattice point (X, Y, Z) (any float) maps to local meters:
 *
 *   local.x = (X - size.x / 2) * voxelSize
 *   local.y =  Y               * voxelSize
 *   local.z = (Z - size.z / 2) * voxelSize
 *
 * So the grid is centered on x/z, the bottom of the grid (Y = 0) is at local y = 0, and the
 * front (Z = size.z, the photo side) faces +Z. The center of voxel (x, y, z) is
 * voxelToLocal(model, x + 0.5, y + 0.5, z + 0.5). The photo voxelizer always produces models
 * whose lowest occupied layer is y = 0, so the creature stands on local y = 0.
 */
export function voxelToLocal(
  model: Pick<VoxelModel, 'size' | 'voxelSize'>,
  x: number, y: number, z: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const s = model.voxelSize;
  return out.set((x - model.size.x / 2) * s, y * s, (z - model.size.z / 2) * s);
}

/** Inverse of voxelToLocal (local meters -> float lattice coordinates). */
export function localToVoxel(
  model: Pick<VoxelModel, 'size' | 'voxelSize'>,
  p: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  const inv = 1 / model.voxelSize;
  return out.set(p.x * inv + model.size.x / 2, p.y * inv, p.z * inv + model.size.z / 2);
}

export interface VoxelGeometryOptions {
  /** Bake classic per-vertex voxel ambient occlusion into the vertex colors. Default true. */
  ao?: boolean;
  /**
   * Maximum quad extent (in voxels) along each axis when greedy merging. Default: unlimited.
   * A deforming mesh (trilinear lattice skinning) bends only at vertices, so the avatar can pass
   * its lattice cell size here to keep quads from spanning several cells.
   */
  maxMerge?: number;
}

/** Brightness multiplier per AO level (0 = most occluded, 3 = open). */
const AO_CURVE = [0.5, 0.68, 0.84, 1.0];

/**
 * Greedy-meshed BufferGeometry for a VoxelModel.
 *
 * Attributes:
 *   position (vec3, meters, see voxelToLocal), normal (vec3), color (vec3, linear RGB with AO
 *   baked in, ready for an sRGB output renderer with `vertexColors: true`),
 *   aVoxel (vec3, integer lattice-corner coordinates of each vertex), plus an index buffer.
 * Only exposed faces are emitted (faces between two solid voxels never are). Quads only merge
 * across faces with identical palette color and identical corner AO, so merging is exact.
 * Triangles are split along the diagonal that avoids AO anisotropy.
 */
export function buildVoxelGeometry(model: VoxelModel, opts: VoxelGeometryOptions = {}): THREE.BufferGeometry {
  const useAo = opts.ao !== false;
  const maxMerge = Math.max(1, Math.floor(opts.maxMerge ?? 1 << 20));
  const { data } = model;
  const dims = [model.size.x, model.size.y, model.size.z];
  const [sx, sy] = dims;
  const sxy = sx * sy;

  const solid = (x: number, y: number, z: number): boolean => {
    if (x < 0 || y < 0 || z < 0 || x >= dims[0] || y >= dims[1] || z >= dims[2]) return false;
    return data[x + y * sx + z * sxy] !== 0;
  };

  // Linear-space palette.
  const tmp = new THREE.Color();
  const pal = new Float32Array(Math.max(1, model.palette.length) * 3);
  for (let i = 0; i < model.palette.length; i++) {
    tmp.setHex(model.palette[i], THREE.SRGBColorSpace); // converts to the linear working space
    pal[i * 3] = tmp.r; pal[i * 3 + 1] = tmp.g; pal[i * 3 + 2] = tmp.b;
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const voxels: number[] = [];
  const indices: number[] = [];

  const p = [0, 0, 0];
  const q = [0, 0, 0];
  const corner = [0, 0, 0];
  const v = new THREE.Vector3();

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, w = (d + 2) % 3;
    const du = dims[u], dw = dims[w];
    const mask = new Float64Array(du * dw); // 0 = no face; else key
    for (let sign = 1; sign >= -1; sign -= 2) {
      for (let layer = 0; layer < dims[d]; layer++) {
        // Build the face mask of this layer.
        let any = false;
        for (let j = 0; j < dw; j++) {
          for (let i = 0; i < du; i++) {
            p[d] = layer; p[u] = i; p[w] = j;
            const c = data[p[0] + p[1] * sx + p[2] * sxy];
            let key = 0;
            if (c !== 0) {
              q[d] = layer + sign; q[u] = i; q[w] = j;
              if (!solid(q[0], q[1], q[2])) {
                let aoPack = 255; // all four corners = 3
                if (useAo) {
                  aoPack = 0;
                  // corners: 0=(-u,-w) 1=(+u,-w) 2=(+u,+w) 3=(-u,+w)
                  for (let k = 0; k < 4; k++) {
                    const su = k === 1 || k === 2 ? 1 : -1;
                    const sw = k >= 2 ? 1 : -1;
                    q[d] = layer + sign; q[u] = i + su; q[w] = j;
                    const s1 = solid(q[0], q[1], q[2]) ? 1 : 0;
                    q[u] = i; q[w] = j + sw;
                    const s2 = solid(q[0], q[1], q[2]) ? 1 : 0;
                    q[u] = i + su; q[w] = j + sw;
                    const cc = solid(q[0], q[1], q[2]) ? 1 : 0;
                    const ao = s1 && s2 ? 0 : 3 - (s1 + s2 + cc);
                    aoPack |= ao << (k * 2);
                  }
                }
                key = c * 256 + aoPack + 1;
                any = true;
              }
            }
            mask[i + j * du] = key;
          }
        }
        if (!any) continue;

        // Greedy merge.
        for (let j = 0; j < dw; j++) {
          for (let i = 0; i < du;) {
            const key = mask[i + j * du];
            if (key === 0) { i++; continue; }
            let wdt = 1;
            while (i + wdt < du && wdt < maxMerge && mask[i + wdt + j * du] === key) wdt++;
            let hgt = 1;
            outer: while (j + hgt < dw && hgt < maxMerge) {
              for (let k = 0; k < wdt; k++) if (mask[i + k + (j + hgt) * du] !== key) break outer;
              hgt++;
            }
            for (let jj = 0; jj < hgt; jj++) for (let k = 0; k < wdt; k++) mask[i + k + (j + jj) * du] = 0;

            const colorIdx = Math.floor((key - 1) / 256) - 1;
            const aoPack = (key - 1) % 256;
            const base = positions.length / 3;
            const plane = layer + (sign > 0 ? 1 : 0);
            const aoVals = [0, 0, 0, 0];
            for (let k = 0; k < 4; k++) {
              const cu = k === 1 || k === 2 ? i + wdt : i;
              const cw = k >= 2 ? j + hgt : j;
              corner[d] = plane; corner[u] = cu; corner[w] = cw;
              voxelToLocal(model, corner[0], corner[1], corner[2], v);
              positions.push(v.x, v.y, v.z);
              voxels.push(corner[0], corner[1], corner[2]);
              const nx = d === 0 ? sign : 0, ny = d === 1 ? sign : 0, nz = d === 2 ? sign : 0;
              normals.push(nx, ny, nz);
              const ao = (aoPack >> (k * 2)) & 3;
              aoVals[k] = ao;
              const f = AO_CURVE[ao];
              const ci = Math.max(0, colorIdx) * 3;
              colors.push(pal[ci] * f, pal[ci + 1] * f, pal[ci + 2] * f);
            }
            // u x w = +d, so corner order 0,1,2,3 is CCW seen from +d.
            const flip = aoVals[0] + aoVals[2] < aoVals[1] + aoVals[3];
            if (sign > 0) {
              if (flip) indices.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
              else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            } else {
              if (flip) indices.push(base, base + 3, base + 1, base + 1, base + 3, base + 2);
              else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
            }
            i += wdt;
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aVoxel', new THREE.Float32BufferAttribute(voxels, 3));
  const vcount = positions.length / 3;
  geo.setIndex(vcount > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
