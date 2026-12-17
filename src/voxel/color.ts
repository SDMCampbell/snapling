/** DOM-free color helpers: sRGB <-> HSL, toy-look grading, median-cut quantization. */

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  return [Math.round(hue(p, q, h + 1 / 3) * 255), Math.round(hue(p, q, h) * 255), Math.round(hue(p, q, h - 1 / 3) * 255)];
}

/** Mild "toy" grade: saturation boost and a gentle contrast S-curve around mid grey. */
export function toyGrade(r: number, g: number, b: number, sat = 1.22, contrast = 1.1): [number, number, number] {
  const [h, s, l] = rgbToHsl(r, g, b);
  const s2 = Math.min(1, s * sat + (s > 0.08 ? 0.04 : 0));
  const l2 = Math.min(0.97, Math.max(0.04, 0.5 + (l - 0.5) * contrast));
  return hslToRgb(h, s2, l2);
}

export const packRgb = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;
export const unpackRgb = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/**
 * Median-cut quantization of a weighted list of RGB colors.
 * `colors` is a flat [r,g,b, r,g,b, ...] array (0..255). Returns the palette (packed 0xRRGGBB)
 * and, for every input color, the index of its nearest palette entry.
 */
export function medianCut(colors: ArrayLike<number>, maxColors: number, weights?: ArrayLike<number>): { palette: number[]; assign: Uint16Array } {
  const n = Math.floor(colors.length / 3);
  const assign = new Uint16Array(n);
  if (n === 0) return { palette: [0x808080], assign };
  type Box = { idx: number[] };
  const boxes: Box[] = [{ idx: Array.from({ length: n }, (_, i) => i) }];
  const w = (i: number) => (weights ? weights[i] : 1);

  const range = (b: Box) => {
    let best = -1, axis = 0;
    for (let c = 0; c < 3; c++) {
      let lo = 255, hi = 0;
      for (const i of b.idx) { const v = colors[i * 3 + c]; if (v < lo) lo = v; if (v > hi) hi = v; }
      // Perceptual-ish weighting: green differences matter most.
      const span = (hi - lo) * (c === 1 ? 1.2 : c === 0 ? 1.0 : 0.8);
      if (span > best) { best = span; axis = c; }
    }
    let tw = 0;
    for (const i of b.idx) tw += w(i);
    return { score: best * Math.sqrt(tw), axis, span: best };
  };

  while (boxes.length < maxColors) {
    let bi = -1, bs = 0, axis = 0;
    for (let k = 0; k < boxes.length; k++) {
      if (boxes[k].idx.length < 2) continue;
      const r = range(boxes[k]);
      if (r.span > 2 && r.score > bs) { bs = r.score; bi = k; axis = r.axis; }
    }
    if (bi < 0) break;
    const box = boxes[bi];
    box.idx.sort((a, b) => colors[a * 3 + axis] - colors[b * 3 + axis]);
    let tw = 0;
    for (const i of box.idx) tw += w(i);
    let acc = 0, cut = 1;
    for (let k = 0; k < box.idx.length - 1; k++) {
      acc += w(box.idx[k]);
      if (acc >= tw / 2) { cut = k + 1; break; }
      cut = k + 1;
    }
    boxes.splice(bi, 1, { idx: box.idx.slice(0, cut) }, { idx: box.idx.slice(cut) });
  }

  const palette: number[] = [];
  const centers: number[] = [];
  for (const b of boxes) {
    let r = 0, g = 0, bl = 0, tw = 0;
    for (const i of b.idx) { const ww = w(i); r += colors[i * 3] * ww; g += colors[i * 3 + 1] * ww; bl += colors[i * 3 + 2] * ww; tw += ww; }
    if (tw <= 0) continue;
    const c = [Math.round(r / tw), Math.round(g / tw), Math.round(bl / tw)];
    centers.push(c[0], c[1], c[2]);
    palette.push(packRgb(c[0], c[1], c[2]));
  }
  // Nearest-center assignment (better than box membership after averaging).
  const pn = palette.length;
  for (let i = 0; i < n; i++) {
    let best = 0, bd = Infinity;
    for (let k = 0; k < pn; k++) {
      const dr = colors[i * 3] - centers[k * 3], dg = colors[i * 3 + 1] - centers[k * 3 + 1], db = colors[i * 3 + 2] - centers[k * 3 + 2];
      const d = dr * dr * 0.9 + dg * dg * 1.2 + db * db * 0.7;
      if (d < bd) { bd = d; best = k; }
    }
    assign[i] = best;
  }
  return { palette, assign };
}

/** Relative luminance-ish (0..1) of an sRGB triple. */
export const luma = (r: number, g: number, b: number) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;
