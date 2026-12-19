/**
 * Coordinate mapping for the eye editor (pure, unit tested): the creature's pixel space (y UP, pixel
 * (x, y) spans [x, x+1] x [y, y+1]) <-> the editor canvas in CSS px (y DOWN).
 * The view is scaled by a whole number of device pixels per creature pixel, so the art stays crisp.
 */

export interface EyeView {
  /** Pixel-space x of the view's left edge. */
  x0: number;
  /** Pixel-space y of the view's TOP edge (y is up in pixel space). */
  y1: number;
  /** CSS px per creature pixel. */
  scale: number;
  /** CSS px offset of the view's top-left corner inside the canvas. */
  ox: number;
  oy: number;
}

/**
 * Fit the creature's solid bounds (inclusive pixel bounds [minX, minY, maxX, maxY]) plus `pad` pixels
 * on every side into a cw x ch CSS px box, centered.
 */
export function fitView(bounds: readonly [number, number, number, number], pad: number, cw: number, ch: number, dpr = 1): EyeView {
  const vx0 = bounds[0] - pad, vx1 = bounds[2] + 1 + pad;
  const vy0 = bounds[1] - pad, vy1 = bounds[3] + 1 + pad;
  const vw = vx1 - vx0, vh = vy1 - vy0;
  const dev = Math.max(1, Math.floor(Math.min((cw * dpr) / vw, (ch * dpr) / vh)));
  const scale = dev / dpr;
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  return { x0: vx0, y1: vy1, scale, ox: snap((cw - vw * scale) / 2), oy: snap((ch - vh * scale) / 2) };
}

/** Pixel space -> canvas CSS px. */
export function pixelToCanvas(v: EyeView, x: number, y: number): { x: number; y: number } {
  return { x: v.ox + (x - v.x0) * v.scale, y: v.oy + (v.y1 - y) * v.scale };
}

/** Canvas CSS px -> pixel space. */
export function canvasToPixel(v: EyeView, cx: number, cy: number): { x: number; y: number } {
  return { x: v.x0 + (cx - v.ox) / v.scale, y: v.y1 - (cy - v.oy) / v.scale };
}
