/**
 * The creature's look: one crisp quad per pixel plus a dark outline, skinned on the GPU by bilinear
 * interpolation of the 4 lattice corners of each pixel's cell (pixels stay sharp squares that bend).
 *
 * Geometry attributes:
 *   aCell  grid index of the cell's (0,0) corner      aFrac  (u, v) inside that cell (outline may extrapolate)
 *   aPix   pixel center (bruise lookup)                aLayer 0 = body, -1 = outline (drawn just behind)
 *   color  linear RGB with a little baked toy shading (top light, edge bevel)
 * Shader extras: per-pixel bruises (RG8 texture: amount, freshness), angry flush rising from the top,
 * and a white hit flash.
 */
import * as THREE from 'three';
import { pixelAt, pixelBounds, type Lattice, type Pixels } from './lattice';
import { LOOK } from './tuning';

/** Build the skinned pixel geometry for the picture `p` (palette = sRGB hex list). */
export function buildPixelGeometry(p: Pixels, palette: number[], lat: Lattice, pixelSize: number): THREE.BufferGeometry {
  const b = pixelBounds(p);
  if (!b) throw new Error('buildPixelGeometry: empty picture');
  const H = b[3] - b[1] + 1;
  const nx = lat.dims[0];
  const pos: number[] = [], cell: number[] = [], frac: number[] = [], pix: number[] = [], layer: number[] = [], col: number[] = [], idx: number[] = [];
  const lin = palette.map((hex) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace));
  const ink = new THREE.Color().setHex(LOOK.outline, THREE.SRGBColorSpace);
  const white = new THREE.Color(1, 1, 1), black = new THREE.Color(0, 0, 0);
  const c = new THREE.Color();

  const quad = (x0: number, y0: number, x1: number, y1: number, ci: number, cj: number, px: number, py: number, lay: number, color: THREE.Color) => {
    const v = pos.length / 3;
    const base = ci + cj * nx;
    for (const [X, Y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
      pos.push((X - p.w / 2) * pixelSize, Y * pixelSize, lay * 0.002);
      cell.push(base);
      frac.push((X - lat.origin[0]) / lat.cell - ci, (Y - lat.origin[1]) / lat.cell - cj);
      pix.push(px + 0.5, py + 0.5);
      layer.push(lay);
      col.push(color.r, color.g, color.b);
    }
    idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
  };

  const w = LOOK.outlineWidth;
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    const v = pixelAt(p, x, y);
    if (v === 0) continue;
    const ci = Math.floor((x - lat.origin[0]) / lat.cell), cj = Math.floor((y - lat.origin[1]) / lat.cell);
    // toy shading: soft top light + bevel on exposed edges
    c.copy(lin[v - 1] ?? white);
    const up = !pixelAt(p, x, y + 1), down = !pixelAt(p, x, y - 1), left = !pixelAt(p, x - 1, y), right = !pixelAt(p, x + 1, y);
    const t = (y - b[1] + 0.5) / H;
    let light = (t - 0.5) * LOOK.topLight;
    if (up) light += LOOK.bevel;
    if (left) light += LOOK.bevel * 0.35;
    if (down) light -= LOOK.bevel * 1.2;
    if (right) light -= LOOK.bevel * 0.5;
    if (light > 0) c.lerp(white, light); else c.lerp(black, -light);
    quad(x, y, x + 1, y + 1, ci, cj, x, y, 0, c);
    // outline: boundary pixels grown by w, drawn behind the body
    let edge = false;
    for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) if (!pixelAt(p, x + dx, y + dy)) { edge = true; break; }
    if (edge) quad(x - w, y - w, x + 1 + w, y + 1 + w, ci, cj, x, y, -1, ink);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 1));
  g.setAttribute('aFrac', new THREE.Float32BufferAttribute(frac, 2));
  g.setAttribute('aPix', new THREE.Float32BufferAttribute(pix, 2));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(layer, 1));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

const TEX_W = 256;

const VERT_PARS = /* glsl */ `
uniform highp sampler2D uLattice;
uniform float uLatNX;
attribute float aCell;
attribute vec2 aFrac;
attribute vec2 aPix;
attribute float aLayer;
varying vec2 vPix;
varying float vLayer;
vec3 snapFetch(float idx) {
  int i = int(idx + 0.5);
  return texelFetch(uLattice, ivec2(i % ${TEX_W}, i / ${TEX_W}), 0).xyz;
}
`;
const VERT_BEGIN = /* glsl */ `
  vec3 p00 = snapFetch(aCell), p10 = snapFetch(aCell + 1.0);
  vec3 p01 = snapFetch(aCell + uLatNX), p11 = snapFetch(aCell + uLatNX + 1.0);
  vec3 transformed = mix(mix(p00, p10, aFrac.x), mix(p01, p11, aFrac.x), aFrac.y);
  transformed.z = aLayer * 0.002;
  vPix = aPix;
  vLayer = aLayer;
`;
const FRAG_PARS = /* glsl */ `
uniform highp sampler2D uBruise;
uniform ivec2 uPixDims;
uniform vec2 uSpan;
uniform float uFlush;
uniform float uFlash;
uniform float uWet;
uniform float uCharge;
uniform float uZapMode;
uniform float uTick;
varying vec2 vPix;
float snapHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
varying float vLayer;
`;
/** sRGB hex -> linear RGB GLSL vec3 literal. */
const lin = (hex: number): string => {
  const c = new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};
const BP = LOOK.bruisePalette;
const T = LOOK.bruiseTiers;
/**
 * Pixel-crisp damage tint: each pixel's bruise (amount, freshness) is quantised to a tier of a small
 * hand-picked palette (fresh red -> aging magenta -> old purple; light / mid / dark), with a 1-px
 * darker rim where a bruise meets clean skin. The angry flush rises in whole-row steps.
 */
const FRAG_APPLY = /* glsl */ `
if (vLayer > -0.5) {
  ivec2 bp = clamp(ivec2(floor(vPix)), ivec2(0), uPixDims - 1);
  vec4 bt = texelFetch(uBruise, bp, 0);
  vec2 bz = bt.rg;
  // wet: darker, a touch more saturated, a few glinting highlight pixels (all quantised)
  float wq = uWet > 0.6 ? 1.0 : uWet > 0.25 ? 0.5 : 0.0;
  if (wq > 0.0) {
    float l0 = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    diffuseColor.rgb = max(vec3(0.0), mix(vec3(l0), diffuseColor.rgb, 1.0 + 0.3 * wq)) * (1.0 - 0.3 * wq);
    if (snapHash(vec2(bp) + floor(uTick / 6.0) * 0.37) < 0.035 * wq) diffuseColor.rgb = ${lin(LOOK.wetGlint)};
  }
  int tier = bz.r >= ${T[2].toFixed(3)} ? 3 : bz.r >= ${T[1].toFixed(3)} ? 2 : bz.r >= ${T[0].toFixed(3)} ? 1 : 0;
  if (tier > 0) {
    int age = bz.g > 0.55 ? 0 : bz.g > 0.2 ? 1 : 2;
    vec3 c1 = age == 0 ? ${lin(BP[0][0])} : age == 1 ? ${lin(BP[1][0])} : ${lin(BP[2][0])};
    vec3 c2 = age == 0 ? ${lin(BP[0][1])} : age == 1 ? ${lin(BP[1][1])} : ${lin(BP[2][1])};
    vec3 c3 = age == 0 ? ${lin(BP[0][2])} : age == 1 ? ${lin(BP[1][2])} : ${lin(BP[2][2])};
    // rim: a bruised pixel next to clean skin
    float nb = min(min(texelFetch(uBruise, clamp(bp + ivec2(1, 0), ivec2(0), uPixDims - 1), 0).r,
                       texelFetch(uBruise, clamp(bp - ivec2(1, 0), ivec2(0), uPixDims - 1), 0).r),
                   min(texelFetch(uBruise, clamp(bp + ivec2(0, 1), ivec2(0), uPixDims - 1), 0).r,
                       texelFetch(uBruise, clamp(bp - ivec2(0, 1), ivec2(0), uPixDims - 1), 0).r));
    bool rim = nb < ${T[0].toFixed(3)};
    vec3 bc = tier == 3 ? c3 : tier == 2 ? c2 : c1;
    if (rim) bc = tier == 1 ? c2 : c3;
    diffuseColor.rgb = bc;
  }
  // welts (rag sting): hot pink-red, fading fast
  if (bt.a > 0.15) diffuseColor.rgb = bt.a > 0.5 ? ${lin(LOOK.welt[0])} : ${lin(LOOK.welt[1])};
  // soot (scorch): sooty tiers, with the odd glowing ember
  if (bt.b > 0.12) {
    diffuseColor.rgb = bt.b > 0.6 ? ${lin(LOOK.soot[2])} : bt.b > 0.3 ? ${lin(LOOK.soot[1])} : mix(diffuseColor.rgb, ${lin(LOOK.soot[0])}, 0.6);
    if (bt.b > 0.6 && snapHash(vec2(bp) + floor(uTick / 4.0) * 0.71) < 0.06) diffuseColor.rgb = ${lin(LOOK.ember)};
  }
  float rise = clamp(((vPix.y - uSpan.x) / uSpan.y - (1.0 - uFlush)) * 5.0, 0.0, 1.0);
  rise = floor(rise * 3.0 + 0.5) / 3.0;
  // hue -> red, keeping each pixel's shading (reads red on any colour, not purple on blue)
  float luma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 hot = ${lin(LOOK.flush)} * (0.55 + 0.9 * sqrt(luma));
  diffuseColor.rgb = mix(diffuseColor.rgb, hot, rise * 0.8);
  // charged: sparks crawl over the pixels
  if (uCharge > 0.3 && snapHash(vec2(bp) * 1.7 + uTick * 0.13) < 0.05 * uCharge) diffuseColor.rgb = ${lin(LOOK.spark)};
  // being zapped: alternate an inverted palette and a bright "x-ray" flash
  if (uZapMode > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, ${lin(LOOK.xray)}, 0.75);
  else if (uZapMode > 0.5) diffuseColor.rgb = vec3(1.0) - diffuseColor.rgb;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uFlash);
}
`;

export interface SkinUniforms {
  uLattice: { value: THREE.DataTexture };
  uLatNX: { value: number };
  uBruise: { value: THREE.DataTexture };
  uPixDims: { value: THREE.Vector2 };
  uSpan: { value: THREE.Vector2 };
  uFlush: { value: number };
  uFlash: { value: number };
  uWet: { value: number };
  uCharge: { value: number };
  /** 0 none, 1 inverted palette, 2 bright x-ray flash. */
  uZapMode: { value: number };
  /** Integer frame-ish counter (changes sparkle / glint patterns). */
  uTick: { value: number };
}

export class LatticeSkin {
  readonly texture: THREE.DataTexture;
  readonly data: Float32Array;
  readonly bruiseTexture: THREE.DataTexture;
  readonly uniforms: SkinUniforms;
  private readonly nGrid: number;

  /** bruise: RGBA8 bytes per pixel (bruise, freshness, soot, welt) (x fastest), w x h; span = [bottom row, height] of the silhouette (pixels). */
  constructor(lat: Lattice, bruise: Uint8Array, w: number, h: number, span: [number, number]) {
    this.nGrid = lat.dims[0] * lat.dims[1];
    const th = Math.max(1, Math.ceil(this.nGrid / TEX_W));
    this.data = new Float32Array(TEX_W * th * 4);
    this.texture = new THREE.DataTexture(this.data, TEX_W, th, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.bruiseTexture = new THREE.DataTexture(bruise, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.bruiseTexture.minFilter = this.bruiseTexture.magFilter = THREE.NearestFilter;
    this.bruiseTexture.generateMipmaps = false;
    this.bruiseTexture.unpackAlignment = 1;
    this.bruiseTexture.needsUpdate = true;
    this.uniforms = {
      uLattice: { value: this.texture }, uLatNX: { value: lat.dims[0] },
      uBruise: { value: this.bruiseTexture }, uPixDims: { value: new THREE.Vector2(w, h) },
      uSpan: { value: new THREE.Vector2(span[0], Math.max(1, span[1])) },
      uFlush: { value: 0 }, uFlash: { value: 0 }, uWet: { value: 0 }, uCharge: { value: 0 }, uZapMode: { value: 0 }, uTick: { value: 0 },
    };
  }

  /** Upload world positions of the grid (stride 3, per grid vertex). */
  update(gridPos: Float32Array): void {
    const d = this.data;
    for (let g = 0; g < this.nGrid; g++) {
      d[g * 4] = gridPos[g * 3]; d[g * 4 + 1] = gridPos[g * 3 + 1]; d[g * 4 + 2] = gridPos[g * 3 + 2];
    }
    this.texture.needsUpdate = true;
  }

  bruiseChanged(): void { this.bruiseTexture.needsUpdate = true; }

  /** Patch a MeshBasicMaterial (vertexColors) to deform by the lattice. */
  patch<M extends THREE.Material>(mat: M): M {
    const u = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + VERT_PARS)
        .replace('#include <begin_vertex>', VERT_BEGIN);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_APPLY);
    };
    mat.customProgramCacheKey = () => 'snapling-pixel-skin-2d-v4';
    return mat;
  }

  dispose(): void {
    this.texture.dispose();
    this.bruiseTexture.dispose();
  }
}
