/**
 * Lattice skinning of the crisp voxel mesh, on the GPU.
 *
 * 1. `prepareSkinnedGeometry` clips every triangle of the greedy voxel mesh at the lattice cell
 *    planes (greedy quads may span cells; a deforming mesh only bends at vertices) and tags each
 *    vertex with its cell (`aCell` = grid index of the cell's corner 0) and its fractional position
 *    inside it (`aFrac`). Cell planes are axis-aligned and every voxel edge is axis-aligned, and
 *    trilinear interpolation is linear along axis-aligned lines, so T-junctions stay crack-free.
 * 2. `LatticeSkin` owns a float data texture with the world position of each lattice grid vertex
 *    and patches MeshStandardMaterial / MeshDepthMaterial so the vertex shader trilinearly
 *    interpolates the 8 cell corners. Normals are exact: n' = cofactor(J) n, J the trilinear
 *    Jacobian — so each voxel face stays crisp while the body bends.
 */
import * as THREE from 'three';
import { locate, type CellCoord, type Lattice } from './lattice';

export function prepareSkinnedGeometry(src: THREE.BufferGeometry, lat: Lattice): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src;
  const names = Object.keys(geo.attributes);
  const sizes = names.map((nm) => geo.attributes[nm].itemSize);
  const stride = sizes.reduce((a, b) => a + b, 0);
  const vOff = (() => { let o = 0; for (let i = 0; i < names.length; i++) { if (names[i] === 'aVoxel') return o; o += sizes[i]; } return -1; })();
  if (vOff < 0) throw new Error('prepareSkinnedGeometry: geometry has no aVoxel attribute');
  const nOff = (() => { let o = 0; for (let i = 0; i < names.length; i++) { if (names[i] === 'normal') return o; o += sizes[i]; } return -1; })();

  const count = geo.attributes.position.count;
  const packed = new Float32Array(count * stride);
  for (let v = 0; v < count; v++) {
    let o = v * stride;
    for (let a = 0; a < names.length; a++) {
      const attr = geo.attributes[names[a]] as THREE.BufferAttribute;
      for (let c = 0; c < sizes[a]; c++) packed[o++] = attr.getComponent(v, c);
    }
  }

  const c = lat.cell, org = lat.origin;
  const out: number[] = [];
  const cellOut: number[] = [];
  const fracOut: number[] = [];
  const cc: CellCoord = { i: 0, j: 0, k: 0, base: 0, u: 0, v: 0, w: 0 };
  const gridCoord = (vert: Float32Array, a: number) => (vert[vOff + a] - org[a]) / c;

  const lerpVert = (a: Float32Array, b: Float32Array, t: number) => {
    const r = new Float32Array(stride);
    for (let i = 0; i < stride; i++) r[i] = a[i] + (b[i] - a[i]) * t;
    return r;
  };

  // Split polygon by plane g_axis = b. Returns [below, above] (either may be empty).
  const split = (poly: Float32Array[], axis: number, b: number): [Float32Array[], Float32Array[]] => {
    const lo: Float32Array[] = [], hi: Float32Array[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      const dp = gridCoord(p, axis) - b, dq = gridCoord(q, axis) - b;
      if (dp <= 1e-6) lo.push(p);
      if (dp >= -1e-6) hi.push(p);
      if ((dp < -1e-6 && dq > 1e-6) || (dp > 1e-6 && dq < -1e-6)) {
        const m = lerpVert(p, q, dp / (dp - dq));
        lo.push(m); hi.push(m);
      }
    }
    return [lo, hi];
  };

  const emit = (poly: Float32Array[]) => {
    if (poly.length < 3) return;
    // Cell from the centroid (nudged inward against the face normal, toward the solid voxel).
    let gx = 0, gy = 0, gz = 0;
    for (const p of poly) { gx += p[vOff]; gy += p[vOff + 1]; gz += p[vOff + 2]; }
    gx /= poly.length; gy /= poly.length; gz /= poly.length;
    if (nOff >= 0) { gx -= poly[0][nOff] * 0.25; gy -= poly[0][nOff + 1] * 0.25; gz -= poly[0][nOff + 2] * 0.25; }
    locate(lat, gx, gy, gz, cc);
    const verts: Float32Array[] = poly;
    for (let t = 1; t + 1 < verts.length; t++) {
      for (const p of [verts[0], verts[t], verts[t + 1]]) {
        for (let i = 0; i < stride; i++) out.push(p[i]);
        cellOut.push(cc.base);
        fracOut.push(
          Math.min(1, Math.max(0, gridCoord(p, 0) - cc.i)),
          Math.min(1, Math.max(0, gridCoord(p, 1) - cc.j)),
          Math.min(1, Math.max(0, gridCoord(p, 2) - cc.k)),
        );
      }
    }
  };

  for (let t = 0; t < count; t += 3) {
    let polys: Float32Array[][] = [[0, 1, 2].map((k) => packed.subarray((t + k) * stride, (t + k + 1) * stride))];
    for (let axis = 0; axis < 3; axis++) {
      const next: Float32Array[][] = [];
      for (const poly of polys) {
        let mn = Infinity, mx = -Infinity;
        for (const p of poly) { const g = gridCoord(p, axis); if (g < mn) mn = g; if (g > mx) mx = g; }
        let cur = poly;
        for (let b = Math.floor(mn + 1e-6) + 1; b < mx - 1e-6; b++) {
          const [lo, hi] = split(cur, axis, b);
          if (lo.length >= 3) next.push(lo);
          cur = hi;
        }
        if (cur.length >= 3) next.push(cur);
      }
      polys = next;
    }
    for (const poly of polys) emit(poly);
  }

  const res = new THREE.BufferGeometry();
  const nOut = out.length / stride;
  let o = 0;
  for (let a = 0; a < names.length; a++) {
    const arr = new Float32Array(nOut * sizes[a]);
    for (let v = 0; v < nOut; v++) for (let k = 0; k < sizes[a]; k++) arr[v * sizes[a] + k] = out[v * stride + o + k];
    res.setAttribute(names[a], new THREE.BufferAttribute(arr, sizes[a]));
    o += sizes[a];
  }
  res.setAttribute('aCell', new THREE.Float32BufferAttribute(cellOut, 1));
  res.setAttribute('aFrac', new THREE.Float32BufferAttribute(fracOut, 3));
  if (geo !== src) geo.dispose();
  return res;
}

const TEX_W = 256;

/** Per-voxel bruise lookup + mood tints, mixed into the vertex color (MeshStandardMaterial only). */
const BRUISE_PARS = /* glsl */ `
uniform highp sampler3D uBruise;
uniform ivec3 uVoxDims;
uniform float uFlush;
uniform float uFlash;
varying vec3 vSnapVox;
`;
const BRUISE_APPLY = /* glsl */ `
{
  ivec3 bv = clamp(ivec3(floor(vSnapVox)), ivec3(0), uVoxDims - 1);
  vec2 bz = texelFetch(uBruise, bv, 0).rg;
  // fresh = angry red, old = deep purple (linear RGB)
  vec3 bc = mix(vec3(0.075, 0.01, 0.13), vec3(0.3, 0.005, 0.035), bz.g);
  diffuseColor.rgb = mix(diffuseColor.rgb, bc, bz.r * 0.9);
  float rise = clamp((vSnapVox.y / float(uVoxDims.y) - (1.0 - uFlush)) * 5.0, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.03, 0.01), rise * 0.62);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uFlash);
}
`;

const DEFORM_PARS = /* glsl */ `
uniform highp sampler2D uLattice;
uniform vec3 uLatDims;
attribute float aCell;
attribute vec3 aFrac;
attribute vec3 aVoxel;
varying vec3 vSnapVox;
vec3 snapPos;
vec3 snapNrm;
vec3 snapFetch(float idx) {
  int i = int(idx + 0.5);
  return texelFetch(uLattice, ivec2(i % ${TEX_W}, i / ${TEX_W}), 0).xyz;
}
void snapDeform(vec3 n) {
  float nx = uLatDims.x, nxy = uLatDims.x * uLatDims.y;
  vec3 p000 = snapFetch(aCell);
  vec3 p100 = snapFetch(aCell + 1.0);
  vec3 p010 = snapFetch(aCell + nx);
  vec3 p110 = snapFetch(aCell + nx + 1.0);
  vec3 p001 = snapFetch(aCell + nxy);
  vec3 p101 = snapFetch(aCell + nxy + 1.0);
  vec3 p011 = snapFetch(aCell + nxy + nx);
  vec3 p111 = snapFetch(aCell + nxy + nx + 1.0);
  float u = aFrac.x, v = aFrac.y, w = aFrac.z;
  vec3 x00 = mix(p000, p100, u), x10 = mix(p010, p110, u);
  vec3 x01 = mix(p001, p101, u), x11 = mix(p011, p111, u);
  vec3 y0 = mix(x00, x10, v), y1 = mix(x01, x11, v);
  snapPos = mix(y0, y1, w);
  vec3 ju = mix(mix(p100 - p000, p110 - p010, v), mix(p101 - p001, p111 - p011, v), w);
  vec3 jv = mix(x10 - x00, x11 - x01, w);
  vec3 jw = y1 - y0;
  vec3 nn = n.x * cross(jv, jw) + n.y * cross(jw, ju) + n.z * cross(ju, jv);
  float l = length(nn);
  snapNrm = l > 1e-12 ? nn / l : n;
}
`;

export interface SkinUniforms {
  uLattice: { value: THREE.DataTexture };
  uLatDims: { value: THREE.Vector3 };
  uBruise: { value: THREE.Data3DTexture };
  uVoxDims: { value: THREE.Vector3 };
  uFlush: { value: number };
  uFlash: { value: number };
}

export class LatticeSkin {
  readonly texture: THREE.DataTexture;
  readonly data: Float32Array;
  readonly bruiseTexture: THREE.Data3DTexture;
  readonly uniforms: SkinUniforms;
  private readonly nGrid: number;

  /** bruise: RG8 bytes per voxel (x fastest) and the voxel grid size. */
  constructor(lat: Lattice, bruise: Uint8Array, voxDims: [number, number, number]) {
    const [nx, ny, nz] = lat.dims;
    this.nGrid = nx * ny * nz;
    const h = Math.max(1, Math.ceil(this.nGrid / TEX_W));
    this.data = new Float32Array(TEX_W * h * 4);
    this.texture = new THREE.DataTexture(this.data, TEX_W, h, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.bruiseTexture = new THREE.Data3DTexture(bruise, voxDims[0], voxDims[1], voxDims[2]);
    this.bruiseTexture.format = THREE.RGFormat;
    this.bruiseTexture.type = THREE.UnsignedByteType;
    this.bruiseTexture.minFilter = THREE.NearestFilter;
    this.bruiseTexture.magFilter = THREE.NearestFilter;
    this.bruiseTexture.generateMipmaps = false;
    this.bruiseTexture.unpackAlignment = 1;
    this.bruiseTexture.needsUpdate = true;
    this.uniforms = {
      uLattice: { value: this.texture }, uLatDims: { value: new THREE.Vector3(nx, ny, nz) },
      uBruise: { value: this.bruiseTexture }, uVoxDims: { value: new THREE.Vector3(voxDims[0], voxDims[1], voxDims[2]) },
      uFlush: { value: 0 }, uFlash: { value: 0 },
    };
  }

  /** Re-upload the bruise bytes. */
  bruiseChanged(): void { this.bruiseTexture.needsUpdate = true; }

  /** Upload world positions of the grid (stride 3, per grid vertex). */
  update(gridPos: Float32Array): void {
    const d = this.data;
    for (let g = 0; g < this.nGrid; g++) {
      d[g * 4] = gridPos[g * 3]; d[g * 4 + 1] = gridPos[g * 3 + 1]; d[g * 4 + 2] = gridPos[g * 3 + 2];
    }
    this.texture.needsUpdate = true;
  }

  /** Patch a material (MeshStandardMaterial or MeshDepthMaterial) to deform by the lattice. */
  patch<M extends THREE.Material>(mat: M): M {
    const uniforms = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLattice = uniforms.uLattice;
      shader.uniforms.uLatDims = uniforms.uLatDims;
      shader.uniforms.uBruise = uniforms.uBruise;
      shader.uniforms.uFlush = uniforms.uFlush;
      shader.uniforms.uFlash = uniforms.uFlash;
      // ivec3 uniform: three uploads Vector3 to ivec3 via uniform3i when the GLSL type is ivec3
      shader.uniforms.uVoxDims = uniforms.uVoxDims;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + DEFORM_PARS)
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tsnapDeform(normal);\n\tvSnapVox = aVoxel - normal * 0.5;')
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = snapNrm;\n#ifdef USE_TANGENT\n\tvec3 objectTangent = vec3( tangent.xyz );\n#endif')
        .replace('#include <begin_vertex>', 'vec3 transformed = snapPos;');
      if (shader.fragmentShader.includes('#include <color_fragment>')) {
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n' + BRUISE_PARS)
          .replace('#include <color_fragment>', '#include <color_fragment>\n' + BRUISE_APPLY);
      }
    };
    mat.customProgramCacheKey = () => 'snapling-lattice-skin-v2';
    return mat;
  }

  dispose(): void {
    this.texture.dispose();
    this.bruiseTexture.dispose();
  }
}
