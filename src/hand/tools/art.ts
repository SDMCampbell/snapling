/**
 * Shared Canvas2D helpers for the cursor tools, in the glove's style: chunky dark outline
 * (stroked under the fill), gradient fills lit from the upper left, white highlight strokes,
 * sprites cached offscreen and composited with a soft drop shadow.
 *
 * Art functions draw in tool units (1 = the glove unit) at the context's current transform,
 * canvas y down.
 */
import { HAND } from '../tuning';

export const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
export const OUTLINE = hex(HAND.outlineColor);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Outline half-width in units: at least ~1.6 device px. */
export const outlineW = (unitPx: number) => Math.max(1.6 / unitPx, 0.034);

/** Mix two 0xRRGGBB colours. */
export function mixHex(a: number, b: number, t: number): number {
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | bl;
}

export function rrect(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, r: number) {
  const rr = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  g.beginPath();
  g.moveTo(x0 + rr, y0);
  g.arcTo(x1, y0, x1, y1, rr);
  g.arcTo(x1, y1, x0, y1, rr);
  g.arcTo(x0, y1, x0, y0, rr);
  g.arcTo(x0, y0, x1, y0, rr);
  g.closePath();
}

export function ellipse(g: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, rot = 0) {
  g.beginPath();
  g.ellipse(cx, cy, Math.max(1e-4, rx), Math.max(1e-4, ry), rot, 0, Math.PI * 2);
}

/** Linear gradient from colour stops given as [offset, 0xRRGGBB]. */
export function linear(
  g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number,
  stops: ReadonlyArray<readonly [number, number]>,
): CanvasGradient {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  for (const [o, c] of stops) gr.addColorStop(o, hex(c));
  return gr;
}

/** Stroke the current path with the outline (2 * ow wide), then fill it. */
export function inkFill(g: CanvasRenderingContext2D, fill: string | CanvasGradient, ow: number) {
  g.lineWidth = ow * 2;
  g.strokeStyle = OUTLINE;
  g.stroke();
  g.fillStyle = fill;
  g.fill();
}

/** A round-capped thick line (capsule) with outline: two passes. */
export function inkCapsule(
  g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, r: number,
  fill: string | CanvasGradient, ow: number,
) {
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1 + (x0 === x1 && y0 === y1 ? 1e-4 : 0), y1);
  g.lineWidth = (r + ow) * 2;
  g.strokeStyle = OUTLINE;
  g.stroke();
  g.lineWidth = r * 2;
  g.strokeStyle = fill;
  g.stroke();
}

/** A white highlight stroke. */
export function shine(g: CanvasRenderingContext2D, width: number, alpha: number, path: () => void) {
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = `rgba(255,255,255,${alpha})`;
  g.lineWidth = width;
  g.beginPath();
  path();
  g.stroke();
  g.restore();
}

/** A crease / detail line in a darker tone. */
export function crease(g: CanvasRenderingContext2D, color: number, width: number, alpha: number, path: () => void) {
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = hex(color);
  g.globalAlpha = alpha;
  g.lineWidth = width;
  g.beginPath();
  path();
  g.stroke();
  g.restore();
}

// ---------------------------------------------------------------------------------------------
// Sprites
// ---------------------------------------------------------------------------------------------

/** Art bounds in units, around the art's origin. */
export interface Box { x0: number; y0: number; x1: number; y1: number }

/** A cached sprite: `ox, oy` = where the art's origin sits in the canvas (device px). */
export interface SpriteRef {
  readonly canvas: HTMLCanvasElement;
  readonly ox: number;
  readonly oy: number;
}

const PAD = 3;

/** Offscreen sprites keyed by a state string; cleared when the unit size changes. */
export class SpriteCache {
  private readonly map = new Map<string, SpriteRef>();
  private unit = -1;
  private readonly max: number;
  constructor(max = 48) { this.max = max; }

  get(key: string, unitPx: number, box: Box, draw: (g: CanvasRenderingContext2D, unitPx: number) => void): SpriteRef {
    const u = Math.max(6, Math.round(unitPx * 4) / 4);
    if (u !== this.unit) {
      this.map.clear();
      this.unit = u;
    }
    const hit = this.map.get(key);
    if (hit) return hit;
    if (this.map.size >= this.max) this.map.clear();
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil((box.x1 - box.x0) * u) + PAD * 2;
    canvas.height = Math.ceil((box.y1 - box.y0) * u) + PAD * 2;
    const g = canvas.getContext('2d')!;
    const ox = -box.x0 * u + PAD, oy = -box.y0 * u + PAD;
    g.setTransform(u, 0, 0, u, ox, oy);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    draw(g, u);
    const s: SpriteRef = { canvas, ox, oy };
    this.map.set(key, s);
    return s;
  }
}

/** Where / how to composite a sprite (canvas CSS px, radians clockwise on screen). */
export interface Placement {
  x: number; y: number;
  ang: number;
  /** Mirror horizontally (before rotation): +1 / -1, or in between mid-flip. */
  flip: number;
  scale: number;
  /** Squash & stretch along a screen axis. */
  axis: number; along: number; perp: number;
}

export const placement = (): Placement => ({ x: 0, y: 0, ang: 0, flip: 1, scale: 1, axis: 0, along: 1, perp: 1 });

export function copyPlacement(out: Placement, a: Placement): Placement {
  out.x = a.x; out.y = a.y; out.ang = a.ang; out.flip = a.flip; out.scale = a.scale;
  out.axis = a.axis; out.along = a.along; out.perp = a.perp;
  return out;
}

/** Set the overlay transform for a placement (CSS px space * dpr), origin at the sprite origin. */
export function applyPlacement(g: CanvasRenderingContext2D, p: Placement, dpr: number) {
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.translate(p.x, p.y);
  if (p.along !== 1 || p.perp !== 1) {
    g.rotate(p.axis);
    g.scale(p.along, p.perp);
    g.rotate(-p.axis);
  }
  g.rotate(p.ang);
  // mid-flip the art turns edge-on; never let it vanish completely
  const fx = Math.sign(p.flip || 1) * Math.max(0.2, Math.abs(p.flip));
  g.scale(fx * p.scale, p.scale);
}

/** Composite a sprite (with the soft drop shadow when unitCss > 0). */
export function blit(g: CanvasRenderingContext2D, s: SpriteRef, p: Placement, dpr: number, shadowUnitCss = 0) {
  if (p.scale <= 0.01) return;
  applyPlacement(g, p, dpr);
  if (shadowUnitCss > 0) setShadow(g, shadowUnitCss, dpr);
  g.drawImage(s.canvas, -s.ox / dpr, -s.oy / dpr, s.canvas.width / dpr, s.canvas.height / dpr);
  if (shadowUnitCss > 0) clearShadow(g);
}

/** Global art switches (the hand turns drop shadows off while an impact frame flattens the tool). */
export const artFlags = { shadows: true };

export function setShadow(g: CanvasRenderingContext2D, unitCss: number, dpr: number) {
  if (!artFlags.shadows) return;
  const k = unitCss / 100;
  g.shadowColor = HAND.shadowColor;
  g.shadowOffsetX = HAND.shadowOffset[0] * k * dpr;
  g.shadowOffsetY = HAND.shadowOffset[1] * k * dpr;
  g.shadowBlur = HAND.shadowBlur * k * dpr;
}

export function clearShadow(g: CanvasRenderingContext2D) {
  g.shadowColor = 'rgba(0,0,0,0)';
  g.shadowBlur = 0;
  g.shadowOffsetX = 0;
  g.shadowOffsetY = 0;
}

/** Fading after-images of a sprite (smear on fast motion). */
export class Ghosts {
  private readonly ring: Array<{ p: Placement; s: SpriteRef | null }> = [];
  private head = 0;
  private count = 0;
  private timer = 0;
  private readonly n: number;
  constructor(n = 5) {
    this.n = n;
    for (let i = 0; i < n; i++) this.ring.push({ p: placement(), s: null });
  }
  clear() { this.count = 0; }
  /** Record the current frame (about 90 Hz). */
  push(p: Placement, s: SpriteRef, dt: number) {
    this.timer += dt;
    if (this.timer < 1 / 90) return;
    this.timer = 0;
    const r = this.ring[this.head];
    copyPlacement(r.p, p);
    r.s = s;
    this.head = (this.head + 1) % this.n;
    this.count = Math.min(this.n, this.count + 1);
  }
  /** Draw older frames at alpha * k, oldest faintest. */
  draw(g: CanvasRenderingContext2D, dpr: number, k: number, alpha = 0.28) {
    if (k <= 0 || this.count < 2) return;
    for (let i = this.count - 1; i >= 1; i--) {
      const r = this.ring[(this.head - 1 - i + this.n * 2) % this.n];
      if (!r.s) continue;
      g.globalAlpha = alpha * k * (1 - i / (this.count + 1));
      blit(g, r.s, r.p, dpr);
    }
    g.globalAlpha = 1;
  }
}

/** Three white speed lines trailing behind (x, y), screen velocity (vx, vy) (y down). */
export function speedLines(
  g: CanvasRenderingContext2D, x: number, y: number, vx: number, vy: number,
  unitCss: number, k: number, dpr: number,
) {
  const len = Math.hypot(vx, vy);
  if (len < 1e-3 || k <= 0) return;
  const ux = vx / len, uy = vy / len, nx = -uy, ny = ux;
  const L = unitCss * (0.7 + 1.1 * k);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.lineCap = 'round';
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  for (const [off, lk, w] of [[-0.32, 0.8, 3], [0, 1, 3.5], [0.32, 0.65, 3]] as const) {
    const bx = x - ux * unitCss * 0.45 + nx * off * unitCss;
    const by = y - uy * unitCss * 0.45 + ny * off * unitCss;
    g.globalAlpha = 0.75 * k;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(bx, by);
    g.lineTo(bx - ux * L * lk, by - uy * L * lk);
    g.stroke();
  }
  g.globalAlpha = 1;
}

/**
 * A cartoon swing smear: the band swept by a rod between its inner and outer points over the
 * last few frames (screen CSS px), white and fading toward the oldest.
 */
export class Swoosh {
  private readonly inner: number[] = [];
  private readonly outer: number[] = [];
  private readonly age: number[] = [];
  private readonly n: number;
  private readonly life: number;
  constructor(n = 7, life = 0.09) { this.n = n; this.life = life; }
  clear() { this.inner.length = 0; this.outer.length = 0; this.age.length = 0; }
  push(ix: number, iy: number, ox: number, oy: number) {
    this.inner.push(ix, iy);
    this.outer.push(ox, oy);
    this.age.push(0);
    if (this.age.length > this.n) {
      this.inner.splice(0, 2);
      this.outer.splice(0, 2);
      this.age.shift();
    }
  }
  update(dt: number) {
    for (let i = 0; i < this.age.length; i++) this.age[i] += dt;
    while (this.age.length && this.age[0] > this.life) {
      this.inner.splice(0, 2);
      this.outer.splice(0, 2);
      this.age.shift();
    }
  }
  draw(g: CanvasRenderingContext2D, dpr: number, k: number, color = '255,255,255') {
    const n = this.age.length;
    if (n < 2 || k <= 0) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 1; i < n; i++) {
      const a = (i / n) * k * 0.55;
      g.fillStyle = `rgba(${color},${a.toFixed(3)})`;
      g.beginPath();
      g.moveTo(this.inner[(i - 1) * 2], this.inner[(i - 1) * 2 + 1]);
      g.lineTo(this.outer[(i - 1) * 2], this.outer[(i - 1) * 2 + 1]);
      g.lineTo(this.outer[i * 2], this.outer[i * 2 + 1]);
      g.lineTo(this.inner[i * 2], this.inner[i * 2 + 1]);
      g.closePath();
      g.fill();
    }
    // a crisp leading edge
    g.strokeStyle = `rgba(${color},${(0.7 * k).toFixed(3)})`;
    g.lineWidth = 2.5;
    g.lineCap = 'round';
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const x = this.outer[i * 2], y = this.outer[i * 2 + 1];
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
}

/** Fit art spanning `box` (units) into a size x size square, centred, rotated by `rot`. */
export function iconFit(
  g: CanvasRenderingContext2D, size: number, box: Box, rot: number,
  draw: (g: CanvasRenderingContext2D, unitPx: number) => void,
) {
  // bounds of the rotated box
  const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const w = box.x1 - box.x0, h = box.y1 - box.y0;
  const rw = w * c + h * s, rh = w * s + h * c;
  const u = (size * 0.9) / Math.max(rw, rh);
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  g.save();
  g.translate(size / 2, size / 2);
  g.rotate(rot);
  g.scale(u, u);
  g.translate(-cx, -cy);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  draw(g, u);
  g.restore();
}

/** Art point (lx, ly) in units -> canvas CSS px for a placement (ignores squash). */
export function localToScreen(
  p: Placement, lx: number, ly: number, unitCss: number, out: { x: number; y: number },
): { x: number; y: number } {
  const fx = Math.sign(p.flip || 1) * Math.max(0.2, Math.abs(p.flip));
  const x = lx * unitCss * fx * p.scale, y = ly * unitCss * p.scale;
  const c = Math.cos(p.ang), s = Math.sin(p.ang);
  out.x = p.x + x * c - y * s;
  out.y = p.y + x * s + y * c;
  return out;
}

/** A jagged lightning polyline from (x0, y0) to (x1, y1) (screen), `seeds` in -1..1 per joint. */
export function boltPath(
  g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, seeds: ArrayLike<number>, amp: number,
) {
  const n = seeds.length + 1;
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  g.moveTo(x0, y0);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const taper = Math.sin(t * Math.PI);
    const o = seeds[i - 1] * amp * taper;
    g.lineTo(x0 + dx * t + nx * o, y0 + dy * t + ny * o);
  }
  g.lineTo(x1, y1);
}

/** Cartoon electricity along the current path: dark outline, yellow body, white-hot core. */
export function strokeBolt(g: CanvasRenderingContext2D, k: number) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(120,220,255,0.35)';
  g.lineWidth = 9 * k;
  g.stroke();
  g.strokeStyle = OUTLINE;
  g.lineWidth = 5.2 * k;
  g.stroke();
  g.strokeStyle = '#ffe45c';
  g.lineWidth = 3.4 * k;
  g.stroke();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 1.3 * k;
  g.stroke();
}
