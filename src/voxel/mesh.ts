import * as THREE from 'three';
import type { VoxelModel } from '../core/contracts';

/**
 * Voxel/pixel -> local-space mapping (the avatar module relies on this exactly).
 *
 * Coordinates are *lattice* coordinates: cell (x, y, z) occupies [x, x+1] x [y, y+1] x [z, z+1].
 * A lattice point (X, Y, Z) (any float) maps to local meters:
 *
 *   local.x = (X - size.x / 2) * voxelSize
 *   local.y =  Y               * voxelSize
 *   local.z = 2D (size.z === 1): 0, always (the picture lies in the z = 0 plane)
 *             3D (size.z  >  1): (Z - size.z / 2) * voxelSize
 *
 * So the picture is centered on x, its bottom row (Y = 0) is at local y = 0 (the photo pipeline
 * always produces models whose lowest occupied row is y = 0, so the creature stands on y = 0),
 * and in 2D it faces the viewer (+Z). The center of pixel (x, y) is voxelToLocal(m, x+0.5, y+0.5, 0).
 * Lattice coordinates outside [0, size] are valid (the outline extends slightly beyond the grid).
 */
export function voxelToLocal(
  model: Pick<VoxelModel, 'size' | 'voxelSize'>,
  x: number, y: number, z: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const s = model.voxelSize;
  return out.set((x - model.size.x / 2) * s, y * s, model.size.z <= 1 ? 0 : (z - model.size.z / 2) * s);
}

/** Inverse of voxelToLocal (local meters -> float lattice coordinates; z = 0 in 2D). */
export function localToVoxel(
  model: Pick<VoxelModel, 'size' | 'voxelSize'>,
  p: THREE.Vector3,
  out: THREE.Vector3,
): THREE.Vector3 {
  const inv = 1 / model.voxelSize;
  return out.set(p.x * inv + model.size.x / 2, p.y * inv, model.size.z <= 1 ? 0 : p.z * inv + model.size.z / 2);
}

export interface VoxelGeometryOptions {
  /**
   * 3D: bake classic per-vertex voxel ambient occlusion. 2D: bake flat pixel-art shading per pixel
   * (lit top-left rim, shaded bottom-right rim, gentle top-to-bottom gradient). Default true.
   */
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
  if (model.size.z <= 1) return buildPixelGeometry(model, opts);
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

// ---------------------------------------------------------------------------
// 2D (size.z === 1): pixel picture
// ---------------------------------------------------------------------------

const linearPalette = (model: VoxelModel): Float32Array => {
  const tmp = new THREE.Color();
  const pal = new Float32Array(Math.max(1, model.palette.length) * 3);
  for (let i = 0; i < model.palette.length; i++) {
    tmp.setHex(model.palette[i], THREE.SRGBColorSpace);
    pal[i * 3] = tmp.r; pal[i * 3 + 1] = tmp.g; pal[i * 3 + 2] = tmp.b;
  }
  return pal;
};

/** Per-pixel flat shading levels (index into SHADE_LEVELS) for the 2D look. */
const SHADE_LEVELS = [0.74, 0.82, 0.9, 0.96, 1.0, 1.06, 1.12];
function pixelShade(model: VoxelModel): Uint8Array {
  const { x: W, y: H } = model.size, d = model.data;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && d[x + y * W] !== 0;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!on(x, y)) continue;
    let s = 0;
    if (!on(x, y + 1) || !on(x - 1, y)) s += 1.2;                 // lit rim (light from top-left)
    if (!on(x, y - 1) || !on(x + 1, y)) s -= 2.2;                 // shaded rim
    else if (!on(x, y - 2) || !on(x + 2, y) || !on(x + 1, y - 1)) s -= 1; // soft second ring
    s += (y / Math.max(1, H - 1) - 0.5) * 1.2;                    // top brighter than bottom
    out[x + y * W] = Math.max(0, Math.min(SHADE_LEVELS.length - 1, Math.round(4 + s)));
  }
  return out;
}

function buildPixelGeometry(model: VoxelModel, opts: VoxelGeometryOptions): THREE.BufferGeometry {
  const useShade = opts.ao !== false;
  const maxMerge = Math.max(1, Math.floor(opts.maxMerge ?? 1 << 20));
  const { x: W, y: H } = model.size, d = model.data;
  const pal = linearPalette(model);
  const shade = useShade ? pixelShade(model) : null;
  // key = palette index * 16 + shade level + 1 (0 = empty)
  const mask = new Int32Array(W * H);
  for (let i = 0; i < W * H; i++) mask[i] = d[i] ? d[i] * 16 + (shade ? shade[i] : 4) + 1 : 0;

  const positions: number[] = [], normals: number[] = [], colors: number[] = [], voxels: number[] = [], indices: number[] = [];
  const v = new THREE.Vector3();
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W;) {
      const key = mask[i + j * W];
      if (!key) { i++; continue; }
      let w = 1;
      while (i + w < W && w < maxMerge && mask[i + w + j * W] === key) w++;
      let h = 1;
      outer: while (j + h < H && h < maxMerge) {
        for (let k = 0; k < w; k++) if (mask[i + k + (j + h) * W] !== key) break outer;
        h++;
      }
      for (let jj = 0; jj < h; jj++) for (let k = 0; k < w; k++) mask[i + k + (j + jj) * W] = 0;
      const ci = (Math.floor((key - 1) / 16) - 1) * 3;
      const f = SHADE_LEVELS[(key - 1) % 16];
      const base = positions.length / 3;
      for (const [cx, cy] of [[i, j], [i + w, j], [i + w, j + h], [i, j + h]]) {
        voxelToLocal(model, cx, cy, 0, v);
        positions.push(v.x, v.y, 0);
        voxels.push(cx, cy, 0);
        normals.push(0, 0, 1);
        colors.push(Math.min(1, pal[ci] * f), Math.min(1, pal[ci + 1] * f), Math.min(1, pal[ci + 2] * f));
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      i += w;
    }
  }
  return finishGeometry(positions, normals, colors, voxels, indices);
}

function finishGeometry(positions: number[], normals: number[], colors: number[], voxels: number[], indices: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aVoxel', new THREE.Float32BufferAttribute(voxels, 3));
  const n = positions.length / 3;
  geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(indices, 1) : new THREE.Uint16BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export interface PixelOutlineOptions {
  /** Outline thickness in pixels (lattice units). Default 0.55. */
  width?: number;
  /** Outline color, 0xRRGGBB sRGB. Default a warm near-black. */
  color?: number;
  /** Local z of the outline in meters (draw it just behind the picture). Default -0.002. */
  z?: number;
  /** Split runs longer than this many pixels (match the lattice cell for skinning). */
  maxMerge?: number;
}

/**
 * Crisp dark contour around a 2D pixel model (outer silhouette and see-through holes).
 * Same attributes as buildVoxelGeometry (position, normal, color, aVoxel), so it skins the same
 * way; aVoxel here are float lattice coordinates that extend up to `width` outside each edge
 * (so they can be slightly below 0 or above size). Strips sit on every exposed pixel edge,
 * extended at convex corners so corners are closed.
 */
export function buildPixelOutline(model: VoxelModel, opts: PixelOutlineOptions = {}): THREE.BufferGeometry {
  const w = opts.width ?? 0.55;
  const z = opts.z ?? -0.002;
  const maxMerge = Math.max(1, Math.floor(opts.maxMerge ?? 1 << 20));
  const { x: W, y: H } = model.size, d = model.data;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && d[x + y * W] !== 0;
  const tmp = new THREE.Color().setHex(opts.color ?? 0x2b1d2a, THREE.SRGBColorSpace);
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], voxels: number[] = [], indices: number[] = [];
  const v = new THREE.Vector3();
  const quad = (ax: number, ay: number, bx: number, by: number) => {
    const base = positions.length / 3;
    for (const [cx, cy] of [[ax, ay], [bx, ay], [bx, by], [ax, by]]) {
      voxelToLocal(model, cx, cy, 0, v);
      positions.push(v.x, v.y, z);
      voxels.push(cx, cy, 0);
      normals.push(0, 0, 1);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // Horizontal edges (top: dy = +1, bottom: dy = -1), runs along x.
  for (const dy of [1, -1]) {
    for (let y = 0; y < H; y++) {
      let x = 0;
      while (x < W) {
        if (!(on(x, y) && !on(x, y + dy))) { x++; continue; }
        let x1 = x;
        while (x1 + 1 < W && x1 + 1 - x < maxMerge && on(x1 + 1, y) && !on(x1 + 1, y + dy)) x1++;
        const ext0 = on(x - 1, y) ? 0 : w, ext1 = on(x1 + 1, y) ? 0 : w;
        const ly = dy > 0 ? y + 1 : y;
        quad(x - ext0, dy > 0 ? ly : ly - w, x1 + 1 + ext1, dy > 0 ? ly + w : ly);
        x = x1 + 1;
      }
    }
  }
  // Vertical edges (right: dx = +1, left: dx = -1), runs along y.
  for (const dx of [1, -1]) {
    for (let x = 0; x < W; x++) {
      let y = 0;
      while (y < H) {
        if (!(on(x, y) && !on(x + dx, y))) { y++; continue; }
        let y1 = y;
        while (y1 + 1 < H && y1 + 1 - y < maxMerge && on(x, y1 + 1) && !on(x + dx, y1 + 1)) y1++;
        const ext0 = on(x, y - 1) ? 0 : w, ext1 = on(x, y1 + 1) ? 0 : w;
        const lx = dx > 0 ? x + 1 : x;
        quad(dx > 0 ? lx : lx - w, y - ext0, dx > 0 ? lx + w : lx, y1 + 1 + ext1);
        y = y1 + 1;
      }
    }
  }
  return finishGeometry(positions, normals, colors, voxels, indices);
}
